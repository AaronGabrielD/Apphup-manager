import { useEffect, useState } from "react";
import { AlertCircle, Archive, CheckCircle2, Clock3, Database, Loader2 } from "lucide-react";
import {
  getAndroidPersistenceCapabilities,
  listAndroidRuntimeBackups,
} from "@/lib/runtime/runtime.server";

function formatDate(value) {
  if (!value) return "Fecha no disponible";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Fecha no disponible";
  return new Intl.DateTimeFormat("es-ES", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

function BackupStatus({ status }) {
  const labels = {
    saving: "Guardando",
    pending: "Pendiente",
    ready: "Disponible",
    failed: "Fallido",
  };
  const styles = {
    saving: "bg-amber-50 text-amber-700",
    pending: "bg-slate-100 text-slate-600",
    ready: "bg-emerald-50 text-emerald-700",
    failed: "bg-red-50 text-red-700",
  };
  return (
    <span className={"rounded-full px-2.5 py-1 text-xs font-medium " + (styles[status] || styles.pending)}>
      {labels[status] || "Estado desconocido"}
    </span>
  );
}

export default function AndroidBackupPanel({ applicationId }) {
  const [backups, setBackups] = useState([]);
  const [capabilities, setCapabilities] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");

    Promise.all([
      listAndroidRuntimeBackups({ data: { applicationId } }),
      getAndroidPersistenceCapabilities({ data: { applicationId } }),
    ])
      .then(([items, available]) => {
        if (!active) return;
        setBackups(Array.isArray(items) ? items : []);
        setCapabilities(available);
      })
      .catch((loadError) => {
        if (!active) return;
        setError(loadError?.message || "No se pudo cargar el historial de respaldos.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [applicationId]);

  return (
    <section className="border-2 border-ink bg-white p-6 shadow-retro">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-slate-100 p-2 text-slate-700">
          <Database className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold tracking-tight text-slate-900">Respaldos Android</h2>
          <p className="mt-1 text-xs text-slate-500">
            Historial de copias asociadas a esta aplicación. El APK original y los datos que genera la app son elementos distintos.
          </p>
        </div>
      </div>

      {capabilities && !capabilities.snapshotSaveAvailable && (
        <div className="mt-4 flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">Guardado y restauración no están conectados</p>
            <p className="mt-1 text-xs leading-5">
              Falta configurar un ejecutor externo de gmsaas y credenciales de Genymotion. No se iniciará ni se detendrá ningún dispositivo desde esta pantalla.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" className="mt-4 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="mt-5 flex items-center gap-2 text-sm text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Cargando respaldos…
        </div>
      ) : backups.length === 0 ? (
        <div className="mt-5 rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center">
          <Archive className="mx-auto h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm font-medium text-slate-700">Todavía no hay respaldos</p>
          <p className="mt-1 text-xs text-slate-500">Cuando se configure el proceso de guardado, las copias verificadas aparecerán aquí.</p>
        </div>
      ) : (
        <div className="mt-5 divide-y divide-slate-100">
          {backups.map((backup) => (
            <article key={backup.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {backup.backup_kind === "application_export" ? "Exportación de la aplicación" : "Imagen Android de Genymotion"}
                  </h3>
                  <BackupStatus status={backup.status} />
                </div>
                <p className="mt-1 break-all text-xs text-slate-500">{backup.source_package_name || "Paquete Android no registrado"}</p>
                {backup.recipe_name && (
                  <p className="mt-1 text-xs text-slate-600">Receta: {backup.recipe_name}{backup.os_image_name ? " · Imagen: " + backup.os_image_name : ""}</p>
                )}
                {backup.failure_code && <p className="mt-1 text-xs text-red-600">Código: {backup.failure_code}</p>}
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-xs text-slate-500">
                {backup.status === "ready" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : <Clock3 className="h-3.5 w-3.5" />}
                {formatDate(backup.last_verified_at || backup.created_at)}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}