# -*- coding: utf-8 -*-
"""沙盘四阶段演示驱动器（硬件在环）。

默认走「平台驱动」链路：
  1. 本脚本只给板 C 注入本板没有的裂缝模拟量、给板 A 下发水泵阶段（板 A 无报警执行器）；
  2. 板 C 自己上报 SB-INCL-01 / SB-CRACK-01 / SB-SOIL-01 / SB-GNSS-01，板 A 上报雨量/水位/积水；
  3. 平台规则引擎生成预警 → WebSocket 弹窗/警报音 → 后端 ActuatorCommandPublisher
     发 MQTT 节点主题 → 板 C 灯带 + 蜂鸣器 + 舵机自动响应。
  --direct 保留旧的「脚本直接指定板 C 等级」模式，仅用于离线硬件自检。

用法：
    python scripts/demo/stage_demo.py            # 平台驱动，全程约 2 分钟
    python scripts/demo/stage_demo.py --step     # 每阶段停下，按回车继续（现场讲解用）
    python scripts/demo/stage_demo.py --only 2   # 只跑某一阶段并保持
    python scripts/demo/stage_demo.py --keep     # 走完危险阶段后停住不解除
    python scripts/demo/stage_demo.py --reset    # 只把所有执行器复位到待机
    python scripts/demo/stage_demo.py --direct   # 脚本直接控板（不经过平台预警）

MQTT 目标：EMQX（默认取 .env 的 EMQX_*），命令主题
    disasterguard/sandbox/cmd/Node-A
    disasterguard/sandbox/cmd/Node-C
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

import paho.mqtt.client as mqtt

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BACKEND = os.environ.get("DG_BACKEND", "http://127.0.0.1:8080")


def load_env() -> dict:
    cfg = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


# 每个阶段的“环境 → 执行器”对应关系
#   rain_mm   ：本轮累计雨量（mm），映射到水泵洒水量
#   crack_mm  ：裂缝宽度（mm），模拟坡体开裂逐步张开
#   level     ：预警等级，决定灯带颜色 / 蜂鸣节奏 / 单边舵机角度
STAGES = [
    {
        "name": "S0 待机（晴，坡体稳定）",
        "level": 0, "rain_mm": 0.0, "crack_mm": 0.0,
        "hold": 10,
        "say": "裂缝归零、水泵停；平台持续评估真实倾角/土壤，蓝色提示不驱动硬件，板 C 保持待机。",
    },
    {
        "name": "S1 注意（裂缝初现 0.6mm，未达预警阈值）",
        "level": 1, "rain_mm": 12.0, "crack_mm": 0.6,
        "hold": 15,
        "say": "板 C 注入裂缝 0.6mm（演示模拟量），平台数据曲线开始变化，暂不生成预警，硬件保持待机。",
    },
    {
        "name": "S2 警示（裂缝张开 >1.5mm，触发 R007 橙色）",
        "level": 2, "rain_mm": 38.0, "crack_mm": 1.8,
        "hold": 35,
        "say": "板 C 裂缝 1.8mm → 平台 R007 橙色预警 → 平台弹窗 + 硬件橙灯/双短声/舵机自动响应；板 A 同时开始间歇喷淋模拟降雨。",
    },
    {
        "name": "S3 危险（裂缝贯通 >3.0mm，触发 R008 红色）",
        "level": 3, "rain_mm": 76.0, "crack_mm": 4.5,
        "hold": 35,
        "say": "板 C 裂缝 4.5mm → 平台 R008 红色预警 → 平台满屏警报音 + 硬件红灯/急促滴哒/舵机自动响应；板 A 大流量洒水模拟暴雨。",
    },
    {
        "name": "S0' 解除（裂缝回零，人工/平台关闭后复位）",
        "level": 0, "rain_mm": 0.0, "crack_mm": 0.0,
        "hold": 10,
        "say": "裂缝与水泵复位；平台关闭本轮橙色/红色预警后，硬件聚合等级归零，回到待机绿灯静音。",
    },
]


class Driver:
    def __init__(self, cfg: dict, host: str | None = None, port: int | None = None,
                 platform_mode: bool = True, client_id: str | None = None):
        self.host = host or cfg.get("EMQX_HOST", "127.0.0.1")
        self.port = int(port or cfg.get("EMQX_PORT", 11883))
        self.user = cfg.get("EMQX_USERNAME", "")
        self.password = cfg.get("EMQX_PASSWORD", "")
        self.platform_mode = platform_mode
        # 每次连接用独立 client_id，避免局域网脚本连续切换状态时互相踢下线
        self.cli = mqtt.Client(client_id=client_id or f"dg-stage-driver-{int(time.time() * 1000) % 1000000}",
                               protocol=mqtt.MQTTv311)
        if self.user:
            self.cli.username_pw_set(self.user, self.password)
        self.cli.connect(self.host, self.port, 30)
        self.cli.loop_start()

    def cmd(self, node: str, payload: dict) -> None:
        topic = f"disasterguard/sandbox/cmd/{node}"
        self.cli.publish(topic, json.dumps(payload, ensure_ascii=False), qos=1)
        print(f"    → {node}: {json.dumps(payload, ensure_ascii=False)}")

    def stage(self, st: dict) -> None:
        lv = st["level"]
        if self.platform_mode:
            # 板 C：只注入“本板没有的”裂缝模拟量；灯带/蜂鸣器/舵机等级由平台预警下发，
            # 这样现场看到的是平台→硬件的真实闭环，而不是脚本直接控板。
            self.cmd("Node-C", {"actuators": {
                "crack_mm": st["crack_mm"],
                "crack_rate": 0.8 if lv >= 2 else 0.0,
            }})
            # 板 A：没有蜂鸣器/灯带，仅用阶段等级驱动水泵做雨量/水位模拟（0/1 停，2 间歇，3 大流量）
            # level=0 时附带 rain_reset：已烧录新版板 A 固件时清零上电累计雨量；
            # 旧固件不认识该字段会安全忽略（请演示前手动重启一次板 A 清掉内存中累计值）。
            node_a = {"level": lv}
            if lv == 0:
                node_a["rain_reset"] = 1
            self.cmd("Node-A", {"actuators": node_a})
            return
        # 旧直控模式（离线自检）：两块板都直接按脚本等级动作
        self.cmd("Node-C", {"actuators": {"level": lv, "drain": 1 if lv >= 2 else 0,
                                          "crack_mm": st["crack_mm"],
                                          "crack_rate": 0.8 if lv >= 2 else 0.0}})
        node_a = {"level": lv}
        if lv == 0:
            node_a["rain_reset"] = 1
        self.cmd("Node-A", {"actuators": node_a})

    def metrics(self, st: dict) -> None:
        """旧直控模式保留兼容；平台模式下裂缝由板 C 自己上报，不再重复写同一设备。"""
        if self.platform_mode:
            return
        self.cli.publish("disasterguard/SB-CRACK-01/data",
                         json.dumps({"metrics": {"crack_width": st["crack_mm"],
                                                 "crack_width_rate": 0.8 if st["level"] >= 2 else 0.0}}), qos=1)

    def close(self) -> None:
        self.cli.loop_stop()
        self.cli.disconnect()


def reset_warnings(user: str = "admin", password: str = "admin123") -> int:
    """把上一场遗留的「待确认」预警关掉。

    规则引擎对同一规则 + 灾害点做了去重：只要旧的待确认预警还在，
    同样的越限不会再生成新事件，前端也就不会有新的弹窗。演示前清一次场，
    每种等级才能重新走一遍「新预警 → 弹窗/红屏」。
    """
    def call(path, method="GET", body=None, token=None):
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(BACKEND + path, data=data, method=method)
        req.add_header("Content-Type", "application/json")
        if token:
            req.add_header("Authorization", "Bearer " + token)
        with urllib.request.urlopen(req, timeout=10) as r:
            return json.loads(r.read().decode())

    try:
        token = call("/api/auth/login", "POST", {"username": user, "password": password})["data"]["token"]
        page = call("/api/warnings?" + urllib.parse.urlencode(
            {"page": 1, "size": 100, "status": "待确认"}), token=token)
        rows = (page.get("data") or {}).get("records") or []
        closed = 0
        for row in rows:
            wid = row.get("id")
            if wid is None:
                continue
            try:
                call(f"/api/warnings/{wid}/close", "POST", {}, token)
                closed += 1
            except urllib.error.HTTPError:
                pass
        return closed
    except Exception as exc:  # 平台没起也不该挡住硬件演示
        print(f"[WARN] 清理历史预警失败（不影响硬件）：{exc}")
        return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--step", action="store_true", help="每阶段停住，按回车继续")
    ap.add_argument("--keep", action="store_true", help="走完危险阶段后不解除")
    ap.add_argument("--reset", action="store_true", help="只复位到待机")
    ap.add_argument("--no-fresh", action="store_true", help="不清理上一场遗留的待确认预警")
    ap.add_argument("--only", type=int, default=None,
                    help="只跑某一个阶段并保持：1=S1 注意 2=S2 警示 3=S3 危险 0=S0 待机")
    ap.add_argument("--direct", action="store_true",
                    help="旧直控模式：脚本直接下发板 C 等级，不经过平台预警（仅离线自检）")
    ap.add_argument("--host", default=None)
    ap.add_argument("--port", type=int, default=None)
    args = ap.parse_args()

    cfg = load_env()
    platform_mode = not args.direct
    d = Driver(cfg, args.host, args.port, platform_mode=platform_mode)
    print(f"[MQTT] {d.host}:{d.port} 已连接，模式={'平台驱动（双端报警）' if platform_mode else '脚本直控'}")

    if not args.no_fresh:
        n = reset_warnings()
        if n:
            print(f"[平台] 已关闭上一场遗留的待确认预警 {n} 条，本次会重新触发弹窗")

    try:
        if args.reset:
            d.stage(STAGES[0])
            d.metrics(STAGES[0])
            print("已复位到待机")
            return 0

        if args.only is not None:
            st = next((s for s in STAGES if s["level"] == args.only), STAGES[0])
            print(f"\n=== {st['name']} ===")
            print(f"    {st['say']}")
            d.stage(st)
            print("    （单阶段模式：保持该状态，Ctrl+C 结束；切下一阶段用 --only N）")
            while True:
                d.metrics(st)
                time.sleep(4)

        for st in STAGES:
            if args.keep and st["level"] == 0 and st is STAGES[-1]:
                print("\n[KEEP] 保持危险阶段，不解除")
                break
            print(f"\n=== {st['name']} ===")
            print(f"    {st['say']}")
            d.stage(st)
            # 阶段内每 4 秒补一帧指标，曲线连续而不是跳变
            steps = max(1, st["hold"] // 4)
            for i in range(steps):
                d.metrics(st)
                time.sleep(st["hold"] / steps)
            if args.step and st is not STAGES[-1]:
                input("    —— 按回车进入下一阶段 ——")
        if platform_mode and not args.keep and not args.no_fresh:
            n = reset_warnings()
            if n:
                print(f"[平台] 本轮演示结束，已关闭待确认预警 {n} 条并同步硬件复位")
    finally:
        d.close()
    print("\n演示结束")
    return 0


if __name__ == "__main__":
    sys.exit(main())