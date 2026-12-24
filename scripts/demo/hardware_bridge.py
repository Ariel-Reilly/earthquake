# -*- coding: utf-8 -*-
"""当前 A+C 双板硬件的演示补齐桥（运行在 PC 端，不修改/不烧录板子）。

现状：
  - 板 A 直接通过 WiFi 上报 SB-RAIN-01 / WS-RIVER-01 / SB-FLOOD-01；
  - 板 C 直接通过 WiFi 上报 SB-INCL-01 / SB-CRACK-01；
  - 当前在网板 C 固件串口里已经有土壤 ADC 与 MPU 倾角，但尚未直接发布
    SB-SOIL-01（土壤含水率）与 SB-GNSS-01（倾角代理位移）；
  - 板 C 升级到 fw_ver=2 后自己会发这两路，本桥检测到 fw_ver>=2 会自动让位，
    不会重复覆盖平台数据。

本脚本只读取板 C 的 USB 串口 JSON，把缺失的两路按平台既有口径补齐：
  soil_moisture = clamp((dry_adc - adc) / (dry_adc - wet_adc) * 100)
  displacement_* = MPU 倾角相对基线的变化 × 等效摆臂 120mm（演示级代理，不是 GNSS 实测）

用法（项目根目录）：
  ai-service/.venv/Scripts/python.exe scripts/demo/hardware_bridge.py
  ai-service/.venv/Scripts/python.exe scripts/demo/hardware_bridge.py --serial-port COM15
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
import time

import paho.mqtt.client as mqtt
import serial

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

# 与 gateway/config.yaml calibration 保持一致
SOIL_DRY_ADC = 2900.0
SOIL_WET_ADC = 1180.0
DISP_ARM_MM = 120.0
DISP_EMA_ALPHA = 0.15
DISP_DEADBAND_MM = 0.08
DISP_RATE_MAX = 200.0
SLOPE_DEG = 32.0
ELEVATION_M = 245.0


def load_env() -> dict:
    cfg = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


def clamp(v: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, v))


class Bridge:
    def __init__(self, mqtt_host: str, mqtt_port: int, user: str, password: str):
        self.cli = mqtt.Client(client_id="dg-hardware-bridge", protocol=mqtt.MQTTv311)
        if user:
            self.cli.username_pw_set(user, password)
        self.cli.connect(mqtt_host, mqtt_port, 30)
        self.cli.loop_start()
        self.tilt_ema: float | None = None
        self.disp_base = 0.0
        self.disp_prev_raw = 0.0
        self.disp_total = 0.0
        self.disp_rate = 0.0
        self.disp_prev_ms = 0
        self.last_log = 0.0

    def publish(self, topic: str, metrics: dict) -> None:
        self.cli.publish(topic, json.dumps({"metrics": metrics}, ensure_ascii=False), qos=1)

    def handle_line(self, line: str) -> None:
        line = line.strip()
        if not line.startswith("{"):
            return
        try:
            d = json.loads(line)
        except Exception:
            return
        if d.get("node") != "Node-C" and "soil1_adc" not in d:
            return

        # 新固件（fw_ver>=2）已经自己发布 SB-SOIL-01 与 SB-GNSS-01，桥只观察不重复发
        fw_ver = int(d.get("fw_ver", 0) or 0)
        if fw_ver >= 2:
            self._log(d, d.get("soil_moisture"), d.get("disp_total_mm"), d.get("disp_rate_mm_h"), "固件直发")
            return

        soil1 = d.get("soil1_adc")
        soil2 = d.get("soil2_adc")
        if soil1 is not None and soil2 is not None:
            adc = (float(soil1) + float(soil2)) / 2.0
            moisture = clamp((SOIL_DRY_ADC - adc) / (SOIL_DRY_ADC - SOIL_WET_ADC) * 100.0, 0.0, 100.0)
            self.publish("disasterguard/SB-SOIL-01/data", {"soil_moisture": round(moisture, 1)})

        tilt1 = d.get("tilt1_deg")
        tilt2 = d.get("tilt2_deg")
        if tilt1 is not None or tilt2 is not None:
            vals = [abs(float(v)) for v in (tilt1, tilt2) if v is not None and v != "null"]
            if vals:
                self._update_displacement(max(vals))
                self.publish("disasterguard/SB-GNSS-01/data", {
                    "displacement_rate": round(self.disp_rate, 2),
                    "displacement_total": round(self.disp_total, 2),
                    "slope": SLOPE_DEG,
                    "elevation_m": ELEVATION_M,
                })
                self._log(d, moisture_if_defined(d, soil1, soil2), self.disp_total, self.disp_rate, "桥接补齐")

    def _update_displacement(self, tilt_abs: float) -> None:
        if self.tilt_ema is None:
            self.tilt_ema = tilt_abs
            self.disp_base = tilt_abs
            self.disp_prev_raw = 0.0
            self.disp_prev_ms = int(time.time() * 1000)
            return
        self.tilt_ema += DISP_EMA_ALPHA * (tilt_abs - self.tilt_ema)
        raw_total = abs(self.tilt_ema - self.disp_base) * DISP_ARM_MM * math.pi / 180.0
        if raw_total > self.disp_total:
            self.disp_total = raw_total
        now_ms = int(time.time() * 1000)
        dt_h = (now_ms - self.disp_prev_ms) / 3600000.0
        delta = raw_total - self.disp_prev_raw
        if abs(delta) < DISP_DEADBAND_MM:
            delta = 0.0
        if dt_h > 0 and delta > 0:
            self.disp_rate = min(DISP_RATE_MAX, delta / dt_h)
        elif delta <= 0:
            self.disp_rate = 0.0
        self.disp_prev_raw = raw_total
        self.disp_prev_ms = now_ms

    def _log(self, d: dict, soil, total, rate, tag: str) -> None:
        now = time.time()
        if now - self.last_log < 10:
            return
        self.last_log = now
        print(
            f"[BRIDGE] {tag} tilt1={d.get('tilt1_deg')}° soil={soil if soil is not None else '-'}% "
            f"disp={total if total is not None else '-'}mm rate={rate if rate is not None else '-'}mm/h "
            f"hw_level={d.get('level')} tilt1={d.get('tilt1_deg')}",
            flush=True,
        )

    def close(self) -> None:
        try:
            self.cli.loop_stop()
            self.cli.disconnect()
        except Exception:
            pass


def moisture_if_defined(d: dict, soil1, soil2):
    if soil1 is None or soil2 is None:
        return d.get("soil_moisture")
    adc = (float(soil1) + float(soil2)) / 2.0
    return round(clamp((SOIL_DRY_ADC - adc) / (SOIL_DRY_ADC - SOIL_WET_ADC) * 100.0, 0.0, 100.0), 1)


def open_serial(port_name: str, baud: int) -> serial.Serial:
    s = serial.Serial(port_name, baud, timeout=0.5)
    # 不拉 DTR/RTS：避免把 ESP32-S3 原生 USB CDC 拉进复位/下载状态
    return s


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--serial-port", default=os.environ.get("DG_NODE_C_PORT", "COM15"))
    ap.add_argument("--baud", type=int, default=115200)
    ap.add_argument("--mqtt-host", default=os.environ.get("DG_MQTT_HOST", "127.0.0.1"))
    ap.add_argument("--mqtt-port", type=int, default=int(os.environ.get("DG_MQTT_PORT", "11883")))
    args = ap.parse_args()

    cfg = load_env()
    host = args.mqtt_host or cfg.get("EMQX_HOST", "127.0.0.1")
    port = args.mqtt_port or int(cfg.get("EMQX_PORT", 11883))
    user = cfg.get("EMQX_USERNAME", "")
    password = cfg.get("EMQX_PASSWORD", "")

    bridge = Bridge(host, port, user, password)
    print(f"[BRIDGE] MQTT={host}:{port} 串口={args.serial_port}（只读 Node-C，不重启/不烧录）", flush=True)
    ser = None
    try:
        while True:
            try:
                if ser is None or not ser.is_open:
                    ser = open_serial(args.serial_port, args.baud)
                    print(f"[BRIDGE] 已打开 {args.serial_port}", flush=True)
                raw = ser.readline()
                if raw:
                    bridge.handle_line(raw.decode("utf-8", "replace"))
            except (serial.SerialException, OSError) as exc:
                print(f"[BRIDGE] 串口异常，2s 后重试: {exc}", flush=True)
                try:
                    if ser and ser.is_open:
                        ser.close()
                except Exception:
                    pass
                ser = None
                time.sleep(2)
            except KeyboardInterrupt:
                break
    finally:
        if ser and ser.is_open:
            ser.close()
        bridge.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())