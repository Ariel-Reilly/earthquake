package cn.disasterguard.device.scheduler;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import cn.disasterguard.device.entity.MonitoringDevice;
import cn.disasterguard.device.repository.MonitoringDeviceRepository;
import cn.disasterguard.realtime.RealtimeBroadcastService;
import java.time.OffsetDateTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.Pageable;

/**
 * 离线检查器与 demo 数据解耦（2026-12-12）。
 *
 * <p>背景：演示数据 seed 之后，设备 last_report_at 是「相对 now」写进去的。
 * 若演示中途隔了 10 分钟，离线检查器会把 65 台在线按「5 分钟未上报」逐个打回离线，
 * 演示现场看到「在线 0/104」，评审会误判成设备接入没做。
 *
 * <p>这里用「10 分钟前上报过的 demo 设备」模拟 seed 后放置 10 分钟的情形：
 * 检查器不得改写它的状态，也不得广播离线事件。
 */
class DeviceOnlineCheckerTest {

  private static MonitoringDevice device(String code, String onlineStatus, String source, OffsetDateTime lastReportAt) {
    MonitoringDevice d = new MonitoringDevice();
    d.setDeviceCode(code);
    d.setDeviceName(code);
    d.setDeviceType("网关");
    d.setOnlineStatus(onlineStatus);
    d.setSource(source);
    d.setLastReportAt(lastReportAt);
    return d;
  }

  @Test
  void seed后10分钟再检查_demo设备仍保持在线() {
    MonitoringDeviceRepository repository = mock(MonitoringDeviceRepository.class);
    RealtimeBroadcastService broadcast = mock(RealtimeBroadcastService.class);
    MonitoringDevice demo = device("DM-DEV-001", "在线", "demo",
        OffsetDateTime.now().minusMinutes(10));
    when(repository.findOfflineCandidates(eq("在线"), any(), any(Pageable.class)))
        .thenReturn(List.of(demo));

    new DeviceOnlineChecker(repository, broadcast, 5).scan();

    assertEquals("在线", demo.getOnlineStatus(), "demo 设备的在线状态只能由 seed 决定");
    verify(repository, never()).save(any());
    verify(broadcast, never()).broadcastDevice(any());
  }

  @Test
  void 真实设备超时仍会被置为离线() {
    MonitoringDeviceRepository repository = mock(MonitoringDeviceRepository.class);
    RealtimeBroadcastService broadcast = mock(RealtimeBroadcastService.class);
    MonitoringDevice real = device("GW-001", "在线", "real", OffsetDateTime.now().minusMinutes(30));
    when(repository.findOfflineCandidates(eq("在线"), any(), any(Pageable.class)))
        .thenReturn(List.of(real))
        .thenReturn(List.of());

    new DeviceOnlineChecker(repository, broadcast, 5).scan();

    assertEquals("离线", real.getOnlineStatus());
    verify(repository).save(real);
    verify(broadcast).broadcastDevice(any());
  }
}
