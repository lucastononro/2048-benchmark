import { useEffect, useRef, useState } from "react";
import { Board } from "./Board";
import { StatusBadge } from "./StatusBadge";
import { ScorePopupLayer, useScorePopups } from "./ScorePopup";
import type { GameState } from "../api";
import { normalizeDirection, type Direction } from "../lib/format";

type Props = {
  game: GameState;
};

export function GameCard({ game }: Props) {
  const completed = game.status === "completed" || game.status === "errored";

  const [prevGrid, setPrevGrid] = useState<number[][] | null>(null);
  const [lastDirection, setLastDirection] = useState<Direction | null>(null);
  const lastBoardRef = useRef<number[][] | null>(null);
  const lastMoveCountRef = useRef<number>(game.num_moves);

  const { popups, push: pushPopup, remove: removePopup } = useScorePopups();
  const [scorePulseKey, setScorePulseKey] = useState(0);
  const lastScoreRef = useRef<number>(game.score);

  const [completedFlash, setCompletedFlash] = useState(false);
  const lastStatusRef = useRef<GameState["status"]>(game.status);

  useEffect(() => {
    const board = game.current_board;
    if (board && lastBoardRef.current !== board) {
      if (game.num_moves > lastMoveCountRef.current && lastBoardRef.current) {
        setPrevGrid(lastBoardRef.current);
      } else if (!lastBoardRef.current) {
        setPrevGrid(null);
      }
      lastBoardRef.current = board;
      lastMoveCountRef.current = game.num_moves;
    }
  }, [game.current_board, game.num_moves]);

  useEffect(() => {
    if (game.score !== lastScoreRef.current) {
      const delta = game.score - lastScoreRef.current;
      lastScoreRef.current = game.score;
      if (delta > 0) {
        pushPopup(delta);
        setScorePulseKey((k) => k + 1);
      }
    }
  }, [game.score, pushPopup]);

  useEffect(() => {
    if (game.status === lastStatusRef.current) return;
    const justCompleted = game.status === "completed";
    lastStatusRef.current = game.status;
    if (!justCompleted) return;
    setCompletedFlash(true);
    const t = window.setTimeout(() => setCompletedFlash(false), 1000);
    return () => window.clearTimeout(t);
  }, [game.status]);

  useEffect(() => {
    if (game.game_id == null) return;
    const handler = (e: Event) => {
      const ce = e as CustomEvent<{ gameId: number; direction: string }>;
      if (ce.detail.gameId !== game.game_id) return;
      const d = normalizeDirection(ce.detail.direction);
      if (d) setLastDirection(d);
    };
    window.addEventListener("llm2048:move", handler as EventListener);
    return () => window.removeEventListener("llm2048:move", handler as EventListener);
  }, [game.game_id]);

  const cardClass = [
    "group relative rounded-xl border bg-white/80 p-4 shadow-soft backdrop-blur-sm",
    "transition-all duration-200",
    "hover:-translate-y-0.5 hover:shadow-lift",
    completed ? "opacity-95" : "",
    completedFlash
      ? "border-emerald-400 ring-2 ring-emerald-300 animate-completePulse"
      : "border-slate-200",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <div className={cardClass}>
      <div className="mb-3 flex items-start justify-between gap-2">
        <div className="flex items-baseline gap-5">
          <Stat label="score" pulseKey={scorePulseKey}>
            <span className="relative inline-flex items-baseline">
              {game.score}
              <ScorePopupLayer popups={popups} onExpire={removePopup} />
            </span>
          </Stat>
          <Stat label="max">{game.max_tile || "—"}</Stat>
          <Stat label="moves" muted>
            {game.num_moves}
          </Stat>
        </div>
        <StatusBadge status={game.status} />
      </div>

      <div className="flex justify-center">
        <Board
          grid={game.current_board}
          size={240}
          prevGrid={prevGrid}
          lastDirection={lastDirection}
        />
      </div>

      <div className="mt-3 flex items-center justify-between gap-3 text-[11px] text-slate-500">
        <span className="font-mono">
          seed <span className="text-slate-600">{game.seed ?? "—"}</span>
        </span>
        {game.ended_reason && (
          <span className="truncate italic">ended: {game.ended_reason}</span>
        )}
      </div>

      {game.error && (
        <div className="mt-1 truncate text-center text-xs text-rose-700">
          {game.error}
        </div>
      )}
    </div>
  );
}

function Stat({
  label,
  children,
  muted = false,
  pulseKey,
}: {
  label: string;
  children: React.ReactNode;
  muted?: boolean;
  pulseKey?: number;
}) {
  return (
    <div className="leading-none">
      <div
        key={pulseKey}
        className={[
          "font-mono text-2xl font-bold tabular-nums",
          muted ? "text-slate-500" : "text-slate-900",
          pulseKey != null ? "animate-scorePulse" : "",
        ].join(" ")}
      >
        {children}
      </div>
      <div className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
        {label}
      </div>
    </div>
  );
}
