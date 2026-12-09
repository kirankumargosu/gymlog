import { useEffect, useState } from "react";

type Props = { id: string; caption: string; date: string; onDelete?: () => void };

export default function MemoryPhoto({ id, caption, date, onDelete }: Props) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = "";
    const token = localStorage.getItem("token");
    fetch(`/api/exercise-photos/${id}/image`, {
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
  }, [id]);

  return (
    <figure className="memory-photo">
      {src
        ? <a href={src} target="_blank" rel="noreferrer"><img src={src} alt={`Workout memory from ${date}`} /></a>
        : <div className="memory-photo-placeholder">{error || "Loading photo…"}</div>}
      <figcaption>{caption || `Workout memory · ${date}`}</figcaption>
      {onDelete && <button className="link" type="button" onClick={onDelete}>Remove photo</button>}
    </figure>
  );
}
