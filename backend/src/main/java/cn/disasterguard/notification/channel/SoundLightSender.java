package cn.disasterguard.notification.channel;

import java.util.LinkedHashMap;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 声光报警器发送器。
 *
 * <p>v1.8.0 起接入可配置的 HTTP 报警器网关：{@code notification.soundlight.endpoint}
 * 配置后真发（报警器厂商的 HTTP 接口或现场网关），未配置则演示发送降级。
 *
 * <p>等级到声光模式的映射保留在本地：这属于业务语义（红色=连续高音+红灯闪），
 * 不应该让网关去猜。
 */
@Component
public class SoundLightSender extends AbstractHttpGatewaySender {

  private static final Logger log = LoggerFactory.getLogger(SoundLightSender.class);

  @Value("${notification.soundlight.enabled:true}")
  private boolean enabled;

  @Value("${notification.soundlight.endpoint:}")
  private String endpoint;

  @Value("${notification.soundlight.api-key:}")
  private String apiKey;

  @Value("${notification.soundlight.timeout-ms:4000}")
  private int timeoutMs;

  @Override
  public String getChannel() {
    return "SOUND_LIGHT";
  }

  @Override
  public SendResult send(String target, String title, String content, Map<String, Object> variables) {
    if (!enabled) {
      log.warn("声光报警已禁用");
      return SendResult.failure("声光报警已禁用");
    }
    return super.send(target, title, content, variables);
  }

  @Override
  protected String gatewayLabel() {
    return "声光报警网关";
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
    String level = String.valueOf(variables.getOrDefault("level", "normal"));
    Map<String, Object> extra = new LinkedHashMap<>();
    extra.put("area", target);
    extra.put("level", level);
    extra.put("soundPattern", getSoundPattern(level));
    extra.put("lightColor", getLightColor(level));
    return extra;
  }

  private String getSoundPattern(String level) {
    return switch (level) {
      case "red" -> "CONTINUOUS_HIGH";    // 红色：连续高音
      case "orange" -> "INTERVAL_MEDIUM"; // 橙色：间歇中音
      case "yellow" -> "INTERVAL_LOW";    // 黄色：间歇低音
      default -> "NONE";
    };
  }

  private String getLightColor(String level) {
    return switch (level) {
      case "red" -> "RED_FLASH";
      case "orange" -> "ORANGE_FLASH";
      case "yellow" -> "YELLOW_STEADY";
      default -> "OFF";
    };
  }
}