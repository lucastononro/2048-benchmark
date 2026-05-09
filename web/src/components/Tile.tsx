import { useEffect, useState } from "react";
import type { Direction } from "../lib/format";

type TileStyle = { bg: string; fg: string; fontScale?: number };

const PALETTE: Record<number, TileStyle> = {
  0: { bg: "#cdc1b4", fg: "transparent" },
  2: { bg: "#eee4da", fg: "#776e65" },
  4: { bg: "#ede0c8", fg: "#776e65" },
  8: { bg: "#f2b179", fg: "#f9f6f2" },
  16: { bg: "#f59563", fg: "#f9f6f2" },
  32: { bg: "#f67c5f", fg: "#f9f6f2" },
  64: { bg: "#f65e3b", fg: "#f9f6f2" },
  128: { bg: "#edcf72", fg: "#f9f6f2" },
  256: { bg: "#edcc61", fg: "#f9f6f2" },
  512: { bg: "#edc850", fg: "#f9f6f2" },
  1024: { bg: "#edc53f", fg: "#f9f6f2", fontScale: 0.78 },
  2048: { bg: "#edc22e", fg: "#f9f6f2", fontScale: 0.78 },
};

const SUPER: TileStyle = { bg: "#3c3a32", fg: "#f9f6f2", fontScale: 0.7 };

function styleForValue(v: number): TileStyle {
  if (v in PALETTE) return PALETTE[v];
  if (v === 0) return PALETTE[0];
  return SUPER;
}

export type TileAnim = "none" | "spawn" | "merge" | "slide";

type Props = {
  value: number;
  size: number; // pixel size of the tile
  /** What kind of animation to play this render. */
  anim?: TileAnim;
  /** Direction the slide should come *from* (opposite of move dir). */
  slideFrom?: Direction;
  /** Tile gap in px — used to compute slide translate distance. */
  gap?: number;
};

export function Tile({ value, size, anim = "none", slideFrom, gap = 0 }: Props) {
  const style = styleForValue(value);
  const fontScale = style.fontScale ?? 1;
  const baseFont = Math.max(10, Math.floor(size * 0.42 * fontScale));

  // For slide: start translated, then animate to (0,0) on next frame.
  const distance = size + gap;
  const initialTransform = (() => {
    if (anim !== "slide" || !slideFrom) return undefined;
    switch (slideFrom) {
      case "up":
        return `translate3d(0, ${-distance}px, 0)`;
      case "down":
        return `translate3d(0, ${distance}px, 0)`;
      case "left":
        return `translate3d(${-distance}px, 0, 0)`;
      case "right":
        return `translate3d(${distance}px, 0, 0)`;
    }
  })();

  const [slideTransform, setSlideTransform] = useState<string | undefined>(initialTransform);

  // Tiles are re-mounted by Board (key includes value+anim), so this effect
  // runs once per "new" tile state. We rAF to ensure the initial translated
  // transform paints before transitioning to (0,0).
  useEffect(() => {
    if (anim !== "slide") {
      setSlideTransform(undefined);
      return;
    }
    setSlideTransform(initialTransform);
    const raf = requestAnimationFrame(() => {
      setSlideTransform("translate3d(0, 0, 0)");
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pick the per-render animation class.
  let animClass = "";
  if (value !== 0) {
    if (anim === "spawn") animClass = "animate-pop";
    else if (anim === "merge") animClass = "animate-merge";
  }

  // Inline transform/transition only used when sliding.
  const dynamicStyle: React.CSSProperties = {
    width: size,
    height: size,
    background: style.bg,
    color: style.fg,
    fontSize: baseFont,
    lineHeight: 1,
  };
  if (anim === "slide") {
    dynamicStyle.transform = slideTransform;
    dynamicStyle.transition = "transform 150ms cubic-bezier(.2,.7,.3,1)";
    dynamicStyle.willChange = "transform";
  }

  return (
    <div
      className={`flex items-center justify-center rounded font-bold select-none ${animClass}`}
      style={dynamicStyle}
    >
      {value !== 0 ? value : ""}
    </div>
  );
}

export { styleForValue };
