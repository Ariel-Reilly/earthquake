package cn.disasterguard.notification.channel;

import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * APP 推送发送器。
 *
 * <p>v1.8.0 起接入可配置的 HTTP 推送网关：{@code notification.app.endpoint} 配置后真发，
 * 未配置则走 {@link AbstractHttpGatewaySender} 的演示发送降级（回执 {@code mock=true}）。
 * 网关侧可对接极光 / 个推 / FCM，后端只认统一请求体。
 */
@Component
public class AppSender extends AbstractHttpGatewaySender {

  private static final Logger log = LoggerFactory.getLogger(AppSender.class);

  @Value("${notification.app.enabled:true}")
  private boolean enabled;

  @Value("${notification.app.endpoint:}")
  private String endpoint;

  @Value("${notification.app.api-key:}")
  private String apiKey;

  @Value("${notification.app.timeout-ms:5000}")
  private int timeoutMs;

  @Override
  public String getChannel() {
    return "APP";
  }

  @Override
  public SendResult send(String target, String title, String content, Map<String, Object> variables) {
    if (!enabled) {
      log.warn("APP 推送已禁用");
      return SendResult.failure("APP 推送已禁用");
    }
    return super.send(target, title, content, variables);
  }

  @Override
  protected String gatewayLabel() {
    return "APP 推送网关";
  }

  @Override
  protected String endpoint() {
    return endpoint;
  }

  @Override
  protected String apiKey() {
    return apiKey;
  }

  @Override
  protected int timeoutMs() {
    return timeoutMs;
  }

  @Override
  protected Map<String, Object> extraPayload(String target, String title,
                                             String content, Map<String, Object> variables) {
    Map<String, Object> extra = new LinkedHashMap<>();
    // target 是设备 Token / 用户标识，网关按此寻址；同时保留标准字段 target 便于排障。
    extra.put("deviceToken", target);
    extra.put("pushType", "NOTIFICATION");
    return extra;
  }
}