import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, today } from "../api";

type Group = { id: number; name: string; position: number; workout_count: number };
type Workout = { id: number; name: string; position: number; group_id: number; group_name: string; exercise_count: number };
type Suggested = { workout_id: number; group_id: number };
type Ex = { id: number; name: string; muscle_group: string; muscle: string; sets_today: number };
const titleCase = (value: string) =>
  value.toLocaleLowerCase().replace(/\b\w/g, (char) => char.toLocaleUpperCase());

export default function Workout() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [suggested, setSuggested] = useState<number | null>(null);
  const [selectedGroup, setSelectedGroup] = useState<number | null>(null);
  const [selectedWorkout, setSelectedWorkout] = useState<number | null>(null);
  const [list, setList] = useState<Ex[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      api<Group[]>("GET", "/workout-groups"),
      api<Workout[]>("GET", "/workouts"),
      api<Suggested>("GET", `/workouts/default?today=${today()}`),
    ]).then(([groupItems, items, recommendation]) => {
      setGroups(groupItems);
      setWorkouts(items);
      setSuggested(recommendation.workout_id);
      setSelectedGroup(recommendation.group_id);
      setSelectedWorkout(recommendation.workout_id);
    }).catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    if (!selectedWorkout) return;
    api<Ex[]>("GET", `/workouts/${selectedWorkout}/exercises?today=${today()}`)
      .then(setList)
      .catch((err) => setError((err as Error).message));
  }, [selectedWorkout]);

  const groupWorkouts = workouts.filter((workout) => workout.group_id === selectedGroup);
  const suggestedWorkout = workouts.find((workout) => workout.id === suggested);

  if (!selectedGroup) return error
    ? <p className="error">{error} <Link to="/plan">Manage your plan</Link></p>
    : <p>Loading…</p>;

  return (
    <>
      <h1>Workout Plan</h1>
      <div className="row">
        <label>Group
          <select value={selectedGroup} onChange={(e) => {
            const groupId = Number(e.target.value);
            setSelectedGroup(groupId);
            const nextWorkout = workouts.find((workout) => workout.group_id === groupId);
            setSelectedWorkout(nextWorkout?.id ?? null);
            setList([]);
            setList([]);
          }}>
            {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
          </select>
        </label>
        <label>Day
          <select value={selectedWorkout ?? ""} onChange={(e) => setSelectedWorkout(Number(e.target.value))}>
            {groupWorkouts.length === 0 && <option value="" disabled>No workouts</option>}
            {groupWorkouts.map((workout) => <option key={workout.id} value={workout.id}>{workout.name}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="error">{error}</p>}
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
