import { useState } from "react";
import { Download, ExternalLink, Loader2, Info } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import PlatformBadge from "@/components/PlatformBadge";
import { DIST_LABELS, formatBytes, formatDate } from "@/lib/appHelpers";

export default function PublicVersionRow({ version }) {
  const [busy, setBusy] = useState(false);

  const openFile = async () => {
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <PlatformBadge platform={version.platform} />
          <span className="text-sm font-semibold text-slate-900">v{version.version_number}</span>
          {version.build_number && <span className="text-xs text-slate-400">build {version.build_number}</span>}
        </div>
        <span className="text-xs text-slate-400">{formatDate(version.published_date || version.created_date)}</span>
      </div>

      <p className="mt-3 text-sm text-slate-600">
        <span className="font-medium text-slate-800">{DIST_LABELS[version.distribution_type] || "Enlace autorizado"}</span>
        {version.file_name ? ` · ${version.file_name} (${formatBytes(version.file_size)})` : ""}
      </p>

      {version.release_notes && <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-slate-500">{version.release_notes}</p>}

      {version.platform === "ios" && (
        <p className="mt-3 flex items-start gap-2 rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-500">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          En iPhone la instalación se realiza mediante un método autorizado de Apple (TestFlight, Ad Hoc o distribución empresarial). Sigue las instrucciones del enlace.
        </p>
      )}

      {version.install_instructions && (
        <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-xs leading-relaxed text-slate-600">{version.install_instructions}</p>
      )}

      <div className="mt-4 flex flex-wrap gap-2">
        {version.distribution_url && (
          <Button asChild size="sm" className="rounded-xl bg-slate-900 hover:bg-slate-800">
            <a href={version.distribution_url} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Abrir enlace autorizado
            </a>
          </Button>
        )}
        {version.file_uri && (
          <Button size="sm" variant={version.distribution_url ? "outline" : "default"} onClick={openFile} disabled={busy} className="rounded-xl">
            {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Download className="mr-1.5 h-3.5 w-3.5" />}
            Descargar archivo
          </Button>
        )}
      </div>
    </div>
  );
}