export const RUNTIME_BACKUP_STATES = Object.freeze({
  SAVING: "saving",
  READY: "ready",
  FAILED: "failed",
});

export const RUNTIME_BACKUP_KINDS = Object.freeze({
  PROVIDER_RECIPE: "provider_recipe",
  APPLICATION_EXPORT: "application_export",
});

const VALID_STATES = new Set(Object.values(RUNTIME_BACKUP_STATES));
const VALID_KINDS = new Set(Object.values(RUNTIME_BACKUP_KINDS));

function requiredString(value, field, maxLength = 256) {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > maxLength) {
    const error = new TypeError("Invalid backup field: " + field);
    error.code = "INVALID_BACKUP_INPUT";
    throw error;
  }
  return value.trim();
}

function requireSha256(value) {
  const hash = requiredString(value, "sha256", 64).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) {
    const error = new TypeError("Backup SHA-256 must contain exactly 64 hexadecimal characters.");
    error.code = "INVALID_BACKUP_CHECKSUM";
    throw error;
  }
  return hash;
}

function safeFailureCode(error) {
  const candidate = typeof error?.code === "string" ? error.code : "";
  return /^[A-Z0-9_]{1,64}$/.test(candidate) ? candidate : "BACKUP_FAILED";
}

export function createRuntimeBackupRecord(input, now = new Date().toISOString()) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    const error = new TypeError("A backup input object is required.");
    error.code = "INVALID_BACKUP_INPUT";
    throw error;
  }

  const kind = requiredString(input.backup_kind, "backup_kind", 32);
  if (!VALID_KINDS.has(kind)) {
    const error = new TypeError("Unsupported Android backup kind.");
    error.code = "UNSUPPORTED_BACKUP_KIND";
    throw error;
  }

  const provider = requiredString(input.provider, "provider", 64);
  if (provider !== "genymotion-saas") {
    const error = new TypeError("Unsupported Android backup provider.");
    error.code = "UNSUPPORTED_BACKUP_PROVIDER";
    throw error;
  }

  return {
    id: requiredString(input.id, "id", 128),
    owner_id: requiredString(input.owner_id, "owner_id", 128),
    application_id: requiredString(input.application_id, "application_id", 128),
    version_id: requiredString(input.version_id, "version_id", 128),
    session_id: requiredString(input.session_id, "session_id", 128),
    provider,
    backup_kind: kind,
    status: RUNTIME_BACKUP_STATES.SAVING,
    source_package_name: requiredString(input.source_package_name, "source_package_name", 256),
    recipe_uuid: "",
    recipe_name: "",
    os_image_name: "",
    backup_file_uri: "",
    backup_sha256: "",
    backup_size_bytes: 0,
    created_at: now,
    last_verified_at: "",
    failure_code: "",
  };
}

/** A snapshot is restorable only after its durable reference is validated. */
export function markRuntimeBackupReady(backup, artifact, now = new Date().toISOString()) {
  if (!backup || !VALID_STATES.has(backup.status)) {
    const error = new TypeError("A valid backup record is required.");
    error.code = "INVALID_BACKUP_RECORD";
    throw error;
  }
  if (backup.status !== RUNTIME_BACKUP_STATES.SAVING) {
    const error = new Error("Only a backup in the saving state can become ready.");
    error.code = "INVALID_BACKUP_TRANSITION";
    throw error;
  }
  if (!artifact || typeof artifact !== "object" || Array.isArray(artifact)) {
    const error = new TypeError("A verified backup artifact is required.");
    error.code = "INVALID_BACKUP_ARTIFACT";
    throw error;
  }

  if (backup.backup_kind === RUNTIME_BACKUP_KINDS.PROVIDER_RECIPE) {
    const recipeUuid = requiredString(artifact.recipeUuid, "recipeUuid", 36);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recipeUuid)) {
      const error = new TypeError("A provider recipe UUID v4 is required.");
      error.code = "INVALID_BACKUP_RECIPE_ID";
      throw error;
    }
    return {
      ...backup,
      status: RUNTIME_BACKUP_STATES.READY,
      recipe_uuid: recipeUuid,
      recipe_name: requiredString(artifact.recipeName, "recipeName", 128),
      os_image_name: requiredString(artifact.osImageName, "osImageName", 128),
      last_verified_at: now,
      failure_code: "",
    };
  }

  if (backup.backup_kind === RUNTIME_BACKUP_KINDS.APPLICATION_EXPORT) {
    const sizeBytes = artifact.sizeBytes;
    if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
      const error = new TypeError("Application export backup size must be a positive integer.");
      error.code = "INVALID_BACKUP_SIZE";
      throw error;
    }
    return {
      ...backup,
      status: RUNTIME_BACKUP_STATES.READY,
      backup_file_uri: requiredString(artifact.fileUri, "fileUri", 2048),
      backup_sha256: requireSha256(artifact.sha256),
      backup_size_bytes: sizeBytes,
      last_verified_at: now,
      failure_code: "",
    };
  }

  const error = new Error("The selected backup strategy is not supported.");
  error.code = "UNSUPPORTED_BACKUP_KIND";
  throw error;
}

export function markRuntimeBackupFailed(backup, error, now = new Date().toISOString()) {
  if (!backup || !VALID_STATES.has(backup.status)) {
    const invalid = new TypeError("A valid backup record is required.");
    invalid.code = "INVALID_BACKUP_RECORD";
    throw invalid;
  }
  if (backup.status !== RUNTIME_BACKUP_STATES.SAVING) {
    const invalid = new Error("Only a backup in the saving state can fail.");
    invalid.code = "INVALID_BACKUP_TRANSITION";
    throw invalid;
  }
  return {
    ...backup,
    status: RUNTIME_BACKUP_STATES.FAILED,
    failure_code: safeFailureCode(error),
    last_verified_at: now,
  };
}

export function assertRuntimeBackupRestorable(backup, { ownerId, applicationId, packageName } = {}) {
  if (!backup || typeof backup !== "object" || Array.isArray(backup)) {
    const error = new TypeError("A backup record is required.");
    error.code = "INVALID_BACKUP_RECORD";
    throw error;
  }
  if (backup.owner_id !== ownerId) {
    const error = new Error("This backup does not belong to the current owner.");
    error.code = "BACKUP_ACCESS_DENIED";
    throw error;
  }
  if (backup.application_id !== applicationId) {
    const error = new Error("This backup belongs to a different application.");
    error.code = "BACKUP_APPLICATION_MISMATCH";
    throw error;
  }
  if (backup.source_package_name !== packageName) {
    const error = new Error("The Android package does not match this backup.");
    error.code = "BACKUP_PACKAGE_MISMATCH";
    throw error;
  }
  if (backup.status !== RUNTIME_BACKUP_STATES.READY) {
    const error = new Error("Only a verified backup can be restored.");
    error.code = "BACKUP_NOT_READY";
    throw error;
  }

  if (backup.backup_kind === RUNTIME_BACKUP_KINDS.PROVIDER_RECIPE) {
    const recipeUuid = requiredString(backup.recipe_uuid, "recipe_uuid", 36);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(recipeUuid)) {
      const error = new Error("The saved recipe identifier is invalid.");
      error.code = "INVALID_BACKUP_RECIPE_ID";
      throw error;
    }
    return { kind: backup.backup_kind, recipeUuid };
  }

  if (backup.backup_kind === RUNTIME_BACKUP_KINDS.APPLICATION_EXPORT) {
    const fileUri = requiredString(backup.backup_file_uri, "backup_file_uri", 2048);
    const sha256 = requireSha256(backup.backup_sha256);
    if (!Number.isSafeInteger(backup.backup_size_bytes) || backup.backup_size_bytes <= 0) {
      const error = new Error("The application export backup has no valid size.");
      error.code = "INVALID_BACKUP_SIZE";
      throw error;
    }
    return { kind: backup.backup_kind, fileUri, sha256, sizeBytes: backup.backup_size_bytes };
  }

  const error = new Error("This backup kind cannot be restored.");
  error.code = "UNSUPPORTED_BACKUP_KIND";
  throw error;
}