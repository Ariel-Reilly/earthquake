# -*- coding: utf-8 -*-
"""沙盘四阶段演示驱动器（硬件在环）。

作用：按“待机 → 注意 → 警示 → 危险 → 解除”的顺序，把阶段指令通过 MQTT 下发给
      Node-A（水泵/水位）和 Node-C（灯带/蜂鸣器/单边舵机），让两块板子按同一节拍
      做出反应；同时可以把裂缝宽度等“本板没有的传感器量”按真实趋势注入，
      使平台侧的规则引擎和 AI 综合分析看到一条变化合理的曲线。

用法：
    python scripts/demo/stage_demo.py            # 全程约 3 分钟，自动推进
    python scripts/demo/stage_demo.py --step     # 每阶段停下，按回车继续（现场讲解用）
    python scripts/demo/stage_demo.py --keep     # 走完危险阶段后停住不解除
    python scripts/demo/stage_demo.py --reset    # 只把所有执行器复位到待机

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
        "hold": 12,
        "say": "灯带暗绿常亮、蜂鸣静音、舵机 0°、水泵不洒水——平台显示一切正常。",
    },
    {
        "name": "S1 注意（开始降雨）",
        "level": 1, "rain_mm": 12.0, "crack_mm": 0.6,
        "hold": 20,
        "say": "灯带转黄、蜂鸣单短声慢响、单边舵机抬到 15°，水泵仍不洒水。",
    },
    {
        "name": "S2 警示（持续降雨，土壤含水量上升）",
        "level": 2, "rain_mm": 38.0, "crack_mm": 1.8,
        "hold": 25,
        "say": "灯带转橙、蜂鸣双短声“滴滴”、舵机抬到 35°，水泵开始间歇滴灌（2s 开 / 4s 停）。",
    },
    {
        "name": "S3 危险（暴雨 + 裂缝扩展）",
        "level": 3, "rain_mm": 76.0, "crack_mm": 4.5,
        "hold": 30,
        "say": "灯带全红、蜂鸣滴哒滴哒急促、舵机抬到 55°，水泵大流量洒水（20s 开 / 5s 歇）。",
    },
    {
        "name": "S0' 解除（雨停，风险回落）",
        "level": 0, "rain_mm": 0.0, "crack_mm": 0.0,
        "hold": 8,
        "say": "全线回到待机：灯带暗绿、蜂鸣停、舵机回 0°、水泵停。",
    },
]


class Driver:
    def __init__(self, cfg: dict, host: str | None = None, port: int | None = None):
        self.host = host or cfg.get("EMQX_HOST", "127.0.0.1")
        self.port = int(port or cfg.get("EMQX_PORT", 11883))
        self.user = cfg.get("EMQX_USERNAME", "")
        self.password = cfg.get("EMQX_PASSWORD", "")
        self.cli = mqtt.Client(client_id="dg-stage-driver", protocol=mqtt.MQTTv311)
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
        # C 板：等级 → 灯带颜色 / 蜂鸣节奏 / 单边舵机角度（0/15/35/55）
        self.cmd("Node-C", {"actuators": {"level": lv, "drain": 1 if lv >= 2 else 0,
                                          "crack_mm": st["crack_mm"],
                                          "crack_rate": 0.8 if lv >= 2 else 0.0}})
        # A 板：等级 → 洒水策略（0/1 不洒，2 间歇，3 大流量）
        self.cmd("Node-A", {"actuators": {"level": lv}})

    def metrics(self, st: dict) -> None:
        """只补本板没有的量（裂缝宽度），其余指标一律由板子自己上报。

        同一设备码如果有两个发布方（脚本 + 板子），后写的一条会盖掉前一条，
        规则引擎取的是"最新一条"，两边数值不一致时预警就会抖动。
        所以这里不发雨量：SB-RAIN-01 由 A 板按真实喷淋时长累计。
        """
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
    ap.add_argument("--host", default=None)
    ap.add_argument("--port", type=int, default=None)
    args = ap.parse_args()

    cfg = load_env()
    d = Driver(cfg, args.host, args.port)
    print(f"[MQTT] {d.host}:{d.port} 已连接，按阶段下发")

    if not args.no_fresh and not args.reset:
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
    finally:
        d.close()
    print("\n演示结束")
    return 0


if __name__ == "__main__":
    sys.exit(main())