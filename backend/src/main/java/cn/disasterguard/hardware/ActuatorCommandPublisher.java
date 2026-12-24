package cn.disasterguard.hardware;

import cn.disasterguard.warning.WarningStatus;
import cn.disasterguard.warning.entity.WarningEvent;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.eclipse.paho.client.mqttv3.MqttClient;
import org.eclipse.paho.client.mqttv3.MqttConnectOptions;
import org.eclipse.paho.client.mqttv3.MqttMessage;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * 预警 → 硬件执行器的下行发布器（MQTT）。
 *
 * <p>职责边界：本类只负责"把预警等级翻译成一条执行器指令并发到 MQTT"，
 * 不直接碰串口、不假设硬件在线。真正的 MQTT→串口桥在
 * {@code hardware-sandbox/gateway/sandbox_gateway.py} 的 {@code DownlinkBridge} 里，
 * 由它按"设备 → 节点"路由写到 ESP32 并驱动舵机 / LED / 蜂鸣器。
 *
 * <p>链路：
 * <pre>
 * WarningCreateService / WarningService
 *   → ActuatorCommandPublisher（本类，预警事务提交后发 MQTT）
 *   → EMQX topic disasterguard/sandbox/cmd（网关串口路径）
 *     + disasterguard/sandbox/cmd/Node-A（板 A 无线直连：降雨/水位/水泵）
 *     + disasterguard/sandbox/cmd/Node-C（板 C 无线直连：灯带/蜂鸣器/舵机）
 *   → DownlinkBridge（网关）→ 串口 {"actuators":{...}} → 固件
 *     或板 A / 板 C 直接订阅各自节点主题，驱动执行器与声光
 * </pre>
 *
 * <p>多块板同时有活跃预警时，按最高等级聚合后再下发；关闭最高等级预警会回落到其余活跃预警，
 * 所有预警终结才复位，避免后到的一条低等级预警把红灯降成黄灯。</p>
 *
 * <p>三条刻意的容错：
 * <ol>
 *   <li><b>只驱动沙盘</b>：{@code hardware.actuator.hazard-prefix} 之外的隐患点（真实业务数据）
 *       直接跳过，避免演示台被线上预警误驱动。</li>
 *   <li><b>提交后才发</b>：与 WebSocket 推送同口径，事务回滚不会让硬件先动。</li>
 *   <li><b>失败不影响主流程</b>：broker 不可达只记 WARN 并丢弃本次连接，
 *       下一次预警会重建连接；绝不把异常抛回预警写入链路。</li>
 * </ol>
 */
@Component
public class ActuatorCommandPublisher {

  private static final Logger log = LoggerFactory.getLogger(ActuatorCommandPublisher.class);

  /** 预警等级 → 舵机角度：红 90° / 橙 60° / 黄 30° / 蓝及复位 0°。 */
  private static final int SERVO_RED = 90;
  private static final int SERVO_ORANGE = 60;
  private static final int SERVO_YELLOW = 30;

  /** 活跃预警集合 → 当前应下发的最高等级状态；线程安全，必要时可多线程创建预警。 */
  private final Map<String, ActiveWarning> activeWarnings = new ConcurrentHashMap<>();

  private final boolean enabled;
  private final String topic;
  /** 板卡直连节点主题，逗号分隔；板 A / 板 C 分别订阅各自 disasterguard/sandbox/cmd/Node-X。 */
  private final String nodeTopicsCsv;
  private final String hazardPrefix;
  private final String brokerUrl;
  private final String clientId;
  private final int qos;
  private final String username;
  private final String password;
  private final ObjectMapper objectMapper;

  private volatile MqttClient client;

  public ActuatorCommandPublisher(
      @Value("${hardware.actuator.enabled:true}") boolean enabled,
      @Value("${hardware.actuator.topic:disasterguard/sandbox/cmd}") String topic,
      @Value("${hardware.actuator.node-topics:disasterguard/sandbox/cmd/Node-A,disasterguard/sandbox/cmd/Node-C}") String nodeTopicsCsv,
      @Value("${hardware.actuator.hazard-prefix:HZ-SBOX}") String hazardPrefix,
      @Value("${emqx.mqtt-url:tcp://localhost:1883}") String brokerUrl,
      @Value("${emqx.client-id:disasterguard-backend}") String clientIdBase,
      @Value("${emqx.qos:1}") int qos,
      @Value("${emqx.username:}") String username,
      @Value("${emqx.password:}") String password,
      ObjectMapper objectMapper) {
    this.enabled = enabled;
    this.topic = topic;
    this.nodeTopicsCsv = nodeTopicsCsv;
    this.hazardPrefix = hazardPrefix;
    this.brokerUrl = brokerUrl;
    // 独立 clientId：不能和 MqttDataSubscriber 共用，否则互相踢下线
    this.clientId = clientIdBase + "-actuator-" + UUID.randomUUID().toString().substring(0, 8);
    this.qos = qos;
    this.username = username;
    this.password = password;
    this.objectMapper = objectMapper;
  }

  /**
   * 把一条预警的当前状态同步给执行器。
   *
   * <p>活跃状态（待确认/已确认/处理中）按等级点亮并转动舵机；
   * 终态（已关闭/已忽略/已解除）下发 level=0 + 舵机回零，避免报警灯一直亮着。
   */
  public void publishState(WarningEvent event) {
    if (event == null) {
      return;
    }
    publishState(event.getWarningCode(), event.getHazardCode(),
        event.getWarningLevel(), event.getStatus());
  }

  /**
   * 同 {@link #publishState(WarningEvent)}，但以 DTO 字段为入参。
   *
   * <p>用于 {@code WarningService} 的广播收口点：更新 / 确认 / 派发 / 关闭 / 驳回 / 解除
   * 全部经过同一处，执行器状态不会漏同步。
   */
  public void publishState(String warningCode, String hazardCode, String warningLevel, String status) {
    updateActiveState(warningCode, hazardCode, warningLevel, status);
    publishAggregateAfterCommit();
  }

  /**
   * 事务提交后回调里专用：此时 Spring 的 synchronization 仍处于激活态，
   * 再注册 afterCommit 不会被执行，必须直接聚合发布。
   */
  public void publishStateImmediately(WarningEvent event) {
    if (event == null) {
      return;
    }
    updateActiveState(event.getWarningCode(), event.getHazardCode(),
        event.getWarningLevel(), event.getStatus());
    publishAggregate();
  }

  private void updateActiveState(String warningCode, String hazardCode,
                                 String warningLevel, String status) {
    if (!enabled || !isSandboxHazard(hazardCode)) {
      return;
    }
    String key = warningCode == null ? "" : warningCode;
    if (WarningStatus.isTerminal(status)) {
      activeWarnings.remove(key);
    } else {
      activeWarnings.put(key, new ActiveWarning(key, hazardCode, warningLevel, status));
    }
  }

  /**
   * 启动时用数据库中的活跃预警重建聚合状态并下发一次。
   *
   * <p>后端重启 / 板卡重连后，MQTT 不会自动重放之前已经发过的预警指令；
   * 这里把当前仍活跃的沙盘预警重新算成最高等级，保证平台和硬件状态一致。
   */
  public void syncActive(Collection<WarningEvent> events) {
    if (!enabled) {
      return;
    }
    activeWarnings.clear();
    if (events != null) {
      for (WarningEvent event : events) {
        if (event == null || WarningStatus.isTerminal(event.getStatus())
            || !isSandboxHazard(event.getHazardCode())) {
          continue;
        }
        String code = event.getWarningCode() == null ? "" : event.getWarningCode();
        activeWarnings.put(code, new ActiveWarning(code, event.getHazardCode(),
            event.getWarningLevel(), event.getStatus()));
      }
    }
    publishAggregateAfterCommit();
  }

  boolean isEnabled() {
    return enabled;
  }

  private static final class ActiveWarning {
    final String warningCode;
    final String hazardCode;
    final String warningLevel;
    final String status;

    ActiveWarning(String warningCode, String hazardCode, String warningLevel, String status) {
      this.warningCode = warningCode;
      this.hazardCode = hazardCode;
      this.warningLevel = warningLevel;
      this.status = status;
    }
  }

  /** 只对沙盘隐患点下发；真实业务隐患点的预警不应让演示台动作。 */
  boolean isSandboxHazard(String hazardCode) {
    if (hazardCode == null || hazardCode.isBlank()) {
      return false;
    }
    // 前缀留空 = 不做限制（仅本地联调），生产保持默认 HZ-SBOX
    if (hazardPrefix == null || hazardPrefix.isBlank()) {
      return true;
    }
    return hazardCode.startsWith(hazardPrefix);
  }

  /**
   * 纯函数：预警字段 → MQTT 指令体（便于单测，不碰网络）。
   *
   * <p>字段与网关 {@code DownlinkBridge.build()} 的约定一致：
   * {@code level} 取 0–3，{@code actuators} 里只放 level / servo / servo2，
   * 由网关按路由再拆成各节点的一行 JSON。
   */
  static Map<String, Object> buildPayload(String warningCode, String hazardCode,
                                          String warningLevel, String status, boolean clear) {
    int level = clear ? 0 : levelOf(warningLevel);
    // 蓝色预警只做平台提示（板 C 保持待机绿灯）：蓝色阈值低且当前倾角常驻触发，
    // 如果也驱动声光会让演示台在待机状态持续鸣叫；黄/橙/红才进入硬件报警。
    int servo = clear ? 0 : servoFor(level);
    Map<String, Object> actuators = new LinkedHashMap<>();
    actuators.put("level", level);
    actuators.put("servo", servo);
    actuators.put("servo2", servo);

    Map<String, Object> body = new LinkedHashMap<>();
    body.put("ts", System.currentTimeMillis());
    body.put("source", "warning");
    body.put("warningCode", warningCode);
    body.put("hazardCode", hazardCode);
    body.put("warningLevel", warningLevel);
    body.put("status", status);
    body.put("level", level);
    body.put("actuators", actuators);
    return body;
  }

  /** 红色=3 / 橙色=2 / 黄色=1 / 蓝色（平台提示，硬件待机）=0 / 空与未知=0。 */
  static int levelOf(String warningLevel) {
    if (warningLevel == null) {
      return 0;
    }
    if (warningLevel.contains("红")) {
      return 3;
    }
    if (warningLevel.contains("橙")) {
      return 2;
    }
    if (warningLevel.contains("黄")) {
      return 1;
    }
    return 0;
  }

  static int servoFor(int level) {
    return switch (level) {
      case 3 -> SERVO_RED;
      case 2 -> SERVO_ORANGE;
      case 1 -> SERVO_YELLOW;
      default -> 0;
    };
  }

  /** 事务内注册 afterCommit；无事务上下文（单测/直调）立即发布。 */
  private void publishAggregateAfterCommit() {
    if (TransactionSynchronizationManager.isSynchronizationActive()) {
      TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
        @Override
        public void afterCommit() {
          publishAggregate();
        }
      });
      return;
    }
    publishAggregate();
  }

  /** 聚合当前所有活跃预警，只下发最高等级；没有活跃预警时下发复位。 */
  private void publishAggregate() {
    ActiveWarning top = activeWarnings.values().stream()
        .max(Comparator.comparingInt(a -> levelOf(a.warningLevel)))
        .orElse(null);
    Map<String, Object> payload;
    if (top == null) {
      payload = buildPayload("ACTUATOR-RESET", "", "正常", WarningStatus.RESOLVED, true);
    } else {
      payload = buildPayload(top.warningCode, top.hazardCode, top.warningLevel, top.status, false);
    }
    publish(payload);
  }

  /** 实际发布的主题：网关主题 + 无线直连板卡节点主题（去重、保持顺序）。 */
  List<String> publishTopics() {
    LinkedHashSet<String> topics = new LinkedHashSet<>();
    if (topic != null && !topic.isBlank()) {
      topics.add(topic.trim());
    }
    if (nodeTopicsCsv != null) {
      for (String part : nodeTopicsCsv.split(",")) {
        if (part != null && !part.isBlank()) {
          topics.add(part.trim());
        }
      }
    }
    return new ArrayList<>(topics);
  }

  private void publish(Map<String, Object> payload) {
    try {
      MqttClient publisher = ensureClient();
      byte[] body = objectMapper.writeValueAsString(payload).getBytes(StandardCharsets.UTF_8);
      for (String target : publishTopics()) {
        MqttMessage message = new MqttMessage(body);
        message.setQos(qos);
        // 节点主题保留最后一条状态：板 C 掉线重连后能立即恢复当前报警等级，
        // 不需要等后端下一轮预警；终结复位同样 retained=true 覆盖旧状态。
        message.setRetained(target.startsWith(topic));
        publisher.publish(target, message);
        log.info("执行器指令已发布 topic={} payload={}", target, new String(body, StandardCharsets.UTF_8));
      }
    } catch (Exception e) {
      // 硬件链路是增强能力：失败只告警，绝不抛回预警主流程
      log.warn("执行器指令发布失败（预警主流程不受影响）: {}", e.getMessage());
      closeQuietly();
    }
  }

  private MqttClient ensureClient() throws Exception {
    MqttClient local = client;
    if (local != null && local.isConnected()) {
      return local;
    }
    synchronized (this) {
      if (client != null && client.isConnected()) {
        return client;
      }
      closeQuietly();
      MqttClient created = new MqttClient(brokerUrl, clientId, new MemoryPersistence());
      MqttConnectOptions options = new MqttConnectOptions();
      options.setCleanSession(true);
      // 不交给 paho 自动重连：失败就关掉，下次预警重建，避免半连接状态堆积
      options.setAutomaticReconnect(false);
      options.setConnectionTimeout(5);
      options.setKeepAliveInterval(30);
      if (username != null && !username.isBlank()) {
        options.setUserName(username);
        options.setPassword(password == null ? new char[0] : password.toCharArray());
      }
      created.connect(options);
      client = created;
      return created;
    }
  }

  private void closeQuietly() {
    MqttClient old = client;
    client = null;
    if (old == null) {
      return;
    }
    try {
      if (old.isConnected()) {
        old.disconnect(500);
      }
      old.close();
    } catch (Exception e) {
      log.debug("关闭执行器 MQTT 连接异常（忽略）: {}", e.getMessage());
    }
  }

  @PreDestroy
  public void shutdown() {
    closeQuietly();
  }
}