import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluateTrustedRuntimeRestore,
  readRuntimePersistenceConfig,
  summarizeMonthlyRuntimeUsage,
} from "../../src/lib/runtime/persistence/runtime-action-policy.js";

function secretReader(values = {}) {
  return (name) => values[name];
}

const providerSecrets = {
  GENYMOTION_API_TOKEN: "api-token-test",
  GENYMOTION_BACKUP_RUNNER_URL: "https://runner.example.test",
  GENYMOTION_BACKUP_RUNNER_TOKEN: "r".repeat(48),
};

test("provider configuration requires all secrets and an HTTPS runner URL", () => {
  const missing = readRuntimePersistenceConfig(secretReader());
  assert.equal(missing.providerReady, false);
  assert.deepEqual([...missing.missingProviderSecrets].sort(), [
    "GENYMOTION_API_TOKEN",
    "GENYMOTION_BACKUP_RUNNER_TOKEN",
    "GENYMOTION_BACKUP_RUNNER_URL",
  ]);

  const ready = readRuntimePersistenceConfig(secretReader(providerSecrets));
  assert.equal(ready.providerReady, true);
  assert.equal(ready.restoreUsageAllowed, false);
  assert.equal(ready.apiToken, providerSecrets.GENYMOTION_API_TOKEN);
  assert.deepEqual(ready.providerTimeouts, { global: 300, inactivity: 300 });

  const insecure = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_BACKUP_RUNNER_URL: "http://runner.example.test",
  }));
  assert.equal(insecure.providerReady, false);
  assert.ok(insecure.missingProviderSecrets.includes("GENYMOTION_BACKUP_RUNNER_URL"));
});

test("paid restore stays disabled unless an admin sets price, enable flag and budget", () => {
  const noPrice = readRuntimePersistenceConfig(secretReader(providerSecrets));
  assert.equal(noPrice.usagePriceReady, false);
  assert.equal(noPrice.restoreUsageAllowed, false);

  const pricedButDisabled = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "6",
    RUNTIME_MONTHLY_BUDGET_CENTS: "500",
  }));
  assert.equal(pricedButDisabled.restoreUsageAllowed, false);

  const enabled = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "6",
    RUNTIME_MONTHLY_BUDGET_CENTS: "500",
    RUNTIME_PAID_USAGE_ENABLED: "true",
  }));
  assert.equal(enabled.restoreUsageAllowed, true);
  assert.equal(enabled.pricePerMinuteCents, 6);
  assert.equal(enabled.policy.monthlyBudgetCents, 500);
});

test("zero-cost test allowance can be enabled without authorizing paid usage", () => {
  const config = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "0",
  }));
  assert.equal(config.restoreUsageAllowed, true);
  assert.equal(config.policy.paidUsageEnabled, false);
});

test("monthly usage counts only the current UTC month and active sessions", () => {
  const records = [
    { created_date: "2027-01-01T10:00:00.000Z", reserved_minutes: 5, estimated_cost_cents: 30, state: "stopped" },
    { created_date: "2026-12-31T23:59:59.000Z", reserved_minutes: 10, estimated_cost_cents: 60, state: "running" },
    { created_date: "2027-01-01T11:00:00.000Z", reserved_minutes: 3, estimated_cost_cents: 18, state: "provisioning" },
  ];
  const usage = summarizeMonthlyRuntimeUsage(records, new Date("2027-01-01T12:00:00.000Z"));
  assert.deepEqual(usage, {
    allowed: true,
    monthlyUsedMinutes: 8,
    monthlyUsedCents: 48,
    activeSessions: 2,
  });
});

test("usage summarization fails closed on capped, malformed or undated history", () => {
  const tooMany = Array.from({ length: 501 }, (_, i) => ({
    id: String(i),
    created_date: "2027-01-01T00:00:00.000Z",
    state: "stopped",
  }));
  assert.equal(summarizeMonthlyRuntimeUsage(tooMany).reasonCode, "USAGE_HISTORY_LIMIT_REACHED");
  assert.equal(summarizeMonthlyRuntimeUsage([{ state: "stopped" }]).reasonCode, "USAGE_RECORD_DATE_MISSING");
  assert.equal(summarizeMonthlyRuntimeUsage([{ created_date: "2027-01-01", reserved_minutes: -1 }]).reasonCode, "USAGE_RECORD_INVALID");
});

test("trusted restore decision refuses missing provider setup and unapproved paid cost", () => {
  const configured = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "6",
    RUNTIME_MONTHLY_BUDGET_CENTS: "500",
  }));
  const blocked = evaluateTrustedRuntimeRestore({
    config: configured,
    records: [],
    requestedMinutes: 5,
    now: new Date("2027-01-01T12:00:00.000Z"),
  });
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.reasons.includes("PAID_USAGE_NOT_AUTHORIZED"));
});

test("trusted restore computes cost from server pricing and enforces concurrency and budget", () => {
  const config = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "6",
    RUNTIME_MONTHLY_BUDGET_CENTS: "60",
    RUNTIME_PAID_USAGE_ENABLED: "true",
  }));
  const allowed = evaluateTrustedRuntimeRestore({
    config,
    records: [
      { created_date: "2027-01-01T10:00:00.000Z", reserved_minutes: 5, estimated_cost_cents: 30, state: "stopped" },
    ],
    requestedMinutes: 5,
    now: new Date("2027-01-01T12:00:00.000Z"),
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.estimatedCostCents, 30);

  const overBudget = evaluateTrustedRuntimeRestore({
    config,
    records: [
      { created_date: "2027-01-01T10:00:00.000Z", reserved_minutes: 5, estimated_cost_cents: 45, state: "stopped" },
    ],
    requestedMinutes: 5,
    now: new Date("2027-01-01T12:00:00.000Z"),
  });
  assert.equal(overBudget.allowed, false);
  assert.ok(overBudget.reasons.includes("BUDGET_LIMIT"));
});

test("trusted restore blocks if a prior device is still marked active", () => {
  const config = readRuntimePersistenceConfig(secretReader({
    ...providerSecrets,
    GENYMOTION_PRICE_PER_MINUTE_CENTS: "0",
  }));
  const decision = evaluateTrustedRuntimeRestore({
    config,
    records: [
      { created_date: "2027-01-01T10:00:00.000Z", reserved_minutes: 5, estimated_cost_cents: 0, state: "running" },
    ],
    requestedMinutes: 5,
    now: new Date("2027-01-01T12:00:00.000Z"),
  });
  assert.equal(decision.allowed, false);
  assert.ok(decision.reasons.includes("CONCURRENCY_LIMIT"));
});
