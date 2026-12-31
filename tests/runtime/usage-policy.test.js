import test from "node:test";
import assert from "node:assert/strict";

import {
  DEFAULT_RUNTIME_POLICY,
  estimateRuntimeCostCents,
  evaluateRuntimeStart,
} from "../../src/lib/runtime/usage-policy.js";

test("estimates Genymotion usage cost without floating point cents", () => {
  assert.equal(estimateRuntimeCostCents(10, 6), 60);
  assert.equal(estimateRuntimeCostCents(0.5, 6), 3);
});

test("default policy blocks paid provider usage", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 3,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 6,
  });

  assert.equal(result.allowed, false);
  assert.deepEqual(result.reasons, ["PAID_USAGE_DISABLED", "BUDGET_LIMIT"]);
  assert.equal(result.estimatedCostCents, 18);
});

test("allows a session inside free trial limits when cost is zero", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 5,
    activeSessions: 0,
    monthlyUsedMinutes: 10,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 0,
  });

  assert.equal(result.allowed, true);
  assert.deepEqual(result.reasons, []);
});

test("blocks overlong, over-concurrent and over-quota sessions", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 6,
    activeSessions: 1,
    monthlyUsedMinutes: 28,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 0,
  });

  assert.equal(result.allowed, false);
  assert.deepEqual(result.reasons, [
    "SESSION_DURATION_LIMIT",
    "CONCURRENCY_LIMIT",
    "MONTHLY_MINUTES_LIMIT",
  ]);
});

test("paid runtime must be explicitly enabled and remain under budget", () => {
  const policy = {
    ...DEFAULT_RUNTIME_POLICY,
    paidUsageEnabled: true,
    monthlyBudgetCents: 100,
    maxSessionMinutes: 30,
  };

  const allowed = evaluateRuntimeStart({
    requestedMinutes: 10,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 6,
    policy,
  });
  const blocked = evaluateRuntimeStart({
    requestedMinutes: 20,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 6,
    policy,
  });

  assert.equal(allowed.allowed, true);
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.reasons, ["BUDGET_LIMIT"]);

  const cumulativeBlocked = evaluateRuntimeStart({
    requestedMinutes: 5,
    activeSessions: 0,
    monthlyUsedMinutes: 10,
    monthlyUsedCents: 80,
    pricePerMinuteCents: 6,
    policy,
  });
  assert.equal(cumulativeBlocked.allowed, false);
  assert.deepEqual(cumulativeBlocked.reasons, ["BUDGET_LIMIT"]);
});

test("fails closed when the provider price is missing", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 1,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
  });

  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes("INVALID_PROVIDER_PRICE"));
  assert.equal(result.estimatedCostCents, null);
});
test("fails closed when monthly spend is missing", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 1,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    pricePerMinuteCents: 0,
  });

  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes("INVALID_MONTHLY_SPEND"));
  assert.equal(result.estimatedCostCents, null);
});
test("rejects invalid durations and provider prices", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: -1,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
    pricePerMinuteCents: Number.NaN,
  });

  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes("INVALID_DURATION"));
  assert.ok(result.reasons.includes("INVALID_PROVIDER_PRICE"));
  assert.equal(result.estimatedCostCents, null);
});

test("rejects an invalid or incomplete administrator policy", () => {
  const result = evaluateRuntimeStart({
    requestedMinutes: 1,
    activeSessions: 0,
    monthlyUsedMinutes: 0,
    monthlyUsedCents: 0,
    pricePerMinuteCents: 0,
    policy: {
      maxSessionMinutes: 0,
      maxConcurrentSessions: -1,
      maxMonthlyMinutes: Number.NaN,
      paidUsageEnabled: "false",
      monthlyBudgetCents: -1,
    },
  });

  assert.equal(result.allowed, false);
  assert.ok(result.reasons.includes("INVALID_POLICY_SESSION_LIMIT"));
  assert.ok(result.reasons.includes("INVALID_POLICY_CONCURRENCY_LIMIT"));
  assert.ok(result.reasons.includes("INVALID_POLICY_MONTHLY_MINUTES"));
  assert.ok(result.reasons.includes("INVALID_POLICY_PAID_USAGE_FLAG"));
  assert.ok(result.reasons.includes("INVALID_POLICY_BUDGET"));
  assert.equal(result.estimatedCostCents, null);
});
