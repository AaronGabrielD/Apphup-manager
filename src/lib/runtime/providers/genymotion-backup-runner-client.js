const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,63}$/;
const PACKAGE_NAME_PATTERN = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

function codeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function parseRunnerUrl(value) {
  let url;
  try { url = new URL(value); } catch { throw codeError("INVALID_BACKUP_RUNNER_URL", "The backup runner URL is invalid."); }
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw codeError("INVALID_BACKUP_RUNNER_URL", "The backup runner must use an HTTPS origin without credentials, path, query or fragment.");
  }
  if (url.hostname === "localhost" || url.hostname.endsWith(".localhost") || url.hostname === "127.0.0.1" || url.hostname === "::1") {
    throw codeError("INVALID_BACKUP_RUNNER_URL", "The remote backup runner URL cannot point to localhost.");
  }
  return url.origin;
}

function extractSaveAsArgs(args) {
  if (!Array.isArray(args) || args.length !== 9) {
    throw codeError("INVALID_BACKUP_RUNNER_COMMAND", "Only the fixed gmsaas saveas argument list is allowed.");
  }
  const [formatFlag, format, instances, operation, instanceUuid, imageFlag, osImageName, recipeFlag, recipeName] = args;
  if (formatFlag !== "--format" || format !== "json" || instances !== "instances" || operation !== "saveas"
    || imageFlag !== "--osimage-name" || recipeFlag !== "--recipe-name"
    || typeof instanceUuid !== "string" || !UUID_V4_PATTERN.test(instanceUuid)
    || typeof osImageName !== "string" || !SAFE_NAME_PATTERN.test(osImageName)
    || typeof recipeName !== "string" || !SAFE_NAME_PATTERN.test(recipeName)) {
    throw codeError("INVALID_BACKUP_RUNNER_COMMAND", "Only the fixed gmsaas saveas argument list is allowed.");
  }
  return { instanceUuid, recipeName, osImageName };
}

function validateInstanceAndPackage(instanceUuid, packageName) {
  if (typeof instanceUuid !== "string" || !UUID_V4_PATTERN.test(instanceUuid)
    || typeof packageName !== "string" || !PACKAGE_NAME_PATTERN.test(packageName)) {
    throw codeError("INVALID_BACKUP_RUNNER_COMMAND", "A valid instance UUID and Android package name are required.");
  }
}

function validateSignedApkUrl(value) {
  let url;
  try { url = new URL(value); } catch {
    throw codeError("INVALID_APK_DOWNLOAD_URL", "The signed APK URL is invalid.");
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash || !url.hostname) {
    throw codeError("INVALID_APK_DOWNLOAD_URL", "The signed APK URL must use HTTPS without credentials or fragments.");
  }
  return url.toString();
}

function parseErrorCode(value) {
  const code = typeof value === "string" ? value : "";
  const allowed = new Set([
    "APK_URL_INVALID", "APK_URL_NOT_ALLOWED", "APK_DOWNLOAD_FAILED", "APK_TOO_LARGE",
    "ADB_CONNECT_FAILED", "APK_INSTALL_FAILED", "APK_INSTALL_UNCONFIRMED",
    "APK_INSTALL_VERIFY_FAILED", "APP_NOT_INSTALLED", "APP_LAUNCH_FAILED",
    "APP_LAUNCH_UNCONFIRMED", "APK_DOWNLOAD_HOSTS_NOT_CONFIGURED",
  ]);
  return allowed.has(code) ? code : "BACKUP_RUNNER_HTTP_ERROR";
}

/**
 * Secure HTTPS client for the owner-operated local gmsaas/ADB runner.
 * It exposes only fixed operations; no executable or raw argv is accepted
 * from the caller. Signed APK URLs are short-lived and the local runner
 * applies an exact hostname allowlist before downloading.
 */
export function createGenymotionBackupRunnerClient({
  url,
  token,
  fetchImpl = globalThis.fetch,
  timeoutMs = 180000,
} = {}) {
  const origin = parseRunnerUrl(url);
  if (typeof token !== "string" || token.length < 32) {
    throw codeError("BACKUP_RUNNER_TOKEN_REQUIRED", "The backup runner token must contain at least 32 characters.");
  }
  if (typeof fetchImpl !== "function") throw new TypeError("A fetch implementation is required.");
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    throw codeError("INVALID_BACKUP_RUNNER_TIMEOUT", "The runner timeout must be between 1000 and 600000 milliseconds.");
  }

  async function post(path, input, requestedTimeout) {
    const timeout = Number.isInteger(requestedTimeout)
      ? Math.min(Math.max(requestedTimeout, 1000), timeoutMs)
      : timeoutMs;
    let response;
    try {
      response = await fetchImpl(origin + path, {
        method: "POST",
        headers: {
          authorization: "Bearer " + token,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(timeout),
        redirect: "error",
        cache: "no-store",
      });
    } catch {
      throw codeError("BACKUP_RUNNER_UNAVAILABLE", "The local backup runner could not be reached or timed out.");
    }

    let result;
    try { result = await response.json(); } catch {
      throw codeError("BACKUP_RUNNER_INVALID_RESPONSE", "The local backup runner returned invalid JSON.");
    }
    if (!response.ok) {
      if (response.status === 401) {
        throw codeError("BACKUP_RUNNER_UNAUTHORIZED", "The local backup runner rejected the request.");
      }
      if (response.status === 409) {
        throw codeError("BACKUP_RUNNER_BUSY", "The local backup runner is already processing another operation.");
      }
      throw codeError(parseErrorCode(result?.error), "The local backup runner rejected the operation.");
    }
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw codeError("BACKUP_RUNNER_INVALID_RESPONSE", "The local backup runner returned an incomplete result.");
    }
    return result;
  }

  return Object.freeze({
    async execute({ command, args, timeoutMs: requestedTimeout } = {}) {
      if (command !== "gmsaas") {
        throw codeError("INVALID_BACKUP_RUNNER_COMMAND", "Only gmsaas may be executed by the backup runner.");
      }
      const input = extractSaveAsArgs(args);
      const result = await post("/v1/instances/saveas", input, requestedTimeout);
      if (!Number.isInteger(result.exitCode) || !result.payload || typeof result.payload !== "object" || Array.isArray(result.payload)) {
        throw codeError("BACKUP_RUNNER_INVALID_RESPONSE", "The local backup runner returned an incomplete save result.");
      }
      return { exitCode: result.exitCode, payload: result.payload };
    },

    async installApk({ instanceUuid, packageName, signedApkUrl, timeoutMs: requestedTimeout } = {}) {
      validateInstanceAndPackage(instanceUuid, packageName);
      const safeUrl = validateSignedApkUrl(signedApkUrl);
      const result = await post("/v1/instances/install-apk", {
        instanceUuid,
        packageName,
        signedApkUrl: safeUrl,
      }, requestedTimeout);
      if (result.installed !== true || result.packageName !== packageName || !Number.isSafeInteger(result.apkSizeBytes) || result.apkSizeBytes < 1) {
        throw codeError("BACKUP_RUNNER_INVALID_RESPONSE", "The runner did not confirm APK installation.");
      }
      return { installed: true, packageName, apkSizeBytes: result.apkSizeBytes };
    },

    async launchApp({ instanceUuid, packageName, timeoutMs: requestedTimeout } = {}) {
      validateInstanceAndPackage(instanceUuid, packageName);
      const result = await post("/v1/instances/launch-app", { instanceUuid, packageName }, requestedTimeout);
      if (result.launched !== true || result.packageName !== packageName) {
        throw codeError("BACKUP_RUNNER_INVALID_RESPONSE", "The runner did not confirm application launch.");
      }
      return { launched: true, packageName };
    },
  });
}
