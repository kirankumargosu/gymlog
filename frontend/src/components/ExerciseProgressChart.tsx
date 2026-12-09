import { useEffect, useRef, useState } from "react";

export type ExerciseProgressSession = {
  date: string;
  sets: { weight: number; reps: number }[];
};

export type ExerciseProgressBest = {
  date: string;
  weight: number;
  reps: number;
} | null;

function createSmoothLinePath(points: { x: number; y: number }[]) {
  return points.reduce((path, point, index) => {
    if (index === 0) return `M ${point.x} ${point.y}`;
    const previous = points[index - 1];
    const handle = (point.x - previous.x) / 3;
    return `${path} C ${previous.x + handle} ${previous.y}, ${point.x - handle} ${point.y}, ${point.x} ${point.y}`;
  }, "");
}

export default function ExerciseProgressChart({
  sessions,
  unit,
  best,
  interactive = true,
}: {
  sessions: ExerciseProgressSession[];
  unit: string;
  best: ExerciseProgressBest;
  interactive?: boolean;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const [viewportWidth, setViewportWidth] = useState(0);
  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setViewportWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const setsByDate = new Map<string, { weight: number; reps: number }[]>();
  sessions.forEach(({ date, sets }) => {
    if (sets.length > 0) {
      setsByDate.set(date, [...(setsByDate.get(date) ?? []), ...sets]);
    }
  });
  const points = Array.from(setsByDate, ([date, sets]) => ({
    date,
    weight: Math.max(...sets.map((set) => set.weight), 0),
    reps: Math.max(...sets.map((set) => set.reps), 0),
  })).sort((a, b) => a.date.localeCompare(b.date));
  if (points.length === 0) {
    return (
      <section className="exercise-progress">
        <h2>Exercise Progress</h2>
        <p className="muted">Log sets to see your progress over time.</p>
      </section>
    );
  }

  const width = Math.max(viewportWidth || 240, (points.length - 1) * 54 + 48);
  const height = 136;
  const plotTop = 18;
  const baseline = 96;
  const plotHeight = baseline - plotTop;
  const axisMiddle = (plotTop + baseline) / 2;
  const maxWeight = Math.max(...points.map((point) => point.weight), 0);
  const maxReps = Math.max(...points.map((point) => point.reps), 0);
  const weightScale = maxWeight || 1;
  const repsScale = maxReps || 1;
  const xFor = (index: number) => points.length === 1
    ? width / 2
    : 24 + (index / (points.length - 1)) * (width - 48);
  const yFor = (value: number, max: number) => baseline - (value / max) * plotHeight;
  const weightLine = createSmoothLinePath(points.map((point, index) => ({
    x: xFor(index),
    y: yFor(point.weight, weightScale),
  })));
  const repsLine = createSmoothLinePath(points.map((point, index) => ({
    x: xFor(index),
    y: yFor(point.reps, repsScale),
  })));
  const weightTicks = maxWeight > 0 ? [maxWeight, maxWeight / 2, 0] : [null, null, 0];
  const repsTicks = maxReps > 1
    ? [maxReps, Math.floor(maxReps / 2), 0]
    : maxReps > 0 ? [maxReps, null, 0] : [null, null, 0];
  const tickYs = [plotTop, axisMiddle, baseline];
  const weightFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
  const repsFormatter = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });

  return (
    <section className="exercise-progress">
      <div className="exercise-progress-heading">
        <h2>Exercise Progress</h2>
        <div className="exercise-progress-legend" aria-hidden="true">
          <span className="exercise-progress-legend-weight">Weight ({unit})</span>
          <span className="exercise-progress-legend-reps">Reps</span>
        </div>
      </div>
      <p className="muted exercise-progress-note">Maximum weight and reps per workout date, scaled separately.</p>
      {best && (
        <div className="best-card exercise-progress-best" aria-label={`Best set: ${best.weight} ${unit} by ${best.reps} reps on ${best.date}`}>
          <span>🏆 Best set</span>
          <strong>{best.weight} {unit} × {best.reps}</strong>
          <time dateTime={best.date}>{best.date}</time>
        </div>
      )}
      <div
        className="exercise-progress-chart"
        role="group"
        aria-label={`${points.length} workout dates showing maximum weight in ${unit} and maximum reps, each scaled independently`}
      >
        <svg className="exercise-progress-axis-svg" width="48" height={height} viewBox={`0 0 48 ${height}`} aria-hidden="true">
          <line x1="47" y1={plotTop} x2="47" y2={baseline} className="exercise-progress-axis" />
          {tickYs.map((y, index) => (
            <g key={y}>
              <line x1="44" y1={y} x2="47" y2={y} className="exercise-progress-tick" />
              <text x="41" y={y + 3} textAnchor="end" className="exercise-progress-axis-value">
                {weightTicks[index] === null ? "" : weightFormatter.format(weightTicks[index])}
              </text>
            </g>
          ))}
          <text
            x="10"
            y={axisMiddle}
            textAnchor="middle"
            className="exercise-progress-axis-title"
            transform={`rotate(-90 10 ${axisMiddle})`}
          >
            Weight ({unit})
          </text>
        </svg>
        <div
          ref={scrollRef}
          className="exercise-progress-scroll"
          tabIndex={interactive ? 0 : -1}
          aria-label="Scroll the exercise progress dates horizontally"
        >
          <svg
            className="exercise-progress-svg"
            width={width}
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
          >
            <title>Exercise progress by date. Weight and reps use separate scales.</title>
            {tickYs.map((y, index) => (
              <line
                key={y}
                x1="0"
                y1={y}
                x2={width}
                y2={y}
                className={index === tickYs.length - 1 ? "exercise-progress-baseline" : "exercise-progress-gridline"}
              />
            ))}
            {points.length > 1 && (
              <>
                <path d={weightLine} className="exercise-progress-line-weight" />
                <path d={repsLine} className="exercise-progress-line-reps" />
              </>
            )}
            {points.map((point, index) => {
              const x = xFor(index);
              return (
                <g key={point.date}>
                  <circle cx={x - 3} cy={yFor(point.weight, weightScale)} r="3.5" className="exercise-progress-point-weight">
                    <title>{point.date}: max weight {point.weight} {unit}</title>
                  </circle>
                  <circle cx={x + 3} cy={yFor(point.reps, repsScale)} r="3.5" className="exercise-progress-point-reps">
                    <title>{point.date}: max reps {point.reps}</title>
                  </circle>
                  <text x={x} y="120" textAnchor="middle" className="exercise-progress-date">
                    {new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", timeZone: "UTC" })
                      .format(new Date(`${point.date}T00:00:00Z`))}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
        <svg className="exercise-progress-axis-svg" width="48" height={height} viewBox={`0 0 48 ${height}`} aria-hidden="true">
          <line x1="1" y1={plotTop} x2="1" y2={baseline} className="exercise-progress-axis" />
          {tickYs.map((y, index) => (
            <g key={y}>
              <line x1="1" y1={y} x2="4" y2={y} className="exercise-progress-tick" />
              <text x="7" y={y + 3} textAnchor="start" className="exercise-progress-axis-value">
                {repsTicks[index] === null ? "" : repsFormatter.format(repsTicks[index])}
              </text>
            </g>
          ))}
          <text
            x="38"
            y={axisMiddle}
            textAnchor="middle"
            className="exercise-progress-axis-title"
            transform={`rotate(90 38 ${axisMiddle})`}
          >
            Reps
          </text>
        </svg>
      </div>
    </section>
  );
}
