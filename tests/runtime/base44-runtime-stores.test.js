import test from "node:test";
import assert from "node:assert/strict";
import { createBase44RuntimeStores } from "../../src/lib/runtime/persistence/base44-runtime-stores.server.js";

function fakeEntity(seed = []) {
  const rows = new Map(seed.map((record) => [record.id, { ...record }]));
  const calls = [];
  return {
    rows, calls,
    async filter(query, sort, limit, skip) {
      calls.push(["filter", query, sort, limit, skip]);
      return [...rows.values()].filter((record) => Object.entries(query).every(([key, value]) => record[key] === value)).slice(skip, skip + limit);
    },
    async create(record) {
      calls.push(["create", record]);
      const created = { id: "generated-" + (rows.size + 1), ...record };
      rows.set(created.id, created);
      return created;
    },
    async update(id, patch) {
      calls.push(["update", id, patch]);
      const updated = { ...rows.get(id), ...patch };
      rows.set(id, updated);
      return updated;
    },
  };
}

test("scopes every backup and session lookup to the authenticated owner", async () => {
  const backups = fakeEntity([{ id: "b1", owner_id: "u1", application_id: "a1" }, { id: "b2", owner_id: "u2", application_id: "a1" }]);
  const sessions = fakeEntity([{ id: "s1", owner_id: "u1", application_id: "a1" }, { id: "s2", owner_id: "u2", application_id: "a1" }]);
  const stores = createBase44RuntimeStores({ asServiceRole: { entities: { AndroidRuntimeBackup: backups, AndroidRuntimeSession: sessions } } }, "u1");
  assert.equal((await stores.backupStore.get("b1")).id, "b1");
  assert.equal(await stores.backupStore.get("b2"), null);
  assert.equal((await stores.sessionStore.get("s1")).id, "s1");
  assert.equal(await stores.sessionStore.get("s2"), null);
  assert.deepEqual(backups.calls[0], ["filter", { id: "b1", owner_id: "u1" }, null, 1, 0]);
  assert.deepEqual(await stores.sessionStore.listRecent(501), [
    { id: "s1", owner_id: "u1", application_id: "a1" },
  ]);
  assert.deepEqual(sessions.calls.at(-1), [
    "filter",
    { owner_id: "u1" },
    "-created_date",
    501,
    0,
  ]);
  await assert.rejects(() => stores.sessionStore.listRecent(1001), {
    code: "INVALID_RUNTIME_STORE_INPUT",
  });
});

test("forces owner_id on creates and rejects cross-owner creation", async () => {
  const backups = fakeEntity();
  const sessions = fakeEntity();
  const stores = createBase44RuntimeStores({ asServiceRole: { entities: { AndroidRuntimeBackup: backups, AndroidRuntimeSession: sessions } } }, "u1");
  const created = await stores.backupStore.create({ id: "draft-id", owner_id: "u1", application_id: "a1", backup_kind: "provider_recipe" });
  assert.equal(created.id, "generated-1");
  assert.equal(created.owner_id, "u1");
  assert.equal("id" in backups.calls[0][1], false);
  await assert.rejects(() => stores.backupStore.create({ owner_id: "u2" }), { code: "RUNTIME_STORE_OWNER_MISMATCH" });
});

test("does not update another owner’s row or allow changing the row identity", async () => {
  const backups = fakeEntity([{ id: "b1", owner_id: "u1", status: "saving" }, { id: "b2", owner_id: "u2", status: "saving" }]);
  const sessions = fakeEntity();
  const stores = createBase44RuntimeStores({ asServiceRole: { entities: { AndroidRuntimeBackup: backups, AndroidRuntimeSession: sessions } } }, "u1");
  await stores.backupStore.update("b1", { status: "ready", owner_id: "u1" });
  assert.equal(backups.rows.get("b1").status, "ready");
  assert.equal(backups.rows.get("b1").owner_id, "u1");
  await assert.rejects(() => stores.backupStore.update("b2", { status: "ready" }), { code: "RUNTIME_STORE_RECORD_NOT_FOUND" });
  await assert.rejects(() => stores.backupStore.update("b1", { owner_id: "u2" }), { code: "RUNTIME_STORE_IDENTITY_IMMUTABLE" });
  await assert.rejects(() => stores.backupStore.update("b1", { id: "b2" }), { code: "RUNTIME_STORE_IDENTITY_IMMUTABLE" });
});

test("requires an available service-role entity module", () => {
  assert.throws(() => createBase44RuntimeStores({}, "u1"), { code: "RUNTIME_STORE_SERVICE_ROLE_UNAVAILABLE" });
});