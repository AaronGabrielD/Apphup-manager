import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,63}$/;
const MAX_BODY_BYTES = 8192;
const MAX_OUTPUT_BYTES = 128 * 1024;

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

function validateRequest(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const allowed = new Set(["instanceUuid", "recipeName", "osImageName"]);
  if (Object.keys(data).some((key) => !allowed.has(key))) return false;
  return typeof data.instanceUuid === "string" && UUID_V4_PATTERN.test(data.instanceUuid)
    && typeof data.recipeName === "string" && SAFE_NAME_PATTERN.test(data.recipeName.trim())
    && typeof data.osImageName === "string" && SAFE_NAME_PATTERN.test(data.osImageName.trim());
}

function runGmsaas(command, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      timeout: timeoutMs,
      maxBuffer: MAX_OUTPUT_BYTES,
      windowsHide: true,
      shell: false,
      encoding: "utf8",
    }, (error, stdout) => {
      if (error) {
        const result = new Error("The gmsaas process failed.");
        result.exitCode = Number.isInteger(error.code) ? error.code : 127;
        result.stdout = typeof stdout === "string" ? stdout : (typeof error.stdout === "string" ? error.stdout : "");
        reject(result);
        return;
      }
      resolve({ exitCode: 0, stdout });
    });
  });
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

export function createGenymotionBackupRunnerServer({
  token,
  command = "gmsaas",
  timeoutMs = 180000,
  execute = runGmsaas,
} = {}) {
  if (typeof token !== "string" || token.length < 32) {
    const error = new TypeError("APPHUB_RUNNER_TOKEN must contain at least 32 characters.");
    error.code = "RUNNER_TOKEN_REQUIRED";
    throw error;
  }
  if (typeof command !== "string" || command.trim().length === 0 || command.length > 512) {
    throw new TypeError("A valid gmsaas executable path is required.");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    throw new TypeError("Runner timeout must be between 1000 and 600000 milliseconds.");
  }
  if (typeof execute !== "function") throw new TypeError("execute must be a function.");

  let busy = false;
  return createServer(async (req, res) => {
    if (req.method === "GET" && req.url === "/healthz") {
      json(res, 200, { ok: true, service: "apphub-genymotion-backup-runner" });
      return;
    }
    if (req.url !== "/v1/instances/saveas") {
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
    if (!validateRequest(data)) {
      json(res, 400, { error: "INVALID_BACKUP_REQUEST" });
      return;
    }

    busy = true;
    try {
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
    } catch {
      json(res, 502, { error: "GMSAAS_EXECUTION_FAILED" });
    } finally {
      busy = false;
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT || 8787);
  const token = process.env.APPHUB_RUNNER_TOKEN;
  const command = process.env.GMSAAS_COMMAND || "gmsaas";
  const server = createGenymotionBackupRunnerServer({ token, command });
  server.listen(port, "127.0.0.1", () => {
    process.stdout.write("AppHub Genymotion backup runner listening on 127.0.0.1:" + port + "\n");
  });
}