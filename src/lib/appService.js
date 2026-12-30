import { base44 } from "@/api/base44Client";

// Caché ligera en memoria: evita repetir las mismas lecturas al navegar entre pantallas.
const cache = new Map();
const TTL = 60_000;

export async function cached(key, loader, ttl = TTL) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.v;
  const v = await loader();
  cache.set(key, { t: Date.now(), v });
  return v;
}

export function invalidateCache(prefix = "") {
  for (const key of Array.from(cache.keys())) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

export const CATALOG_PAGE_SIZE = 24;

// Catálogo público paginado (una página cada vez, con cursor)
export async function listPublicApps(cursor) {
  const key = `catalog:public:${cursor || "first"}`;
  return cached(key, () =>
    base44.entities.Application.filter(
      { visibility: "public" },
      { sort: "-updated_date", limit: CATALOG_PAGE_SIZE, ...(cursor ? { cursor } : {}) }
    )
  );
}

// Aplicaciones que el usuario puede gestionar (filtrado en el servidor)
export async function listMyApps(user) {
  if (!user) return [];
  return cached(`apps:${user.email}`, async () => {
    const page = await base44.entities.Application.filter(
      {
        $or: [
          { created_by_id: user.id },
          { owner_email: user.email },
          { editors: user.email },
        ],
      },
      { sort: "-updated_date", limit: 50 }
    );
    return page.items || [];
  });
}

export async function listMyWorkspaces(user) {
  if (!user) return [];
  return cached(`workspaces:${user.email}`, async () => {
    const page = await base44.entities.Workspace.filter(
      { $or: [{ created_by_id: user.id }, { members: user.email }] },
      { sort: "-updated_date", limit: 50 }
    );
    return page.items || [];
  });
}

// Actualiza la aplicación y mantiene sincronizadas sus versiones en una sola operación
export async function syncAppSnapshot(app, patch) {
  const res = await base44.entities.Application.update(app.id, patch);
  const updated = { ...app, ...patch, ...(res || {}) };
  await base44.entities.Version.updateMany(
    { application_id: app.id },
    {
      $set: {
        app_visibility: updated.visibility,
        app_members: updated.members || [],
        app_editors: updated.editors || [],
        application_name: updated.name,
      },
    }
  );
  invalidateCache("apps:");
  invalidateCache("catalog:");
  return updated;
}

export async function grantAppAccess(app, emails, { asEditor = false } = {}) {
  const clean = emails.map((e) => e.toLowerCase());
  const members = Array.from(new Set([...(app.members || []), ...clean]));
  const editors = asEditor ? Array.from(new Set([...(app.editors || []), ...clean])) : app.editors || [];
  return syncAppSnapshot(app, { members, editors });
}

export async function revokeAppAccess(apps, email) {
  await Promise.all(
    (apps || []).map(async (app) => {
      const members = (app.members || []).filter((e) => e !== email);
      const editors = (app.editors || []).filter((e) => e !== email);
      const changed = members.length !== (app.members || []).length || editors.length !== (app.editors || []).length;
      if (!changed) return;
      await base44.entities.Application.update(app.id, { members, editors });
      await base44.entities.Version.updateMany(
        { application_id: app.id },
        { $set: { app_members: members, app_editors: editors } }
      );
    })
  );
  invalidateCache("apps:");
}

// Conteos y actividad reciente del panel con consultas pequeñas
export async function getDashboardSummary(user) {
  const apps = await listMyApps(user);
  const ids = apps.map((a) => a.id);
  const workspaces = await listMyWorkspaces(user);
  if (ids.length === 0) {
    const activeGrants = await base44.entities.InstallationAccess.count({ status: "active" });
    return { apps, workspaces, versions: [], published: 0, pending: 0, activeGrants };
  }
  const [versionsPage, published, pending, activeGrants] = await Promise.all([
    base44.entities.Version.filter({ application_id: { $in: ids } }, { sort: "-created_date", limit: 6 }),
    base44.entities.Version.count({ application_id: { $in: ids }, status: "published" }),
    base44.entities.Version.count({ application_id: { $in: ids }, status: "pending_review" }),
    base44.entities.InstallationAccess.count({ status: "active" }),
  ]);
  return {
    apps,
    workspaces,
    versions: versionsPage.items || [],
    published,
    pending,
    activeGrants,
  };
}