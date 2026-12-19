# -*- coding: utf-8 -*-
"""复位后抓串口日志（能看到 [WIFI]/[MQTT] 启动握手）。

用法：python serial_boot.py COM15 20
"""
import sys
import time

import serial

port = sys.argv[1] if len(sys.argv) > 1 else "COM15"
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 20.0

s = serial.Serial(port, 115200, timeout=0.3)
s.dtr = True
s.rts = True
time.sleep(0.2)
# 复位脉冲：拉低 EN
s.dtr = False
s.rts = True
time.sleep(0.25)
s.rts = False
s.dtr = True
time.sleep(2.8)
s.reset_input_buffer()

end = time.time() + secs
while time.time() < end:
    line = s.readline()
    if line:
        print(line.decode("utf-8", "replace").rstrip(), flush=True)
s.close()