import test from "node:test";
import assert from "node:assert/strict";
import {
  createRuntimeBackupRecord, markRuntimeBackupReady, markRuntimeBackupFailed,
  assertRuntimeBackupRestorable,
} from "../../src/lib/runtime/persistence/backup-lifecycle.js";

const input = {
  id: "backup-1", owner_id: "user-1", application_id: "app-1", version_id: "v1",
  session_id: "s1", provider: "genymotion-saas", backup_kind: "provider_recipe",
  source_package_name: "com.example.test",
};
const uuid = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";

test("creates a private snapshot draft with no false durable reference", () => {
  const backup = createRuntimeBackupRecord(input);
  assert.equal(backup.status, "saving");
  assert.equal(backup.owner_id, "user-1");
  assert.equal(backup.recipe_uuid, "");
});

test("marks a provider recipe ready only with an actual recipe UUID and names", () => {
  const draft = createRuntimeBackupRecord(input);
  const ready = markRuntimeBackupReady(draft, {
    recipeUuid: uuid, recipeName: "AppHub backup", osImageName: "Android image",
  });
  assert.equal(ready.status, "ready");
  assert.equal(assertRuntimeBackupRestorable(ready, {
    ownerId: "user-1", applicationId: "app-1", packageName: "com.example.test",
  }).recipeUuid, uuid);
});

test("refuses to mark a snapshot ready without a concrete artifact", () => {
  const draft = createRuntimeBackupRecord(input);
  assert.throws(() => markRuntimeBackupReady(draft, {}), { code: "INVALID_BACKUP_INPUT" });
});

test("retains a safe failure code without provider messages", () => {
  const failed = markRuntimeBackupFailed(createRuntimeBackupRecord(input), {
    code: "BACKUP_CLI_FAILED", message: "token=private-secret",
  });
  assert.equal(failed.status, "failed");
  assert.equal(failed.failure_code, "BACKUP_CLI_FAILED");
  assert.equal(JSON.stringify(failed).includes("private-secret"), false);
});

test("blocks cross-owner, cross-application and wrong-package restores", () => {
  const ready = markRuntimeBackupReady(createRuntimeBackupRecord(input), {
    recipeUuid: uuid, recipeName: "AppHub backup", osImageName: "Android image",
  });
  assert.throws(() => assertRuntimeBackupRestorable(ready, {
    ownerId: "user-2", applicationId: "app-1", packageName: "com.example.test",
  }), { code: "BACKUP_ACCESS_DENIED" });
  assert.throws(() => assertRuntimeBackupRestorable(ready, {
    ownerId: "user-1", applicationId: "app-2", packageName: "com.example.test",
  }), { code: "BACKUP_APPLICATION_MISMATCH" });
  assert.throws(() => assertRuntimeBackupRestorable(ready, {
    ownerId: "user-1", applicationId: "app-1", packageName: "com.other.app",
  }), { code: "BACKUP_PACKAGE_MISMATCH" });
  assert.throws(() => assertRuntimeBackupRestorable({ ...ready, status: "failed" }, {
    ownerId: "user-1", applicationId: "app-1", packageName: "com.example.test",
  }), { code: "BACKUP_NOT_READY" });
});

test("validates SHA-256 and size for application export backups", () => {
  const draft = createRuntimeBackupRecord({ ...input, backup_kind: "application_export" });
  assert.throws(() => markRuntimeBackupReady(draft, {
    fileUri: "private://backup.zip", sha256: "bad", sizeBytes: 1024,
  }), { code: "INVALID_BACKUP_CHECKSUM" });
  assert.throws(() => markRuntimeBackupReady(draft, {
    fileUri: "private://backup.zip", sha256: "a".repeat(64), sizeBytes: 0,
  }), { code: "INVALID_BACKUP_SIZE" });
});