# AI 监测的数据支撑（AI_MONITOR 链路）

> 解决的问题：`hazard_point.source='AI_MONITOR'` 长期 0 行，AiResults 页面永远空态——
> 不是页面 bug，而是 AI 拿不到真实数据、也扫不到有数据的区域。

## 一、四个根因

1. **天气是合成值**：`AiHazardMonitorScheduler.currentWeatherSnapshot()` 用 sin 曲线算季节雨量，12 月雨量恒 0，AI 在"没下雨"的世界里评估，必然 0 结果。
2. **网格点不带设备实测**：只下传 `rainfall_24h/temperature/humidity`，土壤含水率、位移、裂缝、水位这些**真正的高风险信号**全部缺席，模型只能走气象单维度。
3. **沙盘所在区域被过滤掉**：调度器只扫 `town/village` 且排除 `PLAIN`；沙盘 4 个隐患点都在渝中区 500103，行政级别 district + 地貌 PLAIN，被双重排除。
4. **模型把真实传感器信号稀释了**：`score_device()` 把 5 个设备因子一起喂进 `_run_weighted`，缺失因子按 0 风险但**仍占权重**。只剩位移+裂缝时，位移 5.8 mm/day（警戒 10）只算出 4.9 分——真实强信号被摊薄成噪声。

## 二、改了什么

### 后端 `AiHazardMonitorScheduler`

| 改动 | 说明 |
| --- | --- |
| 实测优先天气快照 | `resolveWeather()`：先取 `freshMinutes` 内真实 `rainfall_24h/soil_moisture/water_level`，没有才回退季节模拟，并在日志/返回值里标明 `measured` / `synthetic` |
| 区域实测快照 | `buildRegionSnapshots()`：按区域聚合该区隐患点设备的**最新实测**（取最不利值 max），带上 `displacement_rate / crack_width / tilt_angle / elevation_m / slope_deg` |
| 有数据的区域也扫 | `loadMonitorableRegions()`：常规口径（级别 + 非 PLAIN）∪ 有实测的区域，渝中区因此进入监测范围 |
| 数据新鲜度 | 只采信 `hazard-monitor-fresh-minutes`（默认 30）内的数据；几天前的模拟值不会被当成"当前实况" |
| 无实测不出预警 | `hazard-monitor-require-measured=true`（默认）：合成天气只能"扫一遍看看"，不允许落 AI 预警，避免凭空造灾 |
| 单位归一 | 土壤含水率 45/92 → 0.45/0.92；水位绝对高程配 `water-level-warning-m`（175m）折算超警比例 |

### AI 服务

- `_factors_from_point()`：土壤含水率 >1 视为百分数自动归一；新增 `water_level_warning` 因子（否则绝对水位恒把 `water_risk` 打满）。
- `score_device()`：**只按"真的有数据"的因子加权归一**（present-only）。同样输入下位移维度从 4.9 → 19.4 分，不再被缺失因子摊薄。

## 三、配置项（`.env` / `application.yml`）

| 键 | 默认 | 作用 |
| --- | --- | --- |
| `AI_HAZARD_MONITOR_FRESH_MINUTES` | 30 | 实测数据新鲜窗口（分钟） |
| `AI_HAZARD_MONITOR_INCLUDE_DATA_BACKED` | true | 有实测的区域即使 PLAIN/级别不够也纳入扫描 |
| `AI_HAZARD_MONITOR_REQUIRE_MEASURED` | true | 无实测区域不落 AI 预警 |
| `AI_WATER_LEVEL_WARNING_M` | 175.0 | 江河警戒水位（米，绝对高程） |
| `AI_HAZARD_MONITOR_MIN_RISK_LEVEL` | HIGH | 落库门槛；演示想看到"关注级"结果可设 MEDIUM |

## 四、怎么验证

```powershell
# 1) 起依赖与 AI 服务
docker compose up -d postgres emqx redis minio tdengine
cd ai-service; .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8001

# 2) 起后端（带上 .env 里的数据库口令）
cd backend; mvn -o spring-boot:run

# 3) 让沙盘上报真实遥测（S3 江洪+内涝，约 4min）
cd hardware-sandbox\gateway
..\..\ai-service\.venv\Scripts\python.exe sandbox_gateway.py --mode scenario --scenario s3 --steps 250 --interval 1

# 4) 看调度日志与入库
#    "监控 4 个区域（其中 1 个有实测）/ 36 网格点 / 天气源=measured"
docker exec disasterguard-postgres psql -U disasterguard -d disasterguard \
  -c "select source,count(*) from hazard_point group by source;"
```

实测结论（2026-12-13 本地跑通）：

- 实测快照生效：日志 `天气源=measured`，36 个网格点全部带 `rainfall_24h=80.7 / soil_moisture=0.88 / displacement_rate=5.8 / crack_width / water_level=177.45`。
- MEDIUM 门槛下全链路出结果：一次 tick `36 检出 / 1 入库 / 35 去重`，`AI_MONITOR` 行落入 500103，接口可查。
- 无实测区域不再造灾：默认 HIGH 门槛下同一 tick `无实测跳过 27`，山区合成天气的"高风险塌陷"被拦在入库之前。

## 五、边界与后续（诚实标注）

- **HIGH 需要真实雨量 ~120mm/24h 量级**：沙盘 S3 的雨量传感器只挂在 HZ-SBOX-01（S1 剧本），实测峰值约 81mm/24h，模型输出 MEDIUM（≈55 分）；这是模型的真实判断，不是链路故障。
- 想在答辩现场让 AiResults 出内容：把 `AI_HAZARD_MONITOR_MIN_RISK_LEVEL` 设为 `MEDIUM`，会以"关注"级落入 AI 监测点；门槛默认仍是 HIGH。
- 7d/30d 降雨目前由 24h 量级外推（设备只上报 24h/6h/1h），接入真实气象 API 后应替换为实测值，并把 `hazard-monitor-require-measured` 的语义扩展到"气象 API 可用"。
- 遥感维度（`image_anomaly_score`）仍未接入，摄像头图像分析结果未进入调度请求；接上后活跃维度 ≥4，模型会切到七维归一化路径。