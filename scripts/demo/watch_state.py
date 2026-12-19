# -*- coding: utf-8 -*-
"""远程验证终端：订阅状态主题并下发等级指令，全程不碰串口（不会复位板子）。

用法：python watch_state.py 3 15
      第一个参数=要下发的等级，第二个=观察秒数
"""
import json
import sys
import time

import paho.mqtt.client as mqtt

level = int(sys.argv[1]) if len(sys.argv) > 1 else 3
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 15.0

c = mqtt.Client(client_id="dg-watch")
c.username_pw_set("disasterguard_backend", "CHANGE_ME_emqx_secure_password_2024")
c.connect("127.0.0.1", 11883, 30)


def on_msg(_c, _u, msg):
    print(f"{time.strftime('%H:%M:%S')}  {msg.topic.split('/')[-2]:>7}  {msg.payload.decode(errors='replace')}")


c.on_message = on_msg
c.subscribe([("disasterguard/Node-C/state", 1), ("disasterguard/Node-A/state", 1)])
c.loop_start()
time.sleep(2)

payload = json.dumps({"actuators": {"level": level}})
c.publish("disasterguard/sandbox/cmd/Node-C", payload, 1)
c.publish("disasterguard/sandbox/cmd/Node-A", payload, 1)
print(f">>> 已下发 level={level} 给两块板，观察 {secs:.0f}s")
time.sleep(secs)
c.loop_stop()
c.disconnect()