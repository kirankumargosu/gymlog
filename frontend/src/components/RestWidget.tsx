import { memo, PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { api, today } from "../api";
import { useRestTime } from "./RestTimeContext";
import "./RestWidget.css";

type DailyReport = {
  total_volume: number;
  unit: string;
  workouts: {
    id: number;
    name: string;
    group_name: string;
    volume: number;
    exercises: { id: number; name: string; volume: number }[];
  }[];
};
type DockPosition = { side: "left" | "right"; top: number };
type DragPosition = { left: number; top: number };
type Popover = "volume" | null;
type ActiveSession = { started_at: string };

const STORAGE_KEY = "rest-widget-position";
const LEGACY_POSITION_KEYS = ["today-volume-widget-position", "stopwatch-widget-position", "shape-stopwatch-widget-position"];
const WIDGET_HEIGHT = 132;
const NAV_CLEARANCE = 88;
const MIN_TOP = 72;
const DOTS = Array.from({ length: 60 }, (_, index) => {
  const angle = (index / 60) * 2 * Math.PI;
  return {
    index,
    cx: 50 + 43 * Math.sin(angle),
    cy: 50 - 43 * Math.cos(angle),
  };
});

function clampTop(top: number, height = window.innerHeight) {
  const maxTop = Math.max(8, height - WIDGET_HEIGHT - NAV_CLEARANCE);
  return Math.max(Math.min(MIN_TOP, maxTop), Math.min(top, maxTop));
}

function readPosition(key: string): DockPosition | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      typeof saved === "object" &&
      saved !== null &&
      "side" in saved &&
      (saved.side === "left" || saved.side === "right") &&
      "top" in saved &&
      typeof saved.top === "number" &&
      Number.isFinite(saved.top)
    ) {
      return { side: saved.side, top: clampTop(saved.top) };
    }
  } catch {
    return null;
  }
  return null;
}

function loadPosition(): DockPosition {
  const saved = readPosition(STORAGE_KEY) ?? LEGACY_POSITION_KEYS
    .map(readPosition)
    .find((position) => position !== null);
  return saved ?? { side: "right", top: clampTop(window.innerHeight * 0.4) };
}

function formatTime(seconds: number) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function formatSessionDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

function formatTonnes(volume: number, unit: string) {
  const tonnes = volume / (unit === "lb" ? 2.20462 : 1) / 1000;
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(tonnes);
}

const RingDots = memo(function RingDots({ currentSecond }: { currentSecond: number }) {
  return (
    <g>
      {DOTS.map(({ index, cx, cy }) => {
        const isCurrent = index === currentSecond;
        const isLit = index < currentSecond;
        return (
          <circle
            key={index}
            className={`rest-widget__dot${isLit ? " rest-widget__dot--lit" : ""}${isCurrent ? " rest-widget__dot--current" : ""}`}
            cx={cx}
            cy={cy}
            r={isCurrent ? 3 : 1.8}
          />
        );
      })}
    </g>
  );
});

export default function RestWidget() {
  const location = useLocation();
  const { startedAt, getElapsedRestSeconds, startRestTimer, pauseRestTimer, resetRestTimer } = useRestTime();
  const rootRef = useRef<HTMLDivElement>(null);
  const activeSessionRequest = useRef(0);
  const dragStart = useRef<{
    pointerId: number;
    pointerX: number;
    pointerY: number;
    left: number;
    top: number;
    moved: boolean;
  } | null>(null);
  const suppressClick = useRef(false);
  const [position, setPosition] = useState(loadPosition);
  const [dragPosition, setDragPosition] = useState<DragPosition | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [report, setReport] = useState<DailyReport | null>(null);
  const [error, setError] = useState("");
  const [activeSession, setActiveSession] = useState<ActiveSession | null>(null);
  const [sessionError, setSessionError] = useState("");
  const [clock, setClock] = useState(Date.now());
  const [popover, setPopover] = useState<Popover>(null);

  const syncElapsed = useCallback(() => {
    const next = getElapsedRestSeconds() ?? 0;
    setElapsedSeconds((current) => current === next ? current : next);
  }, [getElapsedRestSeconds]);

  useEffect(() => {
    syncElapsed();
    if (startedAt === null) return;
    const interval = window.setInterval(syncElapsed, 200);
    document.addEventListener("visibilitychange", syncElapsed);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", syncElapsed);
    };
  }, [startedAt, syncElapsed]);

  const refresh = useCallback(() => {
    setError("");
    api<DailyReport>("GET", `/history/dates/${today()}`)
      .then(setReport)
      .catch((err: Error) => setError(err.message));
  }, []);

  const refreshActiveSession = useCallback(() => {
    const request = ++activeSessionRequest.current;
    api<ActiveSession | null>("GET", "/workout-sessions/active")
      .then((session) => {
        if (request !== activeSessionRequest.current) return;
        setActiveSession(session);
        setSessionError("");
        setClock(Date.now());
      })
      .catch((err: Error) => {
        if (request === activeSessionRequest.current) setSessionError(err.message);
      });
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener("workout-data-changed", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("workout-data-changed", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, location.pathname]);

  useEffect(() => {
    refreshActiveSession();
    window.addEventListener("workout-data-changed", refreshActiveSession);
    window.addEventListener("focus", refreshActiveSession);
    return () => {
      window.removeEventListener("workout-data-changed", refreshActiveSession);
      window.removeEventListener("focus", refreshActiveSession);
    };
  }, [refreshActiveSession]);

  useEffect(() => {
    if (!activeSession) return;
    const syncClock = () => setClock(Date.now());
    const interval = window.setInterval(syncClock, 1000);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, [activeSession]);

  useEffect(() => {
    const closeOnOutsidePointer = (event: globalThis.PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setPopover(null);
    };
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", closeOnOutsidePointer);
  }, []);

  useEffect(() => {
    const resize = () => setPosition((current) => ({ ...current, top: clampTop(current.top) }));
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  function savePosition(next: DockPosition) {
    setPosition(next);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || (event.target as HTMLElement).closest(".rest-widget__popover")) return;
    const rect = event.currentTarget.getBoundingClientRect();
    dragStart.current = {
      pointerId: event.pointerId,
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: rect.left,
      top: rect.top,
      moved: false,
    };
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - start.pointerX;
    const deltaY = event.clientY - start.pointerY;
    if (!start.moved && Math.hypot(deltaX, deltaY) < 6) return;
    if (!start.moved) {
      start.moved = true;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      setPopover(null);
      suppressClick.current = true;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    setDragPosition({
      left: Math.max(0, Math.min(start.left + deltaX, maxLeft)),
      top: clampTop(start.top + deltaY),
    });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    const start = dragStart.current;
    if (!start || start.pointerId !== event.pointerId) return;
    dragStart.current = null;
    if (!start.moved) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const maxLeft = Math.max(0, window.innerWidth - rect.width);
    const left = Math.max(0, Math.min(start.left + event.clientX - start.pointerX, maxLeft));
    const top = clampTop(start.top + event.clientY - start.pointerY);
    savePosition({
      side: left + rect.width / 2 < window.innerWidth / 2 ? "left" : "right",
      top,
    });
    setDragPosition(null);
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
  }

  function onClickCapture(event: React.MouseEvent<HTMLDivElement>) {
    if (!suppressClick.current) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick.current = false;
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    savePosition({
      side: event.key === "ArrowLeft" ? "left" : event.key === "ArrowRight" ? "right" : position.side,
      top: clampTop(position.top + (event.key === "ArrowUp" ? -20 : event.key === "ArrowDown" ? 20 : 0)),
    });
  }

  function onTimerClick() {
    if (startedAt !== null) {
      pauseRestTimer();
    } else if (getElapsedRestSeconds() !== null) {
      resetRestTimer();
    } else {
      startRestTimer();
    }
  }

  const time = formatTime(elapsedSeconds);
  const sessionTime = activeSession
    ? formatSessionDuration(Math.max(0, Math.floor((clock - Date.parse(activeSession.started_at)) / 1000)))
    : "Unavailable";
  const showSessionTimer = activeSession !== null || sessionError !== "";
  const currentSecond = elapsedSeconds % 60;
  const lap = Math.min(Math.floor(elapsedSeconds / 60), 2);
  const tonnes = report ? `${formatTonnes(report.total_volume, report.unit)} t` : error ? "Unavailable" : "…";
  const widgetLabel = [
    `Rest timer, ${time}`,
    activeSession
      ? `workout session, ${sessionTime}${sessionError ? `, sync issue: ${sessionError}` : ""}`
      : sessionError ? `session timer unavailable: ${sessionError}` : "",
    `total ${report ? `${formatTonnes(report.total_volume, report.unit)} tonnes` : error ? `unavailable: ${error}` : "loading"}`,
  ].filter(Boolean).join(", ");
  const hasElapsedTimer = getElapsedRestSeconds() !== null;
  const timerState = startedAt !== null ? "running" : hasElapsedTimer ? "stopped" : "reset";
  const timerAction = timerState === "running" ? "stop" : timerState === "stopped" ? "reset" : "start";
  const style = dragPosition
    ? { left: `${dragPosition.left}px`, top: `${dragPosition.top}px` }
    : { [position.side]: 0, top: `${position.top}px` };
  const popoverPlacement = position.top > window.innerHeight * 0.55 ? " rest-widget--above" : "";

  return (
    <div
      ref={rootRef}
      className={`rest-widget dock-${position.side}${dragPosition ? " rest-widget--dragging" : ""}${popoverPlacement}`}
      style={style}
      data-lap={lap}
      data-timer-state={timerState}
      data-session-visible={showSessionTimer}
      role="group"
      tabIndex={0}
      aria-label={widgetLabel}
      title="Drag anywhere on the widget · Arrow keys to reposition"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClickCapture={onClickCapture}
      onKeyDown={onKeyDown}
    >
      <button
        className="rest-widget__timer-zone"
        type="button"
        aria-label={`Rest timer ${time}. Tap to ${timerAction}.`}
        onClick={onTimerClick}
      >
        <svg className="rest-widget__ring" viewBox="0 0 100 100" aria-hidden="true">
          <RingDots currentSecond={currentSecond} />
          <text className="rest-widget__timer-label" x="50" y={showSessionTimer ? 25 : 39} textAnchor="middle">Rest</text>
          <text className="rest-widget__time" x="50" y={showSessionTimer ? 47 : 57} textAnchor="middle">
            {time}
          </text>
          {showSessionTimer && (
            <>
              <text className="rest-widget__session-label" x="50" y="58" textAnchor="middle">Session</text>
              <text className="rest-widget__session-time" x="50" y="68" textAnchor="middle">
                {sessionTime}
              </text>
            </>
          )}
        </svg>
      </button>
      <button
        className="rest-widget__badge"
        type="button"
        aria-label={`Today's total volume ${tonnes}. Show breakdown.`}
        aria-expanded={popover === "volume"}
        aria-controls="rest-widget-volume-popover"
        onClick={() => setPopover((current) => current === "volume" ? null : "volume")}
      >
        <span className="rest-widget__badge-weight">{tonnes}</span>
      </button>
      {popover === "volume" && (
        <div className="rest-widget__popover rest-widget__volume-popover" id="rest-widget-volume-popover" role="dialog" aria-label="Today's volume breakdown">
          <strong>Today · {tonnes}</strong>
          {error && <p className="error">{error}</p>}
          {!report && !error && <p className="muted">Loading volume…</p>}
          {report?.workouts.length === 0 && <p className="muted">No logged volume today.</p>}
          {report?.workouts.map((workout) => (
            <section key={workout.id}>
              <h3>{workout.group_name} · {workout.name}</h3>
              <span>{formatTonnes(workout.volume, report.unit)} t</span>
              {workout.exercises.map((exercise) => (
                <div className="rest-widget__volume-row" key={exercise.id}>
                  <span>{exercise.name}</span>
                  <span>{formatTonnes(exercise.volume, report.unit)} t</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
