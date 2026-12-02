# WebCall Lite

两人网页视频聊天。Vue 页面、`/api` 和 `/socket.io` 由同一个 NestJS 进程提供，默认端口 `5000`。房间在进程内存里，账号、好友、会话和消息在 SQLite。

公开行为以当前代码为准。`README.md` 的「行为说明」是给使用者的摘要，和代码不一致时先核对代码。没有明确任务时，不要按 README 删掉已经实现的能力，也不要把 README 没写的能力再加一套。

## 一、仓库结构

- `web/`：Vue 3 + Vite。路由 `web/src/router.ts`，HTTP `web/src/api.ts`，通话 `web/src/composables/useCall.ts`，本地归档 `web/src/chat-archive.ts`。
- `server/`：NestJS。模块装配在 `server/src/app.module.ts`，顺序是 Database、Users、Chat、Auth、Rooms、Signaling。
- `deploy/deploy.sh` 和 `deploy/nginx/`：构建 `web/`、`server/`，经 nginx 把 `/chat/` 反代到本机 `5000`。生产构建的 `base` 是 `/chat/`，开发是 `/`。
- `deploy/docker-compose.yml` 和 `server/Dockerfile` 仍引用 `apps/web`、`apps/server`。这和当前目录不一致。改部署时只动任务涉及的那条路径，不要顺手把两套部署收成一套。
- `coturn-deploy.md`：只在涉及 TURN、ICE 连通性或部署网络问题时读取。

本仓库没有 `docs/v2`。不要为了对称去新建一套架构文档。用户可见行为变了，更新 README 对应章节。

## 二、不能擅自打破的事实

### 架构与数据

- 只跑一个 api 进程。房间在 `RoomsService` 的内存 `Map` 里，多实例或重启都会丢房间。
- 持久数据在 `DATA_DIR` 下的 `app.db`。`users.json` 只在启动时导入，不是线上账号库。
- 浏览器 `localStorage`（`wx-chat:`、`wx-chat-cut:`）是本地归档，和服务端消息合并。改键名或记录形状前必须考虑迁移，否则旧会话会丢。
- 数据库访问走 `DatabaseService` 的 `get` / `all` / `run` / `tx`，不另开数据通道。
- 修改 SQLite 表结构时必须考虑已有数据库的兼容迁移，不假设生产数据库是空库，不通过清空或重建数据库解决问题。

### 鉴权与部署

- 鉴权是 HttpOnly cookie 里的 JWT。前端请求带 `credentials: 'include'`。
- `COOKIE_SECURE` 必须和实际的 HTTP / HTTPS 一致。
- 非本机使用摄像头必须走 HTTPS。
- 生产构建的 `base` 是 `/chat/`，开发是 `/`。
- `TURN_HOST` 为空时只发公共 STUN。`TURN_SECRET` 必须和 coturn 的 `static-auth-secret` 相同。

### 通话与业务规则

- 未接听前不转发 WebRTC 信令。改 `signaling.gateway.ts` 或 `useCall.ts` 时保持这条。
- 视频资格在 `RoomsService` 里按用户名限制，当前只放行管理员用户名。没有明确任务不要放宽。
- 配额和消息形态以 `server/src/common/admin.ts`、`server/src/messages/chat-policy.ts` 为准。管理员用户名不限额；临时用户一周不用会清理，使用中会顺延。
- 房间时序以 `server/src/rooms/rooms.service.ts` 为准：默认 2 小时过期、断线宽限 20 秒。等待访客时房主关页面不立刻销毁房间。

### Socket 与通话状态

Socket 事件名是前后端约定，改一边必须改另一边：

`conversation:join`、`call:invite`、`call:accept`、`call:reject`、`call:end`、`room:close`、`webrtc:offer`、`webrtc:answer`、`webrtc:ice`、`chat:send`。

通话阶段是：

`boot`、`chat`、`outgoing`、`incoming`、`active`、`ended`。

不要擅自修改事件名、通话阶段和已有状态转换规则。

没有明确任务时，不加 Redis、PostgreSQL、屏幕共享、录制、多人会议，也不把单端口拆成多个服务。

## 三、任务类型

先判断任务类型，再决定读什么、改什么。

- **问答**：只读回答所需的最少文件，不改文件，不写变动记录。
- **代码评审**：沿调用链检查实现，优先报告问题，不改代码。
- **开发**：执行开发前检查、实现、验证和开发后记录。
- **测试**：仓库没有测试套件。补测试时只加本次任务需要的测试，不顺手改产品行为。
- **文档维护**：只读和修改相关文档。纯文档且不改变约定时，不写变动记录。

## 四、执行原则

1. 只实现用户明确提出的需求，只改完成任务所必需的文件。
2. 优先复用现有模块、`web/src/api.ts` 和 `DatabaseService`，不重复实现已有功能。
3. 不改公开 HTTP 路径、Socket 事件名、通话阶段、错误文案和上述架构事实，除非任务明确要求。
4. 不为了代码整洁、统一目录或消除无关报错而重构。
5. 发现任务之外的问题，只在最终回复中说明，不顺手修复。
6. 如果实现必须扩大范围或改变现有约定，先说明原因、影响和方案。
7. 遵循现有命名、中文错误文案和 Nest 模块边界。Auth 与 Rooms 之间已有 `forwardRef`，不要再绕一层循环依赖。
8. 不覆盖、不撤销用户已有的未提交修改。
9. 不擅自降低权限、跳过校验或改变数据含义。

### Git 与依赖

- 开发前执行 `git status --short`，检查工作区和相关文件是否有用户未提交的修改。
- 开发后检查 `git diff` 和 `git status --short`，确认没有覆盖用户修改或产生无关变更。
- 不擅自执行 `git reset`、`git restore`、`git clean` 等可能丢失用户修改的操作。
- 不擅自提交、切换分支或推送代码。
- 优先使用已有依赖。没有必要不新增、升级或删除 npm 包。
- 修改 `package.json` 时同步维护对应 lock 文件，并考虑生产和开发环境的依赖类型。

## 五、长期记忆与变动记录

`dev/变动记录/index.md` 是唯一入口。详细记录在 `dev/变动记录/changes/`，开发提示词在 `dev/开发方案提示词/`。

### 开发前

1. 读取 `dev/变动记录/index.md`。
2. 按模块和调用链打开命中的详细记录，不通读 `changes/` 或提示词目录。
3. 索引没有命中时，再按下面的入口读源码。

| 模块 | 先读 | 调用链 |
| --- | --- | --- |
| auth | `server/src/auth/`、`server/src/users/` | 页面 `api.ts` → `auth.controller` → `auth.service` / `users.service` → SQLite |
| chat | `server/src/chat/`、`server/src/messages/chat-policy.ts`、`server/src/common/admin.ts` | `api.ts` 或 `chat:send` → `chat.service` → SQLite；页面再与 `chat-archive.ts` 合并 |
| rooms | `server/src/rooms/` | `rooms.controller` / `conversations.controller` → `rooms.service`；房间只在内存 |
| signaling | `server/src/signaling/signaling.gateway.ts`、`web/src/composables/useCall.ts` | 页面 socket → gateway → `rooms.service` / `chat.service` → 对端 |
| web | `web/src/router.ts`、相关 `views/`、`styles.css` | 路由 → 视图 → `api.ts` / `useCall.ts` |
| deploy | `deploy/deploy.sh` 或 `deploy/docker-compose.yml` 里任务实际要改的那一个 | 构建产物由 `server/src/main.ts` 在同一端口托管 |

### 开发后

代码、依赖、构建、部署配置或用户可见行为有实质变化时，必须补记。

1. 详细记录写到 `dev/变动记录/changes/YYYY-MM-DD-简短主题.md`。
2. 在 `dev/变动记录/index.md` 表格最上方追加一行。
3. 开发类任务把当次提示词原文存到 `dev/开发方案提示词/YYYY-MM-DD-简短主题.md`，不改旧文件。
4. 同一次任务延续同一事项时更新原记录，不新建重复文档。

记录要求：

- 时间使用执行环境本地时间，格式 `YYYY-MM-DD HH:mm`。
- 作者取 `git config user.name`，取不到写「未知」，不猜测、不写邮箱。
- 类型只取一个：`新增`、`修改`、`修复`、`重构`。
- 功能写清楚做了什么，实现要点放在详细记录里。
- 行为或模块边界变化时，架构列写明变化，否则写「无」。
- 测试结果只写实际执行过的命令和结论。
- 不写入密钥、令牌、`.env`、`app.db`、`users.json` 和本机专属路径。

纯问答、评审、格式化、注释及不改变行为的微调，不写变动记录。

## 六、开发与验证

### 实现要求

1. 遵循现有命名、代码风格和模块边界。
2. 数据库访问走 `DatabaseService` 的 `get` / `all` / `run` / `tx`。
3. 修改 HTTP API 时检查前端 `api.ts`、后端 Controller、DTO、Service 和所有调用方，保持请求及响应结构一致。
4. 修改 Socket 时检查发送端和接收端，保持事件名、参数结构和状态转换一致。
5. 修改数据库结构时提供兼容已有数据库的迁移方式，并考虑重复执行安全性。
6. 修改 localStorage 记录结构时提供旧数据迁移，不能直接清空旧数据。
7. 修改依赖时优先复用已有包，不进行无关升级。

### 构建命令

- 改 `server/`：在 `server/` 执行 `npm run build`。
- 改 `web/`：在 `web/` 执行 `npm run build`（含 `vue-tsc`）。

仓库没有测试套件，不要为了验证随意引入测试框架。

### 实际验证

- 改页面、路由、会话或通话时，用浏览器走通受影响的流程。
- 开发页面是 `http://127.0.0.1:5173`（Vite 把 `/api` 和 `/socket.io` 转到 `5000`）；只开服务端时用构建后的页面。
- 生产路径带 `/chat/` 前缀，改资源路径或路由时同时看 `web/vite.config.ts` 和 `deploy/nginx/chat-me.location.conf`。
- 涉及 HTTP、Socket、数据库和通话时，按实际影响验证对应调用链。
- 构建通过不代表功能验证通过。

测试或构建失败时，先判断是不是本次改动引起的。不改无关代码，不删断言，不跳过检查。

没跑的命令不要写成已通过。无法验证的部分要明确说明原因。

## 七、最终回复

开发任务完成后，简要说明：

1. 完成了什么。
2. 修改了哪些文件。
3. 实现要点。
4. 实际执行的验证命令和结果。
5. 未验证事项或遗留问题。
6. 变动记录位置。

不粘贴大段 diff，除非用户明确要求。没有修改文件时，不虚构变更记录。

## 八、总原则

保护现有功能和用户数据，优先复用现有架构，以最小修改完成用户提出的需求。

不要为了追求理想架构破坏已经运行的系统，也不要用未经验证的推测替代实际代码事实。