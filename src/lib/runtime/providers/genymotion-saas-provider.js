import { assertRuntimeProvider } from "../provider-contract.js";

/**
 * Runtime adapter that orchestrates the Genymotion SaaS API client.
 *
 * APK installation and app launch use an injected device bridge. The official
 * Web Player provides a user-operated file upload widget; it is intentionally
 * not represented as a server-side install operation here.
 */
export function createGenymotionSaasProvider({
  client,
  installer,
  launcher,
  snapshotAdapter,
  providerTimeouts,
  instanceNamePrefix = "apphub",
} = {}) {
  if (!client || typeof client.startDisposableInstance !== "function") {
    const error = new TypeError("A Genymotion SaaS API client is required.");
    error.code = "INVALID_RUNTIME_PROVIDER";
    throw error;
  }

  if (!providerTimeouts || typeof providerTimeouts !== "object") {
    const error = new TypeError("Provider timeouts must be configured explicitly.");
    error.code = "TIMEOUT_CONFIGURATION_REQUIRED";
    throw error;
  }

  const provider = {
    id: "genymotion-saas",

    async createSession(input) {
      const recipeUuid = input?.recipeUuid;
      const sessionId = input?.sessionId;
      if (typeof sessionId !== "string" || !sessionId.trim()) {
        const error = new TypeError("A runtime session id is required.");
        error.code = "INVALID_SESSION_INPUT";
        throw error;
      }

      const safeSuffix = sessionId.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 32);
      if (!safeSuffix) {
        const error = new TypeError("The runtime session id is invalid.");
        error.code = "INVALID_SESSION_INPUT";
        throw error;
      }

      const instance = await client.startDisposableInstance({
        recipeUuid,
        instanceName: `${instanceNamePrefix}-${safeSuffix}`.slice(0, 64),
        timeouts: providerTimeouts,
      });

      return {
        providerSessionId: instance.uuid,
        providerState: instance.state,
        providerName: instance.name,
      };
    },

    async getSession(providerSessionId) {
      const instance = await client.getInstance(providerSessionId);
      return {
        providerSessionId: instance.uuid,
        providerState: instance.state,
        providerName: instance.name,
        webrtcAddressAvailable: Boolean(instance.webrtc_url),
        fileUploadAvailable: Boolean(instance.file_upload_url),
        recipeUuid: instance.recipe_uuid || null,
      };
    },

    async getStreamConnection(providerSessionId) {
      return client.getPlayerConnection(providerSessionId);
    },

    async installApk({ providerSessionId, file }) {
      if (typeof installer !== "function") {
        const error = new Error(
          "APK installation must be performed through the Genymotion Web Player upload widget or a configured device bridge.",
        );
        error.code = "INSTALL_REQUIRES_DEVICE_BRIDGE";
        throw error;
      }
      return installer({ providerSessionId, file });
    },

    async launchApp({ providerSessionId, packageName }) {
      if (typeof launcher !== "function") {
        const error = new Error(
          "Application launch requires a configured device bridge or explicit user interaction in the Android player.",
        );
        error.code = "LAUNCH_REQUIRES_DEVICE_BRIDGE";
        throw error;
      }
      return launcher({ providerSessionId, packageName });
    },

    async stopSession(providerSessionId) {
      return client.stopDisposableInstance(providerSessionId);
    },

    ...(snapshotAdapter && typeof snapshotAdapter.saveSessionState === "function"
      ? {
          async saveSessionState(providerSessionId, target = {}) {
            return snapshotAdapter.saveSessionState({
              providerSessionId,
              newRecipeName: target.newRecipeName,
              newOsImageName: target.newOsImageName,
            });
          },
        }
      : {}),

    async restoreSessionState({ recipeUuid, sessionId }) {
      // Restoration is a new disposable instance started from a verified saved recipe.
      return provider.createSession({ recipeUuid, sessionId });
    },
  };

  return assertRuntimeProvider(provider);
}
