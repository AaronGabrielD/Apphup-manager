export const RUNTIME_SESSION_STATES = Object.freeze({
  QUEUED: "queued",
  PROVISIONING: "provisioning",
  INSTALLING: "installing",
  STARTING: "starting",
  RUNNING: "running",
  STOPPING: "stopping",
  STOPPED: "stopped",
  FAILED: "failed",
  EXPIRED: "expired",
});

const VALID_STATES = new Set(Object.values(RUNTIME_SESSION_STATES));

const TERMINAL_STATES = new Set([
  RUNTIME_SESSION_STATES.STOPPED,
  RUNTIME_SESSION_STATES.FAILED,
  RUNTIME_SESSION_STATES.EXPIRED,
]);

const ALLOWED_TRANSITIONS = Object.freeze({
  [RUNTIME_SESSION_STATES.QUEUED]: [
    RUNTIME_SESSION_STATES.PROVISIONING,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.PROVISIONING]: [
    RUNTIME_SESSION_STATES.INSTALLING,
    RUNTIME_SESSION_STATES.STARTING,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.INSTALLING]: [
    RUNTIME_SESSION_STATES.STARTING,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.STARTING]: [
    RUNTIME_SESSION_STATES.RUNNING,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.RUNNING]: [
    RUNTIME_SESSION_STATES.STOPPING,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.STOPPING]: [
    RUNTIME_SESSION_STATES.STOPPED,
    RUNTIME_SESSION_STATES.FAILED,
    RUNTIME_SESSION_STATES.EXPIRED,
  ],
  [RUNTIME_SESSION_STATES.STOPPED]: [],
  [RUNTIME_SESSION_STATES.FAILED]: [],
  [RUNTIME_SESSION_STATES.EXPIRED]: [],
});

function safeFailure(error) {
  const candidateCode = typeof error?.code === "string" ? error.code : "";
  const code = /^[A-Z0-9_]{1,64}$/.test(candidateCode) ? candidateCode : "RUNTIME_FAILURE";

  // Provider messages are deliberately not persisted: they can contain URLs,
  // credentials, request data or other values that must remain server-side.
  return {
    code,
    message: "No se pudo completar la operación del dispositivo Android.",
  };
}

export function isRuntimeSessionState(value) {
  return VALID_STATES.has(value);
}

export function isTerminalRuntimeSessionState(value) {
  return TERMINAL_STATES.has(value);
}

export function canTransitionRuntimeSession(fromState, toState) {
  return Boolean(ALLOWED_TRANSITIONS[fromState]?.includes(toState));
}

export function createRuntimeSessionRecord(
  { id, applicationId, versionId, ownerId, provider },
  now = new Date().toISOString(),
) {
  const required = { id, applicationId, versionId, ownerId, provider };
  for (const [field, value] of Object.entries(required)) {
    if (typeof value !== "string" || value.trim().length === 0) {
      const error = new TypeError(`Missing required runtime session field: ${field}`);
      error.code = "INVALID_SESSION_INPUT";
      throw error;
    }
  }

  return {
    id,
    application_id: applicationId,
    version_id: versionId,
    owner_id: ownerId,
    provider,
    provider_session_id: null,
    state: RUNTIME_SESSION_STATES.QUEUED,
    created_at: now,
    updated_at: now,
    started_at: null,
    ended_at: null,
    failure: null,
  };
}

/**
 * Returns a new session record. The input object is never mutated.
 * Repeated transitions to the current state are treated as idempotent events.
 */
export function transitionRuntimeSession(session, nextState, options = {}) {
  if (!session || typeof session !== "object" || Array.isArray(session)) {
    const error = new TypeError("A runtime session record is required.");
    error.code = "INVALID_SESSION";
    throw error;
  }

  if (!isRuntimeSessionState(session.state) || !isRuntimeSessionState(nextState)) {
    const error = new TypeError("Unknown runtime session state.");
    error.code = "INVALID_SESSION_STATE";
    throw error;
  }

  if (session.state === nextState) return { ...session };

  if (!canTransitionRuntimeSession(session.state, nextState)) {
    const error = new Error(`Invalid runtime session transition: ${session.state} -> ${nextState}`);
    error.code = "INVALID_SESSION_TRANSITION";
    throw error;
  }

  const now = options.now || new Date().toISOString();
  const next = {
    ...session,
    state: nextState,
    updated_at: now,
  };

  if (nextState === RUNTIME_SESSION_STATES.RUNNING && !session.started_at) {
    next.started_at = now;
  }

  if (isTerminalRuntimeSessionState(nextState)) {
    next.ended_at = now;
  }

  if (nextState === RUNTIME_SESSION_STATES.FAILED) {
    next.failure = safeFailure(options.error);
  }

  return next;
}
