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
  pricePerMinuteCents = 0,
  policy = DEFAULT_RUNTIME_POLICY,
}) {
  const reasons = [];

  if (!Number.isFinite(requestedMinutes) || requestedMinutes <= 0) {
    reasons.push("INVALID_DURATION");
  }

  if (!Number.isFinite(activeSessions) || activeSessions < 0) {
    reasons.push("INVALID_ACTIVE_SESSION_COUNT");
  }

  if (!Number.isFinite(monthlyUsedMinutes) || monthlyUsedMinutes < 0) {
    reasons.push("INVALID_MONTHLY_USAGE");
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

  if (estimatedCostCents > policy.monthlyBudgetCents) {
    reasons.push("BUDGET_LIMIT");
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    estimatedCostCents,
  };
}
