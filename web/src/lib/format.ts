// Lightweight formatting helpers — no extra deps.

const numberFormatter = new Intl.NumberFormat();

export function formatNumber(n: number | null | undefined, digits?: number): string {
  if (n == null || Number.isNaN(n)) return "—";
  if (digits != null) {
    return new Intl.NumberFormat(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(n);
  }
  return numberFormatter.format(n);
}

export function formatMoney(n: number | null | undefined, digits = 4): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `$${n.toLocaleString(undefined, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

/** Returns a relative time string like "2 minutes ago" or "in 5 seconds". */
export function formatRelative(iso: string | null | undefined): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const diffMs = Date.now() - t;
  const past = diffMs >= 0;
  const abs = Math.abs(diffMs);

  const sec = Math.round(abs / 1000);
  const min = Math.round(abs / 60000);
  const hr = Math.round(abs / 3_600_000);
  const day = Math.round(abs / 86_400_000);

  let value: string;
  if (sec < 5) value = "just now";
  else if (sec < 60) value = `${sec} second${sec === 1 ? "" : "s"}`;
  else if (min < 60) value = `${min} minute${min === 1 ? "" : "s"}`;
  else if (hr < 24) value = `${hr} hour${hr === 1 ? "" : "s"}`;
  else value = `${day} day${day === 1 ? "" : "s"}`;

  if (value === "just now") return value;
  return past ? `${value} ago` : `in ${value}`;
}

export type Direction = "up" | "down" | "left" | "right";

export function normalizeDirection(d: string): Direction | null {
  const s = d.toLowerCase();
  if (s === "up" || s === "u" || s === "north") return "up";
  if (s === "down" || s === "d" || s === "south") return "down";
  if (s === "left" || s === "l" || s === "west") return "left";
  if (s === "right" || s === "r" || s === "east") return "right";
  return null;
}
