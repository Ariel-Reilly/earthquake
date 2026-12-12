package cn.disasterguard.notification.channel;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * 通知渠道的外部 HTTP 网关基类（v1.8.0）。
 *
 * <p>设计原则（与项目「不宣称未实测能力」的交付口径一致）：
 * <ul>
 *   <li><b>配了 endpoint 就真发</b>：POST JSON 到网关，2xx 才算送达，返回 {@code SendResult.success}；</li>
 *   <li><b>没配 endpoint 就明确降级</b>：返回 {@code SendResult.mockSuccess}，回执里 {@code mock=true}
 *       并写明「未配置 endpoint」，页面与记录都显示「演示发送」，不伪装成真实触达；</li>
 *   <li>网关非 2xx 或网络异常一律 {@code failure}，不做假成功。</li>
 * </ul>
 *
 * <p>为什么用 HTTP 网关而不是各厂商 SDK：离线构建（{@code mvn -o}）不能新增依赖，
 * 而短信/邮件/推送厂商的 SDK 各不相同。统一成「一个可自建的转发网关」后，任何厂商
 * 都能在网关侧对接，后端只依赖 JDK 自带的 {@link HttpClient}，与
 * {@link WebhookSender} 的既有范式一致。
 *
 * <p>网关请求体契约（所有渠道共用外层字段，便于网关做统一鉴权与落库）：
 * <pre>
 * {
 *   "id": "uuid",
 *   "channel": "SMS" | "EMAIL" | "APP" | "SOUND_LIGHT",
 *   "target": "收件人",
 *   "title": "标题",
 *   "content": "正文",
 *   "timestamp": 1734000000000,
 *   "variables": { "level": "red", ... }
 * }
 * </pre>
 * 渠道特有的字段（短信签名、邮件发件人、声光模式等）由子类通过 {@link #extraPayload()} 追加。
 */
public abstract class AbstractHttpGatewaySender implements NotificationSender {

  private static final Logger log = LoggerFactory.getLogger(AbstractHttpGatewaySender.class);
  private static final ObjectMapper JSON = new ObjectMapper();

  private final HttpClient httpClient = HttpClient.newBuilder()
      .connectTimeout(Duration.ofSeconds(3))
      .build();

  /** 渠道中文名，用于日志与降级原因文案。 */
  protected abstract String gatewayLabel();

  /** 外部网关地址；为空表示未接入，走演示发送降级。 */
  protected abstract String endpoint();

  /** 网关鉴权 Key，非空时以 {@code X-Api-Key} 头下发。 */
  protected abstract String apiKey();

  /** 单次请求超时。 */
  protected int timeoutMs() {
    return 5000;
  }

  /** 渠道特有字段，追加到标准请求体。 */
  protected Map<String, Object> extraPayload(String target, String title,
                                             String content, Map<String, Object> variables) {
    return Map.of();
  }

  @Override
  public SendResult send(String target, String title, String content, Map<String, Object> variables) {
    Map<String, Object> vars = variables == null ? Map.of() : variables;
    String id = UUID.randomUUID().toString();
    String ep = endpoint();

    if (ep == null || ep.isBlank()) {
      // 明确标注这是演示发送：没有外部投递，但流程、回执、页面展示都完整可跑。
      log.info("[{}] 未配置 endpoint，演示发送 target={} title={}", gatewayLabel(), target, title);
      return SendResult.mockSuccess(id,
          gatewayLabel() + "未接入：notification 配置缺少 endpoint，消息仅记录未外发");
    }

    try {
      HttpRequest.Builder builder = HttpRequest.newBuilder()
          .uri(URI.create(ep.trim()))
          .timeout(Duration.ofMillis(Math.max(500, timeoutMs())))
          .header("Content-Type", "application/json")
          .header("X-Notification-Id", id)
          .POST(HttpRequest.BodyPublishers.ofString(buildPayload(id, target, title, content, vars)));

      String key = apiKey();
      if (key != null && !key.isBlank()) {
        builder.header("X-Api-Key", key.trim());
      }

      HttpResponse<String> response = httpClient.send(builder.build(),
          HttpResponse.BodyHandlers.ofString());

      if (response.statusCode() >= 200 && response.statusCode() < 300) {
        log.info("[{}] 网关投递成功 id={} target={} status={}", gatewayLabel(), id, target,
            response.statusCode());
        return SendResult.success(id);
      }
      log.warn("[{}] 网关返回非 2xx：{} {}", gatewayLabel(), response.statusCode(), response.body());
      return SendResult.failure(gatewayLabel() + "返回 HTTP " + response.statusCode());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      return SendResult.failure(gatewayLabel() + "请求被中断");
    } catch (Exception e) {
      log.warn("[{}] 网关投递失败：{}", gatewayLabel(), e.getMessage());
      return SendResult.failure(gatewayLabel() + "投递失败: " + e.getMessage());
    }
  }

  private String buildPayload(String id, String target, String title, String content,
                              Map<String, Object> variables) throws Exception {
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("id", id);
    body.put("channel", getChannel());
    body.put("target", target);
    body.put("title", title);
    body.put("content", content);
    body.put("timestamp", System.currentTimeMillis());
    body.put("variables", variables);
    body.putAll(extraPayload(target, title, content, variables));
    return JSON.writeValueAsString(body);
  }
}