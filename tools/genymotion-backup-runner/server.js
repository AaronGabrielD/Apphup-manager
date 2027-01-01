import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,63}$/;
const PACKAGE_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/;
const MAX_BODY_BYTES = 16 * 1024;
const MAX_OUTPUT_BYTES = 128 * 1024;
const MAX_APK_BYTES = 150 * 1024 * 1024;

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

function isAuthorized(header, expectedToken) {
  if (typeof header !== "string" || !header.startsWith("Bearer ")) return false;
  const supplied = header.slice(7);
  const expectedDigest = createHash("sha256").update(expectedToken).digest();
  const suppliedDigest = createHash("sha256").update(supplied).digest();
  return timingSafeEqual(expectedDigest, suppliedDigest);
}

async function readJsonBody(req) {
  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > MAX_BODY_BYTES) {
    const error = new Error("Request body is too large.");
    error.status = 413;
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body is too large.");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Request body must be valid JSON.");
    error.status = 400;
    throw error;
  }
}

function validateSaveRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const allowed = new Set(["instanceUuid", "recipeName", "osImageName"]);
  if (Object.keys(data).some((key) => !allowed.has(key))) return false;
  return typeof data.instanceUuid === "string" && UUID_V4_PATTERN.test(data.instanceUuid)
    && typeof data.recipeName === "string" && SAFE_NAME_PATTERN.test(data.recipeName.trim())
    && typeof data.osImageName === "string" && SAFE_NAME_PATTERN.test(data.osImageName.trim());
}

function validateInstallRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const allowed = new Set(["instanceUuid", "packageName", "signedApkUrl"]);
  if (Object.keys(data).some((key) => !allowed.has(key))) return false;
  return typeof data.instanceUuid === "string" && UUID_V4_PATTERN.test(data.instanceUuid)
    && typeof data.packageName === "string" && PACKAGE_NAME_PATTERN.test(data.packageName)
    && typeof data.signedApkUrl === "string" && data.signedApkUrl.length > 0 && data.signedApkUrl.length <= 8192;
}

function validateLaunchRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const allowed = new Set(["instanceUuid", "packageName"]);
  if (Object.keys(data).some((key) => !allowed.has(key))) return false;
  return typeof data.instanceUuid === "string" && UUID_V4_PATTERN.test(data.instanceUuid)
    && typeof data.packageName === "string" && PACKAGE_NAME_PATTERN.test(data.packageName);
}

function runExecutable(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      shell: false,
      encoding: "utf8",
    }, (error, stdout) => {
      if (error) {
        const result = new Error("A local Android tool process failed.");
        result.exitCode = Number.isInteger(error.code) ? error.code : 127;
        result.stdout = typeof stdout === "string" ? stdout : (typeof error.stdout === "string" ? error.stdout : "");
        reject(result);
        return;
      }
      resolve({ exitCode: 0, stdout });
    });
  });
}

function runGmsaas(command, args, timeoutMs) {
  return runExecutable(command, args, timeoutMs);
}

function safeCliResult(output, fallbackExitCode = 0) {
  let raw;
  try {
    raw = JSON.parse(output.stdout);
  } catch {
    const error = new Error("gmsaas did not return valid JSON.");
    error.code = "RUNNER_INVALID_CLI_OUTPUT";
    throw error;
  }
  const payload = {};
  for (const key of ["instance_uuid", "recipe_name", "osimage_name", "exit_code", "exit_code_desc"]) {
    if (raw[key] !== undefined) payload[key] = raw[key];
  }
  if (!Number.isInteger(payload.exit_code)) payload.exit_code = fallbackExitCode;
  if (typeof payload.exit_code_desc !== "string") payload.exit_code_desc = payload.exit_code === 0 ? "NO_ERROR" : "CLI_ERROR";
  return { exitCode: fallbackExitCode, payload };
}

function isNonPublicHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || isIP(host) !== 0;
}

function validateSignedApkUrl(value, allowedHosts) {
  let url;
  try { url = new URL(value); } catch {
    const error = new Error("The APK download URL is invalid.");
    error.code = "APK_URL_INVALID";
    throw error;
  }
  const hostname = url.hostname.toLowerCase();
  if (url.protocol !== "https:" || url.username || url.password || url.hash
    || (url.port && url.port !== "443") || isNonPublicHost(hostname)
    || !allowedHosts.has(hostname)) {
    const error = new Error("The APK download URL is not allowed by the runner host policy.");
    error.code = "APK_URL_NOT_ALLOWED";
    throw error;
  }
  return url;
}

async function downloadSignedApk(value, { allowedHosts, fetchImpl = globalThis.fetch, maxBytes = MAX_APK_BYTES } = {}) {
  const url = validateSignedApkUrl(value, allowedHosts);
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");

  let response;
  try {
    response = await fetchImpl(url, { method: "GET", redirect: "error", cache: "no-store" });
  } catch {
    const error = new Error("The private APK download could not be reached.");
    error.code = "APK_DOWNLOAD_FAILED";
    throw error;
  }
  if (!response?.ok || !response.body) {
    const error = new Error("The private APK download did not return a file.");
    error.code = "APK_DOWNLOAD_FAILED";
    throw error;
  }
  const contentLength = Number(response.headers.get("content-length") || 0);
  if (contentLength > maxBytes) {
    const error = new Error("The APK exceeds the runner size limit.");
    error.code = "APK_TOO_LARGE";
    throw error;
  }

  const directory = await mkdtemp(join(tmpdir(), "apphub-apk-"));
  const filePath = join(directory, randomUUID() + ".apk");
  let size = 0;
  const limit = new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      if (size > maxBytes) {
        const error = new Error("APK stream exceeded the runner size limit.");
        error.code = "APK_TOO_LARGE";
        callback(error);
        return;
      }
      callback(null, chunk);
    },
  });
  try {
    await pipeline(Readable.fromWeb(response.body), limit, createWriteStream(filePath, { flags: "wx" }));
    if (size < 1) throw new Error("The APK download was empty.");
    return {
      filePath,
      sizeBytes: size,
      cleanup: () => rm(directory, { recursive: true, force: true }),
    };
  } catch (error) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
    if (error?.code === "APK_TOO_LARGE") throw error;
    const failure = new Error("The private APK could not be staged for installation.");
    failure.code = "APK_DOWNLOAD_FAILED";
    throw failure;
  }
}

function extractAdbSerial(output) {
  const text = String(output || "").trim();
  let serial = "";
  try {
    const parsed = JSON.parse(text);
    serial = parsed?.instance?.adb_serial || parsed?.adb_serial || "";
  } catch {
    const match = text.match(/\blocalhost:\d{2,5}\b/);
    serial = match?.[0] || "";
  }
  if (!/^localhost:\d{2,5}$/.test(serial)) {
    const error = new Error("gmsaas did not return a valid ADB serial.");
    error.code = "ADB_CONNECT_FAILED";
    throw error;
  }
  return serial;
}

function ensureProcessSuccess(result, code, message) {
  if (!result || result.exitCode !== 0) {
    const error = new Error(message);
    error.code = code;
    throw error;
  }
  return result.stdout || "";
}

export function createGenymotionBackupRunnerServer({
  token,
  command = "gmsaas",
  adbCommand = "adb",
  timeoutMs = 180000,
  execute = runGmsaas,
  executeAdb = runExecutable,
  downloadApk = downloadSignedApk,
  fetchImpl = globalThis.fetch,
  allowedApkHosts = [],
  maxApkBytes = MAX_APK_BYTES,
} = {}) {
  if (typeof token !== "string" || token.length < 32) {
    const error = new TypeError("APPHUB_RUNNER_TOKEN must contain at least 32 characters.");
    error.code = "RUNNER_TOKEN_REQUIRED";
    throw error;
  }
  if (typeof command !== "string" || command.trim().length === 0 || command.length > 512) {
    throw new TypeError("A valid gmsaas executable path is required.");
  }
  if (typeof adbCommand !== "string" || adbCommand.trim().length === 0 || adbCommand.length > 512) {
    throw new TypeError("A valid adb executable path is required.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    throw new TypeError("Runner timeout must be between 1000 and 600000 milliseconds.");
  }
  if (typeof execute !== "function" || typeof executeAdb !== "function" || typeof downloadApk !== "function") {
    throw new TypeError("Runner process and download adapters must be functions.");
  }

  const safeAllowedHosts = new Set(
    allowedApkHosts.filter((host) => typeof host === "string")
      .map((host) => host.trim().toLowerCase())
      .filter((host) => host && !host.includes("/") && !host.includes(":") && !isNonPublicHost(host)),
  );
  let busy = false;

  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      json(res, 200, { ok: true, service: "apphub-genymotion-backup-runner" });
      return;
    }
    const isSave = req.url === "/v1/instances/saveas";
    const isInstall = req.url === "/v1/instances/install-apk";
    const isLaunch = req.url === "/v1/instances/launch-app";
    if (!isSave && !isInstall && !isLaunch) {
      json(res, 404, { error: "NOT_FOUND" });
      return;
    }
    if (req.method !== "POST") {
      json(res, 405, { error: "METHOD_NOT_ALLOWED" });
      return;
    }
    if (!isAuthorized(req.headers.authorization, token)) {
      json(res, 401, { error: "UNAUTHORIZED" });
      return;
    }
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      json(res, 415, { error: "JSON_REQUIRED" });
      return;
    }
    if (busy) {
      json(res, 409, { error: "RUNNER_BUSY" });
      return;
    }

    let data;
    try {
      data = await readJsonBody(req);
    } catch (error) {
      json(res, error.status || 400, { error: error.status === 413 ? "BODY_TOO_LARGE" : "INVALID_JSON" });
      return;
    }
    if (isSave && !validateSaveRequest(data)) {
      json(res, 400, { error: "INVALID_BACKUP_REQUEST" });
      return;
    }
    if (isInstall && !validateInstallRequest(data)) {
      json(res, 400, { error: "INVALID_INSTALL_REQUEST" });
      return;
    }
    if (isLaunch && !validateLaunchRequest(data)) {
      json(res, 400, { error: "INVALID_LAUNCH_REQUEST" });
      return;
    }
    if (isInstall && safeAllowedHosts.size === 0) {
      json(res, 503, { error: "APK_DOWNLOAD_HOSTS_NOT_CONFIGURED" });
      return;
    }

    busy = true;
    let stagedApk;
    let adbConnected = false;
    let responsePayload = null;
    let responseStatus = 200;
    try {
      if (isSave) {
        const args = [
          "--format", "json",
          "instances", "saveas", data.instanceUuid,
          "--osimage-name", data.osImageName.trim(),
          "--recipe-name", data.recipeName.trim(),
        ];
        let output;
        try {
          output = await execute(command, args, timeoutMs);
        } catch (error) {
          output = { exitCode: Number.isInteger(error?.exitCode) ? error.exitCode : 127, stdout: error?.stdout || "" };
        }
        const result = safeCliResult(output, output?.exitCode ?? 0);
        json(res, 200, result);
        return;
      }

      if (isInstall) {
        // Validate the destination at the trust boundary before calling any
        // downloader implementation; this prevents SSRF even with injected adapters.
        validateSignedApkUrl(data.signedApkUrl, safeAllowedHosts);
        stagedApk = await downloadApk(data.signedApkUrl, {
          allowedHosts: safeAllowedHosts,
          fetchImpl,
          maxBytes: maxApkBytes,
        });
      }

      try {
        adbConnected = true;
        const adbConnection = await execute(command, ["instances", "adbconnect", data.instanceUuid], Math.min(timeoutMs, 60000));
        const serial = extractAdbSerial(ensureProcessSuccess(adbConnection, "ADB_CONNECT_FAILED", "Genymotion could not connect the device to ADB."));

        if (isInstall) {
          const install = await executeAdb(adbCommand, ["-s", serial, "install", "-r", stagedApk.filePath], timeoutMs);
          const installOutput = ensureProcessSuccess(install, "APK_INSTALL_FAILED", "Android rejected the APK installation.");
          if (!/\bSuccess\b/.test(installOutput)) {
            const error = new Error("ADB did not confirm that the APK was installed.");
            error.code = "APK_INSTALL_UNCONFIRMED";
            throw error;
          }

          const verify = await executeAdb(adbCommand, [
            "-s", serial, "shell", "pm", "path", data.packageName,
          ], Math.min(timeoutMs, 30000));
          const verifyOutput = ensureProcessSuccess(verify, "APK_INSTALL_VERIFY_FAILED", "The installed package could not be verified.");
          if (!verifyOutput.includes("package:")) {
            const error = new Error("Android did not report the requested package after installation.");
            error.code = "APK_INSTALL_VERIFY_FAILED";
            throw error;
          }

          responsePayload = { installed: true, packageName: data.packageName, apkSizeBytes: stagedApk.sizeBytes };
        } else {
          const verify = await executeAdb(adbCommand, [
            "-s", serial, "shell", "pm", "path", data.packageName,
          ], Math.min(timeoutMs, 30000));
          const verifyOutput = ensureProcessSuccess(verify, "APP_NOT_INSTALLED", "The requested Android package is not installed.");
          if (!verifyOutput.includes("package:")) {
            const error = new Error("Android did not report the requested package as installed.");
            error.code = "APP_NOT_INSTALLED";
            throw error;
          }

          const launch = await executeAdb(adbCommand, [
            "-s", serial, "shell", "monkey", "-p", data.packageName, "1",
          ], Math.min(timeoutMs, 30000));
          const launchOutput = ensureProcessSuccess(launch, "APP_LAUNCH_FAILED", "Android could not launch the requested application.");
          if (!/Events injected:\s*1/i.test(launchOutput)) {
            const error = new Error("Android did not confirm that the app launch event was injected.");
            error.code = "APP_LAUNCH_UNCONFIRMED";
            throw error;
          }

          responsePayload = { launched: true, packageName: data.packageName };
        }
      } finally {
        if (adbConnected) {
          await execute(command, ["instances", "adbdisconnect", data.instanceUuid], 30000).catch(() => {});
        }
      }
    } catch (error) {
      const known = new Set([
        "APK_URL_INVALID", "APK_URL_NOT_ALLOWED", "APK_DOWNLOAD_FAILED", "APK_TOO_LARGE",
        "ADB_CONNECT_FAILED", "APK_INSTALL_FAILED", "APK_INSTALL_UNCONFIRMED",
        "APK_INSTALL_VERIFY_FAILED", "APP_NOT_INSTALLED", "APP_LAUNCH_FAILED", "APP_LAUNCH_UNCONFIRMED",
      ]);
      responseStatus = 502;
      responsePayload = { error: known.has(error?.code) ? error.code : (isInstall ? "APK_INSTALL_FAILED" : "APP_LAUNCH_FAILED") };
    } finally {
      if (typeof stagedApk?.cleanup === "function") {
        await stagedApk.cleanup().catch(() => {});
      }
      busy = false;
    }
    // Reply only after ADB is disconnected and the temporary APK is deleted.
    if (responsePayload) json(res, responseStatus, responsePayload);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8787);
  const token = process.env.APPHUB_RUNNER_TOKEN;
  const command = process.env.GMSAAS_COMMAND || "gmsaas";
  const adbCommand = process.env.ADB_COMMAND || "adb";
  const allowedApkHosts = (process.env.APPHUB_APK_ALLOWED_HOSTS || "").split(",").map((host) => host.trim()).filter(Boolean);
  const server = createGenymotionBackupRunnerServer({ token, command, adbCommand, allowedApkHosts });
  server.listen(port, "127.0.0.1", () => {
    process.stdout.write("AppHub Genymotion backup runner listening on 127.0.0.1:" + port + "\n");
  });
}