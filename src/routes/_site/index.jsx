import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { listPublicApps } from "@/lib/appService";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import AppCard from "@/components/AppCard";

export const Route = createFileRoute("/_site/")({
  head: () => ({
    meta: [
      { title: "AppHub Manager · Catálogo de aplicaciones" },
      { name: "description", content: "Catálogo y distribución centralizada de aplicaciones Android y iPhone." },
    ],
  }),
  component: CatalogPage,
});

const STEPS = [
  {
    n: "01",
    title: "Android: APK / AAB",
    text: "Descarga directa del archivo desde el enlace de la versión, con validación de extensión y tamaño antes de aceptar la build.",
  },
  {
    n: "02",
    title: "iPhone: método autorizado",
    text: "TestFlight, Ad Hoc o distribución empresarial. Guardamos el enlace o las instrucciones oficiales, sin instalar IPA desde el navegador.",
  },
  {
    n: "03",
    title: "Espacios privados",
    text: "Invita a tu equipo y testers con permisos concretos. Las builds privadas nunca se comparten con usuarios no autorizados.",
  },
];

function CatalogPage() {
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");

  useEffect(() => {
    listPublicApps()
      .then((page) => {
        setApps(page.items || []);
        setNextCursor(page.has_more ? page.next_cursor : null);
      })
      .catch(() => setApps([]))
      .finally(() => setLoading(false));
  }, []);

  const loadMore = async () => {
    if (!nextCursor) return;
    setLoadingMore(true);
    try {
      const page = await listPublicApps(nextCursor);
      setApps((prev) => [...prev, ...(page.items || [])]);
      setNextCursor(page.has_more ? page.next_cursor : null);
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = apps.filter((a) => {
    const q = query.trim().toLowerCase();
    const matchesQuery =
      !q ||
      (a.name || "").toLowerCase().includes(q) ||
      (a.description || "").toLowerCase().includes(q) ||
      (a.category || "").toLowerCase().includes(q);
    const matchesFilter = filter === "all" || (a.platforms || []).includes(filter);
    return matchesQuery && matchesFilter;
  });

  return (
    <div>
      {/* Hero */}
      <section className="border-b-2 border-ink">
        <div className="mx-auto max-w-6xl px-5 pb-14 pt-14 md:pt-20">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-rust">// catálogo de builds</p>
          <h1 className="mt-5 max-w-3xl text-4xl font-bold leading-[0.98] tracking-tight text-ink md:text-6xl">
            Sube tus apps.
            <br />
            Compártelas.
            <br />
            <span className="bg-mustard px-1">Instálalas.</span>
          </h1>
          <p className="mt-6 max-w-xl text-base leading-relaxed text-slate-600">
            Sube un APK, AAB o IPA, registra cada versión y decide quién puede acceder. Catálogo público para todos y espacios privados para tu equipo y testers.
          </p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Button asChild className="h-11 border-2 border-ink bg-ink px-6 font-mono text-[11px] font-bold uppercase tracking-widest text-white shadow-[4px_4px_0_0_#c4451f] hover:bg-rust hover:shadow-none">
              <Link to="/my-apps">Subir una aplicación</Link>
            </Button>
            <Button
              variant="outline"
              onClick={() => document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" })}
              className="h-11 border-2 border-ink bg-white px-6 font-mono text-[11px] font-bold uppercase tracking-widest text-ink hover:bg-slate-100"
            >
              Explorar catálogo
            </Button>
          </div>

          <div className="mt-12 flex flex-wrap gap-x-8 gap-y-2 border-t-2 border-dashed border-slate-300 pt-4 font-mono text-[11px] uppercase tracking-wider text-slate-500">
            <span>Android → apk / aab</span>
            <span>iOS → testflight / ad hoc / empresa</span>
            <span>Privado → espacios y testers</span>
          </div>
        </div>
      </section>

      {/* Catalog */}
      <section id="catalogo" className="mx-auto max-w-6xl px-5 py-14">
        <div className="mb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-500">[ catálogo público ]</p>
            <h2 className="mt-2 text-2xl font-bold tracking-tight text-ink">Aplicaciones disponibles</h2>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar aplicación..."
                className="h-10 w-full border-2 border-ink bg-white pl-9 font-mono text-xs sm:w-64"
              />
            </div>
            <div className="flex gap-1">
              {[
                { key: "all", label: "Todas" },
                { key: "android", label: "Android" },
                { key: "ios", label: "iOS" },
              ].map((f) => (
                <button
                  key={f.key}
                  onClick={() => setFilter(f.key)}
                  className={
                    "border-2 border-ink px-3 py-1.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors " +
                    (filter === f.key ? "bg-ink text-white" : "bg-white text-ink hover:bg-slate-100")
                  }
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} className="h-52 border-2 border-ink" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="border-2 border-dashed border-ink bg-white/60 py-16 text-center">
            <p className="font-mono text-xs uppercase tracking-wider text-slate-500">Aún no hay aplicaciones públicas que coincidan con tu búsqueda.</p>
          </div>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {filtered.map((app) => (
              <AppCard key={app.id} app={app} to="/apps/$appId" params={{ appId: app.id }} />
            ))}
          </div>
        )}
        {nextCursor && !query.trim() && filter === "all" && (
          <div className="mt-8 text-center">
            <Button
              variant="outline"
              onClick={loadMore}
              disabled={loadingMore}
              className="border-2 border-ink bg-white font-mono text-[11px] font-bold uppercase tracking-widest hover:bg-slate-100"
            >
              {loadingMore ? "Cargando..." : "Cargar más aplicaciones"}
            </Button>
          </div>
        )}
      </section>

      {/* How it works */}
      <section id="como-funciona" className="border-t-2 border-ink bg-white">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-rust">// cómo funciona</p>
          <h2 className="mt-3 text-2xl font-bold tracking-tight text-ink md:text-3xl">Distribución clara, sin promesas imposibles</h2>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-slate-600">
            Cada plataforma tiene su camino. AppHub guarda el archivo o el enlace autorizado y muestra al usuario exactamente cómo instalar.
          </p>
          <div className="mt-10 grid gap-5 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="border-2 border-ink bg-paper p-6 shadow-retro">
                <span className="font-mono text-xs font-bold tracking-widest text-rust">{s.n}</span>
                <h3 className="mt-3 text-base font-bold text-ink">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-600">{s.text}</p>
              </div>
            ))}
          </div>
          <p className="mt-8 font-mono text-[11px] uppercase tracking-wider text-slate-500">
            Acceso controlado por rol: propietario · desarrollador · tester · visitante
          </p>
        </div>
      </section>
    </div>
  );
}