import { Tile, type TileAnim } from "./Tile";
import type { Direction } from "../lib/format";

type Props = {
  grid: number[][] | null;
  size?: number; // total board pixel side length
  prevGrid?: number[][] | null;
  lastDirection?: Direction | null;
};

const DEFAULT_GRID: number[][] = [
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
  [0, 0, 0, 0],
];

function classify(prev: number, next: number): TileAnim {
  if (next === 0) return "none";
  if (prev === 0 && next !== 0) return "spawn";
  if (prev !== 0 && next > prev) return "merge";
  if (prev === next) return "none";
  // prev != 0, next != prev — slid in from elsewhere.
  return "slide";
}

/** Direction the new content slides in *from* — opposite the move direction. */
function fromDirectionFor(move: Direction | null | undefined): Direction | undefined {
  if (!move) return undefined;
  switch (move) {
    case "up":
      return "down";
    case "down":
      return "up";
    case "left":
      return "right";
    case "right":
      return "left";
  }
}

export function Board({ grid, size = 240, prevGrid, lastDirection }: Props) {
  const rows = grid ?? DEFAULT_GRID;
  const n = Math.max(rows.length, 4);
  const gap = Math.max(4, Math.floor(size * 0.025));
  const padding = gap;
  const tileSize = Math.floor((size - padding * 2 - gap * (n - 1)) / n);
  const slideFrom = fromDirectionFor(lastDirection ?? null);

  return (
    <div
      className="rounded-md"
      style={{
        background: "#bbada0",
        padding,
        width: size,
        height: size,
        display: "grid",
        gridTemplateColumns: `repeat(${n}, ${tileSize}px)`,
        gridTemplateRows: `repeat(${n}, ${tileSize}px)`,
        gap,
        boxSizing: "content-box",
      }}
    >
      {rows.flatMap((row, r) =>
        row.map((v, c) => {
          const prevV = prevGrid?.[r]?.[c] ?? 0;
          // Only animate when something actually changed.
          let anim: TileAnim = "none";
          if (prevGrid && v !== prevV) {
            anim = classify(prevV, v);
          }
          // React key strategy: incorporate value so spawn/merge instances unmount/remount,
          // making the keyframe replay reliably. Slide tiles also remount per move
          // because the value changes when a new tile slides in.
          const key = `${r}-${c}-${v}-${anim}`;
          return (
            <Tile
              key={key}
              value={v}
              size={tileSize}
              anim={anim}
              slideFrom={anim === "slide" ? slideFrom : undefined}
              gap={gap}
            />
          );
        })
      )}
    </div>
  );
}
