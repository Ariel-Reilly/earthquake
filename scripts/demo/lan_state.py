# -*- coding: utf-8 -*-
"""局域网状态切换客户端（零第三方依赖，任何装有 Python 3 的局域网设备可运行）。

示例：
    python lan_state.py green
    python lan_state.py orange --host 192.168.43.5
    python lan_state.py red
    python lan_state.py status
"""
from __future__ import annotations

import argparse
import json
import sys
import urllib.error
import urllib.request

STATES = ("green", "reset", "blue", "yellow", "orange", "red", "status", "health")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("state", choices=STATES, help="目标状态或查询命令")
    ap.add_argument("--host", default="192.168.43.5", help="运行状态控制器的主机局域网 IP")
    ap.add_argument("--port", type=int, default=8090)
    ap.add_argument("--timeout", type=int, default=125)
    args = ap.parse_args()

    path = f"/{args.state}" if args.state in ("status", "health") else f"/state/{args.state}"
    url = f"http://{args.host}:{args.port}{path}"
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=args.timeout) as resp:
            body = resp.read().decode("utf-8")
            print(json.dumps(json.loads(body), ensure_ascii=False, indent=2))
            return 0
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", "replace")
        print(body, file=sys.stderr)
        return 2
    except Exception as exc:
        print(f"调用 {url} 失败: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())