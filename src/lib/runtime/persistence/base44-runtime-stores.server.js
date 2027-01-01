function requiredId(value, field) {
  if (typeof value !== "string" || !value.trim() || value.length > 128) {
    const error = new TypeError(field + " is required.");
    error.code = "INVALID_RUNTIME_STORE_INPUT";
    throw error;
  }
  return value.trim();
}

function createOwnerScopedEntityStore(entity, ownerId, name) {
  if (!entity || typeof entity.filter !== "function" || typeof entity.create !== "function" || typeof entity.update !== "function") {
    throw new TypeError(name + " entity does not implement the required Base44 methods.");
  }

  async function get(id) {
    const recordId = requiredId(id, "id");
    const records = await entity.filter({ id: recordId, owner_id: ownerId }, null, 1, 0);
    return Array.isArray(records) && records.length === 1 ? records[0] : null;
  }

  return Object.freeze({
    async create(record) {
      if (!record || record.owner_id !== ownerId) {
        const error = new Error(name + " records must be created for the authenticated owner.");
        error.code = "RUNTIME_STORE_OWNER_MISMATCH";
        throw error;
      }
      const { id: _id, created_by_id: _createdById, ...data } = record;
      return entity.create({ ...data, owner_id: ownerId });
    },
    get,
    async listRecent(limit = 501) {
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
        const error = new TypeError("A valid runtime history limit is required.");
        error.code = "INVALID_RUNTIME_STORE_INPUT";
        throw error;
      }
      // This query is always owner-scoped before service-role access is used.
      return entity.filter({ owner_id: ownerId }, "-created_date", limit, 0);
    },
    async update(id, patch) {
      const recordId = requiredId(id, "id");
      const existing = await get(recordId);
      if (!existing) {
        const error = new Error(name + " record was not found for this owner.");
        error.code = "RUNTIME_STORE_RECORD_NOT_FOUND";
        throw error;
      }
      if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
        const error = new TypeError("A record patch object is required.");
        error.code = "INVALID_RUNTIME_STORE_INPUT";
        throw error;
      }
      if ((patch.owner_id && patch.owner_id !== ownerId) || (patch.id && patch.id !== recordId)) {
        const error = new Error("The owner or record identifier cannot be changed.");
        error.code = "RUNTIME_STORE_IDENTITY_IMMUTABLE";
        throw error;
      }
      const { id: _id, owner_id: _ownerId, created_by_id: _createdById, ...data } = patch;
      return entity.update(recordId, data);
    },
  });
}

/**
 * Builds persistence stores bound to an authenticated owner. All queries go
 * through Base44 service role (admin) but are still explicitly owner-scoped;
 * entity RLS must retain admin access for these server operations.
 */
export function createBase44RuntimeStores(base44, ownerId) {
  const safeOwnerId = requiredId(ownerId, "ownerId");
  const serviceEntities = base44?.asServiceRole?.entities;
  if (!serviceEntities) {
    const error = new TypeError("Base44 service-role entities are unavailable in this context.");
    error.code = "RUNTIME_STORE_SERVICE_ROLE_UNAVAILABLE";
    throw error;
  }
  return Object.freeze({
    backupStore: createOwnerScopedEntityStore(serviceEntities.AndroidRuntimeBackup, safeOwnerId, "AndroidRuntimeBackup"),
    sessionStore: createOwnerScopedEntityStore(serviceEntities.AndroidRuntimeSession, safeOwnerId, "AndroidRuntimeSession"),
  });
}