import { FormEvent, useState } from "react";
import { api, notifyWorkoutDataChanged } from "../api";
import { formatRestTime } from "./RestTimeContext";

type SetRecord = {
  id: number;
  set_no: number;
  reps: number;
  weight: number;
  rest_seconds: number | null;
  is_best?: boolean;
};

type Props = {
  sets: SetRecord[];
  date: string;
  unit: string;
  onUpdated: () => Promise<void>;
  onDelete?: (setId: number) => Promise<void>;
};

export default function SetHistoryTable({ sets, date, unit, onUpdated, onDelete }: Props) {
  const [editing, setEditing] = useState<SetRecord | null>(null);
  const [reps, setReps] = useState("");
  const [weight, setWeight] = useState("");
  const [restSeconds, setRestSeconds] = useState("");
  const [performedOn, setPerformedOn] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function startEditing(set: SetRecord) {
    setError("");
    setEditing(set);
    setReps(String(set.reps));
    setWeight(String(set.weight));
    setRestSeconds(set.rest_seconds === null ? "" : String(set.rest_seconds));
    setPerformedOn(date);
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!editing) return;
    setError("");
    setSaving(true);
    try {
      await api("PUT", `/sets/${editing.id}`, {
        reps: Number(reps),
        weight: Number(weight),
        rest_seconds: restSeconds === "" ? null : Number(restSeconds),
        performed_on: performedOn,
      });
      notifyWorkoutDataChanged();
      setEditing(null);
      await onUpdated();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function remove(setId: number) {
    if (!onDelete) return;
    setError("");
    try {
      await onDelete(setId);
      notifyWorkoutDataChanged();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <table>
        <thead><tr><th>Set</th><th>Reps</th><th>Weight</th><th>Rest</th><th>Actions</th></tr></thead>
        <tbody>
          {sets.map((set) => (
            <SetRows
              key={set.id}
              set={set}
              unit={unit}
              date={date}
              editing={editing?.id === set.id}
              reps={reps}
              weight={weight}
              restSeconds={restSeconds}
              performedOn={performedOn}
              saving={saving}
              onStart={() => startEditing(set)}
              onCancel={() => {
                setEditing(null);
                setError("");
              }}
              onSave={save}
              onRepsChange={setReps}
              onWeightChange={setWeight}
              onRestSecondsChange={setRestSeconds}
              onDateChange={setPerformedOn}
              onDelete={onDelete ? () => remove(set.id) : undefined}
            />
          ))}
        </tbody>
      </table>
      {error && <p className="error">{error}</p>}
    </>
  );
}

function SetRows({
  set, unit, date, editing, reps, weight, restSeconds, performedOn, saving,
  onStart, onCancel, onSave, onRepsChange, onWeightChange, onRestSecondsChange, onDateChange, onDelete,
}: {
  set: SetRecord;
  unit: string;
  date: string;
  editing: boolean;
  reps: string;
  weight: string;
  restSeconds: string;
  performedOn: string;
  saving: boolean;
  onStart: () => void;
  onCancel: () => void;
  onSave: (e: FormEvent) => void;
  onRepsChange: (value: string) => void;
  onWeightChange: (value: string) => void;
  onRestSecondsChange: (value: string) => void;
  onDateChange: (value: string) => void;
  onDelete?: () => void;
}) {
  return (
    <>
      <tr className={set.is_best ? "best" : ""}>
        <td>{set.set_no}{set.is_best && " 🏆"}</td>
        <td>{set.reps}</td>
        <td>{set.weight} {unit}</td>
        <td>{set.rest_seconds === null ? "—" : formatRestTime(set.rest_seconds)}</td>
        <td className="set-row-actions">
          <button className="icon-button" type="button" onClick={onStart} aria-label={`Edit set ${set.set_no}`} title="Edit set">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m14 5 5 5M4 20l4.5-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20Z" />
            </svg>
          </button>
          {onDelete && (
            <button className="icon-button" type="button" onClick={onDelete} aria-label={`Delete set ${set.set_no}`} title="Delete set">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
              </svg>
            </button>
          )}
        </td>
      </tr>
      {editing && (
        <tr>
          <td colSpan={5}>
            <form className="set-edit-form" onSubmit={onSave}>
              <label>Reps<input type="number" min={1} max={1000} value={reps} onChange={(e) => onRepsChange(e.target.value)} required /></label>
              <label>Weight ({unit})<input type="number" min={0} max={2000} step="any" value={weight} onChange={(e) => onWeightChange(e.target.value)} required /></label>
              <label>Rest time (seconds, optional)<input type="number" min={0} step={1} value={restSeconds} onChange={(e) => onRestSecondsChange(e.target.value)} /></label>
              <label>Workout date<input type="date" value={performedOn} onChange={(e) => onDateChange(e.target.value)} required /></label>
              <p className="muted set-edit-note">Changing the date moves all sets and photos from this workout session.</p>
              <div className="set-edit-actions">
                <button className="icon-button" disabled={saving} aria-label="Save set changes" title={saving ? "Saving…" : "Save changes"}>
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m5 12 4 4L19 6" />
                  </svg>
                </button>
                <button type="button" className="icon-button" onClick={onCancel} aria-label="Cancel set changes" title="Cancel">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m6 6 12 12M18 6 6 18" />
                  </svg>
                </button>
              </div>
            </form>
          </td>
        </tr>
      )}
    </>
  );
}
