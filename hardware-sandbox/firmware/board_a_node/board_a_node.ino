/*
 * ============================================================================
 * 御灾智巡 / DisasterGuard · 板 A 节点固件（水槽边 · NODE_ROLE 1）
 * ============================================================================
 * 这是板 A 的**完整独立程序**：引脚写死成板 A，没有 NODE_ROLE 分支，
 * 不用管板 C 的事，直接烧就行。
 *
 * ── 板 A 接线（按载板丝印焊，全部来自 Gerber 网表）──────────────────────────
 *   模块          焊盘丝印              网络名              ESP32        供电
 *   超声波①      + / TRIG / Echo / −   VIN/TRIG_RX/ECHO_TX  3V3 / 4 / 5 / GND
 *   超声波②      + / TRIG / Echo / −   VIN/TRIG_RX1/...     3V3 / 6 / 7 / GND
 *   DHT11        + / GPIO8 / −         VIN/GP8/GND         3V3 / 8 / GND
 *   BMP280       + / − / SCL / SDA     VIN/GND/SCL/SDA      3V3 / GND / 10 / 9
 *   继电器(水泵) + / − / GPIO14        5V/GND/14            5V / GND / 14
 *
 *   继电器模块输出端（NO COM NC，左→右）：COM←5V电源正极、NO→泵红线、
 *   NC 空；泵另一根线回 5V 电源负极。泵用独立 5V 充电头供电，不从载板取。
 *
 * ── 串口协议（115200，每 2 秒一行平铺 JSON）─────────────────────────────────
 *   {"node":"Node-A","seq":1,"water_mm":123.4,"water2_mm":45.6,"pond_cm":4.6,
 *    "temp_c":24.3,"humidity":61.0,"rain_tips":0,"pump":0,"send_ms":2100}
 *
 *   字段名必须和网关 build_payloads() 里的一致：
 *     water_mm  → WS-RIVER-01 water_level      （槽底到水面 mm，0~80；上报平台按河水位高程 m 换算）
 *     pond_cm   → SB-FLOOD-01 ponding_depth    （积水 cm）
 *     rain_tips → SB-RAIN-01 降雨（网关按 0.5mm/斗 复原）
 *     temp_c / humidity 目前不进 payload，只做记录
 *
 * ── 下行执行器（一行 JSON）───────────────────────────────────────────────────
 *   {"actuators":{"pump":100}}   开泵        {"actuators":{"pump":0}}   关泵
 *   也接受 {"actuators":{"drain":1,"level":3}} 这类多余字段（本板忽略）
 *
 * ── 本地调试（单字母 + 回车）─────────────────────────────────────────────────
 *   a = 立刻上报一次      p = 翻水泵      ? = 帮助
 *
 * ── 烧录 ────────────────────────────────────────────────────────────────────
 *   Board: ESP32S3 Dev Module / Flash 16MB / PSRAM: OPI PSRAM
 *   USB CDC On Boot: Enabled（插原生 USB 口） 或 Disabled（插 UART 口）
 *   库：DHT sensor library（必需）；Adafruit BMP280 Library（可选，装了温度更准）
 *
 * ── 安全 ────────────────────────────────────────────────────────────────────
 *   1) 上电先关泵（低电平吸合的模块，GPIO 默认低=开泵，必须显式置高）
 *   2) 单次喷淋超过 30 秒自动关（泵标称 3V，5V 下会发热）
 *   3) 泵必须泡在水里，接头做防水
 * ============================================================================
 */

// ===================== 1. 引脚（板 A）=====================
#define PIN_SR04_TRIG     4
#define PIN_SR04_ECHO     5      // 本板给超声波 3V3 供电 → Echo 是 3.3V，直连不分压
#define PIN_SR04B_TRIG    6
#define PIN_SR04B_ECHO    7
#define PIN_DHT           8
#define PIN_SDA           9
#define PIN_SCL          10
#define PIN_RELAY        14
#define RELAY_ACTIVE_LOW  1      // 1=低电平吸合（SRD-05VDC 模块默认）；反了就改 0

// ===================== 2. 参数 =====================
#define NODE_NAME        "Node-A"
#define SERIAL_BAUD     115200
#define PUB_INTERVAL_MS   2000   // 上报周期（DHT11 不能快于 1s）
#define PUMP_MAX_ON_MS 30000UL   // 单次喷淋上限 30 秒
#define ULTRASONIC_US  30000UL   // pulseIn 超时 30ms ≈ 5m
#define TANK_DEPTH_MM     80.0f  // 沙盘水深满量程
#define WATER_BASE_M     160.0f  // 沙盘水深 0mm 对应的嘉陵江河水位高程（与 gateway/config.yaml 一致）
#define WATER_SPAN_M      20.0f  // 沙盘水深 80mm 对应的水位变幅
#define SENSOR_HEIGHT_MM 300.0f  // 探头到槽底距离（盲区 25cm，必须架高）
#define RAIN_MM_PER_SEC    0.40f // 泵开着时的等价雨强（演示尺度）

// ===================== 3. 库 =====================
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

// 两个库都装了，直接无条件 include。
// （Arduino IDE 对 __has_include 的依赖探测不可靠，会误判成"缺库"，所以不做探测）
#include <DHT.h>
#include <Adafruit_BMP280.h>
#include "wifi_link.h"             // WiFi + MQTT 直连（与 wifi_config.h 配套）
#define HAVE_DHT 1
#define HAVE_BMP 1

// ===================== 4. 状态 =====================
#if HAVE_DHT
  static DHT g_dht(PIN_DHT, DHT11);
#endif
#if HAVE_BMP
  static Adafruit_BMP280 g_bmp;
  static bool g_bmpOk = false;
#endif

static unsigned long g_seq       = 0;
static unsigned long g_lastPub   = 0;
static unsigned long g_tips      = 0;       // 翻斗数（等价降雨）
static float         g_rainMm    = 0.0f;
static int           g_level     = 0;      // 0待机 1注意 2警示 3危险（平台/脚本下发）
static bool          g_pumpOn    = false;
static unsigned long g_pumpSince = 0;

// ===================== 5. 工具 =====================
// float → JSON 片段；NaN 输出 null（"nan" 会让网关 json.loads 崩）
static int jf(char *dst, size_t n, float v, int dec) {
  if (isnan(v) || isinf(v)) return snprintf(dst, n, "null");
  return snprintf(dst, n, "%.*f", dec, v);
}

// 从一行 JSON 里取数字："key": 后面跟 atof
/** 从 JSON 里取字符串值（wifi 配置用）。 */
static bool jstr(const char *line, const char *key, char *out, size_t n) {
  char pat[32];
  snprintf(pat, sizeof(pat), "\"%s\":", key);
  const char *p = strstr(line, pat);
  if (!p) return false;
  p += strlen(pat);
  while (*p == ' ') p++;
  if (*p != '"') return false;
  p++;
  size_t i = 0;
  while (*p && *p != '"' && i + 1 < n) out[i++] = *p++;
  out[i] = 0;
  return true;
}

static bool jsonNum(const char *line, const char *key, float *out) {
  char pat[32];
  snprintf(pat, sizeof(pat), "\"%s\":", key);
  const char *p = strstr(line, pat);
  if (!p) return false;
  *out = (float)atof(p + strlen(pat));
  return true;
}

static bool i2cPresent(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// ===================== 6. 水泵 =====================
static void pumpWrite(bool on) {
  if (on && !g_pumpOn) g_pumpSince = millis();
  g_pumpOn = on;
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
}

// ===================== 7. 采集 =====================
// 单次测距
static float rangeOnce(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(4);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, ULTRASONIC_US);
  if (us < 200) return -1.0f;                       // 超时 或 <3.4cm → 无效
  return (float)((us * 343UL) / 2000UL);            // 声速 343m/s，往返 /2
}

// 对外：连测 3 次取中位数，每次间隔 60ms
// 为什么：两路超声波在同一片空中，A 的余波会被 B 收到，单次读数会跳到 600~900mm。
//         3 取中位数能直接掐掉这种单点鬼值；60ms 间隔让余波衰减、也给另一路让路。
static float readRangeMm(uint8_t trig, uint8_t echo) {
  float v[3];
  for (int i = 0; i < 3; i++) {
    v[i] = rangeOnce(trig, echo);
    delay(60);
  }
  float a = v[0], b = v[1], c = v[2];
  if ((a <= b && b <= c) || (c <= b && b <= a)) return b;
  if ((b <= a && a <= c) || (c <= a && a <= b)) return a;
  return c;
}

static float waterDepthMm(float dist) {
  if (dist < 0) return 0.0f;
  float d = SENSOR_HEIGHT_MM - dist;
  if (d < 0) d = 0;
  if (d > TANK_DEPTH_MM) d = TANK_DEPTH_MM;
  return d;
}

// ===================== 8. 上报 =====================
static void publish() {
  float d1 = readRangeMm(PIN_SR04_TRIG,  PIN_SR04_ECHO);
  float d2 = readRangeMm(PIN_SR04B_TRIG, PIN_SR04B_ECHO);
  float w1 = waterDepthMm(d1);
  float w2 = waterDepthMm(d2);
  float pond = w2 / 10.0f;                          // cm
  if (pond < 0) pond = 0;
  if (pond > 60) pond = 60;

  float t = NAN, h = NAN;
  #if HAVE_DHT
    h = g_dht.readHumidity();
    t = g_dht.readTemperature();
  #endif
  #if HAVE_BMP
    if (g_bmpOk) {                                  // BMP280 温度更准，有就用它
      float tb = g_bmp.readTemperature();
      if (!isnan(tb)) t = tb;
    }
  #endif

  // 泵在喷 = 在下雨（没有实体翻斗雨量计时的等价换算，与演示口径一致）
  if (g_pumpOn) g_rainMm += RAIN_MM_PER_SEC * (PUB_INTERVAL_MS / 1000.0f);
  g_tips = (unsigned long)(g_rainMm / 0.5f);        // 网关按 0.5mm/斗 复原

  char ts[16], hs[16], buf[384];
  jf(ts, sizeof(ts), t, 1);
  jf(hs, sizeof(hs), h, 1);
  // us1_mm / us2_mm = 探头实测距离（-1 = 没有回波）。
  // 这两个是给你看"探头到底测到多少"的：没有它们，无回波会被折算成 water_mm=0，
  // 看起来像"水位 0"，很容易误判成传感器正常。
  if (d1 < 0 || d2 < 0) {
    Serial.println(F("[WARN] 超声波无回波（us_mm=-1）：检查探头朝向 / 前方 30cm 内有没有遮挡"));
  }
  snprintf(buf, sizeof(buf),
           "{\"node\":\"%s\",\"seq\":%lu,\"us1_mm\":%.0f,\"us2_mm\":%.0f,"
           "\"water_mm\":%.1f,\"water2_mm\":%.1f,\"pond_cm\":%.1f,"
           "\"temp_c\":%s,\"humidity\":%s,\"rain_tips\":%lu,\"pump\":%d,\"send_ms\":%lu}",
           NODE_NAME, ++g_seq, d1, d2, w1, w2, pond, ts, hs, g_tips, g_pumpOn ? 1 : 0, millis());
  Serial.println(buf);

  // ── 无线直连：按设备码拆三路发 ──
  // 平台规则 R003 / AI / 预警阈值的 water_level 统一是河水位高程（m，约 160~180）。
  // 不能把水深 cm 直接写进 water_level，否则 R003 的 >175.0m 永远不可能命中。
  float depthMm = w1;
  if (!(depthMm > 0)) depthMm = 0;
  if (depthMm > TANK_DEPTH_MM) depthMm = TANK_DEPTH_MM;
  float waterLevelM = WATER_BASE_M + depthMm / TANK_DEPTH_MM * WATER_SPAN_M;
  char mq[224];
  snprintf(mq, sizeof(mq),
           "{\"metrics\":{\"rainfall_1h\":%.1f,\"rainfall_6h\":%.1f,\"rainfall_24h\":%.1f,\"rainfall_30d\":%.1f}}",
           g_rainMm, g_rainMm, g_rainMm, g_rainMm);
  dgPublish("disasterguard/SB-RAIN-01/data", mq);
  snprintf(mq, sizeof(mq),
           "{\"metrics\":{\"water_level\":%.2f,\"rainfall_6h\":%.1f}}", waterLevelM, g_rainMm);
  dgPublish("disasterguard/WS-RIVER-01/data", mq);
  snprintf(mq, sizeof(mq),
           "{\"metrics\":{\"ponding_depth\":%.1f,\"rainfall_1h\":%.1f}}", pond, g_rainMm);
  dgPublish("disasterguard/SB-FLOOD-01/data", mq);

  // 执行器状态回传（平台/脚本可远程确认指令是否真的生效）
  char st[96];
  snprintf(st, sizeof(st), "{\"level\":%d,\"pump\":%d}",
           g_level, g_pumpOn ? 1 : 0);
  dgPublish("disasterguard/Node-A/state", st);
}

// ===================== 9. 串口下行 =====================
/**
 * 阶段化洒水量：
 *   0 待机 / 1 注意 —— 不洒水（土壤还没到饱和）
 *   2 警示          —— 间歇滴灌：开 2s、停 4s，湿而不涝
 *   3 危险          —— 大流量：开 20s、歇 5s（配合 30s 硬保护，防止泵过热）
 * 只在等级驱动下生效；串口/平台显式 pump=1/0 仍可手动接管。
 */
static void pumpStageTick() {
  static unsigned long tMark = 0;
  if (g_level <= 1) {
    if (g_pumpOn) pumpWrite(false);
    return;
  }
  unsigned long now = millis();
  unsigned long onMs  = (g_level >= 3) ? 20000UL : 2000UL;
  unsigned long offMs = (g_level >= 3) ?  5000UL : 4000UL;
  if (g_pumpOn && now - tMark >= onMs)  { pumpWrite(false); tMark = now; }
  else if (!g_pumpOn && now - tMark >= offMs) { pumpWrite(true); tMark = now; }
}

static void handleJsonLine(const char *line) {
  float v;
  if (jsonNum(line, "level", &v)) {
    g_level = (int)constrain(v, 0, 3);
    Serial.printf("[CMD] 阶段 -> %d（%s）\n", g_level,
                  g_level == 0 ? "待机/不洒水" : g_level == 1 ? "注意/不洒水" :
                  g_level == 2 ? "警示/间歇滴灌" : "危险/大流量");
  }
  if (jsonNum(line, "pump", &v)) {
    pumpWrite(v > 0);
    Serial.printf("[CMD] 水泵 -> %s\n", g_pumpOn ? "开" : "关");
  }
  // 演示复位：板 A 的模拟雨量是上电累计值，S0 待机时由平台脚本显式清零，
  // 否则历史场次的累计雨量会长期触发 R001（黄色预警）让板 C 一直待机蜂鸣。
  if (jsonNum(line, "rain_reset", &v) && v > 0) {
    g_rainMm = 0.0f;
    g_tips = 0;
    Serial.println(F("[CMD] 模拟雨量累计清零"));
  }
  if (strstr(line, "\"wifi\"")) {
    char s1[64] = "", s2[128] = "", s3[64] = "";
    jstr(line, "ssid", s1, sizeof(s1));
    jstr(line, "pass", s2, sizeof(s2));
    jstr(line, "host", s3, sizeof(s3));
    dgPrefSet(s1, s2, s3, nullptr, nullptr);
  }
}

static void onWirelessCmd(const char *payload) {
  static char tmp[512];
  strlcpy(tmp, payload, sizeof(tmp));
  if (tmp[0] == '{') handleJsonLine(tmp);
}

static void handleSerialCmd() {
  static char line[256];
  static size_t len = 0;
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      line[len] = 0;
      if (len > 0) {
        if (line[0] == '{') {                       // 串口/网格下发
          handleJsonLine(line);
        } else {                                    // 本地单字母
          char k = line[0];
          if (k >= 'A' && k <= 'Z') k = (char)(k + 32);
          if (k == 'a')      publish();
          else if (k == 'p') { pumpWrite(!g_pumpOn);
                               Serial.printf("[CMD] 水泵 -> %s\n", g_pumpOn ? "开" : "关"); }
          else               Serial.println(F("[HELP] a=上报一次  p=翻水泵  ?=帮助"));
        }
      }
      len = 0;
    } else if (len < sizeof(line) - 1) {
      line[len++] = c;
    }
  }
}

// ===================== 10. 初始化 =====================
void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(800);                                       // 等 USB CDC 枚举

  pinMode(PIN_SDA, INPUT_PULLUP);
  pinMode(PIN_SCL, INPUT_PULLUP);
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(100000);

  pinMode(PIN_SR04_TRIG,  OUTPUT); digitalWrite(PIN_SR04_TRIG, LOW);
  pinMode(PIN_SR04_ECHO,  INPUT);
  pinMode(PIN_SR04B_TRIG, OUTPUT); digitalWrite(PIN_SR04B_TRIG, LOW);
  pinMode(PIN_SR04B_ECHO, INPUT);

  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_LOW ? HIGH : LOW);   // ★ 上电先关泵

  #if HAVE_DHT
    g_dht.begin();
    delay(1200);                                    // DHT11 上电需 1s 稳定
  #endif
  #if HAVE_BMP
    g_bmpOk = g_bmp.begin(0x76) || g_bmp.begin(0x77);
    if (g_bmpOk) g_bmp.setSampling(Adafruit_BMP280::MODE_NORMAL,
                                   Adafruit_BMP280::SAMPLING_X2,
                                   Adafruit_BMP280::SAMPLING_X16,
                                   Adafruit_BMP280::FILTER_X16,
                                   Adafruit_BMP280::STANDBY_MS_500);
  #endif

  Serial.println();
  g_dgCmd = onWirelessCmd;      // 无线下行与串口共用一套解析
  dgWifiBegin();

  Serial.println(F("[BOOT] DisasterGuard · 板 A 节点（Node-A）"));
  Serial.printf("[BOOT] 引脚: 超声① 4/5  超声② 6/7  DHT11 8  I2C 9/10  继电器 14(%s)\n",
                RELAY_ACTIVE_LOW ? "低电平吸合" : "高电平吸合");
  Serial.printf("[BOOT] I2C: BMP280@%s   DHT11=%s   BMP280库=%s\n",
                i2cPresent(0x76) ? "0x76" : (i2cPresent(0x77) ? "0x77" : "未找到"),
                HAVE_DHT ? "库已装" : "缺库(温湿度=null)",
                HAVE_BMP ? "库已装" : "缺库(温度用 DHT)");
  Serial.println(F("[BOOT] 每 2s 一行 JSON；a=立刻上报  p=翻水泵"));
  Serial.println(F("[BOOT] 下行：{\"actuators\":{\"pump\":100}} 开泵 / {\"pump\":0} 关泵"));
  Serial.println(F("[警告] 泵必须泡在水里；单次运行 30 秒自动关闭"));

  g_lastPub = millis();
}

// ===================== 11. 主循环 =====================
void loop() {
  handleSerialCmd();
  dgLinkTick();                 // 无线发送/接收
  pumpStageTick();              // 阶段洒水量

  // 单次喷淋 30 秒保护
  if (g_pumpOn && (millis() - g_pumpSince > PUMP_MAX_ON_MS)) {
    Serial.println(F("[SAFE] 水泵已连续运行 30 秒，自动关闭"));
    pumpWrite(false);
  }

  if (millis() - g_lastPub >= PUB_INTERVAL_MS) {
    g_lastPub = millis();
    publish();
  }
  delay(5);
}
