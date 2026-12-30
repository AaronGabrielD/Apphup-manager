import { Image } from "@/components/ui/image";
import { flatFor } from "@/lib/appHelpers";
import { cn } from "@/lib/utils";

export default function AppIcon({ app, size = "md" }) {
  const dims =
    size === "lg"
      ? "h-16 w-16 text-2xl"
      : size === "sm"
        ? "h-9 w-9 text-sm"
        : "h-12 w-12 text-lg";
  if (app?.icon_url) {
    return <Image src={app.icon_url} alt={app.name} className={cn(dims, "shrink-0 border-2 border-ink object-cover")} fittingType="fill" />;
  }
  return (
    <div className={cn(dims, "flex shrink-0 items-center justify-center border-2 border-ink font-mono font-bold", flatFor(app?.name))}>
      {(app?.name || "?").charAt(0).toUpperCase()}
    </div>
  );
}