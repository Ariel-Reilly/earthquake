# 沙盘演示（板 A + 板 C 双端报警）

当前硬件分工：

- 板 A（COM12）：雨量（水泵运行时间模拟）、河水位、积水深度，以及水泵执行器。
- 板 C（COM15）：倾角、裂缝模拟量、土壤 ADC；灯带 + 蜂鸣器 + 舵机执行报警。
- PC 补齐桥 `hardware_bridge.py`：读板 C 串口，把旧固件没有直发的土壤含水率、倾角代理位移补发到平台；若板 C 已烧录 `fw_ver=2` 固件，会自动停止补发。

## 启动

项目根目录已启动依赖（PostgreSQL docker、EMQX）后，需要同时运行：

```powershell
# 1) 后端 8080
cd backend; mvn spring-boot:run -DskipTests

# 2) AI 推理 8001
cd ai-service; .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port 8001

# 3) 前端 5173
cd frontend; npm run dev

# 4) 硬件补齐桥（独占 COM15，只读、不重启板卡）
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\hardware_bridge.py

# 5) 局域网状态控制器（监听 0.0.0.0:8090，供局域网内任意设备切换演示状态）
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\state_controller.py
```

## 局域网内运行不同状态脚本

当前平台主机 WLAN IP 为 `192.168.43.5`（如 IP 变化请替换 `-HostIp` / `--host`）。状态控制器必须保持运行。

```powershell
# 在局域网内任意 Windows 机器上（进入项目目录或拿到脚本文件）
powershell -ExecutionPolicy Bypass -File .\scripts\demo\lan_state.ps1 green  -HostIp 192.168.43.5
powershell -ExecutionPolicy Bypass -File .\scripts\demo\lan_state.ps1 yellow -HostIp 192.168.43.5
powershell -ExecutionPolicy Bypass -File .\scripts\demo\lan_state.ps1 orange -HostIp 192.168.43.5
powershell -ExecutionPolicy Bypass -File .\scripts\demo\lan_state.ps1 red    -HostIp 192.168.43.5
powershell -ExecutionPolicy Bypass -File .\scripts\demo\lan_state.ps1 status -HostIp 192.168.43.5
```

```powershell
# 局域网内任意装有 Python 3 的机器（零第三方依赖）
python .\scripts\demo\lan_state.py yellow --host 192.168.43.5
python .\scripts\demo\lan_state.py status --host 192.168.43.5
```

也可以直接用浏览器或手机打开：

```text
http://192.168.43.5:8090/state/green
http://192.168.43.5:8090/state/yellow
http://192.168.43.5:8090/state/orange
http://192.168.43.5:8090/state/red
http://192.168.43.5:8090/status
```

| 状态 | 平台侧 | 板 C | 板 A |
| --- | --- | --- | --- |
| `green` / `reset` | 关闭全部待确认预警，无 HUD，数据恢复正常 | 绿灯常亮、蜂鸣器静音 | 停泵，`rain_reset` 清零累计雨量 |
| `blue` | 注入倾角越限生成 R004 蓝色提示 | 待机绿灯 | 停泵 |
| `yellow` | 注入位移速率越限生成 R005 黄色 HUD | 黄灯闪 + 单短声 | 停泵 |
| `orange` | 板 C 裂缝 1.8mm → R007 橙色 HUD | 橙灯闪 + 双短声 + 舵机 60° | 间歇水泵 |
| `red` | 板 C 裂缝 4.5mm → R008 红色 HUD | 红灯急闪 + 急促滴哒 + 舵机 90° | 大流量水泵 |

正常通电基线说明：

- 板 A 上电累计雨量为 0；板 C 上电默认 `level=0` 绿灯静音；数据库 `R004` 倾角阈值已调整为 `tilt_angle > 12`（板 C 常态安装倾角 8–9°，低于 12° 不再误报蓝色预警）；板 C 位移速率死区 0.35mm（覆盖 MPU 静止抖动，避免常态误报 R005）。
- 正常通电即绿色要求平台没有遗留待确认预警；每次演示结束后执行一次 `green`（或在最后调用 `reset`）即可关闭本次产生的预警并把两板恢复到绿灯基线。
- 状态接口会等平台规则生成目标预警、并等板 A/板 C 回传实际等级后才返回（弱 WiFi 下可能需要 20–40 秒）；客户端默认超时 125 秒，`boardState` 可直接核对双板实际等级。
- 若局域网状态接口返回 `hardwareOnline=false`，说明板 A/板 C 的 WiFi 未连上热点或未通电，此时只有平台侧预警生成，硬件不会响应。

## 演示与复位

```powershell
# 只复位（关闭遗留待确认预警 + 板 C 裂缝归零 + 板 A 停泵/雨量清零）
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\stage_demo.py --reset

# 完整四阶段（约 105 秒）：S0 待机 → S1 裂缝 0.6mm → S2 R007 橙 → S3 R008 红 → 解除
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\stage_demo.py

# 单阶段保持（现场讲解）
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\stage_demo.py --only 2 --no-fresh
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\stage_demo.py --only 3 --no-fresh

# 旧离线直控模式（不经过平台规则，仅自检）
.\ai-service\.venv\Scripts\python.exe .\scripts\demo\stage_demo.py --direct
```

## 双端报警口径

| 预警等级 | 平台端 | 板 C 硬件 |
| --- | --- | --- |
| 红色 | 阻断弹窗 + 急促警报音 + 背景红光闪烁 | 红灯 + 急促滴哒 + 舵机 90° |
| 橙色 | 阻断弹窗 + 较快警报音 + 背景红光闪烁 | 橙灯 + 双短声 + 舵机 60° |
| 黄色 | 阻断弹窗 + 较慢警报音 + 背景红光闪烁 | 黄灯 + 慢提示音 + 舵机 30° |
| 蓝色 | 普通蓝色弹窗，3 秒后跳详情；不响铃/不闪红光 | 待机（level=0），避免静态倾角常驻鸣叫 |

平台端 Alert 只在“新出现的待确认预警”时触发；登录/刷新时已存在的旧预警只登记不刷屏。

## 演示前注意

- **板 A 模拟雨量是上电累计值**（现有在网固件不衰减）：前面测试场次若累计雨量 >50mm，会周期性触发 R001 黄色并让板 C 黄色待机。正式演示前 **重启一次板 A（按 RST 或断电重上电）** 即清零。
- 仓库里的板 A 固件已新增 `rain_reset` 指令（`level=0` 时脚本会带下发，已编译到 `firmware/board_a_node/build/board_a_node.ino.bin`，**未烧录**）；烧录后即可由 `--reset` 自动清零，无需手动重启。
- 板 C 土壤/位移直发固件（`fw_ver=2`）同样已编译未烧录，当前由 `hardware_bridge.py` 补齐，不影响演示。
- 演示时不要同时开多个串口监视器占用 COM15；桥已打开串口后不要再打开。