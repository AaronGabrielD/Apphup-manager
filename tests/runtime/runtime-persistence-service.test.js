import test from "node:test";
import assert from "node:assert/strict";
import { createRuntimePersistenceService } from "../../src/lib/runtime/persistence/runtime-persistence-service.js";

const RECIPE = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";
const INSTANCE = "62ec330e-47d2-4a6b-939f-122718505329";

function setup({ snapshotEnabled = true } = {}) {
  const backups = new Map();
  const sessions = new Map([["s1", {
    id: "s1", owner_id: "u1", application_id: "a1", version_id: "v1",
    package_name: "com.example.test", provider: "genymotion-saas",
    provider_session_id: INSTANCE, state: "running",
  }]]);
  const calls = [];
  const provider = {
    id: "genymotion-saas",
    ...(snapshotEnabled ? {
      saveSessionState: async (instance, target) => {
        calls.push(["save", instance, target, sessions.get("s1").state]);
        return { saved: true, instanceStopped: true, recipeUuid: RECIPE,
          recipeName: target.newRecipeName, osImageName: target.newOsImageName };
      },
    } : {}),
    restoreSessionState: async (target) => {
      calls.push(["restore", target]);
      return { providerSessionId: INSTANCE, providerState: "CREATING" };
    },
  };
  const service = createRuntimePersistenceService({
    provider,
    backupStore: {
      create: async (record) => { backups.set(record.id, record); return record; },
      get: async (id) => backups.get(id) || null,
      update: async (id, record) => { backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => sessions.get(id) || null,
      create: async (record) => {
        const created = { id: "s2", ...record };
        sessions.set(created.id, created);
        return created;
      },
      update: async (id, patch) => { const next = { ...sessions.get(id), ...patch }; sessions.set(id, next); return next; },
    },
    createId: () => "backup-1",
    now: () => "2026-12-30T00:00:00.000Z",
  });
  return { service, backups, sessions, calls };
}

test("saves a verified recipe snapshot then marks the device stopped", async () => {
  const { service, backups, sessions, calls } = setup();
  const backup = await service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", versionId: "v1",
    packageName: "com.example.test", recipeName: "AppHub backup", osImageName: "Android image",
  });
  assert.equal(backup.status, "ready");
  assert.equal(backup.recipe_uuid, RECIPE);
  assert.equal(backups.get("backup-1").status, "ready");
  assert.equal(sessions.get("s1").state, "stopped");
  assert.equal(sessions.get("s1").saved_backup_id, "backup-1");
  assert.equal(calls[0][0], "save");
  assert.equal(calls[0][3], "stopping", "the session must be marked as stopping before the provider call");
});

test("does not invoke provider for a session belonging to another owner", async () => {
  const { service, calls } = setup();
  await assert.rejects(() => service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u2", applicationId: "a1", packageName: "com.example.test",
    recipeName: "Backup", osImageName: "Image",
  }), { code: "SESSION_ACCESS_DENIED" });
  assert.equal(calls.length, 0);
});

test("rejects caller-supplied version or package metadata that differs from the session", async () => {
  const { service, backups, calls } = setup();
  await assert.rejects(() => service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", versionId: "v2",
    packageName: "com.example.test", recipeName: "Backup", osImageName: "Image",
  }), { code: "SESSION_VERSION_MISMATCH" });
  await assert.rejects(() => service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", versionId: "v1",
    packageName: "com.other.app", recipeName: "Backup", osImageName: "Image",
  }), { code: "SESSION_PACKAGE_MISMATCH" });
  assert.equal(backups.size, 0);
  assert.equal(calls.length, 0);
});
test("fails closed when no verified save adapter is configured", async () => {
  const { service, backups, calls } = setup({ snapshotEnabled: false });
  await assert.rejects(() => service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", packageName: "com.example.test",
    recipeName: "Backup", osImageName: "Image",
  }), { code: "PROVIDER_PERSISTENCE_UNAVAILABLE" });
  assert.equal(backups.size, 0);
  assert.equal(calls.length, 0);
});

test("does not start the provider when the session cannot be reserved for saving", async () => {
  const state = setup();
  let providerCalls = 0;
  const service = createRuntimePersistenceService({
    provider: {
      id: "genymotion-saas",
      saveSessionState: async () => { providerCalls += 1; return {}; },
    },
    backupStore: {
      create: async (record) => { state.backups.set(record.id, record); return record; },
      get: async (id) => state.backups.get(id) || null,
      update: async (id, record) => { state.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => state.sessions.get(id) || null,
      create: async (record) => { const created = { id: "s2", ...record }; state.sessions.set(created.id, created); return created; },
      update: async () => { throw new Error("database write rejected"); },
    },
    createId: () => "unreserved-backup",
  });

  await assert.rejects(() => service.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1",
    recipeName: "Backup", osImageName: "Image",
  }), { code: "SESSION_SAVE_LOCK_FAILED" });
  assert.equal(state.backups.get("unreserved-backup").status, "failed");
  assert.equal(providerCalls, 0);
});
test("keeps the session locked when provider save outcome is uncertain", async () => {
  const state = setup();
  let providerCalls = 0;
  const service = createRuntimePersistenceService({
    provider: {
      id: "genymotion-saas",
      saveSessionState: async () => {
        providerCalls += 1;
        throw Object.assign(new Error("provider request interrupted"), { code: "PROVIDER_UNAVAILABLE" });
      },
    },
    backupStore: {
      create: async (record) => { state.backups.set(record.id, record); return record; },
      get: async (id) => state.backups.get(id) || null,
      update: async (id, record) => { state.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => state.sessions.get(id) || null,
      create: async (record) => { const created = { id: "s2", ...record }; state.sessions.set(created.id, created); return created; },
      update: async (id, patch) => {
        const next = { ...state.sessions.get(id), ...patch };
        state.sessions.set(id, next);
        return next;
      },
    },
    createId: () => "uncertain-backup",
  });

  const input = {
    sessionId: "s1", ownerId: "u1", applicationId: "a1",
    packageName: "com.example.test", recipeName: "Backup", osImageName: "Image",
  };
  await assert.rejects(() => service.saveSessionSnapshot(input), { code: "PROVIDER_UNAVAILABLE" });
  assert.equal(state.sessions.get("s1").state, "stopping");
  assert.equal(state.sessions.get("s1").last_provider_state, "SAVE_FAILED_STATE_UNCONFIRMED");
  assert.equal(state.backups.get("uncertain-backup").status, "failed");

  await assert.rejects(() => service.saveSessionSnapshot(input), { code: "SESSION_NOT_RUNNING" });
  assert.equal(providerCalls, 1, "an uncertain provider request must not be blindly repeated");
});
test("restores only an owner-scoped ready matching recipe", async () => {
  const { service, backups, calls } = setup();
  backups.set("b1", {
    id: "b1", owner_id: "u1", application_id: "a1", version_id: "v1", session_id: "s1",
    provider: "genymotion-saas", backup_kind: "provider_recipe", status: "ready",
    source_package_name: "com.example.test", recipe_uuid: RECIPE,
  });
  const restored = await service.restoreSnapshot({
    backupId: "b1", ownerId: "u1", applicationId: "a1",
    reservedMinutes: 5, estimatedCostCents: 0,
  });
  assert.equal(restored.providerSessionId, INSTANCE);
  assert.equal(restored.session.id, "s2");
  assert.equal(restored.session.state, "provisioning");
  assert.equal(restored.session.version_id, "v1");
  assert.equal(restored.session.package_name, "com.example.test");
  assert.equal(restored.session.provider_session_id, INSTANCE);
  assert.equal(restored.session.provider_recipe_uuid, RECIPE);
  assert.deepEqual(calls[0], ["restore", { recipeUuid: RECIPE, sessionId: "s2" }]);
});

test("requires positive reserved minutes before creating a restored device", async () => {
  const { service, backups, sessions, calls } = setup();
  backups.set("b1", {
    id: "b1", owner_id: "u1", application_id: "a1", version_id: "v1",
    provider: "genymotion-saas", backup_kind: "provider_recipe", status: "ready",
    source_package_name: "com.example.test", recipe_uuid: RECIPE,
  });
  await assert.rejects(() => service.restoreSnapshot({
    backupId: "b1", ownerId: "u1", applicationId: "a1",
    reservedMinutes: 0, estimatedCostCents: 0,
  }), { code: "INVALID_RESTORE_USAGE_RESERVATION" });
  assert.equal(sessions.size, 1);
  assert.equal(calls.length, 0);
});
test("blocks cross-owner and cross-package restores before contacting provider", async () => {
  const { service, backups, calls } = setup();
  backups.set("b1", {
    id: "b1", owner_id: "u1", application_id: "a1", provider: "genymotion-saas",
    backup_kind: "provider_recipe", status: "ready", source_package_name: "com.example.test",
    recipe_uuid: RECIPE,
  });
  await assert.rejects(() => service.restoreSnapshot({
    backupId: "b1", ownerId: "u2", applicationId: "a1", packageName: "com.example.test", sessionId: "r1",
  }), { code: "BACKUP_ACCESS_DENIED" });
  await assert.rejects(() => service.restoreSnapshot({
    backupId: "b1", ownerId: "u1", applicationId: "a1", packageName: "com.other.app", sessionId: "r2",
  }), { code: "BACKUP_PACKAGE_MISMATCH" });
  assert.equal(calls.length, 0);
});
test("records the device as stopped when saveas stops it but recipe verification fails", async () => {
  const { service, backups, sessions } = setup();
  const original = service;
  assert.ok(original);
  const broken = setup();
  const invalidProvider = {
    id: "genymotion-saas",
    saveSessionState: async () => ({ saved: true, instanceStopped: true, recipeUuid: "invalid" }),
  };
  const failingService = createRuntimePersistenceService({
    provider: invalidProvider,
    backupStore: {
      create: async (record) => { broken.backups.set(record.id, record); return record; },
      get: async (id) => broken.backups.get(id) || null,
      update: async (id, record) => { broken.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => broken.sessions.get(id),
      create: async (record) => {
        const created = { id: "s2", ...record };
        broken.sessions.set(created.id, created);
        return created;
      },
      update: async (id, patch) => {
        const next = { ...broken.sessions.get(id), ...patch };
        broken.sessions.set(id, next);
        return next;
      },
    },
    createId: () => "failed-backup",
  });
  await assert.rejects(() => failingService.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", packageName: "com.example.test",
    recipeName: "AppHub backup", osImageName: "Android image",
  }), { code: "INVALID_BACKUP_RECIPE_ID" });
  assert.equal(broken.sessions.get("s1").state, "stopped");
  assert.equal(broken.sessions.get("s1").last_provider_state, "SAVED_UNVERIFIED");
  assert.equal(broken.backups.get("failed-backup").status, "failed");
  assert.equal(backups.size, 0);
  assert.equal(sessions.get("s1").state, "running");
});

test("keeps a ready snapshot if the separate session status update fails", async () => {
  const state = setup();
  const brokenService = createRuntimePersistenceService({
    provider: {
      id: "genymotion-saas",
      saveSessionState: async () => ({
        saved: true, instanceStopped: true, recipeUuid: RECIPE,
        recipeName: "AppHub backup", osImageName: "Android image",
      }),
    },
    backupStore: {
      create: async (record) => { state.backups.set(record.id, record); return record; },
      get: async (id) => state.backups.get(id) || null,
      update: async (id, record) => { state.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => state.sessions.get(id),
      create: async (record) => {
        const created = { id: "s2", ...record };
        state.sessions.set(created.id, created);
        return created;
      },
      update: async (id, patch) => {
        state.sessionUpdateCalls = (state.sessionUpdateCalls || 0) + 1;
        if (state.sessionUpdateCalls === 2) throw new Error("session store unavailable");
        const next = { ...state.sessions.get(id), ...patch };
        state.sessions.set(id, next);
        return next;
      },
    },
    createId: () => "ready-backup",
  });
  await assert.rejects(() => brokenService.saveSessionSnapshot({
    sessionId: "s1", ownerId: "u1", applicationId: "a1", packageName: "com.example.test",
    recipeName: "AppHub backup", osImageName: "Android image",
  }), { code: "BACKUP_SESSION_SYNC_FAILED" });
  assert.equal(state.backups.get("ready-backup").status, "ready");
});
test("marks a new restore session failed when the provider cannot create the VM", async () => {
  const state = setup();
  const provider = {
    id: "genymotion-saas",
    restoreSessionState: async () => { throw Object.assign(new Error("private provider details"), { code: "PROVIDER_QUOTA" }); },
  };
  const service = createRuntimePersistenceService({
    provider, backupStore: {
      create: async (record) => { state.backups.set(record.id, record); return record; },
      get: async (id) => state.backups.get(id) || null,
      update: async (id, record) => { state.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => state.sessions.get(id) || null,
      create: async (record) => { const created = { id: "s-restore", ...record }; state.sessions.set(created.id, created); return created; },
      update: async (id, patch) => { const next = { ...state.sessions.get(id), ...patch }; state.sessions.set(id, next); return next; },
    },
  });
  state.backups.set("b1", {
    id: "b1", owner_id: "u1", application_id: "a1", version_id: "v1",
    provider: "genymotion-saas", backup_kind: "provider_recipe", status: "ready",
    source_package_name: "com.example.test", recipe_uuid: RECIPE,
  });
  await assert.rejects(() => service.restoreSnapshot({
    backupId: "b1", ownerId: "u1", applicationId: "a1", packageName: "com.example.test",
    reservedMinutes: 5, estimatedCostCents: 0,
  }), { code: "PROVIDER_QUOTA" });
  assert.equal(state.sessions.get("s-restore").state, "failed");
  assert.equal(state.sessions.get("s-restore").failure_code, "PROVIDER_QUOTA");
});

test("stops the new VM if saving the provider session ID fails", async () => {
  const state = setup();
  let stopCalled = false;
  let updateCalls = 0;
  const service = createRuntimePersistenceService({
    provider: {
      id: "genymotion-saas",
      restoreSessionState: async () => ({ providerSessionId: INSTANCE, providerState: "CREATING" }),
      stopSession: async (id) => { stopCalled = id === INSTANCE; },
    },
    backupStore: {
      create: async (record) => { state.backups.set(record.id, record); return record; },
      get: async (id) => state.backups.get(id) || null,
      update: async (id, record) => { state.backups.set(id, record); return record; },
    },
    sessionStore: {
      get: async (id) => state.sessions.get(id) || null,
      create: async (record) => { const created = { id: "s-restore", ...record }; state.sessions.set(created.id, created); return created; },
      update: async (id, patch) => {
        updateCalls += 1;
        if (updateCalls === 1) throw new Error("database temporarily unavailable");
        const next = { ...state.sessions.get(id), ...patch };
        state.sessions.set(id, next);
        return next;
      },
    },
  });
  state.backups.set("b1", {
    id: "b1", owner_id: "u1", application_id: "a1", version_id: "v1",
    provider: "genymotion-saas", backup_kind: "provider_recipe", status: "ready",
    source_package_name: "com.example.test", recipe_uuid: RECIPE,
  });
  await assert.rejects(() => service.restoreSnapshot({
    backupId: "b1", ownerId: "u1", applicationId: "a1", packageName: "com.example.test",
    reservedMinutes: 5, estimatedCostCents: 0,
  }), { code: "RESTORE_SESSION_SYNC_FAILED" });
  assert.equal(stopCalled, true);
  assert.equal(state.sessions.get("s-restore").state, "failed");
  assert.equal(state.sessions.get("s-restore").provider_session_id, INSTANCE);
});
