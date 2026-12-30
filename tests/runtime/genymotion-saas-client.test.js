import test from "node:test";
import assert from "node:assert/strict";

import {
  createGenymotionSaasClient,
  GenymotionApiError,
} from "../../src/lib/runtime/providers/genymotion-saas-client.js";

const RECIPE_UUID = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";
const INSTANCE_UUID = "62ec330e-47d2-4a6b-939f-122718505329";
const TIMEOUTS = { global: 300, inactivity: 300 };

function response(status, payload) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

function makeClient(handler) {
  const calls = [];
  const client = createGenymotionSaasClient({
    apiToken: "test-server-secret",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { client, calls };
}

test("rejects missing API token and insecure API URLs", () => {
  assert.throws(() => createGenymotionSaasClient(), TypeError);
  assert.throws(
    () => createGenymotionSaasClient({
      apiToken: "test",
      apiBaseUrl: "http://api.example.test",
      fetchImpl: async () => response(200, {}),
    }),
    { code: "INVALID_PROVIDER_CONFIGURATION" },
  );
});

test("starts a disposable instance with explicit timeouts", async () => {
  const { client, calls } = makeClient(() => response(201, { uuid: INSTANCE_UUID, state: "CREATING" }));
  const result = await client.startDisposableInstance({
    recipeUuid: RECIPE_UUID,
    instanceName: "apphub-session-1",
    timeouts: TIMEOUTS,
  });

  assert.equal(result.uuid, INSTANCE_UUID);
  assert.equal(calls[0].url, `https://api.geny.io/cloud/v1/recipes/${RECIPE_UUID}/start-disposable`);
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["x-api-token"], "test-server-secret");
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    instance_name: "apphub-session-1",
    rename_on_conflict: true,
    timeouts: TIMEOUTS,
  });
});

test("refuses to start a device without explicit timeout settings", async () => {
  const { client, calls } = makeClient(() => response(201, { uuid: INSTANCE_UUID }));
  await assert.rejects(
    () => client.startDisposableInstance({
      recipeUuid: RECIPE_UUID,
      instanceName: "unsafe-session",
    }),
    { code: "TIMEOUT_CONFIGURATION_REQUIRED" },
  );
  assert.equal(calls.length, 0);
});

test("gets a per-instance access token and secure player endpoints", async () => {
  const { client, calls } = makeClient((url) => {
    if (url.endsWith(`/instances/${INSTANCE_UUID}`)) {
      return response(200, {
        uuid: INSTANCE_UUID,
        state: "ONLINE",
        webrtc_url: "wss://streamer.example.test/device",
        file_upload_url: "wss://streamer.example.test/upload",
      });
    }
    if (url.endsWith("/instances/access-token")) {
      return response(200, { access_token: "scoped-player-token" });
    }
    return response(404, {});
  });

  const connection = await client.getPlayerConnection(INSTANCE_UUID);

  assert.equal(connection.token, "scoped-player-token");
  assert.equal(connection.webrtcAddress, "wss://streamer.example.test/device");
  assert.equal(connection.fileUploadUrl, "wss://streamer.example.test/upload");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].init.headers["x-api-token"], "test-server-secret");
});

test("does not return a player connection before the instance is online", async () => {
  const { client } = makeClient((url) => {
    if (url.endsWith(`/instances/${INSTANCE_UUID}`)) {
      return response(200, { uuid: INSTANCE_UUID, state: "CREATING" });
    }
    return response(200, { access_token: "scoped-token" });
  });

  await assert.rejects(
    () => client.getPlayerConnection(INSTANCE_UUID),
    { code: "INSTANCE_NOT_READY" },
  );
});

test("rejects non-secure WebRTC and file upload endpoints", async () => {
  const { client } = makeClient((url) => {
    if (url.endsWith(`/instances/${INSTANCE_UUID}`)) {
      return response(200, {
        uuid: INSTANCE_UUID,
        state: "ONLINE",
        webrtc_url: "ws://not-secure.example.test",
        file_upload_url: "wss://streamer.example.test/upload",
      });
    }
    return response(200, { access_token: "scoped-token" });
  });

  await assert.rejects(
    () => client.getPlayerConnection(INSTANCE_UUID),
    { code: "PROVIDER_INVALID_RESPONSE" },
  );
});

test("saves a running instance as a new recipe and OS image", async () => {
  const { client, calls } = makeClient(() => response(204, null));
  const result = await client.saveInstance(INSTANCE_UUID, {
    action: "SAVE_AS",
    newRecipeName: "AppHub test recipe",
    newOsImageName: "AppHub test image",
  });

  assert.equal(result.saved, true);
  assert.equal(result.requiresRecipeRefresh, true);
  assert.equal(calls[0].url, `https://api.geny.io/cloud/v1/instances/${INSTANCE_UUID}/save`);
  assert.deepEqual(JSON.parse(calls[0].init.body), {
    action: "SAVE_AS",
    new_recipe_name: "AppHub test recipe",
    new_os_image_name: "AppHub test image",
  });
});

test("rejects SAVE_AS without names before calling the provider", async () => {
  const { client, calls } = makeClient(() => response(204, null));
  await assert.rejects(
    () => client.saveInstance(INSTANCE_UUID, { action: "SAVE_AS" }),
    { code: "INVALID_PROVIDER_INPUT" },
  );
  assert.equal(calls.length, 0);
});

test("stops the disposable instance", async () => {
  const { client, calls } = makeClient(() => response(200, { uuid: INSTANCE_UUID, state: "STOPPING" }));
  const result = await client.stopDisposableInstance(INSTANCE_UUID);

  assert.equal(result.state, "STOPPING");
  assert.equal(calls[0].url, `https://api.geny.io/cloud/v1/instances/${INSTANCE_UUID}/stop-disposable`);
  assert.deepEqual(JSON.parse(calls[0].init.body), {});
});

test("maps API failures without leaking the provider response", async () => {
  const { client } = makeClient(() =>
    response(403, { message: "internal billing id=secret-account" }),
  );

  await assert.rejects(
    () => client.getInstance(INSTANCE_UUID),
    (error) => {
      assert.ok(error instanceof GenymotionApiError);
      assert.equal(error.code, "PROVIDER_AUTH");
      assert.equal(error.message.includes("secret-account"), false);
      assert.equal(error.status, 403);
      return true;
    },
  );
});

test("validates UUID input before making network requests", async () => {
  const { client, calls } = makeClient(() => response(200, {}));

  await assert.rejects(
    () => client.getInstance("not-a-uuid"),
    { code: "INVALID_PROVIDER_INPUT" },
  );
  assert.equal(calls.length, 0);
});

test("does not leak the master API token in player configuration", async () => {
  const { client } = makeClient((url) => {
    if (url.endsWith(`/instances/${INSTANCE_UUID}`)) {
      return response(200, {
        uuid: INSTANCE_UUID,
        state: "ONLINE",
        webrtc_url: "wss://streamer.example.test/device",
        file_upload_url: "wss://streamer.example.test/upload",
      });
    }
    return response(200, { access_token: "instance-scoped-token" });
  });

  const connection = await client.getPlayerConnection(INSTANCE_UUID);
  assert.equal(JSON.stringify(connection).includes("test-server-secret"), false);
});

test("lists paginated ARM64 recipes through the supported Genymotion v3 API", async () => {
  const { client, calls } = makeClient(() => response(200, {
    count: 1,
    results: [{ uuid: RECIPE_UUID, status: "ready", name: "Android ARM64" }],
  }));

  const result = await client.listRecipes({ search: "Android 15", page: 2, pageSize: 20 });

  const url = new URL(calls[0].url);
  assert.equal(url.pathname, "/cloud/v3/recipes/");
  assert.equal(url.searchParams.get("source"), "all");
  assert.equal(url.searchParams.get("arch"), "arm64");
  assert.equal(url.searchParams.get("search"), "Android 15");
  assert.equal(url.searchParams.get("page"), "2");
  assert.equal(url.searchParams.get("page_size"), "20");
  assert.equal(result.results[0].uuid, RECIPE_UUID);
});

test("rejects unsupported emulator architecture before contacting Genymotion", async () => {
  const { client, calls } = makeClient(() => response(200, { count: 0, results: [] }));
  await assert.rejects(
    () => client.listRecipes({ arch: "x86_64" }),
    { code: "UNSUPPORTED_DEVICE_ARCHITECTURE" },
  );
  assert.equal(calls.length, 0);
});
