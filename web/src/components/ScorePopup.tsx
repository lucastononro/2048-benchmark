import { useEffect, useRef, useState } from "react";

export type ScorePopupItem = {
  id: number;
  delta: number;
  jitter: number; // px horizontal offset for visual stagger
};

type Props = {
  popups: ScorePopupItem[];
  onExpire: (id: number) => void;
};

export function ScorePopupLayer({ popups, onExpire }: Props) {
  return (
    <span className="pointer-events-none absolute inset-0">
      {popups.map((p) => (
        <ScorePopupItemView key={p.id} item={p} onExpire={onExpire} />
      ))}
    </span>
  );
}

function ScorePopupItemView({
  item,
  onExpire,
}: {
  item: ScorePopupItem;
  onExpire: (id: number) => void;
}) {
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;

  useEffect(() => {
    const handle = window.setTimeout(() => onExpireRef.current(item.id), 720);
    return () => window.clearTimeout(handle);
  }, [item.id]);

  return (
    <span
      className="pointer-events-none absolute -top-1 left-1/2 -translate-x-1/2 select-none text-sm font-semibold text-emerald-700 animate-floatUp"
      style={{ transform: `translate(calc(-50% + ${item.jitter}px), 0)` }}
    >
      +{item.delta}
    </span>
  );
}

/**
 * Hook that owns a queue of score-popup items keyed by an incrementing id.
 * Caller invokes `push(delta)` and renders <ScorePopupLayer popups={popups} onExpire={remove} />.
 */
export function useScorePopups() {
  const [popups, setPopups] = useState<ScorePopupItem[]>([]);
  const nextIdRef = useRef(1);

  const push = (delta: number) => {
    if (delta <= 0) return;
    const id = nextIdRef.current++;
    // jitter: alternate left/right by id, magnitude based on current queue depth.
    setPopups((prev) => {
      const jitter = ((id % 2 === 0 ? 1 : -1) * (8 + Math.min(prev.length, 4) * 4));
      return [...prev, { id, delta, jitter }];
    });
  };

  const remove = (id: number) =>
    setPopups((prev) => prev.filter((p) => p.id !== id));

  return { popups, push, remove };
}
