import { FormEvent, useState } from "react";
import { api } from "../api";
import { getLastTheme, getThemeLogoPath } from "../theme";

export default function Auth({ onAuth }: { onAuth: (token: string, isNew: boolean) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const r = await api<{ token: string }>("POST", `/auth/${mode}`, { email, password });
      onAuth(r.token, mode === "register");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <main className="narrow">
      <img className="auth-logo" src={getThemeLogoPath(getLastTheme())} alt="Gosu Gym" />
      <form onSubmit={submit}>
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
        {error && <p className="error">{error}</p>}
        <button>{mode === "login" ? "Log in" : "Create account"}</button>
      </form>
      <p>
        <button className="link" onClick={() => setMode(mode === "login" ? "register" : "login")}>
          {mode === "login" ? "New here? Register" : "Have an account? Log in"}
        </button>
      </p>
    </main>
  );
}
