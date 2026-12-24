package cn.disasterguard.hardware;

import static org.assertj.core.api.Assertions.assertThat;

import cn.disasterguard.warning.WarningStatus;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/**
 * 预警 → 执行器指令的翻译口径（纯函数，不连 broker / 不碰串口）。
 *
 * <p>钉死四件事：
 * <ol>
 *   <li>等级映射：红 3 / 橙 2 / 黄 1 / 蓝 0（平台提示，硬件待机）/ 未知 0，舵机角度 90 / 60 / 30 / 0；</li>
 *   <li>终态必须下发 level=0（报警灯与舵机复位），否则演示后红灯常亮；</li>
 *   <li>只有沙盘隐患点（HZ-SBOX*）才允许驱动硬件，真实业务预警一律跳过；</li>
 *   <li>直连板卡必须收到节点主题（Node-C），不能只发网关主题。</li>
 * </ol>
 *
 * <p>网关侧 {@code sandbox_gateway.py --self-test} 覆盖另一半：字段白名单、限幅与串口行格式。
 */
class ActuatorCommandPublisherTest {

  private static ActuatorCommandPublisher publisher(String prefix) {
    // enabled=true，broker 地址留空也不会连接：buildPayload / isSandboxHazard 是纯函数
    return new ActuatorCommandPublisher(true, "disasterguard/sandbox/cmd",
        "disasterguard/sandbox/cmd/Node-C", prefix,
        "tcp://127.0.0.1:11883", "test", 1, "", "", null);
  }

  @Test
  @DisplayName("等级映射：红3/橙2/黄1/蓝0（平台提示，不驱动硬件）/未知0，舵机 90/60/30/0")
  void levelMapping() {
    assertThat(ActuatorCommandPublisher.levelOf("红色预警")).isEqualTo(3);
    assertThat(ActuatorCommandPublisher.levelOf("橙色预警")).isEqualTo(2);
    assertThat(ActuatorCommandPublisher.levelOf("黄色预警")).isEqualTo(1);
    assertThat(ActuatorCommandPublisher.levelOf("蓝色预警")).isEqualTo(0);
    assertThat(ActuatorCommandPublisher.levelOf(null)).isEqualTo(0);

    assertThat(ActuatorCommandPublisher.servoFor(3)).isEqualTo(90);
    assertThat(ActuatorCommandPublisher.servoFor(2)).isEqualTo(60);
    assertThat(ActuatorCommandPublisher.servoFor(1)).isEqualTo(30);
    assertThat(ActuatorCommandPublisher.servoFor(0)).isEqualTo(0);
  }

  @Test
  @DisplayName("蓝色预警：硬件待机 level=0，不移动舵机")
  void bluePayloadStaysIdle() {
    Map<String, Object> payload = ActuatorCommandPublisher.buildPayload(
        "WG-BLUE01", "HZ-SBOX-02", "蓝色预警", WarningStatus.PENDING, false);

    assertThat(payload).containsEntry("level", 0);
    @SuppressWarnings("unchecked")
    Map<String, Object> actuators = (Map<String, Object>) payload.get("actuators");
    assertThat(actuators).containsEntry("level", 0)
        .containsEntry("servo", 0)
        .containsEntry("servo2", 0);
  }

  @Test
  @DisplayName("发布主题包含网关与直连板卡节点主题，且不重复")
  void publishTopicsIncludeDirectNode() {
    ActuatorCommandPublisher p = new ActuatorCommandPublisher(true,
        "disasterguard/sandbox/cmd",
        "disasterguard/sandbox/cmd/Node-A, disasterguard/sandbox/cmd/Node-C, disasterguard/sandbox/cmd/Node-C",
        "HZ-SBOX", "tcp://127.0.0.1:11883", "test", 1, "", "", null);
    assertThat(p.publishTopics()).containsExactly(
        "disasterguard/sandbox/cmd",
        "disasterguard/sandbox/cmd/Node-A",
        "disasterguard/sandbox/cmd/Node-C");
  }

  @Test
  @DisplayName("橙色预警指令：actuators 同时含 level 与双舵机 60°")
  void orangePayload() {
    Map<String, Object> payload = ActuatorCommandPublisher.buildPayload(
        "WG-TEST01", "HZ-SBOX-01", "橙色预警", WarningStatus.PENDING, false);

    assertThat(payload).containsEntry("warningCode", "WG-TEST01")
        .containsEntry("hazardCode", "HZ-SBOX-01")
        .containsEntry("level", 2)
        .containsEntry("source", "warning");

    @SuppressWarnings("unchecked")
    Map<String, Object> actuators = (Map<String, Object>) payload.get("actuators");
    assertThat(actuators).containsEntry("level", 2)
        .containsEntry("servo", 60)
        .containsEntry("servo2", 60);
  }

  @Test
  @DisplayName("终态复位：已关闭 / 已解除 / 已忽略都下发 level=0 + 舵机 0°")
  void terminalPayloadResets() {
    for (String status : new String[] {
        WarningStatus.CLOSED, WarningStatus.RESOLVED, WarningStatus.IGNORED}) {
      Map<String, Object> payload = ActuatorCommandPublisher.buildPayload(
          "WG-TEST02", "HZ-SBOX-01", "红色预警", status, true);

      assertThat(payload).containsEntry("level", 0).containsEntry("status", status);
      @SuppressWarnings("unchecked")
      Map<String, Object> actuators = (Map<String, Object>) payload.get("actuators");
      assertThat(actuators).containsEntry("level", 0)
          .containsEntry("servo", 0)
          .containsEntry("servo2", 0);
    }
  }

  @Test
  @DisplayName("只驱动沙盘：HZ-SBOX* 放行，真实隐患点与空值跳过")
  void sandboxOnly() {
    ActuatorCommandPublisher p = publisher("HZ-SBOX");
    assertThat(p.isSandboxHazard("HZ-SBOX-01")).isTrue();
    assertThat(p.isSandboxHazard("HZ-REAL-09")).isFalse();
    assertThat(p.isSandboxHazard("HZ-SBOX-01-REAL")).isTrue(); // 前缀命中即沙盘，口径明确
    assertThat(p.isSandboxHazard(null)).isFalse();
    assertThat(p.isSandboxHazard("")).isFalse();

    // 前缀为空 = 不限制（本地调试用），但 null 隐患点仍不驱动
    assertThat(publisher("").isSandboxHazard("HZ-SBOX-01")).isTrue();
    assertThat(publisher("").isSandboxHazard(null)).isFalse();
  }
}