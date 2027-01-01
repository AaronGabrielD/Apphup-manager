export const RUNTIME_ERROR_CODES = Object.freeze({
  INVALID_APK: "INVALID_APK",
  UNSUPPORTED_APK: "UNSUPPORTED_APK",
  PROVIDER_UNAVAILABLE: "PROVIDER_UNAVAILABLE",
  PROVIDER_AUTH: "PROVIDER_AUTH",
  PROVIDER_QUOTA: "PROVIDER_QUOTA",
  DEVICE_LIMIT_REACHED: "DEVICE_LIMIT_REACHED",
  SESSION_NOT_FOUND: "SESSION_NOT_FOUND",
  SESSION_EXPIRED: "SESSION_EXPIRED",
  STORAGE_FAILURE: "STORAGE_FAILURE",
  RUNTIME_FAILURE: "RUNTIME_FAILURE",
});

const PUBLIC_MESSAGES = Object.freeze({
  [RUNTIME_ERROR_CODES.INVALID_APK]: "El archivo APK no es válido.",
  [RUNTIME_ERROR_CODES.UNSUPPORTED_APK]: "El APK no es compatible con este dispositivo Android.",
  [RUNTIME_ERROR_CODES.PROVIDER_UNAVAILABLE]: "El servicio Android remoto no está disponible temporalmente.",
  [RUNTIME_ERROR_CODES.PROVIDER_AUTH]: "No se pudo autenticar el servicio Android remoto.",
  [RUNTIME_ERROR_CODES.PROVIDER_QUOTA]: "Se alcanzó el límite de uso del servicio Android remoto.",
  [RUNTIME_ERROR_CODES.DEVICE_LIMIT_REACHED]: "No hay dispositivos Android disponibles en este momento.",
  [RUNTIME_ERROR_CODES.SESSION_NOT_FOUND]: "La sesión Android solicitada no existe.",
  [RUNTIME_ERROR_CODES.SESSION_EXPIRED]: "La sesión Android ha caducado.",
  [RUNTIME_ERROR_CODES.STORAGE_FAILURE]: "No se pudo guardar o recuperar el estado de la aplicación.",
  [RUNTIME_ERROR_CODES.RUNTIME_FAILURE]: "Ocurrió un error al ejecutar la aplicación Android.",
});

const RETRYABLE_CODES = new Set([
  RUNTIME_ERROR_CODES.PROVIDER_UNAVAILABLE,
  RUNTIME_ERROR_CODES.DEVICE_LIMIT_REACHED,
  RUNTIME_ERROR_CODES.STORAGE_FAILURE,
]);

/**
 * Produces a user-safe error. Raw provider messages are never returned because
 * they may expose URLs, access tokens, identifiers or infrastructure details.
 */
export function toPublicRuntimeError(error) {
  const code = Object.values(RUNTIME_ERROR_CODES).includes(error?.code)
    ? error.code
    : RUNTIME_ERROR_CODES.RUNTIME_FAILURE;

  return {
    code,
    message: PUBLIC_MESSAGES[code],
    retryable: RETRYABLE_CODES.has(code),
  };
}
