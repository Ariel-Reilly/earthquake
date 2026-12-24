# -*- coding: utf-8 -*-
"""御灾智巡 · 局域网演示状态控制器（运行在接入硬件的平台主机上）。

监听 0.0.0.0:8090，供局域网内任何设备通过 HTTP 调用：
    GET/POST /state/green    正常通电基线：关闭待确认预警 + 板 A 雨量清零 + 板 C 归零（绿灯静音）
    GET/POST /state/blue     蓝色关注：注入倾角越限生成 R004（平台蓝色提示，板 C 保持绿灯）
    GET/POST /state/yellow   黄色预警：注入位移速率生成 R005（平台黄 HUD + 板 C 黄闪/提示音）
    GET/POST /state/orange   橙色预警：板 C 注入裂缝 1.8mm → R007（平台橙 HUD + 板 C 橙闪 + 板 A 间歇水泵）
    GET/POST /state/red      红色预警：板 C 注入裂缝 4.5mm → R008（平台红 HUD + 板 C 红急闪 + 板 A 大流量）
    GET      /status         当前待确认预警与沙盘设备在线情况
    GET      /health         服务健康检查

状态全部走“平台规则引擎 → ActuatorCommandPublisher → 节点主题 → 板 A/板 C”真实闭环，
不直接指定板 C 等级（仅 green 复位时直接下发 0 级确保硬件立刻绿灯）。
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
if SCRIPT_DIR not in sys.path:
    sys.path.insert(0, SCRIPT_DIR)

from stage_demo import BACKEND, Driver, load_env  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(SCRIPT_DIR))
LISTEN_HOST = os.environ.get("DG_STATE_HOST", "0.0.0.0")
LISTEN_PORT = int(os.environ.get("DG_STATE_PORT", "8090"))
ADMIN_USER = os.environ.get("DG_ADMIN_USER", "admin")
ADMIN_PASSWORD = os.environ.get("DG_ADMIN_PASSWORD", "admin123")

STATE_RULES = {
    "green": None,
    "reset": None,
    "blue": "R004",
    "yellow": "R005",
    "orange": "R007",
    "red": "R008",
}
STATE_LEVEL = {"green": 0, "reset": 0, "blue": 0, "yellow": 1, "orange": 2, "red": 3}
STATE_LABEL = {
    "green": "绿色·正常待机",
    "reset": "绿色·正常待机",
    "blue": "蓝色·关注",
    "yellow": "黄色·预警",
    "orange": "橙色·预警",
    "red": "红色·预警",
}
STATE_LOCK = threading.Lock()
BOARD_STATE: dict[str, dict] = {}
CFG = load_env()


def start_board_observer() -> None:
    """后台常驻监听 Node-A / Node-C 的 state 主题，缓存最近状态供接口返回。"""
    import paho.mqtt.client as mqtt

    cli = mqtt.Client(client_id="dg-state-observer", protocol=mqtt.MQTTv311)
    user = CFG.get("EMQX_USERNAME", "")
    if user:
        cli.username_pw_set(user, CFG.get("EMQX_PASSWORD", ""))

    def on_connect(client, _userdata, _flags, rc, _properties=None):
        if rc == 0:
            client.subscribe([("disasterguard/Node-A/state", 1), ("disasterguard/Node-C/state", 1)])

    def on_message(_client, _userdata, msg):
        node = msg.topic.split("/")[-2]
        raw = msg.payload.decode("utf-8", "replace")
        try:
            BOARD_STATE[node] = json.loads(raw)
        except Exception:
            BOARD_STATE[node] = {"raw": raw}

    cli.on_connect = on_connect
    cli.on_message = on_message
    cli.connect(CFG.get("EMQX_HOST", "127.0.0.1"), int(CFG.get("EMQX_PORT", 11883)), 30)
    cli.loop_start()


def _call(path: str, method: str = "GET", body=None, token: str | None = None, timeout: int = 10):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(BACKEND + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def login() -> str:
    return _call("/api/auth/login", "POST", {"username": ADMIN_USER, "password": ADMIN_PASSWORD})["data"]["token"]


def pending_warnings(token: str) -> list[dict]:
    page = _call("/api/warnings?" + urllib.parse.urlencode(
        {"page": 1, "size": 100, "status": "待确认"}), token=token)
    return (page.get("data") or {}).get("records") or []


def close_all_pending(token: str) -> int:
    closed = 0
    for row in pending_warnings(token):
        wid = row.get("id")
        if wid is None:
            continue
        try:
            _call(f"/api/warnings/{wid}/close", "POST", {"reason": "局域网状态切换复位"}, token=token)
            closed += 1
        except urllib.error.HTTPError:
            pass
    return closed


def sandbox_devices(token: str) -> list[dict]:
    page = _call("/api/devices?" + urllib.parse.urlencode({"page": 1, "size": 100}), token=token)
    rows = (page.get("data") or {}).get("records") or []
    out = []
    for d in rows:
        code = str(d.get("deviceCode") or "")
        if code.startswith(("SB-", "WS-")):
            out.append({
                "deviceCode": code,
                "online": d.get("online") is True or d.get("onlineStatus") == "在线" or d.get("state") == "在线",
                "lastReportAt": d.get("lastReportAt"),
                "aiScore": d.get("aiScore"),
                "aiLevel": d.get("aiLevel"),
            })
    return out


def _latest_board_state(cli=None) -> dict:
    return json.loads(json.dumps(BOARD_STATE))


def _wait_board_state(predicate, timeout: float = 35.0) -> bool:
    """等待板卡真实回传状态跟上平台指令（弱网下 MQTT 下行可能有数秒延迟）。"""
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            if predicate():
                return True
        except (TypeError, ValueError, KeyError):
            pass
        time.sleep(0.25)
    return False


def _hardware_reset(driver: Driver) -> None:
    # 清理 blue/yellow 状态注入到平台指标表的模拟越限值（正常通电时板 C 本身也上报这些基线值）：
    # 否则设备离线时，陈旧注入值会在下一轮 30s 规则调度里重新生成蓝色/黄色预警。
    driver.cli.publish(
        "disasterguard/SB-INCL-01/data",
        json.dumps({"metrics": {"tilt_angle": 8.2}}), qos=1)
    driver.cli.publish(
        "disasterguard/SB-GNSS-01/data",
        json.dumps({"metrics": {
            "displacement_rate": 0.0,
            "displacement_total": 40.15,
            "slope": 32.0,
            "elevation_m": 245.0,
        }}), qos=1)

    # 直接下发 0 级确保即使当前没有未关闭预警，硬件也立刻回到绿灯待机。
    driver.cmd("Node-C", {"actuators": {
        "level": 0, "drain": 0, "crack_mm": 0, "crack_rate": 0,
    }})
    # rain_reset 为零板 A 上电以来的模拟累计雨量，正常通电显示绿色。
    driver.cmd("Node-A", {"actuators": {"level": 0, "rain_reset": 1}})


def _wait_for_warning(token: str, rule_code: str, timeout: float = 70.0, republish=None) -> dict | None:
    """等待规则引擎下一轮调度（cron 30s）生成目标预警。

    对于会被板卡真实上报覆盖的注入指标（blue / yellow），等待期间持续补发，
    保证调度器取到的最新值仍是越限值；拿到目标预警后立即停止补发。
    """
    deadline = time.time() + timeout
    last_pub = 0.0
    while time.time() < deadline:
        if republish is not None and (time.time() - last_pub) >= 0.25:
            republish()
            last_pub = time.time()
        for row in pending_warnings(token):
            if row.get("ruleCode") == rule_code:
                return row
        time.sleep(0.35)
    return None


def apply_state(state: str) -> dict:
    state = state.lower()
    if state not in STATE_RULES:
        raise ValueError(f"未知状态: {state}")
    with STATE_LOCK:
        token = login()
        driver = Driver(
            CFG,
            host=CFG.get("EMQX_HOST", "127.0.0.1"),
            port=int(CFG.get("EMQX_PORT", 11883)),
            platform_mode=True,
            client_id=f"dg-state-ctrl-{state}",
        )
        try:
            closed = close_all_pending(token)
            _hardware_reset(driver)
            time.sleep(1.2)
            # 复位后板 A/C 会立刻上报正常值；若此时有测试残留预警（例如极短蓝警）再清一次。
            extra_closed = close_all_pending(token)

            rule_code = STATE_RULES[state]
            target_warning = None
            message = "已复位为绿色正常待机"

            if state == "blue":
                # R004 阈值已是 tilt_angle > 12；单帧 13° 生成蓝色预警，硬件保持绿灯待机。
                # 板 C 每 2 秒会上报真实倾角 ~8°，调度器取最新值前需持续补发越限样本。
                def inject_blue():
                    driver.cli.publish(
                        "disasterguard/SB-INCL-01/data",
                        json.dumps({"metrics": {"tilt_angle": 13.0}}), qos=1)
                inject_blue()
                target_warning = _wait_for_warning(token, rule_code, republish=inject_blue)
                message = "已注入倾角越限，等待平台 R004 蓝色预警"
            elif state == "yellow":
                # R005 位移速率黄色预警：displacement_rate > 5。
                def inject_yellow():
                    driver.cli.publish(
                        "disasterguard/SB-GNSS-01/data",
                        json.dumps({"metrics": {
                            "displacement_rate": 12.0,
                            "displacement_total": 140.0,
                            "slope": 32.0,
                            "elevation_m": 245.0,
                        }}), qos=1)
                inject_yellow()
                target_warning = _wait_for_warning(token, rule_code, republish=inject_yellow)
                message = "已注入位移速率越限，等待平台 R005 黄色预警"
            elif state == "orange":
                driver.cmd("Node-C", {"actuators": {"crack_mm": 1.8, "crack_rate": 0.8}})
                target_warning = _wait_for_warning(token, rule_code)
                message = "已注入裂缝 1.8mm，等待平台 R007 橙色预警"
            elif state == "red":
                driver.cmd("Node-C", {"actuators": {"crack_mm": 4.5, "crack_rate": 0.8}})
                target_warning = _wait_for_warning(token, rule_code)
                message = "已注入裂缝 4.5mm，等待平台 R008 红色预警"
            elif state in ("green", "reset"):
                # 等板卡确认真正回到 0 级且裂缝清零，避免弱网下复位指令还在路上，
                # 30s 规则调度却先用旧的 crack_width=4.5 把橙/红预警重新建出来。
                _wait_board_state(
                    lambda: int(BOARD_STATE.get("Node-C", {}).get("level", -1)) == 0
                    and abs(float(BOARD_STATE.get("Node-C", {}).get("crack_mm", 1.0))) < 0.01
                    and int(BOARD_STATE.get("Node-A", {}).get("level", -1)) == 0,
                    timeout=35.0,
                )
                extra_closed += close_all_pending(token)

            # 给平台 ActuatorCommandPublisher → EMQX → 板卡留出真实响应时间；
            # 黄/橙/红必须等板卡回传实际等级后再返回，确保“双端报警”已落地。
            if state in ("yellow", "orange", "red"):
                expected_level = STATE_LEVEL[state]
                _wait_board_state(
                    lambda: int(BOARD_STATE.get("Node-C", {}).get("level", -1)) >= expected_level
                    and int(BOARD_STATE.get("Node-A", {}).get("level", -1)) >= expected_level,
                    timeout=35.0,
                )
            time.sleep(0.6)
            board_state = _latest_board_state(driver.cli)
            pending = pending_warnings(token)
            devices = sandbox_devices(token)
            online_codes = [d["deviceCode"] for d in devices if d["online"]]
            hw_online = any(c in online_codes for c in ("SB-INCL-01", "SB-CRACK-01", "SB-RAIN-01"))
            if target_warning is None and rule_code:
                message += "（超时未在待确认列表中找到目标规则）"
            result = {
                "ok": (rule_code is None) or (target_warning is not None),
                "state": state,
                "label": STATE_LABEL[state],
                "expectedLevel": STATE_LEVEL[state],
                "ruleCode": rule_code,
                "warning": target_warning,
                "pendingCount": len(pending),
                "pendingRules": [w.get("ruleCode") for w in pending],
                "closedWarnings": closed + extra_closed,
                "boardState": board_state,
                "sandboxOnline": online_codes,
                "hardwareOnline": hw_online,
                "message": message,
                "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
            }
            if rule_code and not hw_online:
                result["hint"] = "平台预警已生成，但沙盘设备当前离线，板 A/板 C 未收到无线指令"
            return result
        finally:
            driver.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "DisasterGuardState/1.0"

    def log_message(self, fmt, *args):
        print("[%s] %s" % (time.strftime("%H:%M:%S"), fmt % args), flush=True)

    def _send(self, code: int, payload):
        raw = (payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False, indent=2)).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8" if not isinstance(payload, str) else "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(raw)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.end_headers()

    def _handle(self):
        path = urllib.parse.urlparse(self.path).path.rstrip("/") or "/"
        if path == "/":
            self._send(200, "DisasterGuard LAN state controller\n"
                            "GET /health\nGET /status\n"
                            "GET|POST /state/green|reset|blue|yellow|orange|red\n")
            return
        if path == "/health":
            self._send(200, {"ok": True, "service": "disasterguard-state-controller", "port": LISTEN_PORT})
            return
        if path == "/status":
            try:
                token = login()
                pending = [{
                    "id": w.get("id"), "ruleCode": w.get("ruleCode"), "level": w.get("warningLevel"),
                    "hazardCode": w.get("hazardCode"), "triggerValue": w.get("triggerValue"),
                } for w in pending_warnings(token)]
                self._send(200, {
                    "ok": True,
                    "pending": pending,
                    "pendingCount": len(pending),
                    "sandboxDevices": sandbox_devices(token),
                    "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
                })
            except Exception as exc:
                self._send(500, {"ok": False, "error": str(exc)})
            return
        if path.startswith("/state/"):
            state = path.split("/", 2)[2].lower()
            if state not in STATE_RULES:
                self._send(404, {"ok": False, "error": f"未知状态: {state}", "states": sorted(STATE_RULES)})
                return
            print(f"[STATE] -> {state} ({STATE_LABEL[state]})", flush=True)
            try:
                res = apply_state(state)
                self._send(200 if res.get("ok") else 504, res)
            except Exception as exc:
                print(f"[STATE] {state} 失败: {exc}", flush=True)
                self._send(500, {"ok": False, "state": state, "error": str(exc)})
            return
        self._send(404, {"ok": False, "error": "not found"})

    do_GET = _handle
    do_POST = _handle


def main():
    start_board_observer()
    server = ThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), Handler)
    print(f"[LAN-STATE] listening on http://{LISTEN_HOST}:{LISTEN_PORT} (backend={BACKEND})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()