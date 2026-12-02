# WebCall Lite

两人网页视频聊天。Vue 页面、`/api` 和 `/socket.io` 由同一个 NestJS 进程提供，默认端口 `5000`。房间在进程内存里，账号、好友、会话和消息在 SQLite。

公开行为以当前代码为准。`README.md` 的「行为说明」是给使用者的摘要，和代码不一致时先核对代码。没有明确任务时，不要按 README 删掉已经实现的能力，也不要把 README 没写的能力再加一套。

## 仓库里实际有什么

- `web/`：Vue 3 + Vite。路由 `web/src/router.ts`，HTTP `web/src/api.ts`，通话 `web/src/composables/useCall.ts`，本地归档 `web/src/chat-archive.ts`。
- `server/`：NestJS。模块装配在 `server/src/app.module.ts`，顺序是 Database、Users、Chat、Auth、Rooms、Signaling。
- `deploy/deploy.sh` 和 `deploy/nginx/`：构建 `web/`、`server/`，经 nginx 把 `/chat/` 反代到本机 `5000`。生产构建的 `base` 是 `/chat/`，开发是 `/`。
- `deploy/docker-compose.yml` 和 `server/Dockerfile` 仍引用 `apps/web`、`apps/server`。这和当前目录不一致。改部署时只动任务涉及的那条路径，不要顺手把两套部署收成一套。
- `coturn-deploy.md`：只在改通话连通或 TURN 时读。

本仓库没有 `docs/v2`。不要为了对称去新建一套架构文档。用户可见行为变了，改 `README.md` 里对应的那一节。

## 不能擅自打破的事实

- 只跑一个 api 进程。房间在 `RoomsService` 的内存 `Map` 里，多实例或重启都会丢房间。
- 持久数据在 `DATA_DIR` 下的 `app.db`。`users.json` 只在启动时导入，不是线上账号库。
- 浏览器 `localStorage`（`wx-chat:`、`wx-chat-cut:`）是本地归档，和服务端消息合并。改键名或记录形状前要有迁移，否则旧会话会丢。
- 鉴权是 HttpOnly cookie 里的 JWT。前端请求带 `credentials: 'include'`。`COOKIE_SECURE` 必须和实际的 HTTP / HTTPS 一致。
- 非本机使用摄像头必须走 HTTPS。
- `TURN_HOST` 为空时只发公共 STUN。`TURN_SECRET` 必须和 coturn 的 `static-auth-secret` 相同。
- 未接听前不转发 WebRTC 信令。改 `signaling.gateway.ts` 或 `useCall.ts` 时保持这条。
- 视频资格在 `RoomsService` 里按用户名限制，当前只放行管理员用户名。没有明确任务不要放宽。
- 配额和消息形态以 `server/src/common/admin.ts`、`server/src/messages/chat-policy.ts` 为准。管理员用户名不限额；临时用户一周不用会清理，使用中会顺延。
- 房间时序以 `server/src/rooms/rooms.service.ts` 为准：默认 2 小时过期、断线宽限 20 秒。等待访客时房主关页面不立刻销毁房间。
- Socket 事件名是前后端约定：`conversation:join`、`call:invite`、`call:accept`、`call:reject`、`call:end`、`room:close`、`webrtc:offer`、`webrtc:answer`、`webrtc:ice`、`chat:send`。改一边必须改另一边。
- 通话阶段是 `boot`、`chat`、`outgoing`、`incoming`、`active`、`ended`。不要另起一套状态名。
- 没有明确任务时，不加 Redis、PostgreSQL、屏幕共享、录制、多人会议，也不把单端口拆成多个服务。

## 任务类型

先判断任务类型，再决定读什么、改什么。

- **问答**：只读回答所需的最少文件，不改文件，不写变动记录。
- **代码评审**：沿调用链看实现，优先报告问题，不改代码。
- **开发**：做下面的开发前检查、实现、验证和开发后记录。
- **测试**：仓库里没有测试套件。任务是补测试时只加该任务需要的测试，不顺手改产品行为。
- **文档维护**：只读和改与任务相关的文档。纯文档且不改变约定时，不写变动记录。

## 执行原则

1. 复用现有模块、`web/src/api.ts` 和 `server/src/db/database.service.ts` 的访问方式，不另开数据通道。
2. 只改完成本次任务所必需的文件。
3. 不改公开 HTTP 路径、Socket 事件名、通话阶段、错误文案和上面列出的事实，除非任务就是改它们。
4. 需要扩大范围或改部署结构时，先说明原因和方案，再改。
5. 不覆盖、不撤销用户已有的未提交修改。
6. 不为了消除报错去做与任务无关的重构，也不要为了“统一目录”去改 Docker 或 nginx。
7. 不确定的行为先看对应源码。README、Dockerfile 和代码冲突时，以代码为准，并在结论里指出冲突。

## 长期记忆

`dev/变动记录/index.md` 是唯一入口。详细记录在 `dev/变动记录/changes/`，开发提示词在 `dev/开发方案提示词/`。索引按模块命中后才打开对应文件。不要通读 `changes/` 或提示词目录。

纯问答、评审、格式化、注释，以及不改变行为的微调，不写变动记录。

代码、依赖、构建、部署配置或用户可见行为有实质变化时，任务结束前补记。

## 开发前

1. 用本文件的模块表确定要读的目录，不要通读仓库。
2. 读 `dev/变动记录/index.md`。按模块和调用链打开命中的详细记录。已有实现就沿用。
3. 索引没有命中时，再按下面的入口读源码。
4. 动手前确定修改范围、预期行为和验证命令。

| 模块 | 先读 | 调用链 |
| --- | --- | --- |
| auth | `server/src/auth/`、`server/src/users/` | 页面 `api.ts` → `auth.controller` → `auth.service` / `users.service` → SQLite |
| chat | `server/src/chat/`、`server/src/messages/chat-policy.ts`、`server/src/common/admin.ts` | `api.ts` 或 `chat:send` → `chat.service` → SQLite；页面再与 `chat-archive.ts` 合并 |
| rooms | `server/src/rooms/` | `rooms.controller` / `conversations.controller` → `rooms.service`；房间只在内存 |
| signaling | `server/src/signaling/signaling.gateway.ts`、`web/src/composables/useCall.ts` | 页面 socket → gateway → `rooms.service` / `chat.service` → 对端 |
| web | `web/src/router.ts`、相关 `views/`、`styles.css` | 路由 → 视图 → `api.ts` / `useCall.ts` |
| deploy | `deploy/deploy.sh` 或 `deploy/docker-compose.yml` 里任务实际要改的那一个 | 构建产物由 `server/src/main.ts` 在同一端口托管 |

## 开发与验证

1. 遵循现有命名、中文错误文案和 Nest 模块边界。Auth 与 Rooms 之间已有 `forwardRef`，不要再绕一层循环依赖。
2. 数据库访问走 `DatabaseService` 的 `get` / `all` / `run` / `tx`。
3. 仓库没有单元测试脚本。验证用与改动直接相关的构建，不要新加测试框架，除非任务就是补测试。
   - 改 `server/`：在 `server/` 执行 `npm run build`
   - 改 `web/`：在 `web/` 执行 `npm run build`（含 `vue-tsc`）
4. 改页面、路由、会话或通话时，用浏览器走通受影响的流程。开发页面是 `http://127.0.0.1:5173`（Vite 把 `/api` 和 `/socket.io` 转到 `5000`）；只开服务端时用构建后的页面。生产路径带 `/chat/` 前缀，改资源路径或路由时同时看 `web/vite.config.ts` 和 `deploy/nginx/chat-me.location.conf`。
5. 测试或构建失败时，先判断是不是这次改动引起的。不改无关代码，不删断言，不跳过检查。
6. 没跑的命令不要写成已通过。

## 开发后

1. 详细记录写到 `dev/变动记录/changes/YYYY-MM-DD-简短主题.md`。同一次任务延续同一事项时更新原文件，不新建重复文档。
2. 在 `dev/变动记录/index.md` 表格最上方追加一行。时间用本地 `YYYY-MM-DD HH:mm`。作者取 `git config user.name`，取不到写「未知」，不猜测、不写邮箱。
3. 类型只取一个：`新增`、`修改`、`修复`、`重构`。功能写清做了什么。实现要点放在详细记录里，一两句，不贴 diff。
4. 行为或模块边界变了，架构列写明变化，并更新 `README.md` 中对应小节。没变就写「无」，不要另建架构文档。
5. 测试结果只写实际跑过的命令和结论。没跑或失败按实填写。
6. 不写入密钥、令牌、`.env`、`app.db`、`users.json` 和本机专属路径。

详细记录保持短：背景、入口与调用链、实现方式、架构是否变化、涉及文件、验证命令与结果。开发类任务把当次提示词原文存到 `dev/开发方案提示词/YYYY-MM-DD-简短主题.md`，不改旧文件。索引和详细记录不粘贴提示词正文，需要时写文件名。
