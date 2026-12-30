import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { invalidateCache, revokeAppAccess } from "@/lib/appService";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import AppCard from "@/components/AppCard";
import InviteMemberDialog from "@/components/InviteMemberDialog";

export const Route = createFileRoute("/_authed/workspaces/$workspaceId")({
  head: () => ({ meta: [{ title: "Espacio · AppHub Manager" }] }),
  component: WorkspaceDetail,
});

const ROLE_LABEL = { owner: "Propietario", developer: "Desarrollador", tester: "Tester" };
const ROLE_CLS = {
  owner: "bg-purple-50 text-purple-700",
  developer: "bg-blue-50 text-blue-700",
  tester: "bg-emerald-50 text-emerald-700",
};

function WorkspaceDetail() {
  const { workspaceId } = Route.useParams();
  const { user } = useAuth();
  const [workspace, setWorkspace] = useState(null);
  const [memberships, setMemberships] = useState([]);
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [inviteOpen, setInviteOpen] = useState(false);

  const load = async () => {
    const [ws, mPage, aPage] = await Promise.all([
      base44.entities.Workspace.get(workspaceId),
      base44.entities.Membership.filter({ workspace_id: workspaceId }, { sort: "-created_date", limit: 100 }),
      base44.entities.Application.filter({ workspace_id: workspaceId }, { limit: 100 }),
    ]);
    setWorkspace(ws);
    setMemberships(mPage.items || []);
    setApps(aPage.items || []);
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, [workspaceId]);

  const removeMember = async (m) => {
    const members = (workspace.members || []).filter((e) => e !== m.user_email);
    await Promise.all([
      base44.entities.Membership.update(m.id, { status: "revoked" }),
      base44.entities.Workspace.update(workspace.id, { members }),
      revokeAppAccess(apps, m.user_email),
    ]);
    invalidateCache("workspaces:");
    toast.success("Miembro revocado");
    load();
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
    );
  }

  if (!workspace) {
    return (
      <div className="border-2 border-dashed border-ink bg-white p-10 text-center">
        <p className="text-sm text-slate-500">Este espacio no existe o no tienes acceso.</p>
        <Link to="/workspaces" className="mt-4 inline-block text-sm font-medium text-indigo-600 hover:underline">
          Volver a espacios
        </Link>
      </div>
    );
  }

  const isOwner = user?.role === "admin" || workspace.created_by_id === user?.id || workspace.owner_email === user?.email;
  const activeMemberships = memberships.filter((m) => m.status !== "revoked");

  return (
    <div className="space-y-6">
      <Link to="/workspaces" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Espacios
      </Link>

      <div className="flex flex-col gap-4 border-2 border-ink bg-white p-6 shadow-retro sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{workspace.name}</h1>
          <p className="mt-1 text-sm text-slate-500">{workspace.description || "Sin descripción"}</p>
          <p className="mt-2 text-xs text-slate-400">Propietario: {workspace.owner_email}</p>
        </div>
        {isOwner && (
          <Button onClick={() => setInviteOpen(true)} className="rounded-xl bg-slate-900 hover:bg-slate-800">
            <Plus className="mr-1.5 h-4 w-4" /> Invitar miembro
          </Button>
        )}
      </div>

      <section className="border-2 border-ink bg-white p-6 shadow-retro">
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Miembros</h2>
        <p className="mt-1 text-xs text-slate-500">
          Los miembros acceden con el mismo email con el que se registraron en la app.
        </p>
        {activeMemberships.length === 0 ? (
          <p className="mt-4 text-sm text-slate-400">Sin miembros todavía.</p>
        ) : (
          <ul className="mt-4 divide-y divide-slate-100">
            {activeMemberships.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">{m.user_name || m.user_email}</p>
                  <p className="truncate text-xs text-slate-400">{m.user_email}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={"rounded-full px-2.5 py-1 text-xs font-medium " + (ROLE_CLS[m.role] || "bg-slate-100 text-slate-600")}>
                    {ROLE_LABEL[m.role] || m.role}
                  </span>
                  {isOwner && m.role !== "owner" && (
                    <Button size="sm" variant="outline" className="rounded-xl" onClick={() => removeMember(m)}>
                      Revocar
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Aplicaciones del espacio</h2>
        {apps.length === 0 ? (
          <div className="mt-3 border-2 border-dashed border-ink bg-white/60 py-12 text-center">
            <Smartphone className="mx-auto h-6 w-6 text-slate-300" />
            <p className="mt-3 text-sm text-slate-500">Asigna una aplicación a este espacio desde la página de la aplicación.</p>
          </div>
        ) : (
          <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {apps.map((app) => (
              <AppCard key={app.id} app={app} to="/my-apps/$appId" params={{ appId: app.id }} />
            ))}
          </div>
        )}
      </section>

      <InviteMemberDialog open={inviteOpen} onOpenChange={setInviteOpen} workspace={workspace} onCreated={load} />
    </div>
  );
}