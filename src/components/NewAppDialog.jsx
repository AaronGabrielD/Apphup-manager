import { useState } from "react";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { invalidateCache } from "@/lib/appService";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

export default function NewAppDialog({ open, onOpenChange, user, onCreated }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [platforms, setPlatforms] = useState(["android"]);
  const [iconFile, setIconFile] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const togglePlatform = (p) =>
    setPlatforms((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p]));

  const reset = () => {
    setName("");
    setDescription("");
    setCategory("");
    setPlatforms(["android"]);
    setIconFile(null);
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    if (!name.trim()) return setError("Escribe un nombre para la aplicación.");
    if (platforms.length === 0) return setError("Selecciona al menos una plataforma.");
    setSaving(true);
    try {
      let icon_url = "";
      if (iconFile) {
        if (!/\.(png|jpg|jpeg|webp|svg)$/i.test(iconFile.name)) throw new Error("El icono debe ser PNG, JPG, WEBP o SVG.");
        if (iconFile.size > 2 * 1024 * 1024) throw new Error("El icono no puede superar 2 MB.");
        const res = await base44.integrations.Core.UploadPublicFile({ file: iconFile });
        icon_url = res.file_url;
      }
      const app = await base44.entities.Application.create({
        name: name.trim(),
        description: description.trim(),
        category: category.trim() || "General",
        platforms,
        icon_url,
        visibility: "private",
        owner_email: user?.email || "",
        owner_name: user?.full_name || "",
        members: [],
        editors: [],
        status: "active",
      });
      toast.success("Aplicación creada");
      invalidateCache("apps:");
      invalidateCache("catalog:");
      reset();
      onOpenChange(false);
      onCreated?.(app);
    } catch (err) {
      setError(err?.message || "No se pudo crear la aplicación.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva aplicación</DialogTitle>
          <DialogDescription>Registra los datos básicos. Después podrás subir su primera versión.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="app-name">Nombre</Label>
            <Input id="app-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Mi aplicación" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="app-desc">Descripción</Label>
            <Textarea id="app-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="¿Qué hace la aplicación?" rows={3} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="app-cat">Categoría</Label>
              <Input id="app-cat" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Productividad" />
            </div>
            <div className="space-y-1.5">
              <Label>Plataformas</Label>
              <div className="flex gap-2">
                {[
                  { key: "android", label: "Android" },
                  { key: "ios", label: "iPhone" },
                ].map((p) => (
                  <button
                    type="button"
                    key={p.key}
                    onClick={() => togglePlatform(p.key)}
                    className={cn(
                      "flex-1 rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                      platforms.includes(p.key)
                        ? "border-slate-900 bg-slate-900 text-white"
                        : "border-slate-200 bg-white text-slate-600 hover:border-slate-300"
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="app-icon">Icono (opcional)</Label>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-slate-300 px-3 py-2.5 text-sm text-slate-500 hover:border-slate-400">
              <Upload className="h-4 w-4" />
              <span className="truncate">{iconFile ? iconFile.name : "Selecciona una imagen (PNG, JPG, SVG)"}</span>
              <input
                id="app-icon"
                type="file"
                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(e) => setIconFile(e.target.files?.[0] || null)}
              />
            </label>
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Crear aplicación
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}