/*
 * wifi_link.h — ESP32-S3 无线直连通道（WiFi + MQTT）
 * ============================================================================
 * 作用：让板子不再依赖「USB 串口 + 电脑网关」，自己连 WiFi、自己发 MQTT，
 *      平台侧 EMQX 收 topic=disasterguard/{设备码}/data，与串口网关口径完全一致。
 *
 * 行为：
 *   - 开机读 NVS 里的 WiFi/MQTT 配置（没有就用 wifi_config.h 的默认值）
 *   - 连上后订阅 disasterguard/sandbox/cmd/{Node-X}，收到 JSON 交给板级回调
 *   - 断线自动重连；离线靠 LWT 发 {"online":0}，平台能看到掉线
 *
 * 现场改 WiFi（不用重新烧录）：串口发一行
 *   {"wifi":{"ssid":"Ariel的Pura 90 Pro","pass":"密码","host":"192.168.43.5"}}
 * ============================================================================
 */
#pragma once

#include <WiFi.h>
#include <PubSubClient.h>
#include <Preferences.h>
#include "wifi_config.h"

typedef void (*DgCmdHandler)(const char *payload);

static Preferences   g_dgPref;
static WiFiClient    g_dgNet;
static PubSubClient  g_dgMqtt(g_dgNet);
static DgCmdHandler  g_dgCmd        = nullptr;
static bool          g_dgWifiBegun  = false;
static unsigned long g_dgLastTry    = 0;
static unsigned long g_dgLastRetry  = 0;

static char     g_dgSsid[33] = DG_WIFI_SSID;
static char     g_dgPass[65] = DG_WIFI_PASS;
static char     g_dgHost[40] = DG_MQTT_HOST;
static uint16_t g_dgPort     = DG_MQTT_PORT;
static char     g_dgUser[40] = DG_MQTT_USER;
static char     g_dgMqttPw[64] = DG_MQTT_PASS;
static char     g_dgNode[24] = DG_NODE_ID;

static void dgPrefLoad() {
  g_dgPref.begin("dgwifi", false);
  String s;
  s = g_dgPref.getString("ssid", ""); if (s.length()) strlcpy(g_dgSsid, s.c_str(), sizeof(g_dgSsid));
  s = g_dgPref.getString("pass", ""); if (s.length()) strlcpy(g_dgPass, s.c_str(), sizeof(g_dgPass));
  s = g_dgPref.getString("host", ""); if (s.length()) strlcpy(g_dgHost, s.c_str(), sizeof(g_dgHost));
  uint16_t p = g_dgPref.getUShort("port", 0); if (p) g_dgPort = p;
  s = g_dgPref.getString("user", ""); if (s.length()) strlcpy(g_dgUser, s.c_str(), sizeof(g_dgUser));
  s = g_dgPref.getString("mpw",  ""); if (s.length()) strlcpy(g_dgMqttPw, s.c_str(), sizeof(g_dgMqttPw));
}

/** 现场改配置：只覆盖传进来的非空项，写进 NVS，掉电不丢。 */
static void dgPrefSet(const char *ssid, const char *pass, const char *host,
                      const char *user, const char *mpw) {
  g_dgPref.begin("dgwifi", false);
  if (ssid && *ssid) { g_dgPref.putString("ssid", ssid); strlcpy(g_dgSsid, ssid, sizeof(g_dgSsid)); }
  if (pass)          { g_dgPref.putString("pass", pass); strlcpy(g_dgPass, pass, sizeof(g_dgPass)); }
  if (host && *host) { g_dgPref.putString("host", host); strlcpy(g_dgHost, host, sizeof(g_dgHost)); }
  if (user)          { g_dgPref.putString("user", user); strlcpy(g_dgUser, user, sizeof(g_dgUser)); }
  if (mpw)           { g_dgPref.putString("mpw",  mpw);  strlcpy(g_dgMqttPw, mpw, sizeof(g_dgMqttPw)); }
  Serial.printf("[WIFI] 已保存：%s @ %s:%u（重启或 20s 内自动重连生效）\n",
                g_dgSsid, g_dgHost, g_dgPort);
}

static void dgMqttCallback(char *topic, byte *payload, unsigned int len) {
  static char buf[512];
  unsigned int n = (len < sizeof(buf) - 1) ? len : (sizeof(buf) - 1);
  memcpy(buf, payload, n);
  buf[n] = 0;
  Serial.printf("[MQTT-IN] %s %s\n", topic, buf);
  if (g_dgCmd) g_dgCmd(buf);
}

static void dgWifiBegin() {
  dgPrefLoad();
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);            // 关省电，MQTT 下行延迟更稳
  WiFi.begin(g_dgSsid, g_dgPass);
  g_dgWifiBegun = true;
  g_dgMqtt.setServer(g_dgHost, g_dgPort);
  g_dgMqtt.setCallback(dgMqttCallback);
  g_dgMqtt.setBufferSize(1024);
  Serial.printf("[WIFI] 连接 \"%s\" …（MQTT %s:%u）\n", g_dgSsid, g_dgHost, g_dgPort);
}

static void dgWifiRetry() {
  if (millis() - g_dgLastRetry < 20000) return;
  g_dgLastRetry = millis();
  WiFi.disconnect(true, false);
  WiFi.begin(g_dgSsid, g_dgPass);
  Serial.println(F("[WIFI] 重连中…"));
}

static void dgLinkTick() {
  if (!g_dgWifiBegun) return;
  if (WiFi.status() != WL_CONNECTED) { dgWifiRetry(); return; }
  if (g_dgMqtt.connected()) { g_dgMqtt.loop(); return; }
  if (millis() - g_dgLastTry < 3000) return;
  g_dgLastTry = millis();

  char cid[40];
  snprintf(cid, sizeof(cid), "%s-%04X", g_dgNode, (unsigned)(ESP.getEfuseMac() & 0xFFFF));
  String statusTopic = String("disasterguard/") + g_dgNode + "/status";
  char lwt[64];
  snprintf(lwt, sizeof(lwt), "{\"node\":\"%s\",\"online\":0}", g_dgNode);

  bool ok = g_dgMqtt.connect(cid, g_dgUser, g_dgMqttPw, statusTopic.c_str(), 1, true, lwt);
  if (ok) {
    String cmdTopic = String("disasterguard/sandbox/cmd/") + g_dgNode;
    bool subOk = g_dgMqtt.subscribe(cmdTopic.c_str(), 1);
    char on[96];
    snprintf(on, sizeof(on), "{\"node\":\"%s\",\"online\":1,\"ip\":\"%s\"}",
             g_dgNode, WiFi.localIP().toString().c_str());
    g_dgMqtt.publish(statusTopic.c_str(), on, true);
    Serial.printf("[MQTT] 已连上 %s:%u，IP=%s，订阅 %s %s\n",
                  g_dgHost, g_dgPort, WiFi.localIP().toString().c_str(),
                  cmdTopic.c_str(), subOk ? "OK" : "FAIL");
  } else {
    Serial.printf("[MQTT] 连接失败 rc=%d（-2=网络不可达 -4=账号密码错），3s 重试\n", g_dgMqtt.state());
  }
}

static bool dgOnline() {
  return g_dgWifiBegun && WiFi.status() == WL_CONNECTED && g_dgMqtt.connected();
}

static void dgPublish(const char *topic, const char *payload) {
  if (!dgOnline()) return;
  g_dgMqtt.publish(topic, payload, false);
}