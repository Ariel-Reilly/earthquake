# 平台自动化测试与接口完整性检查

在 `frontend/` 目录下执行：

| 命令 | 作用 |
| --- | --- |
| `npm run test:platform` | 一键检查：接口路径完整性 + 路由组件 + 7 角色菜单/平台契约 + v8 设计契约（不依赖浏览器/后端） |
| `npm run check:api-contract` | 仅跑静态接口契约：解析后端 54 个 Controller 的路由，与 `dashboardApi.js` 的 200 个请求路径逐一匹配 |
| `npm run smoke:ui` | 浏览器冒烟（Playwright + 本机 Chrome）：7 个角色登录工作台、每角色抽测菜单、全部菜单页面访问、深浅主题切换；自动复用或拉起 mock Vite 服务，报告写入 `output/smoke-ui-report.json` |
| `npm run smoke:ui:real` | 真实前后端联调冒烟：用后端种子账号（`admin123`）真实登录拿 JWT，必须已启动后端 `8080`、AI 服务 `8001` 及真实模式前端 `5173`；报告写入 `output/smoke-ui-real-report.json` |
| `npm test` | 全部 Vitest 单元测试（含平台契约与设计契约） |

常用参数：

```bash
# 指定已有服务地址（真实后端或已启动的 dev server）
node scripts/smoke-ui.mjs --base=http://127.0.0.1:5173 --no-spawn

# 冒烟同时输出每页截图
node scripts/smoke-ui.mjs --shots=../output/smoke-shots
```

后端不依赖 Docker 的单元测试：

```powershell
cd backend
mvn test "-Dtest=<以逗号分隔的测试类名>"
```

依赖 Postgres/Testcontainers 的集成测试需要本机 Docker 可用后再执行 `mvn test`。