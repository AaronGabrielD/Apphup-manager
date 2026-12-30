import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ArrowLeft, Lock, Info } from "lucide-react";
import { base44 } from "@/api/base44Client";
import AppIcon from "@/components/AppIcon";
import PlatformBadge from "@/components/PlatformBadge";
import PublicVersionRow from "@/components/PublicVersionRow";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_site/apps/$appId")({
  head: () => ({ meta: [{ title: "Aplicación · AppHub Manager" }] }),
  component: PublicAppDetail,
});

function PublicAppDetail() {
  const { appId } = Route.useParams();
  const [app, setApp] = useState(null);
  const [versions, setVersions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const a = await base44.entities.Application.get(appId);
        if (cancelled) return;
        if (!a || a.visibility !== "public") {
          setNotFound(true);
          return;
        }
        setApp(a);
        const page = await base44.entities.Version.filter(
          { application_id: appId, status: "published", app_visibility: "public" },
          { sort: "-created_date", limit: 50 }
        );
        if (!cancelled) setVersions(page.items || []);
      } catch {
        if (!cancelled) setNotFound(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [appId]);

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-12">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="mt-6 h-28 rounded-2xl" />
        <Skeleton className="mt-4 h-40 rounded-2xl" />
      </div>
    );
  }

  if (notFound || !app) {
    return (
      <div className="mx-auto max-w-4xl px-5 py-24 text-center">
        <Lock className="mx-auto h-8 w-8 text-slate-300" />
        <h1 className="mt-4 text-xl font-semibold text-slate-900">Aplicación no disponible públicamente</h1>
        <p className="mt-2 text-sm text-slate-500">Puede ser privada o no existir. Si tienes acceso, inicia sesión para verla.</p>
        <Link to="/" className="mt-6 inline-block text-sm font-medium text-indigo-600 hover:underline">
          Volver al catálogo
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-5 py-10">
      <Link to="/" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" /> Catálogo
      </Link>

      <div className="mt-6 flex flex-col gap-5 sm:flex-row sm:items-start">
        <AppIcon app={app} size="lg" />
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 md:text-3xl">{app.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            {(app.platforms || []).map((p) => (
              <PlatformBadge key={p} platform={p} />
            ))}
            {app.category && <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">{app.category}</span>}
            {app.latest_version && <span className="text-xs text-slate-500">Última versión: v{app.latest_version}</span>}
          </div>
          <p className="mt-4 text-sm leading-relaxed text-slate-600">{app.description}</p>
        </div>
      </div>

      <h2 className="mt-10 text-lg font-semibold tracking-tight text-slate-900">Versiones disponibles</h2>
      {versions.length === 0 ? (
        <div className="mt-4 flex items-center gap-2 border-2 border-dashed border-ink p-6 font-mono text-xs text-slate-500">
          <Info className="h-4 w-4" /> Todavía no hay versiones publicadas.
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          {versions.map((v) => (
            <PublicVersionRow key={v.id} version={v} />
          ))}
        </div>
      )}
    </div>
  );
}