# -*- coding: utf-8 -*-
"""御灾智巡 · 现场五阶段演示脚本（绿色 -> 蓝色 -> 黄色 -> 橙色 -> 红色 -> 停止复位）

不依赖物理板卡也能跑通：
  - 通过 EMQX 的 disasterguard/<deviceCode>/data 主题上报沙盘设备指标（与真实设备上报同一入口）；
  - 平台 MqttDataSubscriber 入库 -> 规则引擎判定 -> 生成预警 -> WebSocket 推送前端 HUD 与声光；
  - 同时向 Node-A / Node-C 会话下发复位/停止指令，接了物理板卡时也会停止水泵和报警。

常用：
  python onsite_demo.py --check
  python onsite_demo.py --state green  --hold
  python onsite_demo.py --state blue   --hold
  python onsite_demo.py --state yellow --hold
  python onsite_demo.py --state orange --hold
  python onsite_demo.py --state red    --hold
  python onsite_demo.py --stop
  python onsite_demo.py --sequence --dwell 18
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import warnings

warnings.filterwarnings("ignore", category=DeprecationWarning)

ROOT = os.environ.get("DG_ROOT", r"E:\Projects\DisasterGuard")
BACKEND = os.environ.get("DG_BACKEND", "http://127.0.0.1:8080")
AI = os.environ.get("DG_AI", "http://127.0.0.1:8001")
ADMIN_USER = os.environ.get("DG_ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("DG_ADMIN_PASSWORD", "admin123")
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
RUNTIME_DIR = os.path.join(SCRIPT_DIR, ".runtime")
PID_FILE = os.path.join(RUNTIME_DIR, "demo.pid")
STATE_FILE = os.path.join(RUNTIME_DIR, "state.json")

# 沙盘设备基线（正常通电 / 绿色待机）
BASE_METRICS = {
    "SB-RAIN-01":  {"rainfall_24h": 12.0, "rainfall_6h": 2.0},
    "SB-SOIL-01":  {"soil_moisture": 45.0},
    "SB-GNSS-01":  {"displacement_rate": 0.3, "displacement_total": 40.15, "slope": 32.0, "elevation_m": 245.0},
    "SB-INCL-01":  {"tilt_angle": 8.2},
    "SB-CRACK-01": {"crack_width": 0.2, "crack_width_rate": 0.0},
    "WS-RIVER-01": {"water_level": 165.0, "rainfall_6h": 2.0},
    "SB-FLOOD-01": {"water_level": 0.0, "rainfall_6h": 2.0},
}

STAGES = {
    "green": {
        "title": "绿色 · 正常待机",
        "desc": "正常通电：雨量 12.0mm、含水 45.0%、位移 0.3mm/s、倾角 8.2°、裂缝 0.2mm",
        "overrides": {},
        "expect": [],
        "hud": "无预警、无弹窗、无声光，平台保持绿色正常态",
        "dwell": 10,
    },
    "blue": {
        "title": "蓝色 · 关注提示",
        "desc": "C 区危岩倾角升至 13.5°（超过 12° 阈值）",
        "overrides": {"SB-INCL-01": {"tilt_angle": 13.5}},
        "expect": [("R004", "HZ-SBOX-02")],
        "hud": "蓝色普通提示弹窗（3 秒后跳详情），不响警报音、不闪红光，硬件保持待机",
        "dwell": 12,
    },
    "yellow": {
        "title": "黄色 · 预警",
        "desc": "B 区 24h 雨量升至 53.0mm、含水 79.0%、位移 2.2mm/s",
        "overrides": {
            "SB-RAIN-01": {"rainfall_24h": 53.0, "rainfall_6h": 18.0},
            "SB-SOIL-01": {"soil_moisture": 79.0},
            "SB-GNSS-01": {"displacement_rate": 2.2, "displacement_total": 60.0, "slope": 32.0, "elevation_m": 245.0},
        },
        "expect": [("R001", "HZ-SBOX-01")],
        "hud": "黄色半透明阻断 HUD + 黄色底色光幕闪烁 + 较慢警报音（620/780Hz）",
        "dwell": 14,
    },
    "orange": {
        "title": "橙色 · 预警",
        "desc": "B 区 24h 雨量 84.0mm + 位移速率 6.4mm/s（双条件组合命中）",
        "overrides": {
            "SB-RAIN-01": {"rainfall_24h": 84.0, "rainfall_6h": 35.0},
            "SB-SOIL-01": {"soil_moisture": 89.0},
            "SB-GNSS-01": {"displacement_rate": 6.4, "displacement_total": 140.0, "slope": 32.0, "elevation_m": 245.0},
        },
        "expect": [("R002", "HZ-SBOX-01")],
        "hud": "橙色半透明阻断 HUD + 橙色底色光幕闪烁 + 中速警报音（740/980Hz）；同时会保留 R005 / R001 黄警",
        "dwell": 16,
    },
    "red": {
        "title": "红色 · 预警",
        "desc": "C 区危岩裂缝张开至 4.5mm（超过 3.0mm 红色阈值）",
        "overrides": {"SB-CRACK-01": {"crack_width": 4.5, "crack_width_rate": 0.8}},
        "expect": [("R008", "HZ-SBOX-02")],
        "hud": "红色半透明阻断 HUD + 红色底色光幕急闪 + 急促警报音（800/1000Hz）；同时会保留 R007 橙警",
        "dwell": 20,
    },
}
STAGE_ORDER = ["green", "blue", "yellow", "orange", "red"]


def load_env() -> dict:
    cfg = {}
    path = os.path.join(ROOT, ".env")
    if os.path.exists(path):
        for line in open(path, encoding="utf-8"):
            if "=" in line and not line.strip().startswith("#"):
                k, v = line.split("=", 1)
                cfg[k.strip()] = v.strip().strip('"').strip("'")
    return cfg


CFG = load_env()


def api(path: str, method: str = "GET", body=None, token: str | None = None, timeout: int = 10):
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BACKEND + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def login() -> str:
    return api("/api/auth/login", "POST", {"username": ADMIN_USER, "password": ADMIN_PASSWORD})["data"]["token"]


def pending_warnings(token: str) -> list[dict]:
    page = api("/api/warnings?" + urllib.parse.urlencode({"page": 1, "size": 100, "status": "待确认"}), token=token)
    return (page.get("data") or {}).get("records") or []


def sandbox_pending(token: str) -> list[dict]:
    return [w for w in pending_warnings(token) if str(w.get("hazardCode", "")).startswith("HZ-SBOX-")]


def close_sandbox_pending(token: str) -> int:
    closed = 0
    for w in sandbox_pending(token):
        wid = w.get("id")
        if wid is None:
            continue
        try:
            api(f"/api/warnings/{wid}/close", "POST", {"reason": "现场沙盘阶段切换复位"}, token=token)
            closed += 1
        except urllib.error.HTTPError:
            pass
    return closed


def make_mqtt():
    import paho.mqtt.client as mqtt
    host = CFG.get("EMQX_HOST", "127.0.0.1")
    port = int(CFG.get("EMQX_PORT", "11883"))
    cli = mqtt.Client(client_id=f"dg-onsite-demo-{os.getpid()}", protocol=mqtt.MQTTv311)
    user = CFG.get("EMQX_USERNAME", "")
    if user:
        cli.username_pw_set(user, CFG.get("EMQX_PASSWORD", ""))
    cli.connect(host, port, 30)
    cli.loop_start()
    return cli, host, port


def frame_for(state: str) -> dict:
    data = {dev: dict(metrics) for dev, metrics in BASE_METRICS.items()}
    for dev, patch in STAGES[state]["overrides"].items():
        data.setdefault(dev, {}).update(patch)
    return data


def publish_frame(cli, data: dict) -> None:
    for dev, metrics in data.items():
        cli.publish(f"disasterguard/{dev}/data", json.dumps({"metrics": metrics}), qos=1)


def send_stop_commands(cli) -> None:
    # 接了物理板卡时让板 A 停泵、板 C 回绿灯静音；未接板卡也能安全执行
    cli.publish("disasterguard/sandbox/cmd/Node-C",
                json.dumps({"actuators": {"level": 0, "drain": 0, "crack_mm": 0, "crack_rate": 0}}), qos=1)
    cli.publish("disasterguard/sandbox/cmd/Node-A",
                json.dumps({"actuators": {"level": 0, "rain_reset": 1}}), qos=1)


def wait_for_expect(token: str, expect: list[tuple[str, str]], timeout: float = 45.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        rows = sandbox_pending(token)
        for rc, hz in expect:
            for w in rows:
                if w.get("ruleCode") == rc and w.get("hazardCode") == hz:
                    return w, rows
        time.sleep(1.0)
    return None, sandbox_pending(token)


def kill_previous() -> None:
    os.makedirs(RUNTIME_DIR, exist_ok=True)
    if not os.path.exists(PID_FILE):
        return
    try:
        pid = int(open(PID_FILE).read().strip())
    except Exception:
        pid = None
    if not pid or pid == os.getpid():
        return
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             f"(Get-CimInstance Win32_Process -Filter 'ProcessId={pid}').CommandLine"],
            capture_output=True, text=True, timeout=5)
        if "onsite_demo.py" in (out.stdout or ""):
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, timeout=10)
    except Exception:
        pass
    try:
        os.remove(PID_FILE)
    except OSError:
        pass


def write_state(state: str, detail: dict) -> None:
    os.makedirs(RUNTIME_DIR, exist_ok=True)
    with open(STATE_FILE, "w", encoding="utf-8") as f:
        json.dump({"state": state, "pid": os.getpid(), "ts": time.strftime("%Y-%m-%d %H:%M:%S"), **detail},
                  f, ensure_ascii=False, indent=2)


def apply_stage(token: str, cli, state: str, wait_timeout: float = 45.0) -> tuple[bool, dict]:
    st = STAGES[state]
    print(f"\n{'=' * 62}")
    print(f"阶段：{st['title']}")
    print(f"数据：{st['desc']}")
    print("=" * 62, flush=True)
    data = frame_for(state)
    # 先发两轮当前阶段指标，覆盖上一阶段的最新值，再关闭上一阶段的待确认预警
    for _ in range(2):
        publish_frame(cli, data)
        time.sleep(0.8)
    closed = close_sandbox_pending(token)
    if closed:
        print(f"已关闭上一阶段待确认预警 {closed} 条")
    if state == "green":
        send_stop_commands(cli)
        print("  平台：正常待机（无预警）")
        print(f"  预期 HUD：{st['hud']}")
        write_state(state, {"closed": closed, "pending": len(sandbox_pending(token))})
        return True, {"closed": closed, "rows": []}

    print(f"  等待规则引擎判定（每 5 秒一轮，最多 {int(wait_timeout)} 秒）...", flush=True)
    deadline = time.time() + wait_timeout
    hit = None
    rows = []
    last_pub = 0.0
    while time.time() < deadline:
        if time.time() - last_pub >= 2.0:
            publish_frame(cli, data)
            last_pub = time.time()
        rows = sandbox_pending(token)
        for rc, hz in st["expect"]:
            for w in rows:
                if w.get("ruleCode") == rc and w.get("hazardCode") == hz:
                    hit = w
                    break
            if hit:
                break
        if hit:
            break
        time.sleep(1.0)

    if hit:
        lvl = hit.get("level") or hit.get("warningLevel") or ""
        print(f"  ✅ 命中：{hit.get('ruleCode')} / {lvl} / {hit.get('hazardCode')} / 状态 {hit.get('status')}")
        others = [w for w in rows if w.get("id") != hit.get("id")]
        for w in others:
            print(f"     同时存在：{w.get('ruleCode')} / {w.get('level')} / {w.get('hazardCode')}")
        print(f"  平台 HUD：{st['hud']}")
        write_state(state, {"rule": hit.get("ruleCode"), "level": lvl, "hazard": hit.get("hazardCode"),
                            "pendingRules": [w.get("ruleCode") for w in rows]})
        return True, {"hit": hit, "rows": rows, "closed": closed}
    else:
        print(f"  ❌ 超时：未在待确认列表中发现目标预警 {st['expect']}")
        print(f"     当前待确认：{[(w.get('ruleCode'), w.get('hazardCode')) for w in rows]}")
        write_state(state, {"error": "timeout", "pendingRules": [w.get("ruleCode") for w in rows]})
        return False, {"rows": rows, "closed": closed}


def do_stop() -> int:
    kill_previous()
    cli, host, port = make_mqtt()
    try:
        token = login()
        closed = close_sandbox_pending(token)
        base = frame_for("green")
        for _ in range(3):
            send_stop_commands(cli)
            publish_frame(cli, base)
            time.sleep(1.0)
        time.sleep(1.5)
        extra = close_sandbox_pending(token)
        rows = sandbox_pending(token)
        print("=" * 62)
        print("停止并复位：已停止演示进程，板 A 停泵/雨量清零，板 C 绿灯静音")
        print(f"  关闭待确认预警：{closed + extra} 条")
        print(f"  当前待确认（沙盘）：{len(rows)} 条 -> {[w.get('ruleCode') for w in rows]}")
        print("  平台状态：绿色正常待机（无 HUD、无警报音）")
        print("=" * 62)
        write_state("stopped", {"pending": len(rows)})
        try:
            os.remove(PID_FILE)
        except OSError:
            pass
        return 0 if not rows else 2
    finally:
        cli.loop_stop()
        cli.disconnect()


def do_check() -> int:
    import socket
    checks = [("前端 5173", "127.0.0.1", 5173), ("后端 8080", "127.0.0.1", 8080), ("AI 8001", "127.0.0.1", 8001),
              ("EMQX 11883", "127.0.0.1", 11883), ("PostgreSQL 15432", "127.0.0.1", 15432), ("MinIO 19000", "127.0.0.1", 19000)]
    ok_all = True
    print("=" * 62)
    print("御灾智巡 · 现场演示前自检")
    print("=" * 62)
    for name, host, port in checks:
        s = socket.socket()
        s.settimeout(2)
        try:
            s.connect((host, port))
            print(f"  [OK]   {name}")
        except Exception:
            print(f"  [FAIL] {name} 未监听")
            ok_all = False
        finally:
            s.close()
    try:
        r = api("/api/system/health")
        print(f"  [OK]   后端健康：{r.get('data', {}).get('status')}")
        token = login()
        rows = sandbox_pending(token)
        print(f"  [OK]   管理员登录成功；当前沙盘待确认预警 {len(rows)} 条")
    except Exception as exc:
        print(f"  [FAIL] 后端接口/登录失败：{exc}")
        ok_all = False
    try:
        req = urllib.request.urlopen(AI + "/api/ai/model/health", timeout=5)
        body = json.loads(req.read().decode())
        models = body.get("results", {})
        bad = [k for k, v in models.items() if not v.get("ok")]
        print(f"  [OK]   AI 模型健康：{len(models)} 个模型，异常 {bad or '无'}")
    except Exception as exc:
        print(f"  [FAIL] AI 8001 健康检查失败：{exc}")
        ok_all = False
    print("=" * 62)
    print("就绪：双击 01~05 切换阶段，或双击「一键自动演示」；红色后双击「06-停止并复位」。")
    print("浏览器：http://localhost:5173 （账号 admin / admin123）")
    return 0 if ok_all else 1


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--state", choices=STAGE_ORDER)
    ap.add_argument("--hold", action="store_true", help="保持当前阶段并持续补发数据，直到下一阶段或停止")
    ap.add_argument("--sequence", action="store_true", help="自动按 绿色→蓝→黄→橙→红 演示，最后保持红色")
    ap.add_argument("--dwell", type=float, default=0, help="自动演示每阶段保持秒数（默认用脚本内 dwell）")
    ap.add_argument("--stop", action="store_true")
    ap.add_argument("--check", action="store_true")
    args = ap.parse_args()

    if args.check:
        return do_check()
    if args.stop:
        return do_stop()

    os.makedirs(RUNTIME_DIR, exist_ok=True)
    kill_previous()
    open(PID_FILE, "w").write(str(os.getpid()))
    cli, host, port = make_mqtt()
    try:
        token = login()
        print(f"[MQTT] {host}:{port} 已连接；[平台] {BACKEND} 管理员登录成功")
        if args.sequence:
            for state in STAGE_ORDER:
                ok, _ = apply_stage(token, cli, state)
                if not ok:
                    print("自动演示中断：请检查规则引擎/设备在线状态。")
                    return 1
                dwell = args.dwell if args.dwell > 0 else STAGES[state]["dwell"]
                if state == "red":
                    print(f"\n红色预警已保持，持续补发红色阶段数据。双击「06-停止并复位」可停止设备并回到绿色。")
                    data = frame_for("red")
                    while True:
                        publish_frame(cli, data)
                        time.sleep(2.0)
                print(f"  保持 {int(dwell)} 秒后进入下一阶段...（按 Ctrl+C 可中止）", flush=True)
                end = time.time() + dwell
                data = frame_for(state)
                while time.time() < end:
                    publish_frame(cli, data)
                    time.sleep(2.0)
            return 0

        if not args.state:
            ap.print_help()
            return 1
        ok, _ = apply_stage(token, cli, args.state)
        if not args.hold:
            if not ok:
                return 1
            time.sleep(1.0)
            print("未指定 --hold，阶段已触发；如需保持并持续上报请加 --hold 或使用桌面 .cmd。")
            return 0
        data = frame_for(args.state)
        print("阶段保持中：持续每 2 秒补发当前阶段数据。切换下一阶段请双击对应编号；"
              "结束请双击「06-停止并复位」。按 Ctrl+C 退出本终端。", flush=True)
        while True:
            publish_frame(cli, data)
            time.sleep(2.0)
    except KeyboardInterrupt:
        print("\n已停止本终端（平台状态未复位；如需回到绿色请运行停止脚本）。")
        return 0
    finally:
        try:
            cli.loop_stop()
            cli.disconnect()
        except Exception:
            pass
        try:
            if os.path.exists(PID_FILE) and int(open(PID_FILE).read().strip()) == os.getpid():
                os.remove(PID_FILE)
        except Exception:
            pass


if __name__ == "__main__":
    sys.exit(main())