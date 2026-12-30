import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import AppCard from "@/components/AppCard";
import NewAppDialog from "@/components/NewAppDialog";
import { listMyApps } from "@/lib/appService";

export const Route = createFileRoute("/_authed/my-apps/")({
  head: () => ({ meta: [{ title: "Mis aplicaciones · AppHub Manager" }] }),
  component: MyApps,
});

function MyApps() {
  const { user } = useAuth();
  const [apps, setApps] = useState(null);
  const [open, setOpen] = useState(false);

  const load = async () => {
    setApps(await listMyApps(user));
  };

  useEffect(() => {
    if (user) load();
  }, [user]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Mis aplicaciones</h1>
          <p className="mt-1 text-sm text-slate-500">Crea aplicaciones, sube versiones y controla su distribución.</p>
        </div>
        <Button onClick={() => setOpen(true)} className="rounded-xl bg-slate-900 hover:bg-slate-800">
          <Plus className="mr-1.5 h-4 w-4" /> Nueva aplicación
        </Button>
      </div>

      {apps === null ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-52 rounded-2xl" />
          ))}
        </div>
      ) : apps.length === 0 ? (
        <div className="border-2 border-dashed border-ink bg-white/60 py-16 text-center">
          <p className="text-sm text-slate-500">Aún no tienes aplicaciones. Crea la primera para subir tu build.</p>
          <Button onClick={() => setOpen(true)} className="mt-4 rounded-xl bg-slate-900 hover:bg-slate-800">
            <Plus className="mr-1.5 h-4 w-4" /> Nueva aplicación
          </Button>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {apps.map((app) => (
            <AppCard key={app.id} app={app} to="/my-apps/$appId" params={{ appId: app.id }} />
          ))}
        </div>
      )}

      <NewAppDialog
        open={open}
        onOpenChange={setOpen}
        user={user}
        onCreated={(app) => {
          setApps((prev) => [app, ...(prev || [])]);
        }}
      />
    </div>
  );
}