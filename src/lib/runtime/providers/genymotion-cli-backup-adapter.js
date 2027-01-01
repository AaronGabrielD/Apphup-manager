const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9 _.-]{0,63}$/;

function requiredUuid(value, field) {
  if (typeof value !== "string" || !UUID_V4_PATTERN.test(value)) {
    const error = new TypeError(field + " must be a UUID v4.");
    error.code = "INVALID_BACKUP_INPUT";
    throw error;
  }
  return value;
}

function requiredName(value, field) {
  if (typeof value !== "string" || !SAFE_NAME_PATTERN.test(value.trim())) {
    const error = new TypeError(field + " must be a short safe name.");
    error.code = "INVALID_BACKUP_NAME";
    throw error;
  }
  return value.trim();
}

function readCliPayload(result) {
  if (result && typeof result === "object" && !Array.isArray(result)) {
    if (result.payload && typeof result.payload === "object") return result.payload;
    if (typeof result.stdout === "string") {
      try { return JSON.parse(result.stdout); } catch {
        const error = new Error("The gmsaas runner returned invalid JSON output.");
        error.code = "BACKUP_CLI_INVALID_RESPONSE";
        throw error;
      }
    }
    return result;
  }
  if (typeof result === "string") {
    try { return JSON.parse(result); } catch {
      const error = new Error("The gmsaas runner returned invalid JSON output.");
      error.code = "BACKUP_CLI_INVALID_RESPONSE";
      throw error;
    }
  }
  const error = new Error("The gmsaas runner returned an unsupported response.");
  error.code = "BACKUP_CLI_INVALID_RESPONSE";
  throw error;
}

/**
 * Wraps the official gmsaas saveas flow. The execute callback must run on a
 * trusted external host with gmsaas installed; Cloudflare Workers cannot spawn it.
 * It receives argv, not a shell command, to avoid command interpolation.
 */
export function createGenymotionCliBackupAdapter({ execute, listRecipes, timeoutMs = 180000 } = {}) {
  if (typeof execute !== "function" || typeof listRecipes !== "function") {
    const error = new TypeError("A trusted gmsaas executor and recipe lookup are required.");
    error.code = "BACKUP_RUNNER_NOT_CONFIGURED";
    throw error;
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 600000) {
    const error = new TypeError("Backup CLI timeout must be between 1000 and 600000 milliseconds.");
    error.code = "INVALID_BACKUP_CONFIGURATION";
    throw error;
  }

  return Object.freeze({
    async saveSessionState({ providerSessionId, newRecipeName, newOsImageName } = {}) {
      const instanceUuid = requiredUuid(providerSessionId, "providerSessionId");
      const recipeName = requiredName(newRecipeName, "newRecipeName");
      const osImageName = requiredName(newOsImageName, "newOsImageName");

      const commandResult = await execute({
        command: "gmsaas",
        args: [
          "--format", "json",
          "instances", "saveas", instanceUuid,
          "--osimage-name", osImageName,
          "--recipe-name", recipeName,
        ],
        timeoutMs,
      });
      const payload = readCliPayload(commandResult);
      const exitCode = commandResult?.exitCode ?? payload.exit_code;
      if (exitCode !== 0 || payload.exit_code !== 0) {
        const error = new Error("Genymotion could not save the Android instance.");
        error.code = "BACKUP_CLI_FAILED";
        error.instanceStopped = false;
        throw error;
      }
      const returnedInstanceUuid = typeof payload.instance_uuid === "string"
        ? payload.instance_uuid.trim().toLowerCase()
        : "";
      if (
        returnedInstanceUuid !== instanceUuid.toLowerCase() ||
        payload.recipe_name !== recipeName ||
        payload.osimage_name !== osImageName
      ) {
        const error = new Error("Genymotion did not confirm the requested instance, recipe and OS image.");
        error.code = "BACKUP_CLI_RESULT_MISMATCH";
        error.instanceStopped = true;
        throw error;
      }

      // saveas has stopped the instance. If the REST lookup fails, preserve
      // that fact so the session record is not left marked as running.
      let recipePage;
      try {
        recipePage = await listRecipes({
          source: "all", arch: "arm64", search: recipeName, page: 1, pageSize: 100,
        });
      } catch {
        const error = new Error("The instance was saved, but its recipe could not be verified.");
        error.code = "BACKUP_RECIPE_LOOKUP_FAILED";
        error.instanceStopped = true;
        throw error;
      }
      const recipes = Array.isArray(recipePage?.results)
        ? recipePage.results
        : Array.isArray(recipePage?.items) ? recipePage.items : [];
      const matches = recipes.filter((recipe) => recipe?.name === recipeName && UUID_V4_PATTERN.test(recipe?.uuid || ""));
      if (matches.length !== 1) {
        const error = new Error("The saved recipe could not be uniquely verified through Genymotion.");
        error.code = matches.length === 0 ? "BACKUP_RECIPE_NOT_FOUND" : "BACKUP_RECIPE_AMBIGUOUS";
        error.instanceStopped = true;
        throw error;
      }
      return {
        saved: true,
        instanceUuid,
        recipeUuid: matches[0].uuid,
        recipeName,
        osImageName,
        instanceStopped: true,
      };
    },
  });
}