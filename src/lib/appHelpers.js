export const platformLabel = (p) => (p === "android" ? "Android" : "iPhone");

export const DIST_LABELS = {
  apk: "APK · descarga directa",
  aab: "AAB · Google Play",
  testflight: "TestFlight",
  adhoc: "Ad Hoc",
  enterprise: "Distribución empresarial",
  link: "Enlace autorizado",
};

export const IOS_DISTRIBUTIONS = ["testflight", "adhoc", "enterprise", "link"];
export const ANDROID_DISTRIBUTIONS = ["apk", "aab", "link"];

export const VERSION_STATUS = {
  draft: { label: "Borrador", cls: "bg-slate-100 text-ink" },
  pending_review: { label: "Pendiente de revisión", cls: "bg-mustard text-ink" },
  published: { label: "Publicada", cls: "bg-olive text-white" },
  withdrawn: { label: "Retirada", cls: "bg-rust text-white" },
};

export const FLATS = [
  "bg-rust text-white",
  "bg-olive text-white",
  "bg-ink text-white",
  "bg-mustard text-ink",
];

export function flatFor(name = "") {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 997;
  return FLATS[h % FLATS.length];
}

export function formatBytes(bytes) {
  if (!bytes && bytes !== 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("es-ES", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}

export function canManageApp(app, user) {
  if (!app || !user) return false;
  return (
    user.role === "admin" ||
    app.created_by_id === user.id ||
    app.owner_email === user.email ||
    (app.editors || []).includes(user.email)
  );
}

export function canOwnApp(app, user) {
  if (!app || !user) return false;
  return user.role === "admin" || app.created_by_id === user.id || app.owner_email === user.email;
}

// Valida el archivo antes de aceptar una build
export function validateBuildFile(file, platform) {
  const name = (file.name || "").toLowerCase();
  const allowed = platform === "ios" ? [".ipa"] : [".apk", ".aab"];
  if (!allowed.some((ext) => name.endsWith(ext))) {
    return `Extensión no válida para ${platformLabel(platform)}. Se espera ${allowed.join(" o ")}.`;
  }
  const maxBytes = 150 * 1024 * 1024;
  if (file.size > maxBytes) return "El archivo supera el límite de 150 MB.";
  if (file.size === 0) return "El archivo está vacío.";
  return null;
}