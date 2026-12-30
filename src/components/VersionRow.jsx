import { useState } from "react";
import { Download, Eye, EyeOff, Trash2, Loader2, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { invalidateCache } from "@/lib/appService";
import { Button } from "@/components/ui/button";
import PlatformBadge from "@/components/PlatformBadge";
import StatusBadge from "@/components/StatusBadge";
import { DIST_LABELS, canOwnApp, formatBytes, formatDate } from "@/lib/appHelpers";

export default function VersionRow({ version, app, user, onChanged }) {
  const [busy, setBusy] = useState(false);
  const isOwner = canOwnApp(app, user);

  const publish = async () => {
    setBusy(true);
    try {
      await base44.entities.Version.update(version.id, { status: "published", published_date: new Date().toISOString() });
      await base44.entities.Application.update(app.id, { latest_version: version.version_number });
      invalidateCache("apps:");
      invalidateCache("catalog:");
      toast.success("Versión publicada");
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const withdraw = async () => {
    setBusy(true);
    try {
      await base44.entities.Version.update(version.id, { status: "withdrawn" });
      toast.success("Versión retirada");
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await base44.entities.Version.delete(version.id);
      toast.success("Versión eliminada");
      onChanged?.();
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    setBusy(true);
    try {
      const { signed_url } = await base44.integrations.Core.CreateFileSignedUrl({ file_uri: version.file_uri, expires_in: 600 });
      window.open(signed_url, "_blank", "noopener");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-2 border-ink bg-white p-5 shadow-retro">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformBadge platform={version.platform} />
            <span className="text-sm font-semibold text-slate-900">v{version.version_number}</span>
            {version.build_number && <span className="text-xs text-slate-400">build {version.build_number}</span>}
            <StatusBadge status={version.status} />
          </div>
          <p className="mt-2 text-sm text-slate-600">
            {DIST_LABELS[version.distribution_type] || "Enlace autorizado"}
            {version.file_name ? ` · ${version.file_name} (${formatBytes(version.file_size)})` : ""}
          </p>
          {version.release_notes && <p className="mt-2 whitespace-pre-line text-sm text-slate-500">{version.release_notes}</p>}
          <p className="mt-2 text-xs text-slate-400">
            {formatDate(version.published_date || version.created_date)}
            {version.uploaded_by_email ? ` · ${version.uploaded_by_email}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {version.file_uri && (
            <Button size="sm" variant="outline" className="rounded-xl" onClick={download} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            </Button>
          )}
          {version.distribution_url && (
            <Button asChild size="sm" variant="outline" className="rounded-xl">
              <a href={version.distribution_url} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            </Button>
          )}
          {isOwner && version.status !== "published" && (
            <Button size="sm" onClick={publish} disabled={busy} className="rounded-xl bg-slate-900 hover:bg-slate-800">
              <Eye className="mr-1 h-3.5 w-3.5" /> Publicar
            </Button>
          )}
          {isOwner && version.status === "published" && (
            <Button size="sm" variant="outline" onClick={withdraw} disabled={busy} className="rounded-xl">
              <EyeOff className="mr-1 h-3.5 w-3.5" /> Retirar
            </Button>
          )}
          {isOwner && (
            <Button size="sm" variant="ghost" onClick={remove} disabled={busy} className="rounded-xl text-slate-400 hover:text-red-600">
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}