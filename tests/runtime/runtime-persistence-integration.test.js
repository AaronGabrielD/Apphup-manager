import test from "node:test";
import assert from "node:assert/strict";
import { createBase44RuntimePersistenceService } from "../../src/lib/runtime/persistence/base44-runtime-persistence.server.js";
import { createGenymotionPersistenceBridge } from "../../src/lib/runtime/providers/genymotion-persistence-bridge.server.js";

const INSTANCE_UUID = "62ec330e-47d2-4a6b-939f-122718505329";
const RECIPE_UUID = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";
const RESTORED_INSTANCE_UUID = "9bbf0e6e-0c93-46a8-b7dd-cf7b7a537c93";
const API_TOKEN = "genymotion-private-api-token";
const RUNNER_TOKEN = "r".repeat(48);

function createEntity(seed = []) {
  const rows = new Map(seed.map((record) => [record.id, { ...record }]));
  let nextId = rows.size + 1;
  return {
    rows,
    async filter(query, _sort, limit, skip) {
      return [...rows.values()]
        .filter((record) => Object.entries(query).every(([key, value]) => record[key] === value))
        .slice(skip, skip + limit);
    },
    async create(record) {
      const created = { id: "generated-" + nextId++, ...record };
      rows.set(created.id, created);
      return created;
    },
    async update(id, patch) {
      const existing = rows.get(id);
      if (!existing) throw new Error("record not found");
      const updated = { ...existing, ...patch };
      rows.set(id, updated);
      return updated;
    },
  };
}

function createFixture({ recipeLookupFails = false } = {}) {
  const backupEntity = createEntity();
  const sessionEntity = createEntity([{
    id: "session-1",
    owner_id: "owner-1",
    application_id: "app-1",
    version_id: "version-1",
    package_name: "com.example.persist",
    provider: "genymotion-saas",
    provider_session_id: INSTANCE_UUID,
    state: "running",
  }]);
  const requests = [];
  const bridge = createGenymotionPersistenceBridge({
    apiToken: API_TOKEN,
    runnerUrl: "https://backup-runner.example.net",
    runnerToken: RUNNER_TOKEN,
    providerTimeouts: { global: 300, inactivity: 300 },
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      if (url.endsWith("/v1/instances/saveas")) {
        return new Response(JSON.stringify({
          exitCode: 0,
          payload: {
            instance_uuid: INSTANCE_UUID,
            recipe_name: "AppHub backup",
            osimage_name: "AppHub image",
            exit_code: 0,
          },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/v3/recipes/")) {
        if (recipeLookupFails) {
          return new Response(JSON.stringify({ error: "temporary error" }), { status: 503 });
        }
        return new Response(JSON.stringify({
          results: [{ uuid: RECIPE_UUID, name: "AppHub backup" }],
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.includes("/start-disposable")) {
        return new Response(JSON.stringify({
          uuid: RESTORED_INSTANCE_UUID,
          state: "CREATING",
          name: "apphub-restored-session",
        }), { status: 201, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected integration-test request: " + url);
    },
  });
  const runtime = createBase44RuntimePersistenceService({
    base44: {
      asServiceRole: {
        entities: {
          AndroidRuntimeBackup: backupEntity,
          AndroidRuntimeSession: sessionEntity,
        },
      },
    },
    ownerId: "owner-1",
    provider: bridge.provider,
    createId: () => "backup-local-id",
  });
  return { ...runtime, backupEntity, sessionEntity, requests };
}

const saveInput = {
  sessionId: "session-1",
  ownerId: "owner-1",
  applicationId: "app-1",
  versionId: "version-1",
  packageName: "com.example.persist",
  recipeName: "AppHub backup",
  osImageName: "AppHub image",
};

test("persists a session through owner-scoped Base44 stores, HTTPS runner and Genymotion recipe verification", async () => {
  const fixture = createFixture();
  const backup = await fixture.service.saveSessionSnapshot(saveInput);
  const savedSession = fixture.sessionEntity.rows.get("session-1");

  assert.equal(backup.status, "ready");
  assert.equal(backup.recipe_uuid, RECIPE_UUID);
  assert.equal(backup.owner_id, "owner-1");
  assert.equal(savedSession.state, "stopped");
  assert.equal(savedSession.saved_backup_id, backup.id);
  assert.equal(fixture.requests.length, 2);
  assert.equal(fixture.requests[0].url, "https://backup-runner.example.net/v1/instances/saveas");
  assert.equal(fixture.requests[0].init.headers.authorization, "Bearer " + RUNNER_TOKEN);
  assert.equal(fixture.requests[1].init.headers["x-api-token"], API_TOKEN);
  assert.equal(JSON.stringify(backup).includes(API_TOKEN), false);
  assert.equal(JSON.stringify(backup).includes(RUNNER_TOKEN), false);

  const restored = await fixture.service.restoreSnapshot({
    backupId: backup.id,
    ownerId: "owner-1",
    applicationId: "app-1",
    reservedMinutes: 5,
    estimatedCostCents: 0,
  });
  assert.equal(restored.providerSessionId, RESTORED_INSTANCE_UUID);
  assert.equal(restored.session.version_id, "version-1");
  assert.equal(restored.session.package_name, "com.example.persist");
  assert.equal(restored.session.provider_recipe_uuid, RECIPE_UUID);
  assert.equal(restored.session.state, "provisioning");
  assert.equal(fixture.requests.length, 3);
  assert.ok(fixture.requests[2].url.includes("/v1/recipes/" + RECIPE_UUID + "/start-disposable"));
  assert.equal(fixture.requests[2].init.headers["x-api-token"], API_TOKEN);
});

test("records a stopped but unverified session when Genymotion recipe lookup fails", async () => {
  const fixture = createFixture({ recipeLookupFails: true });
  await assert.rejects(() => fixture.service.saveSessionSnapshot(saveInput), {
    code: "BACKUP_RECIPE_LOOKUP_FAILED",
  });
  const session = fixture.sessionEntity.rows.get("session-1");
  const [backup] = [...fixture.backupEntity.rows.values()];

  assert.equal(session.state, "stopped");
  assert.equal(session.last_provider_state, "SAVED_UNVERIFIED");
  assert.equal(backup.status, "failed");
  assert.equal(backup.failure_code, "BACKUP_RECIPE_LOOKUP_FAILED");
});
