import {
  assertRuntimeBackupRestorable,
  createRuntimeBackupRecord,
  markRuntimeBackupFailed,
  markRuntimeBackupReady,
} from "./backup-lifecycle.js";

function makeCodeError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function requireStoreMethod(store, method, label) {
  if (!store || typeof store[method] !== "function") {
    throw new TypeError(label + " must implement " + method + "().");
  }
}

function safeId(createId) {
  const value = createId();
  if (typeof value !== "string" || !value.trim() || value.length > 128) {
    throw makeCodeError("INVALID_BACKUP_ID", "A valid backup identifier could not be generated.");
  }
  return value;
}

/**
 * Persistence orchestration. Both stores must scope reads and writes to the
 * authenticated owner. Provider adapters may be omitted; save/restore then fail closed.
 */
export function createRuntimePersistenceService({
  provider,
  backupStore,
  sessionStore,
  createId = () => crypto.randomUUID(),
  now = () => new Date().toISOString(),
} = {}) {
  requireStoreMethod(backupStore, "create", "backupStore");
  requireStoreMethod(backupStore, "get", "backupStore");
  requireStoreMethod(backupStore, "update", "backupStore");
  requireStoreMethod(sessionStore, "get", "sessionStore");
  requireStoreMethod(sessionStore, "update", "sessionStore");

  return Object.freeze({
    async saveSessionSnapshot({
      sessionId, ownerId, applicationId, versionId, packageName, recipeName, osImageName,
    } = {}) {
      const session = await sessionStore.get(sessionId);
      if (!session) throw makeCodeError("SESSION_NOT_FOUND", "The Android session was not found.");
      const sessionOwner = session.owner_id || session.created_by_id;
      if (sessionOwner !== ownerId || session.application_id !== applicationId) {
        throw makeCodeError("SESSION_ACCESS_DENIED", "The Android session does not belong to this owner or application.");
      }
      if (session.state !== "running") {
        throw makeCodeError("SESSION_NOT_RUNNING", "Only a running Android session can be saved.");
      }
      if (!provider || typeof provider.saveSessionState !== "function") {
        throw makeCodeError("PROVIDER_PERSISTENCE_UNAVAILABLE", "No verified snapshot adapter is configured. The session was not stopped.");
      }
      if (session.provider !== provider.id || !session.provider_session_id) {
        throw makeCodeError("SESSION_PROVIDER_MISMATCH", "The session provider does not match the configured adapter.");
      }

      const draft = createRuntimeBackupRecord({
        id: safeId(createId),
        owner_id: ownerId,
        application_id: applicationId,
        version_id: versionId || session.version_id,
        session_id: sessionId,
        provider: provider.id,
        backup_kind: "provider_recipe",
        source_package_name: packageName || session.package_name,
      }, now());

      const created = await backupStore.create(draft);
      let providerStopped = false;
      let ready;
      try {
        const artifact = await provider.saveSessionState(session.provider_session_id, {
          action: "SAVE_AS",
          newRecipeName: recipeName,
          newOsImageName: osImageName,
        });
        providerStopped = artifact?.instanceStopped === true;
        if (!artifact?.saved || !providerStopped) {
          throw makeCodeError("BACKUP_PROVIDER_UNCONFIRMED", "The provider did not confirm a saved snapshot and stopped instance.");
        }

        ready = markRuntimeBackupReady(created, {
          recipeUuid: artifact.recipeUuid,
          recipeName: artifact.recipeName || recipeName,
          osImageName: artifact.osImageName || osImageName,
        }, now());
        await backupStore.update(created.id, ready);
      } catch (error) {
        const failed = markRuntimeBackupFailed(created, error, now());
        let backupSyncError = null;
        try {
          await backupStore.update(created.id, failed);
        } catch (persistError) {
          backupSyncError = persistError;
        }
        if (providerStopped || error?.instanceStopped === true) {
          await sessionStore.update(session.id, {
            state: "stopped",
            ended_at: now(),
            last_provider_state: "SAVED_UNVERIFIED",
            failure_code: error?.code || "BACKUP_RECIPE_UNVERIFIED",
          });
        }
        if (backupSyncError) {
          throw makeCodeError(
            "BACKUP_RECORD_SYNC_FAILED",
            "The provider operation failed and the backup record could not be synchronized.",
          );
        }
        throw error;
      }

      // Keep a verified backup READY if syncing the separate session row fails.
      // The provider has already stopped the disposable instance.
      try {
        await sessionStore.update(session.id, {
          state: "stopped",
          saved_backup_id: created.id,
          ended_at: now(),
          last_provider_state: "SAVED",
        });
      } catch {
        throw makeCodeError(
          "BACKUP_SESSION_SYNC_FAILED",
          "The snapshot is ready, but the session record could not be synchronized. The device is stopped.",
        );
      }
      return ready;
    },

    async restoreSnapshot({ backupId, ownerId, applicationId, packageName, sessionId } = {}) {
      const backup = await backupStore.get(backupId);
      if (!backup) throw makeCodeError("BACKUP_NOT_FOUND", "The Android backup was not found.");
      const source = assertRuntimeBackupRestorable(backup, { ownerId, applicationId, packageName });
      if (source.kind !== "provider_recipe") {
        throw makeCodeError("BACKUP_RESTORE_ADAPTER_UNAVAILABLE", "This backup format has no configured Android restore adapter.");
      }
      if (!provider || typeof provider.restoreSessionState !== "function") {
        throw makeCodeError("PROVIDER_RESTORE_UNAVAILABLE", "The configured provider cannot restore saved recipes.");
      }
      if (provider.id !== backup.provider) {
        throw makeCodeError("BACKUP_PROVIDER_MISMATCH", "The backup belongs to a different provider.");
      }
      return provider.restoreSessionState({ recipeUuid: source.recipeUuid, sessionId });
    },
  });
}