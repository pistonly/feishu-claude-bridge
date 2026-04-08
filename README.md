# feishu-claude-bridge

从 **feishu-cursor-bridge** 思路拆出的变体：飞书侧逻辑与 **session 管理**保持同类结构；**ACP 后端仅保留一种**——子进程运行 **`@agentclientprotocol/claude-agent-acp`**（stdio），底层为 **Claude Agent SDK / Claude Code**。已移除原项目的 **`legacy` / `official` / `tmux`** 三种 Cursor 相关后端。

---

## 要点

- **飞书**：`FEISHU_APP_ID`、`FEISHU_APP_SECRET`；建议开通机器人、**`im:message`**、**`im:message.group_msg`**（群收消息）、**`im:message:send_as_bot`**、**`im:chat`** 等。
- **工作区**：**`BRIDGE_WORK_ALLOWLIST`**（推荐；兼容 **`CURSOR_WORK_ALLOWLIST`**）— 逗号分隔绝对路径，至少一项；**ACP 子进程 `cwd` 取列表首项**，各 session 的 cwd 仍可指向列表下具体目录。
- **ACP 启动命令**：若已构建 **`packages/claude-agent-acp/dist/index.js`**，默认用**当前 Node** 运行该文件（含飞书 MCP `feishu_send_file` 等改动）；否则默认 **`npx -y @agentclientprotocol/claude-agent-acp`**。可用 **`CLAUDE_AGENT_ACP_COMMAND`** 整行覆盖，**`CLAUDE_AGENT_ACP_EXTRA_ARGS`** 追加参数。
- **本机**：需能执行上述命令并完成 **Claude / Anthropic 登录**（与 claude-agent-acp 官方要求一致）。
- **构建**：在仓库根执行 **`npm install && npm run build:all && npm start`**（或先 `npm install` / `npm run build` 于 **`packages/claude-agent-acp`**，再在本目录 `npm run build`）。
- **附件**：用户可在飞书中发送**图片 / 文件 / 音频 / 视频**（需已有 session）；桥接会调用飞书 **`message-resource/get`** 下载到当前 session 工作区下的 **`.feishu-incoming/`**，并把相对路径写入发给 Agent 的提示。详见下文「飞书附件」。

## 架构

```
Feishu ──> FeishuBot ──> Bridge ──> ConversationService
                      │
           ClientSideConnection (@agentclientprotocol/sdk)
                      │
           stdio NDJSON ──> packages/claude-agent-acp ──> Claude Agent SDK
```

- **ACP**：`src/acp/runtime.ts`（`ClaudeAcpRuntime`）、`src/acp/feishu-bridge-client.ts`
- **会话**：`src/session-manager.ts`、`src/session-store.ts`（优先 `session/load`；失败时用 **`resumeSessionId`** 走 `session/new`）

## Quick Start

```bash
npm install
(cd packages/claude-agent-acp && npm install)   # 内嵌 ACP，首次需要
cp .env.example .env
# 编辑 .env：至少配置 FEISHU_* 与 BRIDGE_WORK_ALLOWLIST

npm run dev
# 或
npm run build:all && npm start
```

本地调试避免多实例：`./scripts/bridge-dev.sh` 或 `npm run dev:restart`。

## 自启动：`service.sh`

支持 **macOS（launchd）** 与 **Linux（systemd --user）**：

| 平台 | 标识 |
|------|------|
| macOS plist | `~/Library/LaunchAgents/com.feishu-claude-bridge.plist` |
| 标准输出日志 | `/tmp/feishu-claude-bridge.log` |
| Linux unit | `~/.config/systemd/user/feishu-claude-bridge.service` |

```bash
bash service.sh install   # npm install + build + 安装并启动
bash service.sh status
bash service.sh logs
```

若本机曾用 **`com.feishu-cursor-bridge`** / **`feishu-cursor-bridge.service`** 安装过旧服务，请先在其项目目录执行对应 **`uninstall`** / `launchctl bootout`，再安装本仓库，避免两个 Job 抢同一飞书连接。

## Docker（可选）

`docker/` 目录可能仍带 **Cursor 时代** 的挂载示例；若要在容器里跑 **Claude**，请自行把 **`~/.claude`**、工作区目录等 bind-mount 进容器，并修改 **`docker/compose.yaml`** 中的宿主机路径。详见目录内文件注释。

## 网络与代理

设置 **`https_proxy` / `http_proxy` / `wss_proxy`** 等时，主进程会对子进程设置 **`NODE_USE_ENV_PROXY=1`**，便于 **`npx`** 与 Claude 相关网络走代理。使用 **`service.sh`** 时，请把代理写在项目 **`.env`**（由 `dotenv` 加载），勿仅写在交互式 shell。

## 环境变量（摘要）

| 变量 | 说明 | 默认 |
|------|------|------|
| `FEISHU_APP_ID` / `FEISHU_APP_SECRET` | 必填 | — |
| `FEISHU_DOMAIN` | `feishu` / `lark` 等 | `feishu` |
| `BRIDGE_WORK_ALLOWLIST` | **必填**（或兼容 `CURSOR_WORK_ALLOWLIST`） | — |
| `CLAUDE_AGENT_ACP_COMMAND` | 启动 ACP 子进程的整条命令 | 存在 `packages/claude-agent-acp/dist/index.js` 时为 `node <该路径>`，否则 `npx -y @agentclientprotocol/claude-agent-acp` |
| `CLAUDE_AGENT_ACP_EXTRA_ARGS` | 追加参数 | 空 |
| `BRIDGE_SESSION_STORE` | 飞书 ↔ ACP 映射 JSON | `~/.feishu-claude-bridge/.feishu-bridge-sessions.json` |
| `BRIDGE_SINGLE_INSTANCE_LOCK` | 单实例锁 | `~/.feishu-claude-bridge/bridge.lock` |
| `SESSION_IDLE_TIMEOUT_MS` | 空闲过期 | `604800000`（7 天） |
| `BRIDGE_MAX_SESSIONS_PER_USER` | 每用户存活 session 上限，`0` 不限制 | `10` |
| `AUTO_APPROVE_PERMISSIONS` | 自动选择允许类权限选项 | `true` |
| `LOG_LEVEL` | `debug` / `info` / `warn` / `error` | `info` |
| `BRIDGE_DEBUG` | 更详细日志与 `/status` | `false` |
| `ACP_RELOAD_TRACE_LOG` | ACP 重载调试 | `false` |

更细说明见 **`.env.example`**、**`docs/default-paths.md`**。

## 使用说明

- 须先用 **`/new list`**，再 **`/new <序号或绝对路径>`** 创建 session（路径须落在允许根下）；之后普通消息才会进 Claude。
- **`/sessions`**、**`/switch`**、**`/close`**、**`/rename`**、**`/status`**、**`/mode`**、**`/model`**、**`/resume`** 等行为与 feishu-cursor-bridge 同类；**`/status`** 展示的是 **ACP sessionId**（与 SDK 会话一致），不再区分 Cursor 三后端。
- 完整命令语法：**`docs/feishu-commands.md`**（文中若仍写 `CURSOR_WORK_ALLOWLIST`，与 **`BRIDGE_WORK_ALLOWLIST`** 等价，后者优先）。

## 飞书附件

### 用户 → Agent（接收）

在**已有活跃 session** 的前提下，用户发送以下类型的消息时，桥接会处理并交给 Claude：

| 飞书消息类型 | 说明 |
|--------------|------|
| 图片 | 使用资源类型 `image` 下载 |
| 文件 | 使用资源类型 `file` 下载；若消息体含 `file_name` 会尽量保留为本地文件名 |
| 音频 / 视频 | 使用资源类型 `file` 下载 |
| 富文本 post（内嵌图） | 解析正文中的 `image_key`，按张使用资源类型 `image` 下载到 `.feishu-incoming/`，提示中附带抽出的文字与每张图的相对路径 |

- 文件保存在当前 session **工作区根目录**下的 **`.feishu-incoming/`**（若不存在会自动创建）。
- **群聊**规则与文字相同：需 **@ 机器人**，或会话为「仅 1 用户 + 1 机器人」时免 @。
- **限制**（来自飞书接口）：单资源不超过 **100MB**；**表情包**、**合并转发子消息**、**消息卡片内资源**等不支持或可能失败；保密 / 防泄密等场景可能无法下载。失败时机器人会回复一条错误说明。

### Agent → 飞书（发送）

- 助手在回复中可输出一行 **`FEISHU_SEND_FILE: <工作区内相对或绝对路径>`**（见 `src/feishu-send-file.ts`），回合结束后由桥接上传并发飞书文件消息。
- 内置 MCP 工具 **`feishu_send_file`**（需使用本仓库构建的 `claude-agent-acp`）可将工作区文件发到飞书。

二者依赖应用已开通 **`im:message`** 等与收发消息相关的权限；下载用户资源使用的是 **`获取消息中的资源文件`**（`message-resource/get`）接口。

## 测试

```bash
npm run build
node --test dist/*.test.js
```

## 相关文档

- **`docs/feishu-commands.md`** — 飞书侧命令
- **`docs/default-paths.md`** — 默认路径与环境变量

## 技术栈

- **[@agentclientprotocol/claude-agent-acp](https://www.npmjs.com/package/@agentclientprotocol/claude-agent-acp)** — ACP 子进程
- **[@agentclientprotocol/sdk](https://www.npmjs.com/package/@agentclientprotocol/sdk)** — ACP 客户端
- **@larksuiteoapi/node-sdk** — 飞书长连接与消息 API
- **TypeScript + Node.js**
