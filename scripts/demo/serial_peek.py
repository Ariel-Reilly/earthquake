# -*- coding: utf-8 -*-
"""抓一段串口日志（现场核验用）。用法：python serial_peek.py COM15 12"""
import sys
import time

import serial

port = sys.argv[1] if len(sys.argv) > 1 else "COM15"
secs = float(sys.argv[2]) if len(sys.argv) > 2 else 12.0

s = serial.Serial(port, 115200, timeout=0.3)
s.dtr = True
s.rts = True
time.sleep(0.3)
s.reset_input_buffer()
end = time.time() + secs
while time.time() < end:
    line = s.readline()
    if line:
        try:
            print(line.decode("utf-8", "replace").rstrip())
        except Exception:
            pass
s.close()