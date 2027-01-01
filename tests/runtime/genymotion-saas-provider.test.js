import test from "node:test";
import assert from "node:assert/strict";

import { createGenymotionSaasProvider } from "../../src/lib/runtime/providers/genymotion-saas-provider.js";

const RECIPE_UUID = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";
const INSTANCE_UUID = "62ec330e-47d2-4a6b-939f-122718505329";

function fakeClient() {
  const calls = [];
  return {
    calls,
    startDisposableInstance: async (args) => {
      calls.push(["start", args]);
      return { uuid: INSTANCE_UUID, name: args.instanceName, state: "CREATING" };
    },
    getInstance: async (uuid) => {
      calls.push(["get", uuid]);
      return { uuid, state: "ONLINE", webrtc_url: "wss://wss.test/device", file_upload_url: "wss://wss.test/upload", recipe_uuid: RECIPE_UUID };
    },
    getPlayerConnection: async (uuid) => {
      calls.push(["stream", uuid]);
      return { instanceUuid: uuid, token: "scoped", webrtcAddress: "wss://wss.test/device", fileUploadUrl: "wss://wss.test/upload" };
    },
    stopDisposableInstance: async (uuid) => {
      calls.push(["stop", uuid]);
      return { uuid, state: "STOPPING" };
    },
  };
}

test("requires provider timeouts to prevent indefinite paid sessions", () => {
  assert.throws(
    () => createGenymotionSaasProvider({ client: fakeClient() }),
    { code: "TIMEOUT_CONFIGURATION_REQUIRED" },
  );
});

test("creates a disposable instance with a sanitized session name", async () => {
  const client = fakeClient();
  const provider = createGenymotionSaasProvider({
    client,
    providerTimeouts: { global: 300, inactivity: 300 },
  });

  const result = await provider.createSession({
    recipeUuid: RECIPE_UUID,
    sessionId: "session-123?/with unsafe chars",
  });

  assert.equal(result.providerSessionId, INSTANCE_UUID);
  assert.match(client.calls[0][1].instanceName, /^apphub-session-123withunsafechars$/);
  assert.deepEqual(client.calls[0][1].timeouts, { global: 300, inactivity: 300 });
});

test("exposes only the instance-scoped browser player credentials", async () => {
  const provider = createGenymotionSaasProvider({
    client: fakeClient(),
    providerTimeouts: { global: 300 },
  });
  const connection = await provider.getStreamConnection(INSTANCE_UUID);

  assert.equal(connection.token, "scoped");
  assert.equal(connection.instanceUuid, INSTANCE_UUID);
  assert.equal(JSON.stringify(connection).includes("master"), false);
});

test("does not pretend APK install succeeded without a device bridge", async () => {
  const provider = createGenymotionSaasProvider({
    client: fakeClient(),
    providerTimeouts: { global: 300 },
  });
  await assert.rejects(
    () => provider.installApk({ providerSessionId: INSTANCE_UUID, file: {} }),
    { code: "INSTALL_REQUIRES_DEVICE_BRIDGE" },
  );
});

test("delegates install and launch only to explicitly configured bridges", async () => {
  const bridgeCalls = [];
  const provider = createGenymotionSaasProvider({
    client: fakeClient(),
    providerTimeouts: { global: 300 },
    installer: async (args) => { bridgeCalls.push(["install", args]); return { installed: true }; },
    launcher: async (args) => { bridgeCalls.push(["launch", args]); return { launched: true }; },
  });

  await provider.installApk({
    providerSessionId: INSTANCE_UUID,
    packageName: "com.example.demo",
    signedApkUrl: "https://files.base44.com/private/app.apk?signature=temporary",
  });
  await provider.launchApp({ providerSessionId: INSTANCE_UUID, packageName: "com.example.demo" });
  assert.equal(bridgeCalls.length, 2);
  assert.deepEqual(bridgeCalls[0][1], {
    providerSessionId: INSTANCE_UUID,
    packageName: "com.example.demo",
    signedApkUrl: "https://files.base44.com/private/app.apk?signature=temporary",
  });
});

test("does not advertise snapshot capability without the external CLI adapter", () => {
  const provider = createGenymotionSaasProvider({
    client: fakeClient(),
    providerTimeouts: { global: 300 },
  });
  assert.equal("saveSessionState" in provider, false);
});

test("delegates save only through the injected verified CLI adapter", async () => {
  const snapshots = [];
  const provider = createGenymotionSaasProvider({
    client: fakeClient(),
    providerTimeouts: { global: 300 },
    snapshotAdapter: {
      saveSessionState: async (input) => {
        snapshots.push(input);
        return { saved: true, recipeUuid: RECIPE_UUID, instanceStopped: true };
      },
    },
  });
  const result = await provider.saveSessionState(INSTANCE_UUID, {
    newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  });
  assert.equal(result.recipeUuid, RECIPE_UUID);
  assert.deepEqual(snapshots[0], {
    providerSessionId: INSTANCE_UUID,
    newRecipeName: "AppHub backup",
    newOsImageName: "AppHub image",
  });
});

test("restores a verified recipe by starting a fresh disposable instance", async () => {
  const client = fakeClient();
  const provider = createGenymotionSaasProvider({
    client, providerTimeouts: { global: 300 },
  });
  const restored = await provider.restoreSessionState({
    recipeUuid: RECIPE_UUID, sessionId: "restore-123",
  });
  assert.equal(restored.providerSessionId, INSTANCE_UUID);
  assert.equal(client.calls.some((call) => call[0] === "start"), true);
});
test("stops a remote session through the disposable instance endpoint", async () => {
  const client = fakeClient();
  const provider = createGenymotionSaasProvider({
    client,
    providerTimeouts: { global: 300 },
  });
  const result = await provider.stopSession(INSTANCE_UUID);

  assert.equal(result.state, "STOPPING");
  assert.deepEqual(client.calls[0], ["stop", INSTANCE_UUID]);
});