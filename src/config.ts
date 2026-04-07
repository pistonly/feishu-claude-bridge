import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseShellLikeArgs } from "./config-parse.js";

export interface Config {
  feishu: {
    appId: string;
    appSecret: string;
    domain: string;
  };
  acp: {
    /**
     * 启动 `claude-agent-acp` 的可执行文件，通常为 `npx` 或 `node`。
     * 环境变量：`CLAUDE_AGENT_ACP_COMMAND` 的首个 token。
     */
    spawnCommand: string;
    /** `CLAUDE_AGENT_ACP_COMMAND` 除首个 token 外的参数，后接可选 `CLAUDE_AGENT_ACP_EXTRA_ARGS` */
    spawnArgs: string[];
    /**
     * 子进程 spawn 的 `cwd`（取工作区允许列表首项）；
     * `session/new` 仍传入各 session 自己的工作区路径。
     */
    workspaceRoot: string;
    /** 允许作为会话 cwd 的根路径列表（绝对路径），至少一项。 */
    allowedWorkspaceRoots: string[];
  };
  bridge: {
    maxSessionsPerUser: number;
    sessionIdleTimeoutMs: number;
    sessionStorePath: string;
    cardUpdateThrottleMs: number;
    cardSplitMarkdownThreshold: number;
    cardSplitToolThreshold: number;
    workspacePresetsPath: string;
    workspacePresetsSeed: string[];
    singleInstanceLockPath: string;
    allowMultipleInstances: boolean;
    experimentalLogToFile: boolean;
    experimentalLogFilePath: string;
    showAcpAvailableCommands: boolean;
  };
  autoApprovePermissions: boolean;
  bridgeDebug: boolean;
  acpReloadTraceLog: boolean;
  logLevel: "debug" | "info" | "warn" | "error";
}

const LOG_LEVELS = new Set(["debug", "info", "warn", "error"]);

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export function expandHome(p: string): string {
  if (p.startsWith("~/")) {
    return path.join(os.homedir(), p.slice(2));
  }
  return p;
}

function parseExtraArgs(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return parseShellLikeArgs(raw.trim());
}

function parseMaxSessionsPerUser(raw: string | undefined): number {
  const DEFAULT_MAX_SESSIONS_PER_USER = 10;
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_MAX_SESSIONS_PER_USER;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return DEFAULT_MAX_SESSIONS_PER_USER;
  if (n <= 0) return 0;
  return Math.max(1, Math.floor(n));
}

const DEFAULT_SESSION_IDLE_TIMEOUT_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_CARD_SPLIT_MARKDOWN_THRESHOLD = 3_500;
const DEFAULT_CARD_SPLIT_TOOL_THRESHOLD = 8;

function parseSessionIdleTimeoutMs(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_SESSION_IDLE_TIMEOUT_MS;
  if (trimmed === "0" || /^infinity$/i.test(trimmed) || /^inf$/i.test(trimmed)) {
    return Number.POSITIVE_INFINITY;
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SESSION_IDLE_TIMEOUT_MS;
  }
  return Math.max(60_000, parsed);
}

function parsePositiveIntegerThreshold(
  raw: string | undefined,
  defaultValue: number,
  minValue = 1,
): number {
  const trimmed = raw?.trim();
  if (!trimmed) return defaultValue;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return defaultValue;
  return Math.max(minValue, Math.floor(parsed));
}

function ensureAllowedWorkspaceRootsReady(roots: string[]): void {
  for (const workspaceRoot of roots) {
    try {
      if (fs.existsSync(workspaceRoot)) {
        if (!fs.statSync(workspaceRoot).isDirectory()) {
          throw new Error(`工作区允许列表项不是目录: ${workspaceRoot}`);
        }
        continue;
      }
      fs.mkdirSync(workspaceRoot, { recursive: true });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        `工作区路径不可用: ${workspaceRoot}\n` +
          `请创建该目录或修正 .env。若 cwd 不存在，子进程会启动失败。\n` +
          `底层原因: ${msg}`,
      );
    }
  }
}

/**
 * 本仓库内嵌的 `packages/claude-agent-acp` 构建入口（存在则优先于 npx 官方包）。
 * 运行态：`src/config.ts` 或 `dist/config.js` 位于 `feishu-claude-bridge` 的 `src/` 或 `dist/` 下。
 */
function resolveBundledClaudeAgentAcpEntry(): string | undefined {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const entry = path.resolve(
    here,
    "..",
    "packages",
    "claude-agent-acp",
    "dist",
    "index.js",
  );
  return fs.existsSync(entry) ? entry : undefined;
}

/**
 * 未设置 `CLAUDE_AGENT_ACP_COMMAND` 时：
 * - 若存在 `packages/claude-agent-acp/dist/index.js`，用当前 Node（`process.execPath`）运行；
 * - 否则回退 `npx -y @agentclientprotocol/claude-agent-acp`。
 */
function defaultClaudeAgentAcpSpawn(): { command: string; args: string[] } {
  const bundled = resolveBundledClaudeAgentAcpEntry();
  if (bundled) {
    return { command: process.execPath, args: [bundled] };
  }
  return {
    command: "npx",
    args: ["-y", "@agentclientprotocol/claude-agent-acp"],
  };
}

function resolveClaudeAgentAcpSpawn(): { command: string; args: string[] } {
  const envRaw = process.env["CLAUDE_AGENT_ACP_COMMAND"]?.trim();
  const extra = parseExtraArgs(process.env["CLAUDE_AGENT_ACP_EXTRA_ARGS"]);
  if (envRaw) {
    const tokens = parseShellLikeArgs(envRaw);
    if (tokens.length === 0) {
      throw new Error("CLAUDE_AGENT_ACP_COMMAND 解析为空");
    }
    return {
      command: tokens[0]!,
      args: [...tokens.slice(1), ...extra],
    };
  }
  const def = defaultClaudeAgentAcpSpawn();
  return {
    command: def.command,
    args: [...def.args, ...extra],
  };
}

export function loadConfig(): Config {
  const logLevel = process.env["LOG_LEVEL"] ?? "info";
  if (!LOG_LEVELS.has(logLevel)) {
    throw new Error(
      `Invalid LOG_LEVEL "${logLevel}". Must be one of: debug, info, warn, error`,
    );
  }

  const allowlistRaw =
    process.env["BRIDGE_WORK_ALLOWLIST"]?.trim() ||
    process.env["CURSOR_WORK_ALLOWLIST"]?.trim();
  if (!allowlistRaw) {
    throw new Error(
      "必须设置环境变量 BRIDGE_WORK_ALLOWLIST（推荐）或 CURSOR_WORK_ALLOWLIST（兼容）：\n" +
        "逗号分隔的绝对路径，至少一个。请用 /new list 与 /new <序号> 或 /new <路径> 创建 session。",
    );
  }
  const allowedWorkspaceRoots = allowlistRaw
    .split(",")
    .map((s) => path.resolve(expandHome(s.trim())))
    .filter((p) => p.length > 0);
  if (allowedWorkspaceRoots.length === 0) {
    throw new Error("工作区允许列表解析后为空。");
  }
  ensureAllowedWorkspaceRootsReady(allowedWorkspaceRoots);

  const workspaceRoot = allowedWorkspaceRoots[0]!;
  const { command: spawnCommand, args: baseSpawnArgs } = resolveClaudeAgentAcpSpawn();

  const defaultStore = path.join(
    os.homedir(),
    ".feishu-claude-bridge",
    ".feishu-bridge-sessions.json",
  );
  const sessionStorePath = path.resolve(
    expandHome(process.env["BRIDGE_SESSION_STORE"]?.trim() || defaultStore),
  );

  const defaultSingleInstanceLock = path.join(
    os.homedir(),
    ".feishu-claude-bridge",
    "bridge.lock",
  );
  const singleInstanceLockPath = path.resolve(
    expandHome(
      process.env["BRIDGE_SINGLE_INSTANCE_LOCK"]?.trim() || defaultSingleInstanceLock,
    ),
  );
  const allowMultipleInstances =
    (process.env["BRIDGE_ALLOW_MULTIPLE_INSTANCES"] ?? "false").toLowerCase() === "true";

  const defaultExperimentalLogFile = path.join(
    os.homedir(),
    ".feishu-claude-bridge",
    "logs",
    "bridge.log",
  );
  const experimentalLogToFile =
    (process.env["EXPERIMENT_LOG_TO_FILE"] ?? "false").toLowerCase() === "true";
  const experimentalLogFilePath = path.resolve(
    expandHome(process.env["EXPERIMENT_LOG_FILE"]?.trim() || defaultExperimentalLogFile),
  );

  const defaultPresetsFile = path.join(
    os.homedir(),
    ".feishu-claude-bridge",
    "workspace-presets.json",
  );
  const workspacePresetsPath = path.resolve(
    expandHome(
      process.env["BRIDGE_WORK_PRESETS_FILE"]?.trim() || defaultPresetsFile,
    ),
  );

  const presetsSeedRaw = process.env["BRIDGE_WORK_PRESETS"]?.trim();
  const workspacePresetsSeed = presetsSeedRaw
    ? presetsSeedRaw
        .split(",")
        .map((s) => path.resolve(expandHome(s.trim())))
        .filter((p) => p.length > 0)
    : [];

  const sessionIdleTimeoutMs = parseSessionIdleTimeoutMs(
    process.env["SESSION_IDLE_TIMEOUT_MS"],
  );

  const maxSessionsPerUser = parseMaxSessionsPerUser(
    process.env["BRIDGE_MAX_SESSIONS_PER_USER"],
  );

  const cardUpdateThrottleMs = Math.max(
    200,
    Number(process.env["FEISHU_CARD_THROTTLE_MS"] ?? 800) || 800,
  );
  const cardSplitMarkdownThreshold = parsePositiveIntegerThreshold(
    process.env["FEISHU_CARD_SPLIT_MARKDOWN_THRESHOLD"],
    DEFAULT_CARD_SPLIT_MARKDOWN_THRESHOLD,
    500,
  );
  const cardSplitToolThreshold = parsePositiveIntegerThreshold(
    process.env["FEISHU_CARD_SPLIT_TOOL_THRESHOLD"],
    DEFAULT_CARD_SPLIT_TOOL_THRESHOLD,
  );

  const showAcpAvailableCommands =
    (process.env["BRIDGE_SHOW_ACP_AVAILABLE_COMMANDS"] ?? "false").toLowerCase() === "true";

  return {
    feishu: {
      appId: requireEnv("FEISHU_APP_ID"),
      appSecret: requireEnv("FEISHU_APP_SECRET"),
      domain: process.env["FEISHU_DOMAIN"] ?? "feishu",
    },
    acp: {
      spawnCommand,
      spawnArgs: baseSpawnArgs,
      workspaceRoot,
      allowedWorkspaceRoots,
    },
    bridge: {
      maxSessionsPerUser,
      sessionIdleTimeoutMs,
      sessionStorePath,
      cardUpdateThrottleMs,
      cardSplitMarkdownThreshold,
      cardSplitToolThreshold,
      workspacePresetsPath,
      workspacePresetsSeed,
      singleInstanceLockPath,
      allowMultipleInstances,
      experimentalLogToFile,
      experimentalLogFilePath,
      showAcpAvailableCommands,
    },
    autoApprovePermissions:
      (process.env["AUTO_APPROVE_PERMISSIONS"] ?? "true").toLowerCase() === "true",
    bridgeDebug: (process.env["BRIDGE_DEBUG"] ?? "false").toLowerCase() === "true",
    acpReloadTraceLog:
      (process.env["ACP_RELOAD_TRACE_LOG"] ?? "false").toLowerCase() === "true",
    logLevel: logLevel as Config["logLevel"],
  };
}
