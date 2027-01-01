import test from "node:test";
import assert from "node:assert/strict";

import {
  RUNTIME_SESSION_STATES as STATES,
  canTransitionRuntimeSession,
  createRuntimeSessionRecord,
  isTerminalRuntimeSessionState,
  transitionRuntimeSession,
} from "../../src/lib/runtime/session-state.js";

const NOW = "2026-12-30T20:00:00.000Z";

function createSession() {
  return createRuntimeSessionRecord(
    {
      id: "session-1",
      applicationId: "app-1",
      versionId: "version-1",
      ownerId: "user-1",
      provider: "test-provider",
    },
    NOW,
  );
}

test("creates a queued session with explicit ownership and timestamps", () => {
  const session = createSession();

  assert.equal(session.state, STATES.QUEUED);
  assert.equal(session.owner_id, "user-1");
  assert.equal(session.created_at, NOW);
  assert.equal(session.updated_at, NOW);
  assert.equal(session.started_at, null);
  assert.equal(session.ended_at, null);
});

test("requires identifiers before creating a runtime session", () => {
  assert.throws(
    () => createRuntimeSessionRecord({ id: "session-1" }, NOW),
    { code: "INVALID_SESSION_INPUT" },
  );
});

test("allows the intended successful lifecycle", () => {
  let session = createSession();
  const sequence = [
    STATES.PROVISIONING,
    STATES.INSTALLING,
    STATES.STARTING,
    STATES.RUNNING,
    STATES.STOPPING,
    STATES.STOPPED,
  ];

  for (const state of sequence) {
    session = transitionRuntimeSession(session, state, { now: NOW });
    assert.equal(session.state, state);
  }

  assert.equal(session.started_at, NOW);
  assert.equal(session.ended_at, NOW);
  assert.equal(isTerminalRuntimeSessionState(session.state), true);
});

test("allows launch without installation when the APK is already present", () => {
  assert.equal(canTransitionRuntimeSession(STATES.PROVISIONING, STATES.STARTING), true);
});

test("rejects skipping required lifecycle states", () => {
  const session = createSession();

  assert.throws(
    () => transitionRuntimeSession(session, STATES.RUNNING, { now: NOW }),
    { code: "INVALID_SESSION_TRANSITION" },
  );
});

test("terminal sessions cannot be restarted", () => {
  const stopped = transitionRuntimeSession(
    transitionRuntimeSession(
      transitionRuntimeSession(
        transitionRuntimeSession(
          transitionRuntimeSession(
            transitionRuntimeSession(createSession(), STATES.PROVISIONING, { now: NOW }),
            STATES.STARTING,
            { now: NOW },
          ),
          STATES.RUNNING,
          { now: NOW },
        ),
        STATES.STOPPING,
        { now: NOW },
      ),
      STATES.STOPPED,
      { now: NOW },
    ),
    STATES.STOPPED,
    { now: NOW },
  );

  assert.throws(
    () => transitionRuntimeSession(stopped, STATES.PROVISIONING, { now: NOW }),
    { code: "INVALID_SESSION_TRANSITION" },
  );
});

test("same-state provider events are idempotent and do not mutate input", () => {
  const session = createSession();
  const next = transitionRuntimeSession(session, STATES.QUEUED, { now: NOW });

  assert.deepEqual(next, session);
  assert.notEqual(next, session);
});

test("failure transition persists a safe code, never the provider message", () => {
  const session = createSession();
  const failed = transitionRuntimeSession(session, STATES.FAILED, {
    now: NOW,
    error: {
      code: "PROVIDER_UNAVAILABLE",
      message: "token=secret-value https://internal.example",
    },
  });

  assert.equal(failed.failure.code, "PROVIDER_UNAVAILABLE");
  assert.equal(failed.failure.message.includes("secret-value"), false);
  assert.equal(failed.failure.message.includes("internal.example"), false);
  assert.equal(failed.ended_at, NOW);
});
