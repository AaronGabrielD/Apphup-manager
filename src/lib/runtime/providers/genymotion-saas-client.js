const DEFAULT_API_BASE_URL = "https://api.geny.io/cloud";
const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class GenymotionApiError extends Error {
  constructor(code, status, message) {
    super(message);
    this.name = "GenymotionApiError";
    this.code = code;
    this.status = status;
  }
}

function requiredString(value, name, maxLength = 256) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    const error = new TypeError(`${name} must be a non-empty string up to ${maxLength} characters.`);
    error.code = "INVALID_PROVIDER_INPUT";
    throw error;
  }
  return value.trim();
}

function requiredUuid(value, name) {
  const normalized = requiredString(value, name, 36);
  if (!UUID_V4_PATTERN.test(normalized)) {
    const error = new TypeError(`${name} must be a UUID v4.`);
    error.code = "INVALID_PROVIDER_INPUT";
    throw error;
  }
  return normalized;
}

function validateTimeouts(timeouts) {
  if (!timeouts || typeof timeouts !== "object" || Array.isArray(timeouts)) {
    const error = new TypeError("Explicit Genymotion timeouts are required before starting a device.");
    error.code = "TIMEOUT_CONFIGURATION_REQUIRED";
    throw error;
  }

  const allowedKeys = new Set(["global", "inactivity"]);
  const keys = Object.keys(timeouts);
  if (keys.length === 0 || keys.some((key) => !allowedKeys.has(key))) {
    const error = new TypeError("Genymotion timeouts must define global and/or inactivity.");
    error.code = "INVALID_TIMEOUT_CONFIGURATION";
    throw error;
  }

  for (const key of keys) {
    if (!Number.isInteger(timeouts[key]) || timeouts[key] <= 0) {
      const error = new TypeError(`Genymotion timeout ${key} must be a positive integer.`);
      error.code = "INVALID_TIMEOUT_CONFIGURATION";
      throw error;
    }
  }

  return { ...timeouts };
}

function safeApiError(status) {
  if (status === 401 || status === 403) {
    return new GenymotionApiError(
      "PROVIDER_AUTH",
      status,
      "Genymotion rejected the configured credentials or permission.",
    );
  }
  if (status === 404) {
    return new GenymotionApiError(
      "PROVIDER_RESOURCE_NOT_FOUND",
      status,
      "The requested Genymotion resource was not found.",
    );
  }
  if (status === 429) {
    return new GenymotionApiError(
      "PROVIDER_QUOTA",
      status,
      "Genymotion rate or usage limit was reached.",
    );
  }
  if (status === 400) {
    return new GenymotionApiError(
      "PROVIDER_BAD_REQUEST",
      status,
      "Genymotion rejected the request parameters.",
    );
  }
  return new GenymotionApiError(
    "PROVIDER_UNAVAILABLE",
    status,
    "Genymotion could not complete the request.",
  );
}

function secureWebSocketUrl(value, name) {
  requiredString(value, name, 2048);
  let url;
  try {
    url = new URL(value);
  } catch {
    const error = new Error(`Genymotion response did not include a valid ${name}.`);
    error.code = "PROVIDER_INVALID_RESPONSE";
    throw error;
  }

  if (url.protocol !== "wss:") {
    const error = new Error(`Genymotion ${name} must use secure WebSocket transport.`);
    error.code = "PROVIDER_INVALID_RESPONSE";
    throw error;
  }

  return url.toString();
}

/**
 * Server-side Genymotion SaaS API client.
 *
 * The master API token must only be supplied by a server secret. The only
 * credential returned for browser use is the instance-scoped Web Player token.
 */
export function createGenymotionSaasClient({
  apiToken,
  fetchImpl = globalThis.fetch,
  apiBaseUrl = DEFAULT_API_BASE_URL,
} = {}) {
  requiredString(apiToken, "apiToken", 4096);
  if (typeof fetchImpl !== "function") {
    throw new TypeError("A Fetch-compatible implementation is required.");
  }

  let baseUrl;
  try {
    baseUrl = new URL(requiredString(apiBaseUrl, "apiBaseUrl", 2048));
  } catch {
    const error = new TypeError("apiBaseUrl must be a valid HTTPS URL.");
    error.code = "INVALID_PROVIDER_CONFIGURATION";
    throw error;
  }

  if (baseUrl.protocol !== "https:") {
    const error = new TypeError("Genymotion API must use HTTPS.");
    error.code = "INVALID_PROVIDER_CONFIGURATION";
    throw error;
  }

  const root = baseUrl.toString().replace(/\/$/, "");

  async function request(path, { method = "GET", body, allowNoContent = false } = {}) {
    const headers = {
      accept: "application/json",
      "x-api-token": apiToken,
    };

    const init = { method, headers };
    if (body !== undefined) {
      headers["content-type"] = "application/json";
      init.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetchImpl(`${root}${path}`, init);
    } catch {
      throw new GenymotionApiError(
        "PROVIDER_UNAVAILABLE",
        0,
        "Could not reach Genymotion.",
      );
    }

    if (!response?.ok) {
      throw safeApiError(response?.status || 0);
    }

    if (allowNoContent && response.status === 204) return null;

    try {
      return await response.json();
    } catch {
      throw new GenymotionApiError(
        "PROVIDER_INVALID_RESPONSE",
        response.status,
        "Genymotion returned an invalid response.",
      );
    }
  }

  return Object.freeze({
    id: "genymotion-saas",


    async listRecipes({ source = "all", arch = "arm64", search, page = 1, pageSize = 50 } = {}) {
      const allowedSources = new Set(["all", "official", "shared"]);
      if (!allowedSources.has(source)) {
        const error = new TypeError("Invalid recipe source.");
        error.code = "INVALID_PROVIDER_INPUT";
        throw error;
      }
      if (arch !== "arm64") {
        const error = new TypeError("Only ARM64 Android recipes are supported by the current SaaS catalog.");
        error.code = "UNSUPPORTED_DEVICE_ARCHITECTURE";
        throw error;
      }
      if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
        const error = new TypeError("Invalid recipe pagination.");
        error.code = "INVALID_PROVIDER_INPUT";
        throw error;
      }

      const query = new URLSearchParams({
        source,
        arch,
        page: String(page),
        page_size: String(pageSize),
      });
      if (search !== undefined) query.set("search", requiredString(search, "search", 128));

      return request(`/v3/recipes/?${query.toString()}`);
    },

    async startDisposableInstance({ recipeUuid, instanceName, timeouts }) {
      const recipe = requiredUuid(recipeUuid, "recipeUuid");
      const name = requiredString(instanceName, "instanceName", 64);
      const safeTimeouts = validateTimeouts(timeouts);

      const result = await request(`/v1/recipes/${recipe}/start-disposable`, {
        method: "POST",
        body: {
          instance_name: name,
          rename_on_conflict: true,
          timeouts: safeTimeouts,
        },
      });

      if (!result || !UUID_V4_PATTERN.test(result.uuid || "")) {
        throw new GenymotionApiError(
          "PROVIDER_INVALID_RESPONSE",
          201,
          "Genymotion did not return a valid instance identifier.",
        );
      }

      return result;
    },

    async getInstance(instanceUuid) {
      const uuid = requiredUuid(instanceUuid, "instanceUuid");
      const result = await request(`/v1/instances/${uuid}`);
      if (!result || result.uuid !== uuid) {
        throw new GenymotionApiError(
          "PROVIDER_INVALID_RESPONSE",
          200,
          "Genymotion returned a different instance identifier.",
        );
      }
      return result;
    },

    async getInstanceAccessToken(instanceUuid) {
      const uuid = requiredUuid(instanceUuid, "instanceUuid");
      const result = await request("/v1/instances/access-token", {
        method: "POST",
        body: { instance_uuid: uuid },
      });

      return requiredString(result?.access_token, "access_token", 4096);
    },

    async getPlayerConnection(instanceUuid) {
      const instance = await this.getInstance(instanceUuid);
      const token = await this.getInstanceAccessToken(instanceUuid);

      if (typeof instance.state !== "string" || instance.state.toUpperCase() !== "ONLINE") {
        const error = new Error("The Genymotion instance is not yet online.");
        error.code = "INSTANCE_NOT_READY";
        error.state = instance.state || "UNKNOWN";
        throw error;
      }

      return {
        instanceUuid,
        state: instance.state,
        webrtcAddress: secureWebSocketUrl(instance.webrtc_url, "webrtc_url"),
        fileUploadUrl: secureWebSocketUrl(instance.file_upload_url, "file_upload_url"),
        token,
      };
    },

    async saveInstance(instanceUuid, {
      action = "SAVE_AS",
      newRecipeName,
      newOsImageName,
    } = {}) {
      const uuid = requiredUuid(instanceUuid, "instanceUuid");
      if (action !== "SAVE" && action !== "SAVE_AS") {
        const error = new TypeError("Save action must be SAVE or SAVE_AS.");
        error.code = "INVALID_PROVIDER_INPUT";
        throw error;
      }

      const body = { action };
      if (newRecipeName !== undefined) {
        body.new_recipe_name = requiredString(newRecipeName, "newRecipeName", 128);
      }
      if (newOsImageName !== undefined) {
        body.new_os_image_name = requiredString(newOsImageName, "newOsImageName", 128);
      }

      if (action === "SAVE_AS" && (!body.new_recipe_name || !body.new_os_image_name)) {
        const error = new TypeError("SAVE_AS requires new recipe and OS image names.");
        error.code = "INVALID_PROVIDER_INPUT";
        throw error;
      }

      await request(`/v1/instances/${uuid}/save`, {
        method: "POST",
        body,
        allowNoContent: true,
      });

      return {
        instanceUuid: uuid,
        action,
        saved: true,
        // Genymotion returns 204 and does not return the new recipe identifier here.
        // The caller must refresh the user's recipes list to discover the saved recipe.
        requiresRecipeRefresh: action === "SAVE_AS",
      };
    },

    async stopDisposableInstance(instanceUuid) {
      const uuid = requiredUuid(instanceUuid, "instanceUuid");
      return request(`/v1/instances/${uuid}/stop-disposable`, {
        method: "POST",
        body: {},
      });
    },
  });
}
