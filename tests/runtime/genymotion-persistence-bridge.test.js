import test from "node:test";
import assert from "node:assert/strict";
import { createGenymotionPersistenceBridge } from "../../src/lib/runtime/providers/genymotion-persistence-bridge.server.js";

const UUID = "62ec330e-47d2-4a6b-939f-122718505329";
const TOKEN = "x".repeat(48);

test("composes the REST provider, HTTPS runner and CLI snapshot adapter", async () => {
  const calls = [];
  const bridge = createGenymotionPersistenceBridge({
    apiToken: "genymotion-api-token",
    runnerUrl: "https://runner.example.net",
    runnerToken: TOKEN,
    providerTimeouts: { global: 300, inactivity: 300 },
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith("/v1/instances/saveas")) {
        return new Response(JSON.stringify({ exitCode: 0, payload: {
          instance_uuid: UUID, recipe_name: "AppHub backup", osimage_name: "AppHub image", exit_code: 0,
        } }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.endsWith("/v1/instances/install-apk")) {
        return new Response(JSON.stringify({ installed: true, packageName: "com.example.demo", apkSizeBytes: 1234 }), {
          status: 200, headers: { "content-type": "application/json" },
        });
      }
      if (url.endsWith("/v1/instances/launch-app")) {
        return new Response(JSON.stringify({ launched: true, packageName: "com.example.demo" }), {
          status: 200, headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/v3/recipes/")) {
        return new Response(JSON.stringify({ results: [{
          uuid: "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59", name: "AppHub backup",
        }] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected request");
    },
  });

  const result = await bridge.provider.saveSessionState(UUID, {
    newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  });
  assert.equal(result.saved, true);
  assert.equal(result.recipeUuid, "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59");
  assert.equal(result.instanceStopped, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, "https://runner.example.net/v1/instances/saveas");
  assert.equal(calls[1].url.includes("/v3/recipes/"), true);
  assert.equal(calls[1].init.headers["x-api-token"], "genymotion-api-token");

  const installed = await bridge.provider.installApk({
    providerSessionId: UUID,
    packageName: "com.example.demo",
    signedApkUrl: "https://files.base44.com/private/app.apk?signature=temporary",
  });
  const launched = await bridge.provider.launchApp({
    providerSessionId: UUID,
    packageName: "com.example.demo",
  });
  assert.equal(installed.installed, true);
  assert.equal(launched.launched, true);
  assert.equal(calls[2].url, "https://runner.example.net/v1/instances/install-apk");
  assert.equal(calls[3].url, "https://runner.example.net/v1/instances/launch-app");
});

test("rejects missing bridge credentials and explicit provider timeouts", () => {
  assert.throws(() => createGenymotionPersistenceBridge({
    runnerUrl: "https://runner.example.net", runnerToken: TOKEN,
    providerTimeouts: { global: 300 },
  }));
  assert.throws(() => createGenymotionPersistenceBridge({
    apiToken: "token", runnerUrl: "https://runner.example.net", runnerToken: TOKEN,
  }), { code: "TIMEOUT_CONFIGURATION_REQUIRED" });
});