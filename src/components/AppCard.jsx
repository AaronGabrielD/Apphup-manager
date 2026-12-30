import { Link } from "@tanstack/react-router";
import { ArrowUpRight } from "lucide-react";
import AppIcon from "@/components/AppIcon";
import PlatformBadge from "@/components/PlatformBadge";

export default function AppCard({ app, to = "/apps/$appId", params }) {
  return (
    <Link
      to={to}
      params={params || { appId: app.id }}
      className="group flex flex-col border-2 border-ink bg-white p-5 shadow-retro transition-all duration-150 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-retro-lg"
    >
      <div className="flex items-start justify-between gap-3">
        <AppIcon app={app} />
        <ArrowUpRight className="h-4 w-4 text-ink transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
      </div>
      <h3 className="mt-4 text-lg font-bold leading-tight tracking-tight text-ink">{app.name}</h3>
      <p className="mt-1 line-clamp-2 flex-1 text-sm leading-relaxed text-slate-600">{app.description || "Sin descripción"}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(app.platforms || []).map((p) => (
          <PlatformBadge key={p} platform={p} />
        ))}
        {app.visibility === "private" && (
          <span className="inline-flex items-center border border-ink bg-ink px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider text-white">
            Privada
          </span>
        )}
      </div>
      <div className="mt-4 flex items-center justify-between border-t-2 border-dashed border-slate-200 pt-3 font-mono text-[11px] uppercase tracking-wider text-slate-500">
        <span className="font-bold text-ink">{app.latest_version ? `v${app.latest_version}` : "sin versión"}</span>
        <span className="truncate">{app.category || "general"}</span>
      </div>
    </Link>
  );
}