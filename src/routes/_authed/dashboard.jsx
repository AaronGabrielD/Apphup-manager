import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Smartphone, Package, Users, Share2, Plus, ArrowRight } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import StatusBadge from "@/components/StatusBadge";
import PlatformBadge from "@/components/PlatformBadge";
import { formatDate } from "@/lib/appHelpers";
import { getDashboardSummary } from "@/lib/appService";

export const Route = createFileRoute("/_authed/dashboard")({
  head: () => ({ meta: [{ title: "Panel · AppHub Manager" }] }),
  component: Dashboard,
});

function StatTile({ icon: Icon, label, value, to }) {
  const inner = (
    <div className="border-2 border-ink bg-white p-5 shadow-retro transition-all duration-150 hover:-translate-y-0.5">
      <div className="flex items-center justify-between">
        <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-slate-500">{label}</span>
        <Icon className="h-4 w-4 text-rust" />
      </div>
      <p className="mt-3 text-4xl font-bold tracking-tight text-ink">{value}</p>
    </div>
  );
  return to ? <Link to={to}>{inner}</Link> : inner;
}

function Dashboard() {
  const { user } = useAuth();
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    getDashboardSummary(user).then((summary) => {
      if (!cancelled) setData(summary);
    });
    return () => {
      cancelled = true;
    };
  }, [user]);

  if (!data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-64" />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Skeleton key={i} className="h-28 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="h-64 rounded-2xl" />
      </div>
    );
  }

  const published = data.published;
  const pending = data.pending;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-rust">// panel</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink">Hola, {user?.full_name?.split(" ")[0] || "bienvenido"}</h1>
          <p className="mt-1 text-sm text-slate-500">Gestiona tus aplicaciones, versiones y accesos compartidos.</p>
        </div>
        <Button asChild className="rounded-xl bg-slate-900 hover:bg-slate-800">
          <Link to="/my-apps">
            <Plus className="mr-1.5 h-4 w-4" /> Nueva aplicación
          </Link>
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Smartphone} label="Aplicaciones" value={data.apps.length} to="/my-apps" />
        <StatTile icon={Package} label="Versiones publicadas" value={published} />
        <StatTile icon={Users} label="Espacios" value={data.workspaces.length} to="/workspaces" />
        <StatTile icon={Share2} label="Accesos compartidos" value={data.activeGrants} />
      </div>

      {pending > 0 && (
        <div className="border-2 border-ink bg-mustard p-4 font-mono text-xs font-bold uppercase tracking-wider text-ink shadow-retro">
          Hay {pending} {pending === 1 ? "versión pendiente" : "versiones pendientes"} de revisión. Revísalas en tus aplicaciones.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="border-2 border-ink bg-white p-6 shadow-retro lg:col-span-2">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-ink">Actividad reciente</h2>
            <Link to="/my-apps" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline">
              Ver aplicaciones <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {data.versions.length === 0 ? (
            <p className="mt-6 text-sm text-slate-500">Aún no has subido versiones. Crea una aplicación y sube tu primera build.</p>
          ) : (
            <ul className="mt-4 divide-y divide-slate-100">
              {data.versions.slice(0, 6).map((v) => (
                <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <div className="min-w-0">
                    <Link to="/my-apps/$appId" params={{ appId: v.application_id }} className="truncate text-sm font-medium text-slate-900 hover:underline">
                      {v.application_name}
                    </Link>
                    <div className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                      <PlatformBadge platform={v.platform} />
                      <span>v{v.version_number}</span>
                      <span>·</span>
                      <span>{formatDate(v.created_date)}</span>
                    </div>
                  </div>
                  <StatusBadge status={v.status} />
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-2 border-ink bg-white p-6 shadow-retro">
          <h2 className="text-base font-bold text-ink">Espacios compartidos</h2>
          {data.workspaces.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">Crea un espacio para invitar testers y compartir builds privadas.</p>
          ) : (
            <ul className="mt-4 space-y-2">
              {data.workspaces.slice(0, 5).map((w) => (
                <li key={w.id}>
                  <Link
                    to="/workspaces/$workspaceId"
                    params={{ workspaceId: w.id }}
                    className="flex items-center justify-between rounded-xl border border-slate-100 px-3 py-2.5 text-sm transition-colors hover:border-slate-200 hover:bg-slate-50"
                  >
                    <span className="truncate font-medium text-slate-800">{w.name}</span>
                    <span className="text-xs text-slate-400">{(w.members || []).length} miembros</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Button asChild variant="outline" size="sm" className="mt-4 w-full rounded-xl">
            <Link to="/workspaces">Gestionar espacios</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}