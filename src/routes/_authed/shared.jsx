import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Download, ExternalLink, Loader2, Share2 } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import PlatformBadge from "@/components/PlatformBadge";
import PublicVersionRow from "@/components/PublicVersionRow";
import { DIST_LABELS, formatDate } from "@/lib/appHelpers";

export const Route = createFileRoute("/_authed/shared")({
  head: () => ({ meta: [{ title: "Mis builds · AppHub Manager" }] }),
  component: SharedBuilds,
});

function SharedBuilds() {
  const { user } = useAuth();
  const [grants, setGrants] = useState(null);
  const [apps, setApps] = useState([]);
  const [versions, setVersions] = useState([]);
  const [busyId, setBusyId] = useState("");

  useEffect(() => {
    if (!user) return;
    (async () => {
      const [gPage, aPage] = await Promise.all([
        base44.entities.InstallationAccess.filter({ status: "active" }, { sort: "-created_date", limit: 50 }),
        base44.entities.Application.filter({ members: user.email }, { sort: "-updated_date", limit: 50 }),
      ]);
      const myApps = aPage.items || [];
      const ids = myApps.map((a) => a.id);
      const vPage = ids.length
        ? await base44.entities.Version.filter(
            { application_id: { $in: ids }, status: "published" },
            { sort: "-created_date", limit: 50 }
          )
        : { items: [] };
      setGrants(gPage.items || []);
      setApps(myApps);
      setVersions(vPage.items || []);
    })();
  }, [user]);

  const downloadGrant = async (grant) => {
    setBusyId(grant.id);
    try {
      const version = versions.find((v) => v.id === grant.version_id);
      if (version?.file_uri) {
        const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({ file_uri: version.file_uri, expires_in: 600 });
        window.open(signed_url, "_blank", "noopener");
      } else if (grant.link) {
        window.open(grant.link, "_blank", "noopener");
      }
    } finally {
      setBusyId("");
    }
  };

  if (grants === null) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-9 w-56" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Mis builds</h1>
        <p className="mt-1 text-sm text-slate-500">Versiones y accesos que el propietario ha compartido contigo.</p>
      </div>

      <section>
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Accesos compartidos</h2>
        {grants.length === 0 ? (
          <div className="mt-3 border-2 border-dashed border-ink bg-white/60 py-12 text-center">
            <Share2 className="mx-auto h-6 w-6 text-slate-300" />
            <p className="mt-3 text-sm text-slate-500">Todavía no tienes accesos compartidos.</p>
          </div>
        ) : (
          <div className="mt-3 space-y-4">
            {grants.map((g) => (
              <div key={g.id} className="border-2 border-ink bg-white p-5 shadow-retro">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <PlatformBadge platform={g.platform} />
                    <span className="text-sm font-semibold text-slate-900">{g.application_name}</span>
                    <span className="text-xs text-slate-400">v{g.version_number}</span>
                  </div>
                  <span className="text-xs text-slate-400">{formatDate(g.created_date)}</span>
                </div>
                <p className="mt-2 text-sm text-slate-600">{DIST_LABELS[g.distribution_type] || "Enlace autorizado"}</p>
                {g.instructions && <p className="mt-2 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-xs text-slate-600">{g.instructions}</p>}
                <div className="mt-4 flex flex-wrap gap-2">
                  {(g.link || versions.find((v) => v.id === g.version_id)?.file_uri) && (
                    <Button size="sm" onClick={() => downloadGrant(g)} disabled={busyId === g.id} className="rounded-xl bg-slate-900 hover:bg-slate-800">
                      {busyId === g.id ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
                      {g.platform === "ios" ? "Abrir instalación autorizada" : "Descargar build"}
                    </Button>
                  )}
                  {g.link && (
                    <Button asChild size="sm" variant="outline" className="rounded-xl">
                      <a href={g.link} target="_blank" rel="noopener noreferrer">
                        <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Ver enlace
                      </a>
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="text-lg font-semibold tracking-tight text-slate-900">Aplicaciones asignadas</h2>
        {apps.length === 0 ? (
          <p className="mt-3 text-sm text-slate-400">No tienes aplicaciones privadas asignadas.</p>
        ) : (
          <div className="mt-3 space-y-6">
            {apps.map((app) => {
              const appVersions = versions.filter((v) => v.application_id === app.id);
              return (
                <div key={app.id}>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{app.name}</h3>
                    <span className="text-xs text-slate-400">{app.latest_version ? `v${app.latest_version}` : ""}</span>
                  </div>
                  {appVersions.length === 0 ? (
                    <p className="mt-2 text-sm text-slate-400">Sin versiones publicadas todavía.</p>
                  ) : (
                    <div className="mt-2 space-y-3">
                      {appVersions.map((v) => (
                        <PublicVersionRow key={v.id} version={v} />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}