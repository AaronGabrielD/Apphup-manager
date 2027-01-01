import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";

const applicationIdSchema = z.object({
  applicationId: z.string().min(1).max(128),
});

function httpError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

async function requireOwnedApplication(base44, userId, applicationId) {
  let application;
  try {
    application = await base44.entities.Application.get(applicationId);
  } catch (error) {
    if (error?.status === 404) throw httpError(404, "APPLICATION_NOT_FOUND", "No se encontró la aplicación.");
    throw error;
  }
  if (application.created_by_id !== userId) {
    throw httpError(403, "APPLICATION_ACCESS_DENIED", "Solo el propietario puede consultar los respaldos Android de esta aplicación.");
  }
  return application;
}

function toBackupSummary(record) {
  return {
    id: record.id,
    application_id: record.application_id,
    version_id: record.version_id,
    session_id: record.session_id,
    provider: record.provider,
    backup_kind: record.backup_kind || "provider_recipe",
    recipe_name: record.recipe_name || "",
    os_image_name: record.os_image_name || "",
    source_package_name: record.source_package_name || "",
    status: record.status,
    failure_code: record.failure_code || "",
    created_at: record.created_at || record.created_date || "",
    last_verified_at: record.last_verified_at || "",
  };
}

function toRuntimeSessionSummary(record) {
  return {
    id: record.id,
    application_id: record.application_id,
    version_id: record.version_id || "",
    version_number: record.version_number || "",
    package_name: record.package_name || "",
    provider: record.provider || "",
    state: record.state || "unknown",
    reserved_minutes: Number.isFinite(record.reserved_minutes) ? record.reserved_minutes : 0,
    started_at: record.started_at || "",
    ended_at: record.ended_at || "",
    failure_code: record.failure_code || "",
    last_provider_state: record.last_provider_state || "",
    created_at: record.created_at || record.created_date || "",
  };
}

/** Lists only the authenticated owner’s Android snapshots for one app. */
export const listAndroidRuntimeBackups = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(applicationIdSchema)
  .handler(async ({ data, context }) => {
    const base44 = context.getBase44();
    await requireOwnedApplication(base44, context.user.id, data.applicationId);
    const records = await base44.asServiceRole.entities.AndroidRuntimeBackup.filter(
      { owner_id: context.user.id, application_id: data.applicationId },
      "-created_date",
      100,
      0,
    );
    return records.map(toBackupSummary);
  });

/** Lists only the authenticated owner's Android sessions for one app. */
export const listAndroidRuntimeSessions = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(applicationIdSchema)
  .handler(async ({ data, context }) => {
    const base44 = context.getBase44();
    await requireOwnedApplication(base44, context.user.id, data.applicationId);
    const records = await base44.asServiceRole.entities.AndroidRuntimeSession.filter(
      { owner_id: context.user.id, application_id: data.applicationId },
      "-created_date",
      50,
      0,
    );
    // Do not send provider_session_id or provider credentials to the browser.
    return records.map(toRuntimeSessionSummary);
  });

/**
 * Explicit capability discovery. The current Cloudflare Worker cannot spawn
 * the gmsaas CLI, and no trusted external runner/Genymotion credentials are
 * configured in this repository. Do not advertise save/restore as available.
 */
export const getAndroidPersistenceCapabilities = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(applicationIdSchema)
  .handler(async ({ data, context }) => {
    const base44 = context.getBase44();
    await requireOwnedApplication(base44, context.user.id, data.applicationId);
    return {
      provider: "genymotion-saas",
      backupHistoryAvailable: true,
      snapshotSaveAvailable: false,
      snapshotRestoreAvailable: false,
      reasonCode: "BACKUP_RUNNER_NOT_CONFIGURED",
      message: "El guardado/restauración requiere un ejecutor externo de gmsaas y credenciales de Genymotion; no hay ninguno configurado.",
    };
  });