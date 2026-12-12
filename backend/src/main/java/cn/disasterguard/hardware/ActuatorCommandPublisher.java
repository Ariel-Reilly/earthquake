package cn.disasterguard.hardware;

import cn.disasterguard.warning.WarningStatus;
import cn.disasterguard.warning.entity.WarningEvent;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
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
 *   → EMQX topic disasterguard/sandbox/cmd
 *   → DownlinkBridge（网关）→ 串口 {"actuators":{...}} → 固件
 * </pre>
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

  private final boolean enabled;
  private final String topic;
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
      @Value("${hardware.actuator.hazard-prefix:HZ-SBOX}") String hazardPrefix,
      @Value("${emqx.mqtt-url:tcp://localhost:1883}") String brokerUrl,
      @Value("${emqx.client-id:disasterguard-backend}") String clientIdBase,
      @Value("${emqx.qos:1}") int qos,
      @Value("${emqx.username:}") String username,
      @Value("${emqx.password:}") String password,
      ObjectMapper objectMapper) {
    this.enabled = enabled;
    this.topic = topic;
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
    if (!enabled) {
      return;
    }
    if (!isSandboxHazard(hazardCode)) {
      return;
    }
    boolean clear = WarningStatus.isTerminal(status);
    publishAfterCommit(buildPayload(warningCode, hazardCode, warningLevel, status, clear));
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
    Map<String, Object> actuators = new LinkedHashMap<>();
    actuators.put("level", level);
    actuators.put("servo", servoFor(level));
    actuators.put("servo2", servoFor(level));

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

  /** 红色=3 / 橙色=2 / 黄色=1 / 其余（蓝色、空、未知）=0。 */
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
  private void publishAfterCommit(Map<String, Object> payload) {
    if (TransactionSynchronizationManager.isSynchronizationActive()) {
      TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
        @Override
        public void afterCommit() {
          publish(payload);
        }
      });
      return;
    }
    publish(payload);
  }

  private void publish(Map<String, Object> payload) {
    try {
      MqttClient publisher = ensureClient();
      byte[] body = objectMapper.writeValueAsString(payload).getBytes(StandardCharsets.UTF_8);
      MqttMessage message = new MqttMessage(body);
      message.setQos(qos);
      publisher.publish(topic, message);
      log.info("执行器指令已发布 topic={} payload={}", topic, new String(body, StandardCharsets.UTF_8));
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