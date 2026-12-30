import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { grantAppAccess } from "@/lib/appService";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

export default function GrantAccessDialog({ open, onOpenChange, app, versions, workspaces, onCreated }) {
  const [versionId, setVersionId] = useState("");
  const [targetType, setTargetType] = useState("user");
  const [email, setEmail] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [link, setLink] = useState("");
  const [instructions, setInstructions] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const preferred = versions.find((v) => v.status === "published") || versions[0];
    setVersionId(preferred?.id || "");
    setTargetType("user");
    setEmail("");
    setWorkspaceId(workspaces[0]?.id || "");
    setLink(preferred?.distribution_url || "");
    setInstructions(preferred?.install_instructions || "");
    setError("");
  }, [open]);

  const pickVersion = (id) => {
    setVersionId(id);
    const v = versions.find((x) => x.id === id);
    if (v) {
      setLink(v.distribution_url || "");
      setInstructions(v.install_instructions || "");
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const version = versions.find((v) => v.id === versionId);
    if (!version) return setError("Selecciona una versión para compartir.");
    let targetEmails = [];
    let targetName = "";
    if (targetType === "user") {
      const clean = email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return setError("Escribe un email válido.");
      targetEmails = [clean];
      targetName = clean;
    } else {
      const ws = workspaces.find((w) => w.id === workspaceId);
      if (!ws) return setError("Selecciona un espacio.");
      targetEmails = Array.from(new Set([ws.owner_email, ...(ws.members || [])].filter(Boolean).map((x) => x.toLowerCase())));
      targetName = ws.name;
    }

    setSaving(true);
    try {
      const grant = await base44.entities.InstallationAccess.create({
        application_id: app.id,
        application_name: app.name,
        version_id: version.id,
        version_number: version.version_number,
        platform: version.platform,
        distribution_type: version.distribution_type,
        link: link.trim(),
        instructions: instructions.trim(),
        target_type: targetType,
        target_name: targetName,
        target_emails: targetEmails,
        status: "active",
      });
      // Los destinatarios pasan a tener acceso a la aplicación privada
      const updated = await grantAppAccess(app, targetEmails);
      toast.success("Acceso compartido");
      onOpenChange(false);
      onCreated?.(grant, updated.members);
    } catch (err) {
      setError(err?.message || "No se pudo compartir el acceso.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Compartir acceso</DialogTitle>
          <DialogDescription>Autoriza a una persona o a un espacio para ver e instalar una versión concreta.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label>Versión</Label>
            <Select value={versionId} onValueChange={pickVersion}>
              <SelectTrigger>
                <SelectValue placeholder="Selecciona una versión" />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    v{v.version_number} · {v.platform === "android" ? "Android" : "iPhone"}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Destinatario</Label>
            <div className="flex gap-2">
              {[
                { key: "user", label: "Persona" },
                { key: "workspace", label: "Espacio" },
              ].map((t) => (
                <button
                  type="button"
                  key={t.key}
                  onClick={() => setTargetType(t.key)}
                  className={
                    "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors " +
                    (targetType === t.key ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-300")
                  }
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {targetType === "user" ? (
            <div className="space-y-1.5">
              <Label htmlFor="g-email">Email</Label>
              <Input id="g-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tester@ejemplo.com" />
            </div>
          ) : workspaces.length === 0 ? (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">Crea primero un espacio con miembros en la sección Espacios.</p>
          ) : (
            <div className="space-y-1.5">
              <Label>Espacio</Label>
              <Select value={workspaceId} onValueChange={setWorkspaceId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {workspaces.map((w) => (
                    <SelectItem key={w.id} value={w.id}>
                      {w.name} ({1 + (w.members || []).length} personas)
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="g-link">Enlace</Label>
            <Input id="g-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://..." />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="g-instr">Instrucciones</Label>
            <Textarea id="g-instr" value={instructions} onChange={(e) => setInstructions(e.target.value)} rows={2} />
          </div>

          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Compartir
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}