import { evaluateRuntimeStart } from "../usage-policy.js";

export const RUNTIME_USAGE_LIMITS = Object.freeze({
  maxSessionMinutes: 5,
  maxConcurrentSessions: 1,
  maxMonthlyMinutes: 30,
  maxUsageRecords: 500,
});

const TERMINAL_SESSION_STATES = new Set(["stopped", "failed", "expired"]);

function readFiniteNumber(readSecret, name, { integer = false, minimum = 0, maximum = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = readSecret(name);
  if (typeof raw !== "string" || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw.trim())) return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < minimum || value > maximum || (integer && !Number.isInteger(value))) return null;
  return value;
}

function readFlag(readSecret, name, fallback = false) {
  const raw = readSecret(name);
  if (raw === undefined || raw === null || raw === "") return fallback;
  return raw === "true";
}

/**
 * Reads only server-side secrets. Missing provider credentials disable all
 * provider actions. Paid usage remains disabled unless an administrator
 * explicitly enables it and sets a positive monthly budget.
 */
export function readRuntimePersistenceConfig(readSecret) {
  if (typeof readSecret !== "function") throw new TypeError("A server secret reader is required.");

  const apiToken = readSecret("GENYMOTION_API_TOKEN");
  const runnerUrl = readSecret("GENYMOTION_BACKUP_RUNNER_URL");
  const runnerToken = readSecret("GENYMOTION_BACKUP_RUNNER_TOKEN");
  const pricePerMinuteCents = readFiniteNumber(readSecret, "GENYMOTION_PRICE_PER_MINUTE_CENTS", {
    minimum: 0,
    maximum: 100000,
  });
  const monthlyBudgetCents = readFiniteNumber(readSecret, "RUNTIME_MONTHLY_BUDGET_CENTS", {
    minimum: 0,
    maximum: 100000000,
  }) ?? 0;

  const missingProviderSecrets = [];
  if (typeof apiToken !== "string" || !apiToken.trim()) missingProviderSecrets.push("GENYMOTION_API_TOKEN");
  if (typeof runnerUrl !== "string" || !runnerUrl.trim()) missingProviderSecrets.push("GENYMOTION_BACKUP_RUNNER_URL");
  if (typeof runnerToken !== "string" || runnerToken.length < 32) missingProviderSecrets.push("GENYMOTION_BACKUP_RUNNER_TOKEN");

  let secureRunnerUrl = false;
  if (typeof runnerUrl === "string" && runnerUrl.trim()) {
    try {
      const parsed = new URL(runnerUrl);
      secureRunnerUrl = parsed.protocol === "https:" && Boolean(parsed.hostname);
    } catch {
      secureRunnerUrl = false;
    }
  }
  if (!secureRunnerUrl && !missingProviderSecrets.includes("GENYMOTION_BACKUP_RUNNER_URL")) {
    missingProviderSecrets.push("GENYMOTION_BACKUP_RUNNER_URL");
  }

  const paidUsageEnabled = readFlag(readSecret, "RUNTIME_PAID_USAGE_ENABLED", false);
  const providerReady = missingProviderSecrets.length === 0;
  const usagePriceReady = pricePerMinuteCents !== null;
  const usageBudgetReady = monthlyBudgetCents > 0;
  const restoreUsageAllowed = usagePriceReady
    && (pricePerMinuteCents === 0 || (paidUsageEnabled && usageBudgetReady));

  return Object.freeze({
    providerReady,
    missingProviderSecrets: Object.freeze(missingProviderSecrets),
    usagePriceReady,
    paidUsageEnabled,
    monthlyBudgetCents,
    restoreUsageAllowed,
    pricePerMinuteCents,
    apiToken: providerReady ? apiToken : null,
    runnerUrl: providerReady ? runnerUrl : null,
    runnerToken: providerReady ? runnerToken : null,
    providerTimeouts: Object.freeze({ global: 300, inactivity: 300 }),
    policy: Object.freeze({
      ...RUNTIME_USAGE_LIMITS,
      paidUsageEnabled,
      monthlyBudgetCents,
    }),
  });
}

/**
 * Computes usage only from server-owned session rows. Reaching the query cap
 * or finding malformed accounting data blocks a new paid restore rather than
 * undercounting usage.
 */
export function summarizeMonthlyRuntimeUsage(records, now = new Date()) {
  if (!Array.isArray(records)) {
    return { allowed: false, reasonCode: "USAGE_HISTORY_UNAVAILABLE" };
  }
  if (records.length >= RUNTIME_USAGE_LIMITS.maxUsageRecords + 1) {
    return { allowed: false, reasonCode: "USAGE_HISTORY_LIMIT_REACHED" };
  }

  const current = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(current.getTime())) {
    return { allowed: false, reasonCode: "INVALID_USAGE_PERIOD" };
  }
  const monthStart = Date.UTC(current.getUTCFullYear(), current.getUTCMonth(), 1);
  const nextMonthStart = Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + 1, 1);

  let monthlyUsedMinutes = 0;
  let monthlyUsedCents = 0;
  let activeSessions = 0;

  for (const record of records) {
    if (!record || typeof record !== "object") {
      return { allowed: false, reasonCode: "INVALID_USAGE_RECORD" };
    }
    const createdAt = new Date(record.created_date || record.created_at || record.started_at || "");
    if (Number.isNaN(createdAt.getTime())) {
      return { allowed: false, reasonCode: "USAGE_RECORD_DATE_MISSING" };
    }
    const minutes = record.reserved_minutes ?? 0;
    const cents = record.estimated_cost_cents ?? 0;
    if (!Number.isFinite(minutes) || minutes < 0 || !Number.isFinite(cents) || cents < 0) {
      return { allowed: false, reasonCode: "USAGE_RECORD_INVALID" };
    }

    if (!TERMINAL_SESSION_STATES.has(record.state)) activeSessions += 1;
    const timestamp = createdAt.getTime();
    if (timestamp >= monthStart && timestamp < nextMonthStart) {
      monthlyUsedMinutes += minutes;
      monthlyUsedCents += cents;
    }
  }

  return {
    allowed: true,
    monthlyUsedMinutes,
    monthlyUsedCents,
    activeSessions,
  };
}

/** Server-only restore reservation; caller never supplies price or spend totals. */
export function evaluateTrustedRuntimeRestore({ records, requestedMinutes, config, now = new Date() } = {}) {
  if (!config?.providerReady) {
    return { allowed: false, reasons: ["PROVIDER_NOT_CONFIGURED"], estimatedCostCents: null };
  }
  if (!config.usagePriceReady || !Number.isFinite(config.pricePerMinuteCents)) {
    return { allowed: false, reasons: ["PROVIDER_PRICE_NOT_CONFIGURED"], estimatedCostCents: null };
  }
  if (!config.restoreUsageAllowed) {
    return { allowed: false, reasons: ["PAID_USAGE_NOT_AUTHORIZED"], estimatedCostCents: null };
  }

  const usage = summarizeMonthlyRuntimeUsage(records, now);
  if (!usage.allowed) {
    return { allowed: false, reasons: [usage.reasonCode], estimatedCostCents: null };
  }

  const decision = evaluateRuntimeStart({
    requestedMinutes,
    activeSessions: usage.activeSessions,
    monthlyUsedMinutes: usage.monthlyUsedMinutes,
    monthlyUsedCents: usage.monthlyUsedCents,
    pricePerMinuteCents: config.pricePerMinuteCents,
    policy: config.policy,
  });

  return { ...decision, usage };
}
