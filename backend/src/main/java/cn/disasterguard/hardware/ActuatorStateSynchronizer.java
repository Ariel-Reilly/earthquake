package cn.disasterguard.hardware;

import cn.disasterguard.warning.WarningStatus;
import cn.disasterguard.warning.entity.WarningEvent;
import cn.disasterguard.warning.repository.WarningEventRepository;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;

/**
 * 后端重启 / 热更新后，把数据库中仍活跃的沙盘预警重新同步给硬件执行器。
 *
 * <p>MQTT 的指令不会被后端重放，而板 C 只订阅节点主题；如果不做这一步，
 * 平台重启后虽然预警还在页面上，但硬件声光报警会停掉，形成「平台有、硬件无」的断档。
 * 同步只读沙盘隐患点（{@code HZ-SBOX*}），真实业务预警不会误动演示台。
 */
@Component
public class ActuatorStateSynchronizer {

  private static final Logger log = LoggerFactory.getLogger(ActuatorStateSynchronizer.class);

  private final WarningEventRepository warningRepository;
  private final ActuatorCommandPublisher actuatorCommandPublisher;

  public ActuatorStateSynchronizer(WarningEventRepository warningRepository,
                                   ActuatorCommandPublisher actuatorCommandPublisher) {
    this.warningRepository = warningRepository;
    this.actuatorCommandPublisher = actuatorCommandPublisher;
  }

  @EventListener(ApplicationReadyEvent.class)
  public void syncActiveWarningsOnReady() {
    if (!actuatorCommandPublisher.isEnabled()) {
      return;
    }
    try {
      List<WarningEvent> active = warningRepository.findOpenWarningsOrderByTriggeredAtDesc(
          WarningStatus.TERMINAL);
      actuatorCommandPublisher.syncActive(active);
      log.info("执行器状态启动同步完成：活跃预警 {} 条", active.size());
    } catch (Exception e) {
      // 硬件链路是增强能力：同步失败不能阻止后端启动
      log.warn("执行器状态启动同步失败（不影响平台主流程）: {}", e.getMessage());
    }
  }
}