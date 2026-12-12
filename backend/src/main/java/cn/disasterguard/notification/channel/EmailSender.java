package cn.disasterguard.notification.channel;

import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 邮件发送器。
 *
 * <p>v1.8.0 起接入可配置的 HTTP 邮件网关：{@code notification.email.endpoint} 配置后真发，
 * 未配置则走 {@link AbstractHttpGatewaySender} 的演示发送降级（回执 {@code mock=true}）。
 * 之所以走 HTTP 而非 SMTP/JavaMail：项目离线构建不能新增 {@code spring-boot-starter-mail}
 * 依赖，且主流邮件服务商（阿里云邮件推送、SendGrid 等）均提供 HTTP 接口，网关侧统一对接。
 */
@Component
public class EmailSender extends AbstractHttpGatewaySender {

  private static final Logger log = LoggerFactory.getLogger(EmailSender.class);

  @Value("${notification.email.enabled:true}")
  private boolean enabled;

  @Value("${notification.email.endpoint:}")
  private String endpoint;

  @Value("${notification.email.api-key:}")
  private String apiKey;

  @Value("${notification.email.from:noreply@disasterguard.cn}")
  private String fromEmail;

  @Value("${notification.email.timeout-ms:8000}")
  private int timeoutMs;

  @Override
  public String getChannel() {
    return "EMAIL";
  }

  @Override
  public SendResult send(String target, String title, String content, Map<String, Object> variables) {
    if (!enabled) {
      log.warn("邮件发送已禁用");
      return SendResult.failure("邮件发送已禁用");
    }
    return super.send(target, title, content, variables);
  }

  @Override
  protected String gatewayLabel() {
    return "邮件网关";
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
    extra.put("to", target);
    extra.put("from", fromEmail);
    extra.put("subject", title);
    extra.put("html", false);
    return extra;
  }
}