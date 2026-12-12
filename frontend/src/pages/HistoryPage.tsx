import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import ExerciseImage from "../components/ExerciseImage";
import ExerciseProgressChart from "../components/ExerciseProgressChart";
import HistorySectionNav from "../components/HistorySectionNav";
import MemoryPhoto from "../components/MemoryPhoto";
import { formatRestTime } from "../components/RestTimeContext";
import SetHistoryTable from "../components/SetHistoryTable";

type DayMax = { date: string; max_weight: number | null; max_reps: number };
type ExerciseHistory = { id: number; name: string; total_volume: number; history: DayMax[] };
type HistorySummary = {
  unit: string;
  total_volume: number;
  total_session_seconds: number;
  total_rest_seconds: number;
  daily_volume: { date: string; volume: number }[];
  exercises: ExerciseHistory[];
};
type DailyWorkoutReport = {
  date: string;
  name: string;
  unit: string;
  total_volume: number;
  total_session_seconds: number;
  total_rest_seconds: number;
  workouts: {
    id: number;
    session_id: number | null;
    name: string;
    group_name: string;
    volume: number;
    duration_seconds: number | null;
    rest_seconds: number;
    exercises: {
      id: number;
      name: string;
      volume: number;
      sets: {
        id: number;
        set_no: number;
        reps: number;
        weight: number;
        rest_seconds: number | null;
        is_best: boolean;
      }[];
    }[];
  }[];
};
type WorkoutReport = {
  id: number;
  name: string;
  unit: string;
  total_volume: number;
  history: {
    date: string;
    volume: number;
    exercises: {
      id: number;
      name: string;
      volume: number;
      sets: { id: number; set_no: number; reps: number; weight: number; rest_seconds: number | null }[];
    }[];
  }[];
};
type ExerciseReport = {
  id: number;
  name: string;
  images: { muscle: string; exercise: string };
  unit: string;
  total_volume: number;
  history: {
    date: string;
    volume: number;
    sessions: { workout_id: number; workout_name: string; group_name: string }[];
    sets: { id: number; set_no: number; reps: number; weight: number; rest_seconds: number | null; is_best: boolean }[];
    photos: { id: string; caption: string }[];
  }[];
};

function formatExerciseName(name: string) {
  return name.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, separator: string, letter: string) =>
    separator + letter.toUpperCase(),
  );
}

function formatShortDate(date: string) {
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function formatVolume(volume: number, unit: string) {
  const tonnes = volume / (unit === "lb" ? 2.20462 : 1) / 1000;
  const digits = tonnes >= 1 ? 1 : 3;
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 1,
    maximumFractionDigits: digits,
  }).format(tonnes);
}

function VolumeMetric({ volume, unit }: { volume: number; unit: string }) {
  return (
    <span className="volume-metric">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 9v6M6 7v10M18 7v10M21 9v6M6 12h12" />
      </svg>
      <span>{formatVolume(volume, unit)} tonnes</span>
    </span>
  );
}

function formatDailyShareText(report: DailyWorkoutReport) {
  const lines = [
    `Workout log — ${report.date}`,
    `Daily volume: ${formatVolume(report.total_volume, report.unit)} tonnes`,
    `Session time: ${formatDuration(report.total_session_seconds)}`,
    `Rest time: ${formatRestTime(report.total_rest_seconds)}`,
  ];

  for (const workout of report.workouts) {
    lines.push("", `${workout.group_name} · ${workout.name}`);
    for (const exercise of workout.exercises) {
      lines.push(formatExerciseName(exercise.name));
      for (const set of exercise.sets) {
        lines.push(`  ${set.reps} reps × ${set.weight} ${report.unit}`);
      }
    }
  }

  return lines.join("\n");
}

function formatReportDate(date: string) {
  return new Intl.DateTimeFormat(undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function formatLiftedVolume(volume: number, unit: string) {
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(volume)} ${unit}`;
}

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

function createDailyReportImage(report: DailyWorkoutReport): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  const margin = 72;
  const contentWidth = canvas.width - margin * 2;
  const exerciseSummaries = new Map<string, {
    name: string;
    volume: number;
    sets: number;
    reps: number;
  }>();
  const personalRecords: { name: string; set_no: number; reps: number; weight: number }[] = [];
  let totalSets = 0;
  let totalReps = 0;
  let topSet: { name: string; reps: number; weight: number; estimatedMax: number } | null = null;

  for (const workout of report.workouts) {
    for (const exercise of workout.exercises) {
      const key = exercise.name.trim().toLocaleLowerCase();
      const summary = exerciseSummaries.get(key) ?? {
        name: formatExerciseName(exercise.name),
        volume: 0,
        sets: 0,
        reps: 0,
      };
      summary.volume += exercise.volume;
      exerciseSummaries.set(key, summary);
      summary.sets += exercise.sets.length;
      for (const set of exercise.sets) {
        totalSets += 1;
        totalReps += set.reps;
        summary.reps += set.reps;
        const estimatedMax = set.weight * (1 + set.reps / 30);
        if (!topSet || estimatedMax > topSet.estimatedMax
          || (estimatedMax === topSet.estimatedMax && set.reps > topSet.reps)) {
          topSet = {
            name: summary.name,
            reps: set.reps,
            weight: set.weight,
            estimatedMax,
          };
        }
        if (set.is_best) {
          personalRecords.push({
            name: summary.name,
            set_no: set.set_no,
            reps: set.reps,
            weight: set.weight,
          });
        }
      }
    }
  }
  const exerciseSummariesByVolume = [...exerciseSummaries.values()]
    .sort((a, b) => b.volume - a.volume)
    .slice(0, 5);
  const topContributor = exerciseSummariesByVolume[0] ?? null;
  const visibleRecords = personalRecords.slice(0, 3);
  const chartY = 870;
  const chartBottom = chartY + Math.max(1, exerciseSummariesByVolume.length > 0
    ? exerciseSummariesByVolume.slice(0, 5).length
    : 1) * 78 + 48;
  const recordsHeadingY = chartBottom + 28;
  const recordsBottom = recordsHeadingY + 54 + Math.max(1, visibleRecords.length) * 56
    + (personalRecords.length > visibleRecords.length ? 42 : 0);
  const sessionsHeadingY = recordsBottom + 20;
  canvas.height = sessionsHeadingY + 122;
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
  context.fillText("GOSU GYM", margin, 54);
  context.textAlign = "right";
  context.fillStyle = muted;
  context.font = "600 21px system-ui, sans-serif";
  context.fillText(formatReportDate(report.date), canvas.width - margin, 65);
  context.textAlign = "left";
  context.fillStyle = accent;
  context.font = "700 54px system-ui, sans-serif";
  context.fillText("Training Recap", margin, 126);
  context.fillStyle = muted;
  context.font = "600 25px system-ui, sans-serif";
  context.fillText(report.name.trim() || "Athlete", margin, 190);

  const card = (x: number, y: number, width: number, height: number, fill: string) => {
    context.fillStyle = fill;
    context.beginPath();
    context.roundRect(x, y, width, height, 18);
    context.fill();
  };
  card(margin, 230, contentWidth, 198, surface);
  context.fillStyle = muted;
  context.font = "700 20px system-ui, sans-serif";
  context.fillText("TOTAL WEIGHT MOVED", margin + 30, 258);
  context.fillStyle = text;
  context.font = "700 76px system-ui, sans-serif";
  context.fillText(formatLiftedVolume(report.total_volume, report.unit), margin + 30, 296, 650);
  context.fillStyle = muted;
  context.font = "22px system-ui, sans-serif";
  context.fillText("weight × reps across all logged sets", margin + 30, 384);
  context.fillStyle = accent;
  context.beginPath();
  context.arc(canvas.width - margin - 100, 328, 62, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = "#ffffff";
  context.textAlign = "center";
  context.font = "700 34px system-ui, sans-serif";
  context.fillText(String(personalRecords.length), canvas.width - margin - 100, 301);
  context.font = "700 16px system-ui, sans-serif";
  context.fillText("PRs", canvas.width - margin - 100, 345);
  context.textAlign = "left";

  const metrics = [
    ["SESSIONS", String(report.workouts.length)],
    ["EXERCISES", String(exerciseSummaries.size)],
    ["SETS", String(totalSets)],
    ["REPS", String(totalReps)],
    ["SESSION TIME", formatDuration(report.total_session_seconds)],
    ["REST TIME", formatRestTime(report.total_rest_seconds)],
  ];
  const metricGap = 10;
  const metricWidth = (contentWidth - metricGap * (metrics.length - 1)) / metrics.length;
  metrics.forEach(([label, value], index) => {
    const x = margin + index * (metricWidth + metricGap);
    card(x, 450, metricWidth, 112, surface);
    context.fillStyle = muted;
    context.font = "700 13px system-ui, sans-serif";
    context.fillText(label, x + 18, 470);
    context.fillStyle = text;
    context.font = "700 28px system-ui, sans-serif";
    context.fillText(value, x + 18, 502);
  });

  context.fillStyle = accent;
  context.font = "700 30px system-ui, sans-serif";
  context.fillText("SESSION INSIGHTS", margin, 620);
  const insightGap = 18;
  const insightWidth = (contentWidth - insightGap) / 2;
  card(margin, 666, insightWidth, 160, surface);
  card(margin + insightWidth + insightGap, 666, insightWidth, 160, surface);
  context.fillStyle = muted;
  context.font = "700 17px system-ui, sans-serif";
  context.fillText("TOP VOLUME CONTRIBUTOR", margin + 22, 686);
  context.fillText("TOP SET", margin + insightWidth + insightGap + 22, 686);
  if (topContributor && report.total_volume > 0) {
    const contribution = Math.round(topContributor.volume / report.total_volume * 100);
    context.fillStyle = text;
    context.font = "700 28px system-ui, sans-serif";
    context.fillText(topContributor.name, margin + 22, 720, insightWidth - 44);
    context.fillStyle = accent;
    context.font = "700 24px system-ui, sans-serif";
    context.fillText(`${contribution}% of daily volume`, margin + 22, 768);
  } else {
    context.fillStyle = muted;
    context.font = "22px system-ui, sans-serif";
    context.fillText("No exercise volume logged", margin + 22, 730, insightWidth - 44);
  }
  const rightInsightX = margin + insightWidth + insightGap;
  if (topSet) {
    context.fillStyle = text;
    context.font = "700 27px system-ui, sans-serif";
    context.fillText(topSet.name, rightInsightX + 22, 720, insightWidth - 44);
    context.fillStyle = accent;
    context.font = "700 23px system-ui, sans-serif";
    const topSetValue = topSet.weight > 0
      ? `${topSet.weight} ${report.unit} × ${topSet.reps} · ~${Math.round(topSet.estimatedMax)} ${report.unit} est. 1RM`
      : `${topSet.reps} reps · bodyweight`;
    context.fillText(topSetValue, rightInsightX + 22, 768, insightWidth - 44);
  } else {
    context.fillStyle = muted;
    context.font = "22px system-ui, sans-serif";
    context.fillText("No sets logged", rightInsightX + 22, 730);
  }

  context.fillStyle = accent;
  context.font = "700 30px system-ui, sans-serif";
  context.fillText("VOLUME BY EXERCISE", margin, 870);
  context.fillStyle = muted;
  context.textAlign = "right";
  context.font = "18px system-ui, sans-serif";
  context.fillText("Top 5 · volume = weight × reps", canvas.width - margin, 874);
  context.textAlign = "left";
  let y = 920;
  const maxExerciseVolume = Math.max(...exerciseSummariesByVolume.slice(0, 5).map((exercise) => exercise.volume), 0);
  if (exerciseSummariesByVolume.length === 0) {
    context.fillStyle = muted;
    context.font = "22px system-ui, sans-serif";
    context.fillText("No exercise volume logged for this day.", margin, y);
  } else {
    for (const exercise of exerciseSummariesByVolume.slice(0, 5)) {
      context.fillStyle = text;
      context.font = "600 21px system-ui, sans-serif";
      context.fillText(exercise.name, margin, y, 690);
      context.fillStyle = muted;
      context.textAlign = "right";
      context.font = "19px system-ui, sans-serif";
      context.fillText(formatLiftedVolume(exercise.volume, report.unit), canvas.width - margin, y + 1);
      context.textAlign = "left";
      card(margin, y + 32, contentWidth, 13, surface);
      if (maxExerciseVolume > 0) {
        card(margin, y + 32, Math.max(13, contentWidth * exercise.volume / maxExerciseVolume), 13, primary);
      }
      y += 78;
    }
  }

  context.fillStyle = "#d6aa42";
  context.font = "700 29px system-ui, sans-serif";
  context.fillText("PERSONAL RECORDS", margin, recordsHeadingY);
  context.fillStyle = muted;
  context.textAlign = "right";
  context.font = "18px system-ui, sans-serif";
  context.fillText(`${personalRecords.length} today`, canvas.width - margin, recordsHeadingY + 4);
  context.textAlign = "left";
  let recordY = recordsHeadingY + 52;
  if (visibleRecords.length === 0) {
    context.fillStyle = muted;
    context.font = "22px system-ui, sans-serif";
    context.fillText("No all-time estimated 1RM records set today.", margin, recordY);
    recordY += 56;
  } else {
    for (const record of visibleRecords) {
      card(margin, recordY, contentWidth, 44, surface);
      context.fillStyle = "#d6aa42";
      context.font = "700 17px system-ui, sans-serif";
      context.fillText("PR", margin + 16, recordY + 13, 36);
      context.fillStyle = text;
      context.font = "600 20px system-ui, sans-serif";
      context.fillText(
        `${record.name} · ${record.weight} ${report.unit} × ${record.reps} reps`,
        margin + 62,
        recordY + 11,
        contentWidth - 78,
      );
      recordY += 56;
    }
    if (personalRecords.length > visibleRecords.length) {
      context.fillStyle = muted;
      context.font = "18px system-ui, sans-serif";
      context.fillText(`+ ${personalRecords.length - visibleRecords.length} more PRs`, margin, recordY);
    }
  }

  context.fillStyle = accent;
  context.font = "700 23px system-ui, sans-serif";
  context.fillText("SESSIONS", margin, sessionsHeadingY);
  context.fillStyle = text;
  context.font = "20px system-ui, sans-serif";
  const sessionLabels = report.workouts.slice(0, 3).map((workout) => `${workout.group_name} · ${workout.name}`);
  const sessionSummary = sessionLabels.length ? sessionLabels.join("  /  ") : "No sessions logged";
  context.fillText(
    sessionSummary.length > 100 ? `${sessionSummary.slice(0, 97)}…` : sessionSummary,
    margin,
    sessionsHeadingY + 38,
    contentWidth,
  );
  context.fillStyle = muted;
  context.font = "16px system-ui, sans-serif";
  context.fillText("Est. 1RM uses the Epley formula · gosu gym", margin, canvas.height - 38);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("Could not generate the report image."));
    }, "image/png");
  });
}

function downloadReportImage(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function DailyWorkoutDetails({
  date,
  unit,
  volume,
  initiallyOpen = false,
}: {
  date: string;
  unit: string;
  volume: number;
  initiallyOpen?: boolean;
}) {
  const [report, setReport] = useState<DailyWorkoutReport | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [shareError, setShareError] = useState("");
  const [shareMessage, setShareMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const detailsRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (initiallyOpen && detailsRef.current) detailsRef.current.open = true;
  }, [initiallyOpen]);

  const load = useCallback(async (): Promise<DailyWorkoutReport | null> => {
    setLoading(true);
    setError("");
    try {
      const dailyReport = await api<DailyWorkoutReport>("GET", `/history/dates/${date}`);
      setReport(dailyReport);
      return dailyReport;
    } catch (err) {
      setError((err as Error).message);
      return null;
    } finally {
      setLoading(false);
    }
  }, [date]);

  async function getShareText() {
    setShareError("");
    setShareMessage("");
    setCopied(false);
    const dailyReport = report ?? await load();
    return dailyReport ? formatDailyShareText(dailyReport) : null;
  }

  async function exportImage(share: boolean) {
    if (!report || exporting) return;
    setExporting(true);
    setShareError("");
    setShareMessage("");
    try {
      const blob = await createDailyReportImage(report);
      const fileName = `gosu-gym-workout-${report.date}.png`;
      if (share && typeof navigator.share === "function") {
        const file = new File([blob], fileName, { type: "image/png" });
        if (navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              files: [file],
              title: `Workout report — ${report.date}`,
              text: `Workout report for ${report.date}`,
            });
            setShareMessage("Report image shared.");
          } catch (err) {
            if ((err as DOMException).name !== "AbortError") throw err;
          }
          return;
        }
      }
      downloadReportImage(blob, fileName);
      setShareMessage(share
        ? "Image downloaded. Attach the PNG in WhatsApp or another messaging app."
        : "Report image downloaded.");
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not create the report image.");
    } finally {
      setExporting(false);
    }
  }

  async function copyShareText() {
    try {
      const text = await getShareText();
      if (!text) return;
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.setAttribute("readonly", "");
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        let copiedToClipboard = false;
        try {
          textArea.select();
          copiedToClipboard = document.execCommand("copy");
        } finally {
          textArea.remove();
        }
        if (!copiedToClipboard) throw new Error("Copying to the clipboard is not supported in this browser.");
      }
      setCopied(true);
      setShareError("");
      setShareMessage("Workout text copied.");
    } catch (err) {
      setShareError(err instanceof Error ? err.message : "Could not copy workout details.");
    }
  }

  return (
    <div className="history-day-row">
      <details
        ref={detailsRef}
        className="history-day"
        onToggle={(event) => {
          if (event.currentTarget.open && !report && !loading) void load();
        }}
      >
        <summary>
          <span>{date}</span>
          <VolumeMetric volume={volume} unit={unit} />
          <span className="history-summary-actions">
            <button
              type="button"
              className="icon-button report-export-icon"
              aria-label={copied ? "Workout copied to clipboard" : `Copy workout text for ${date}`}
              title={copied ? "Copied!" : "Copy workout text"}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void copyShareText();
              }}
              disabled={loading}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M8 8V5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-3M5 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" />
              </svg>
            </button>
            <button
              type="button"
              className="icon-button report-export-icon"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void exportImage(true);
              }}
              disabled={!report || exporting}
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
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                void exportImage(false);
              }}
              disabled={!report || exporting}
              aria-label="Download report image"
              title="Download report image"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 4v11m-4-4 4 4 4-4M5 19h14" />
              </svg>
            </button>
          </span>
        </summary>
        {loading && <p className="muted">Loading workout details…</p>}
        {error && (
          <p className="error">
            {error}{" "}
            <button type="button" className="link" onClick={() => void load()}>Retry</button>
          </p>
        )}
        {shareMessage && <p className="muted" role="status">{shareMessage}</p>}
        {shareError && <p className="error" role="alert">{shareError}</p>}
        {report?.workouts.length === 0 && <p className="muted">No workout details found for this date.</p>}
        {report?.workouts.map((workout) => (
          <section className="history-day-workout" key={workout.id}>
            <h3>{workout.group_name} · {workout.name}</h3>
            <p className="history-volume">Session volume: <VolumeMetric volume={workout.volume} unit={report.unit} /></p>
            <p className="history-volume">
              Session time: {workout.duration_seconds === null ? "Not tracked" : formatDuration(workout.duration_seconds)}
              {" · "}Rest time: {formatRestTime(workout.rest_seconds)}
            </p>
            {workout.exercises.map((exercise) => (
              <section className="history-day-exercise" key={exercise.id}>
                <div className="history-day-exercise-heading">
                  <strong>{formatExerciseName(exercise.name)}</strong>
                  <VolumeMetric volume={exercise.volume} unit={report.unit} />
                </div>
                <table>
                  <thead><tr><th>Set</th><th>Reps</th><th>Weight ({report.unit})</th><th>Rest</th></tr></thead>
                  <tbody>
                    {exercise.sets.map((set) => (
                      <tr key={set.id}>
                        <td>{set.set_no}</td>
                        <td>{set.reps}</td>
                        <td>{set.weight}</td>
                        <td>{set.rest_seconds === null ? "—" : formatRestTime(set.rest_seconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </section>
        ))}
      </details>
    </div>
  );
}

function getCalendarDays(year: number, month: number, volumes: Map<string, number>) {
  const firstWeekday = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const cellCount = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  return Array.from({ length: cellCount }, (_, index) => {
    const day = index - firstWeekday + 1;
    if (day < 1 || day > daysInMonth) return null;
    const date = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    return { date, day, volume: volumes.get(date) };
  });
}

function DailyVolumeCalendar({
  dailyVolume,
  unit,
}: {
  dailyVolume: HistorySummary["daily_volume"];
  unit: string;
}) {
  const now = new Date();
  const [month, setMonth] = useState(() => new Date(Date.UTC(now.getFullYear(), now.getMonth(), 1)));
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const volumes = new Map(dailyVolume.map(({ date, volume }) => [date, volume]));
  const days = getCalendarDays(month.getUTCFullYear(), month.getUTCMonth(), volumes);
  const monthLabel = new Intl.DateTimeFormat(undefined, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(month);
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const selectedVolume = selectedDate ? volumes.get(selectedDate) ?? 0 : 0;

  function changeMonth(offset: number) {
    setMonth((current) => new Date(Date.UTC(current.getUTCFullYear(), current.getUTCMonth() + offset, 1)));
    setSelectedDate(null);
  }

  return (
    <section className="history-calendar" aria-label="Daily workout volume calendar">
      <div className="history-calendar-heading">
        <button type="button" className="secondary" aria-label="Previous month" onClick={() => changeMonth(-1)}>‹</button>
        <h2>{monthLabel}</h2>
        <button type="button" className="secondary" aria-label="Next month" onClick={() => changeMonth(1)}>›</button>
      </div>
      <div className="history-calendar-grid">
        {weekdays.map((weekday) => (
          <span className="history-calendar-weekday" aria-hidden="true" key={weekday}>{weekday}</span>
        ))}
        {days.map((day, index) => day ? (
          <button
            type="button"
            className={`history-calendar-day${day.volume !== undefined ? " history-calendar-day--logged" : ""}${selectedDate === day.date ? " history-calendar-day--selected" : ""}`}
            key={day.date}
            aria-label={`${day.date}${day.volume === undefined ? ", no workout logged" : `, ${formatVolume(day.volume, unit)} tonnes`}`}
            aria-pressed={selectedDate === day.date}
            onClick={() => setSelectedDate((current) => current === day.date ? null : day.date)}
          >
            <span>{day.day}</span>
            {day.volume !== undefined && <small>{formatVolume(day.volume, unit)} t</small>}
          </button>
        ) : (
          <span className="history-calendar-day history-calendar-day--empty" key={`empty-${index}`} aria-hidden="true" />
        ))}
      </div>
      {selectedDate && (
        <DailyWorkoutDetails
          key={selectedDate}
          date={selectedDate}
          volume={selectedVolume}
          unit={unit}
          initiallyOpen
        />
      )}
    </section>
  );
}

function ProgressChart({ history, name, unit }: { history: DayMax[]; name: string; unit: string }) {
  const chartContainer = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(0);
  const slotWidth = 12;
  const visibleCount = Math.max(1, Math.floor(containerWidth / slotWidth) || 4);
  const visibleHistory = history.slice(-visibleCount);
  const chartWidth = Math.max(slotWidth, visibleHistory.length * slotWidth);
  const valueForDay = (day: DayMax) =>
    day.max_weight == null || day.max_weight <= 0 ? day.max_reps : day.max_weight;
  const maxValue = Math.max(...visibleHistory.map(valueForDay), 0);

  useEffect(() => {
    const element = chartContainer.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setContainerWidth(entry.contentRect.width);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={chartContainer} className="history-chart-scroll" role="img" aria-label={`${name} max weight or reps by date`}>
      <svg
        className="history-chart"
        width={chartWidth}
        viewBox={`0 0 ${chartWidth} 50`}
        aria-hidden="true"
      >
        <title>{name}: max weight, or max reps when no weight was logged, on each logged date</title>
        <line x1="1" y1="46" x2={chartWidth - 1} y2="46" className="chart-baseline" />
        {visibleHistory.map((day, index) => {
          const value = valueForDay(day);
          const isBodyweight = day.max_weight == null || day.max_weight <= 0;
          const height = maxValue > 0 ? Math.max(2, (value / maxValue) * 40) : 2;
          const width = 8;
          const x = index * slotWidth + (slotWidth - width) / 2;
          const y = 45 - height;
          const isMax = value === maxValue;
          return (
            <g key={day.date}>
              <rect
                x={x}
                y={y}
                width={width}
                height={height}
                rx="1"
                className={isMax ? "history-bar history-bar-max" : "history-bar"}
              >
                <title>{day.date}: {value} {isBodyweight ? "reps" : unit}</title>
              </rect>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function HistoryPage() {
  const [summary, setSummary] = useState<HistorySummary | null>(null);
  const [error, setError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");

  useEffect(() => {
    api<HistorySummary>("GET", "/history")
      .then(setSummary)
      .catch((err) => setError((err as Error).message));
  }, []);

  const matchingExercises = summary?.exercises.filter((exercise) =>
    exercise.name.toLocaleLowerCase().includes(searchQuery.trim().toLocaleLowerCase()),
  ) ?? [];

  return (
    <>
      <HistorySectionNav />
      <h1>Workout History</h1>
      <p className="muted">Each exercise shows its max weight per logged day, or max reps when no weight was logged. Gold marks the highest value.</p>
      {summary && (
        <p className="volume-card">
          <strong>All Time Volume</strong>
          <VolumeMetric volume={summary.total_volume} unit={summary.unit} />
          <small>Total weight lifted across all logged sets.</small>
          <small>Session time: {formatDuration(summary.total_session_seconds)} · Rest time: {formatRestTime(summary.total_rest_seconds)}</small>
        </p>
      )}
      {summary && <DailyVolumeCalendar dailyVolume={summary.daily_volume} unit={summary.unit} />}
      {/* {summary && summary.daily_volume.length > 0 && (
        <details className="history-volume-days">
          <summary>Daily Workout Volume</summary>
          <div className="history-day-list">
            {summary.daily_volume.map((day) => (
              <DailyWorkoutDetails key={day.date} date={day.date} volume={day.volume} unit={summary.unit} />
            ))}
          </div>
        </details>
      )} */}
      {error && <p className="error">{error}</p>}
      {!summary && !error && <p className="muted">Loading history…</p>}
      {summary?.exercises.length === 0 && <p className="muted">Logged exercises will appear here.</p>}
      {summary && summary.exercises.length > 0 && (
        <>
          <label className="history-search">
            Search Exercises
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Type an exercise name…"
            />
          </label>
          {matchingExercises.length === 0 ? (
            <p className="muted" role="status">No exercises match “{searchQuery.trim()}”.</p>
          ) : (
            <div className="history-exercise-list">
              {matchingExercises.map((exercise) => (
                <Link
                  className="history-exercise-card"
                  key={exercise.id}
                  to={`/history/exercises/${exercise.id}`}
                  aria-label={`View ${formatExerciseName(exercise.name)} history`}
                >
                  <div className="history-exercise-heading">
                    <h2>{formatExerciseName(exercise.name)}</h2>
                    <span className="muted">{formatShortDate(exercise.history[exercise.history.length - 1]!.date)}</span>
                  </div>
                  <p className="history-card-volume">
                    <span className="muted">{exercise.history.length} {exercise.history.length === 1 ? "day" : "days"}</span>
                    <VolumeMetric volume={exercise.total_volume} unit={summary.unit} />
                  </p>
                  <ProgressChart history={exercise.history} name={formatExerciseName(exercise.name)} unit={summary.unit} />
                </Link>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

function ExerciseHistoryCarousel({ report }: { report: ExerciseReport }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const activeSlideRef = useRef(1);
  const scrollSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [activeSlide, setActiveSlide] = useState(1);
  const sessions = report.history.map(({ date, sets }) => ({ date, sets }));
  const bestSet = report.history
    .flatMap(({ date, sets }) => sets.filter((set) => set.is_best).map((set) => ({
      date,
      weight: set.weight,
      reps: set.reps,
    })))[0] ?? null;

  useLayoutEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    const positionActiveSlide = () => {
      track.scrollLeft = track.clientWidth * (activeSlideRef.current === 0 ? 1 : 2);
    };
    positionActiveSlide();
    const observer = new ResizeObserver(positionActiveSlide);
    observer.observe(track);
    return () => observer.disconnect();
  }, [report.id]);

  useEffect(() => () => {
    if (scrollSettleTimerRef.current !== null) {
      clearTimeout(scrollSettleTimerRef.current);
    }
  }, []);

  function renderSlide(slide: number, clone = false) {
    if (slide === 0) {
      return (
        <div
          key={clone ? "image-clone" : "image"}
          className="exercise-overview-slide exercise-overview-image-slide"
          role="group"
          aria-label="Exercise image"
          aria-hidden={clone}
        >
          <ExerciseImage src={report.images.exercise} label={`How to: ${report.name}`} />
        </div>
      );
    }
    return (
      <section
        key={clone ? "progress-clone" : "progress"}
        className="exercise-overview-slide exercise-overview-progress-slide"
        aria-label="Exercise progress"
        aria-hidden={clone}
      >
        <ExerciseProgressChart
          sessions={sessions}
          unit={report.unit}
          best={bestSet}
          interactive={!clone}
        />
      </section>
    );
  }

  return (
    <section className="exercise-overview" aria-label="Exercise image and progress carousel">
      <div className="exercise-overview-frame">
        <div
          ref={trackRef}
          className="exercise-overview-track"
          role="region"
          aria-label="Swipe between the progress chart and exercise image"
          tabIndex={0}
          onScroll={(event) => {
            const track = event.currentTarget;
            const width = track.clientWidth;
            if (width === 0) return;
            const page = Math.round(track.scrollLeft / width);
            const nextSlide = page === 1 || page >= 3 ? 0 : 1;
            activeSlideRef.current = nextSlide;
            setActiveSlide(nextSlide);

            if (scrollSettleTimerRef.current !== null) {
              clearTimeout(scrollSettleTimerRef.current);
            }
            scrollSettleTimerRef.current = setTimeout(() => {
              const settledPage = Math.round(track.scrollLeft / track.clientWidth);
              if (settledPage <= 0) track.scrollLeft = track.clientWidth * 2;
              else if (settledPage >= 3) track.scrollLeft = track.clientWidth;
              scrollSettleTimerRef.current = null;
            }, 160);
          }}
        >
          {renderSlide(1, true)}
          {renderSlide(0)}
          {renderSlide(1)}
          {renderSlide(0, true)}
        </div>
        <div
          className="exercise-overview-dots"
          role="status"
          aria-label={activeSlide === 0 ? "Exercise image, slide 1 of 2" : "Exercise progress, slide 2 of 2"}
        >
          {[0, 1].map((slide) => (
            <span
              key={slide}
              className={activeSlide === slide ? "exercise-overview-dot exercise-overview-dot-active" : "exercise-overview-dot"}
              aria-hidden="true"
            />
          ))}
        </div>
      </div>
    </section>
  );
}

export function ExerciseHistoryDetailPage() {
  const { exerciseId } = useParams();
  const [report, setReport] = useState<ExerciseReport | null>(null);
  const [error, setError] = useState("");

  const loadReport = useCallback(() => {
    if (!exerciseId) return Promise.resolve();
    return api<ExerciseReport>("GET", `/history/exercises/${exerciseId}`).then(setReport);
  }, [exerciseId]);

  useEffect(() => {
    loadReport().catch((err) => setError((err as Error).message));
  }, [loadReport]);

  if (error) return <p className="error">{error}</p>;
  if (!report) return <p className="muted">Loading exercise history…</p>;

  return (
    <>
      <p><Link to="/history">← Back to history</Link></p>
      <h1>{formatExerciseName(report.name)} History</h1>
      <ExerciseHistoryCarousel report={report} />
      <p className="volume-card">
        <strong>All-time exercise volume</strong>
        <VolumeMetric volume={report.total_volume} unit={report.unit} />
      </p>
      {report.history.length === 0 && <p className="muted">No logged sets for this exercise yet.</p>}
      {report.history.map((day) => (
        <section className="history-date-report" key={day.date}>
          <h2>
            {day.date}
            {day.sessions.map((session) => ` · ${session.group_name} · ${session.workout_name}`)}
          </h2>
          <p className="history-volume">Exercise volume: <VolumeMetric volume={day.volume} unit={report.unit} /></p>
          <SetHistoryTable
            sets={day.sets}
            date={day.date}
            unit={report.unit}
            onUpdated={loadReport}
          />
          {day.photos.length > 0 && (
            <div className="photo-gallery">
              {day.photos.map((photo) => (
                <MemoryPhoto key={photo.id} {...photo} date={day.date} />
              ))}
            </div>
          )}
        </section>
      ))}
    </>
  );
}

export function HistoryDetailPage() {
  const { workoutId } = useParams();
  const [report, setReport] = useState<WorkoutReport | null>(null);
  const [error, setError] = useState("");

  const loadReport = useCallback(() => {
    if (!workoutId) return Promise.resolve();
    return api<WorkoutReport>("GET", `/history/workouts/${workoutId}`).then(setReport);
  }, [workoutId]);

  useEffect(() => {
    loadReport().catch((err) => setError((err as Error).message));
  }, [loadReport]);

  if (error) return <p className="error">{error}</p>;
  if (!report) return <p className="muted">Loading workout history…</p>;

  return (
    <>
      <p><Link to="/history">← Back to history</Link></p>
      <h1>{report.name} History</h1>
      <p className="volume-card">
        <strong>All-time workout volume</strong>
        <VolumeMetric volume={report.total_volume} unit={report.unit} />
      </p>
      {report.history.length === 0 && <p className="muted">No logged sets for this workout yet.</p>}
      {report.history.map((day) => (
        <section className="history-date-report" key={day.date}>
          <h2>{day.date}</h2>
          <p className="history-volume">Workout volume: <VolumeMetric volume={day.volume} unit={report.unit} /></p>
          {day.exercises.map((exercise) => (
            <section className="history-exercise-report" key={exercise.id}>
              <h3>{formatExerciseName(exercise.name)}</h3>
              <p className="history-volume">Exercise volume: <VolumeMetric volume={exercise.volume} unit={report.unit} /></p>
              <SetHistoryTable
                sets={exercise.sets}
                date={day.date}
                unit={report.unit}
                onUpdated={loadReport}
              />
            </section>
          ))}
        </section>
      ))}
    </>
  );
}
