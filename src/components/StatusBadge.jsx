import { VERSION_STATUS } from "@/lib/appHelpers";
import { cn } from "@/lib/utils";

export default function StatusBadge({ status }) {
  const s = VERSION_STATUS[status] || { label: status, cls: "bg-slate-100 text-ink" };
  return (
    <span className={cn("inline-flex items-center border border-ink px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider", s.cls)}>
      {s.label}
    </span>
  );
}