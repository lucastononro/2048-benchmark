type Status = "pending" | "running" | "completed" | "errored" | string;

const STYLES: Record<string, string> = {
  pending: "bg-slate-100 text-slate-700 ring-1 ring-inset ring-slate-200",
  running:
    "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300/60 " +
    "shadow-[0_0_0_3px_rgba(251,191,36,0.12)]",
  completed:
    "bg-emerald-100 text-emerald-900 ring-1 ring-inset ring-emerald-300/60",
  errored: "bg-rose-100 text-rose-900 ring-1 ring-inset ring-rose-300/60",
  cancelled:
    "bg-orange-100 text-orange-900 ring-1 ring-inset ring-orange-300/60",
};

const DOT: Record<string, string> = {
  pending: "bg-slate-400",
  running: "bg-amber-500 animate-pulse",
  completed: "bg-emerald-500",
  errored: "bg-rose-500",
  cancelled: "bg-orange-500",
};

type Props = {
  status: Status;
  className?: string;
  withDot?: boolean;
};

export function StatusBadge({ status, className = "", withDot = true }: Props) {
  const cls = STYLES[status] ?? STYLES.pending;
  const dot = DOT[status] ?? DOT.pending;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-tight ${cls} ${className}`}
    >
      {withDot && (
        <span
          aria-hidden="true"
          className={`inline-block h-1.5 w-1.5 rounded-full ${dot}`}
        />
      )}
      {status}
    </span>
  );
}
