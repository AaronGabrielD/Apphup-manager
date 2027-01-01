import { createGenymotionSaasClient } from "./genymotion-saas-client.js";
import { createGenymotionSaasProvider } from "./genymotion-saas-provider.js";
import { createGenymotionCliBackupAdapter } from "./genymotion-cli-backup-adapter.js";
import { createGenymotionBackupRunnerClient } from "./genymotion-backup-runner-client.js";

/**
 * Wires the Genymotion REST API to the trusted owner-operated gmsaas runner.
 * All credentials are explicit inputs supplied by server-side secret storage;
 * this module never reads them from the browser or from process.env.
 */
export function createGenymotionPersistenceBridge({
  apiToken,
  runnerUrl,
  runnerToken,
  providerTimeouts,
  fetchImpl = globalThis.fetch,
  runnerTimeoutMs = 180000,
} = {}) {
  const client = createGenymotionSaasClient({ apiToken, fetchImpl });
  const runnerClient = createGenymotionBackupRunnerClient({
    url: runnerUrl,
    token: runnerToken,
    fetchImpl,
    timeoutMs: runnerTimeoutMs,
  });
  const snapshotAdapter = createGenymotionCliBackupAdapter({
    execute: runnerClient.execute,
    listRecipes: (input) => client.listRecipes(input),
    timeoutMs: runnerTimeoutMs,
  });
  const provider = createGenymotionSaasProvider({
    client,
    providerTimeouts,
    snapshotAdapter,
    installer: ({ providerSessionId, packageName, signedApkUrl }) =>
      runnerClient.installApk({ instanceUuid: providerSessionId, packageName, signedApkUrl }),
    launcher: ({ providerSessionId, packageName }) =>
      runnerClient.launchApp({ instanceUuid: providerSessionId, packageName }),
  });

  return Object.freeze({
    provider,
    client,
    runnerClient,
    snapshotAdapter,
  });
}