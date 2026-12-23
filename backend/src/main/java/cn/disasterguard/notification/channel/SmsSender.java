package cn.disasterguard.notification.channel;

import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 短信发送器。
 *
 * <p>v1.8.0 起接入可配置的 HTTP 短信网关：{@code notification.sms.endpoint} 配置后真发，
 * 未配置则走 {@link AbstractHttpGatewaySender} 的演示发送降级（回执 {@code mock=true}）。
 * 网关侧可对接阿里云 / 腾讯云 / 自建短信通道，后端不绑定厂商 SDK。
 */
@Component
public class SmsSender extends AbstractHttpGatewaySender {

  private static final Logger log = LoggerFactory.getLogger(SmsSender.class);

  @Value("${notification.sms.enabled:true}")
  private boolean enabled;

  @Value("${notification.sms.endpoint:}")
  private String endpoint;

  @Value("${notification.sms.api-key:}")
  private String apiKey;

  @Value("${notification.sms.signature:御灾智巡}")
  private String signature;

  @Value("${notification.sms.timeout-ms:5000}")
  private int timeoutMs;

  @Override
  public String getChannel() {
    return "SMS";
  }

  @Override
  public SendResult send(String target, String title, String content, Map<String, Object> variables) {
    if (!enabled) {
      log.warn("短信发送已禁用");
      return SendResult.failure("短信发送已禁用");
    }
    return super.send(target, title, content, variables);
  }

  @Override
  protected String gatewayLabel() {
    return "短信网关";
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
    extra.put("mobile", target);
    extra.put("signName", signature);
    // 灾情通知是自由文本，网关侧按「自由文本 + 签名」发送；验证码走的是另一条 dypnsapi 通道。
    extra.put("text", content);
    return extra;
  }
}