/*
 * ============================================================================
 * 御灾智巡 / DisasterGuard · 板 C 节点固件（坡体边 · NODE_ROLE 3）
 * ============================================================================
 * 这是板 C 的**完整独立程序**：引脚写死成板 C，没有 NODE_ROLE 分支，直接烧。
 *
 * ── 板 C 接线（按载板丝印焊，全部来自 Gerber 网表）──────────────────────────
 *   MPU6050     3.3 / − / SCL / SDA / XDA / XCL / AD0 / INT
 *               → 3V3 / GND / GPIO10 / GPIO9 / 其余 4 脚不接
 *   土壤 A      − / 3.3 / SOIL      → GND / 3V3 / GPIO6   (ADC1_CH5)
 *   土壤 B      − / 3.3 / SOIL      → GND / 3V3 / GPIO7   (ADC1_CH6)
 *   舵机① 危岩  − / 5V / SERVO      → GND / 5V  / GPIO11
 *   舵机② 滑坡  − / 5V / SERVO      → GND / 5V  / GPIO12
 *   蜂鸣器      − / IO / 5V         → GND / GPIO13 / 5V   （有源，低电平响）
 *   灯带        5V / DIN / −        → 5V / GPIO21 / GND   （数据从箭头尾部进）
 *
 * ── ⚠ 5V 供电注意 ────────────────────────────────────────────────────────────
 *   板 C 的 +5V 网络直连核心板 5V 脚：**只插 USB 时，+5V 是从 USB 倒灌出来的**。
 *   舵机堵转 0.7A/个、灯带全白 3.6A，会把电脑 USB 口拉保护。
 *   → 先只插 USB 验 I2C/土壤；**接舵机和灯带之前必须先接 DC 5V 电源并合上开关**。
 *
 * ── 串口协议（115200，每 2 秒一行平铺 JSON）─────────────────────────────────
 *   {"node":"Node-C","seq":1,"mpu_ok":1,"tilt1_deg":2.31,"tilt2_deg":1.87,
 *    "soil1_adc":1840,"soil2_adc":1795,"soil3_adc":1817,
 *    "crack1_adc":512,"crack2_adc":512,"drain":0,"level":0,"send_ms":2100}
 *
 *   字段与网关 build_payloads() 对应：
 *     soil1/2_adc   → SB-SOIL-01 soil_moisture（按 dry=2900 / wet=1180 线性换算）
 *     tilt1/2_deg   → SB-INCL-01 tilt_angle（取较大值）
 *     tilt 变化     → SB-GNSS-01 displacement_*（MPU 倾角代理，演示级换算，非 GNSS 实测）
 *     crack1/2_adc  → SB-CRACK-01（本板没装裂缝计，固定 512 = 零点；可由下行 crack_mm 模拟）
 *
 * ── 无线直连发布（与板 A 同一套口径）────────────────────────────────────────
 *   disasterguard/SB-INCL-01/data   tilt_angle
 *   disasterguard/SB-SOIL-01/data   soil_moisture
 *   disasterguard/SB-GNSS-01/data   displacement_rate/total/slope/elevation_m（倾角代理）
 *   disasterguard/SB-CRACK-01/data  crack_width/crack_width_rate/rainfall_24h（注入值）
 *   串口 JSON 带 "fw_ver":2；脚本桥检测到该字段后不再代发土壤/位移，避免重复覆盖。
 *
 * ── 下行执行器（一行 JSON）───────────────────────────────────────────────────
 *   {"actuators":{"servo":90,"servo2":45,"drain":0,"level":0-3}}
 *     servo  = 舵机① 角度 0-180（危岩释放）
 *     servo2 = 舵机② 角度 0-180（滑坡推进）
 *     level  = 预警等级，控制灯带颜色/闪烁 + 蜂鸣器节奏（0=绿常亮 1=黄闪 2=橙闪 3=红快闪）
 *     drain  = 1 也等同"报警开"
 *
 * ── 本地调试（单字母 + 回车）─────────────────────────────────────────────────
 *   a = 立刻上报一次   s = 两个舵机扫一遍   c = 舵机行程标定
 *   l = 灯带+蜂鸣器自检   ? = 帮助
 *
 * ── 烧录 ────────────────────────────────────────────────────────────────────
 *   Board: ESP32S3 Dev Module / Flash 16MB / PSRAM: OPI PSRAM
 *   USB CDC On Boot: Enabled（原生 USB 口）或 Disabled（UART 口）
 *   库：Adafruit NeoPixel（灯带必需）
 *   若 IDE 报 ADC_11db 未定义（Arduino-ESP32 3.x）→ 改成 ADC_ATTEN_DB_11
 * ============================================================================
 */

// ===================== 1. 引脚（板 C）=====================
#define PIN_SDA           9
#define PIN_SCL          10
#define PIN_SOIL1         6      // 土壤 A（ADC1_CH5）
#define PIN_SOIL2         7      // 土壤 B（ADC1_CH6）
#define PIN_SERVO1       11      // 舵机① 危岩
#define PIN_SERVO2       12      // 舵机② 滑坡
#define PIN_BUZZER       13      // 有源蜂鸣器：digitalWrite(LOW) 响
#define PIN_PIXEL        21      // WS2812B DIN

// ===================== 2. 参数 =====================
#define NODE_NAME        "Node-C"
#define SERIAL_BAUD     115200
#define PUB_INTERVAL_MS   2000
#define NUM_LEDS           74    // 灯带实际颗数（实测约 74 颗；亮度 35 时约 0.7A，需 DC 5V 供电）
#define LED_BRIGHTNESS     35
#define HAVE_STRIP          1    // ★ 装了 Adafruit NeoPixel 库设 1；没装设 0（其它功能照常编译）
#define SERVO_FREQ_HZ      50
#define SERVO_MIN_US      500    // 0°   ：SG92R 典型下限。按 c 命令标定后改成实测值
#define SERVO_MAX_US     2400    // 180° ：SG92R 典型上限。顶死/嗡嗡响就往回收（如 600/2300）
#define SOIL_ATTEN  ADC_11db     // 3.x 报错就改 ADC_ATTEN_DB_11
#define SOIL_DRY_ADC 2900.0f     // 与 gateway/config.yaml calibration.soil_dry_adc 一致
#define SOIL_WET_ADC 1180.0f     // 与 gateway/config.yaml calibration.soil_wet_adc 一致
#define DISP_ARM_MM 120.0f       // 倾角代理位移的等效摆臂长度（演示参数，非实测标定）
#define DISP_EMA_ALPHA 0.08f     // 倾角平滑，降低 2s 采样噪声
#define DISP_DEADBAND_MM 0.35f   // 小于该位移变化不出速率；覆盖 MPU 静止抖动（约 0.1~0.2mm），避免常态误报 R005
#define DISP_RATE_MAX 200.0f     // 速率上限（mm/h）
#define MPU_ADDR       0x68

// ===================== 3. 库 =====================
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#if HAVE_STRIP
  #include <Adafruit_NeoPixel.h>    // 库管理器搜 "Adafruit NeoPixel"
#endif
#include "wifi_link.h"             // WiFi + MQTT 直连（与 wifi_config.h 配套）

// LEDC 接口在 Arduino-ESP32 2.x / 3.x 不同，这里按版本自动选
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  #define LEDC_NEW_API 1
#else
  #define LEDC_NEW_API 0
#endif

// ===================== 4. 状态 =====================
#if HAVE_STRIP
  static Adafruit_NeoPixel g_strip(NUM_LEDS, PIN_PIXEL, NEO_GRB + NEO_KHZ800);
#endif

static unsigned long g_seq     = 0;
static unsigned long g_lastPub = 0;
static uint8_t  g_servoPin[2]  = { PIN_SERVO1, PIN_SERVO2 };
static int      g_servoDeg     = 0;      // 舵机①
static int      g_servo2Deg    = 0;      // 舵机②
static int      g_level        = 0;      // 0正常 1黄 2橙 3红
static int      g_drain        = 0;
static bool     g_mpuOk        = false;
static int16_t  g_acc[3]       = {0, 0, 0};
static int      g_soil[2]      = {0, 0};
static int      g_ledCount     = NUM_LEDS;   // 当前点亮的灯带颗数（下行 {"leds":74} 可改）
static bool     g_buzzOn       = false;      // 滴哒节奏是否在跑
static unsigned long g_buzzAt  = 0;          // 下一拍时刻
static unsigned long g_buzzUntil = 0;        // 单次试听截止时刻（0=不自动停）
static int      g_buzzStep     = 0;          // 0滴 1停 2哒 3停
static float    g_crackMm      = 0.0f;       // 裂缝宽度（mm）：本板未装裂缝计，可由下行/脚本注入
static float    g_crackRate    = 0.0f;       // 裂缝扩展速率（mm/h）
// 倾角代理位移：基线上电时锁定；位移只增不减用于累计，速率按相邻采样变化换算
static float    g_tiltEma      = -1.0f;
static float    g_dispBase     = 0.0f;
static float    g_dispPrevRaw  = 0.0f;
static float    g_dispTotalMm  = 0.0f;
static float    g_dispRateMmH  = 0.0f;
static unsigned long g_dispPrevMs = 0;
// 演示四阶段：等级 → 舵机①单边角度（只往一侧抬，不来回摆）
//   0 待机 0° / 1 注意 15° / 2 警示 35° / 3 危险 55°
static const int STAGE_SERVO_DEG[4] = { 0, 15, 35, 55 };

// ===================== 5. 工具 =====================
static int jf(char *dst, size_t n, float v, int dec) {
  if (isnan(v) || isinf(v)) return snprintf(dst, n, "null");
  return snprintf(dst, n, "%.*f", dec, v);
}

/** 从 JSON 里取字符串值（用于 wifi 配置："ssid":"xxx"）。 */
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

static bool i2cReadRegs(uint8_t addr, uint8_t reg, uint8_t *buf, size_t len) {
  Wire.beginTransmission(addr);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if ((size_t)Wire.requestFrom((int)addr, (int)len) != len) return false;
  for (size_t i = 0; i < len; i++) {
    if (!Wire.available()) return false;
    buf[i] = (uint8_t)Wire.read();
  }
  return true;
}

// ===================== 6. MPU6050（裸 I2C，不依赖 Adafruit 库）=====================
static bool mpuInit() {
  uint8_t who = 0;
  if (!i2cReadRegs(MPU_ADDR, 0x75, &who, 1)) return false;   // WHO_AM_I
  if (who != 0x68 && who != 0x69) return false;
  // ★ 关键：MPU6050 上电默认在 sleep 模式，不唤醒的话加速度寄存器恒为 0
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x6B); Wire.write(0x00); Wire.endTransmission();
  delay(50);
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x1C); Wire.write(0x00); Wire.endTransmission(); // ±2g
  Wire.beginTransmission(MPU_ADDR); Wire.write(0x1A); Wire.write(0x03); Wire.endTransmission(); // DLPF
  return true;
}

static bool mpuReadAcc() {
  uint8_t b[6];
  if (!i2cReadRegs(MPU_ADDR, 0x3B, b, 6)) return false;
  for (int i = 0; i < 3; i++) g_acc[i] = (int16_t)((b[i * 2] << 8) | b[i * 2 + 1]);
  return true;
}

// 静态倾角：俯仰 + 横滚（度）。两个值都上报，网关取较大值当 tilt_angle。
static void tiltDeg(float *pitch, float *roll) {
  float ax = g_acc[0] / 16384.0f, ay = g_acc[1] / 16384.0f, az = g_acc[2] / 16384.0f;
  *pitch = atan2(-ax, sqrt(ay * ay + az * az)) * 180.0f / PI;
  *roll  = atan2(ay, az) * 180.0f / PI;
}

// ===================== 7. 执行器 =====================
static void servoInit(int i) {
#if LEDC_NEW_API
  ledcAttach(g_servoPin[i], SERVO_FREQ_HZ, 16);
#else
  ledcSetup(i, SERVO_FREQ_HZ, 16);
  ledcAttachPin(g_servoPin[i], i);
#endif
}

// 直接写脉宽（µs）——标定用
static void servoPulse(int i, uint16_t us) {
  uint32_t duty = (uint32_t)(((uint64_t)us * 65535ULL) / 20000ULL);   // 50Hz → 20000us
#if LEDC_NEW_API
  ledcWrite(g_servoPin[i], duty);
#else
  ledcWrite(i, duty);
#endif
}

static void servoWrite(int i, int deg) {
  deg = constrain(deg, 0, 180);
  uint16_t us = (uint16_t)(SERVO_MIN_US + (long)deg * (SERVO_MAX_US - SERVO_MIN_US) / 180L);
  servoPulse(i, us);
}

static void stripShow(uint8_t r, uint8_t g, uint8_t b) {
#if HAVE_STRIP
  for (int i = 0; i < g_ledCount; i++) g_strip.setPixelColor(i, g_strip.Color(r, g, b));
  g_strip.show();
#else
  (void)r; (void)g; (void)b;      // 没装库：灯带功能关闭，其它照常
#endif
}

static void applyActuators();   // 前置声明
static void buzzStop();           // 前置声明
// ============ 蜂鸣器：按预警等级区分鸣叫节奏与音高 ============
// 全部发声段统一用 2~4kHz 方波（K_TONE）：
//   · 无源蜂鸣器：方波驱动才响，按等级给不同频率与节奏；
//   · 有源蜂鸣器：方波同样能驱动发声，节奏差异仍然可辨。
//   一级(黄/注意)：2.0kHz 单短声，约 1.9s 一次，慢
//   二级(橙/警示)：2.6kHz 双短声“滴滴”，约 1.4s 一组
//   三级(红/危险)：3.2/3.9kHz 滴—哒—滴—哒，约 1.0s 一组，急促
//   旧版 1/2 级用的“直流常低”只对有源蜂鸣器有效，无源蜂鸣器会完全静音，已弃用。
#define K_TONE         1     // 哒：方波
#define K_REST         2     // 静音

struct BuzzStep { uint8_t kind; uint16_t ms; uint16_t hz; };

static const BuzzStep PAT1[] = { {K_TONE,110,2000}, {K_REST,1800,0} };
static const BuzzStep PAT2[] = { {K_TONE,130,2600}, {K_REST,150,0}, {K_TONE,130,2600}, {K_REST,1100,0} };
static const BuzzStep PAT3[] = { {K_TONE,120,3200}, {K_REST, 90,0}, {K_TONE,170,3900}, {K_REST, 90,0},
                                 {K_TONE,120,3200}, {K_REST, 90,0}, {K_TONE,170,3900}, {K_REST,360,0} };

static const BuzzStep* g_pat    = PAT1;
static uint8_t         g_patLen = 2;
static uint8_t         g_patIdx = 0;

static void buzzQuiet() {
  ledcWriteTone(PIN_BUZZER, 0);
  ledcDetach(PIN_BUZZER);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, HIGH);          // 低电平响 → HIGH 静音
}

static void buzzPlayStep() {
  const BuzzStep &s = g_pat[g_patIdx];
  if (s.kind == K_TONE) {                  // 方波发声：按当前档位音高驱动（无源/有源均可响）
    ledcAttach(PIN_BUZZER, s.hz, 10);
    ledcWriteTone(PIN_BUZZER, s.hz);
  } else {                                 // 停
    buzzQuiet();
  }
  g_buzzAt = millis() + s.ms;
}

// 按等级选节奏：0 静音，1/2/3 各一套
static void buzzStart(int level) {
  const BuzzStep* p = nullptr;
  uint8_t n = 0;
  if      (level >= 3) { p = PAT3; n = sizeof(PAT3) / sizeof(PAT3[0]); }
  else if (level == 2) { p = PAT2; n = sizeof(PAT2) / sizeof(PAT2[0]); }
  else if (level == 1) { p = PAT1; n = sizeof(PAT1) / sizeof(PAT1[0]); }
  if (!p) { buzzStop(); return; }

  bool samePat = (g_buzzOn && g_pat == p);
  if (samePat) return;                     // 同一节奏在跑，不打断（避免喘气）
  buzzQuiet();                              // 换档前先解绑旧频率，避免 LEDC 重复 attach
  g_pat    = p;
  g_patLen = n;
  g_patIdx = 0;
  g_buzzOn = true;
  buzzPlayStep();
}

static void buzzStop() {
  g_buzzOn   = false;
  g_buzzUntil = 0;
  g_patIdx   = 0;
  buzzQuiet();
}

// 主循环每帧调用：非阻塞推进节奏
static void buzzTick() {
  if (!g_buzzOn) return;
  if (g_buzzUntil && (long)(millis() - g_buzzUntil) >= 0) {   // 试听时间到
    buzzStop();
    applyActuators();
    return;
  }
  if ((long)(millis() - g_buzzAt) < 0) return;                 // 这一拍没到
  g_patIdx = (uint8_t)((g_patIdx + 1) % g_patLen);
  buzzPlayStep();
}

// 灯带闪烁状态：正常=暗绿常亮；预警 1/2/3 = 黄/橙/红对应色闪烁，越高级闪得越快
static int           g_ledLevel = 0;      // 0=常亮；1/2/3=闪烁等级
static uint8_t       g_ledR = 0, g_ledG = 10, g_ledB = 3;
static bool          g_ledLit = true;
static unsigned long g_ledAt = 0;

static unsigned long ledHalfPeriodMs(int level) {
  if (level >= 3) return 130;             // 红：快闪（全周期 260ms）
  if (level == 2) return 260;             // 橙：中闪（全周期 520ms）
  return 430;                             // 黄：慢闪（全周期 860ms）
}

// 主循环每帧调用：非阻塞推进灯带亮/灭节奏
static void alarmLedTick() {
  if (g_ledLevel <= 0) return;
  if ((long)(millis() - g_ledAt) < (long)ledHalfPeriodMs(g_ledLevel)) return;
  g_ledAt = millis();
  g_ledLit = !g_ledLit;
  if (g_ledLit) stripShow(g_ledR, g_ledG, g_ledB);
  else          stripShow(0, 0, 0);
}

// 预警等级 → 灯带颜色/闪烁节奏 + 蜂鸣器节奏
//   0 = 正常（暗绿常亮、静音）
//   1 = 注意（黄闪 + 单短声） 2 = 警示（橙闪 + 双短声） 3 = 危险（红快闪 + 滴哒急促）
static void applyAlarm(int level, bool on) {
  int wantLevel = 0;
  if (!on) {
    g_ledR = 0; g_ledG = 10; g_ledB = 3; wantLevel = 0;
    buzzStop();
  } else if (level >= 3) {
    g_ledR = 85; g_ledG = 0; g_ledB = 0; wantLevel = 3;
  } else if (level == 2) {
    g_ledR = 85; g_ledG = 32; g_ledB = 0; wantLevel = 2;
  } else {
    g_ledR = 70; g_ledG = 65; g_ledB = 0; wantLevel = 1;
  }

  // 同一等级重复下发时不打断闪烁相位，只纠正灯态
  if (wantLevel != g_ledLevel) {
    g_ledLevel = wantLevel;
    g_ledLit = true;
    g_ledAt = millis();
  }
  if (!on) {
    stripShow(g_ledR, g_ledG, g_ledB);      // 正常：暗绿常亮
  } else {
    if (g_ledLit) stripShow(g_ledR, g_ledG, g_ledB);  // 保持在当前闪烁相位
    buzzStart(level);
  }
}

/** 按阶段把舵机①抬到该级角度（单边 0→55°，平台显式下发 servo 时才覆盖）。 */
static void applyStage(int level) {
  if (level < 0) level = 0;
  if (level > 3) level = 3;
  g_servoDeg = STAGE_SERVO_DEG[level];
}

static void applyActuators() {
  servoWrite(0, g_servoDeg);
  servoWrite(1, g_servo2Deg);
  applyAlarm(g_level, g_drain > 0 || g_level > 0);
}

// ===================== 8. 上报 =====================
static void publish() {
  bool accOk = mpuReadAcc();
  float pitch = NAN, roll = NAN;
  if (accOk) tiltDeg(&pitch, &roll);

  g_soil[0] = analogRead(PIN_SOIL1);
  g_soil[1] = analogRead(PIN_SOIL2);
  int soilAvg = (g_soil[0] + g_soil[1]) / 2;

  // 土壤含水率换算（与网关 soil_moisture 口径一致）
  float soilAdc = (g_soil[0] + g_soil[1]) / 2.0f;
  float soilMoisture = (SOIL_DRY_ADC - soilAdc) / (SOIL_DRY_ADC - SOIL_WET_ADC) * 100.0f;
  if (soilMoisture < 0) soilMoisture = 0;
  if (soilMoisture > 100) soilMoisture = 100;

  // 倾角代理位移：仅作为“现有 MPU6050 + 摆臂”的演示级替代，不冒充 GNSS 实测
  float tiltAbs = NAN;
  if (accOk) tiltAbs = fmaxf(fabsf(pitch), fabsf(roll));
  if (!isnan(tiltAbs)) {
    if (g_tiltEma < 0) {
      g_tiltEma = tiltAbs;
      g_dispBase = tiltAbs;
      g_dispPrevRaw = 0;
      g_dispPrevMs = millis();
    }
    g_tiltEma += DISP_EMA_ALPHA * (tiltAbs - g_tiltEma);
    float rawTotal = fabsf(g_tiltEma - g_dispBase) * DISP_ARM_MM * PI / 180.0f;
    if (rawTotal > g_dispTotalMm) g_dispTotalMm = rawTotal;
    unsigned long nowMs = millis();
    float dtH = (nowMs - g_dispPrevMs) / 3600000.0f;
    float delta = rawTotal - g_dispPrevRaw;
    if (fabsf(delta) < DISP_DEADBAND_MM) delta = 0;
    if (dtH > 0 && delta > 0) {
      float rate = delta / dtH;
      if (rate > DISP_RATE_MAX) rate = DISP_RATE_MAX;
      g_dispRateMmH = rate;
    } else if (delta <= 0) {
      g_dispRateMmH = 0;
    }
    g_dispPrevRaw = rawTotal;
    g_dispPrevMs = nowMs;
  }

  char ps[16], rs[16], buf[460];
  jf(ps, sizeof(ps), fabsf(pitch), 2);
  jf(rs, sizeof(rs), fabsf(roll), 2);
  snprintf(buf, sizeof(buf),
           "{\"node\":\"%s\",\"fw_ver\":2,\"seq\":%lu,\"mpu_ok\":%d,\"tilt1_deg\":%s,\"tilt2_deg\":%s,"
           "\"soil1_adc\":%d,\"soil2_adc\":%d,\"soil3_adc\":%d,"
           "\"crack1_adc\":512,\"crack2_adc\":512,"
           "\"soil_moisture\":%.1f,\"disp_rate_mm_h\":%.2f,\"disp_total_mm\":%.2f,"
           "\"drain\":%d,\"level\":%d,\"send_ms\":%lu}",
           NODE_NAME, ++g_seq, accOk ? 1 : 0, ps, rs,
           g_soil[0], g_soil[1], soilAvg,
           soilMoisture, g_dispRateMmH, g_dispTotalMm,
           g_drain, g_level, millis());
  Serial.println(buf);

  // ── 无线直连：按设备码拆路发（与串口网关口径一致，后端只认 /data）──
  char mq[224];
  snprintf(mq, sizeof(mq), "{\"metrics\":{\"tilt_angle\":%.2f}}",
           isnan(tiltAbs) ? 0.0f : tiltAbs);
  dgPublish("disasterguard/SB-INCL-01/data", mq);
  snprintf(mq, sizeof(mq), "{\"metrics\":{\"soil_moisture\":%.1f}}", soilMoisture);
  dgPublish("disasterguard/SB-SOIL-01/data", mq);
  snprintf(mq, sizeof(mq),
           "{\"metrics\":{\"displacement_rate\":%.2f,\"displacement_total\":%.2f,"
           "\"slope\":32.0,\"elevation_m\":245.0}}",
           g_dispRateMmH, g_dispTotalMm);
  dgPublish("disasterguard/SB-GNSS-01/data", mq);
  snprintf(mq, sizeof(mq),
           "{\"metrics\":{\"crack_width\":%.2f,\"crack_width_rate\":%.2f,\"rainfall_24h\":0}}",
           g_crackMm, g_crackRate);
  dgPublish("disasterguard/SB-CRACK-01/data", mq);

  // 执行器状态回传（平台/脚本可远程确认指令是否真的生效；blink_half_ms=灯带闪烁半周期）
  char st[160];
  snprintf(st, sizeof(st),
           "{\"level\":%d,\"servo\":%d,\"servo2\":%d,\"drain\":%d,\"crack_mm\":%.2f,\"leds\":%d,\"blink_half_ms\":%lu}",
           g_level, g_servoDeg, g_servo2Deg, g_drain, g_crackMm, g_ledCount,
           g_ledLevel > 0 ? ledHalfPeriodMs(g_ledLevel) : 0UL);
  dgPublish("disasterguard/Node-C/state", st);
}

// ===================== 9. 串口下行 =====================
/** 串口和 MQTT 共用的一套执行器指令：{"actuators":{"level":2,...}} 或平铺键。 */
static void handleJsonLine(const char *line) {
  float v;
  bool explicitServo = false;
  if (jsonNum(line, "servo",  &v)) { g_servoDeg  = (int)constrain(v, 0, 180); explicitServo = true; }
  if (jsonNum(line, "servo2", &v)) { g_servo2Deg = (int)constrain(v, 0, 180); }
  if (jsonNum(line, "level",  &v)) {
    g_level = (int)constrain(v, 0, 3);
    if (!explicitServo) applyStage(g_level);      // 单边舵机跟着阶段抬
  }
  if (jsonNum(line, "drain",  &v)) g_drain     = (int)v;
  if (jsonNum(line, "leds",   &v)) g_ledCount  = (int)constrain(v, 1, 300);
  if (jsonNum(line, "crack_mm",   &v)) g_crackMm   = v;
  if (jsonNum(line, "crack_rate", &v)) g_crackRate = v;
  if (strstr(line, "\"wifi\"")) {                 // 现场改 WiFi/服务器
    char s1[64] = "", s2[128] = "", s3[64] = "";
    jstr(line, "ssid", s1, sizeof(s1));
    jstr(line, "pass", s2, sizeof(s2));
    jstr(line, "host", s3, sizeof(s3));
    dgPrefSet(s1, s2, s3, nullptr, nullptr);
  }
  applyActuators();
  Serial.printf("[CMD] servo=%d servo2=%d level=%d drain=%d crack=%.2f\n",
                g_servoDeg, g_servo2Deg, g_level, g_drain, g_crackMm);
}

/** MQTT 下行回调：把 payload 当一行 JSON 处理。 */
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
        if (line[0] == '{') {                       // 串口/网关下发
          handleJsonLine(line);
        } else {                                    // 本地单字母
          char k = line[0];
          if (k >= 'A' && k <= 'Z') k = (char)(k + 32);
          if (k == 'a')      publish();
          else if (k == 's') {                      // 舵机扫一遍
            Serial.println(F("[CMD] 舵机 0→90→0"));
            for (int d = 0; d <= 90; d += 5)  { servoWrite(0, d); servoWrite(1, d); delay(30); }
            for (int d = 90; d >= 0; d -= 5)  { servoWrite(0, d); servoWrite(1, d); delay(30); }
            applyActuators();
          }
          else if (k == 'c') {                      // 舵机行程标定：慢扫 400~2600us
            Serial.println(F("[CMD] 舵机① 脉宽慢扫 400→2600→400us，每步 60us / 250ms"));
            Serial.println(F("       看什么时候开始动、什么时候顶死停住，记下这两个数"));
            for (int us = 400; us <= 2600; us += 60) { servoPulse(0, (uint16_t)us); Serial.printf("  %4d us\n", us); delay(250); }
            for (int us = 2600; us >= 400; us -= 60) { servoPulse(0, (uint16_t)us); Serial.printf("  %4d us\n", us); delay(250); }
            servoWrite(0, g_servoDeg);
            Serial.println(F("[CMD] 标定结束，回到当前角度"));
          }
          else if (k >= '0' && k <= '3') {           // 现场直接切预警等级
            g_level = (int)(k - '0');
            applyActuators();
            Serial.printf("[CMD] 本地等级切到 %c（%s）\n", k,
                          k == '0' ? "暗绿常亮/静音" : k == '1' ? "黄闪/单短声" :
                          k == '2' ? "橙闪/双短声" : "红快闪/滴哒急促");
          }
          else if (k == 'b') {                      // 蜂鸣器滴哒试听 5 秒
            Serial.println(F("[CMD] 三级节奏（滴哒滴哒）试听 5 秒"));
            buzzStop();
            g_buzzUntil = millis() + 5000;
            buzzStart(3);
          }
          else if (k == 'k') {                      // 逐颗点亮，数灯带颗数
            Serial.printf("[CMD] 逐颗点亮，当前 g_ledCount=%d\n", g_ledCount);
            for (int i = 0; i < g_ledCount; i++) {
              g_strip.setPixelColor(i, g_strip.Color(60, 60, 60));
              g_strip.show();
              delay(40);
            }
            Serial.println(F("[CMD] 数完了：后面还有没亮的，把 leds 调大"));
            applyActuators();
          }
          else if (k == 'l') {                      // 灯带+蜂鸣器自检
            Serial.println(F("[CMD] 灯带 全白→红→绿→蓝 + 蜂鸣器滴哒"));
            stripShow(90, 90, 90); g_buzzUntil = millis() + 1600; buzzStart(3); delay(600);
            stripShow(90, 90, 90); delay(600);
            stripShow(80, 0, 0);   delay(600);
            stripShow(0, 80, 0);   delay(600);
            stripShow(0, 0, 80);   delay(600);
            applyActuators();
          }
          else Serial.println(F("[HELP] a=上报 s=舵机扫 c=标定 l=自检 k=数灯 b=试听  0/1/2/3=直接切等级 ?=帮助"));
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
  analogReadResolution(12);

  pinMode(PIN_BUZZER, OUTPUT); digitalWrite(PIN_BUZZER, HIGH);   // 低电平响，先静音
  analogSetPinAttenuation(PIN_SOIL1, SOIL_ATTEN);
  analogSetPinAttenuation(PIN_SOIL2, SOIL_ATTEN);

  servoInit(0); servoInit(1);
  servoWrite(0, 0); servoWrite(1, 0);               // 上电回 0°

#if HAVE_STRIP
  g_strip.begin();
  g_strip.setBrightness(LED_BRIGHTNESS);
  g_strip.clear();
  g_strip.show();
#endif

  // MPU6050 上电比 ESP32 慢，开机只读一次很容易误报"未找到"→ 重试 3 次
  g_mpuOk = mpuInit();
  for (int i = 0; i < 3 && !g_mpuOk; i++) { delay(150); g_mpuOk = mpuInit(); }

  Serial.println();
  Serial.println(F("[BOOT] DisasterGuard · 板 C 节点（Node-C）"));
  Serial.println(F("[BOOT] 引脚: I2C 9/10  土壤 6/7  舵机 11/12  蜂鸣器 13  灯带 21"));
  Serial.printf("[BOOT] MPU6050=%s（地址 0x%02X）\n", g_mpuOk ? "ok" : "未找到，检查 9/10 与 3V3", MPU_ADDR);
  Serial.printf("[BOOT] 灯带=%s  %d 颗  舵机库=LEDC 内置\n", HAVE_STRIP ? "开" : "关（HAVE_STRIP 0，未装 NeoPixel 库）", NUM_LEDS);
  Serial.println(F("[BOOT] 每 2s 一行 JSON；0/1/2/3=切等级 l=自检 k=数灯 b=试听 a=上报"));
  Serial.println(F("[警告] 只插 USB 时 +5V 是倒灌的：先别接舵机/灯带，接 DC 5V 后再接"));

  applyActuators();
  g_lastPub = millis();

  // 无线通道：注册下行回调 + 连 WiFi（连不上不影响串口链路，双通道并存）
  g_dgCmd = onWirelessCmd;
  dgWifiBegin();
}

// ===================== 11. 主循环 =====================
void loop() {
  handleSerialCmd();
  dgLinkTick();                 // 无线发送/接收
  buzzTick();
  alarmLedTick();               // 预警灯带按等级闪烁
  if (millis() - g_lastPub >= PUB_INTERVAL_MS) {
    g_lastPub = millis();
    publish();
  }
  delay(5);
}