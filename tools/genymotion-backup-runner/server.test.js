import test from "node:test";
import assert from "node:assert/strict";
import { createGenymotionBackupRunnerServer } from "./server.js";

async function withServer(options, run) {
  const server = createGenymotionBackupRunnerServer(options);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  try { await run("http://127.0.0.1:" + address.port); }
  finally { await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}

const TOKEN = "a".repeat(48);
const BODY = { instanceUuid: "62ec330e-47d2-4a6b-939f-122718505329", recipeName: "AppHub backup", osImageName: "AppHub image" };

test("requires a strong runner token", () => {
  assert.throws(() => createGenymotionBackupRunnerServer({ token: "weak" }), { code: "RUNNER_TOKEN_REQUIRED" });
});

test("health endpoint is available without revealing configuration", async () => {
  await withServer({ token: TOKEN }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/healthz");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, service: "apphub-genymotion-backup-runner" });
  });
});

test("rejects missing or invalid bearer tokens", async () => {
  await withServer({ token: TOKEN, execute: async () => { throw new Error("must not run"); } }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/saveas", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(BODY),
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "UNAUTHORIZED" });
  });
});

test("only executes the fixed gmsaas saveas argument vector", async () => {
  let invocation;
  await withServer({
    token: TOKEN,
    execute: async (...args) => {
      invocation = args;
      return { exitCode: 0, stdout: JSON.stringify({
        instance_uuid: BODY.instanceUuid, recipe_name: BODY.recipeName,
        osimage_name: BODY.osImageName, exit_code: 0, exit_code_desc: "NO_ERROR",
      }) };
    },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/saveas", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify(BODY),
    });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.equal(payload.payload.instance_uuid, BODY.instanceUuid);
  });
  assert.deepEqual(invocation, ["gmsaas", [
    "--format", "json", "instances", "saveas", BODY.instanceUuid,
    "--osimage-name", BODY.osImageName, "--recipe-name", BODY.recipeName,
  ], 180000]);
});

test("rejects shell injection attempts and never calls the executor", async () => {
  let invoked = false;
  await withServer({ token: TOKEN, execute: async () => { invoked = true; return {}; } }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/saveas", {
      method: "POST", headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ ...BODY, recipeName: "backup && whoami" }),
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "INVALID_BACKUP_REQUEST");
  });
  assert.equal(invoked, false);
});

test("serializes concurrent device snapshots", async () => {
  let release;
  let markEntered;
  let calls = 0;
  const blocked = new Promise((resolve) => { release = resolve; });
  const entered = new Promise((resolve) => { markEntered = resolve; });
  await withServer({
    token: TOKEN,
    execute: async () => {
      calls += 1;
      markEntered();
      await blocked;
      return { exitCode: 0, stdout: JSON.stringify({
        instance_uuid: BODY.instanceUuid, recipe_name: BODY.recipeName, osimage_name: BODY.osImageName, exit_code: 0,
      }) };
    },
  }, async (baseUrl) => {
    const first = fetch(baseUrl + "/v1/instances/saveas", {
      method: "POST", headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" }, body: JSON.stringify(BODY),
    });
    await entered;
    const second = await fetch(baseUrl + "/v1/instances/saveas", {
      method: "POST", headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" }, body: JSON.stringify(BODY),
    });
    assert.equal(second.status, 409);
    release();
    assert.equal((await first).status, 200);
  });
  assert.equal(calls, 1);
});
