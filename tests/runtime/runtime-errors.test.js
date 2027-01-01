import test from "node:test";
import assert from "node:assert/strict";

import {
  RUNTIME_ERROR_CODES,
  toPublicRuntimeError,
} from "../../src/lib/runtime/runtime-errors.js";

test("maps known provider failures to safe public messages", () => {
  const result = toPublicRuntimeError({
    code: RUNTIME_ERROR_CODES.PROVIDER_QUOTA,
    message: "account=private token=do-not-expose",
  });

  assert.equal(result.code, RUNTIME_ERROR_CODES.PROVIDER_QUOTA);
  assert.equal(result.retryable, false);
  assert.equal(result.message.includes("do-not-expose"), false);
  assert.equal(result.message.includes("private"), false);
});

test("unknown errors become generic and non-sensitive", () => {
  const result = toPublicRuntimeError({
    message: "https://internal.example/secret?token=value",
  });

  assert.equal(result.code, RUNTIME_ERROR_CODES.RUNTIME_FAILURE);
  assert.equal(result.retryable, false);
  assert.equal(result.message.includes("internal.example"), false);
});
