export const DEFAULT_RUNTIME_POLICY = Object.freeze({
  maxSessionMinutes: 5,
  maxConcurrentSessions: 1,
  maxMonthlyMinutes: 30,
  paidUsageEnabled: false,
  monthlyBudgetCents: 0,
});

function isFiniteNonNegative(value) {
  return Number.isFinite(value) && value >= 0;
}

function validatePolicy(policy) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    return ["INVALID_POLICY"];
  }

  const reasons = [];
  if (!Number.isFinite(policy.maxSessionMinutes) || policy.maxSessionMinutes <= 0) {
    reasons.push("INVALID_POLICY_SESSION_LIMIT");
  }
  if (!Number.isInteger(policy.maxConcurrentSessions) || policy.maxConcurrentSessions <= 0) {
    reasons.push("INVALID_POLICY_CONCURRENCY_LIMIT");
  }
  if (!isFiniteNonNegative(policy.maxMonthlyMinutes)) {
    reasons.push("INVALID_POLICY_MONTHLY_MINUTES");
  }
  if (!isFiniteNonNegative(policy.monthlyBudgetCents)) {
    reasons.push("INVALID_POLICY_BUDGET");
  }
  if (typeof policy.paidUsageEnabled !== "boolean") {
    reasons.push("INVALID_POLICY_PAID_USAGE_FLAG");
  }
  return reasons;
}

export function estimateRuntimeCostCents(minutes, pricePerMinuteCents) {
  if (!isFiniteNonNegative(minutes) || !isFiniteNonNegative(pricePerMinuteCents)) {
    throw new TypeError("Runtime minutes and price must be finite non-negative numbers.");
  }

  return Math.ceil(minutes * pricePerMinuteCents);
}

/**
 * Pure policy check. It intentionally does not start a provider session.
 * The caller must pass server-trusted usage counts and billing configuration.
 */
export function evaluateRuntimeStart({
  requestedMinutes,
  activeSessions,
  monthlyUsedMinutes,
  monthlyUsedCents,
  pricePerMinuteCents,
  policy = DEFAULT_RUNTIME_POLICY,
}) {
  const reasons = validatePolicy(policy);

  if (!Number.isFinite(requestedMinutes) || requestedMinutes <= 0) {
    reasons.push("INVALID_DURATION");
  }

  if (!Number.isInteger(activeSessions) || activeSessions < 0) {
    reasons.push("INVALID_ACTIVE_SESSION_COUNT");
  }

  if (!isFiniteNonNegative(monthlyUsedMinutes)) {
    reasons.push("INVALID_MONTHLY_USAGE");
  }

  if (!isFiniteNonNegative(monthlyUsedCents)) {
    reasons.push("INVALID_MONTHLY_SPEND");
  }

  if (!isFiniteNonNegative(pricePerMinuteCents)) {
    reasons.push("INVALID_PROVIDER_PRICE");
  }

  if (reasons.length > 0) {
    return { allowed: false, reasons, estimatedCostCents: null };
  }

  if (requestedMinutes > policy.maxSessionMinutes) {
    reasons.push("SESSION_DURATION_LIMIT");
  }

  if (activeSessions >= policy.maxConcurrentSessions) {
    reasons.push("CONCURRENCY_LIMIT");
  }

  if (monthlyUsedMinutes + requestedMinutes > policy.maxMonthlyMinutes) {
    reasons.push("MONTHLY_MINUTES_LIMIT");
  }

  const estimatedCostCents = estimateRuntimeCostCents(
    requestedMinutes,
    pricePerMinuteCents,
  );

  if (!policy.paidUsageEnabled && estimatedCostCents > 0) {
    reasons.push("PAID_USAGE_DISABLED");
  }

  if (monthlyUsedCents + estimatedCostCents > policy.monthlyBudgetCents) {
    reasons.push("BUDGET_LIMIT");
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    estimatedCostCents,
  };
}
