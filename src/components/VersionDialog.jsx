import { useEffect, useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { invalidateCache } from "@/lib/appService";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ANDROID_DISTRIBUTIONS, DIST_LABELS, IOS_DISTRIBUTIONS, canOwnApp, validateBuildFile } from "@/lib/appHelpers";

export default function VersionDialog({ open, onOpenChange, app, user, onCreated }) {
  const [platform, setPlatform] = useState("android");
  const [versionNumber, setVersionNumber] = useState("");
  const [buildNumber, setBuildNumber] = useState("");
  const [distType, setDistType] = useState("apk");
  const [file, setFile] = useState(null);
  const [distributionUrl, setDistributionUrl] = useState("");
  const [instructions, setInstructions] = useState("");
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("published");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const isOwner = canOwnApp(app, user);

  useEffect(() => {
    if (!open) return;
    const p = (app?.platforms || ["android"])[0];
    setPlatform(p);
    setDistType(p === "ios" ? "testflight" : "apk");
    setVersionNumber("");
    setBuildNumber("");
    setFile(null);
    setDistributionUrl("");
    setInstructions("");
    setNotes("");
    setStatus(isOwner ? "published" : "pending_review");
    setError("");
  }, [open]);

  const changePlatform = (p) => {
    setPlatform(p);
    setDistType(p === "ios" ? "testflight" : "apk");
    setFile(null);
    setError("");
  };

  const distOptions = platform === "ios" ? IOS_DISTRIBUTIONS : ANDROID_DISTRIBUTIONS;
  const needsFile = platform === "android" && (distType === "apk" || distType === "aab");

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!versionNumber.trim()) return setError("Indica el número de versión (por ejemplo 1.0.0).");
    if (!distOptions.includes(distType)) return setError("Selecciona un método de distribución válido.");
    if (needsFile && !file) return setError("Selecciona el archivo de la build.");
    if (file) {
      const fileError = validateBuildFile(file, platform);
      if (fileError) return setError(fileError);
    }
    if (platform === "ios" && !distributionUrl.trim()) {
      return setError("En iPhone se requiere un enlace autorizado (TestFlight, Ad Hoc o distribución empresarial).");
    }
    if (distType === "link" && !distributionUrl.trim()) return setError("Indica el enlace de distribución.");

    setSaving(true);
    try {
      let file_uri = "";
      let file_name = "";
      let file_size = 0;
      if (file) {
        const res = await base44.integrations.Core.UploadPrivateFile({ file });
        file_uri = res.file_uri;
        file_name = file.name;
        file_size = file.size;
      }
      const finalStatus = isOwner ? status : "pending_review";
      const version = await base44.entities.Version.create({
        application_id: app.id,
        application_name: app.name,
        app_visibility: app.visibility,
        app_members: app.members || [],
        app_editors: app.editors || [],
        version_number: versionNumber.trim(),
        build_number: buildNumber.trim(),
        platform,
        distribution_type: distType,
        file_uri,
        file_name,
        file_size,
        distribution_url: distributionUrl.trim(),
        install_instructions: instructions.trim(),
        release_notes: notes.trim(),
        status: finalStatus,
        uploaded_by_email: user?.email || "",
        uploaded_by_name: user?.full_name || "",
        published_date: finalStatus === "published" ? new Date().toISOString() : null,
      });
      if (finalStatus === "published") {
        await base44.entities.Application.update(app.id, { latest_version: versionNumber.trim() });
      }
      invalidateCache("apps:");
      invalidateCache("catalog:");
      toast.success("Versión registrada");
      onOpenChange(false);
      onCreated?.(version);
    } catch (err) {
      setError(err?.message || "No se pudo registrar la versión.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Nueva versión</DialogTitle>
          <DialogDescription>
            Sube la build o guarda el enlace autorizado. El archivo se guarda de forma privada (solo accesible con enlace firmado).
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label>Plataforma</Label>
            <div className="flex gap-2">
              {(app?.platforms || ["android"]).map((p) => (
                <button
                  type="button"
                  key={p}
                  onClick={() => changePlatform(p)}
                  className={
                    "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors " +
                    (platform === p ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")
                  }
                >
                  {p === "android" ? "Android" : "iPhone"}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="v-number">Versión</Label>
              <Input id="v-number" value={versionNumber} onChange={(e) => setVersionNumber(e.target.value)} placeholder="1.0.0" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="v-build">Build</Label>
              <Input id="v-build" value={buildNumber} onChange={(e) => setBuildNumber(e.target.value)} placeholder="100" />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Método de distribución</Label>
            <Select value={distType} onValueChange={setDistType}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {distOptions.map((d) => (
                  <SelectItem key={d} value={d}>
                    {DIST_LABELS[d]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {platform === "ios" && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs leading-relaxed text-slate-500">
              Apple no permite instalar un IPA desde cualquier navegador. Usa TestFlight, Ad Hoc o distribución empresarial y pega el enlace autorizado.
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="v-file">
              Archivo {platform === "ios" ? "(IPA, opcional si usas enlace)" : needsFile ? "(obligatorio)" : "(opcional)"}
            </Label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-500 hover:border-slate-400">
              <Upload className="h-4 w-4" />
              <span className="truncate">
                {file ? `${file.name} · ${(file.size / (1024 * 1024)).toFixed(1)} MB` : `Selecciona ${platform === "ios" ? ".ipa" : ".apk o .aab"} (máx. 150 MB)`}
              </span>
              <input
                id="v-file"
                type="file"
                accept={platform === "ios" ? ".ipa" : ".apk,.aab"}
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="v-url">{platform === "ios" ? "Enlace autorizado (obligatorio)" : "Enlace de distribución (opcional)"}</Label>
            <Input
              id="v-url"
              value={distributionUrl}
              onChange={(e) => setDistributionUrl(e.target.value)}
              placeholder={platform === "ios" ? "https://testflight.apple.com/join/..." : "https://..."}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="v-instr">Instrucciones de instalación</Label>
            <Textarea id="v-instr" value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} placeholder="Pasos breves para instalar esta build" />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="v-notes">Notas de la versión</Label>
            <Textarea id="v-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} placeholder="Cambios incluidos" />
          </div>

          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select value={isOwner ? status : "pending_review"} onValueChange={setStatus} disabled={!isOwner}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="draft">Borrador</SelectItem>
                <SelectItem value="pending_review">Pendiente de revisión</SelectItem>
                {isOwner && <SelectItem value="published">Publicada</SelectItem>}
              </SelectContent>
            </Select>
            {!isOwner && <p className="text-xs text-slate-400">Los desarrolladores dejan las builds pendientes de revisión del propietario.</p>}
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Registrar versión
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}