import test from "node:test";
import assert from "node:assert/strict";
import { createGenymotionCliBackupAdapter } from "../../src/lib/runtime/providers/genymotion-cli-backup-adapter.js";

const INSTANCE_UUID = "62ec330e-47d2-4a6b-939f-122718505329";
const RECIPE_UUID = "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59";

test("runs gmsaas saveas with argv and verifies the custom recipe", async () => {
  const calls = [];
  const adapter = createGenymotionCliBackupAdapter({
    execute: async (input) => {
      calls.push(input);
      return { exitCode: 0, stdout: JSON.stringify({
        instance_uuid: INSTANCE_UUID + " ", recipe_name: "AppHub backup",
        osimage_name: "AppHub image", exit_code: 0,
      }) };
    },
    listRecipes: async (input) => {
      calls.push(input);
      return { results: [{ uuid: RECIPE_UUID, name: "AppHub backup" }] };
    },
  });
  const result = await adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  });
  assert.equal(calls[0].command, "gmsaas");
  assert.deepEqual(calls[0].args, [
    "--format", "json", "instances", "saveas", INSTANCE_UUID,
    "--osimage-name", "AppHub image", "--recipe-name", "AppHub backup",
  ]);
  assert.equal(result.saved, true);
  assert.equal(result.recipeUuid, RECIPE_UUID);
  assert.equal(result.instanceStopped, true);
});

test("fails closed when CLI reports failure", async () => {
  let lookupCalled = false;
  const adapter = createGenymotionCliBackupAdapter({
    execute: async () => ({ exitCode: 2, stdout: JSON.stringify({ exit_code: 2 }) }),
    listRecipes: async () => { lookupCalled = true; return { results: [] }; },
  });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  }), { code: "BACKUP_CLI_FAILED" });
  assert.equal(lookupCalled, false);
});

test("requires a uniquely found new recipe to mark it as restorable", async () => {
  const adapter = createGenymotionCliBackupAdapter({
    execute: async () => ({ exitCode: 0, stdout: JSON.stringify({
      instance_uuid: INSTANCE_UUID, recipe_name: "AppHub backup",
      osimage_name: "AppHub image", exit_code: 0,
    }) }),
    listRecipes: async () => ({ results: [] }),
  });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  }), (error) => error.code === "BACKUP_RECIPE_NOT_FOUND" && error.instanceStopped === true);
});

test("rejects unsafe names and malformed UUIDs before executing a process", async () => {
  let invoked = false;
  const adapter = createGenymotionCliBackupAdapter({
    execute: async () => { invoked = true; return {}; },
    listRecipes: async () => ({ results: [] }),
  });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "backup; rm -rf /", newOsImageName: "AppHub image",
  }), { code: "INVALID_BACKUP_NAME" });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: "invalid", newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  }), { code: "INVALID_BACKUP_INPUT" });
  assert.equal(invoked, false);
});
test("marks the instance as stopped when recipe lookup fails after a successful save", async () => {
  const adapter = createGenymotionCliBackupAdapter({
    execute: async () => ({ exitCode: 0, stdout: JSON.stringify({
      instance_uuid: INSTANCE_UUID, recipe_name: "AppHub backup",
      osimage_name: "AppHub image", exit_code: 0,
    }) }),
    listRecipes: async () => { throw new Error("temporary provider failure"); },
  });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  }), (error) => error.code === "BACKUP_RECIPE_LOOKUP_FAILED" && error.instanceStopped === true);
});

test("rejects a CLI result for a different instance", async () => {
  const adapter = createGenymotionCliBackupAdapter({
    execute: async () => ({ exitCode: 0, stdout: JSON.stringify({
      instance_uuid: "b9cf7b2c-4d11-4777-97c7-29d3b5c68d59",
      recipe_name: "AppHub backup", osimage_name: "AppHub image", exit_code: 0,
    }) }),
    listRecipes: async () => ({ results: [] }),
  });
  await assert.rejects(() => adapter.saveSessionState({
    providerSessionId: INSTANCE_UUID, newRecipeName: "AppHub backup", newOsImageName: "AppHub image",
  }), (error) => error.code === "BACKUP_CLI_RESULT_MISMATCH" && error.instanceStopped === true);
});
