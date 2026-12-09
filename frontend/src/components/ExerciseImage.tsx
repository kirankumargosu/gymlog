import { useState } from "react";

export default function ExerciseImage({ src, label }: { src: string; label: string }) {
  const [bad, setBad] = useState(false);
  return bad ? <div className="ph">{label}</div> : <img src={src} alt={label} onError={() => setBad(true)} />;
}
