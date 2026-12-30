import { useEffect, useRef, useState } from "react";
import "@genymotion/device-web-player/dist/css/device-renderer.min.css";

/**
 * Renders a real Genymotion SaaS Android device using the official Web Player.
 * The connection object must be created server-side and contains an
 * instance-scoped token, never the master Genymotion API token.
 *
 * The player exposes its own file-upload widget. Selecting an APK there sends
 * it to the Android VM and installs it. This is distinct from the AppHub
 * library upload; automated server-to-device installation is not claimed here.
 */
export default function GenymotionDevicePlayer({
  connection,
  className = "",
  onError,
}) {
  const containerRef = useRef(null);
  const [status, setStatus] = useState("idle");
  const [message, setMessage] = useState("Esperando la conexión Android.");

  useEffect(() => {
    let cancelled = false;
    let renderer = null;

    if (
      !connection?.webrtcAddress ||
      !connection?.fileUploadUrl ||
      !connection?.token ||
      !containerRef.current
    ) {
      setStatus("error");
      setMessage("Faltan datos temporales para conectar el dispositivo.");
      return undefined;
    }

    setStatus("loading");
    setMessage("Inicializando el reproductor Android…");

    import("@genymotion/device-web-player")
      .then((module) => {
        if (cancelled) return;

        const Factory =
          module.DeviceRendererFactory ||
          module.default?.DeviceRendererFactory;

        if (typeof Factory !== "function") {
          throw new Error("The Genymotion Web Player factory is unavailable.");
        }

        const factory = new Factory();
        renderer = factory.setupRenderer(containerRef.current, connection.webrtcAddress, {
          token: connection.token,
          fileUpload: true,
          fileUploadUrl: connection.fileUploadUrl,
          mouse: true,
          touch: true,
          keyboard: true,
          fullscreen: true,
          displayToolbar: true,
        });

        if (!cancelled) {
          setStatus("ready");
          setMessage("Reproductor inicializado. Esperando la transmisión del dispositivo.");
        }
      })
      .catch(() => {
        if (cancelled) return;
        setStatus("error");
        setMessage("No se pudo inicializar el reproductor Android.");
        onError?.({
          code: "WEB_PLAYER_INITIALIZATION_FAILED",
          message: "No se pudo inicializar el reproductor Android.",
        });
      });

    return () => {
      cancelled = true;
      try {
        if (typeof renderer?.destroy === "function") {
          renderer.destroy();
        } else {
          renderer?.VM_communication?.disconnect?.();
        }
      } catch {
        // Cleanup must not break route navigation.
      }
    };
  }, [
    connection?.webrtcAddress,
    connection?.fileUploadUrl,
    connection?.token,
    onError,
  ]);

  return (
    <section className={"w-full " + className}>
      <div className="mb-2 flex items-center justify-between gap-3 text-xs text-slate-500">
        <span>{message}</span>
        <span aria-live="polite" className="shrink-0">
          {status === "ready" ? "Reproductor listo" : status === "loading" ? "Conectando" : status === "error" ? "Error" : "Inactivo"}
        </span>
      </div>
      <div
        ref={containerRef}
        className="min-h-[480px] w-full overflow-hidden rounded-xl bg-slate-950"
        style={{ height: "min(78vh, 900px)" }}
        aria-label="Dispositivo Android remoto"
      />
    </section>
  );
}
