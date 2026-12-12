import { useCallback, useEffect, useMemo, useState } from "react";
import HistorySectionNav from "../components/HistorySectionNav";
import { api } from "../api";
import { formatRestTime } from "../components/RestTimeContext";

type ReportSet = {
  date: string;
  exercise_id: number;
  exercise_name: string;
  muscle_group: string;
  muscle: string;
  workout_id: number;
  workout_name: string;
  group_name: string;
  rest_seconds: number | null;
  session_id: number | null;
  set_no: number;
  reps: number;
  weight: number;
};
type PlannedExercise = {
  exercise_id: number;
  exercise_name: string;
  muscle_group: string;
  muscle: string;
  workout_id: number;
  workout_name: string;
  group_name: string;
};
type ReportsResponse = { name: string; unit: string; sets: ReportSet[]; plan: PlannedExercise[] };
type DateRange = "4-weeks" | "3-months" | "all-time";
type ReportSession = {
  id: number;
  date: string;
  workout_id: number;
  duration_seconds: number;
  rest_seconds: number;
};
type Session = {
  id: string;
  date: string;
  workout_id: number;
  duration_seconds: number | null;
  rest_seconds: number;
  sets: ReportSet[];
};
type VolumePoint = { label: string; volume: number };
type ExercisePoint = { date: string; weight: number; reps: number };
type MuscleSummary = { name: string; sets: number; volume: number };
type RecordSummary = { name: string; kind: "weight" | "reps"; value: number; date: string };

function localDate(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function titleCase(value: string) {
  return value.toLocaleLowerCase().replace(/\b\w/g, (letter) => letter.toLocaleUpperCase());
}

function exerciseKey(name: string) {
  return name.trim().toLocaleLowerCase();
}

function volumeLabel(volume: number, unit: string) {
  const tonnes = volume / (unit === "lb" ? 2.20462 : 1) / 1000;
  const digits = tonnes >= 1 ? 1 : 3;
  return `${new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: digits,
  }).format(tonnes)} t`;
}

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

function longestStreak(dates: string[]) {
  let longest = 0;
  let current = 0;
  let previous: number | null = null;
  for (const date of [...new Set(dates)].sort()) {
    const day = Date.parse(`${date}T00:00:00Z`);
    current = previous !== null && day - previous === 86400000 ? current + 1 : 1;
    longest = Math.max(longest, current);
    previous = day;
  }
  return longest;
}

function volumeByPeriod(sets: ReportSet[], range: DateRange, unit: string): VolumePoint[] {
  const buckets = new Map<string, number>();
  for (const set of sets) {
    const day = new Date(`${set.date}T00:00:00Z`);
    if (range === "all-time") {
      const month = `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, "0")}`;
      buckets.set(month, (buckets.get(month) ?? 0) + set.weight * set.reps);
    } else {
      const weekDay = (day.getUTCDay() + 6) % 7;
      day.setUTCDate(day.getUTCDate() - weekDay);
      const week = day.toISOString().slice(0, 10);
      buckets.set(week, (buckets.get(week) ?? 0) + set.weight * set.reps);
    }
  }
  return [...buckets.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, volume]) => ({
    label: range === "all-time"
      ? new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit", timeZone: "UTC" })
        .format(new Date(`${date}-01T00:00:00Z`))
      : new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" })
        .format(new Date(`${date}T00:00:00Z`)),
    volume: volume / (unit === "lb" ? 2.20462 : 1) / 1000,
  }));
}

function summarizeMuscles(sets: ReportSet[]): MuscleSummary[] {
  const groups = new Map<string, MuscleSummary>();
  for (const set of sets) {
    const name = titleCase(set.muscle_group.trim() || set.muscle.trim() || "Unspecified");
    const summary = groups.get(name) ?? { name, sets: 0, volume: 0 };
    summary.sets += 1;
    summary.volume += set.weight * set.reps;
    groups.set(name, summary);
  }
  return [...groups.values()].sort((a, b) => b.sets - a.sets || b.volume - a.volume);
}

function findRecords(allSets: ReportSet[], periodSets: ReportSet[], rangeStart: string): RecordSummary[] {
  const previous = new Map<string, { weight: number; reps: number }>();
  const inPeriod = new Map<string, { name: string; weight: number; reps: number; date: string }>();
  for (const set of allSets) {
    const key = exerciseKey(set.exercise_name);
    if (set.date < rangeStart) {
      const record = previous.get(key) ?? { weight: 0, reps: 0 };
      record.weight = Math.max(record.weight, set.weight);
      record.reps = Math.max(record.reps, set.reps);
      previous.set(key, record);
    }
  }
  for (const set of periodSets) {
    const key = exerciseKey(set.exercise_name);
    const record = inPeriod.get(key) ?? {
      name: titleCase(set.exercise_name),
      weight: 0,
      reps: 0,
      date: set.date,
    };
    if (set.weight > record.weight) {
      record.weight = set.weight;
      record.date = set.date;
    }
    record.reps = Math.max(record.reps, set.reps);
    inPeriod.set(key, record);
  }
  const records: RecordSummary[] = [];
  for (const [key, record] of inPeriod) {
    const old = previous.get(key) ?? { weight: 0, reps: 0 };
    if (record.weight > old.weight && record.weight > 0) {
      records.push({ name: record.name, kind: "weight", value: record.weight, date: record.date });
    }
    if (record.reps > old.reps) {
      records.push({ name: record.name, kind: "reps", value: record.reps, date: record.date });
    }
  }
  return records;
}

function findAllTimeRecords(sets: ReportSet[]): RecordSummary[] {
  const bestByExercise = new Map<string, {
    name: string;
    weight: number;
    weightDate: string;
    reps: number;
    repsDate: string;
  }>();
  for (const set of sets) {
    const key = exerciseKey(set.exercise_name);
    const best = bestByExercise.get(key) ?? {
      name: titleCase(set.exercise_name),
      weight: 0,
      weightDate: set.date,
      reps: 0,
      repsDate: set.date,
    };
    if (set.weight > best.weight) {
      best.weight = set.weight;
      best.weightDate = set.date;
    }
    if (set.reps > best.reps) {
      best.reps = set.reps;
      best.repsDate = set.date;
    }
    bestByExercise.set(key, best);
  }
  return [...bestByExercise.values()].flatMap((best) => [
    ...(best.weight > 0
      ? [{ name: best.name, kind: "weight" as const, value: best.weight, date: best.weightDate }]
      : []),
    ...(best.reps > 0
      ? [{ name: best.name, kind: "reps" as const, value: best.reps, date: best.repsDate }]
      : []),
  ]);
}

function ReportBarChart({ points, label }: { points: VolumePoint[]; label: string }) {
  const max = Math.max(...points.map((point) => point.volume), 0);
  return points.length === 0 ? (
    <p className="muted">Volume trends will appear after you log workouts.</p>
  ) : (
    <div className="report-volume-chart" role="img" aria-label={label}>
      {points.map((point) => (
        <div className="report-volume-column" key={point.label} title={`${point.label}: ${point.volume.toFixed(2)} t`}>
          <span className="report-volume-bar" style={{ height: `${max ? Math.max(4, (point.volume / max) * 100) : 4}%` }} />
          <small>{point.label}</small>
        </div>
      ))}
    </div>
  );
}

function ExerciseProgressChart({ points, unit }: { points: ExercisePoint[]; unit: string }) {
  const maxWeight = Math.max(...points.map((point) => point.weight), 0);
  const maxReps = Math.max(...points.map((point) => point.reps), 0);
  const width = Math.max(280, points.length * 52);
  const height = 150;
  const baseline = 108;
  const x = (index: number) => points.length === 1 ? width / 2 : 18 + index * (width - 36) / (points.length - 1);
  const yWeight = (weight: number) => baseline - (maxWeight ? weight / maxWeight : 0) * 80;
  const yReps = (reps: number) => baseline - (maxReps ? reps / maxReps : 0) * 80;
  const weightLine = points.map((point, index) => `${index ? "L" : "M"} ${x(index)} ${yWeight(point.weight)}`).join(" ");
  const repsLine = points.map((point, index) => `${index ? "L" : "M"} ${x(index)} ${yReps(point.reps)}`).join(" ");
  return (
    <div className="report-progress-scroll">
      <svg className="report-progress-chart" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={`Maximum weight in ${unit} and maximum reps per workout date`}>
        <line x1="0" y1={baseline} x2={width} y2={baseline} className="report-chart-axis" />
        {points.length > 1 && <>
          <path d={weightLine} className="report-progress-line-weight" />
          <path d={repsLine} className="report-progress-line-reps" />
        </>}
        {points.map((point, index) => (
          <g key={point.date}>
            <circle cx={x(index) - 3} cy={yWeight(point.weight)} r="3.5" className="report-progress-point-weight">
              <title>{formatDate(point.date)}: {point.weight} {unit}</title>
            </circle>
            <circle cx={x(index) + 3} cy={yReps(point.reps)} r="3.5" className="report-progress-point-reps">
              <title>{formatDate(point.date)}: {point.reps} reps</title>
            </circle>
            <text x={x(index)} y="132" textAnchor="middle" className="report-chart-date">
              {new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" })
                .format(new Date(`${point.date}T00:00:00Z`))}
            </text>
          </g>
        ))}
      </svg>
    </div>
  );
}

function roundedRect(context: CanvasRenderingContext2D, x: number, y: number, width: number, height: number, radius: number) {
  context.beginPath();
  context.roundRect(x, y, width, height, radius);
}

function createReportImage({
  name,
  start,
  end,
  unit,
  sessions,
  activeDays,
  volume,
  streak,
  totalSessionSeconds,
  totalRestSeconds,
  muscles,
  records,
  volumePoints,
  planCoverage,
  allTime,
}: {
  name: string;
  start: string;
  end: string;
  unit: string;
  sessions: number;
  activeDays: number;
  volume: number;
  streak: number;
  totalSessionSeconds: number;
  totalRestSeconds: number;
  muscles: MuscleSummary[];
  records: RecordSummary[];
  volumePoints: VolumePoint[];
  planCoverage: string;
  allTime: boolean;
}) {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 1860;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not create the report image.");

  const styles = getComputedStyle(document.documentElement);
  const background = styles.getPropertyValue("--body-background").trim() || "#1e1e1e";
  const surface = styles.getPropertyValue("--surface").trim() || "#25282d";
  const text = styles.getPropertyValue("--text").trim() || "#ffffff";
  const muted = styles.getPropertyValue("--text-muted").trim() || "#aaaaaa";
  const accent = styles.getPropertyValue("--accent").trim() || "#b94d5d";
  const primary = styles.getPropertyValue("--button-primary").trim() || accent;
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = accent;
  context.fillRect(0, 0, canvas.width, 16);
  context.textBaseline = "top";
  context.fillStyle = text;
  context.font = "700 36px system-ui, sans-serif";
  context.fillText("GOSU GYM", 72, 58);
  context.textAlign = "right";
  context.fillStyle = muted;
  context.font = "600 16px system-ui, sans-serif";
  context.fillText("REPORT FOR", 1008, 54);
  context.fillStyle = text;
  context.font = "700 27px system-ui, sans-serif";
  const displayName = name.trim() || "Athlete";
  context.fillText(displayName.length > 30 ? `${displayName.slice(0, 29)}…` : displayName, 1008, 78, 500);
  context.textAlign = "left";
  context.fillStyle = accent;
  context.font = "700 58px system-ui, sans-serif";
  context.fillText("Training report", 72, 120);
  context.fillStyle = muted;
  context.font = "28px system-ui, sans-serif";
  context.fillText(`${formatDate(start)} – ${formatDate(end)}`, 72, 196);

  const metrics = [
    ["WORKOUTS", String(sessions)],
    ["ACTIVE DAYS", String(activeDays)],
    ["LIFTED VOLUME", volumeLabel(volume, unit)],
    ["LONGEST STREAK", `${streak} ${streak === 1 ? "day" : "days"}`],
  ];
  metrics.forEach(([label, value], index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 72 + col * 476;
    const y = 266 + row * 182;
    context.fillStyle = surface;
    roundedRect(context, x, y, 440, 150, 18);
    context.fill();
    context.fillStyle = muted;
    context.font = "600 22px system-ui, sans-serif";
    context.fillText(label, x + 26, y + 24);
    context.fillStyle = text;
    context.font = "700 44px system-ui, sans-serif";
    context.fillText(value, x + 26, y + 72);
  });

  context.fillStyle = muted;
  context.font = "600 20px system-ui, sans-serif";
  context.fillText(
    `Session time: ${formatDuration(totalSessionSeconds)}   ·   Rest time: ${formatRestTime(totalRestSeconds)}`,
    72,
    620,
  );
  let sectionY = 660;
  context.fillStyle = accent;
  context.font = "700 30px system-ui, sans-serif";
  context.fillText("VOLUME TREND", 72, sectionY);
  const trendPoints = volumePoints.slice(-12);
  const chartTop = sectionY + 54;
  const chartHeight = 150;
  const chartMax = Math.max(...trendPoints.map((point) => point.volume), 0);
  const slot = 936 / Math.max(1, trendPoints.length);
  context.fillStyle = surface;
  context.fillRect(72, chartTop + chartHeight, 936, 2);
  trendPoints.forEach((point, index) => {
    const barHeight = chartMax ? Math.max(4, point.volume / chartMax * (chartHeight - 28)) : 4;
    const x = 72 + index * slot + slot * .2;
    context.fillStyle = primary;
    roundedRect(context, x, chartTop + chartHeight - barHeight, slot * .6, barHeight, 7);
    context.fill();
    context.fillStyle = muted;
    context.font = "18px system-ui, sans-serif";
    context.textAlign = "center";
    context.fillText(point.label, x + slot * .3, chartTop + chartHeight + 12);
  });
  context.textAlign = "left";
  context.fillStyle = muted;
  context.font = "20px system-ui, sans-serif";
  context.fillText("Volume in tonnes by week or month", 72, chartTop + chartHeight + 42);

  sectionY = 920;
  context.fillStyle = accent;
  context.font = "700 30px system-ui, sans-serif";
  context.fillText("TRAINING BALANCE", 72, sectionY);
  sectionY += 54;
  for (const [index, muscle] of muscles.slice(0, 5).entries()) {
    const y = sectionY + index * 64;
    context.fillStyle = text;
    context.font = "600 24px system-ui, sans-serif";
    context.fillText(muscle.name.slice(0, 28), 72, y);
    context.fillStyle = muted;
    context.textAlign = "right";
    context.fillText(`${muscle.sets} sets`, 1008, y);
    context.textAlign = "left";
    context.fillStyle = surface;
    roundedRect(context, 72, y + 34, 936, 12, 6);
    context.fill();
    context.fillStyle = primary;
    roundedRect(context, 72, y + 34, Math.max(10, 936 * muscle.sets / Math.max(1, muscles[0]?.sets ?? 1)), 12, 6);
    context.fill();
  }

  sectionY += 5 * 64 + 36;
  context.fillStyle = accent;
  context.font = "700 30px system-ui, sans-serif";
  context.fillText(allTime ? "ALL-TIME BESTS" : "PERSONAL BESTS", 72, sectionY);
  sectionY += 52;
  const recordLines = records.slice(0, 4);
  if (recordLines.length === 0) {
    context.fillStyle = muted;
    context.font = "26px system-ui, sans-serif";
    context.fillText(allTime ? "Log sets to see your bests." : "No new personal bests in this period.", 72, sectionY);
  } else {
    context.fillStyle = text;
    context.font = "25px system-ui, sans-serif";
    for (const [index, record] of recordLines.entries()) {
      const value = record.kind === "weight" ? `${record.value} ${unit}` : `${record.value} reps`;
      context.fillText(`${record.name.slice(0, 30)} · ${value}`, 72, sectionY + index * 42);
    }
  }
  sectionY += Math.max(4, recordLines.length) * 42 + 32;
  context.fillStyle = surface;
  roundedRect(context, 72, sectionY, 936, 116, 18);
  context.fill();
  context.fillStyle = muted;
  context.font = "22px system-ui, sans-serif";
  context.fillText("CURRENT PLAN COVERAGE", 98, sectionY + 24);
  context.fillStyle = text;
  context.font = "700 32px system-ui, sans-serif";
  context.fillText(planCoverage, 98, sectionY + 60);
  context.fillStyle = muted;
  context.textAlign = "right";
  context.font = "20px system-ui, sans-serif";
  context.fillText("Coverage is not scheduled adherence", 982, sectionY + 67);
  context.textAlign = "left";

  context.fillStyle = muted;
  context.font = "20px system-ui, sans-serif";
  context.fillText("Duration is not tracked yet · Keep showing up.", 72, 1794);
  context.textAlign = "right";
  context.fillText("Gosu Gym", 1008, 1794);
  context.textAlign = "left";

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not export the report image."));
    }, "image/png");
  });
}

function downloadImage(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function ReportsPage() {
  const [data, setData] = useState<(ReportsResponse & { sessions: ReportSession[] }) | null>(null);
  const [error, setError] = useState("");
  const [range, setRange] = useState<DateRange>("4-weeks");
  const [selectedExercise, setSelectedExercise] = useState("");
  const [exportMessage, setExportMessage] = useState("");
  const [exporting, setExporting] = useState(false);

  const loadReports = useCallback(() => {
    setError("");
    api<ReportsResponse & { sessions: ReportSession[] }>("GET", "/reports").then(setData).catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    loadReports();
    window.addEventListener("workout-data-changed", loadReports);
    window.addEventListener("focus", loadReports);
    return () => {
      window.removeEventListener("workout-data-changed", loadReports);
      window.removeEventListener("focus", loadReports);
    };
  }, [loadReports]);

  const todayDate = localDate(new Date());
  const rangeStart = useMemo(() => {
    if (range === "all-time") return data?.sets[0]?.date ?? data?.sessions[0]?.date ?? todayDate;
    const days = range === "4-weeks" ? 28 : 90;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - days + 1);
    return localDate(start);
  }, [data, range, todayDate]);
  const periodSets = useMemo(() => (data?.sets ?? []).filter((set) =>
    set.date >= rangeStart && set.date <= todayDate,
  ), [data, rangeStart, todayDate]);
  const sessions = useMemo(() => {
    const grouped = new Map<string, Session>();
    for (const session of data?.sessions ?? []) {
      if (session.date < rangeStart || session.date > todayDate) continue;
      grouped.set(`session:${session.id}`, {
        id: `session:${session.id}`,
        date: session.date,
        workout_id: session.workout_id,
        duration_seconds: session.duration_seconds,
        rest_seconds: session.rest_seconds,
        sets: [],
      });
    }
    for (const set of periodSets) {
      const key = set.session_id === null
        ? `legacy:${set.date}:${set.workout_id}`
        : `session:${set.session_id}`;
      const session = grouped.get(key) ?? {
        id: key,
        date: set.date,
        workout_id: set.workout_id,
        duration_seconds: null,
        rest_seconds: 0,
        sets: [],
      };
      session.sets.push(set);
      if (set.session_id === null) session.rest_seconds += set.rest_seconds ?? 0;
      grouped.set(key, session);
    }
    return [...grouped.values()];
  }, [data?.sessions, periodSets, rangeStart, todayDate]);
  const totalSessionSeconds = sessions.reduce((sum, session) => sum + (session.duration_seconds ?? 0), 0);
  const totalRestSeconds = sessions.reduce((sum, session) => sum + session.rest_seconds, 0);
  const activeDays = new Set(periodSets.map((set) => set.date)).size;
  const totalVolume = periodSets.reduce((sum, set) => sum + set.weight * set.reps, 0);
  const muscleSummary = useMemo(() => summarizeMuscles(periodSets), [periodSets]);
  const volumePoints = useMemo(() => volumeByPeriod(periodSets, range, data?.unit ?? "kg"), [periodSets, range, data?.unit]);
  const exerciseNames = useMemo(() => [...new Map(periodSets
    .map((set) => [exerciseKey(set.exercise_name), titleCase(set.exercise_name)])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1])), [periodSets]);

  useEffect(() => {
    if (exerciseNames.length && !exerciseNames.some(([key]) => key === selectedExercise)) {
      setSelectedExercise(exerciseNames[0][0]);
    }
  }, [exerciseNames, selectedExercise]);

  const progressPoints = useMemo(() => {
    const daily = new Map<string, ExercisePoint>();
    for (const set of periodSets.filter((item) => exerciseKey(item.exercise_name) === selectedExercise)) {
      const point = daily.get(set.date) ?? { date: set.date, weight: 0, reps: 0 };
      point.weight = Math.max(point.weight, set.weight);
      point.reps = Math.max(point.reps, set.reps);
      daily.set(set.date, point);
    }
    return [...daily.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [periodSets, selectedExercise]);
  const selectedAllTimeSets = (data?.sets ?? []).filter((set) =>
    exerciseKey(set.exercise_name) === selectedExercise,
  );
  const bestWeight = Math.max(...selectedAllTimeSets.map((set) => set.weight), 0);
  const bestReps = Math.max(...selectedAllTimeSets.map((set) => set.reps), 0);
  const records = useMemo(() => range === "all-time"
    ? findAllTimeRecords(periodSets)
    : findRecords(data?.sets ?? [], periodSets, rangeStart),
  [data?.sets, periodSets, range, rangeStart]);
  const plannedExercises = new Set((data?.plan ?? []).map((exercise) => exercise.exercise_id));
  const trainedPlannedExercises = new Set(periodSets
    .filter((set) => plannedExercises.has(set.exercise_id))
    .map((set) => set.exercise_id));
  const planCoverage = `${trainedPlannedExercises.size} / ${plannedExercises.size} exercises`;
  const plannedWorkouts = new Set((data?.plan ?? []).map((exercise) => exercise.workout_id));
  const completedPlanWorkouts = new Set(sessions
    .filter((session) => plannedWorkouts.has(session.workout_id))
    .map((session) => session.workout_id));
  const rangeLabel = range === "4-weeks" ? "Last 4 weeks" : range === "3-months" ? "Last 3 months" : "All time";

  async function exportReport(share: boolean) {
    if (!data) return;
    setExporting(true);
    setExportMessage("");
    try {
      const blob = await createReportImage({
        name: data.name,
        start: rangeStart,
        end: todayDate,
        unit: data.unit,
        sessions: sessions.length,
        activeDays,
        volume: totalVolume,
        streak: longestStreak(periodSets.map((set) => set.date)),
        totalSessionSeconds,
        totalRestSeconds,
        muscles: muscleSummary,
        records,
        volumePoints,
        planCoverage,
        allTime: range === "all-time",
      });
      const fileName = `gosu-gym-report-${rangeStart}-to-${todayDate}.png`;
      if (share && typeof navigator.share === "function") {
        const file = new File([blob], fileName, { type: "image/png" });
        if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: "Gosu Gym training report",
            text: `${rangeLabel} · ${sessions.length} workouts`,
          });
          setExportMessage("Report image shared.");
          return;
        }
      }
      downloadImage(blob, fileName);
      setExportMessage(share
        ? "Image downloaded. Attach the PNG in WhatsApp or another messaging app."
        : "Report image downloaded.");
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setExportMessage((err as Error).message || "Could not export the report image.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <HistorySectionNav />
      <h1>Training Reports</h1>
      <p className="muted">See your training trends, progress, and milestones.</p>
      <div className="report-controls">
        <label>
          Date range
          <select value={range} onChange={(event) => setRange(event.target.value as DateRange)}>
            <option value="4-weeks">Last 4 weeks</option>
            <option value="3-months">Last 3 months</option>
            <option value="all-time">All time</option>
          </select>
        </label>
        <div className="report-export-actions">
          <button
            type="button"
            className="icon-button report-export-icon"
            onClick={() => exportReport(true)}
            disabled={!data || exporting}
            aria-label={exporting ? "Preparing report image" : "Share report image"}
            title={exporting ? "Preparing image…" : "Share report image"}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 16V4m-4 4 4-4 4 4M5 13v6h14v-6" />
            </svg>
          </button>
          <button
            type="button"
            className="icon-button report-export-icon secondary"
            onClick={() => exportReport(false)}
            disabled={!data || exporting}
            aria-label="Download report image"
            title="Download report image"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 4v11m-4-4 4 4 4-4M5 19h14" />
            </svg>
          </button>
        </div>
      </div>
      {exportMessage && <p className="muted" role="status">{exportMessage}</p>}
      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">Loading reports…</p>}
      {data && (
        <>
          <p className="report-period">{rangeLabel} · {formatDate(rangeStart)} – {formatDate(todayDate)}</p>
          <section className="report-card">
            <h2>Consistency</h2>
            <div className="report-metrics">
              <p><strong>{sessions.length}</strong><span>workouts</span></p>
              <p><strong>{activeDays}</strong><span>active days</span></p>
              <p><strong>{longestStreak(periodSets.map((set) => set.date))}</strong><span>day best streak</span></p>
            </div>
            <p className="muted">Streaks count consecutive calendar days with at least one logged workout.</p>
          </section>

          <section className="report-card">
            <h2>Training volume</h2>
            <div className="report-metrics">
              <p><strong>{volumeLabel(totalVolume, data.unit)}</strong><span>total lifted volume</span></p>
              <p><strong>{volumeLabel(sessions.length ? totalVolume / sessions.length : 0, data.unit)}</strong><span>average per workout</span></p>
            </div>
            <p className="muted">Volume is the sum of weight × reps. Chart bars show tonnes by {range === "all-time" ? "month" : "week"}.</p>
            <ReportBarChart points={volumePoints} label={`Training volume by ${range === "all-time" ? "month" : "week"}`} />
          </section>

          <section className="report-card">
            <h2>Exercise progress & personal bests</h2>
            {exerciseNames.length ? (
              <>
                <label className="report-exercise-picker">
                  Exercise
                  <select value={selectedExercise} onChange={(event) => setSelectedExercise(event.target.value)}>
                    {exerciseNames.map(([key, name]) => <option value={key} key={key}>{name}</option>)}
                  </select>
                </label>
                <p className="muted">All-time best: {bestWeight > 0 ? `${bestWeight} ${data.unit}` : "no weighted sets"} · {bestReps} reps.</p>
                <ExerciseProgressChart points={progressPoints} unit={data.unit} />
              </>
            ) : <p className="muted">Log an exercise to see its progress.</p>}
            <h3>{range === "all-time" ? "All-time bests" : "Personal bests in this period"}</h3>
            {records.length ? (
              <ul className="report-record-list">
                {records.map((record) => (
                  <li key={`${record.name}-${record.kind}`}>
                    <strong>{record.name}</strong>
                    <span>{record.kind === "weight" ? `${record.value} ${data.unit}` : `${record.value} reps`}</span>
                    <time dateTime={record.date}>{formatDate(record.date)}</time>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">
              {range === "all-time" ? "Log sets to see your personal bests." : "No new personal bests in this period."}
            </p>}
          </section>

          <section className="report-card">
            <h2>Plan coverage</h2>
            <div className="report-metrics">
              <p><strong>{planCoverage}</strong><span>current plan trained</span></p>
              <p><strong>{completedPlanWorkouts.size} / {plannedWorkouts.size}</strong><span>plan workouts represented</span></p>
              <p><strong>{sessions.length ? (sessions.reduce((sum, session) => sum + new Set(session.sets.map((set) => set.exercise_id)).size, 0) / sessions.length).toFixed(1) : "0"}</strong><span>exercises per workout</span></p>
              <p><strong>{sessions.length ? (periodSets.length / sessions.length).toFixed(1) : "0"}</strong><span>sets per workout</span></p>
            </div>
            <p className="muted">Coverage compares this period with your current plan; session time runs from Start session to End session, and rest time sums the rest recorded between sets.</p>
          </section>

          <section className="report-card">
            <h2>Muscle-group balance</h2>
            {muscleSummary.length ? (
              <ul className="report-muscle-list">
                {muscleSummary.map((muscle) => (
                  <li key={muscle.name}>
                    <div className="report-muscle-heading">
                      <strong>{muscle.name}</strong>
                      <span>{muscle.sets} {muscle.sets === 1 ? "set" : "sets"}</span>
                    </div>
                    <div className="report-muscle-track">
                      <span style={{ width: `${muscle.sets / Math.max(1, muscleSummary[0]?.sets ?? 1) * 100}%` }} />
                    </div>
                    <small>{volumeLabel(muscle.volume, data.unit)} volume</small>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">Muscle-group balance will appear after you log workouts.</p>}
          </section>

          <section className="report-card">
            <h2>Workout summary</h2>
            <div className="report-metrics">
              <p><strong>{sessions.length ? (periodSets.length / sessions.length).toFixed(1) : "0"}</strong><span>sets per workout</span></p>
              <p><strong>{sessions.length ? volumeLabel(totalVolume / sessions.length, data.unit) : volumeLabel(0, data.unit)}</strong><span>volume per workout</span></p>
              <p><strong>{sessions.length ? (sessions.reduce((sum, session) => sum + new Set(session.sets.map((set) => set.exercise_id)).size, 0) / sessions.length).toFixed(1) : "0"}</strong><span>exercises per workout</span></p>
              <p><strong>{formatDuration(totalSessionSeconds)}</strong><span>total session time</span></p>
              <p><strong>{formatRestTime(totalRestSeconds)}</strong><span>total rest time</span></p>
            </div>
          </section>
        </>
      )}
    </>
  );
}
