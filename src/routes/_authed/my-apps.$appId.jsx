import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Globe, Lock, Plus, Share2, Users, X } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import AppIcon from "@/components/AppIcon";
import VersionRow from "@/components/VersionRow";
import VersionDialog from "@/components/VersionDialog";
import GrantAccessDialog from "@/components/GrantAccessDialog";
import AndroidBackupPanel from "@/components/runtime/AndroidBackupPanel";
import { canManageApp, canOwnApp, formatDate } from "@/lib/appHelpers";
import { invalidateCache, listMyWorkspaces, syncAppSnapshot } from "@/lib/appService";

export const Route = createFileRoute("/_authed/my-apps/$appId")({
  head: () => ({ meta: [{ title: "Gestionar aplicación · AppHub Manager" }] }),
  component: ManageApp,
});

function ManageApp() {
  const { appId } = Route.useParams();
  const { user } = useAuth();
  const [app, setApp] = useState(null);
  const [versions, setVersions] = useState([]);
  const [grants, setGrants] = useState([]);
  const [workspaces, setWorkspaces] = useState([]);
  const [loading, setLoading] = useState(true);
  const [versionOpen, setVersionOpen] = useState(false);
  const [grantOpen, setGrantOpen] = useState(false);
  const [editorEmail, setEditorEmail] = useState("");

  const load = async () => {
    const [a, vPage, gPage, ws] = await Promise.all([
      base44.entities.Application.get(appId),
      base44.entities.Version.filter({ application_id: appId }, { sort: "-created_date", limit: 50 }),
      base44.entities.InstallationAccess.filter({ application_id: appId }, { sort: "-created_date", limit: 50 }),
      listMyWorkspaces(user),
    ]);
    setApp(a);
    setVersions(vPage.items || []);
    setGrants(gPage.items || []);
    setWorkspaces(ws);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [appId]);

  const syncApp = async (patch) => {
    const updated = await syncAppSnapshot(app, patch);
    setApp(updated);
    return updated;
  };

  const setVisibility = async (visibility) => {
    await syncApp({ visibility });
    toast.success(visibility === "public" ? "Publicada en el catálogo público" : "Aplicación marcada como privada");
  };

  const assignWorkspace = async (workspaceId) => {
    const ws = workspaces.find((w) => w.id === workspaceId);
    if (!ws) {
      await syncApp({ workspace_id: "", workspace_name: "" });
      return;
    }
    const memberEmails = Array.from(new Set([ws.owner_email, ...(ws.members || [])].filter(Boolean).map((e) => e.toLowerCase())));
    await syncApp({ workspace_id: ws.id, workspace_name: ws.name, visibility: "private", members: memberEmails });
    toast.success(`Asignada al espacio ${ws.name}`);
  };

  const addEditor = async () => {
    const clean = editorEmail.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return toast.error("Email no válido");
    const editors = Array.from(new Set([...(app.editors || []), clean]));
    await syncApp({ editors });
    setEditorEmail("");
    toast.success("Desarrollador autorizado");
  };

  const removeEditor = async (email) => {
    await syncApp({ editors: (app.editors || []).filter((e) => e !== email) });
  };

  const revokeGrant = async (grant) => {
    await base44.entities.InstallationAccess.update(grant.id, { status: "revoked" });
    invalidateCache("apps:");
    setGrants((prev) => prev.map((g) => (g.id === grant.id ? { ...g, status: "revoked" } : g)));
    toast.success("Acceso revocado");
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
    );
  }

  if (!app || !canManageApp(app, user)) {
    return (
      <div className="border-2 border-dashed border-ink bg-white p-10 text-center">
        <p className="text-sm text-slate-500">No tienes permiso para gestionar esta aplicación.</p>
        <Link to="/my-apps" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:underline">
          Volver a mis aplicaciones
        </Link>
      </div>
    );
  }

  const isOwner = canOwnApp(app, user);

  return (
    <div className="space-y-6">
      <Link to="/my-apps" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Mis aplicaciones
      </Link>

      <div className="flex flex-col gap-5 border-2 border-ink bg-white p-6 shadow-retro sm:flex-row sm:items-start">
        <AppIcon app={app} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{app.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{app.description || "Sin descripción"}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">{app.category || "General"}</span>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
              {app.visibility === "public" ? <Globe className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
              {app.visibility === "public" ? "Pública" : "Privada"}
            </span>
            {app.workspace_name && <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">Espacio: {app.workspace_name}</span>}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => setVersionOpen(true)} className="rounded-xl bg-slate-900 hover:bg-slate-800">
            <Plus className="mr-1.5 h-4 w-4" /> Nueva versión
          </Button>
          {isOwner && (
            <Button variant="outline" onClick={() => setGrantOpen(true)} disabled={versions.length === 0} className="rounded-xl">
              <Share2 className="mr-1.5 h-4 w-4" /> Compartir acceso
            </Button>
          )}
        </div>
      </div>

      {isOwner && (
        <div className="grid gap-4 border-2 border-ink bg-white p-6 shadow-retro md:grid-cols-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Visibilidad</h2>
            <p className="mt-1 text-xs text-slate-500">El catálogo público muestra solo aplicaciones públicas y sus versiones publicadas.</p>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => setVisibility("public")}
                className={
                  "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors " +
                  (app.visibility === "public" ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-600 hover:border-slate-300")
                }
              >
                Pública
              </button>
              <button
                onClick={() => setVisibility("private")}
                className={
                  "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors " +
                  (app.visibility === "private" ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 text-slate-600 hover:border-slate-300")
                }
              >
                Privada
              </button>
            </div>
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Espacio privado</h2>
            <p className="mt-1 text-xs text-slate-500">Asignar a un espacio comparte la app con sus miembros.</p>
            <Select value={app.workspace_id || "none"} onValueChange={(v) => assignWorkspace(v === "none" ? "" : v)}>
              <SelectTrigger className="mt-3">
                <SelectValue placeholder="Sin espacio" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Sin espacio</SelectItem>
                {workspaces.map((w) => (
                  <SelectItem key={w.id} value={w.id}>
                    {w.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      )}

      <section>
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Versiones</h2>
        {versions.length === 0 ? (
          <div className="mt-3 border-2 border-dashed border-ink bg-white/60 py-12 text-center">
            <p className="text-sm text-slate-500">Aún no hay versiones. Sube un APK, AAB o IPA, o guarda un enlace autorizado.</p>
          </div>
        ) : (
          <div className="mt-3 space-y-4">
            {versions.map((v) => (
              <VersionRow key={v.id} version={v} app={app} user={user} onChanged={load} />
            ))}
          </div>
        )}
      </section>

      {isOwner && (app.platforms || []).includes("android") && (
        <AndroidBackupPanel applicationId={app.id} />
      )}

      {isOwner && (
        <section className="border-2 border-ink bg-white p-6 shadow-retro">
          <h2 className="text-lg font-semibold tracking-tight text-slate-900">Desarrolladores autorizados</h2>
          <p className="mt-1 text-xs text-slate-500">Pueden subir versiones; sus builds quedan pendientes de tu revisión.</p>
          <div className="mt-3 flex gap-2">
            <Input value={editorEmail} onChange={(e) => setEditorEmail(e.target.value)} placeholder="dev@ejemplo.com" className="sm:max-w-xs" />
            <Button variant="outline" onClick={addEditor}>
              Añadir
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {(app.editors || []).length === 0 ? (
              <p className="text-sm text-slate-400">Sin desarrolladores adicionales.</p>
            ) : (
              (app.editors || []).map((email) => (
                <span key={email} className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                  {email}
                  <button onClick={() => removeEditor(email)} className="text-slate-400 hover:text-red-600">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))
            )}
          </div>
        </section>
      )}

      {isOwner && (
        <section className="border-2 border-ink bg-white p-6 shadow-retro">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-slate-400" />
            <h2 className="text-lg font-semibold tracking-tight text-slate-900">Accesos compartidos</h2>
          </div>
          {grants.length === 0 ? (
            <p className="mt-3 text-sm text-slate-400">Todavía no has compartido accesos para esta aplicación.</p>
          ) : (
            <ul className="mt-3 divide-y divide-slate-100">
              {grants.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900">
                      {g.target_name} <span className="font-normal text-slate-400">· v{g.version_number}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-slate-400">
                      {g.target_type === "workspace" ? "Espacio" : "Persona"} · {g.platform === "android" ? "Android" : "iPhone"} · {formatDate(g.created_date)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={
                        "rounded-full px-2.5 py-1 text-xs font-medium " +
                        (g.status === "active" ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")
                      }
                    >
                      {g.status === "active" ? "Activo" : "Revocado"}
                    </span>
                    {g.status === "active" && (
                      <Button size="sm" variant="outline" className="rounded-xl" onClick={() => revokeGrant(g)}>
                        Revocar
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <VersionDialog
        open={versionOpen}
        onOpenChange={setVersionOpen}
        app={app}
        user={user}
        onCreated={() => load()}
      />
      <GrantAccessDialog
        open={grantOpen}
        onOpenChange={setGrantOpen}
        app={app}
        versions={versions}
        workspaces={workspaces}
        onCreated={() => load()}
      />
    </div>
  );
}