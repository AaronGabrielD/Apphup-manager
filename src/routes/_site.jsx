import { createFileRoute, Outlet } from "@tanstack/react-router";
import SiteHeader from "@/components/SiteHeader";

export const Route = createFileRoute("/_site")({
  component: SiteLayout,
});

function SiteLayout() {
  return (
    <div className="min-h-screen bg-paper text-ink">
      <SiteHeader />
      <Outlet />
      <footer className="border-t-2 border-ink bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-5 py-6 font-mono text-[10px] uppercase tracking-widest text-slate-500 sm:flex-row">
          <p>AppHub / Manager</p>
          <p>Catálogo público · distribución privada</p>
        </div>
      </footer>
    </div>
  );
}