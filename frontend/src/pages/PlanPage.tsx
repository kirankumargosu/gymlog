import { FormEvent, useCallback, useEffect, useState } from "react";
import { api } from "../api";
import AutocompleteInput from "../components/AutocompleteInput";

type Group = { id: number; name: string; position: number; workout_count: number };
type Workout = { id: number; name: string; position: number; group_id: number; group_name: string; exercise_count: number };
type PlanExercise = {
  id: number; workout_id: number; name: string; muscle_group: string; muscle: string;
  description: string; position: number;
};
type ExerciseForm = Omit<PlanExercise, "id" | "position" | "workout_id">;
type Settings = {
  unit: string;
  auto_advance: boolean;
  automatic_rest_timer: boolean;
  load_previous_data: boolean;
};

const emptyExercise: ExerciseForm = { name: "", muscle_group: "", muscle: "", description: "" };

export default function PlanPage() {
  const [groups, setGroups] = useState<Group[]>([]);
  const [workouts, setWorkouts] = useState<Workout[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [workoutGroupId, setWorkoutGroupId] = useState<number | null>(null);
  const [exercises, setExercises] = useState<PlanExercise[]>([]);
  const [exerciseCatalog, setExerciseCatalog] = useState<PlanExercise[]>([]);
  const [newGroupName, setNewGroupName] = useState("");
  const [groupName, setGroupName] = useState("");
  const [newWorkoutName, setNewWorkoutName] = useState("");
  const [workoutName, setWorkoutName] = useState("");
  const [newExercise, setNewExercise] = useState<ExerciseForm>(emptyExercise);
  const [editing, setEditing] = useState<PlanExercise | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);

  const loadPlan = useCallback(async (preferredGroupId?: number, preferredWorkoutId?: number) => {
    const [groupItems, workoutItems] = await Promise.all([
      api<Group[]>("GET", "/workout-groups"),
      api<Workout[]>("GET", "/workouts"),
    ]);
    setGroups(groupItems);
    setWorkouts(workoutItems);
    const chosenGroup = (preferredGroupId && groupItems.some((group) => group.id === preferredGroupId)
      ? preferredGroupId
      : workoutItems.find((workout) => workout.id === preferredWorkoutId)?.group_id
        ?? groupItems[0]?.id) ?? null;
    setSelectedGroupId(chosenGroup);
    setGroupName(groupItems.find((group) => group.id === chosenGroup)?.name ?? "");
    const nextWorkout = workoutItems.find((workout) =>
      workout.id === preferredWorkoutId && workout.group_id === chosenGroup)
      ?? workoutItems.find((workout) => workout.group_id === chosenGroup);
    setSelectedId(nextWorkout?.id ?? null);
  }, []);

  const loadExercises = useCallback(async (workoutId: number) => {
    const items = await api<PlanExercise[]>("GET", `/workouts/${workoutId}/exercises`);
    setExercises(items);
  }, []);

  useEffect(() => {
    loadPlan().catch((err) => setError((err as Error).message));
  }, [loadPlan]);

  useEffect(() => {
    api<Settings>("GET", "/settings")
      .then(setSettings)
      .catch((err) => setError((err as Error).message));
  }, []);

  useEffect(() => {
    if (!selectedId) {
      setExercises([]);
      return;
    }
    const selected = workouts.find((workout) => workout.id === selectedId);
    if (selected) {
      setWorkoutName(selected.name);
      setWorkoutGroupId(selected.group_id);
      setGroupName(groups.find((group) => group.id === selected.group_id)?.name ?? "");
    }
    loadExercises(selectedId).catch((err) => setError((err as Error).message));
  }, [selectedId, workouts, groups, loadExercises]);

  useEffect(() => {
    Promise.all(workouts.map((workout) =>
      api<PlanExercise[]>("GET", `/workouts/${workout.id}/exercises`)
    )).then((lists) => setExerciseCatalog(lists.flat()))
      .catch((err) => setError((err as Error).message));
  }, [workouts]);

  const uniqueOptions = (values: string[]) => [...new Map(
    values.filter(Boolean).map((value) => [value.toLocaleLowerCase(), value]),
  ).values()].sort((a, b) => a.localeCompare(b));
  const exerciseNames = uniqueOptions(exerciseCatalog.map((exercise) => exercise.name));
  const muscleGroups = uniqueOptions(exerciseCatalog.map((exercise) => exercise.muscle_group));
  const targetMuscles = uniqueOptions(exerciseCatalog.map((exercise) => exercise.muscle));

  function chooseExerciseName(name: string) {
    const existing = exerciseCatalog.find(
      (exercise) => exercise.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    setNewExercise(existing
      ? {
        name: existing.name,
        muscle_group: existing.muscle_group,
        muscle: existing.muscle,
        description: existing.description,
      }
      : { ...newExercise, name });
  }

  async function addGroup(e: FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      const created = await api<Group>("POST", "/workout-groups", { name: newGroupName });
      setNewGroupName("");
      await loadPlan(created.id);
      setMessage("Group added");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveGroup(e: FormEvent) {
    e.preventDefault();
    if (!selectedGroupId) return;
    const selected = groups.find((group) => group.id === selectedGroupId);
    if (!selected) return;
    setError("");
    setMessage("");
    try {
      await api("PUT", `/workout-groups/${selectedGroupId}`, {
        name: groupName,
        position: selected.position,
      });
      await loadPlan(selectedGroupId);
      setMessage("Group name saved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function removeGroup(group: Group) {
    if (!window.confirm(`Remove "${group.name}"? The group must be empty.`)) return;
    setError("");
    setMessage("");
    try {
      await api("DELETE", `/workout-groups/${group.id}`);
      await loadPlan();
      setMessage("Group removed");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function addWorkout(e: FormEvent) {
    e.preventDefault();
    setError("");
    setMessage("");
    try {
      if (!selectedGroupId) return;
      const created = await api<Workout>("POST", "/workouts", {
        name: newWorkoutName,
        group_id: selectedGroupId,
      });
      setNewWorkoutName("");
      await loadPlan(selectedGroupId, created.id);
      setMessage("Workout added");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveWorkout(e: FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    const selected = workouts.find((workout) => workout.id === selectedId);
    if (!selected) return;
    setError("");
    setMessage("");
    try {
      await api("PUT", `/workouts/${selectedId}`, {
        name: workoutName,
        group_id: workoutGroupId ?? selected.group_id,
        position: selected.position,
      });
      await loadPlan(workoutGroupId ?? selected.group_id, selectedId);
      setMessage("Workout name saved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function removeWorkout(workout: Workout) {
    if (!window.confirm(`Remove "${workout.name}"? Existing workout history will be kept.`)) return;
    setError("");
    setMessage("");
    try {
      await api("DELETE", `/workouts/${workout.id}`);
      await loadPlan(selectedGroupId ?? undefined);
      setMessage("Workout removed; history is preserved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function moveWorkout(workout: Workout, offset: number) {
    const ordered = workouts.filter((item) => item.group_id === workout.group_id)
      .sort((a, b) => a.position - b.position);
    const index = ordered.findIndex((item) => item.id === workout.id);
    const target = ordered[index + offset];
    if (!target) return;
    setError("");
    try {
      await Promise.all([
        api("PUT", `/workouts/${workout.id}`, {
          name: workout.name, position: target.position, group_id: workout.group_id,
        }),
        api("PUT", `/workouts/${target.id}`, {
          name: target.name, position: workout.position, group_id: target.group_id,
        }),
      ]);
      await loadPlan(selectedGroupId ?? undefined, selectedId ?? undefined);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function moveGroup(group: Group, offset: number) {
    const index = groups.findIndex((item) => item.id === group.id);
    const target = groups[index + offset];
    if (!target) return;
    setError("");
    try {
      await Promise.all([
        api("PUT", `/workout-groups/${group.id}`, { name: group.name, position: target.position }),
        api("PUT", `/workout-groups/${target.id}`, { name: target.name, position: group.position }),
      ]);
      await loadPlan(group.id);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function addExercise(e: FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    setError("");
    setMessage("");
    try {
      await api("POST", `/workouts/${selectedId}/exercises`, newExercise);
      setNewExercise(emptyExercise);
      await loadExercises(selectedId);
      await loadPlan(selectedGroupId ?? undefined, selectedId);
      setMessage("Exercise added");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveExercise(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError("");
    setMessage("");
    try {
      await api("PUT", `/plan-exercises/${editing.id}`, editing);
      const destinationId = editing.workout_id;
      setEditing(null);
      const destinationGroupId = workouts.find((workout) => workout.id === destinationId)?.group_id;
      await loadPlan(destinationGroupId, destinationId);
      await loadExercises(destinationId);
      setMessage("Exercise saved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function removeExercise(exercise: PlanExercise) {
    if (!window.confirm(`Remove "${exercise.name}"? Existing set history will be kept.`)) return;
    setError("");
    setMessage("");
    try {
      await api("DELETE", `/plan-exercises/${exercise.id}`);
      if (selectedId) {
        await loadExercises(selectedId);
        await loadPlan(selectedGroupId ?? undefined, selectedId);
      }
      setMessage("Exercise removed; history is preserved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function moveExercise(exercise: PlanExercise, offset: number) {
    const index = exercises.findIndex((item) => item.id === exercise.id);
    const target = exercises[index + offset];
    if (!target) return;
    setError("");
    try {
      await Promise.all([
        api("PUT", `/plan-exercises/${exercise.id}`, { ...exercise, position: target.position }),
        api("PUT", `/plan-exercises/${target.id}`, { ...target, position: exercise.position }),
      ]);
      if (selectedId) await loadExercises(selectedId);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function saveSettings(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setError("");
    setMessage("");
    try {
      await api("PUT", "/settings", settings);
      setMessage("Settings saved");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <h1>My Workout Plan</h1>
      <p className="muted">This plan is private to your account. Removed workouts and exercises keep their set history.</p>
      {error && <p className="error">{error}</p>}
      {message && <p className="muted">{message}</p>}

      <h2>Groups</h2>

      <ul className="list plan-list">
        {groups.map((group, index) => (
          <li key={group.id} className={`plan-card color-card-${index % 6}${group.id === selectedGroupId ? " selected" : ""}`}>
            <button className="link plan-select" onClick={() => {
              setSelectedGroupId(group.id);
              setGroupName(group.name);
              const firstWorkout = workouts.find((workout) => workout.group_id === group.id);
              setSelectedId(firstWorkout?.id ?? null);
            }}>
              {group.name} <span className="muted">{group.workout_count} sessions</span>
            </button>
            <span className="plan-actions">
              <button className="link" aria-label="Move group up" disabled={index === 0} onClick={() => moveGroup(group, -1)}>↑</button>
              <button className="link" aria-label="Move group down" disabled={index === groups.length - 1} onClick={() => moveGroup(group, 1)}>↓</button>
              <button className="link" onClick={() => removeGroup(group)}>Remove</button>
            </span>
          </li>
        ))}
      </ul>
      
      <form onSubmit={addGroup}>
        <label>New Group Name
          <input value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} maxLength={80} required />
        </label>
        <button>Add Group</button>
      </form>

      {selectedGroupId && (
        <>
          <h2>Edit Group</h2>
          <form onSubmit={saveGroup}>
            <label>Group Name
              <input value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={80} required />
            </label>
            <button>Save Group</button>
          </form>
        </>
      )}

      <h2>Sessions</h2>

      <ul className="list plan-list">
        {workouts.filter((workout) => workout.group_id === selectedGroupId).map((workout, index, visible) => (
          <li key={workout.id} className={`plan-card color-card-${index % 6}${workout.id === selectedId ? " selected" : ""}`}>
            <button className="link plan-select" onClick={() => setSelectedId(workout.id)}>
              {workout.name} <span className="muted">{workout.exercise_count} exercises</span>
            </button>
            <span className="plan-actions">
              <button className="link" aria-label="Move workout up" disabled={index === 0} onClick={() => moveWorkout(workout, -1)}>↑</button>
              <button className="link" aria-label="Move workout down" disabled={index === visible.length - 1} onClick={() => moveWorkout(workout, 1)}>↓</button>
              <button className="link" onClick={() => removeWorkout(workout)}>Remove</button>
            </span>
          </li>
        ))}
      </ul>

      {selectedGroupId ? (
        <form onSubmit={addWorkout}>
          <label>New Session
            <input value={newWorkoutName} onChange={(e) => setNewWorkoutName(e.target.value)} maxLength={80} required />
          </label>
          <button>Add Session</button>
        </form>
      ) : <p className="muted">Add a group before creating sessions.</p>}

      {selectedId && (
        <>
          <h2>Edit Session</h2>
          <form onSubmit={saveWorkout}>
            <label>Session Name
              <input value={workoutName} onChange={(e) => setWorkoutName(e.target.value)} maxLength={80} required />
            </label>
            <label>Week / Group
              <select value={workoutGroupId ?? ""} onChange={(e) => setWorkoutGroupId(Number(e.target.value))}>
                {groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </label>
            <button>Save Session</button>
          </form>

          <h2>Exercises</h2>
          <ul className="list plan-list">
            {exercises.map((exercise, index) => (
              <li key={exercise.id} className={`plan-card color-card-${index % 6}`}>
                <span className="plan-exercise-name">{exercise.name}</span>
                <span className="plan-actions">
                  <button className="link" aria-label="Move exercise up" disabled={index === 0} onClick={() => moveExercise(exercise, -1)}>↑</button>
                  <button className="link" aria-label="Move exercise down" disabled={index === exercises.length - 1} onClick={() => moveExercise(exercise, 1)}>↓</button>
                  <button className="link" onClick={() => setEditing(exercise)}>Edit</button>
                  <button className="link" onClick={() => removeExercise(exercise)}>Remove</button>
                </span>
              </li>
            ))}
          </ul>

          {editing && (
            <>
              <h2>Edit Exercise</h2>
              <form onSubmit={saveExercise}>
                <AutocompleteInput
                  label="Name"
                  value={editing.name}
                  options={exerciseNames}
                  onChange={(name) => {
                    const existing = exerciseCatalog.find(
                      (exercise) => exercise.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
                    );
                    setEditing(existing
                      ? { ...editing, name: existing.name, muscle_group: existing.muscle_group,
                        muscle: existing.muscle, description: existing.description }
                      : { ...editing, name });
                  }}
                  maxLength={100}
                  required
                />
                <label>Workout
                  <select value={editing.workout_id} onChange={(e) => setEditing({ ...editing, workout_id: Number(e.target.value) })}>
                    {workouts.map((workout) => <option key={workout.id} value={workout.id}>{workout.name}</option>)}
                  </select>
                </label>
                <AutocompleteInput label="Muscle Group" value={editing.muscle_group} options={muscleGroups} onChange={(muscle_group) => setEditing({ ...editing, muscle_group })} maxLength={100} />
                <AutocompleteInput label="Target Muscle" value={editing.muscle} options={targetMuscles} onChange={(muscle) => setEditing({ ...editing, muscle })} maxLength={100} />
                <label>Instructions<textarea value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} maxLength={4000} /></label>
                <div className="row"><button>Save Exercise</button><button type="button" className="secondary" onClick={() => setEditing(null)}>Cancel</button></div>
              </form>
            </>
          )}

          <h2>Add Exercise</h2>
          <form onSubmit={addExercise}>
            <AutocompleteInput label="Name" value={newExercise.name} options={exerciseNames} onChange={chooseExerciseName} maxLength={100} required />
            <AutocompleteInput label="Muscle Group" value={newExercise.muscle_group} options={muscleGroups} onChange={(muscle_group) => setNewExercise({ ...newExercise, muscle_group })} maxLength={100} />
            <AutocompleteInput label="Target Muscle" value={newExercise.muscle} options={targetMuscles} onChange={(muscle) => setNewExercise({ ...newExercise, muscle })} maxLength={100} />
            <label>Instructions<textarea value={newExercise.description} onChange={(e) => setNewExercise({ ...newExercise, description: e.target.value })} maxLength={4000} /></label>
            <button>Add Exercise</button>
          </form>
        </>
      )}

      <h2>Plan Settings</h2>
      {settings ? (
        <form onSubmit={saveSettings}>
          <label className="check">
            <input
              type="checkbox"
              checked={settings.auto_advance}
              onChange={(e) => setSettings({ ...settings, auto_advance: e.target.checked })}
            />
            Move on to the next session each new day
          </label>
          <label>Weight unit
            <select
              value={settings.unit}
              onChange={(e) => setSettings({ ...settings, unit: e.target.value })}
            >
              <option value="kg">kg</option>
              <option value="lb">lb</option>
            </select>
          </label>
          <button>Save Settings</button>
        </form>
      ) : <p className="muted">Loading plan settings…</p>}
    </>
  );
}
