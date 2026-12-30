import { createBase44RuntimeStores } from "./base44-runtime-stores.server.js";
import { createRuntimePersistenceService } from "./runtime-persistence-service.js";

/** Binds the pure persistence service to the authenticated owner’s Base44 records. */
export function createBase44RuntimePersistenceService({
  base44,
  ownerId,
  provider,
  createId,
  now,
} = {}) {
  const stores = createBase44RuntimeStores(base44, ownerId);
  const service = createRuntimePersistenceService({
    provider,
    backupStore: stores.backupStore,
    sessionStore: stores.sessionStore,
    createId,
    now,
  });
  return Object.freeze({ ...stores, service });
}