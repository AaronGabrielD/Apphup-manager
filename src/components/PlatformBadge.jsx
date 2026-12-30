export default function PlatformBadge({ platform }) {
  const isAndroid = platform === "android";
  return (
    <span
      className={
        "inline-flex items-center border border-ink px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider " +
        (isAndroid ? "bg-olive text-white" : "bg-white text-ink")
      }
    >
      {isAndroid ? "Android" : "iOS"}
    </span>
  );
}