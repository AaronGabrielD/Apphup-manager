export const REQUIRED_RUNTIME_PROVIDER_METHODS = Object.freeze([
  "createSession",
  "getSession",
  "installApk",
  "launchApp",
  "getStreamConnection",
  "stopSession",
]);

export const OPTIONAL_RUNTIME_PROVIDER_METHODS = Object.freeze([
  "saveSessionState",
  "restoreSessionState",
  "deleteSession",
]);

/**
 * Checks an adapter without invoking it or contacting a real provider.
 * Optional methods advertise capabilities; their absence must never be
 * interpreted as successful persistence.
 */
export function inspectRuntimeProvider(provider) {
  const missingMethods = REQUIRED_RUNTIME_PROVIDER_METHODS.filter(
    (method) => typeof provider?.[method] !== "function",
  );

  const hasIdentity =
    typeof provider?.id === "string" &&
    provider.id.trim().length > 0;

  return {
    valid: hasIdentity && missingMethods.length === 0,
    missingIdentity: !hasIdentity,
    missingMethods,
    capabilities: {
      canSaveState: typeof provider?.saveSessionState === "function",
      canRestoreState: typeof provider?.restoreSessionState === "function",
      canDeleteSession: typeof provider?.deleteSession === "function",
    },
  };
}

export function assertRuntimeProvider(provider) {
  const report = inspectRuntimeProvider(provider);
  if (report.valid) return provider;

  const missing = [
    ...(report.missingIdentity ? ["id"] : []),
    ...report.missingMethods,
  ];
  const error = new TypeError(
    `Invalid runtime provider adapter. Missing: ${missing.join(", ")}`,
  );
  error.code = "INVALID_RUNTIME_PROVIDER";
  error.missing = missing;
  throw error;
}
