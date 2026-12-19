# -*- coding: utf-8 -*-
"""只观测：订阅两块板的状态主题，打印执行器真实状态（不下发任何指令）。

用法：python watch_only.py 90
"""
import sys
import time

import paho.mqtt.client as mqtt

secs = float(sys.argv[1]) if len(sys.argv) > 1 else 60.0
c = mqtt.Client(client_id="dg-watch-only")
c.username_pw_set("disasterguard_backend", "CHANGE_ME_emqx_secure_password_2024")
c.connect("127.0.0.1", 11883, 30)


def on_msg(_c, _u, msg):
    print(f"{time.strftime('%H:%M:%S')}  {msg.topic.split('/')[-2]:>7}  {msg.payload.decode(errors='replace')}",
          flush=True)


c.on_message = on_msg
c.subscribe([("disasterguard/Node-C/state", 1), ("disasterguard/Node-A/state", 1)])
c.loop_start()
time.sleep(secs)
c.loop_stop()
c.disconnect()