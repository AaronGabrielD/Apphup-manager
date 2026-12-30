import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus, Users, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import { invalidateCache, listMyWorkspaces } from "@/lib/appService";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";

export const Route = createFileRoute("/_authed/workspaces/")({
  head: () => ({ meta: [{ title: "Espacios · AppHub Manager" }] }),
  component: Workspaces,
});

function Workspaces() {
  const { user } = useAuth();
  const [workspaces, setWorkspaces] = useState(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setWorkspaces(await listMyWorkspaces(user));
  };

  useEffect(() => {
    if (user) load();
  }, [user]);

  const create = async (e) => {
    e.preventDefault();
    if (!name.trim()) return toast.error("Escribe un nombre para el espacio");
    setSaving(true);
    try {
      const ws = await base44.entities.Workspace.create({
        name: name.trim(),
        description: description.trim(),
        type: "private",
        owner_email: user.email,
        owner_name: user.full_name || "",
        members: [],
        status: "active",
      });
      await base44.entities.Membership.create({
        workspace_id: ws.id,
        workspace_name: ws.name,
        user_email: user.email,
        user_name: user.full_name || "",
        role: "owner",
        permissions: ["upload_builds", "manage_versions", "view_builds"],
        status: "active",
      });
      toast.success("Espacio creado");
      invalidateCache("workspaces:");
      setName("");
      setDescription("");
      setOpen(false);
      load();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Espacios</h1>
          <p className="mt-1 text-sm text-slate-500">Agrupa aplicaciones y comparte builds con tu equipo y testers.</p>
        </div>
        <Button onClick={() => setOpen(true)} className="rounded-xl bg-slate-900 hover:bg-slate-800">
          <Plus className="mr-1.5 h-4 w-4" /> Nuevo espacio
        </Button>
      </div>

      {workspaces === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-36 rounded-2xl" />
          ))}
        </div>
      ) : workspaces.length === 0 ? (
        <div className="border-2 border-dashed border-ink bg-white/60 py-16 text-center">
          <Users className="mx-auto h-7 w-7 text-slate-300" />
          <p className="mt-3 text-sm text-slate-500">Aún no tienes espacios. Crea uno para invitar a tus testers.</p>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {workspaces.map((w) => (
            <Link
              key={w.id}
              to="/workspaces/$workspaceId"
              params={{ workspaceId: w.id }}
              className="border-2 border-ink bg-white p-5 shadow-retro transition-all duration-150 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-retro-lg"
            >
              <div className="flex items-center justify-between">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white">
                  <Users className="h-4 w-4" />
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">
                  {w.type === "private" ? "Privado" : "Público"}
                </span>
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">{w.name}</h3>
              <p className="mt-1 line-clamp-2 text-sm text-slate-500">{w.description || "Sin descripción"}</p>
              <p className="mt-4 text-xs text-slate-400">{1 + (w.members || []).length} miembros</p>
            </Link>
          ))}
        </div>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Nuevo espacio</DialogTitle>
            <DialogDescription>Crea un espacio privado para compartir builds con tu equipo.</DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="ws-name">Nombre</Label>
              <Input id="ws-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Equipo de pruebas" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ws-desc">Descripción (opcional)</Label>
              <Textarea id="ws-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={saving} className="bg-slate-900 hover:bg-slate-800">
                {saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Crear espacio
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}