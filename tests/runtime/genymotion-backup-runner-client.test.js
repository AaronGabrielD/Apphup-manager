import test from "node:test";
import assert from "node:assert/strict";
import { createGenymotionBackupRunnerClient } from "../../src/lib/runtime/providers/genymotion-backup-runner-client.js";

const UUID = "62ec330e-47d2-4a6b-939f-122718505329";
const TOKEN = "t".repeat(48);
const ARGS = ["--format", "json", "instances", "saveas", UUID, "--osimage-name", "AppHub image", "--recipe-name", "AppHub backup"];

test("calls only the HTTPS runner endpoint using the exact saveas arguments", async () => {
  let request;
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net", token: TOKEN,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ exitCode: 0, payload: {
        instance_uuid: UUID, recipe_name: "AppHub backup", osimage_name: "AppHub image", exit_code: 0,
      } }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const result = await client.execute({ command: "gmsaas", args: ARGS, timeoutMs: 120000 });
  assert.equal(request.url, "https://owner-runner.example.net/v1/instances/saveas");
  assert.equal(request.init.method, "POST");
  assert.equal(request.init.headers.authorization, "Bearer " + TOKEN);
  assert.deepEqual(JSON.parse(request.init.body), {
    instanceUuid: UUID, recipeName: "AppHub backup", osImageName: "AppHub image",
  });
  assert.equal(request.init.redirect, "error");
  assert.equal(request.init.cache, "no-store");
  assert.equal(result.payload.instance_uuid, UUID);
});

test("rejects insecure or malformed runner URLs and secrets", () => {
  assert.throws(() => createGenymotionBackupRunnerClient({ url: "http://runner.example.net", token: TOKEN }), { code: "INVALID_BACKUP_RUNNER_URL" });
  assert.throws(() => createGenymotionBackupRunnerClient({ url: "https://user:pass@runner.example.net", token: TOKEN }), { code: "INVALID_BACKUP_RUNNER_URL" });
  assert.throws(() => createGenymotionBackupRunnerClient({ url: "https://localhost", token: TOKEN }), { code: "INVALID_BACKUP_RUNNER_URL" });
  assert.throws(() => createGenymotionBackupRunnerClient({ url: "https://runner.example.net", token: "weak" }), { code: "BACKUP_RUNNER_TOKEN_REQUIRED" });
});

test("refuses arbitrary executable names and argument vectors", async () => {
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net", token: TOKEN, fetchImpl: async () => { throw new Error("must not fetch"); },
  });
  await assert.rejects(() => client.execute({ command: "powershell", args: ARGS }), { code: "INVALID_BACKUP_RUNNER_COMMAND" });
  await assert.rejects(() => client.execute({ command: "gmsaas", args: [...ARGS, "; whoami"] }), { code: "INVALID_BACKUP_RUNNER_COMMAND" });
});

test("maps unavailable runner and non-success HTTP status to safe codes", async () => {
  const unavailable = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net", token: TOKEN, fetchImpl: async () => { throw new Error("private details"); },
  });
  await assert.rejects(() => unavailable.execute({ command: "gmsaas", args: ARGS }), { code: "BACKUP_RUNNER_UNAVAILABLE" });
  const unauthorized = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net", token: TOKEN,
    fetchImpl: async () => new Response(JSON.stringify({ error: "UNAUTHORIZED" }), { status: 401 }),
  });
  await assert.rejects(() => unauthorized.execute({ command: "gmsaas", args: ARGS }), { code: "BACKUP_RUNNER_UNAUTHORIZED" });
});

test("requests private APK installation and verifies the runner result", async () => {
  let request;
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net",
    token: TOKEN,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({
        installed: true,
        packageName: "com.example.demo",
        apkSizeBytes: 12345,
      }), { status: 200, headers: { "content-type": "application/json" } });
    },
  });
  const result = await client.installApk({
    instanceUuid: UUID,
    packageName: "com.example.demo",
    signedApkUrl: "https://files.base44.com/private/apk?signature=short-lived",
  });
  assert.equal(request.url, "https://owner-runner.example.net/v1/instances/install-apk");
  assert.equal(request.init.headers.authorization, "Bearer " + TOKEN);
  assert.deepEqual(JSON.parse(request.init.body), {
    instanceUuid: UUID,
    packageName: "com.example.demo",
    signedApkUrl: "https://files.base44.com/private/apk?signature=short-lived",
  });
  assert.equal(result.installed, true);
  assert.equal(result.apkSizeBytes, 12345);
});

test("requests application launch only for a validated instance and package", async () => {
  let request;
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net",
    token: TOKEN,
    fetchImpl: async (url, init) => {
      request = { url, init };
      return new Response(JSON.stringify({ launched: true, packageName: "com.example.demo" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const result = await client.launchApp({ instanceUuid: UUID, packageName: "com.example.demo" });
  assert.equal(request.url, "https://owner-runner.example.net/v1/instances/launch-app");
  assert.deepEqual(JSON.parse(request.init.body), { instanceUuid: UUID, packageName: "com.example.demo" });
  assert.deepEqual(result, { launched: true, packageName: "com.example.demo" });
});

test("rejects invalid signed APK URLs and unsafe package names before any request", async () => {
  let invoked = false;
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net",
    token: TOKEN,
    fetchImpl: async () => { invoked = true; throw new Error("must not run"); },
  });
  await assert.rejects(() => client.installApk({
    instanceUuid: UUID, packageName: "com.example.demo", signedApkUrl: "http://files.base44.com/apk",
  }), { code: "INVALID_APK_DOWNLOAD_URL" });
  await assert.rejects(() => client.launchApp({
    instanceUuid: UUID, packageName: "com.example.demo && whoami",
  }), { code: "INVALID_BACKUP_RUNNER_COMMAND" });
  assert.equal(invoked, false);
});

test("maps APK host allowlist errors to a stable safe code", async () => {
  const client = createGenymotionBackupRunnerClient({
    url: "https://owner-runner.example.net",
    token: TOKEN,
    fetchImpl: async () => new Response(JSON.stringify({ error: "APK_DOWNLOAD_HOSTS_NOT_CONFIGURED" }), {
      status: 503, headers: { "content-type": "application/json" },
    }),
  });
  await assert.rejects(() => client.installApk({
    instanceUuid: UUID, packageName: "com.example.demo", signedApkUrl: "https://files.base44.com/apk",
  }), { code: "APK_DOWNLOAD_HOSTS_NOT_CONFIGURED" });
});
