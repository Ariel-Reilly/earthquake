/*
 * ============================================================================
 * 御灾智巡 / DisasterGuard · ESP32-S3 节点固件（板 A / 板 C 二合一）
 * ============================================================================
 * 本文件替换旧的 esp32s3_node.ino（旧版权限是经典 ESP32 引脚，且 JSON 嵌了
 * sensors 层，网关解不开）。引脚全部按 Gerber 网表对齐自制载板：
 *
 *   板 A（NODE_ROLE 1，放水槽边）
 *     超声波① TRIG=4 / Echo=5    水位
 *     超声波② TRIG=6 / Echo=7    积水
 *     DHT11    DATA=8            湿度（温度备用）
 *     BMP280   SDA=9 / SCL=10    气压/温度（3V3，与板 C 的 MPU6050 同号，不同板不冲突）
 *     继电器   IN=14             水泵（低电平吸合）
 *
 *   板 C（NODE_ROLE 3，放坡体边）
 *     MPU6050  SDA=9 / SCL=10    倾角（裸 I2C 读，不依赖 Adafruit 库）
 *     土壤 A/B AOUT=6 / 7        模拟量（ADC1，3V3 供电）
 *     舵机①/② 11 / 12            LEDC 直接驱动，不依赖 ESP32Servo
 *     蜂鸣器   IO=13             有源，低电平响
 *     灯带     DIN=21            WS2812B
 *
 * 串口协议：115200，每 PUB_INTERVAL_MS 输出一行**平铺 JSON**（网关 read_serial
 * 只认行首 '{'，不做嵌套解包；字段名必须与 build_payloads() 里的一致）：
 *
 *   Node-A: {"node":"Node-A","seq":n,"water_mm":..,"water2_mm":..,"pond_cm":..,
 *            "temp_c":..,"humidity":..,"rain_tips":n,"pump":0/1,"send_ms":}
 *   Node-C: {"node":"Node-C","seq":n,"tilt1_deg":..,"tilt2_deg":..,
 *            "soil1_adc":..,"soil2_adc":..,"soil3_adc":..,
 *            "crack1_adc":512,"crack2_adc":512,"send_ms":}
 *
 * 下行执行器命令（一行 JSON，来自网关/串口）：
 *   {"actuators":{"pump":0-100,"servo":0-180,"servo2":0-180,"drain":0/1,"level":0-3}}
 *
 * 本地调试命令（单字母）：a=立刻上报一次  p=翻水泵  l=灯带/蜂鸣器自检  ?=帮助
 *
 * 依赖（都可用「库管理器」装；缺库会自动降级，不报错）：
 *   DHT sensor library（必需，板 A 湿度）
 *   Adafruit BMP280 Library（可选，板 A 气压/温度）
 *   Adafruit NeoPixel（可选，板 C 灯带）
 *   — ArduinoJson / ESP32Servo / Adafruit_MPU6050 都不需要：JSON 用 snprintf、
 *     舵机用 LEDC、MPU6050 用裸 Wire。
 *
 * 烧录：ESP32S3 Dev Module / Flash 16MB / PSRAM = OPI PSRAM
 *       USB CDC On Boot = Enabled（插原生 USB 口）或 Disabled（插 UART 口）
 *
 * ⚠️ Arduino-ESP32 3.x 若报 ADC_11db 未定义，把 SOIL_ATTEN 那行改成 ADC_ATTEN_DB_11。
 * ============================================================================
 */

// ===================== 0. 选板（烧写前必改）=====================
#define NODE_ROLE          1      // 1 = 板 A（水位/环境/继电器）  3 = 板 C（危岩/滑坡）
#define SERIAL_BAUD    115200
#define PUB_INTERVAL_MS   2000    // 与 config.yaml publish.interval_sec 对齐；DHT11 不能快于 1s
#define PUMP_MAX_ON_MS 30000UL    // 单次喷淋上限 30 秒（泵标称 3V，5V 下会发热）
#define NUM_LEDS           8      // 灯带实际点亮颗数（1m/72 灯全白要 3.6A，远超 5V/2A）

#if NODE_ROLE != 1 && NODE_ROLE != 3
  #error "NODE_ROLE 只能是 1（板 A）或 3（板 C）—— 本版没有 Node-B"
#endif

// ===================== 1. 引脚表（来自 PCB 网表，勿凭记忆改）=====================
#define PIN_SDA     9
#define PIN_SCL    10
#if NODE_ROLE == 1
  #define PIN_SR04_TRIG    4
  #define PIN_SR04_ECHO    5     // 本板 3V3 供电 → Echo 是 3.3V 电平，直连，不分压
  #define PIN_SR04B_TRIG   6
  #define PIN_SR04B_ECHO   7
  #define PIN_DHT          8
  #define PIN_RELAY       14
  #define RELAY_ACTIVE_LOW 1     // 1 = 低电平吸合（SRD-05VDC 模块默认）
#else
  #define PIN_SOIL1        6     // ADC1_CH5
  #define PIN_SOIL2        7     // ADC1_CH6
  #define PIN_SERVO1      11
  #define PIN_SERVO2      12
  #define PIN_BUZZER      13     // 有源蜂鸣器：digitalWrite(LOW) 响
  #define PIN_PIXEL       21
#endif

// ===================== 2. 标定 =====================
#define TANK_DEPTH_MM      80.0f   // 沙盘水深满量程
#define SENSOR_HEIGHT_MM  300.0f   // 超声波探头到槽底距离（盲区 25cm，必须架高）
#define RAIN_MM_PER_SEC     0.40f  // 泵开着时的等价雨强（演示尺度）
#define ULTRASONIC_US    30000UL   // pulseIn 超时 30ms ≈ 5m
#define SOIL_ATTEN        ADC_11db
#define SERVO_FREQ_HZ        50
#define SERVO_MIN_US       1000
#define SERVO_MAX_US       2000

// ===================== 3. 可选库（装了就用，没装自动降级）=====================
#include <Arduino.h>
#include <Wire.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#if NODE_ROLE == 1
  #if __has_include(<DHT.h>)
    #include <DHT.h>
    #define HAVE_DHT 1
  #endif
  #if __has_include(<Adafruit_BMP280.h>)
    #include <Adafruit_BMP280.h>
    #define HAVE_BMP 1
  #endif
#else
  #if __has_include(<Adafruit_NeoPixel.h>)
    #include <Adafruit_NeoPixel.h>
    #define HAVE_STRIP 1
  #endif
#endif
#ifndef HAVE_DHT
  #define HAVE_DHT 0
#endif
#ifndef HAVE_BMP
  #define HAVE_BMP 0
#endif
#ifndef HAVE_STRIP
  #define HAVE_STRIP 0
#endif

#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  #define LEDC_NEW_API 1
#else
  #define LEDC_NEW_API 0
#endif

// ===================== 4. 全局状态 =====================
static unsigned long g_seq     = 0;
static unsigned long g_lastPub = 0;
static float  g_rainMm         = 0.0f;    // 演示尺度累计降雨
static bool   g_pumpOn         = false;
static unsigned long g_pumpSince = 0;
static int    g_servoDeg       = 0;
static int    g_servo2Deg      = 0;
static int    g_level          = 0;       // 0=正常 1=黄 2=橙 3=红
static int    g_drain          = 0;

#if NODE_ROLE == 1
  #if HAVE_DHT
    static DHT g_dht(PIN_DHT, DHT11);
  #endif
  #if HAVE_BMP
    static Adafruit_BMP280 g_bmp;
    static bool g_bmpOk = false;
  #endif
  static float g_temp = NAN, g_hum = NAN;
  static unsigned long g_tips = 0;
#else
  static uint8_t g_servoPin[2] = { PIN_SERVO1, PIN_SERVO2 };
  static float g_tilt1 = NAN, g_tilt2 = NAN;
  static int   g_soil[2] = {0, 0};
  #if HAVE_STRIP
    static Adafruit_NeoPixel g_strip(NUM_LEDS, PIN_PIXEL, NEO_GRB + NEO_KHZ800);
  #endif
#endif

// ===================== 5. 小工具 =====================
// float → JSON 片段；NaN 输出 null（否则 "nan" 会让网关 json.loads 崩）
static int jf(char *dst, size_t n, float v, int dec) {
  if (isnan(v) || isinf(v)) return snprintf(dst, n, "null");
  return snprintf(dst, n, "%.*f", dec, v);
}

// 从一行 JSON 里取数字（够用就行：找 "key": 再 atof）
static bool jsonNum(const char *line, const char *key, float *out) {
  char pat[32];
  snprintf(pat, sizeof(pat), "\"%s\":", key);
  const char *p = strstr(line, pat);
  if (!p) return false;
  *out = (float)atof(p + strlen(pat));
  return true;
}

#if NODE_ROLE == 1
static int i2cFind(uint8_t addr) {
  Wire.beginTransmission(addr);
  return (Wire.endTransmission() == 0) ? 1 : 0;
}
#endif

// ===================== 6. 执行器 =====================
#if NODE_ROLE == 1
static void pumpWrite(bool on) {
  if (on && !g_pumpOn) g_pumpSince = millis();
  g_pumpOn = on;
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
}
#endif

#if NODE_ROLE == 3
static void servoInitAll() {
  for (int i = 0; i < 2; i++) {
  #if LEDC_NEW_API
    ledcAttach(g_servoPin[i], SERVO_FREQ_HZ, 16);
  #else
    ledcSetup(i, SERVO_FREQ_HZ, 16);
    ledcAttachPin(g_servoPin[i], i);
  #endif
  }
}
static void servoWrite(int i, int deg) {
  uint32_t us   = SERVO_MIN_US + (uint32_t)constrain(deg, 0, 180) * (SERVO_MAX_US - SERVO_MIN_US) / 180u;
  uint32_t duty = (uint32_t)(((uint64_t)us * 65535ULL) / 20000ULL);   // 50Hz → 20000us
  #if LEDC_NEW_API
    ledcWrite(g_servoPin[i], duty);
  #else
    ledcWrite(i, duty);
  #endif
}
static void stripShow(uint8_t r, uint8_t g, uint8_t b) {
  #if HAVE_STRIP
    for (int i = 0; i < NUM_LEDS; i++) g_strip.setPixelColor(i, g_strip.Color(r, g, b));
    g_strip.show();
  #endif
}
// 预警等级 → 灯色 + 蜂鸣器（有源低电平）
static void applyAlarm(int level, bool on) {
  if (!on) { stripShow(0, 10, 3); digitalWrite(PIN_BUZZER, HIGH); return; }
  if (level >= 3)      { stripShow(80, 0, 0);  digitalWrite(PIN_BUZZER, LOW); }
  else if (level == 2) { stripShow(80, 30, 0); digitalWrite(PIN_BUZZER, LOW); }
  else                 { stripShow(70, 60, 0); digitalWrite(PIN_BUZZER, LOW); }
}
#endif

static void applyActuators() {
#if NODE_ROLE == 1
  pumpWrite(g_pumpOn);
#else
  servoWrite(0, g_servoDeg);
  servoWrite(1, g_servo2Deg);
  applyAlarm(g_level, g_drain > 0 || g_level > 0);
#endif
}

// ===================== 7. 采集 =====================
#if NODE_ROLE == 1
static float readRangeMm(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(4);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, ULTRASONIC_US);
  if (us == 0) return -1.0f;
  return (float)((us * 343UL) / 2000UL);
}
static float waterDepthMm(float dist) {
  if (dist < 0) return 0.0f;
  float d = SENSOR_HEIGHT_MM - dist;
  if (d < 0) d = 0;
  if (d > TANK_DEPTH_MM) d = TANK_DEPTH_MM;
  return d;
}
#endif

#if NODE_ROLE == 3
static int16_t accelRaw[3] = {0, 0, 0};
static bool readMpu() {
  Wire.beginTransmission(0x68);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(0x68, 6) != 6) return false;
  for (int i = 0; i < 3; i++) {
    uint8_t hi = (uint8_t)Wire.read(), lo = (uint8_t)Wire.read();
    accelRaw[i] = (int16_t)((hi << 8) | lo);
  }
  return true;
}
static float tiltDeg() {
  float ax = accelRaw[0] / 16384.0f, ay = accelRaw[1] / 16384.0f, az = accelRaw[2] / 16384.0f;
  float r = atan2(sqrt(ay * ay + az * az), ax) * 180.0f / PI;   // 相对水平面的倾角
  return r;
}
#endif

// ===================== 8. 上报 =====================
static void publish() {
  char buf[512];
  char ts[16], hs[16];
#if NODE_ROLE == 1
  float d1 = readRangeMm(PIN_SR04_TRIG,  PIN_SR04_ECHO);
  float d2 = readRangeMm(PIN_SR04B_TRIG, PIN_SR04B_ECHO);
  float w1 = waterDepthMm(d1);
  float w2 = waterDepthMm(d2);
  float pond = w2 / 10.0f; if (pond < 0) pond = 0; if (pond > 60) pond = 60;

  #if HAVE_DHT
    g_hum  = g_dht.readHumidity();
    g_temp = g_dht.readTemperature();
  #endif
  #if HAVE_BMP
    if (g_bmpOk) {                       // BMP280 温度更准，有就用它覆盖
      float t = g_bmp.readTemperature();
      if (!isnan(t)) g_temp = t;
    }
  #endif

  // 泵在喷 = 在下雨（没有实体翻斗雨量计时的等价换算）
  if (g_pumpOn) g_rainMm += RAIN_MM_PER_SEC * (PUB_INTERVAL_MS / 1000.0f);
  g_tips = (unsigned long)(g_rainMm / 0.5f);            // 网关按 0.5mm/斗 复原

  jf(ts, sizeof(ts), g_temp, 1);
  jf(hs, sizeof(hs), g_hum, 1);
  snprintf(buf, sizeof(buf),
           "{\"node\":\"Node-A\",\"seq\":%lu,\"water_mm\":%.1f,\"water2_mm\":%.1f,\"pond_cm\":%.1f,"
           "\"temp_c\":%s,\"humidity\":%s,\"rain_tips\":%lu,\"pump\":%d,\"send_ms\":%lu}",
           ++g_seq, w1, w2, pond, ts, hs, g_tips, g_pumpOn ? 1 : 0, millis());
#else
  bool mpu = readMpu();
  if (mpu) {
    g_tilt1 = tiltDeg();
    g_tilt2 = tiltDeg() * 0.9f;          // 单颗 MPU6050：第二轴按比例占位（未装第二颗时）
  } else {
    g_tilt1 = NAN; g_tilt2 = NAN;
  }
  g_soil[0] = analogRead(PIN_SOIL1);
  g_soil[1] = analogRead(PIN_SOIL2);
  int soilAvg = (g_soil[0] + g_soil[1]) / 2;

  jf(ts, sizeof(ts), g_tilt1, 2);
  jf(hs, sizeof(hs), g_tilt2, 2);
  snprintf(buf, sizeof(buf),
           "{\"node\":\"Node-C\",\"seq\":%lu,\"tilt1_deg\":%s,\"tilt2_deg\":%s,"
           "\"soil1_adc\":%d,\"soil2_adc\":%d,\"soil3_adc\":%d,"
           "\"crack1_adc\":512,\"crack2_adc\":512,\"send_ms\":%lu}",
           ++g_seq, ts, hs, g_soil[0], g_soil[1], soilAvg, millis());
#endif
  Serial.println(buf);
}

// ===================== 9. 串口下行 =====================
static void handleSerialCmd() {
  static char line[256];
  static size_t len = 0;
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n' || c == '\r') {
      line[len] = 0;
      if (len > 0) {
        if (line[0] == '{') {                       // 网关下发的执行器命令
          float v;
          if (jsonNum(line, "pump", &v))   g_pumpOn    = (v > 0);
          if (jsonNum(line, "servo", &v))  g_servoDeg  = (int)constrain(v, 0, 180);
          if (jsonNum(line, "servo2", &v)) g_servo2Deg = (int)constrain(v, 0, 180);
          if (jsonNum(line, "drain", &v))  g_drain     = (int)v;
          if (jsonNum(line, "level", &v))  g_level     = (int)constrain(v, 0, 3);
          applyActuators();
          Serial.printf("[CMD] pump=%d servo=%d servo2=%d drain=%d level=%d\n",
                        g_pumpOn, g_servoDeg, g_servo2Deg, g_drain, g_level);
        } else {                                    // 本地单字母调试
          char k = line[0]; if (k >= 'A' && k <= 'Z') k = (char)(k + 32);
          switch (k) {
            case 'a': publish(); break;
          #if NODE_ROLE == 1
            case 'p': g_pumpOn = !g_pumpOn; applyActuators();
                      Serial.printf("[CMD] 水泵 -> %s\n", g_pumpOn ? "开" : "关"); break;
          #endif
          #if NODE_ROLE == 3
            case 'l': applyAlarm(3, true); delay(400); applyAlarm(0, false);
                      Serial.println("[CMD] 灯带+蜂鸣器自检"); break;
          #endif
            case '?': Serial.println(F("[HELP] a=上报一次  p=翻水泵(A)  l=灯带/蜂鸣器(C)  ?=帮助")); break;
            default : Serial.println(F("[CMD] 未知命令，按 ? 看帮助")); break;
          }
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
  delay(800);                          // 等 USB CDC 枚举，否则前几行会丢

  pinMode(PIN_SDA, INPUT_PULLUP);
  pinMode(PIN_SCL, INPUT_PULLUP);
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(100000);
  analogReadResolution(12);

  Serial.println();
  Serial.printf("[BOOT] DisasterGuard 节点固件  NODE_ROLE=%d\n", NODE_ROLE);

#if NODE_ROLE == 1
  pinMode(PIN_SR04_TRIG,  OUTPUT); digitalWrite(PIN_SR04_TRIG, LOW);
  pinMode(PIN_SR04_ECHO,  INPUT);
  pinMode(PIN_SR04B_TRIG, OUTPUT); digitalWrite(PIN_SR04B_TRIG, LOW);
  pinMode(PIN_SR04B_ECHO, INPUT);
  pinMode(PIN_RELAY, OUTPUT);
  digitalWrite(PIN_RELAY, RELAY_ACTIVE_LOW ? HIGH : LOW);   // ★ 上电必须先关泵
  #if HAVE_DHT
    g_dht.begin();
    delay(1200);                       // DHT11 上电需 1s 稳定
  #endif
  #if HAVE_BMP
    g_bmpOk = g_bmp.begin(0x76) || g_bmp.begin(0x77);
    if (g_bmpOk) g_bmp.setSampling(Adafruit_BMP280::MODE_NORMAL,
                                   Adafruit_BMP280::SAMPLING_X2,
                                   Adafruit_BMP280::SAMPLING_X16,
                                   Adafruit_BMP280::FILTER_X16,
                                   Adafruit_BMP280::STANDBY_MS_500);
    Serial.printf("[BOOT] BMP280=%s\n", g_bmpOk ? "ok" : "未找到（温度回落到 DHT11）");
  #endif
  Serial.printf("[BOOT] I2C: BMP280@%s  DHT11=%s  (先测 3V3 与共地)\n",
                i2cFind(0x76) ? "0x76" : (i2cFind(0x77) ? "0x77" : "未找到"),
                HAVE_DHT ? "库已装" : "缺库 SKIP");
#else
  pinMode(PIN_BUZZER, OUTPUT); digitalWrite(PIN_BUZZER, HIGH);    // 低电平响，先静音
  analogSetPinAttenuation(PIN_SOIL1, SOIL_ATTEN);
  analogSetPinAttenuation(PIN_SOIL2, SOIL_ATTEN);
  servoInitAll();
  servoWrite(0, 0); servoWrite(1, 0);
  #if HAVE_STRIP
    g_strip.begin();
    g_strip.setBrightness(40);
    g_strip.clear();
    g_strip.show();
  #endif
  Serial.printf("[BOOT] MPU6050=%s  I2C scan...\n", readMpu() ? "ok" : "未找到");
#endif

  Serial.println(F("[BOOT] 串口 115200，每 2s 一行平铺 JSON；a=立刻上报 p=翻水泵"));
  Serial.println(F("[BOOT] 下行格式：{\"actuators\":{\"pump\":0-100,\"servo\":0-180,\"drain\":0/1,\"level\":0-3}}"));
  applyActuators();
  g_lastPub = millis();
}

// ===================== 11. 主循环 =====================
void loop() {
  handleSerialCmd();

  // 水泵超时保护：单次喷淋不超过 30 秒
  if (g_pumpOn && (millis() - g_pumpSince > PUMP_MAX_ON_MS)) {
    Serial.println(F("[SAFE] 水泵已连续运行 30s，自动关闭"));
    g_pumpOn = false;
    applyActuators();
  }

  if (millis() - g_lastPub >= PUB_INTERVAL_MS) {
    g_lastPub = millis();
    publish();
  }
  delay(5);
}
