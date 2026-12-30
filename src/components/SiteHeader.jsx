import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/AuthContext";

export default function SiteHeader() {
  const { user, isLoadingAuth, navigateToLogin } = useAuth();

  return (
    <header className="sticky top-0 z-30 border-b-2 border-ink bg-paper">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
        <Link to="/" className="flex items-center gap-3">
          <span className="flex h-9 w-9 items-center justify-center border-2 border-ink bg-ink font-mono text-xs font-bold text-white">AH</span>
          <span className="font-mono text-xs font-bold uppercase tracking-[0.18em] text-ink">
            AppHub<span className="text-rust">/</span>Manager
          </span>
        </Link>
        <nav className="hidden items-center gap-7 font-mono text-[11px] uppercase tracking-widest text-slate-600 md:flex">
          <Link to="/" className="transition-colors hover:text-ink">Catálogo</Link>
          <a href="/#como-funciona" className="transition-colors hover:text-ink">Cómo funciona</a>
        </nav>
        <div className="flex items-center gap-2">
          {!isLoadingAuth && user ? (
            <Button asChild size="sm" className="border-2 border-ink bg-ink font-mono text-[11px] uppercase tracking-wider text-white hover:bg-rust">
              <Link to="/dashboard">Ir al panel</Link>
            </Button>
          ) : (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigateToLogin()}
                className="font-mono text-[11px] uppercase tracking-wider text-ink hover:bg-slate-100"
              >
                Entrar
              </Button>
              <Button asChild size="sm" className="border-2 border-ink bg-ink font-mono text-[11px] uppercase tracking-wider text-white hover:bg-rust">
                <Link to="/register">Crear cuenta</Link>
              </Button>
            </>
          )}
        </div>
      </div>
    </header>
  );
}