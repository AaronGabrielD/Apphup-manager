import { useEffect, useRef, useState } from "react";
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
import { inspectApkFile } from "@/lib/apk/apk-inspector";

export default function VersionDialog({ open, onOpenChange, app, user, onCreated }) {
  const [platform, setPlatform] = useState("android");
  const [versionNumber, setVersionNumber] = useState("");
  const [buildNumber, setBuildNumber] = useState("");
  const [distType, setDistType] = useState("apk");
  const [file, setFile] = useState(null);
  const [apkMetadata, setApkMetadata] = useState(null);
  const [inspecting, setInspecting] = useState(false);
  const selectionRef = useRef(0);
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
    selectionRef.current += 1;
    setFile(null);
    setApkMetadata(null);
    setInspecting(false);
    setDistributionUrl("");
    setInstructions("");
    setNotes("");
    setStatus(isOwner ? "published" : "pending_review");
    setError("");
  }, [open]);

  const changePlatform = (p) => {
    setPlatform(p);
    setDistType(p === "ios" ? "testflight" : "apk");
    selectionRef.current += 1;
    setFile(null);
    setApkMetadata(null);
    setInspecting(false);
    setError("");
  };

  const changeDistributionType = (value) => {
    setDistType(value);
    setApkMetadata(null);
    setError("");
  };

  const selectBuildFile = async (event) => {
    const selectedFile = event.target.files?.[0] || null;
    const selectionId = ++selectionRef.current;
    setFile(selectedFile);
    setApkMetadata(null);
    setError("");

    if (!selectedFile || platform !== "android" || !selectedFile.name.toLowerCase().endsWith(".apk")) {
      setInspecting(false);
      return;
    }

    setInspecting(true);
    try {
      const metadata = await inspectApkFile(selectedFile);
      if (selectionId === selectionRef.current) setApkMetadata(metadata);
    } catch (inspectionError) {
      if (selectionId === selectionRef.current) {
        setFile(null);
        setError(inspectionError?.message || "No se pudo verificar el APK.");
        event.target.value = "";
      }
    } finally {
      if (selectionId === selectionRef.current) setInspecting(false);
    }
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
    if (file && platform === "android" && distType === "apk" && !file.name.toLowerCase().endsWith(".apk")) {
      return setError("El método APK directo requiere un archivo .apk, no un .aab.");
    }
    if (file && platform === "android" && distType === "aab" && !file.name.toLowerCase().endsWith(".aab")) {
      return setError("El método AAB requiere un archivo .aab.");
    }
    if (platform === "android" && distType === "apk" && file && !apkMetadata) {
      return setError("El APK debe superar la verificación de su manifiesto antes de subirse.");
    }
    if (inspecting) return setError("Espera a que termine la verificación del archivo.");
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
        if (typeof res?.file_uri !== "string" || !res.file_uri.trim()) {
          throw new Error("El almacenamiento no devolvió una ubicación privada para el archivo.");
        }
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
        ...(apkMetadata ? {
          package_name: apkMetadata.packageName,
          apk_version_name: apkMetadata.versionName || "",
          apk_version_code: apkMetadata.versionCode ?? undefined,
          min_sdk_version: apkMetadata.minSdkVersion ?? undefined,
          target_sdk_version: apkMetadata.targetSdkVersion ?? undefined,
          apk_manifest_valid: true,
          apk_installable: platform === "android" && distType === "apk",
        } : {}),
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
            <Select value={distType} onValueChange={changeDistributionType}>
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
                onChange={selectBuildFile}
              />
            </label>
          </div>
          {inspecting && <p className="text-xs text-slate-500">Verificando el ZIP y el manifiesto Android…</p>}
          {apkMetadata && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <p className="font-semibold">APK verificado · {apkMetadata.packageName}</p>
              <p>Versión interna: {apkMetadata.versionName || "no declarada"} · versionCode: {apkMetadata.versionCode ?? "no declarado"}</p>
              <p>SDK mínimo: {apkMetadata.minSdkVersion ?? "no declarado"} · SDK objetivo: {apkMetadata.targetSdkVersion ?? "no declarado"}</p>
            </div>
          )}
          {platform === "android" && distType === "aab" && (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
              Un AAB se puede conservar para distribución, pero no se instala directamente en el dispositivo remoto. Para ejecutarlo habrá que generar un APK instalable mediante un flujo de conversión verificado.
            </p>
          )}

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
            <Button type="submit" disabled={saving || inspecting} className="bg-slate-900 hover:bg-slate-800">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Registrar versión
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}