import test from "node:test";
import assert from "node:assert/strict";
import { readFile, access } from "node:fs/promises";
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



const INSTALL_BODY = {
  instanceUuid: BODY.instanceUuid,
  packageName: "com.example.apphubdemo",
  signedApkUrl: "https://files.base44.com/private/apk/signed-token",
};

test("requires an explicit APK download host allowlist before accepting install requests", async () => {
  await withServer({ token: TOKEN }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify(INSTALL_BODY),
    });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "APK_DOWNLOAD_HOSTS_NOT_CONFIGURED" });
  });
});

test("installs an APK through fixed gmsaas and adb arguments", async () => {
  const calls = [];
  let cleaned = false;
  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    downloadApk: async (url, options) => {
      assert.equal(url, INSTALL_BODY.signedApkUrl);
      assert.equal(options.allowedHosts.has("files.base44.com"), true);
      return { filePath: "C:\\temp\\apphub-test.apk", sizeBytes: 123456, cleanup: async () => { cleaned = true; } };
    },
    execute: async (...args) => {
      calls.push(["gmsaas", ...args]);
      if (args[1][1] === "adbconnect") return { exitCode: 0, stdout: "localhost:40249" };
      if (args[1][1] === "adbdisconnect") return { exitCode: 0, stdout: "" };
      throw new Error("unexpected gmsaas command");
    },
    executeAdb: async (...args) => {
      calls.push(["adb", ...args]);
      if (args[1][2] === "install") return { exitCode: 0, stdout: "Success\n" };
      if (args[1][3] === "pm") return { exitCode: 0, stdout: "package:/data/app/com.example.apphubdemo/base.apk\n" };
      throw new Error("unexpected adb command");
    },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify(INSTALL_BODY),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      installed: true,
      packageName: INSTALL_BODY.packageName,
      apkSizeBytes: 123456,
    });
  });

  assert.equal(cleaned, true);
  assert.deepEqual(calls, [
    ["gmsaas", "gmsaas", ["instances", "adbconnect", BODY.instanceUuid], 60000],
    ["adb", "adb", ["-s", "localhost:40249", "install", "-r", "C:\\temp\\apphub-test.apk"], 180000],
    ["adb", "adb", ["-s", "localhost:40249", "shell", "pm", "path", INSTALL_BODY.packageName], 30000],
    ["gmsaas", "gmsaas", ["instances", "adbdisconnect", BODY.instanceUuid], 30000],
  ]);
});


test("launches only a verified installed package through fixed adb arguments", async () => {
  const calls = [];
  await withServer({
    token: TOKEN,
    execute: async (...args) => {
      calls.push(["gmsaas", ...args]);
      if (args[1][1] === "adbconnect") return { exitCode: 0, stdout: "localhost:40249" };
      if (args[1][1] === "adbdisconnect") return { exitCode: 0, stdout: "" };
      throw new Error("unexpected gmsaas command");
    },
    executeAdb: async (...args) => {
      calls.push(["adb", ...args]);
      if (args[1][3] === "pm") return { exitCode: 0, stdout: "package:/data/app/com.example.apphubdemo/base.apk\n" };
      if (args[1][3] === "monkey") return { exitCode: 0, stdout: "Events injected: 1\n" };
      throw new Error("unexpected adb command");
    },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/launch-app", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ instanceUuid: BODY.instanceUuid, packageName: INSTALL_BODY.packageName }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { launched: true, packageName: INSTALL_BODY.packageName });
  });
  assert.deepEqual(calls, [
    ["gmsaas", "gmsaas", ["instances", "adbconnect", BODY.instanceUuid], 60000],
    ["adb", "adb", ["-s", "localhost:40249", "shell", "pm", "path", INSTALL_BODY.packageName], 30000],
    ["adb", "adb", ["-s", "localhost:40249", "shell", "monkey", "-p", INSTALL_BODY.packageName, "1"], 30000],
    ["gmsaas", "gmsaas", ["instances", "adbdisconnect", BODY.instanceUuid], 30000],
  ]);
});

test("does not launch when the package is missing from Android", async () => {
  let launchAttempted = false;
  await withServer({
    token: TOKEN,
    execute: async (_command, args) => ({
      exitCode: 0,
      stdout: args[1] === "adbconnect" ? "localhost:40249" : "",
    }),
    executeAdb: async (_command, args) => {
      if (args[3] === "pm") return { exitCode: 0, stdout: "No package found" };
      if (args[3] === "monkey") launchAttempted = true;
      return { exitCode: 0, stdout: "Events injected: 1" };
    },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/launch-app", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ instanceUuid: BODY.instanceUuid, packageName: INSTALL_BODY.packageName }),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "APP_NOT_INSTALLED" });
  });
  assert.equal(launchAttempted, false);
});

test("blocks APK URLs outside the exact allowlist before downloading or running tools", async () => {
  let downloaded = false;
  let executed = false;
  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    downloadApk: async () => { downloaded = true; throw new Error("must not run"); },
    execute: async () => { executed = true; throw new Error("must not run"); },
    executeAdb: async () => { executed = true; throw new Error("must not run"); },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ ...INSTALL_BODY, signedApkUrl: "https://evil.example/apk.apk" }),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "APK_URL_NOT_ALLOWED" });
  });
  assert.equal(downloaded, false);
  assert.equal(executed, false);
});

test("rejects unsafe package names and arbitrary install fields before download", async () => {
  let invoked = false;
  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    downloadApk: async () => { invoked = true; },
    execute: async () => { invoked = true; },
    executeAdb: async () => { invoked = true; },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ ...INSTALL_BODY, packageName: "com.example.app && whoami", command: "powershell" }),
    });
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { error: "INVALID_INSTALL_REQUEST" });
  });
  assert.equal(invoked, false);
});

test("cleans the staged APK and disconnects ADB when installation fails", async () => {
  let cleaned = false;
  let disconnected = false;
  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    downloadApk: async () => ({ filePath: "C:\\temp\\apphub-test.apk", sizeBytes: 123, cleanup: async () => { cleaned = true; } }),
    execute: async (_command, args) => {
      if (args[1] === "adbconnect") return { exitCode: 0, stdout: "localhost:40249" };
      if (args[1] === "adbdisconnect") { disconnected = true; return { exitCode: 0, stdout: "" }; }
      return { exitCode: 1, stdout: "" };
    },
    executeAdb: async () => ({ exitCode: 1, stdout: "INSTALL_FAILED" }),
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify(INSTALL_BODY),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "APK_INSTALL_FAILED" });
  });
  assert.equal(cleaned, true);
  assert.equal(disconnected, true);
});


test("streams an allowlisted private APK to a temp file and deletes it after install", async () => {
  const apkBytes = Buffer.from("fake-apk-archive-bytes");
  let downloadedUrl;
  let stagedPath;
  let cleanedUp = false;

  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    fetchImpl: async (url, init) => {
      downloadedUrl = String(url);
      assert.equal(init.redirect, "error");
      assert.equal(init.cache, "no-store");
      return new Response(apkBytes, {
        status: 200,
        headers: { "content-length": String(apkBytes.length), "content-type": "application/octet-stream" },
      });
    },
    execute: async (_command, args) => ({
      exitCode: 0,
      stdout: args[1] === "adbconnect" ? "localhost:40249" : "",
    }),
    executeAdb: async (_command, args) => {
      if (args[2] === "install") {
        stagedPath = args[4];
        assert.deepEqual(await readFile(stagedPath), apkBytes);
        return { exitCode: 0, stdout: "Success\n" };
      }
      if (args[3] === "pm") return { exitCode: 0, stdout: "package:/data/app/com.example.apphubdemo/base.apk\n" };
      throw new Error("unexpected ADB operation");
    },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify(INSTALL_BODY),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      installed: true,
      packageName: INSTALL_BODY.packageName,
      apkSizeBytes: apkBytes.length,
    });
  });

  assert.equal(downloadedUrl, INSTALL_BODY.signedApkUrl);
  assert.ok(stagedPath);
  await assert.rejects(() => access(stagedPath));
});

test("rejects nonstandard HTTPS ports and loopback host allowlists", async () => {
  let downloaded = false;
  await withServer({
    token: TOKEN,
    allowedApkHosts: ["files.base44.com"],
    downloadApk: async () => { downloaded = true; throw new Error("must not run"); },
  }, async (baseUrl) => {
    const response = await fetch(baseUrl + "/v1/instances/install-apk", {
      method: "POST",
      headers: { authorization: "Bearer " + TOKEN, "content-type": "application/json" },
      body: JSON.stringify({ ...INSTALL_BODY, signedApkUrl: "https://files.base44.com:8443/apk.apk" }),
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: "APK_URL_NOT_ALLOWED" });
  });
  assert.equal(downloaded, false);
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