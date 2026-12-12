/*
 * ============================================================================
 * 御灾智巡 / DisasterGuard · 水泵（继电器 GPIO14）单独测试
 * ============================================================================
 * 干嘛用：只测水泵这条路，不跑整套自检 —— 自检每 5 秒会切 3 次继电器，
 *         泵会跟着一直启停，不适合观察出水。这个固件只按你的命令动作。
 *
 * 接线（板 A 继电器焊盘 → 继电器模块）：
 *     载板 +        → 模块 DC+     （线圈 5V）
 *     载板 −        → 模块 DC−     （GND，必须接）
 *     载板 GPIO14   → 模块 IN
 *   继电器输出端（NO COM NC，从左到右）：
 *     COM ← 水泵电源正极（USB 红线）
 *     NO  → 水泵红线
 *     NC  → 空
 *     水泵白线 → 水泵电源负极（不经过继电器）
 *
 * 烧录：ESP32S3 Dev Module / USB CDC On Boot = Enabled（插 USB 口）
 *       或 = Disabled（插 UART 口）/ Flash 16MB / PSRAM OPI PSRAM / 115200
 *
 * 串口命令（单字母 + 回车）：
 *   1 = 开泵        0 = 关泵        r = 翻转
 *   t = 自动 开 5s / 关 2s 循环 3 次   x = 停止自动
 *   ? = 帮助
 *
 * 安全：单次连续通电超过 MAX_ON_MS 会自动关泵（泵标称 3V，5V 下发热）。
 *       正式演示请把每次运行控制在 30 秒内。
 * ============================================================================
 */

#define PIN_PUMP          14      // 板 A 继电器焊盘 GPIO14
#define RELAY_ACTIVE_LOW   1      // 1 = 低电平吸合（这块 SRD-05VDC 模块的默认）
                                  // 0 = 高电平吸合（如果你的模块反相，改成 0）
#define MAX_ON_MS      30000UL    // 单次通电上限 30 秒，超时自动关
#define BAUD            115200

static bool     g_on       = false;
static uint32_t g_onSince  = 0;
static bool     g_auto     = false;
static int      g_autoStep = 0;       // 0..5：开/关交替，共 3 轮
static uint32_t g_autoAt   = 0;

// ---------------------------------------------------------------- 继电器动作
static void pumpWrite(bool on) {
  g_on = on;
  if (on) g_onSince = millis();
  digitalWrite(PIN_PUMP, RELAY_ACTIVE_LOW ? (on ? LOW : HIGH) : (on ? HIGH : LOW));
  Serial.printf("[PUMP] %s  已连续运行 %lu ms\n", on ? "开（继电器吸合）" : "关（继电器释放）",
                (unsigned long)(on ? 0 : millis() - g_onSince));
}

static void pumpOn()  { if (!g_on) pumpWrite(true); }
static void pumpOff() {
  uint32_t dur = g_on ? millis() - g_onSince : 0;
  if (g_on) pumpWrite(false);
  if (dur) Serial.printf("[PUMP] 本次运行 %lu ms\n", (unsigned long)dur);
}

static void autoStart() {
  g_auto = true; g_autoStep = 0; g_autoAt = millis();
  Serial.println("[AUTO] 开始：开 5s / 关 2s，循环 3 次（按 x 停止）");
}
static void autoStop() {
  g_auto = false; pumpOff();
  Serial.println("[AUTO] 停止");
}

static void printHelp() {
  Serial.println(F("[HELP] 1=开泵  0=关泵  r=翻转  t=自动 开5s关2s×3  x=停止自动  ?=本帮助"));
}

// ---------------------------------------------------------------- 入口
void setup() {
  Serial.begin(BAUD);
  delay(800);                                   // 等 USB CDC 枚举
  pinMode(PIN_PUMP, OUTPUT);
  digitalWrite(PIN_PUMP, RELAY_ACTIVE_LOW ? HIGH : LOW);   // 上电先关泵

  Serial.println();
  Serial.println(F("[BOOT] 水泵测试固件 · 板 A · GPIO14"));
  Serial.printf("[BOOT] 继电器极性=%s  单次上限=%lu ms\n",
                RELAY_ACTIVE_LOW ? "低电平吸合" : "高电平吸合", (unsigned long)MAX_ON_MS);
  Serial.println(F("[警告] 泵必须泡在水里；每次运行控制在 30 秒内。"));
  printHelp();
}

void loop() {
  // 串口命令
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r' || c == '\n' || c == ' ') continue;
    if (c >= 'A' && c <= 'Z') c = (char)(c + 32);
    switch (c) {
      case '1': g_auto = false; pumpOn();  break;
      case '0': g_auto = false; pumpOff(); break;
      case 'r': g_auto = false; g_on ? pumpOff() : pumpOn(); break;
      case 't': autoStart(); break;
      case 'x': autoStop();  break;
      case '?': printHelp(); break;
      default : Serial.println(F("[CMD] 未知命令，按 ? 看帮助")); break;
    }
  }

  // 自动循环：开 5s / 关 2s，共 3 轮
  if (g_auto) {
    uint32_t elapsed = millis() - g_autoAt;
    uint32_t need = (g_autoStep % 2 == 0) ? 5000 : 2000;
    if (elapsed >= need) {
      g_autoStep++;
      g_autoAt = millis();
      if (g_autoStep % 2 == 0) pumpOn(); else pumpOff();
      if (g_autoStep >= 6) autoStop();
    }
  }

  // 30 秒保护
  if (g_on && (millis() - g_onSince > MAX_ON_MS)) {
    Serial.println(F("[SAFE] 已连续运行超过 30 秒，自动关泵"));
    g_auto = false;
    pumpOff();
  }

  delay(5);
}
