# 默认路径与环境变量（feishu-claude-bridge）

本节描述 **`feishu-claude-bridge`** 中与磁盘路径、子进程相关的默认值。实现以 **`src/config.ts`** 为准。

## 一览

| 含义 | 环境变量 | 默认 |
|------|-----------|------|
| 允许作为会话工作区的根路径列表（**必填**） | `BRIDGE_WORK_ALLOWLIST` | 无；须显式配置，至少一项 |
| ACP 子进程 `spawn` 的 `cwd` | （派生） | 取 **允许列表中第一项**；与各 session 的 `cwd` 独立 |
| 启动 ACP 的完整命令 | `CLAUDE_AGENT_ACP_COMMAND` | 存在 `packages/claude-agent-acp/dist/index.js` 时默认 `node <该路径>`，否则 `npx -y @agentclientprotocol/claude-agent-acp` |
| 追加到 ACP 命令的参数 | `CLAUDE_AGENT_ACP_EXTRA_ARGS` | 无 |
| 飞书 ↔ ACP 会话映射持久化 JSON | `BRIDGE_SESSION_STORE` | `~/.feishu-claude-bridge/.feishu-bridge-sessions.json` |
| `/new list` 快捷工作区列表 JSON | `BRIDGE_WORK_PRESETS_FILE` | `~/.feishu-claude-bridge/workspace-presets.json` |
| 列表为空时的种子路径 | `BRIDGE_WORK_PRESETS` | 无 |
| 单实例锁 | `BRIDGE_SINGLE_INSTANCE_LOCK` | `~/.feishu-claude-bridge/bridge.lock` |

## 工作区白名单

- 逗号分隔的**绝对路径**；每项若不存在，启动时会尝试 `mkdir -p`。
- 用户通过 `/new` 指定的工作区必须落在**某一允许根之下**。

## ACP 子进程

- 由 **`CLAUDE_AGENT_ACP_COMMAND`** 解析为 `spawn(command, args)`；**`CLAUDE_AGENT_ACP_EXTRA_ARGS`** 追加在参数列表末尾。
- 认证与模型访问由本机 **Claude Code / claude-agent-acp** 环境决定，不在此列表重复说明。

## Claude / SDK 数据目录

- 通常为宿主 **`~/.claude`** 等，由 **claude-agent-acp** 与 **Claude Agent SDK** 使用；桥接不强制覆盖，仅通过 `session/new` 的 `cwd` 与可选 `_meta` 与之交互。
