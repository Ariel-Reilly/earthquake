#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
GL-Sandbox 边缘网关：把沙盘上的真实传感器读数换算成真实量纲，
按 DisasterGuard 设备接入契约推送到 EMQX。

    ESP32 节点 --串口--> [本网关: 标定 + 时间压缩] --MQTT--> EMQX
                                                            --> Spring Boot
                                                            --> 规则引擎 / AI

三种运行模式
------------
  serial     从串口读 ESP32（需要 pip install pyserial）
  dryrun     合成传感器数据，无硬件也能跑通全链路（需要 paho-mqtt 才能真发）
  scenario   按剧本驱动（gateway/scenario_player.py），数值可控，适合汇报

双向通道
--------
  上行：ESP32 --串口--> 本网关 --> MQTT disasterguard/{deviceCode}/data --> 后端
  下行：后端（预警创建/状态变更）或剧本 --> MQTT disasterguard/sandbox/cmd
        --> 本网关 DownlinkBridge（按设备→节点路由 + 字段白名单 + 限幅）
        --> 串口一行 {"actuators":{...}} --> 固件执行（水泵 / 舵机 / 灯带 / 蜂鸣器）

下行链路是独立线程订阅，与上行采集互不阻塞；串口写在锁内完成，避免与读线程抢端口。

没有硬件时先这样验证：
    python sandbox_gateway.py --mode dryrun --print-only --once
    python sandbox_gateway.py --self-test              # 下行桥离线自检（不需要串口/broker）
    python sandbox_gateway.py --mode serial --fake-serial --cmd-json '{"actuators":{"level":2}}'

真发数据：
    python sandbox_gateway.py --mode dryrun
    python sandbox_gateway.py --mode scenario --scenario s1
    python sandbox_gateway.py --mode serial
"""

from __future__ import annotations

import argparse
import json
import os
import random
import sys
import threading
import time
from collections import deque
from pathlib import Path

try:
    import yaml
except ImportError:
    sys.exit("[ERR] 需要 pyyaml： pip install pyyaml")

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_CFG = os.path.join(HERE, "config.yaml")


# ---------------------------------------------------------------- 工具

def now_ms() -> int:
    return int(time.time() * 1000)


def clamp(v, lo, hi):
    return max(lo, min(hi, v))


class RainHistory:
    """
    演示时钟下的降雨窗口统计。

    时间压缩后：真实 24h = 演示 240s（time_compress=360）。
    因此"过去真实 1 小时的雨量" == "过去演示 10 秒的累积增量"。
    用环形缓冲按演示时钟求增量，rainfall_1h/6h/24h 自动保持一致。
    """

    def __init__(self, time_compress: float):
        self.tc = time_compress
        self.buf = deque()          # (demo_sec, cumulative_mm)
        self.cumulative = 0.0

    def add(self, demo_sec: float, cumulative_mm: float):
        self.cumulative = cumulative_mm
        self.buf.append((demo_sec, cumulative_mm))
        # 只保留 24h 对应的演示窗口
        cutoff = demo_sec - 86400.0 / self.tc
        while len(self.buf) > 2 and self.buf[0][0] < cutoff:
            self.buf.popleft()

    def window_mm(self, real_seconds: float, demo_now: float) -> float:
        """过去 real_seconds（真实秒）内的降雨增量 mm。"""
        if not self.buf:
            return 0.0
        cutoff = demo_now - real_seconds / self.tc
        base = self.buf[0][1]
        for t, v in self.buf:
            if t >= cutoff:
                break
            base = v
        return max(0.0, self.cumulative - base)


# ---------------------------------------------------------------- 标定

class Calibrator:
    """沙盘原始量 -> 真实量纲。"""

    def __init__(self, cfg):
        c = cfg["calibration"]
        self.c = c
        self.tc = float(c["time_compress"])
        w = c["water"]
        self.w_base = float(w["base_m"])
        self.w_span = float(w["span_m"])
        self.w_depth = float(w["depth_mm"])
        self.rain = RainHistory(self.tc)
        self._prev = {}          # key -> (demo_sec, value)
        self._demo_t0 = time.time()

    def demo_sec(self) -> float:
        return time.time() - self._demo_t0

    # --- 单点换算
    def soil_moisture(self, adc: float) -> float:
        dry = float(self.c["soil_dry_adc"])
        wet = float(self.c["soil_wet_adc"])
        if dry == wet:
            return 0.0
        return clamp((dry - adc) / (dry - wet) * 100.0, 0.0, 100.0)

    def water_level(self, depth_mm: float) -> float:
        return self.w_base + clamp(depth_mm, 0.0, self.w_depth) / self.w_depth * self.w_span

    def crack_width(self, adc: float) -> float:
        zero = float(self.c["crack_zero_adc"])
        span = float(self.c["crack_span_adc"])
        travel = float(self.c["crack_travel_mm"])
        gain = float(self.c["crack_gain"])
        return clamp((adc - zero) / span, 0.0, 1.0) * travel * gain

    def _rate(self, key: str, value: float, gain: float, unit_seconds: float) -> float:
        """由沙盘位移求真实速率：value 单位/unit_seconds。"""
        now = self.demo_sec()
        prev = self._prev.get(key)
        self._prev[key] = (now, value)
        if prev is None:
            return 0.0
        dt_demo = now - prev[0]
        if dt_demo <= 1e-6:
            return 0.0
        delta_real = (value - prev[1]) * gain
        dt_real_sec = dt_demo * self.tc
        return delta_real / dt_real_sec * unit_seconds

    def displacement_rate(self, disp_mm: float) -> float:
        """mm/h"""
        return self._rate("disp", disp_mm, float(self.c["disp_gain"]), 3600.0)

    def crack_rate(self, crack_adc: float) -> float:
        """mm/day"""
        return self._rate("crack", crack_adc, float(self.c["crack_gain"]), 86400.0)


# ---------------------------------------------------------------- 串口 / 下行

# 下行字段白名单与限幅：只允许固件真的认识的字段，且把值夹到物理安全范围内。
# 白名单的意义：平台侧新增/拼错的字段不会被原样写进串口，避免固件误解析或执行器被推到极限。
ACTUATOR_LIMITS = {
    "pump":   (0, 100),   # 水泵占空比 %（板 A 只做开/关，>0 视为开）
    "servo":  (0, 180),   # 板 C 舵机①（危岩）
    "servo2": (0, 180),   # 板 C 舵机②（滑坡）
    "level":  (0, 3),     # 预警等级：0=灭灯 1=黄 2=橙 3=红
    "drain":  (0, 1),     # 排水标志（板 C 用它解除报警状态）
}


class FakeSerial:
    """假串口：把写下去的每一行记下来并打印，用于无硬件验证下行链路。"""

    def __init__(self, node, echo=True):
        self.node = node
        self.echo = echo
        self.lines = []

    def write(self, data: bytes):
        text = data.decode("utf-8", "ignore") if isinstance(data, (bytes, bytearray)) else str(data)
        self.lines.append(text)
        if self.echo:
            print(f"[FAKE-SERIAL {self.node}] {text.rstrip()}")
        return len(data)

    def flush(self):
        pass

    def readline(self):
        return b""

    def close(self):
        pass


class SerialHub:
    """
    串口注册表：上行采集与下行指令共用同一批端口。

    pyserial 的 Serial 实例允许跨线程读写，但两处同时写会交错成半行，
    所以写操作统一在 self.lock 内完成；读仍在采集线程里做。
    hub 还负责"没硬件时不炸"：打开失败的端口只告警，下行遇到缺端口也只用告警兜底。
    """

    def __init__(self, cfg, fake=False, verbose=True):
        self.specs = cfg.get("serial") or []
        self.fake = fake
        self.verbose = verbose
        self.ports = {}
        self.lock = threading.Lock()
        self._opened = False

    def open(self):
        if self._opened:
            return self
        self._opened = True
        if self.fake:
            for s in self.specs:
                self.ports[s["node"]] = FakeSerial(s["node"], echo=self.verbose)
                print(f"[SERIAL] {s['node']} 使用假串口（--fake-serial，不会真的写硬件）")
            return self
        try:
            import serial
        except ImportError:
            raise SystemExit("[ERR] 串口模式需要 pyserial： pip install pyserial"
                             "（只想验证下行链路可加 --fake-serial）")
        for s in self.specs:
            try:
                self.ports[s["node"]] = serial.Serial(
                    s["port"], s.get("baud", 115200), timeout=1)
                print(f"[SERIAL] {s['node']} 已打开 {s['port']} @ {s.get('baud', 115200)}")
            except Exception as e:
                print(f"[WARN] 打开 {s.get('port')} 失败: {e}")
        return self

    def readline(self, node):
        port = self.ports.get(node)
        if port is None:
            return ""
        try:
            return port.readline().decode("utf-8", "ignore").strip()
        except Exception:
            return ""

    def write(self, node, payload: dict) -> bool:
        port = self.ports.get(node)
        line = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        if port is None:
            print(f"[DOWN] 跳过 {node}：该节点串口未打开（payload={line}）")
            return False
        try:
            with self.lock:
                port.write((line + "\n").encode("utf-8"))
                port.flush()
            return True
        except Exception as e:
            print(f"[DOWN] 写 {node} 失败: {e}")
            return False

    def close(self):
        for node, port in self.ports.items():
            try:
                port.close()
            except Exception:
                pass
            if self.verbose:
                print(f"[SERIAL] {node} 已关闭")
        self.ports.clear()


class DownlinkBridge:
    """
    MQTT → 串口下行桥。

    订阅 disasterguard/sandbox/cmd（可配），把一条平台指令拆成"每节点一行 JSON"：

        平台：{"ts":...,"hazardCode":"HZ-SBOX-01","level":2,
               "actuators":{"level":2,"servo":60,"servo2":60}}
        串口：Node-C <- {"actuators":{"level":2,"servo":60,"servo2":60}}

    路由规则（config.yaml 的 downlink.routes）：
      - 带 targets   ：只下发枚举到的设备（显式点名，优先）
      - 带 hazardCode：按路由的 hazards 列表匹配，["*"] 表示任何沙盘预警都响应
      - 都不带       ：广播到全部路由（剧本/手工指令兼容旧行为）
    字段只取路由声明的子集，再按 ACTUATOR_LIMITS 限幅；不认识的一律丢弃。
    """

    def __init__(self, cfg, hub: SerialHub, print_only=False):
        dl = cfg.get("downlink") or {}
        mqtt_cfg = cfg.get("mqtt") or {}
        self.cfg = cfg
        self.hub = hub
        self.print_only = print_only
        self.enabled = bool(dl.get("enabled", True))
        self.topic = dl.get("cmd_topic") or mqtt_cfg.get("cmd_topic", "disasterguard/sandbox/cmd")
        self.ack_topic = dl.get("ack_topic")
        self.routes = [r for r in (dl.get("routes") or [])
                       if r.get("device") and r.get("node")]
        self.hazard_prefix = dl.get("hazard_prefix", "HZ-SBOX")
        self.hazard_of = {d.get("code"): d.get("hazard") for d in (cfg.get("devices") or [])}
        self.client = None
        self.sent = 0

    # ---- 纯函数：指令 -> {node: {field: value}}（可单测，不碰 IO）
    def build(self, msg: dict) -> dict:
        if not isinstance(msg, dict):
            return {}
        acts = msg.get("actuators") or {}
        if not isinstance(acts, dict):
            return {}
        targets = {str(t) for t in (msg.get("targets") or [])}
        hazard = msg.get("hazardCode")
        # 只驱动沙盘：真实业务隐患点（如 HZ-REAL-xx）的预警不应让演示台动起来
        if hazard and self.hazard_prefix and not str(hazard).startswith(self.hazard_prefix):
            return {}

        out = {}
        for route in self.routes:
            device = route["device"]
            node = route["node"]
            if targets and device not in targets:
                continue
            if not targets and hazard:
                allowed = route.get("hazards")
                if allowed is None:
                    allowed = [self.hazard_of.get(device)]
                if "*" not in allowed and hazard not in allowed:
                    continue

            fields = route.get("fields") or list(acts.keys())
            picked = {}
            for field in fields:
                if field not in acts:
                    continue
                value = acts[field]
                if isinstance(value, bool):
                    value = int(value)
                if not isinstance(value, (int, float)):
                    continue
                lo, hi = ACTUATOR_LIMITS.get(field, (None, None))
                if lo is not None:
                    value = max(lo, min(hi, value))
                picked[field] = int(value) if float(value).is_integer() else round(float(value), 1)
            if picked:
                out.setdefault(node, {}).update(picked)
        return out

    # ---- 下发
    def handle(self, msg: dict) -> dict:
        if not self.enabled:
            return {}
        cmds = self.build(msg)
        if not cmds:
            print(f"[DOWN] 无命中节点，指令丢弃（hazard={msg.get('hazardCode')} "
                  f"targets={msg.get('targets')}）")
            return {}
        for node, payload in cmds.items():
            body = {"actuators": payload}
            ok = self.hub.write(node, body)
            if ok:
                self.sent += 1
                print(f"[DOWN] {node} <- {json.dumps(body, ensure_ascii=False)}")
                self._ack(node, payload, msg, ok)
        return cmds

    def _ack(self, node, payload, msg, ok):
        if not (self.ack_topic and self.client):
            return
        body = {
            "ts": now_ms(),
            "node": node,
            "ok": ok,
            "actuators": payload,
            "warningCode": msg.get("warningCode"),
        }
        try:
            self.client.publish(self.ack_topic, json.dumps(body, ensure_ascii=False),
                                qos=int((self.cfg.get("mqtt") or {}).get("qos", 1)))
        except Exception as e:
            print(f"[DOWN] ack 发布失败: {e}")

    # ---- MQTT 订阅
    def start(self):
        if not self.enabled:
            print("[DOWN] downlink.enabled=false，下行桥静默")
            return self
        if self.print_only:
            print("[DOWN] print-only：不连 MQTT；可用 --cmd-json 本地注入验证")
            return self
        try:
            import paho.mqtt.client as mqtt
        except ImportError:
            print("[WARN] 下行桥需要 paho-mqtt： pip install paho-mqtt（上行不受影响）")
            return self

        mqtt_cfg = self.cfg.get("mqtt") or {}
        client_id = str(mqtt_cfg.get("client_id", "gl-sandbox-gateway")) + "-cmd"
        client = mqtt.Client(client_id=client_id, protocol=mqtt.MQTTv311)
        username, password = resolve_mqtt_credentials(mqtt_cfg)
        if username:
            client.username_pw_set(username, password)

        def on_connect(c, _userdata, _flags, rc):
            if rc == 0:
                c.subscribe(self.topic, qos=int(mqtt_cfg.get("qos", 1)))
                print(f"[DOWN] 已订阅 {self.topic}（{len(self.routes)} 条路由）")
            else:
                print(f"[DOWN] 订阅连接失败 rc={rc}")

        def on_message(_c, _userdata, message):
            try:
                msg = json.loads(message.payload.decode("utf-8", "ignore"))
            except Exception as e:
                print(f"[DOWN] 指令不是合法 JSON，已丢弃: {e}")
                return
            try:
                self.handle(msg)
            except Exception as e:
                print(f"[DOWN] 指令处理异常（已隔离，不影响上行）: {e}")

        client.on_connect = on_connect
        client.on_message = on_message
        try:
            client.connect(mqtt_cfg["host"], int(mqtt_cfg["port"]),
                           int(mqtt_cfg.get("keepalive", 30)))
            client.loop_start()
            self.client = client
        except Exception as e:
            print(f"[WARN] 下行桥连不上 broker（{e}）；上行与本地 --cmd-json 仍可用")
        return self

    def close(self):
        client, self.client = self.client, None
        if client is None:
            return
        try:
            client.loop_stop()
            client.disconnect()
        except Exception:
            pass


# ---------------------------------------------------------------- 指标组装

def build_payloads(raw: dict, cal: Calibrator, cfg, demo_sec: float) -> dict:
    """
    raw: {node_name: {sensor_key: value}}  ->  {device_code: {metric: value}}

    传感器命名约定（与 firmware/esp32_node.ino 一致）：
      Node-A: rain_tips, water_mm, water2_mm, pond_cm, temp_c, humidity
      Node-B: soil1_adc, soil2_adc, soil3_adc, disp1_mm, disp2_mm, pore_kpa
      Node-C: tilt1_deg, tilt2_deg, crack1_adc, crack2_adc
    """
    c = cfg["calibration"]
    a = raw.get("Node-A", {})
    b = raw.get("Node-B", {})
    cc = raw.get("Node-C", {})

    # 降雨：翻斗脉冲 -> 累积 mm（时间压缩下即"24h 累积"）
    tips = float(a.get("rain_tips", 0.0))
    rain_mm = tips * float(c["rain_bucket_mm"]) * float(c["rain_gain"])
    cal.rain.add(demo_sec, rain_mm)
    r1 = cal.rain.window_mm(3600.0, demo_sec)
    r6 = cal.rain.window_mm(21600.0, demo_sec)
    r24 = cal.rain.window_mm(86400.0, demo_sec)

    # 坡体：多点取均值/极值
    soils = [b.get(k) for k in ("soil1_adc", "soil2_adc", "soil3_adc") if b.get(k) is not None]
    soil = sum(cal.soil_moisture(s) for s in soils) / len(soils) if soils else 0.0
    disps = [b.get(k) for k in ("disp1_mm", "disp2_mm") if b.get(k) is not None]
    disp_mean = sum(disps) / len(disps) if disps else 0.0
    disp_total = max(disps) if disps else 0.0

    tilts = [cc.get(k) for k in ("tilt1_deg", "tilt2_deg") if cc.get(k) is not None]
    tilt = max(tilts) if tilts else 0.0
    cracks = [cc.get(k) for k in ("crack1_adc", "crack2_adc") if cc.get(k) is not None]
    crack_adc = max(cracks) if cracks else float(c["crack_zero_adc"])

    water = cal.water_level(a.get("water_mm", 0.0))

    out = {
        "SB-RAIN-01": {
            "rainfall_1h": round(r1, 2),
            "rainfall_6h": round(r6, 2),
            "rainfall_24h": round(r24, 2),
            "rainfall_30d": round(r24 * 1.6 + 40.0, 2),
        },
        "SB-SOIL-01": {
            "soil_moisture": round(soil, 1),
            "pore_pressure": round(float(b.get("pore_kpa", 0.0)), 2),
        },
        "SB-GNSS-01": {
            "displacement_rate": round(cal.displacement_rate(disp_mean), 2),
            "displacement_total": round(max(0.0, disp_total * float(c["disp_gain"])), 2),
            "slope": float(c["slope_deg"]),
            "elevation_m": float(c["elevation_m"]),
        },
        "SB-INCL-01": {"tilt_angle": round(float(tilt), 2)},
        "SB-CRACK-01": {
            "crack_width": round(cal.crack_width(crack_adc), 2),
            "crack_width_rate": round(cal.crack_rate(crack_adc), 2),
            "rainfall_24h": round(r24, 2),
        },
        "WS-RIVER-01": {
            "water_level": round(water, 2),
            "rainfall_6h": round(r6, 2),
        },
        "SB-FLOOD-01": {
            "ponding_depth": round(float(a.get("pond_cm", 0.0)), 1),
            "rainfall_1h": round(r1, 2),
        },
    }
    return out


# R10 P2-3：原 inject_sentinels（哨兵假指标注入）已彻底移除。
# 后端 RuleEngineScheduler 按表达式里的真实指标求值，不再按 rule.metric_code 做前置门控；
# 所有模式（serial / scenario / dryrun）都只上报真实物理量，不往 device_metric 灌脏数据。


# ---------------------------------------------------------------- 数据源

def read_serial(hub: SerialHub):
    """按节点读一行 JSON；与下行桥共用 hub（读在这里、写在桥里，各用各的线程）。"""
    nodes = list(hub.ports.keys())
    while True:
        raw = {}
        for node in nodes:
            line = hub.readline(node)
            if line.startswith("{"):
                try:
                    raw[node] = json.loads(line)
                except Exception:
                    pass
            elif line.startswith("[") and hub.verbose:
                # 固件把自己的提示/回执也打在串口上（[CMD]/[WARN]/[SAFE]），照原样转出来便于排障
                print(f"[{node}] {line}")
        yield raw


def synthetic_raw(state):
    """无硬件时合成传感器读数（含噪声），用于验证标定链路。"""
    st = state
    st["t"] += 1
    t = st["t"]
    rain_rate = st.get("rain_rate", 0.0)          # 斗/帧
    st["tips"] += rain_rate + random.uniform(0, 0.4) * (rain_rate > 0)
    st["disp"] += st.get("disp_speed", 0.0)
    st["crack"] += st.get("crack_speed", 0.0)
    st["water"] += st.get("water_speed", 0.0)
    st["pond"] += st.get("pond_speed", 0.0)

    def n(v, s):
        return v + random.uniform(-s, s)

    return {
        "Node-A": {
            "rain_tips": round(st["tips"]),
            "water_mm": clamp(n(st["water"], 0.4), 0, 80),
            "water2_mm": clamp(n(st["water"] * 0.9, 0.4), 0, 80),
            "pond_cm": clamp(n(st["pond"], 0.3), 0, 60),
            "temp_c": round(n(24.0, 0.3), 1),
            "humidity": round(clamp(n(78.0, 1.0), 0, 100), 1),
        },
        "Node-B": {
            "soil1_adc": round(n(2900 - st["soil"] * 17.2, 25)),
            "soil2_adc": round(n(2880 - st["soil"] * 16.9, 25)),
            "soil3_adc": round(n(2920 - st["soil"] * 17.5, 25)),
            "disp1_mm": round(n(st["disp"], 0.02), 3),
            "disp2_mm": round(n(st["disp"] * 0.94, 0.02), 3),
            "pore_kpa": round(clamp(n(st["soil"] * 0.12, 0.2), 0, 20), 2),
        },
        "Node-C": {
            "tilt1_deg": round(clamp(n(st["tilt"], 0.05), 0, 90), 2),
            "tilt2_deg": round(clamp(n(st["tilt"] * 0.87, 0.05), 0, 90), 2),
            "crack1_adc": round(512 + st["crack"] * 30),
            "crack2_adc": round(512 + st["crack"] * 24),
        },
    }


# ---------------------------------------------------------------- 发布

PROJECT_ROOT = Path(__file__).resolve().parents[2]


def _read_env_file(path: Path) -> dict:
    out = {}
    if not path.exists():
        return out
    for line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def resolve_mqtt_credentials(cfg: dict) -> tuple[str, str]:
    """按 config.yaml → 环境变量 → 项目根 .env 的顺序解析 MQTT 凭据。

    EMQX 默认开启认证后，网关必须带凭据；把密码写进提交到仓库的 config.yaml
    不合适，所以留空时自动回落到 .env（与会话里 docker-compose 用的是同一份）。
    """
    user = (cfg.get("username") or "").strip() or os.environ.get("DG_MQTT_USERNAME", "").strip()
    pwd = (cfg.get("password") or "").strip() or os.environ.get("DG_MQTT_PASSWORD", "").strip()
    if user:
        return user, pwd
    env = _read_env_file(PROJECT_ROOT / ".env")
    return env.get("EMQX_USERNAME", "").strip(), env.get("EMQX_PASSWORD", "").strip()


class Publisher:
    def __init__(self, cfg, print_only: bool):
        self.cfg = cfg["mqtt"]
        self.print_only = print_only
        self.client = None
        if not print_only:
            try:
                import paho.mqtt.client as mqtt
            except ImportError:
                sys.exit("[ERR] 发布需要 paho-mqtt： pip install paho-mqtt\n"
                        "      仅验证逻辑可加 --print-only")
            self.client = mqtt.Client(client_id=self.cfg.get("client_id"),
                                      protocol=mqtt.MQTTv311)
            u, p = resolve_mqtt_credentials(self.cfg)
            if u:
                self.client.username_pw_set(u, p)
                print(f"[MQTT] 使用账号 {u} 连接（EMQX 已启用认证时需要）")
            else:
                print("[MQTT] 未找到 MQTT 凭据，按匿名连接；EMQX 若已开认证会直接被拒。")
            self.client.connect(self.cfg["host"], int(self.cfg["port"]),
                                int(self.cfg.get("keepalive", 30)))
            self.client.loop_start()

    def publish(self, device_code: str, metrics: dict):
        payload = {"ts": now_ms(), "metrics": metrics}
        topic = f"disasterguard/{device_code}/data"
        if self.print_only:
            print(f"[PUB] {topic}\n      {json.dumps(payload, ensure_ascii=False)}")
            return
        self.client.publish(topic, json.dumps(payload), qos=int(self.cfg.get("qos", 1)))
        print(f"[PUB] {topic} {len(metrics)} 指标")

    def publish_cmd(self, cmds: dict):
        """下行执行器指令。后端只订阅 disasterguard/+/data，不会误消费 cmd 主题。"""
        topic = self.cfg.get("cmd_topic", "disasterguard/sandbox/cmd")
        body = {"ts": now_ms(), "actuators": cmds}
        if self.print_only:
            print(f"[CMD] {topic} {json.dumps(body, ensure_ascii=False)}")
            return
        self.client.publish(topic, json.dumps(body), qos=int(self.cfg.get("qos", 1)))

    def close(self):
        if self.client:
            self.client.loop_stop()
            self.client.disconnect()


# ---------------------------------------------------------------- 自检

def self_test(cfg) -> int:
    """
    下行桥离线自检：不连 broker、不开真串口，只验证
    路由（targets / hazard / 广播）、字段白名单、限幅、串口行格式。
    """
    print("=" * 68)
    print(" 下行桥自检（MQTT 指令 -> 每节点串口 JSON）")
    print("=" * 68)

    hub = SerialHub(cfg, fake=True, verbose=False).open()
    bridge = DownlinkBridge(cfg, hub, print_only=True)
    passed = []

    def check(name, got, want):
        ok = got == want
        passed.append(ok)
        print(f"  {'PASS' if ok else 'FAIL'} {name}")
        if not ok:
            print(f"       got  = {got}")
            print(f"       want = {want}")

    print("\n[A] 路由")
    check("橙色滑坡预警 -> Node-C 亮橙 + 双舵机 60°",
          bridge.build({"warningCode": "WG-T", "hazardCode": "HZ-SBOX-01", "level": 2,
                        "actuators": {"level": 2, "servo": 60, "servo2": 60}}),
          {"Node-C": {"level": 2, "servo": 60, "servo2": 60}})

    check("targets 显式点名 LED -> 只发 level，不带动舵机",
          bridge.build({"targets": ["SB-LED-01"], "actuators": {"level": 3, "servo": 90}}),
          {"Node-C": {"level": 3}})

    check("剧本广播 pump=60 -> 只到 Node-A",
          bridge.build({"actuators": {"pump": 60}}),
          {"Node-A": {"pump": 60}})

    check("洪水预警 HZ-SBOX-03 -> 只亮灯，不动滑坡舵机",
          bridge.build({"hazardCode": "HZ-SBOX-03", "actuators": {"level": 3, "servo": 90}}),
          {"Node-C": {"level": 3}})

    check("非沙盘隐患点 HZ-REAL-09 -> 不驱动任何执行器",
          bridge.build({"hazardCode": "HZ-REAL-09", "actuators": {"level": 3}}),
          {})

    print("\n[B] 字段白名单与限幅")
    check("level 9->3、servo -5->0、未知字段 ignition 丢弃",
          bridge.build({"actuators": {"level": 9, "servo": -5, "ignition": 1}}),
          {"Node-C": {"level": 3, "servo": 0}})

    check("非数字字段（pump='max'）不写串口",
          bridge.build({"actuators": {"pump": "max"}}),
          {})

    print("\n[C] 串口行格式（固件按子串取值，字段名必须与 .ino 一致）")
    for port in hub.ports.values():
        port.lines.clear()
    bridge.handle({"hazardCode": "HZ-SBOX-01", "level": 2,
                   "actuators": {"level": 2, "servo": 60, "servo2": 60}})
    line = hub.ports["Node-C"].lines[-1] if hub.ports["Node-C"].lines else ""
    try:
        parsed = json.loads(line)
    except Exception:
        parsed = None
    check("Node-C 串口行是合法 JSON", isinstance(parsed, dict), True)
    check("Node-C 行内含固件要的 servo/servo2/level",
          all(k in line for k in ('"servo":60', '"servo2":60', '"level":2')), True)
    check("Node-A 没收到无关指令", len(hub.ports["Node-A"].lines), 0)

    hub.close()
    total, ok_count = len(passed), sum(passed)
    print("\n" + "=" * 68)
    print(f" 结论：{ok_count}/{total} PASS" + ("（全部通过）" if ok_count == total else "（存在失败项）"))
    print("=" * 68)
    return 0 if ok_count == total else 1


# ---------------------------------------------------------------- 主流程

def main():
    ap = argparse.ArgumentParser(description="GL-Sandbox 边缘网关")
    ap.add_argument("--config", default=DEFAULT_CFG)
    ap.add_argument("--mode", choices=["serial", "dryrun", "scenario"], default="dryrun")
    ap.add_argument("--scenario", default="s1", help="scenario 模式下的剧本名：s1/s2/s3/s4")
    ap.add_argument("--interval", type=float, default=None, help="覆盖 publish.interval_sec")
    ap.add_argument("--print-only", action="store_true", help="不连 MQTT，只打印 payload")
    ap.add_argument("--once", action="store_true", help="只跑一轮")
    ap.add_argument("--steps", type=int, default=0, help="跑 N 轮后退出，0=不限")
    ap.add_argument("--fake-serial", action="store_true",
                    help="用假串口代替真端口（下行写入只打印，不碰硬件）")
    ap.add_argument("--cmd-json", default=None,
                    help="启动时本地注入一条下行指令并退出，如 '{\"actuators\":{\"level\":2}}'")
    ap.add_argument("--self-test", action="store_true", help="下行桥离线自检（不需要串口/broker）")
    args = ap.parse_args()

    with open(args.config, "r", encoding="utf-8") as f:
        cfg = yaml.safe_load(f)

    if args.self_test:
        sys.exit(self_test(cfg))

    pub_cfg = cfg.get("publish", {})
    interval = args.interval or float(pub_cfg.get("interval_sec", 2))
    if interval < 1.0:
        print("[WARN] interval < 1s 会被后端 (device,metric,ts) 唯一索引去重，已抬到 1.0s")
        interval = 1.0

    cal = Calibrator(cfg)

    # 串口与下行桥：串口模式必须开端口；--fake-serial 时也用假端口跑通链路
    hub = SerialHub(cfg, fake=args.fake_serial)
    if args.mode == "serial" or args.fake_serial:
        hub.open()
    bridge = DownlinkBridge(cfg, hub, print_only=args.print_only)
    bridge.start()
    if args.cmd_json:
        try:
            bridge.handle(json.loads(args.cmd_json))
        except Exception as e:
            print(f"[ERR] --cmd-json 解析失败: {e}")
        bridge.close()
        hub.close()
        sys.exit(0)

    pub = Publisher(cfg, args.print_only)

    # 剧本模式：交给 scenario_player 驱动目标物理量
    player = None
    if args.mode == "scenario":
        sys.path.insert(0, HERE)
        try:
            import scenario_player
        except ImportError as e:
            sys.exit(f"[ERR] 载入 scenario_player 失败: {e}")
        player = scenario_player.load(args.scenario)

    state = {"t": 0, "tips": 12.0 / 0.5, "disp": 0.0, "crack": 0.0,
             "water": 20.0, "pond": 0.0, "soil": 45.0, "tilt": 3.2,
             "rain_rate": 0.0, "disp_speed": 0.0, "crack_speed": 0.0,
             "water_speed": 0.0, "pond_speed": 0.0}

    print(f"[INFO] 模式={args.mode} print_only={args.print_only} interval={interval}s")
    print("[INFO] Ctrl+C 退出")

    n = 0
    try:
        while True:
            demo_sec = cal.demo_sec()

            if args.mode == "serial":
                raw = next(read_serial(hub))
                payloads = build_payloads(raw, cal, cfg, demo_sec)
            elif args.mode == "scenario":
                # 剧本直接给出标定后的物理量（可控），同时推进硬件执行器
                targets, cmds, offline = player.tick(demo_sec)
                payloads = player.to_payloads(targets)
                # 只上报本剧本生效隐患点下的设备，避免跨场景串台触发无关预警
                if player.hazards:
                    allowed = {d["code"] for d in cfg["devices"]
                               if d.get("hazard") in player.hazards}
                    payloads = {k: v for k, v in payloads.items() if k in allowed}
                for c in (offline or []):
                    payloads.pop(c, None)
                if cmds:
                    # 有真串口时直接本地下发（不依赖 broker 回环）；没端口才退回 MQTT 指令
                    if hub.ports:
                        bridge.handle({"actuators": cmds, "source": "scenario"})
                    else:
                        pub.publish_cmd(cmds)
            else:
                raw = synthetic_raw(state)
                payloads = build_payloads(raw, cal, cfg, demo_sec)

            for dev in cfg["devices"]:
                code = dev["code"]
                if code in payloads and payloads[code]:
                    pub.publish(code, payloads[code])

            n += 1
            if args.once or (args.steps and n >= args.steps):
                break
            time.sleep(interval)
    except KeyboardInterrupt:
        print("\n[INFO] 已停止")
    finally:
        bridge.close()
        hub.close()
        pub.close()


if __name__ == "__main__":
    main()
