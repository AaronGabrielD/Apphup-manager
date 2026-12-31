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
  return value.trim();
}

function safeFailureCode(error, fallback) {
  const candidate = typeof error?.code === "string" ? error.code : "";
  return /^[A-Z0-9_]{1,64}$/.test(candidate) ? candidate : fallback;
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
  requireStoreMethod(sessionStore, "create", "sessionStore");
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
      if (versionId && versionId !== session.version_id) {
        throw makeCodeError("SESSION_VERSION_MISMATCH", "The requested version does not match the Android session.");
      }
      if (packageName && packageName !== session.package_name) {
        throw makeCodeError("SESSION_PACKAGE_MISMATCH", "The requested package does not match the Android session.");
      }
      if (!provider || typeof provider.saveSessionState !== "function") {
        throw makeCodeError("PROVIDER_PERSISTENCE_UNAVAILABLE", "No verified snapshot adapter is configured. The session was not stopped.");
      }
      if (session.provider !== provider.id || !session.provider_session_id) {
        throw makeCodeError("SESSION_PROVIDER_MISMATCH", "The session provider does not match the configured adapter.");
      }

      // The session's persisted metadata is authoritative; caller-supplied values
      // are only consistency checks and can never rewrite its version or package.
      const draft = createRuntimeBackupRecord({
        id: safeId(createId),
        owner_id: ownerId,
        application_id: applicationId,
        version_id: session.version_id,
        session_id: sessionId,
        provider: provider.id,
        backup_kind: "provider_recipe",
        source_package_name: session.package_name,
      }, now());

      const created = await backupStore.create(draft);

      // Mark the session as stopping before invoking the paid provider operation.
      // This is a best-effort duplicate-click guard; Base44 does not expose a
      // compare-and-swap primitive, so it is not a distributed lock.
      try {
        await sessionStore.update(session.id, {
          state: "stopping",
          last_provider_state: "SAVE_REQUESTED",
          updated_at: now(),
        });
      } catch {
        try {
          await backupStore.update(created.id, markRuntimeBackupFailed(
            created,
            { code: "SESSION_SAVE_LOCK_FAILED" },
            now(),
          ));
        } catch {
          throw makeCodeError("BACKUP_RECORD_SYNC_FAILED", "The save request could not be recorded safely.");
        }
        throw makeCodeError("SESSION_SAVE_LOCK_FAILED", "The session could not be reserved for saving. No provider operation was started.");
      }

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
        let sessionSyncError = null;
        try {
          await backupStore.update(created.id, failed);
        } catch (persistError) {
          backupSyncError = persistError;
        }

        const instanceWasStopped = providerStopped || error?.instanceStopped === true;
        try {
          await sessionStore.update(session.id, {
            state: instanceWasStopped ? "stopped" : "stopping",
            ...(instanceWasStopped ? { ended_at: now() } : {}),
            last_provider_state: instanceWasStopped
              ? "SAVED_UNVERIFIED"
              : "SAVE_FAILED_STATE_UNCONFIRMED",
            failure_code: safeFailureCode(error, "BACKUP_RECIPE_UNVERIFIED"),
          });
        } catch (persistError) {
          sessionSyncError = persistError;
        }

        if (backupSyncError) {
          throw makeCodeError(
            "BACKUP_RECORD_SYNC_FAILED",
            "The provider operation failed and the backup record could not be synchronized.",
          );
        }
        if (sessionSyncError) {
          throw makeCodeError(
            "BACKUP_SESSION_SYNC_FAILED",
            "The backup failed and the session state could not be synchronized. Check the provider before retrying.",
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

    async restoreSnapshot({
      backupId,
      ownerId,
      applicationId,
      packageName,
      reservedMinutes,
      estimatedCostCents,
    } = {}) {
      const backup = await backupStore.get(backupId);
      if (!backup) throw makeCodeError("BACKUP_NOT_FOUND", "The Android backup was not found.");

      const sourcePackageName = backup.source_package_name;
      if (typeof sourcePackageName !== "string" || !sourcePackageName.trim()) {
        throw makeCodeError("BACKUP_PACKAGE_MISSING", "The saved backup has no verified Android package metadata.");
      }
      // Validate ownership and backup readiness before inspecting other metadata.
      const source = assertRuntimeBackupRestorable(backup, {
        ownerId,
        applicationId,
        packageName: sourcePackageName,
      });
      if (packageName && packageName !== sourcePackageName) {
        throw makeCodeError("BACKUP_PACKAGE_MISMATCH", "The Android package does not match this backup.");
      }
      if (typeof backup.version_id !== "string" || !backup.version_id.trim()) {
        throw makeCodeError("BACKUP_VERSION_MISSING", "The saved backup has no associated application version.");
      }

      // Backup metadata is the source of truth; the browser cannot choose the
      // package name or version to associate with a restored device.
      if (source.kind !== "provider_recipe") {
        throw makeCodeError("BACKUP_RESTORE_ADAPTER_UNAVAILABLE", "This backup format has no configured Android restore adapter.");
      }
      if (!provider || typeof provider.restoreSessionState !== "function") {
        throw makeCodeError("PROVIDER_RESTORE_UNAVAILABLE", "The configured provider cannot restore saved recipes.");
      }
      if (provider.id !== backup.provider) {
        throw makeCodeError("BACKUP_PROVIDER_MISMATCH", "The backup belongs to a different provider.");
      }
      if (!Number.isFinite(reservedMinutes) || reservedMinutes < 0 || !Number.isFinite(estimatedCostCents) || estimatedCostCents < 0) {
        throw makeCodeError("INVALID_RESTORE_USAGE_RESERVATION", "A trusted non-negative usage reservation is required before restoring a device.");
      }

      const newSession = await sessionStore.create({
        owner_id: ownerId,
        application_id: applicationId,
        version_id: backup.version_id,
        package_name: sourcePackageName,
        provider: backup.provider,
        provider_recipe_uuid: source.recipeUuid,
        state: "provisioning",
        reserved_minutes: reservedMinutes,
        estimated_cost_cents: estimatedCostCents,
        last_provider_state: "RESTORE_QUEUED",
      });
      if (!newSession?.id) {
        throw makeCodeError("RESTORE_SESSION_CREATE_FAILED", "The restore session could not be recorded.");
      }

      let createdDevice;
      try {
        createdDevice = await provider.restoreSessionState({
          recipeUuid: source.recipeUuid,
          sessionId: newSession.id,
        });
        if (typeof createdDevice?.providerSessionId !== "string" || !createdDevice.providerSessionId) {
          throw makeCodeError("RESTORE_PROVIDER_INVALID_RESPONSE", "The provider did not return a valid Android instance.");
        }
      } catch (error) {
        const failureCode = safeFailureCode(error, "RESTORE_PROVIDER_FAILED");
        await sessionStore.update(newSession.id, {
          state: "failed",
          failure_code: failureCode,
          last_provider_state: "RESTORE_FAILED",
          ended_at: now(),
        });
        throw error;
      }

      try {
        const updated = await sessionStore.update(newSession.id, {
          provider_session_id: createdDevice.providerSessionId,
          state: "provisioning",
          last_provider_state: createdDevice.providerState || "CREATING",
        });
        return {
          session: updated,
          providerSessionId: createdDevice.providerSessionId,
          providerState: createdDevice.providerState || "CREATING",
        };
      } catch {
        // A device without a persisted session record can continue billing.
        // Try to stop it immediately rather than orphaning a paid VM.
        let stopped = false;
        if (typeof provider.stopSession === "function") {
          try {
            await provider.stopSession(createdDevice.providerSessionId);
            stopped = true;
          } catch {
            stopped = false;
          }
        }
        try {
          await sessionStore.update(newSession.id, {
            state: "failed",
            provider_session_id: createdDevice.providerSessionId,
            failure_code: stopped ? "RESTORE_SESSION_SYNC_FAILED" : "RESTORE_ORPHAN_DEVICE_POSSIBLE",
            last_provider_state: stopped ? "STOPPED_AFTER_SYNC_ERROR" : "SYNC_ERROR_STOP_UNCONFIRMED",
            ended_at: now(),
          });
        } catch {
          // The service cannot claim cleanup when the session store is unavailable.
        }
        throw makeCodeError(
          stopped ? "RESTORE_SESSION_SYNC_FAILED" : "RESTORE_ORPHAN_DEVICE_POSSIBLE",
          stopped
            ? "The new Android device was stopped because its session record could not be saved."
            : "The new Android device was created, but its session record failed to save and stopping it could not be confirmed.",
        );
      }
    }
  });
}
