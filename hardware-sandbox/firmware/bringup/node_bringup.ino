/*
 * ============================================================================
 * 御灾智巡 / DisasterGuard · ESP32-S3 采集节点上电自检（bring-up）固件
 * ============================================================================
 * 是什么：两块自制 ESP32-S3-N16R8 载板（A 板 / C 板）的开箱自检，不是生产固件。
 *   上电逐项查线，每项打印 [SELFTEST] 项目 ...... PASS|FAIL|SKIP  实测值；末尾给
 *   汇总 + 一行可直接复制的 JSON（原始读数）；之后每 5s 自动重跑，也收单字母命令。
 * 怎么烧（Arduino IDE + Arduino-ESP32 2.0.x，3.x 见【差异】）：开发板选 ESP32S3
 *   Dev Module，USB CDC On Boot = Enabled，Flash Size 16MB，PSRAM = OPI PSRAM，
 *   分区默认（固件很小）→ 选 COM 口上传 → 串口监视器 115200。IDE 要求文件夹与
 *   .ino 同名：本文件归档在 bringup/，要直接编译请复制成
 *   bringup/node_bringup/node_bringup.ino 再打开。
 * A 板 PASS：电源参考=只打 INFO 永不判失败；I2C=出现 0x76/0x77；BMP280=0xD0 回
 *   0x58 或 0x60 并打温度原始 ADC；超声波=有回波（无回波只 WARN：前方无物时属正常，
 *   只能证明该 GPIO 对未短路/未断路，请把平板物放 30cm 内重测）；DHT11=湿度
 *   0~100% 且温度合理；继电器=人工听 3 下咔哒（MANUAL）。
 * C 板 PASS：I2C=至少一个设备（期望 0x68）；MPU6050=WHO_AM_I 回 0x68/0x69 并打
 *   ax/ay/az；土壤 A/B=校正后 100~3200mV（悬空脚会 0V 或乱跳，专抓接错脚）；舵机/
 *   蜂鸣器/灯带=人工看或听（MANUAL）。
 *   汇总：PASS+MANUAL 计入通过，WARN 只提醒不算故障，SKIP=缺库没测；RESULT 只在有
 *   FAIL 时显示 SEE FAILURES，分项看【明细】行。
 * 两个硬件注意：1) 共地——DevKitC 的 GND 与载板 GND 不一定导通，万用表蜂鸣档量，
 *   不响就补一根杜邦线，否则 I2C / ADC / 舵机全会飘或直接失败；2) 5V 反灌——只插
 *   USB 时载板 +5V 会被开发板 VBUS 倒灌，接舵机/灯带/继电器前先插 DC 头(5V)并合
 *   开关，顺序 DC 先、USB 后。
 * 命令：a 重跑全部｜s 重扫 I2C｜l 灯带换色(C)｜v 舵机摆(C)｜b 蜂鸣器(C)｜r 继电器(A)｜? 帮助
 * 差异（本机无 Arduino 工具链，未实测）：ledcSetup / ledcAttachPin 在 3.x 已移除
 *   （改 ledcAttach(pin, freq, res)），ADC_11db 3.x 改名；引脚表与检查逻辑不用动。
 * ============================================================================
 */

// ===================== 0. 选板卡（烧写前必改）=====================
#define NODE_ROLE    1          // 1 = A 板（水位/环境/继电器）  3 = C 板（危岩/滑坡）
#define SERIAL_BAUD  115200
#if NODE_ROLE != 1 && NODE_ROLE != 3
  #error "NODE_ROLE 只能是 1（A 板）或 3（C 板）"
#endif
#if NODE_ROLE == 1
  #define ROLE_NAME "A 板（水位/环境/继电器）"
#else
  #define ROLE_NAME "C 板（危岩/滑坡）"
#endif

// ===================== 1. 引脚表 =====================
// ▼▼▼ PASTE THIS BLOCK INTO esp32s3_node.ino（整块可原样搬走）▼▼▼
#define PIN_SDA         9       // 公共 I2C：BMP280 @0x76/0x77 或 MPU6050 @0x68
#define PIN_SCL         10
#if NODE_ROLE == 1
// ---- A 板：水位 / 环境 / 继电器 ----
#define PIN_SR04_TRIG   4       // AJ-SR04M #1 TRIG
#define PIN_SR04_ECHO   5       // AJ-SR04M #1 ECHO（本板给 3V3 供电 → 3.3V 电平，直连，别分压）
#define PIN_SR04B_TRIG  6       // AJ-SR04M #2 TRIG
#define PIN_SR04B_ECHO  7       // AJ-SR04M #2 ECHO（同上，直连）
#define PIN_DHT         8       // DHT11 DATA（4.7k~10k 上拉到 3V3）
#define PIN_RELAY       14      // SRD-05VDC-SL-C IN，低电平吸合
#define PIN_RAIL_ADC1   1       // 空脚，仅作电源参考观测
#define PIN_RAIL_ADC2   2       // 空脚，仅作电源参考观测
#elif NODE_ROLE == 3
// ---- C 板：危岩 / 滑坡 ----
#define PIN_SOIL_A      6       // 电容式土壤探头 A AOUT（ADC1）
#define PIN_SOIL_B      7       // 电容式土壤探头 B AOUT（ADC1）
#define PIN_SERVO_A     11      // SG92R #1 危岩
#define PIN_SERVO_B     12      // SG92R #2 滑坡
#define PIN_BUZZER      13      // MH-FMD 有源蜂鸣器，低电平响
#define PIN_PIXEL       21      // WS2812B DIN
#define NUM_LEDS        8
#endif
// ▲▲▲ 引脚表结束（PASTE BLOCK END）▲▲▲

// ===================== 2. 参数 =====================
#define AUTO_RERUN_MS    5000   // 自动重跑周期；嫌舵机/蜂鸣器吵就改大或注掉 loop 内自动重跑
#define ULTRASONIC_US    30000  // pulseIn 超时 30ms ≈ 5m
#define SERVO_FREQ_HZ    50
#define SERVO_RES_BITS   16     // 16 位 → 20000us 周期对应 65535
#define SERVO_MIN_US     1000
#define SERVO_MAX_US     2000
#define SERVO_STEP_DEG   4
#define SERVO_STEP_MS    20     // 46 步 ≈ 0.92s，单路往返 ≈ 1.8s
#define SERVO_CH_A       0
#define SERVO_CH_B       1
#define SOIL_DRY_ADC     3000
#define SOIL_WET_ADC     1200
#define HAVE_RELAY       0      // 板 A 是否装了继电器模块：1=装（听 3 声咔哒）0=没装（自检如实记 SKIP）

// ===================== 3. 头文件 =====================
#include <Arduino.h>
#include <Wire.h>
#include <stdarg.h>
#include <stdio.h>
#include <string.h>

// 可选库：装了就用，没装就 SKIP，不引第三方依赖
#if NODE_ROLE == 1
  #if __has_include(<DHT.h>)
    #include <DHT.h>
    #define HAVE_DHT 1
  #endif
#endif
#ifndef HAVE_DHT
  #define HAVE_DHT 0
#endif
#if NODE_ROLE == 3
  #if __has_include(<Adafruit_NeoPixel.h>)
    #include <Adafruit_NeoPixel.h>
    #define HAVE_STRIP 1
  #endif
#endif
#ifndef HAVE_STRIP
  #define HAVE_STRIP 0
#endif

// ===================== 4. 全局状态 =====================
static int  g_pass = 0, g_fail = 0, g_warn = 0, g_skip = 0;
static unsigned long g_lastRun = 0;
static uint8_t g_i2cAddr[16];
static int     g_i2cCount = 0;  static String g_json = "{}";
#if NODE_ROLE == 1
  static int      g_railMv1 = 0, g_railMv2 = 0;
  static uint8_t g_bmpId = 0;  static uint32_t g_bmpRaw = 0;
  static long     g_usMm1 = -1, g_usMm2 = -1;
  static float    g_dhtT = NAN, g_dhtH = NAN;
  static bool     g_relayOn = false;
  #if HAVE_DHT
    static DHT g_dht(PIN_DHT, DHT11);
  #endif
#elif NODE_ROLE == 3
  static uint8_t g_mpuId = 0;
  static int16_t g_ax = 0, g_ay = 0, g_az = 0;
  static int     g_soilRaw[2] = {0, 0};
  static int     g_soilMv[2]  = {0, 0};
  static float   g_soilPct[2] = {NAN, NAN};
  #if HAVE_STRIP
    static Adafruit_NeoPixel g_strip(NUM_LEDS, PIN_PIXEL, NEO_GRB + NEO_KHZ800);
  #endif
#endif

// ===================== 5. 打印 / JSON 工具 =====================
static void stLine(const char *item, const char *verdict, const char *fmt, ...) {
  Serial.print(F("[SELFTEST] ")); Serial.print(item);
  int w = 0;                      // 汉字占 2 列，点线按显示宽度对齐，不按字节
  for (const unsigned char *p = (const unsigned char *)item; *p; ++p)
    w += ((*p & 0xC0) != 0x80) ? ((*p >= 0xE0) ? 2 : 1) : 0;
  int dots = 30 - w; if (dots < 2) dots = 2;
  for (int i = 0; i < dots; i++) Serial.print('.');
  Serial.print(' '); Serial.print(verdict); Serial.print(F("  "));
  char buf[256]; va_list ap; va_start(ap, fmt); vsnprintf(buf, sizeof(buf), fmt, ap); va_end(ap);
  Serial.println(buf);
  if (!strcmp(verdict, "PASS") || !strcmp(verdict, "MANUAL")) g_pass++;
  else if (!strcmp(verdict, "FAIL")) g_fail++;
  else if (!strcmp(verdict, "WARN")) g_warn++;
  else if (!strcmp(verdict, "SKIP")) g_skip++;
}
static void jsKey(const char *k) { if (g_json.length() > 1) g_json += ','; g_json += '"'; g_json += k; g_json += "\":"; }
static void jsNum(const char *k, long v) { jsKey(k); g_json += String(v); }
static void jsStr(const char *k, const char *v) { jsKey(k); g_json += '"'; g_json += v; g_json += '"'; }
static void jsFlt(const char *k, float v, int dec) { jsKey(k); if (isnan(v)) g_json += "null"; else g_json += String(v, dec); }

// ===================== 6. I2C 工具 =====================
static void i2cScan() {
  g_i2cCount = 0;
  for (uint8_t a = 0x01; a < 0x7F; a++) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0 && g_i2cCount < 16) g_i2cAddr[g_i2cCount++] = a;
  }
}
static String i2cList() {
  String s;
  for (int i = 0; i < g_i2cCount; i++) {
    char b[8]; snprintf(b, sizeof(b), "0x%02X", g_i2cAddr[i]);
    if (i) s += ','; s += b;
  }
  return s;
}
// 裸 Wire 读寄存器：先写寄存器号再读，用于芯片身份 / 原始 ADC
static bool i2cRead(uint8_t addr, uint8_t reg, uint8_t *buf, size_t len) {
  Wire.beginTransmission(addr); Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom((int)addr, (int)len) != (int)len) return false;
  for (size_t i = 0; i < len; i++) { if (!Wire.available()) return false; buf[i] = (uint8_t)Wire.read(); }
  return true;
}

// ===================== 7. A 板检查 =====================
#if NODE_ROLE == 1
static long pingMm(uint8_t trig, uint8_t echo) {
  digitalWrite(trig, LOW);  delayMicroseconds(4);
  digitalWrite(trig, HIGH); delayMicroseconds(10);
  digitalWrite(trig, LOW);
  unsigned long us = pulseIn(echo, HIGH, ULTRASONIC_US);
  if (us == 0) return -1;
  return (long)((us * 343UL) / 2000UL);        // 声速 343m/s，往返 /2
}
// 1) 电源轨参考：只打 INFO，永不计入通过/失败
static void checkRail() {
  g_railMv1 = (int)analogReadMilliVolts(PIN_RAIL_ADC1); g_railMv2 = (int)analogReadMilliVolts(PIN_RAIL_ADC2);
  stLine("电源参考(GPIO1/2)", "INFO",
         "GPIO1=%dmV GPIO2=%dmV；空脚悬空仅看数，请万用表实测 3V3≈3.30V / 5V≈5.0V", g_railMv1, g_railMv2);
}
// 2) I2C 扫描：出现 0x76/0x77 即 BMP280 的 SDA/SCL 通
static void checkI2C_A() {
  i2cScan();
  bool ok = false;  // 0x76/0x77 任一出现即算 BMP280 的 I2C 通
  for (int i = 0; i < g_i2cCount; i++) if (g_i2cAddr[i] == 0x76 || g_i2cAddr[i] == 0x77) ok = true;
  stLine("I2C 扫描", ok ? "PASS" : "FAIL", "发现 %d 个:[%s]%s", g_i2cCount, i2cList().c_str(),
         ok ? "" : "；0x76/0x77 未出现，查 SDA=9 SCL=10 与模块 3V3");
}
// 3) BMP280 身份 0xD0 + 温度原始 ADC
//    注意：不写 ctrl_meas 的话芯片一直停在 sleep 模式，0xFA..0xFC 恒为 0x80000（中值）——
//    那是"假读数"，只能证明 I2C 通，证明不了它真的在测。先配成 normal 模式再读。
static void bmpStart(uint8_t addr) {
  Wire.beginTransmission(addr); Wire.write(0xF4); Wire.write(0x27); Wire.endTransmission();  // osrs x1 + normal
  Wire.beginTransmission(addr); Wire.write(0xF5); Wire.write(0xA0); Wire.endTransmission();  // t_sb=1000ms
  delay(20);
}
static void checkBmp() {
  uint8_t id = 0, addr = 0x76; bool ok = i2cRead(addr, 0xD0, &id, 1);
  if (!ok) { addr = 0x77; ok = i2cRead(addr, 0xD0, &id, 1); }
  if (!ok) { stLine("BMP280 身份", "FAIL", "0x76/0x77 均无应答，先看 I2C 与模块 3V3 供电"); return; }
  g_bmpId = id; bmpStart(addr); uint8_t raw[3] = {0, 0, 0};
  if (!i2cRead(addr, 0xFA, raw, 3)) { stLine("BMP280 身份", "FAIL", "0x%02X 读 0xFA..0xFC 失败", addr); return; }
  g_bmpRaw = ((uint32_t)raw[0] << 12) | ((uint32_t)raw[1] << 4) | (raw[2] >> 4);
  bool pass = (id == 0x58 || id == 0x60);
  stLine("BMP280 身份", pass ? "PASS" : "FAIL",
         "addr=0x%02X id=0x%02X(%s) T_raw=0x%05X（捏住芯片数字应变化；恒 0x80000=没进测量模式）",
         addr, id, (id == 0x58) ? "BMP280" : (id == 0x60) ? "BME280" : "非 BMP/E", (unsigned)g_bmpRaw);
}
// 4) 两路超声波：有回波即 PASS；无回波只 WARN（可能前方真空）
static void checkUltrasonic() {
  g_usMm1 = pingMm(PIN_SR04_TRIG,  PIN_SR04_ECHO);
  g_usMm2 = pingMm(PIN_SR04B_TRIG, PIN_SR04B_ECHO);
  const char *tip = "；无回波：前方无物时属正常，只能证明该 GPIO 对未短路/未断路；请把平板物放在 30cm 内再按 a 重测";
  stLine("超声波 #1", (g_usMm1 > 0) ? "PASS" : "WARN", "%ld mm%s", g_usMm1, (g_usMm1 > 0) ? "" : tip);
  stLine("超声波 #2", (g_usMm2 > 0) ? "PASS" : "WARN", "%ld mm%s", g_usMm2, (g_usMm2 > 0) ? "" : tip);
}
// 5) DHT11：有库才测，读数越界即 FAIL
static void checkDht() {
#if HAVE_DHT
  g_dhtH = g_dht.readHumidity();
  g_dhtT = g_dht.readTemperature();
  bool ok = !isnan(g_dhtH) && g_dhtH >= 0.0f && g_dhtH <= 100.0f &&
            !isnan(g_dhtT) && g_dhtT > -40.0f && g_dhtT < 80.0f;
  stLine("DHT11", ok ? "PASS" : "FAIL", "T=%.1fC H=%.1f%%%s", g_dhtT, g_dhtH,
         ok ? "" : "；读数 NaN/越界，查 DATA=GPIO8 与 4.7k~10k 上拉");
#else
  stLine("DHT11", "SKIP", "未装 DHT sensor library：库管理器搜 \"DHT sensor library\" 装好再编译");
#endif
}
// 6) 继电器：通断 3 次，靠耳朵判 PASS（没装就如实记 SKIP，不驱动 GPIO14）
static void checkRelay() {
#if HAVE_RELAY
  stLine("继电器(GPIO14)", "MANUAL", "低/高各 300ms 共 3 次：听 3 下咔哒（LED 亮灭）=模块与 5V 正常");
  for (int i = 0; i < 3; i++) {
    digitalWrite(PIN_RELAY, LOW);  delay(300);
    digitalWrite(PIN_RELAY, HIGH); delay(300);
  }
#else
  stLine("继电器(GPIO14)", "SKIP", "未装继电器（HAVE_RELAY 0）：本项不测，不计入失败，也不影响其它项");
#endif
  g_relayOn = false;
}
#endif  // NODE_ROLE == 1

// ===================== 8. C 板检查 =====================
#if NODE_ROLE == 3
// 50Hz + 16 位：duty = us / 20000 * 65535
static void servoUs(uint8_t ch, uint16_t us) {
  uint32_t duty = (uint32_t)(((uint64_t)us * 65535ULL) / 20000ULL);
  ledcWrite(ch, duty);
}
static void servoAttach(uint8_t ch, uint8_t pin) {
  ledcSetup(ch, SERVO_FREQ_HZ, SERVO_RES_BITS);
  ledcAttachPin(pin, ch);
  servoUs(ch, SERVO_MIN_US);                  // 上电归 0°
}
// 0→180→0，每路约 1.8s，两路合计 3.6s（不超 4s）
static void servoRun(uint8_t ch) {
  for (int rev = 0; rev < 2; rev++)          // rev=0 正转 0→180，rev=1 反转 180→0
    for (int d = 0; d <= 180; d += SERVO_STEP_DEG) {
      int deg = rev ? (180 - d) : d;
      servoUs(ch, (uint16_t)map(deg, 0, 180, SERVO_MIN_US, SERVO_MAX_US)); delay(SERVO_STEP_MS);
    }
  servoUs(ch, SERVO_MIN_US);
}
static void beepTwice() {                     // 有源蜂鸣器：低电平响
  for (int i = 0; i < 2; i++) {
    digitalWrite(PIN_BUZZER, LOW);  delay(300);
    digitalWrite(PIN_BUZZER, HIGH); delay(200);
  }
}
#if HAVE_STRIP
static void stripFill(uint8_t r, uint8_t g, uint8_t b) {
  for (int i = 0; i < NUM_LEDS; i++) g_strip.setPixelColor(i, g_strip.Color(r, g, b));
  g_strip.show();
}
static void stripCycle() {
  stripFill(255, 0, 0); delay(300);  stripFill(0, 255, 0); delay(300);
  stripFill(0, 0, 255); delay(300);  stripFill(0, 0, 0);
}
#endif
// 1a) I2C 扫描
static void checkI2C_C() {
  i2cScan();
  stLine("I2C 扫描", (g_i2cCount > 0) ? "PASS" : "FAIL", "发现 %d 个:[%s]%s", g_i2cCount,
         i2cList().c_str(), (g_i2cCount > 0) ? "" : "；期望 0x68，查 SDA=9 SCL=10");
}
// 1b) MPU6050 身份 0x75 + 0x3B 起 14 字节原始值
static void checkMpu() {
  uint8_t id = 0, addr = 0x68; bool ok = i2cRead(addr, 0x75, &id, 1);
  if (!ok) { addr = 0x69; ok = i2cRead(addr, 0x75, &id, 1); }
  if (!ok) { stLine("MPU6050 身份", "FAIL", "0x68/0x69 均无应答，先看 I2C 与模块 3V3"); return; }
  g_mpuId = id;
  uint8_t b[14] = {0}; bool rok = i2cRead(addr, 0x3B, b, 14);
  if (rok) {
    g_ax = (int16_t)((b[0] << 8) | b[1]); g_ay = (int16_t)((b[2] << 8) | b[3]);
    g_az = (int16_t)((b[4] << 8) | b[5]);
  }
  bool pass = (id == 0x68 || id == 0x69);
  stLine("MPU6050 身份", pass ? "PASS" : "FAIL",
         "addr=0x%02X id=0x%02X %s ax=%d ay=%d az=%d（静止水平 az≈16384）",
         addr, id, rok ? "0x3B 读取成功" : "0x3B 读取失败", g_ax, g_ay, g_az);
}
// 2) 土壤 A/B：mV 是校准值，悬空脚会读 0V 或乱跳
static void checkSoil(int idx, uint8_t pin, const char *name) {
  int raw = analogRead(pin);
  int mv  = (int)analogReadMilliVolts(pin);
  float pct = (float)(SOIL_DRY_ADC - raw) / (float)(SOIL_DRY_ADC - SOIL_WET_ADC) * 100.0f;
  if (pct < 0) pct = 0; if (pct > 100) pct = 100;
  g_soilRaw[idx] = raw; g_soilMv[idx] = mv; g_soilPct[idx] = pct;
  bool ok = (mv > 100 && mv < 3200);
  stLine(name, ok ? "PASS" : "FAIL", "raw=%d mV=%d 含水≈%.0f%%（干=%d 湿=%d）%s", raw, mv, pct,
         SOIL_DRY_ADC, SOIL_WET_ADC, ok ? "" : "；0V 或乱跳=脚错/未供电");
}
// 3) 舵机扫描：看 SG92R 是否摆动
static void checkServos() {
  stLine("舵机(GPIO11/12)", "MANUAL", "两路 0→180→0 共约 3.6s：看是否摆动，不摆先查 5V 与共地");
  servoRun(SERVO_CH_A); servoRun(SERVO_CH_B);
}
// 4) 蜂鸣器：低电平响 2 声
static void checkBuzzer() {
  stLine("蜂鸣器(GPIO13)", "MANUAL", "低电平 300ms×2：听到两声=有源蜂鸣器与 5V 正常，无声查驱动三极管");
  beepTwice();
}
// 5) WS2812B：8 颗红/绿/蓝
static void checkStrip() {
#if HAVE_STRIP
  stLine("灯带(GPIO21)", "MANUAL", "8 颗红→绿→蓝各 300ms：不亮先看 5V 与 DIN 方向（GPIO21→DIN）");
  stripCycle();
#else
  stLine("灯带(GPIO21)", "SKIP", "未装 Adafruit NeoPixel：库管理器安装后重编译");
#endif
}
#endif  // NODE_ROLE == 3

// ===================== 9. 汇总 / JSON =====================
static String buildJson() {
  char tmp[16]; g_json = "{";
  jsNum("role", NODE_ROLE); jsNum("ms", (long)millis()); jsStr("i2c", i2cList().c_str());
#if NODE_ROLE == 1
  snprintf(tmp, sizeof(tmp), "0x%02X", g_bmpId);            jsStr("bmp_id", tmp);
  snprintf(tmp, sizeof(tmp), "0x%05X", (unsigned)g_bmpRaw); jsStr("bmp_t_raw", tmp);
  jsNum("us1_mm", g_usMm1); jsNum("us2_mm", g_usMm2); jsFlt("dht_t", g_dhtT, 1); jsFlt("dht_h", g_dhtH, 1);
  jsNum("rail1_mv", g_railMv1); jsNum("rail2_mv", g_railMv2); jsNum("relay", g_relayOn ? 1 : 0);
#elif NODE_ROLE == 3
  snprintf(tmp, sizeof(tmp), "0x%02X", g_mpuId);            jsStr("mpu_id", tmp);
  jsNum("ax", g_ax); jsNum("ay", g_ay); jsNum("az", g_az);
  jsNum("soil1_raw", g_soilRaw[0]); jsNum("soil1_mv", g_soilMv[0]); jsFlt("soil1_pct", g_soilPct[0], 0);
  jsNum("soil2_raw", g_soilRaw[1]); jsNum("soil2_mv", g_soilMv[1]); jsFlt("soil2_pct", g_soilPct[1], 0);
#endif
  g_json += '}';
  return g_json;
}
static void runAllTests() {
  unsigned long t0 = millis(); g_pass = g_fail = g_warn = g_skip = 0;
  Serial.println();
  Serial.printf("[SELFTEST] ===== 自检开始 role=%d %s =====\n", NODE_ROLE, ROLE_NAME);
#if NODE_ROLE == 1
  checkRail(); checkI2C_A(); checkBmp(); checkUltrasonic(); checkDht(); checkRelay();
#elif NODE_ROLE == 3
  checkI2C_C(); checkMpu();
  checkSoil(0, PIN_SOIL_A, "土壤 A(GPIO6)"); checkSoil(1, PIN_SOIL_B, "土壤 B(GPIO7)");
  checkServos(); checkBuzzer(); checkStrip();
#endif
  int total = g_pass + g_fail + g_warn + g_skip;
  Serial.printf("[SELFTEST] RESULT %d/%d -> %s\n", g_pass, total, (g_fail == 0) ? "ALL PASS" : "SEE FAILURES");
  Serial.printf("[SELFTEST] 明细 通过=%d 失败=%d 警告=%d 跳过=%d 用时=%lums\n",
                g_pass, g_fail, g_warn, g_skip, millis() - t0);
  Serial.print(F("[SELFTEST] JSON ")); Serial.println(buildJson());
  g_lastRun = millis();
}
static void printHelp() {
  Serial.println(F("[HELP] a=重跑  s=重扫 I2C  l=灯带(C)  v=舵机(C)  b=蜂鸣器(C)  r=继电器(A)  ?=帮助"));
}

// ===================== 10. 串口命令 =====================
static void pollSerial() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read(); if (c == '\r' || c == '\n' || c == ' ') continue;
    if (c >= 'A' && c <= 'Z') c = (char)(c + 32);
    switch (c) {
      case 'a': runAllTests(); break;
      case 's': i2cScan(); Serial.printf("[CMD] I2C 扫描：%d 个 [%s]\n", g_i2cCount, i2cList().c_str()); break;
      case '?': printHelp(); break;
#if NODE_ROLE == 3
      case 'l':
  #if HAVE_STRIP
        Serial.println(F("[CMD] 灯带 红→绿→蓝")); stripCycle(); break;
  #else
        Serial.println(F("[CMD] 未装 Adafruit NeoPixel，灯带不可用")); break;
  #endif
      case 'v': Serial.println(F("[CMD] 舵机 0→180→0（两路）")); servoRun(SERVO_CH_A); servoRun(SERVO_CH_B); break;
      case 'b': Serial.println(F("[CMD] 蜂鸣器 2 声")); beepTwice(); break;
      case 'r': Serial.println(F("[CMD] 本角色没有继电器（只在 A 板）")); break;
#else
      case 'r': g_relayOn = !g_relayOn; digitalWrite(PIN_RELAY, g_relayOn ? LOW : HIGH);
                Serial.printf("[CMD] 继电器 -> %s（低电平吸合）\n", g_relayOn ? "吸合" : "释放"); break;
      case 'l': case 'v': case 'b':
                Serial.println(F("[CMD] 本角色没有灯带/舵机/蜂鸣器（只在 C 板）")); break;
#endif
      default: Serial.println(F("[CMD] 未知命令，按 ? 看帮助")); break;
    }
  }
}

// ===================== 11. 入口 =====================
void setup() {
  Serial.begin(SERIAL_BAUD);
  delay(900); Serial.println();      // 等 USB CDC 枚举，否则前几行会丢
  Serial.println(F("[BOOT] 御灾智巡 / DisasterGuard —— ESP32-S3 节点自检固件"));
  Serial.printf("[BOOT] NODE_ROLE=%d %s 波特率=%d\n", NODE_ROLE, ROLE_NAME, SERIAL_BAUD);
  Serial.println(F("[警告] 只插 USB 时载板 +5V 会被开发板 VBUS 反灌：舵机/灯带/继电器"));
  Serial.println(F("[警告] 必须等 DC 头(5V)上电后再接；上电顺序 DC 先、USB 后。"));
  Serial.println(F("[警告] 万用表先量 DevKitC GND 与载板 GND：不导通就补一根线（共地）。"));
  pinMode(PIN_SDA, INPUT_PULLUP); pinMode(PIN_SCL, INPUT_PULLUP);
  Wire.begin(PIN_SDA, PIN_SCL); Wire.setClock(100000); analogReadResolution(12);
#if NODE_ROLE == 1
  pinMode(PIN_RAIL_ADC1, INPUT); analogSetPinAttenuation(PIN_RAIL_ADC1, ADC_11db);
  pinMode(PIN_RAIL_ADC2, INPUT); analogSetPinAttenuation(PIN_RAIL_ADC2, ADC_11db);
  pinMode(PIN_SR04_TRIG,  OUTPUT); digitalWrite(PIN_SR04_TRIG, LOW);
  pinMode(PIN_SR04_ECHO,  INPUT);
  pinMode(PIN_SR04B_TRIG, OUTPUT); digitalWrite(PIN_SR04B_TRIG, LOW);
  pinMode(PIN_SR04B_ECHO, INPUT);
  pinMode(PIN_RELAY, OUTPUT);      digitalWrite(PIN_RELAY, HIGH);   // 上电先释放
  #if HAVE_DHT
    g_dht.begin(); delay(1200);      // DHT11 上电需 1s 稳定，首读才准
  #endif
#elif NODE_ROLE == 3
  pinMode(PIN_BUZZER, OUTPUT); digitalWrite(PIN_BUZZER, HIGH);      // 低电平响，先静音
  analogSetPinAttenuation(PIN_SOIL_A, ADC_11db);
  analogSetPinAttenuation(PIN_SOIL_B, ADC_11db);
  servoAttach(SERVO_CH_A, PIN_SERVO_A); servoAttach(SERVO_CH_B, PIN_SERVO_B);
  #if HAVE_STRIP
    g_strip.begin(); g_strip.setBrightness(40); g_strip.clear(); g_strip.show();
  #endif
#endif
  printHelp(); runAllTests();
}

void loop() {
  pollSerial();
  if (millis() - g_lastRun >= AUTO_RERUN_MS) runAllTests();
  delay(5);
}
