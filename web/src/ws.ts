import { useEffect, useRef, useState } from "react";
import {
  api,
  buildWSUrl,
  type ExperimentState,
  type GameState,
  type RunSnapshot,
  type RunStatus,
  type WSEvent,
} from "./api";

export type RunStreamState = {
  snapshot: RunSnapshot | null;
  connected: boolean;
  error: string | null;
};

function emptyGame(): GameState {
  return {
    game_id: null,
    seed: null,
    status: "pending",
    current_board: null,
    score: 0,
    max_tile: 0,
    num_moves: 0,
    ended_reason: null,
    error: null,
  };
}

function applyEvent(
  prev: RunSnapshot | null,
  event: WSEvent
): RunSnapshot | null {
  if (event.type === "snapshot") {
    return {
      run_id: event.run_id,
      status: event.status,
      experiments: event.experiments,
    };
  }
  if (!prev) return prev;

  const cloneExperiments = (): ExperimentState[] =>
    prev.experiments.map((e) => ({ ...e, games: e.games.map((g) => ({ ...g })) }));

  if (event.type === "game_started") {
    const exps = cloneExperiments();
    let placed = false;
    for (const exp of exps) {
      // Prefer matching pending slot with the same seed (if seed known).
      let slot: GameState | undefined = exp.games.find(
        (g) =>
          g.status === "pending" &&
          g.seed != null &&
          event.seed != null &&
          g.seed === event.seed
      );
      if (!slot) {
        slot = exp.games.find((g) => g.status === "pending" && g.game_id == null);
      }
      if (slot) {
        slot.game_id = event.game_id;
        if (event.seed != null) slot.seed = event.seed;
        slot.status = "running";
        slot.current_board = event.board;
        slot.score = 0;
        slot.max_tile = boardMaxTile(event.board);
        slot.num_moves = 0;
        placed = true;
        break;
      }
    }
    if (!placed) {
      // Fall back: append to first experiment.
      const exp = exps[0];
      if (exp) {
        exp.games.push({
          ...emptyGame(),
          game_id: event.game_id,
          seed: event.seed,
          status: "running",
          current_board: event.board,
          max_tile: boardMaxTile(event.board),
        });
      }
    }
    return { ...prev, experiments: exps };
  }

  if (event.type === "move") {
    const exps = cloneExperiments();
    for (const exp of exps) {
      for (const g of exp.games) {
        if (g.game_id === event.game_id) {
          g.current_board = event.board_after;
          g.score = event.score_after;
          g.max_tile = event.max_tile;
          g.num_moves = event.move_index + 1;
          g.status = "running";
          break;
        }
      }
    }
    // Dispatch a side-channel custom event so per-game UI can pick up the
    // move direction (which isn't part of the persisted snapshot shape).
    if (typeof window !== "undefined") {
      try {
        window.dispatchEvent(
          new CustomEvent("llm2048:move", {
            detail: { gameId: event.game_id, direction: event.direction },
          })
        );
      } catch {
        // ignore
      }
    }
    return { ...prev, experiments: exps };
  }

  if (event.type === "game_ended") {
    const exps = cloneExperiments();
    for (const exp of exps) {
      for (const g of exp.games) {
        if (g.game_id === event.game_id) {
          g.status = "completed";
          g.score = event.final_score;
          g.max_tile = event.max_tile;
          g.num_moves = event.num_moves;
          g.ended_reason = event.ended_reason;
          break;
        }
      }
    }
    return { ...prev, experiments: exps };
  }

  if (event.type === "run_ended") {
    return { ...prev, status: event.status as RunStatus };
  }

  if (event.type === "error") {
    return prev;
  }

  return prev;
}

function boardMaxTile(board: number[][]): number {
  let m = 0;
  for (const row of board) for (const v of row) if (v > m) m = v;
  return m;
}

export function useRunStream(runId: string | undefined): RunStreamState {
  const [snapshot, setSnapshot] = useState<RunSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reconnectAttempts = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!runId) return;
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const poll = async () => {
      try {
        const snap = await api.getRun(runId);
        if (!cancelled) {
          setSnapshot((prev) => {
            // If WS has more recent state, keep prev. Otherwise apply REST snapshot.
            if (!prev) return snap;
            return { ...prev, status: snap.status };
          });
        }
      } catch (e) {
        // Silent — WS path is primary.
        void e;
      }
    };

    const open = () => {
      if (cancelled) return;
      try {
        const ws = new WebSocket(buildWSUrl(runId));
        wsRef.current = ws;
        ws.onopen = () => {
          setConnected(true);
          setError(null);
          reconnectAttempts.current = 0;
        };
        ws.onmessage = (msg) => {
          try {
            const event = JSON.parse(msg.data) as WSEvent;
            setSnapshot((prev) => applyEvent(prev, event));
          } catch (e) {
            console.error("WS parse error", e);
          }
        };
        ws.onerror = () => {
          setError("WebSocket error");
        };
        ws.onclose = () => {
          setConnected(false);
          if (cancelled) return;
          if (reconnectAttempts.current < 1) {
            reconnectAttempts.current += 1;
            setTimeout(open, 1000);
          }
        };
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      }
    };

    open();
    poll();
    pollTimer = setInterval(poll, 5000);

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [runId]);

  return { snapshot, connected, error };
}
