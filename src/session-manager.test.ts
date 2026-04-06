import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { BridgeAcpRuntime } from "./acp/runtime-contract.js";
import { SessionManager } from "./session-manager.js";
import { SessionStore, type PersistedSessionGroup } from "./session-store.js";

const USER_ID = "user-1";
const CHAT_ID = "chat-1";
const SESSION_KEY = `dm:${USER_ID}`;
const WORKSPACE_ROOT = "/tmp/bridge-session-test";

type FakeAcpRuntime = Pick<
  BridgeAcpRuntime,
  "supportsLoadSession" | "newSession" | "loadSession" | "cancelSession" | "closeSession"
>;

function createPersistedGroup(): PersistedSessionGroup {
  return {
    chatId: CHAT_ID,
    userId: USER_ID,
    chatType: "p2p",
    activeSlotIndex: 1,
    nextSlotIndex: 2,
    slots: [
      {
        slotIndex: 1,
        sessionId: "acp-old",
        workspaceRoot: WORKSPACE_ROOT,
        lastActiveAt: Date.now(),
      },
    ],
  };
}

async function createStoreFile(group: PersistedSessionGroup): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bridge-session-manager-"));
  const filePath = path.join(dir, "sessions.json");
  await fs.writeFile(
    filePath,
    JSON.stringify(
      {
        version: 2,
        sessions: {
          [SESSION_KEY]: group,
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  return filePath;
}

async function createEmptyStoreFile(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "bridge-session-manager-"));
  const filePath = path.join(dir, "sessions.json");
  await fs.writeFile(
    filePath,
    JSON.stringify(
      {
        version: 2,
        sessions: {},
      },
      null,
      2,
    ),
    "utf8",
  );
  return filePath;
}

function trackPendingFlushes(store: SessionStore): () => Promise<void> {
  const originalFlush = store.flush.bind(store);
  const pending: Array<Promise<void>> = [];
  store.flush = async () => {
    const task = originalFlush();
    pending.push(task);
    return task;
  };
  return async () => {
    await Promise.allSettled(pending);
  };
}

test("loadSession 失败后会用 resumeSessionId 调用 newSession", async () => {
  const storeFile = await createStoreFile(createPersistedGroup());

  const newSessionCalls: Array<{ cwd: string; resumeSessionId?: string }> = [];
  const acp: FakeAcpRuntime = {
    supportsLoadSession: true,
    async newSession(
      cwd?: string,
      options?: { resumeSessionId?: string },
    ): Promise<{ sessionId: string }> {
      const resolvedCwd = path.resolve(cwd ?? WORKSPACE_ROOT);
      newSessionCalls.push({
        cwd: resolvedCwd,
        resumeSessionId: options?.resumeSessionId,
      });
      return {
        sessionId: options?.resumeSessionId ?? "acp-restored",
      };
    },
    async loadSession(): Promise<void> {
      throw new Error("Session not found: acp-old");
    },
    async cancelSession(): Promise<void> {},
    async closeSession(): Promise<void> {},
  };

  const store = new SessionStore(storeFile);
  const waitForFlushes = trackPendingFlushes(store);
  const manager = new SessionManager(
    acp as BridgeAcpRuntime,
    store,
    60_000,
    { defaultWorkspaceRoot: WORKSPACE_ROOT },
  );

  await manager.init();
  const session = await manager.getActiveSession(CHAT_ID, USER_ID, "p2p");
  assert.ok(session);

  assert.equal(session.sessionId, "acp-old");
  assert.deepEqual(newSessionCalls, [{ cwd: WORKSPACE_ROOT, resumeSessionId: "acp-old" }]);
  assert.deepEqual(manager.consumePendingNotices(CHAT_ID, USER_ID, "p2p"), []);
  await waitForFlushes();
});

test("resume 后 sessionId 变化时会生成绑定变更提醒", async () => {
  const storeFile = await createStoreFile(createPersistedGroup());

  const acp: FakeAcpRuntime = {
    supportsLoadSession: true,
    async newSession(): Promise<{ sessionId: string }> {
      return { sessionId: "acp-rebound" };
    },
    async loadSession(): Promise<void> {
      throw new Error("Session not found: acp-old");
    },
    async cancelSession(): Promise<void> {},
    async closeSession(): Promise<void> {},
  };

  const store = new SessionStore(storeFile);
  const waitForFlushes = trackPendingFlushes(store);
  const manager = new SessionManager(
    acp as BridgeAcpRuntime,
    store,
    60_000,
    { defaultWorkspaceRoot: WORKSPACE_ROOT },
  );

  await manager.init();
  const session = await manager.getActiveSession(CHAT_ID, USER_ID, "p2p");
  assert.ok(session);
  const notices = manager.consumePendingNotices(CHAT_ID, USER_ID, "p2p");

  assert.equal(session.sessionId, "acp-rebound");
  assert.equal(notices.length, 1);
  assert.match(notices[0] ?? "", /旧 ACP sessionId：`acp-old`/);
  assert.match(notices[0] ?? "", /新 ACP sessionId：`acp-rebound`/);
  await waitForFlushes();
});

test("活跃 slot 的 ACP session 被上游清理后会自动重建并带 resume", async () => {
  const storeFile = await createEmptyStoreFile();

  const newSessionCalls: Array<{ cwd: string; resumeSessionId?: string }> = [];
  const loadSessionCalls: string[] = [];
  let createCount = 0;
  const acp: FakeAcpRuntime = {
    supportsLoadSession: true,
    async newSession(
      cwd?: string,
      options?: { resumeSessionId?: string },
    ): Promise<{ sessionId: string }> {
      const resolvedCwd = path.resolve(cwd ?? WORKSPACE_ROOT);
      newSessionCalls.push({
        cwd: resolvedCwd,
        resumeSessionId: options?.resumeSessionId,
      });
      createCount++;
      return createCount === 1
        ? { sessionId: "acp-live" }
        : { sessionId: options?.resumeSessionId ?? "acp-rebound" };
    },
    async loadSession(sessionId: string): Promise<void> {
      loadSessionCalls.push(sessionId);
      if (loadSessionCalls.length >= 2) {
        throw new Error(`Session not found: ${sessionId}`);
      }
    },
    async cancelSession(): Promise<void> {},
    async closeSession(): Promise<void> {},
  };

  const store = new SessionStore(storeFile);
  const waitForFlushes = trackPendingFlushes(store);
  const manager = new SessionManager(
    acp as BridgeAcpRuntime,
    store,
    7 * 24 * 60 * 60_000,
    { defaultWorkspaceRoot: WORKSPACE_ROOT },
  );

  await manager.init();
  await manager.createNewSlot(CHAT_ID, USER_ID, "p2p", WORKSPACE_ROOT);
  const first = await manager.getActiveSession(CHAT_ID, USER_ID, "p2p");
  assert.ok(first);
  const second = await manager.getActiveSession(CHAT_ID, USER_ID, "p2p");
  assert.ok(second);

  assert.equal(first.sessionId, "acp-live");
  assert.equal(second.sessionId, "acp-live");
  assert.deepEqual(loadSessionCalls, ["acp-live", "acp-live"]);
  assert.deepEqual(newSessionCalls, [
    { cwd: WORKSPACE_ROOT, resumeSessionId: undefined },
    { cwd: WORKSPACE_ROOT, resumeSessionId: "acp-live" },
  ]);
  assert.deepEqual(manager.consumePendingNotices(CHAT_ID, USER_ID, "p2p"), []);
  await waitForFlushes();
});

test("getSlot 可读取当前活跃 slot 或按名称读取指定 slot", async () => {
  const storeFile = await createEmptyStoreFile();

  let createCount = 0;
  const acp: FakeAcpRuntime = {
    supportsLoadSession: false,
    async newSession(): Promise<{ sessionId: string }> {
      createCount++;
      return { sessionId: `acp-${createCount}` };
    },
    async loadSession(): Promise<void> {},
    async cancelSession(): Promise<void> {},
    async closeSession(): Promise<void> {},
  };

  const store = new SessionStore(storeFile);
  const waitForFlushes = trackPendingFlushes(store);
  const manager = new SessionManager(
    acp as BridgeAcpRuntime,
    store,
    60_000,
    { defaultWorkspaceRoot: WORKSPACE_ROOT },
  );

  await manager.init();
  await manager.createNewSlot(CHAT_ID, USER_ID, "p2p", WORKSPACE_ROOT);
  const first = await manager.getActiveSession(CHAT_ID, USER_ID, "p2p");
  assert.ok(first);
  manager.setSlotLastTurn(
    CHAT_ID,
    USER_ID,
    "p2p",
    first.sessionId,
    "first prompt",
    "first reply",
  );
  await manager.createNewSlot(CHAT_ID, USER_ID, "p2p", WORKSPACE_ROOT, "backend");

  const active = await manager.getSlot(CHAT_ID, USER_ID, "p2p", null);
  const named = await manager.getSlot(CHAT_ID, USER_ID, "p2p", "backend");

  assert.equal(active.slotIndex, 2);
  assert.equal(active.name, "backend");
  assert.equal(named.slotIndex, 2);
  assert.equal(named.session.sessionId, active.session.sessionId);
  assert.equal(named.lastReply, undefined);

  const firstSlot = await manager.getSlot(CHAT_ID, USER_ID, "p2p", 1);
  assert.equal(firstSlot.lastPrompt, "first prompt");
  assert.equal(firstSlot.lastReply, "first reply");
  await waitForFlushes();
});
