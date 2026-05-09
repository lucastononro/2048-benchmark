import { forwardRef } from "react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

type Variant = "primary" | "secondary" | "danger" | "ghost" | "subtle";
type Size = "sm" | "md" | "lg";

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  block?: boolean;
};

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-lg font-semibold " +
  "transition-all duration-150 ease-out " +
  "focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-amber-300 " +
  "disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:translate-y-0 " +
  "active:translate-y-px select-none";

const VARIANTS: Record<Variant, string> = {
  primary:
    "bg-amber-500 text-white shadow-sm shadow-amber-500/25 hover:bg-amber-400 hover:-translate-y-px hover:shadow-md",
  secondary:
    "bg-white text-slate-800 border border-slate-200 shadow-sm hover:bg-slate-50 hover:border-slate-300",
  danger:
    "bg-rose-600 text-white shadow-sm shadow-rose-600/25 hover:bg-rose-500 hover:-translate-y-px hover:shadow-md",
  ghost:
    "bg-transparent text-slate-700 hover:bg-slate-100",
  subtle:
    "bg-slate-100 text-slate-700 hover:bg-slate-200",
};

const SIZES: Record<Size, string> = {
  sm: "h-8 px-3 text-xs",
  md: "h-9 px-4 text-sm",
  lg: "h-11 px-6 text-base",
};

export const Button = forwardRef<HTMLButtonElement, Props>(function Button(
  {
    variant = "secondary",
    size = "md",
    leftIcon,
    rightIcon,
    block = false,
    className = "",
    children,
    type = "button",
    ...rest
  },
  ref
) {
  const cls = [
    BASE,
    VARIANTS[variant],
    SIZES[size],
    block ? "w-full" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button ref={ref} type={type} className={cls} {...rest}>
      {leftIcon && <span className="-ml-0.5 inline-flex">{leftIcon}</span>}
      <span className="inline-flex items-center">{children}</span>
      {rightIcon && <span className="-mr-0.5 inline-flex">{rightIcon}</span>}
    </button>
  );
});
