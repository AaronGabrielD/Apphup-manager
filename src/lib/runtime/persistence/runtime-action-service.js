import { evaluateTrustedRuntimeRestore, RUNTIME_USAGE_LIMITS } from "./runtime-action-policy.js";

function actionError(code, message, reasons = []) {
  const error = new Error(message);
  error.code = code;
  error.reasons = reasons;
  return error;
}

function requireMethod(value, method, name) {
  if (!value || typeof value[method] !== "function") {
    throw new TypeError(name + " must implement " + method + "().");
  }
}

/**
 * Wraps the lower-level persistence service with trusted usage authorization.
 *
 * The sessionStore must already be scoped to the authenticated owner. The
 * browser may request a duration but cannot supply price, estimated cost,
 * monthly totals, active-session count, or the accounting history.
 */
export function createRuntimeActionService({
  persistenceService,
  sessionStore,
  config,
  now = () => new Date(),
} = {}) {
  requireMethod(persistenceService, "saveSessionSnapshot", "persistenceService");
  requireMethod(persistenceService, "restoreSnapshot", "persistenceService");
  requireMethod(sessionStore, "listRecent", "sessionStore");

  return Object.freeze({
    async saveSessionSnapshot(input = {}) {
      return persistenceService.saveSessionSnapshot(input);
    },

    async restoreSnapshot({
      backupId,
      ownerId,
      applicationId,
      requestedMinutes = RUNTIME_USAGE_LIMITS.maxSessionMinutes,
    } = {}) {
      if (typeof backupId !== "string" || !backupId.trim() || backupId.length > 128) {
        throw actionError("INVALID_BACKUP_ID", "Selecciona un respaldo válido.");
      }
      if (typeof ownerId !== "string" || !ownerId.trim() || ownerId.length > 128) {
        throw actionError("INVALID_OWNER_ID", "No se pudo verificar el propietario.");
      }
      if (typeof applicationId !== "string" || !applicationId.trim() || applicationId.length > 128) {
        throw actionError("INVALID_APPLICATION_ID", "No se pudo verificar la aplicación.");
      }
      if (!Number.isInteger(requestedMinutes) || requestedMinutes < 1
        || requestedMinutes > RUNTIME_USAGE_LIMITS.maxSessionMinutes) {
        throw actionError(
          "INVALID_RESTORE_DURATION",
          "La duración solicitada supera el límite de la política de uso.",
        );
      }

      let records;
      try {
        records = await sessionStore.listRecent(RUNTIME_USAGE_LIMITS.maxUsageRecords + 1);
      } catch {
        throw actionError(
          "USAGE_HISTORY_UNAVAILABLE",
          "No se pudo verificar el historial de consumo. La restauración fue bloqueada.",
        );
      }

      const authorization = evaluateTrustedRuntimeRestore({
        records,
        requestedMinutes,
        config,
        now: now(),
      });
      if (!authorization.allowed) {
        throw actionError(
          "RUNTIME_RESTORE_NOT_AUTHORIZED",
          "La restauración no está autorizada por la política de uso y presupuesto.",
          authorization.reasons,
        );
      }

      // These are trusted server-computed accounting values. Unknown caller
      // properties such as estimatedCostCents are deliberately discarded.
      return persistenceService.restoreSnapshot({
        backupId: backupId.trim(),
        ownerId: ownerId.trim(),
        applicationId: applicationId.trim(),
        reservedMinutes: requestedMinutes,
        estimatedCostCents: authorization.estimatedCostCents,
      });
    },
  });
}
