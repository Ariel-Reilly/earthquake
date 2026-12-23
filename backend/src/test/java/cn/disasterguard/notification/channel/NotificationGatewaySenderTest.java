package cn.disasterguard.notification.channel;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.sun.net.httpserver.HttpServer;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

/**
 * 通知渠道「配置了网关就真发、没配就如实降级」的口径测试。
 *
 * <p>用一个本地 {@link HttpServer} 冒充外部网关，验证三件事：
 * ① 未配置 endpoint 时返回 mock 成功并写明原因，不伪装成真实送达；
 * ② 配置 endpoint 后确实发出了 HTTP POST，且请求体带上渠道特有字段；
 * ③ 网关返回 5xx 时如实失败，不吞成成功。
 */
class NotificationGatewaySenderTest {

  private HttpServer server;
  private final AtomicReference<String> lastBody = new AtomicReference<>();
  private volatile int responseStatus = 200;

  @BeforeEach
  void startStubGateway() throws Exception {
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/send", exchange -> {
      lastBody.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
      byte[] resp = "{\"ok\":true}".getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(responseStatus, resp.length);
      try (OutputStream os = exchange.getResponseBody()) {
        os.write(resp);
      }
    });
    server.start();
  }

  @AfterEach
  void stopStubGateway() {
    if (server != null) {
      server.stop(0);
    }
  }

  private String stubUrl() {
    return "http://127.0.0.1:" + server.getAddress().getPort() + "/send";
  }

  private SmsSender smsSender(String endpoint) {
    SmsSender sender = new SmsSender();
    ReflectionTestUtils.setField(sender, "enabled", true);
    ReflectionTestUtils.setField(sender, "endpoint", endpoint);
    ReflectionTestUtils.setField(sender, "apiKey", "test-key");
    ReflectionTestUtils.setField(sender, "signature", "御灾智巡");
    ReflectionTestUtils.setField(sender, "timeoutMs", 2000);
    return sender;
  }

  @Test
  void 未配置endpoint时降级为演示发送并保留mock标记() {
    NotificationSender.SendResult result = smsSender("").send("13800000000", "滑坡红色预警", "请立即转移", Map.of());

    assertTrue(result.success(), "演示发送在流程上算成功，但必须带 mock 标记");
    assertTrue(result.mock(), "未接入网关时必须标记 mock=true");
    assertTrue(result.mockReason().contains("endpoint"), "原因要能让运维知道缺什么配置");
  }

  @Test
  void 配置endpoint后真实发出POST并带渠道特有字段() {
    NotificationSender.SendResult result = smsSender(stubUrl())
        .send("13800000000", "滑坡红色预警", "请立即转移", Map.of("level", "red"));

    assertTrue(result.success());
    assertFalse(result.mock(), "真实网关返回 2xx 时不应再标 mock");

    String body = lastBody.get();
    assertTrue(body.contains("\"channel\":\"SMS\""), body);
    assertTrue(body.contains("\"mobile\":\"13800000000\""), body);
    assertTrue(body.contains("\"signName\":\"御灾智巡\""), body);
    assertTrue(body.contains("\"level\":\"red\""), body);
  }

  @Test
  void 网关返回5xx时如实失败() {
    responseStatus = 503;

    NotificationSender.SendResult result = smsSender(stubUrl())
        .send("13800000000", "滑坡红色预警", "请立即转移", Map.of());

    assertFalse(result.success());
    assertTrue(result.errorMsg().contains("503"), result.errorMsg());
  }

  @Test
  void 声光报警按等级映射声光模式() {
    SoundLightSender sender = new SoundLightSender();
    ReflectionTestUtils.setField(sender, "enabled", true);
    ReflectionTestUtils.setField(sender, "endpoint", stubUrl());
    ReflectionTestUtils.setField(sender, "apiKey", "");
    ReflectionTestUtils.setField(sender, "timeoutMs", 2000);

    NotificationSender.SendResult result = sender.send("A区", "橙色预警", "注意防范", Map.of("level", "orange"));

    assertTrue(result.success());
    String body = lastBody.get();
    assertTrue(body.contains("\"soundPattern\":\"INTERVAL_MEDIUM\""), body);
    assertTrue(body.contains("\"lightColor\":\"ORANGE_FLASH\""), body);
    assertTrue(body.contains("\"channel\":\"SOUND_LIGHT\""), body);
  }

  @Test
  void 邮件网关带上收件人与主题() {
    EmailSender sender = new EmailSender();
    ReflectionTestUtils.setField(sender, "enabled", true);
    ReflectionTestUtils.setField(sender, "endpoint", stubUrl());
    ReflectionTestUtils.setField(sender, "apiKey", "");
    ReflectionTestUtils.setField(sender, "fromEmail", "noreply@disasterguard.cn");
    ReflectionTestUtils.setField(sender, "timeoutMs", 2000);

    NotificationSender.SendResult result = sender.send("ops@example.com", "黄色预警", "正文", Map.of());

    assertTrue(result.success());
    String body = lastBody.get();
    assertTrue(body.contains("\"to\":\"ops@example.com\""), body);
    assertTrue(body.contains("\"subject\":\"黄色预警\""), body);
    assertEquals("EMAIL", sender.getChannel());
  }
}