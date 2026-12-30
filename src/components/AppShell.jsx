import { Link, useRouterState } from "@tanstack/react-router";
import { LayoutDashboard, Smartphone, Users, Download, LogOut } from "lucide-react";
import { useAuth } from "@/lib/AuthContext";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/dashboard", label: "Panel", icon: LayoutDashboard },
  { to: "/my-apps", label: "Mis apps", icon: Smartphone },
  { to: "/workspaces", label: "Espacios", icon: Users },
  { to: "/shared", label: "Mis builds", icon: Download },
];

export default function AppShell({ children }) {
  const { user, logout } = useAuth();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <div className="min-h-screen bg-paper text-ink">
      <div className="mx-auto flex max-w-7xl">
        {/* Sidebar */}
        <aside className="sticky top-0 hidden h-screen w-60 shrink-0 flex-col border-r-2 border-ink bg-white px-4 py-6 md:flex">
          <Link to="/" className="flex items-center gap-3 px-1">
            <span className="flex h-9 w-9 items-center justify-center border-2 border-ink bg-ink font-mono text-xs font-bold text-white">AH</span>
            <span className="font-mono text-[11px] font-bold uppercase tracking-[0.16em] text-ink">
              AppHub<span className="text-rust">/</span>Manager
            </span>
          </Link>

          <nav className="mt-8 flex flex-1 flex-col gap-2">
            {NAV.map((item) => {
              const active = pathname === item.to || pathname.startsWith(item.to + "/");
              const Icon = item.icon;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={cn(
                    "flex items-center gap-3 border-2 px-3 py-2 font-mono text-[11px] font-bold uppercase tracking-wider transition-colors",
                    active
                      ? "border-ink bg-ink text-white"
                      : "border-transparent text-slate-600 hover:border-ink hover:bg-paper hover:text-ink"
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mt-4 border-t-2 border-dashed border-slate-200 pt-4">
            <p className="truncate px-1 font-mono text-[10px] text-slate-500">{user?.email}</p>
            <button
              onClick={() => logout()}
              className="mt-2 flex w-full items-center gap-3 px-3 py-2 font-mono text-[11px] uppercase tracking-wider text-slate-500 transition-colors hover:text-rust"
            >
              <LogOut className="h-3.5 w-3.5" /> Salir
            </button>
          </div>
        </aside>

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Mobile top bar */}
          <div className="sticky top-0 z-30 border-b-2 border-ink bg-paper px-4 pt-3 md:hidden">
            <div className="flex items-center justify-between">
              <Link to="/" className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center border-2 border-ink bg-ink font-mono text-[10px] font-bold text-white">AH</span>
                <span className="font-mono text-[11px] font-bold uppercase tracking-widest">AppHub</span>
              </Link>
              <button onClick={() => logout()} className="font-mono text-[10px] uppercase tracking-wider text-slate-500">
                Salir
              </button>
            </div>
            <nav className="mt-3 flex gap-1 overflow-x-auto pb-2">
              {NAV.map((item) => {
                const active = pathname === item.to || pathname.startsWith(item.to + "/");
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    className={cn(
                      "whitespace-nowrap border-2 px-2.5 py-1 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors",
                      active ? "border-ink bg-ink text-white" : "border-ink bg-white text-ink"
                    )}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <main className="px-5 py-8 md:px-10">{children}</main>
        </div>
      </div>
    </div>
  );
}