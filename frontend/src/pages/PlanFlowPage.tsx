import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import AutocompleteInput from "../components/AutocompleteInput";
import MuscleExplorerSection from "../components/MuscleExplorerSection";

type Group = { id: number; name: string; position: number; workout_count: number; is_public: boolean };
type PublicGroup = {
  id: number;
  name: string;
  workout_count: number;
  exercise_count: number;
};
type Workout = { id: number; name: string; position: number; group_id: number; exercise_count: number };
type Exercise = {
  id: number;
  workout_id: number;
  name: string;
  muscle_group: string;
  muscle: string;
  description: string;
  position: number;
};
type FlowGroup = { group: Group; workouts: { workout: Workout; exercises: Exercise[] }[] };
type ExerciseForm = Omit<Exercise, "id" | "workout_id" | "position">;

const emptyExercise: ExerciseForm = { name: "", muscle_group: "", muscle: "", description: "" };

function FlowActionButton({
  action,
  label,
  onClick,
  disabled = false,
}: {
  action: "move-up" | "move-down" | "edit" | "remove";
  label: string;
  onClick: () => void | Promise<void>;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="icon-button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onClick()}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {action === "move-up" && <><path d="M12 19V5" /><path d="m6 11 6-6 6 6" /></>}
        {action === "move-down" && <><path d="M12 5v14" /><path d="m18 13-6 6-6-6" /></>}
        {action === "edit" && <><path d="m15 5 4 4" /><path d="M4 20h4l11-11a2.1 2.1 0 0 0-4-4L4 16v4Z" /></>}
        {action === "remove" && <><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="m19 6-1 14H6L5 6" /><path d="M10 11v5M14 11v5" /></>}
      </svg>
    </button>
  );
}

function FlowFormButton({
  action,
  label,
  type = "button",
  onClick,
}: {
  action: "save" | "cancel";
  label: string;
  type?: "button" | "submit";
  onClick?: () => void;
}) {
  return (
    <button
      type={type}
      className="icon-button"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true">
        {action === "save" && <><path d="M5 3h12l4 4v14H3V3h2Z" /><path d="M7 3v6h10V3M7 21v-8h10v8" /></>}
        {action === "cancel" && <><path d="m6 6 12 12M18 6 6 18" /></>}
      </svg>
    </button>
  );
}

export default function PlanFlowPage() {
  const [flow, setFlow] = useState<FlowGroup[] | null>(null);
  const [publicGroups, setPublicGroups] = useState<PublicGroup[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [visibilityMessage, setVisibilityMessage] = useState<{
    groupId: number;
    text: string;
    id: number;
  } | null>(null);
  const visibilityMessageSequence = useRef(0);
  const [newGroup, setNewGroup] = useState("");
  const [groupEdit, setGroupEdit] = useState<{ id: number; name: string } | null>(null);
  const [newWorkout, setNewWorkout] = useState<{ groupId: number; name: string } | null>(null);
  const [workoutEdit, setWorkoutEdit] = useState<{ id: number; name: string; groupId: number } | null>(null);
  const [newExercise, setNewExercise] = useState<{ workoutId: number; exercise: ExerciseForm } | null>(null);
  const [exerciseEdit, setExerciseEdit] = useState<Exercise | null>(null);

  const loadFlow = useCallback(async () => {
    const [groups, workouts] = await Promise.all([
      api<Group[]>("GET", "/workout-groups"),
      api<Workout[]>("GET", "/workouts"),
    ]);
    const workoutFlows = await Promise.all(workouts.map(async (workout) => ({
      workout,
      exercises: await api<Exercise[]>("GET", `/workouts/${workout.id}/exercises`),
    })));
    setFlow(groups.map((group) => ({
      group,
      workouts: workoutFlows.filter(({ workout }) => workout.group_id === group.id),
    })));
  }, []);

  const loadPublicGroups = useCallback(async () => {
    setPublicGroups(await api<PublicGroup[]>("GET", "/public/workout-groups"));
  }, []);

  useEffect(() => {
    loadFlow().catch((err) => setError((err as Error).message));
    loadPublicGroups().catch((err) => setError((err as Error).message));
  }, [loadFlow, loadPublicGroups]);

  useEffect(() => {
    if (!visibilityMessage) return;
    const timeout = window.setTimeout(() => setVisibilityMessage(null), 4000);
    return () => window.clearTimeout(timeout);
  }, [visibilityMessage]);

  const exerciseCatalog = flow?.flatMap(({ workouts }) =>
    workouts.flatMap(({ exercises }) => exercises),
  ) ?? [];
  const uniqueOptions = (values: string[]) => [...new Map(
    values.filter(Boolean).map((value) => [value.toLocaleLowerCase(), value]),
  ).values()].sort((a, b) => a.localeCompare(b));
  const exerciseNames = uniqueOptions(exerciseCatalog.map((exercise) => exercise.name));
  const muscleGroups = uniqueOptions(exerciseCatalog.map((exercise) => exercise.muscle_group));
  const targetMuscles = uniqueOptions(exerciseCatalog.map((exercise) => exercise.muscle));

  function updateNewExercise(workoutId: number, field: keyof ExerciseForm, value: string) {
    setNewExercise((current) => ({
      workoutId,
      exercise: {
        ...(current?.workoutId === workoutId ? current.exercise : emptyExercise),
        [field]: value,
      },
    }));
  }

  function chooseExerciseName(workoutId: number, name: string) {
    const existing = exerciseCatalog.find(
      (exercise) => exercise.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
    );
    if (existing) {
      setNewExercise({
        workoutId,
        exercise: {
          name: existing.name,
          muscle_group: existing.muscle_group,
          muscle: existing.muscle,
          description: existing.description,
        },
      });
    } else {
      updateNewExercise(workoutId, "name", name);
    }
  }

  async function perform(action: () => Promise<unknown>, successMessage: string, showMessage = true) {
    setError("");
    setMessage("");
    try {
      await action();
      await loadFlow();
      if (showMessage) setMessage(successMessage);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    }
  }

  async function addGroup(e: FormEvent) {
    e.preventDefault();
    if (await perform(() => api("POST", "/workout-groups", { name: newGroup }), "Group added")) {
      setNewGroup("");
    }
  }

  async function saveGroup(e: FormEvent) {
    e.preventDefault();
    if (!groupEdit || !flow) return;
    const group = flow.find(({ group: item }) => item.id === groupEdit.id)?.group;
    if (!group) return;
    if (await perform(
      () => api("PUT", `/workout-groups/${group.id}`, { name: groupEdit.name, position: group.position }),
      "Group saved",
    )) setGroupEdit(null);
  }

  async function moveGroup(group: Group, offset: number) {
    if (!flow) return;
    const groups = flow.map(({ group: item }) => item);
    const index = groups.findIndex((item) => item.id === group.id);
    const target = groups[index + offset];
    if (!target) return;
    await perform(() => Promise.all([
      api("PUT", `/workout-groups/${group.id}`, { name: group.name, position: target.position }),
      api("PUT", `/workout-groups/${target.id}`, { name: target.name, position: group.position }),
    ]), "Group order updated");
  }

  async function removeGroup(group: Group) {
    if (!window.confirm(`Remove "${group.name}"? The group must be empty.`)) return;
    await perform(() => api("DELETE", `/workout-groups/${group.id}`), "Group removed");
  }

  async function setGroupVisibility(group: Group) {
    const successMessage = group.is_public ? "Group is now private" : "Group is now public for others to import";
    if (await perform(
      () => api("PATCH", `/workout-groups/${group.id}/visibility`, { is_public: !group.is_public }),
      successMessage,
      false,
    )) {
      setVisibilityMessage({
        groupId: group.id,
        text: successMessage,
        id: ++visibilityMessageSequence.current,
      });
    }
  }

  async function importGroup(group: PublicGroup) {
    const imported = await perform(
      async () => {
        await api("POST", `/public/workout-groups/${group.id}/import`);
        await loadPublicGroups();
      },
      "Group imported as a private copy",
    );
    if (imported) await loadFlow();
  }

  async function addWorkout(e: FormEvent) {
    e.preventDefault();
    if (!newWorkout) return;
    if (await perform(
      () => api("POST", "/workouts", { name: newWorkout.name, group_id: newWorkout.groupId }),
      "Session added",
    )) setNewWorkout(null);
  }

  async function saveWorkout(e: FormEvent) {
    e.preventDefault();
    if (!workoutEdit || !flow) return;
    const current = flow.flatMap(({ workouts }) => workouts).find(({ workout }) => workout.id === workoutEdit.id)?.workout;
    if (!current) return;
    if (await perform(() => api("PUT", `/workouts/${current.id}`, {
      name: workoutEdit.name,
      group_id: workoutEdit.groupId,
      position: current.position,
    }), "Session saved")) setWorkoutEdit(null);
  }

  async function moveWorkout(groupId: number, workout: Workout, offset: number) {
    if (!flow) return;
    const ordered = flow.find(({ group }) => group.id === groupId)?.workouts.map(({ workout: item }) => item) ?? [];
    const index = ordered.findIndex((item) => item.id === workout.id);
    const target = ordered[index + offset];
    if (!target) return;
    await perform(() => Promise.all([
      api("PUT", `/workouts/${workout.id}`, {
        name: workout.name, position: target.position, group_id: workout.group_id,
      }),
      api("PUT", `/workouts/${target.id}`, {
        name: target.name, position: workout.position, group_id: target.group_id,
      }),
    ]), "Session order updated");
  }

  async function removeWorkout(workout: Workout) {
    if (!window.confirm(`Remove "${workout.name}"? Existing workout history will be kept.`)) return;
    await perform(() => api("DELETE", `/workouts/${workout.id}`), "Session removed; history is preserved");
  }

  async function addExercise(e: FormEvent) {
    e.preventDefault();
    if (!newExercise) return;
    if (await perform(
      () => api("POST", `/workouts/${newExercise.workoutId}/exercises`, newExercise.exercise),
      "Exercise added",
    )) setNewExercise(null);
  }

  async function saveExercise(e: FormEvent) {
    e.preventDefault();
    if (!exerciseEdit) return;
    if (await perform(
      () => api("PUT", `/plan-exercises/${exerciseEdit.id}`, exerciseEdit),
      "Exercise saved",
    )) setExerciseEdit(null);
  }

  async function moveExercise(exercise: Exercise, exercises: Exercise[], offset: number) {
    const index = exercises.findIndex((item) => item.id === exercise.id);
    const target = exercises[index + offset];
    if (!target) return;
    await perform(() => Promise.all([
      api("PUT", `/plan-exercises/${exercise.id}`, { ...exercise, position: target.position }),
      api("PUT", `/plan-exercises/${target.id}`, { ...target, position: exercise.position }),
    ]), "Exercise order updated");
  }

  async function removeExercise(exercise: Exercise) {
    if (!window.confirm(`Remove "${exercise.name}"? Existing set history will be kept.`)) return;
    await perform(
      () => api("DELETE", `/plan-exercises/${exercise.id}`),
      "Exercise removed; history is preserved",
    );
  }

  return (
    <>
      <h1>My Workout Plan</h1>
      <p className="muted">Follow the flow: each group contains sessions, and each session contains exercises.</p>
      <MuscleExplorerSection />
      <p><Link to="/plan/classic">Open full plan editor</Link></p>
      {error && <p className="error">{error}</p>}
      {message && <p className="muted" role="status">{message}</p>}
      {!flow && !error && <p className="muted">Loading your plan…</p>}
      {flow?.length === 0 && <p className="muted">Your plan has no groups yet.</p>}
      {flow && (
        <>
          <section aria-labelledby="public-workout-groups-heading">
            <h2 id="public-workout-groups-heading">Public Workout Groups</h2>
            <p className="muted">Import a copy to add it to your plan. Your copy is private and can be changed independently.</p>
            {publicGroups.length ? (
              <ul className="list plan-list">
                {publicGroups.map((group) => (
                  <li className="plan-card" key={group.id}>
                    <span>
                      <strong>{group.name}</strong>
                      <span className="muted"> · {group.workout_count} sessions · {group.exercise_count} exercises</span>
                    </span>
                    <button type="button" className="secondary" onClick={() => importGroup(group)}>Import</button>
                  </li>
                ))}
              </ul>
            ) : <p className="muted">No public groups are available yet.</p>}
          </section>
          <details className="plan-flow-add">
            <summary>Add group</summary>
            <form className="plan-flow-inline-form" onSubmit={addGroup}>
              <label>Group name<input value={newGroup} onChange={(e) => setNewGroup(e.target.value)} maxLength={80} required /></label>
              <button>Add group</button>
            </form>
          </details>
          <div className="plan-flow">
            {flow.map(({ group, workouts }, groupIndex) => (
              <details className="plan-flow-group" key={group.id}>
                <summary className="plan-flow-group-header">
                  <span className="plan-flow-step">{groupIndex + 1}</span>
                  <div>
                    <h2>{group.name}</h2>
                    <span className="muted">{workouts.length} {workouts.length === 1 ? "session" : "sessions"}</span>
                  </div>
                </summary>
                <div className="plan-flow-node-actions">
                  <FlowActionButton action="move-up" label="Move group up" disabled={groupIndex === 0} onClick={() => moveGroup(group, -1)} />
                  <FlowActionButton action="move-down" label="Move group down" disabled={groupIndex === flow.length - 1} onClick={() => moveGroup(group, 1)} />
                  <FlowActionButton action="edit" label="Edit group" onClick={() => setGroupEdit({ id: group.id, name: group.name })} />
                  <FlowActionButton action="remove" label="Remove group" onClick={() => removeGroup(group)} />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={group.is_public ? "Make group private" : "Make group public"}
                    title={group.is_public ? "Make group private" : "Make group public"}
                    onClick={() => setGroupVisibility(group)}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      {group.is_public ? (
                        <>
                          <circle cx="12" cy="12" r="9" />
                          <path d="M3 12h18M12 3a15 15 0 0 1 0 18M12 3a15 15 0 0 0 0 18" />
                        </>
                      ) : (
                        <>
                          <rect x="5" y="10" width="14" height="11" rx="2" />
                          <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
                        </>
                      )}
                    </svg>
                  </button>
                  {visibilityMessage?.groupId === group.id && (
                    <span
                      key={visibilityMessage.id}
                      className="plan-flow-visibility-message"
                      role="status"
                    >
                      {visibilityMessage.text}
                    </span>
                  )}
                </div>
                {groupEdit?.id === group.id && (
                  <form className="plan-flow-inline-form" onSubmit={saveGroup}>
                    <label>Group name<input value={groupEdit.name} onChange={(e) => setGroupEdit({ ...groupEdit, name: e.target.value })} maxLength={80} required /></label>
                    <div className="plan-flow-form-actions">
                      <FlowFormButton action="save" label="Save group" type="submit" />
                      <FlowFormButton action="cancel" label="Cancel editing group" onClick={() => setGroupEdit(null)} />
                    </div>
                  </form>
                )}
                {workouts.map(({ workout, exercises }, workoutIndex) => (
                  <details className="plan-flow-session" key={workout.id}>
                    <summary className="plan-flow-session-heading">
                      <span className="plan-flow-connector" aria-hidden="true" />
                      <h3>{workout.name}</h3>
                      <span className="muted">{exercises.length} {exercises.length === 1 ? "exercise" : "exercises"}</span>
                    </summary>
                    <div className="plan-flow-node-actions">
                      <FlowActionButton action="move-up" label="Move session up" disabled={workoutIndex === 0} onClick={() => moveWorkout(group.id, workout, -1)} />
                      <FlowActionButton action="move-down" label="Move session down" disabled={workoutIndex === workouts.length - 1} onClick={() => moveWorkout(group.id, workout, 1)} />
                      <FlowActionButton action="edit" label="Edit session" onClick={() => setWorkoutEdit({ id: workout.id, name: workout.name, groupId: workout.group_id })} />
                      <FlowActionButton action="remove" label="Remove session" onClick={() => removeWorkout(workout)} />
                    </div>
                    {workoutEdit?.id === workout.id && (
                      <form className="plan-flow-inline-form" onSubmit={saveWorkout}>
                        <label>Session name<input value={workoutEdit.name} onChange={(e) => setWorkoutEdit({ ...workoutEdit, name: e.target.value })} maxLength={80} required /></label>
                        <label>Group
                          <select value={workoutEdit.groupId} onChange={(e) => setWorkoutEdit({ ...workoutEdit, groupId: Number(e.target.value) })}>
                            {flow.map(({ group: option }) => <option key={option.id} value={option.id}>{option.name}</option>)}
                          </select>
                        </label>
                        <div className="plan-flow-form-actions">
                          <FlowFormButton action="save" label="Save session" type="submit" />
                          <FlowFormButton action="cancel" label="Cancel editing session" onClick={() => setWorkoutEdit(null)} />
                        </div>
                      </form>
                    )}
                    {exercises.length > 0 && (
                      <ol className="plan-flow-exercises">
                        {exercises.map((exercise, exerciseIndex) => (
                          <li key={exercise.id}>
                            {exerciseEdit?.id === exercise.id ? (
                              <form className="plan-flow-inline-form" onSubmit={saveExercise}>
                                <label>Name<input value={exerciseEdit.name} onChange={(e) => setExerciseEdit({ ...exerciseEdit, name: e.target.value })} maxLength={100} required /></label>
                                <label>Muscle group<input value={exerciseEdit.muscle_group} onChange={(e) => setExerciseEdit({ ...exerciseEdit, muscle_group: e.target.value })} maxLength={100} /></label>
                                <label>Target muscle<input value={exerciseEdit.muscle} onChange={(e) => setExerciseEdit({ ...exerciseEdit, muscle: e.target.value })} maxLength={100} /></label>
                                <label>Instructions<textarea value={exerciseEdit.description} onChange={(e) => setExerciseEdit({ ...exerciseEdit, description: e.target.value })} maxLength={4000} /></label>
                                <label>Session
                                  <select value={exerciseEdit.workout_id} onChange={(e) => setExerciseEdit({ ...exerciseEdit, workout_id: Number(e.target.value) })}>
                                    {flow.flatMap(({ workouts: groupWorkouts }) => groupWorkouts.map(({ workout: option }) => (
                                      <option key={option.id} value={option.id}>{option.name}</option>
                                    )))}
                                  </select>
                                </label>
                                <div className="plan-flow-form-actions">
                                  <FlowFormButton action="save" label="Save exercise" type="submit" />
                                  <FlowFormButton action="cancel" label="Cancel editing exercise" onClick={() => setExerciseEdit(null)} />
                                </div>
                              </form>
                            ) : (
                              <>
                                <strong>{exercise.name}</strong>
                                {(exercise.muscle_group || exercise.muscle) && (
                                  <span className="muted">{[exercise.muscle_group, exercise.muscle].filter(Boolean).join(" · ")}</span>
                                )}
                                <div className="plan-flow-node-actions">
                                  <FlowActionButton action="move-up" label="Move exercise up" disabled={exerciseIndex === 0} onClick={() => moveExercise(exercise, exercises, -1)} />
                                  <FlowActionButton action="move-down" label="Move exercise down" disabled={exerciseIndex === exercises.length - 1} onClick={() => moveExercise(exercise, exercises, 1)} />
                                  <FlowActionButton action="edit" label="Edit exercise" onClick={() => setExerciseEdit(exercise)} />
                                  <FlowActionButton action="remove" label="Remove exercise" onClick={() => removeExercise(exercise)} />
                                </div>
                              </>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                    <details className="plan-flow-add">
                      <summary>Add exercise</summary>
                      <form className="plan-flow-inline-form" onSubmit={addExercise}>
                        <AutocompleteInput
                          label="Name"
                          value={newExercise?.workoutId === workout.id ? newExercise.exercise.name : ""}
                          options={exerciseNames}
                          onChange={(name) => chooseExerciseName(workout.id, name)}
                          maxLength={100}
                          required
                        />
                        <AutocompleteInput
                          label="Muscle group"
                          value={newExercise?.workoutId === workout.id ? newExercise.exercise.muscle_group : ""}
                          options={muscleGroups}
                          onChange={(value) => updateNewExercise(workout.id, "muscle_group", value)}
                          maxLength={100}
                        />
                        <AutocompleteInput
                          label="Target muscle"
                          value={newExercise?.workoutId === workout.id ? newExercise.exercise.muscle : ""}
                          options={targetMuscles}
                          onChange={(value) => updateNewExercise(workout.id, "muscle", value)}
                          maxLength={100}
                        />
                        <label>Instructions<textarea value={newExercise?.workoutId === workout.id ? newExercise.exercise.description : ""} onChange={(e) => updateNewExercise(workout.id, "description", e.target.value)} maxLength={4000} /></label>
                        <button>Add exercise</button>
                      </form>
                    </details>
                  </details>
                ))}
                <details className="plan-flow-add">
                  <summary>Add session</summary>
                  <form className="plan-flow-inline-form" onSubmit={addWorkout}>
                    <label>Session name<input value={newWorkout?.groupId === group.id ? newWorkout.name : ""} onChange={(e) => setNewWorkout({ groupId: group.id, name: e.target.value })} maxLength={80} required /></label>
                    <button>Add session</button>
                  </form>
                </details>
                {workouts.length === 0 && <p className="plan-flow-empty">No sessions in this group yet.</p>}
              </details>
            ))}
          </div>
        </>
      )}
    </>
  );
}
