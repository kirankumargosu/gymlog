import { FormEvent, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api, notifyWorkoutDataChanged, today, uploadImage } from "../api";
import ExerciseImage from "../components/ExerciseImage";
import ExerciseProgressChart from "../components/ExerciseProgressChart";
import { formatRestTime, useRestTime } from "../components/RestTimeContext";
import SetHistoryTable from "../components/SetHistoryTable";

type SetRow = { id: number; set_no: number; reps: number; weight: number; date: string; rest_seconds: number | null; is_best: boolean };
type SetDraft = {
  previousReps: number | null;
  previousWeight: number | null;
  reps: string;
  weight: string;
};
type Photo = { id: string; caption: string };
type Detail = {
  id: number; name: string; workout_name: string; group_name: string; muscle_group: string; muscle: string;
  description: string; unit: string; images: { muscle: string; exercise: string };
  today: SetRow[]; today_photos: Photo[];
  history: {
    date: string; workout_id: number; workout_name: string; group_name: string;
    sets: SetRow[]; photos: Photo[];
  }[];
  best: SetRow | null;
};

function createSetDrafts(detail: Detail, loadPreviousData: boolean): SetDraft[] {
  const previousSets = loadPreviousData
    ? detail.history.find((session) => session.sets.length > 0)?.sets ?? []
    : [];
  const completedSets = loadPreviousData ? detail.today.length : 0;
  const draftCount = Math.max(previousSets.length - completedSets, 1);
  const lastSet = detail.today[detail.today.length - 1] ?? previousSets[previousSets.length - 1];
  return Array.from({ length: draftCount }, (_, index) => {
    const previousSet = previousSets[completedSets + index] ?? null;
    const currentSet = previousSet ?? lastSet;
    return {
      previousReps: previousSet?.reps ?? null,
      previousWeight: previousSet?.weight ?? null,
      reps: currentSet ? String(currentSet.reps) : "",
      weight: currentSet ? String(currentSet.weight) : "",
    };
  });
}

function MemoryPhoto({ photo, date, onDelete }: { photo: Photo; date: string; onDelete: () => void }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    const token = localStorage.getItem("token");
    fetch(`/api/exercise-photos/${photo.id}/image`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    }).then((response) => {
      if (!response.ok) throw new Error("Could not load photo");
      return response.blob();
    }).then((blob) => {
      objectUrl = URL.createObjectURL(blob);
      setSrc(objectUrl);
    }).catch((err: Error) => {
      if (err.name !== "AbortError") setError(err.message);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [photo.id]);

  return (
    <figure className="memory-photo">
      {src
        ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Workout memory from ${date}`} /></a>
        : <div className="memory-photo-placeholder">{error || "Loading photo…"}</div>}
      <figcaption>{photo.caption || `Workout memory · ${date}`}</figcaption>
      <button className="link" type="button" onClick={onDelete}>Remove photo</button>
    </figure>
  );
}

export default function ExerciseDetail() {
  const { id } = useParams();
  const {
    automaticRestTimer,
    loadPreviousData,
    getElapsedRestSeconds,
    restartRestTimer,
  } = useRestTime();
  const [d, setD] = useState<Detail | null>(null);
  const [reps, setReps] = useState("");
  const [weight, setWeight] = useState("");
  const [setDrafts, setSetDrafts] = useState<SetDraft[]>([]);
  const [performedOn, setPerformedOn] = useState(today());
  const [photo, setPhoto] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [uploading, setUploading] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);
  const overviewRef = useRef<HTMLDivElement>(null);
  const overviewIndexRef = useRef(0);
  const [overviewIndex, setOverviewIndex] = useState(0);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const element = overviewRef.current;
    if (!element) return;
    element.scrollLeft = element.clientWidth;
    overviewIndexRef.current = 0;
    setOverviewIndex(0);
  }, [d?.id]);

  useEffect(() => {
    const element = overviewRef.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      if (width > 0) element.scrollLeft = (overviewIndexRef.current + 1) * width;
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [d?.id]);

  const load = useCallback((date: string) => api<Detail>(
    "GET",
    `/exercises/${id}?today=${date}`,
  ).then((detail) => {
    setD(detail);
    return detail;
  }), [id]);
  useEffect(() => {
    let active = true;
    setD(null);
    setError("");
    load(performedOn)
      .then((detail) => {
        if (active) setSetDrafts(createSetDrafts(detail, loadPreviousData));
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => { active = false; };
  }, [load, performedOn, loadPreviousData]);

  async function addSet(e: FormEvent, draftIndex?: number) {
    e.preventDefault();
    setError("");
    try {
      const restSeconds = getElapsedRestSeconds();
      const draft = draftIndex === undefined ? null : setDrafts[draftIndex];
      await api("POST", `/exercises/${id}/sets`, {
        reps: Number(draft?.reps ?? reps),
        weight: Number((draft?.weight ?? weight) || 0),
        performed_on: performedOn,
        rest_seconds: restSeconds,
      });
      if (draftIndex !== undefined && draft) {
        setSetDrafts((current) => {
          const remaining = current.filter((_, index) => index !== draftIndex);
          if (remaining.length === 0) {
            return [{
              previousReps: null,
              previousWeight: null,
              reps: draft.reps,
              weight: draft.weight,
            }];
          }
          remaining[0] = {
            ...remaining[0],
            reps: remaining[0].reps || draft.reps,
            weight: remaining[0].weight || draft.weight,
          };
          return remaining;
        });
      }
      if (automaticRestTimer) restartRestTimer();
      notifyWorkoutDataChanged();
      await load(performedOn); // reps/weight stay filled in for the next set
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(setId: number) {
    await api("DELETE", `/sets/${setId}`);
    await load(performedOn);
  }

  async function addPhoto(e: FormEvent) {
    e.preventDefault();
    if (!photo) return;
    setError("");
    setUploading(true);
    try {
      const params = new URLSearchParams({ performed_on: performedOn, caption });
      await uploadImage(`/exercises/${id}/photos?${params}`, photo);
      setPhoto(null);
      setCaption("");
      if (photoInput.current) photoInput.current.value = "";
      await load(performedOn);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
    }
  }

  async function removePhoto(photoId: string) {
    setError("");
    try {
      await api("DELETE", `/exercise-photos/${photoId}`);
      await load(performedOn);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function renderOverviewSlide(detail: Detail, index: number, clone = false) {
    const key = `${clone ? "clone" : "slide"}-${index}`;
    if (index === 0) {
      return (
        <div
          key={key}
          className="exercise-overview-slide exercise-overview-image-slide"
          aria-label="Exercise image"
          aria-hidden={clone}
        >
          <ExerciseImage src={detail.images.exercise} label={`How to: ${detail.name}`} />
        </div>
      );
    }
    if (index === 1) {
      return (
        <section
          key={key}
          className="exercise-overview-slide exercise-overview-instructions"
          aria-label="How to perform"
          aria-hidden={clone}
        >
          <h2>How to perform</h2>
          <p>{detail.description}</p>
        </section>
      );
    }
    return (
      <section
        key={key}
        className="exercise-overview-slide exercise-overview-progress-slide"
        aria-label="Exercise progress"
        aria-hidden={clone}
      >
        <ExerciseProgressChart
          sessions={[
            ...detail.history.map(({ date, sets }) => ({ date, sets })),
            { date: performedOn, sets: detail.today },
          ]}
          unit={detail.unit}
          best={detail.best}
          interactive={!clone}
        />
      </section>
    );
  }

  if (!d) return error ? <p className="error">{error}</p> : <p>Loading…</p>;

  return (
    <>
      <p><Link to="/">← Back to workout</Link></p>
      <h1>{d.name.replace(/\b\w/g, (char) => char.toUpperCase())}</h1>
      <p className="muted">{d.group_name} · {d.workout_name} · {d.muscle_group} · {d.muscle}</p>

      <section className="exercise-overview" aria-label="Exercise image, instructions, and progress">
        <div className="exercise-overview-frame">
          <div
            ref={overviewRef}
            className="exercise-overview-track"
            role="region"
            aria-label="Swipe between the exercise image, instructions, and progress; carousel loops continuously"
            tabIndex={0}
            onScroll={(event) => {
              const element = event.currentTarget;
              const width = element.clientWidth;
              if (width === 0) return;
              const page = Math.round(element.scrollLeft / width);
              if (element.scrollLeft <= 1) {
                overviewIndexRef.current = 2;
                setOverviewIndex(2);
                element.scrollLeft = width * 3;
              } else if (element.scrollLeft >= width * 4 - 1) {
                overviewIndexRef.current = 0;
                setOverviewIndex(0);
                element.scrollLeft = width;
              } else if (page === 0) {
                overviewIndexRef.current = 2;
                setOverviewIndex(2);
              } else if (page === 4) {
                overviewIndexRef.current = 0;
                setOverviewIndex(0);
              } else {
                const index = Math.max(0, Math.min(2, page - 1));
                overviewIndexRef.current = index;
                setOverviewIndex(index);
              }
            }}
          >
            {renderOverviewSlide(d, 2, true)}
            {renderOverviewSlide(d, 0)}
            {renderOverviewSlide(d, 1)}
            {renderOverviewSlide(d, 2)}
            {renderOverviewSlide(d, 0, true)}
          </div>
          <div
            className="exercise-overview-dots"
            role="status"
            aria-label={
              overviewIndex === 0
                ? "Exercise image, panel 1 of 3"
                : overviewIndex === 1 ? "Instructions, panel 2 of 3" : "Exercise progress, panel 3 of 3"
            }
          >
            {[0, 1, 2].map((index) => (
              <span
                className={overviewIndex === index ? "exercise-overview-dot exercise-overview-dot-active" : "exercise-overview-dot"}
                key={index}
                aria-hidden="true"
              />
            ))}
          </div>
        </div>
      </section>

      <div className="workout-date-row">
        <label htmlFor="workout-date">Workout Date</label>
        <input
          id="workout-date"
          type="date"
          value={performedOn}
          onChange={(e) => {
            if (e.target.value) setPerformedOn(e.target.value);
          }}
          required
        />
      </div>

      <h2>Log a Set</h2>
      {loadPreviousData ? (
        <>
          <div className="previous-set-scroll">
            <div className="previous-set-grid">
              <div className="previous-set-header" aria-hidden="true">
                <span>Set</span>
                <span>Previous</span>
                <span>Reps</span>
                <span>Weight</span>
                {/* <span>Weight {d.unit}</span> */}
                <span>✓</span>
              </div>
              {setDrafts.map((draft, index) => {
                const setNumber = d.today.length + index + 1;
                return (
                  <form className="previous-set-form" key={index} aria-label={`Log set ${setNumber}`} onSubmit={(e) => addSet(e, index)}>
                    <span className="previous-set-number" aria-label={`Set number ${setNumber}`}>{setNumber}</span>
                    <span className="previous-set-history" aria-label={`Previous set ${setNumber}: ${draft.previousWeight ?? "no weight"} ${d.unit} by ${draft.previousReps ?? "no reps"} reps`}>
                      {draft.previousReps === null || draft.previousWeight === null
                        ? "–"
                        : `${draft.previousReps} × ${draft.previousWeight}${d.unit}`}
                    </span>
                    <input
                      aria-label={`Set ${setNumber} reps`}
                      type="number"
                      inputMode="numeric"
                      min={1}
                      value={draft.reps}
                      onChange={(e) => setSetDrafts((current) => current.map((row, rowIndex) =>
                        rowIndex === index ? { ...row, reps: e.target.value } : row))}
                      required
                    />
                    <div className="previous-set-weight">
                      <input
                        aria-label={`Set ${setNumber} weight (${d.unit})`}
                        type="number"
                        inputMode="decimal"
                        min={0}
                        step="0.25"
                        value={draft.weight}
                        onChange={(e) => setSetDrafts((current) => current.map((row, rowIndex) =>
                          rowIndex === index ? { ...row, weight: e.target.value } : row))}
                      />
                      <span aria-hidden="true">{d.unit}</span>
                    </div>
                    <button className="previous-set-submit" aria-label={`Log set ${setNumber}`}>
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4L19 6" /></svg>
                    </button>
                  </form>
                );
              })}
            </div>
          </div>
          <button
            className="secondary previous-set-add"
            type="button"
            onClick={() => setSetDrafts((current) => {
              const lastDraft = current[current.length - 1];
              return [
                ...current,
                {
                  previousReps: null,
                  previousWeight: null,
                  reps: lastDraft?.reps ?? "",
                  weight: lastDraft?.weight ?? "",
                },
              ];
            })}
          >
            + Add Set
          </button>
        </>
      ) : (
        <form className="row" onSubmit={addSet}>
          <label>Reps<input type="number" inputMode="numeric" min={1} value={reps} onChange={(e) => setReps(e.target.value)} required /></label>
          <label>Weight ({d.unit})<input type="number" inputMode="decimal" min={0} step="0.25" value={weight} onChange={(e) => setWeight(e.target.value)} /></label>
          <button>Add set</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <h3>Sets for {performedOn}</h3>
      {d.today.length > 0 && (
        <SetHistoryTable
          sets={d.today}
          date={performedOn}
          unit={d.unit}
          onUpdated={async () => { await load(performedOn); }}
          onDelete={remove}
        />
      )}
      {d.today.length === 0 && <p className="muted">No sets logged for this date yet.</p>}

      <h2>Create Memories</h2>
      <form onSubmit={addPhoto}>
        <label>Photo
          <input
            ref={photoInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => setPhoto(e.target.files?.[0] ?? null)}
            required
          />
        </label>
        <label>Caption (optional)
          <input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={500} />
        </label>
        <button disabled={!photo || uploading}>{uploading ? "Uploading…" : "Add photo"}</button>
      </form>
      {d.today_photos.length > 0 && (
        <div className="photo-gallery">
          {d.today_photos.map((item) => (
            <MemoryPhoto key={item.id} photo={item} date={performedOn} onDelete={() => removePhoto(item.id)} />
          ))}
        </div>
      )}

      <h2>History</h2>
      {d.history.length === 0 && <p className="muted">No other workout dates yet.</p>}
      {d.history.map((h) => (
        <section className="history-session" key={`${h.date}-${h.workout_id}`}>
          <h3>{h.date} · {h.group_name} · {h.workout_name}</h3>
          {h.sets.length > 0 && (
            <SetHistoryTable
              sets={h.sets}
              date={h.date}
              unit={d.unit}
              onUpdated={async () => { await load(performedOn); }}
              onDelete={remove}
            />
          )}
          {h.photos.length > 0 && (
            <div className="photo-gallery">
              {h.photos.map((item) => (
                <MemoryPhoto key={item.id} photo={item} date={h.date} onDelete={() => removePhoto(item.id)} />
              ))}
            </div>
          )}
        </section>
      ))}
    </>
  );
}
