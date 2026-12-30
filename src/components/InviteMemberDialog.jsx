import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { grantAppAccess, invalidateCache } from "@/lib/appService";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const ROLE_PERMISSIONS = {
  developer: ["upload_builds", "view_builds"],
  tester: ["view_builds"],
};

export default function InviteMemberDialog({ open, onOpenChange, workspace, onCreated }) {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("tester");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setEmail("");
    setName("");
    setRole("tester");
    setError("");
  }, [open]);

  const submit = async (e) => {
    e.preventDefault();
    setError("");
    const clean = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) return setError("Escribe un email válido.");
    if (clean === (workspace.owner_email || "").toLowerCase()) return setError("Esa persona ya es la propietaria del espacio.");

    setSaving(true);
    try {
      await base44.entities.Membership.create({
        workspace_id: workspace.id,
        workspace_name: workspace.name,
        user_email: clean,
        user_name: name.trim(),
        role,
        permissions: ROLE_PERMISSIONS[role] || ["view_builds"],
        status: "active",
      });

      const members = Array.from(new Set([...(workspace.members || []), clean]));
      const appsPage = await base44.entities.Application.filter({ workspace_id: workspace.id }, { limit: 100 });

      // Sincroniza el acceso en las aplicaciones del espacio (en paralelo)
      await Promise.all([
        base44.entities.Workspace.update(workspace.id, { members }),
        ...(appsPage.items || []).map((app) =>
          grantAppAccess(app, [clean], { asEditor: role === "developer" })
        ),
      ]);
      invalidateCache("workspaces:");

      toast.success("Miembro añadido al espacio");
      onOpenChange(false);
      onCreated?.();
    } catch (err) {
      setError(err?.message || "No se pudo invitar al miembro.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Invitar miembro</DialogTitle>
          <DialogDescription>
            La persona debe registrarse en la app con este email para ver sus builds asignadas.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="m-email">Email</Label>
            <Input id="m-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="persona@ejemplo.com" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="m-name">Nombre (opcional)</Label>
            <Input id="m-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Nombre del miembro" />
          </div>
          <div className="space-y-1.5">
            <Label>Rol y permisos</Label>
            <Select value={role} onValueChange={setRole}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="tester">Tester · ver builds asignadas</SelectItem>
                <SelectItem value="developer">Desarrollador · subir builds y ver versiones</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800">
              {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Añadir miembro
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}