package cn.disasterguard.ai.service;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cn.disasterguard.ai.AiServiceClient;
import cn.disasterguard.ai.dto.DisasterAssessmentRequestDto;
import cn.disasterguard.ai.dto.DisasterAssessmentResponseDto;
import cn.disasterguard.ai.entity.AiComprehensiveScore;
import cn.disasterguard.ai.repository.AiComprehensiveScoreRepository;
import cn.disasterguard.common.exception.AppException;
import cn.disasterguard.hazard.entity.HazardPoint;
import cn.disasterguard.hazard.repository.HazardPointRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;

/**
 * AiInsightService 事务边界与全量刷新互斥的回归测试。
 *
 * <p>守护两条不变量（R12 P2-2）：
 * <ol>
 *   <li><b>远程推理必须在事务之外</b>：单次推理约 27.6s，若由方法级 {@code @Transactional}
 *       包住整个批量循环，N 个灾害点会合成 N×秒级长事务，长期占用 JDBC 连接与行锁。</li>
 *   <li><b>全量刷新互斥</b>：cron 调度、手动"一键分析"、启动预热三个入口并发时，
 *       后到的入口必须被拒绝/跳过，而不是重复重算同一批灾害点。</li>
 * </ol>
 *
 * <p>本测试不启动 Spring 上下文：{@link PlatformTransactionManager} 用 mock 驱动
 * {@link org.springframework.transaction.support.TransactionTemplate}，
 * 以便用 {@link InOrder} 精确断言"AI 调用发生在 getTransaction 之前"。
 */
@DisplayName("AiInsightService — 事务边界与全量刷新互斥")
class AiInsightTransactionalBoundaryTest {

  private final AiServiceClient aiClient = mock(AiServiceClient.class);
  private final AiComprehensiveScoreRepository scoreRepository =
      mock(AiComprehensiveScoreRepository.class);
  private final HazardPointRepository hazardRepository = mock(HazardPointRepository.class);
  private final AiComprehensiveAnalysisSupport support = mock(AiComprehensiveAnalysisSupport.class);
  private final AiDeviceHealthService deviceHealthService = mock(AiDeviceHealthService.class);
  private final AiRiskEnricher riskEnricher = mock(AiRiskEnricher.class);
  private final PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);

  private final ExecutorService pool = Executors.newCachedThreadPool();
  private AiInsightService service;

  @BeforeEach
  void setUp() {
    when(txManager.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
    when(aiClient.isEnabled()).thenReturn(true);
    when(support.buildDisasterAssessmentRequest(anyString()))
        .thenReturn(mock(DisasterAssessmentRequestDto.class));
    when(scoreRepository.findByHazardCode(anyString())).thenReturn(Optional.empty());
    when(scoreRepository.save(any(AiComprehensiveScore.class)))
        .thenAnswer(invocation -> invocation.getArgument(0));
    service =
        new AiInsightService(
            aiClient,
            scoreRepository,
            hazardRepository,
            support,
            new ObjectMapper(),
            true,
            deviceHealthService,
            riskEnricher,
            txManager);
  }

  @AfterEach
  void tearDown() {
    pool.shutdownNow();
  }

  // ---------- 辅助 ----------

  private static HazardPoint hazard(String code) {
    HazardPoint point = mock(HazardPoint.class);
    when(point.getHazardCode()).thenReturn(code);
    return point;
  }

  private static DisasterAssessmentResponseDto response(String hazardCode) {
    return new DisasterAssessmentResponseDto(
        hazardCode, null, null, Map.of(), List.of(), List.of(), "test-model", false, false);
  }

  // ---------- 事务边界 ----------

  @Nested
  @DisplayName("事务边界")
  class TransactionBoundary {

    @Test
    @DisplayName("批量入口不得加方法级 @Transactional（否则 N 次远程推理被包进单个长事务）")
    void batchEntrypointsMustNotBeTransactional() throws Exception {
      // 本测试直接 new 实例、不经过 Spring 代理，因此无法感知方法级 @Transactional 的回归；
      // 用反射直接断言注解缺席，锁死 R12 P2-2 的根因不被重新引入。
      for (String name : List.of("refreshAll", "refreshAllNow", "refreshOne")) {
        java.util.List<java.lang.reflect.Method> matches =
            java.util.Arrays.stream(AiInsightService.class.getMethods())
                .filter(m -> m.getName().equals(name))
                .toList();
        org.junit.jupiter.api.Assertions.assertFalse(matches.isEmpty(), "未找到方法：" + name);
        for (java.lang.reflect.Method method : matches) {
          org.springframework.transaction.annotation.Transactional tx =
              method.getAnnotation(org.springframework.transaction.annotation.Transactional.class);
          org.junit.jupiter.api.Assertions.assertNull(
              tx, "方法级 @Transactional 会把远程推理包进事务，违反短事务约束：" + name);
        }
      }
    }

    @Test
    @DisplayName("远程推理先于事务开启，落库在事务内，提交后返回")
    void remoteCallHappensOutsideTransaction() {
      HazardPoint a = hazard("A");
      when(hazardRepository.findAll()).thenReturn(List.of(a));
      when(aiClient.disasterAssessment(any())).thenReturn(response("A"));

      service.refreshAll();

      InOrder order = inOrder(aiClient, txManager, scoreRepository);
      order.verify(aiClient).disasterAssessment(any()); // 1. 远程推理（无事务）
      order.verify(txManager).getTransaction(any()); // 2. 才开事务
      order.verify(scoreRepository).save(any(AiComprehensiveScore.class)); // 3. 事务内落库
      order.verify(txManager).commit(any()); // 4. 提交
    }

    @Test
    @DisplayName("单条失效事务仍提交，缓存失效发生在事务提交之后")
    void cacheInvalidatedAfterCommit() {
      HazardPoint a = hazard("A");
      when(hazardRepository.findAll()).thenReturn(List.of(a));
      when(aiClient.disasterAssessment(any())).thenReturn(response("A"));

      service.refreshOne("A");

      InOrder order = inOrder(txManager, riskEnricher);
      order.verify(txManager).commit(any());
      order.verify(riskEnricher).invalidate();
    }

    @Test
    @DisplayName("远程推理失败时不开启事务、不落库、不失效缓存")
    void remoteFailureSkipsTransaction() {
      HazardPoint a = hazard("A");
      when(hazardRepository.findAll()).thenReturn(List.of(a));
      when(aiClient.disasterAssessment(any())).thenThrow(new RuntimeException("ai down"));

      Map<String, Object> result = service.refreshAllNow();

      assertEquals(1, result.get("failedCount"));
      verify(txManager, never()).getTransaction(any());
      verify(scoreRepository, never()).save(any(AiComprehensiveScore.class));
      verify(riskEnricher, never()).invalidate();
    }
  }

  // ---------- 并发互斥 ----------

  @Nested
  @DisplayName("全量刷新互斥")
  class MutualExclusion {

    @Test
    @DisplayName("第二路并发入口返回 409，且不重复扫描灾害点")
    void concurrentFullRefreshRejected() throws Exception {
      HazardPoint a = hazard("A");
      when(hazardRepository.findAll()).thenReturn(List.of(a));
      CountDownLatch entered = new CountDownLatch(1);
      CountDownLatch release = new CountDownLatch(1);
      when(aiClient.disasterAssessment(any()))
          .thenAnswer(
              invocation -> {
                entered.countDown();
                release.await(10, TimeUnit.SECONDS);
                return response("A");
              });

      Future<?> first = pool.submit(() -> service.refreshAllNow());
      try {
        assertTrue(entered.await(5, TimeUnit.SECONDS), "首轮应已进入远程推理");

        AppException ex = assertThrows(AppException.class, () -> service.refreshAllNow());
        assertEquals(409, ex.getCode());
        assertTrue(ex.getMessage().contains("执行中"));

        // 第二路被拒绝后不应再多扫一次灾害点
        verify(hazardRepository, times(1)).findAll();
      } finally {
        release.countDown();
      }
      first.get(10, TimeUnit.SECONDS);
    }

    @Test
    @DisplayName("调度轮次重叠时直接跳过本轮，不扫描灾害点")
    void schedulerSkipsWhenPreviousRoundRunning() throws Exception {
      HazardPoint a = hazard("A");
      when(hazardRepository.findAll()).thenReturn(List.of(a));
      CountDownLatch entered = new CountDownLatch(1);
      CountDownLatch release = new CountDownLatch(1);
      when(aiClient.disasterAssessment(any()))
          .thenAnswer(
              invocation -> {
                entered.countDown();
                release.await(10, TimeUnit.SECONDS);
                return response("A");
              });

      Future<?> first = pool.submit(() -> service.refreshAll());
      try {
        assertTrue(entered.await(5, TimeUnit.SECONDS), "首轮调度应已进入远程推理");

        service.refreshAll(); // 应直接 return，不进入循环

        verify(hazardRepository, times(1)).findAll();
      } finally {
        release.countDown();
      }
      first.get(10, TimeUnit.SECONDS);
    }

    @Test
    @DisplayName("调度被禁用时不扫描灾害点")
    void schedulerDisabledSkips() {
      AiInsightService disabled =
          new AiInsightService(
              aiClient,
              scoreRepository,
              hazardRepository,
              support,
              new ObjectMapper(),
              false,
              deviceHealthService,
              riskEnricher,
              txManager);

      disabled.refreshAll();

      verify(hazardRepository, never()).findAll();
    }
  }

  // ---------- 批量容错 ----------

  @Nested
  @DisplayName("批量容错")
  class BatchTolerance {

    @Test
    @DisplayName("单点推理失败不中断全量，其余点正常落库")
    void singleFailureDoesNotAbortBatch() {
      HazardPoint a = hazard("A");
      HazardPoint b = hazard("B");
      when(hazardRepository.findAll()).thenReturn(List.of(a, b));
      when(aiClient.disasterAssessment(any()))
          .thenThrow(new RuntimeException("boom"))
          .thenReturn(response("B"));

      Map<String, Object> result = service.refreshAllNow();

      assertEquals(1, result.get("analyzedCount"));
      assertEquals(1, result.get("failedCount"));
      assertEquals(List.of("A"), result.get("failedHazards"));
      verify(scoreRepository, times(1)).save(any(AiComprehensiveScore.class));
    }
  }
}
