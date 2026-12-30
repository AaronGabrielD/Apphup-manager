import test from "node:test";
import assert from "node:assert/strict";

import {
  assertRuntimeProvider,
  inspectRuntimeProvider,
} from "../../src/lib/runtime/provider-contract.js";

function createProvider(overrides = {}) {
  return {
    id: "test-provider",
    createSession: async () => ({}),
    getSession: async () => ({}),
    installApk: async () => ({}),
    launchApp: async () => ({}),
    getStreamConnection: async () => ({}),
    stopSession: async () => ({}),
    ...overrides,
  };
}

test("accepts an adapter with all required operations", () => {
  const provider = createProvider();
  const report = inspectRuntimeProvider(provider);

  assert.equal(report.valid, true);
  assert.deepEqual(report.missingMethods, []);
  assert.equal(assertRuntimeProvider(provider), provider);
});

test("rejects a provider with missing required operations", () => {
  const provider = createProvider({ launchApp: undefined });
  const report = inspectRuntimeProvider(provider);

  assert.equal(report.valid, false);
  assert.deepEqual(report.missingMethods, ["launchApp"]);
  assert.throws(
    () => assertRuntimeProvider(provider),
    { code: "INVALID_RUNTIME_PROVIDER" },
  );
});

test("reports persistence capabilities explicitly", () => {
  const provider = createProvider({
    saveSessionState: async () => ({}),
  });
  const report = inspectRuntimeProvider(provider);

  assert.equal(report.capabilities.canSaveState, true);
  assert.equal(report.capabilities.canRestoreState, false);
  assert.equal(report.capabilities.canDeleteSession, false);
});
