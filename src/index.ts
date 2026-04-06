import "dotenv/config";
import { loadConfig } from "./config.js";
import { formatAcpBackendLabel } from "./acp/runtime.js";
import { Bridge } from "./bridge.js";
import { installFileLogger } from "./file-logger.js";
import { acquireSingleInstanceLock } from "./single-instance.js";

function enableNodeEnvProxyForChildren(): void {
  if (process.env["NODE_USE_ENV_PROXY"]?.trim()) return;
  const hasProxy = [
    "wss_proxy",
    "WSS_PROXY",
    "ws_proxy",
    "WS_PROXY",
    "https_proxy",
    "HTTPS_PROXY",
    "http_proxy",
    "HTTP_PROXY",
    "all_proxy",
    "ALL_PROXY",
  ].some((name) => !!process.env[name]?.trim());
  if (!hasProxy) return;
  process.env["NODE_USE_ENV_PROXY"] = "1";
  console.log("[main] Detected proxy environment; enabled NODE_USE_ENV_PROXY=1");
}

async function main() {
  enableNodeEnvProxyForChildren();
  const config = loadConfig();
  const fileLogger = config.bridge.experimentalLogToFile
    ? installFileLogger(config.bridge.experimentalLogFilePath)
    : undefined;

  console.log("=== Feishu–Claude Code Bridge ===");
  let releaseSingleInstanceLock: (() => void) | undefined;
  try {
    releaseSingleInstanceLock = acquireSingleInstanceLock(config);
  } catch (e) {
    console.error("[main]", e instanceof Error ? e.message : e);
    fileLogger?.close();
    process.exit(1);
  }
  if (config.bridge.allowMultipleInstances) {
    console.warn(
      "[main] BRIDGE_ALLOW_MULTIPLE_INSTANCES=true — 未启用单实例锁，可能重复连接飞书",
    );
  } else {
    console.log(
      `[main] Single-instance lock: ${config.bridge.singleInstanceLockPath} (pid ${process.pid})`,
    );
  }

  console.log(`[main] Feishu domain: ${config.feishu.domain}`);
  console.log(
    `[main] ACP: ${formatAcpBackendLabel("claude")} — ${config.acp.spawnCommand} ${config.acp.spawnArgs.join(" ")}`,
  );
  console.log(
    `[main] BRIDGE_WORK_ALLOWLIST (${config.acp.allowedWorkspaceRoots.length}): ${config.acp.allowedWorkspaceRoots.join(", ")} — ACP spawn cwd: ${config.acp.workspaceRoot}`,
  );
  console.log(`[main] Bridge session store: ${config.bridge.sessionStorePath}`);
  console.log(`[main] Workspace presets file: ${config.bridge.workspacePresetsPath}`);
  console.log(`[main] Auto-approve permissions: ${config.autoApprovePermissions}`);
  console.log(`[main] Bridge debug: ${config.bridgeDebug}`);
  if (config.bridge.experimentalLogToFile) {
    console.log(
      `[main] Experimental file logging: ${config.bridge.experimentalLogFilePath}`,
    );
  }
  if (config.acpReloadTraceLog) {
    console.log(
      "[main] ACP reload trace: enabled (ACP_RELOAD_TRACE_LOG=true)",
    );
  }

  const bridge = new Bridge(config);

  const shutdown = async () => {
    console.log("\n[main] Shutting down...");
    await bridge.stop();
    releaseSingleInstanceLock?.();
    fileLogger?.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  try {
    await bridge.start();
    console.log("[main] Service is running. Press Ctrl+C to stop.");
  } catch (err) {
    console.error("[main] Failed to start:", err);
    releaseSingleInstanceLock?.();
    fileLogger?.close();
    process.exit(1);
  }
}

main();
