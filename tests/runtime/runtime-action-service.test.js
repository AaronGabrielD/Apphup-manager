import test from "node:test";
import assert from "node:assert/strict";
import { createRuntimeActionService } from "../../src/lib/runtime/persistence/runtime-action-service.js";
import { readRuntimePersistenceConfig } from "../../src/lib/runtime/persistence/runtime-action-policy.js";

const providerSecrets = {
  GENYMOTION_API_TOKEN: "test-api-token",
  GENYMOTION_BACKUP_RUNNER_URL: "https://runner.example.test",
  GENYMOTION_BACKUP_RUNNER_TOKEN: "r".repeat(48),
  GENYMOTION_PRICE_PER_MINUTE_CENTS: "6",
  RUNTIME_MONTHLY_BUDGET_CENTS: "600",
  RUNTIME_PAID_USAGE_ENABLED: "true",
};

const fixedNow = () => new Date("2027-01-01T12:00:00.000Z");

function createFixture({ configValues = providerSecrets, records = [], listError = null } = {}) {
  const calls = [];
  const persistenceService = {
    async saveSessionSnapshot(input) {
      calls.push(["save", input]);
      return { status: "ready" };
    },
    async restoreSnapshot(input) {
      calls.push(["restore", input]);
      return { session: { id: "new-session" } };
    },
  };
  const sessionStore = {
    async listRecent(limit) {
      calls.push(["listRecent", limit]);
      if (listError) throw listError;
      return records;
    },
  };
  const config = readRuntimePersistenceConfig((name) => configValues[name]);
  const service = createRuntimeActionService({
    persistenceService,
    sessionStore,
    config,
    now: fixedNow,
  });
  return { service, calls, config };
}

test("restore calculates cost on the server and discards client accounting fields", async () => {
  const fixture = createFixture();
  const result = await fixture.service.restoreSnapshot({
    backupId: "backup-1",
    ownerId: "owner-1",
    applicationId: "app-1",
    requestedMinutes: 5,
    estimatedCostCents: -999999,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 0,
    activeSessions: 0,
  });

  assert.deepEqual(result, { session: { id: "new-session" } });
  assert.deepEqual(fixture.calls, [
    ["listRecent", 501],
    ["restore", {
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      reservedMinutes: 5,
      estimatedCostCents: 30,
    }],
  ]);
});

test("restore blocks when the provider or runner is not configured", async () => {
  const fixture = createFixture({ configValues: {} });
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 5,
    }),
    (error) => error.code === "RUNTIME_RESTORE_NOT_AUTHORIZED"
      && error.reasons.includes("PROVIDER_NOT_CONFIGURED"),
  );
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.calls[0][0], "listRecent");
});

test("restore blocks paid usage when explicit budget authorization is missing", async () => {
  const values = {
    ...providerSecrets,
    RUNTIME_PAID_USAGE_ENABLED: "false",
  };
  const fixture = createFixture({ configValues: values });
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 5,
    }),
    (error) => error.code === "RUNTIME_RESTORE_NOT_AUTHORIZED"
      && error.reasons.includes("PAID_USAGE_NOT_AUTHORIZED"),
  );
});

test("restore blocks when monthly budget would be exceeded", async () => {
  const values = {
    ...providerSecrets,
    RUNTIME_MONTHLY_BUDGET_CENTS: "50",
  };
  const records = [{
    id: "previous-session",
    created_date: "2027-01-01T10:00:00.000Z",
    reserved_minutes: 5,
    estimated_cost_cents: 30,
    state: "stopped",
  }];
  const fixture = createFixture({ configValues: values, records });
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 5,
    }),
    (error) => error.code === "RUNTIME_RESTORE_NOT_AUTHORIZED"
      && error.reasons.includes("BUDGET_LIMIT"),
  );
});

test("restore blocks when a previous session is still active", async () => {
  const records = [{
    id: "previous-session",
    created_date: "2026-12-01T10:00:00.000Z",
    reserved_minutes: 5,
    estimated_cost_cents: 30,
    state: "running",
  }];
  const fixture = createFixture({ records });
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 5,
    }),
    (error) => error.code === "RUNTIME_RESTORE_NOT_AUTHORIZED"
      && error.reasons.includes("CONCURRENCY_LIMIT"),
  );
});

test("restore fails closed when usage history cannot be read", async () => {
  const fixture = createFixture({ listError: new Error("private database details") });
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 5,
    }),
    { code: "USAGE_HISTORY_UNAVAILABLE" },
  );
  assert.equal(fixture.calls.some(([name]) => name === "restore"), false);
});

test("restore rejects invalid duration and missing identifiers before querying usage", async () => {
  const fixture = createFixture();
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 6,
    }),
    { code: "INVALID_RESTORE_DURATION" },
  );
  await assert.rejects(
    () => fixture.service.restoreSnapshot({
      backupId: "backup-1",
      ownerId: "owner-1",
      applicationId: "app-1",
      requestedMinutes: 0,
    }),
    { code: "INVALID_RESTORE_DURATION" },
  );
  await assert.rejects(
    () => fixture.service.restoreSnapshot({ ownerId: "owner-1", applicationId: "app-1" }),
    { code: "INVALID_BACKUP_ID" },
  );
  assert.equal(fixture.calls.length, 0);
});

test("save delegates through the authenticated service without accepting browser pricing", async () => {
  const fixture = createFixture();
  const input = {
    sessionId: "session-1",
    ownerId: "owner-1",
    applicationId: "app-1",
    recipeName: "AppHub backup",
    estimatedCostCents: 999999,
  };
  assert.deepEqual(await fixture.service.saveSessionSnapshot(input), { status: "ready" });
  assert.deepEqual(fixture.calls, [["save", input]]);
});
