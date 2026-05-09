type Props = {
  message: string;
  onDismiss?: () => void;
  variant?: "error" | "warning" | "info";
  className?: string;
};

const VARIANT_STYLES = {
  error: "border-rose-200 bg-rose-50 text-rose-800",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  info: "border-slate-200 bg-slate-50 text-slate-700",
} as const;

const VARIANT_ICONS = {
  error: "⚠",
  warning: "!",
  info: "i",
} as const;

export function Toast({ message, onDismiss, variant = "error", className = "" }: Props) {
  const style = VARIANT_STYLES[variant];
  return (
    <div
      role="alert"
      className={`flex items-start gap-3 rounded-lg border px-3 py-2 text-sm shadow-sm ${style} ${className}`}
    >
      <span
        aria-hidden="true"
        className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/60 text-xs font-bold"
      >
        {VARIANT_ICONS[variant]}
      </span>
      <span className="flex-1 break-words leading-snug">{message}</span>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className="shrink-0 rounded p-1 text-current/70 hover:bg-black/5"
        >
          ×
        </button>
      )}
    </div>
  );
}
