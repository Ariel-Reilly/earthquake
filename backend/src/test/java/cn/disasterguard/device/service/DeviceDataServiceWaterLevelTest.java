package cn.disasterguard.device.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 锁定旧版板 A 无线水位（水深 cm）→ 平台河水位高程（m）的入库兼容换算。 */
@DisplayName("DeviceDataService — 沙盘水位口径兼容")
class DeviceDataServiceWaterLevelTest {

  @Test
  @DisplayName("旧版板 A 上报 0~8cm 水深时换算为 160~180m 河水位高程")
  void convertsLegacyDepthCentimetersToStageMeters() {
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", 0.0))
        .isEqualTo(160.0);
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", 4.0))
        .isEqualTo(170.0);
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", 8.0))
        .isEqualTo(180.0);
  }

  @Test
  @DisplayName("超出沙盘满量程的深度按满量程封顶")
  void clampsDepthAtTankFullScale() {
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", 12.0))
        .isEqualTo(180.0);
  }

  @Test
  @DisplayName("修复后的固件按米上报（>=100m）时原样保留")
  void passesThroughMeterStageFromFixedFirmware() {
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", 175.6))
        .isEqualTo(175.6);
  }

  @Test
  @DisplayName("其它设备、其它指标与异常值不受影响")
  void leavesOtherValuesUntouched() {
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("SB-FLOOD-01", "ponding_depth", 0.8))
        .isEqualTo(0.8);
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "rainfall_6h", 5.0))
        .isEqualTo(5.0);
    assertThat(DeviceDataService.normalizeSandboxWaterLevel("WS-RIVER-01", "water_level", -1.0))
        .isEqualTo(-1.0);
  }
}