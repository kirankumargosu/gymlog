import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, today } from "../api";

type Group = { id: number; name: string; position: number; workout_count: number };
type Workout = { id: number; name: string; position: number; group_id: number; group_name: string; exercise_count: number };
type Suggested = { workout_id: number; group_id: number };
type Ex = { id: number; name: string; muscle_group: string; muscle: string; sets_today: number };
type ActiveSession = {
  id: number;
  workout_id: number;
  workout_name: string;
  group_name: string;
  started_at: string;
  duration_seconds: number;
};
const titleCase = (value: string) =>
  value.toLocaleLowerCase().replace(/\b\w/g, (char) => char.toLocaleUpperCase());

function formatDuration(seconds: number) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = seconds % 60;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${remainingSeconds}s`;
  return `${remainingSeconds}s`;
}

export default function Workout() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [suggested, setSuggested] = useState<number | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [selectedWorkout, setSelectedWorkout] = useState<number | null>(null);
  const [list, setList] = useState<Ex[]>([]);
  const [error, setError] = useState("");
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [sessionBusy, setSessionBusy] = useState(false);
  const [clock, setClock] = useState(Date.now());

  useEffect(() => {
    Promise.all([
      api<Group[]>("GET", "/workout-groups"),
      api<Workout[]>("GET", "/workouts"),
      api<Suggested>("GET", `/workouts/default?today=${today()}`),
      api<ActiveSession | null>("GET", "/workout-sessions/active"),
    ]).then(([groupItems, items, recommendation, activeSession]) => {
      setGroups(groupItems);
      setWorkouts(items);
      setSuggested(recommendation.workout_id);
      setSession(activeSession);
      const activeWorkout = activeSession && items.find((workout) => workout.id === activeSession.workout_id);
      setSelectedGroup(activeWorkout?.group_id ?? recommendation.group_id);
      setSelectedWorkout(activeWorkout?.id ?? recommendation.workout_id);
    }).catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    if (!session) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [session]);

  useEffect(() => {
    if (!selectedWorkout) return;
    api<Ex[]>("GET", `/workouts/${selectedWorkout}/exercises?today=${today()}`)
      .then(setList)
      .catch((err) => setError((err as Error).message));
  }, [selectedWorkout]);

  const groupWorkouts = workouts.filter((workout) => workout.group_id === selectedGroup);
  const suggestedWorkout = workouts.find((workout) => workout.id === suggested);
  const activeWorkout = session && workouts.find((workout) => workout.id === session.workout_id);

  async function startSession() {
    if (!selectedWorkout) return;
    setError("");
    setSessionBusy(true);
    try {
      const active = await api<ActiveSession>("POST", "/workout-sessions", {
        workout_id: selectedWorkout,
        performed_on: today(),
      });
      setSession(active);
      window.dispatchEvent(new Event("workout-data-changed"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSessionBusy(false);
    }
  }

  async function endSession() {
    if (!session) return;
    setError("");
    setSessionBusy(true);
    try {
      await api("POST", `/workout-sessions/${session.id}/end`);
      setSession(null);
      window.dispatchEvent(new Event("workout-data-changed"));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSessionBusy(false);
    }
  }

  if (!selectedGroup) return error
    ? <p className="error">{error} <Link to="/plan">Manage your plan</Link></p>
    : <p>Loading…</p>;

  return (
    <>
      <h1>Workout Plan</h1>
      <div className="row">
        <label>Group
          <select value={selectedGroup} disabled={!!session} onChange={(e) => {
            const groupId = Number(e.target.value);
            setSelectedGroup(groupId);
            const nextWorkout = workouts.find((workout) => workout.group_id === groupId);
            setSelectedWorkout(nextWorkout?.id ?? null);
            setList([]);
          }}>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </label>
        <label>Day
          <select value={selectedWorkout ?? ""} disabled={!!session} onChange={(e) => setSelectedWorkout(Number(e.target.value))}>
            {groupWorkouts.length === 0 && <option value="" disabled>No workouts</option>}
            {groupWorkouts.map((workout) => <option key={workout.id} value={workout.id}>{workout.name}</option>)}
          </select>
        </label>
        {session ? (
          <button
            type="button"
            className="icon-button secondary"
            onClick={endSession}
            disabled={sessionBusy}
            aria-label={sessionBusy ? "Ending session" : "End session"}
            title={sessionBusy ? "Ending session" : "End session"}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1" /></svg>
          </button>
        ) : (
          <button
            type="button"
            className="icon-button"
            onClick={startSession}
            disabled={!selectedWorkout || sessionBusy}
            aria-label={sessionBusy ? "Starting session" : "Start session"}
            title={sessionBusy ? "Starting session" : "Start session"}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
          </button>
        )}
      </div>
      {error && <p className="error">{error}</p>}
      {session ? (
        <section className="workout-session-panel" aria-live="polite">
          <div>
            <strong>Session in progress · {session.group_name} · {session.workout_name}</strong>
            <span className="muted">Started {new Date(session.started_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} · {formatDuration(Math.floor((clock - Date.parse(session.started_at)) / 1000))}</span>
          </div>
        </section>
      ) : null}
      {suggestedWorkout && (
        <p className="muted">
          Suggested today: {suggestedWorkout.group_name} · {suggestedWorkout.name}
          {suggested !== selectedWorkout && (
            <>
              {" "}
              <button className="link" onClick={() => {
                setSelectedGroup(suggestedWorkout.group_id);
                setSelectedWorkout(suggestedWorkout.id);
              }}>switch to it</button>
            </>
          )}
        </p>
      )}
      {!selectedWorkout && <p className="muted">Add a workout to this group in <Link to="/plan">My plan</Link>.</p>}
      {session && activeWorkout && <p className="muted">Log exercises below, then end the session to save its total time.</p>}
      <ul className="list workout-list">
        {selectedWorkout && list.map((ex, index) => (
          <li key={ex.id} className={`exercise-card color-card-${index % 6}`}>
            <Link to={`/exercise/${ex.id}`}>
              <strong>{titleCase(ex.name)}</strong>
              <span className="muted">{titleCase(ex.muscle_group)} · {titleCase(ex.muscle)}</span>
            </Link>
            {ex.sets_today > 0 && <span className="badge">{ex.sets_today} sets today</span>}
          </li>
        ))}
      </ul>
    </>
  );
}
