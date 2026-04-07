import type { Config } from "../config.js";
import { FeishuBridgeClient } from "./feishu-bridge-client.js";
import type {
  AcpNewSessionOptions,
  AcpNewSessionResult,
  BridgeAcpRuntime,
} from "./runtime-contract.js";
import { SdkAcpRuntimeBase } from "./sdk-runtime-base.js";

/**
 * `claude-agent-acp` 在 `session/prompt` 链路里识别 `stream` 开关；
 * PromptRequest schema 可能剥掉未知键，因此把标记同时写入 `_meta.stream`。
 */
type SessionPromptParams = Parameters<
  import("@agentclientprotocol/sdk").ClientSideConnection["prompt"]
>[0] & {
  stream?: boolean;
  _meta?: Parameters<
    import("@agentclientprotocol/sdk").ClientSideConnection["prompt"]
  >[0]["_meta"] & {
    stream?: boolean;
  };
};

/**
 * 子进程运行 `@agentclientprotocol/claude-agent-acp`（stdio ACP），由桥接侧
 * `ClientSideConnection` 对接。
 */
export class ClaudeAcpRuntime extends SdkAcpRuntimeBase {
  readonly backend = "claude" as const;

  constructor(config: Config, handler: FeishuBridgeClient) {
    super(config, handler);
  }

  protected createSpawnSpec() {
    const { spawnCommand, spawnArgs, workspaceRoot } = this.config.acp;
    const args = [...spawnArgs];
    return {
      command: spawnCommand,
      args,
      cwd: workspaceRoot,
      env: {
        ...process.env,
        /** 启用 MCP 工具 `feishu_send_file`（见 `packages/claude-agent-acp` 或同版本发行包） */
        FEISHU_BRIDGE_EXT_TOOL: "1",
      },
      label: "claude-agent-acp",
    };
  }

  protected override buildPromptParams(
    sessionId: string,
    text: string,
  ): SessionPromptParams {
    return {
      sessionId,
      prompt: [{ type: "text", text }],
      stream: true,
      _meta: {
        stream: true,
      },
    };
  }

  protected override buildNewSessionParams(
    cwd: string,
    options?: AcpNewSessionOptions,
  ) {
    const resume = options?.resumeSessionId?.trim();
    const base = {
      cwd,
      mcpServers: [],
    };
    if (!resume) {
      return base;
    }
    return {
      ...base,
      _meta: {
        claudeCode: {
          options: {
            resume,
          },
        },
      },
    };
  }

  protected override extractNewSessionResult(
    res: { sessionId: string },
    _options?: AcpNewSessionOptions,
  ): AcpNewSessionResult {
    return { sessionId: res.sessionId };
  }
}

export function createAcpRuntime(
  config: Config,
  handler: FeishuBridgeClient,
): BridgeAcpRuntime {
  return new ClaudeAcpRuntime(config, handler);
}

export function formatAcpBackendLabel(_backend: "claude"): string {
  return "Claude Code（claude-agent-acp）";
}
