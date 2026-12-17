import { FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../api";
import { getLastTheme, getThemeLogoPath } from "../theme";

type GoogleCredentialResponse = { credential: string };
type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: GoogleCredentialResponse) => void;
      }) => void;
      renderButton: (element: HTMLElement, options: { theme: string; size: string; width: number }) => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

export default function Auth({ onAuth }: { onAuth: (token: string, isNew: boolean) => void }) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const googleButton = useRef<HTMLDivElement>(null);
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

  useEffect(() => {
    if (!googleClientId || !googleButton.current) return;

    const renderGoogleButton = () => {
      window.google?.accounts.id.initialize({
        client_id: googleClientId,
        callback: async ({ credential }) => {
          setError("");
          try {
            const result = await api<{ token: string; is_new: boolean }>(
              "POST",
              "/auth/google",
              { credential },
            );
            onAuth(result.token, result.is_new);
          } catch (err) {
            setError((err as Error).message);
          }
        },
      });
      if (googleButton.current && window.google) {
        window.google.accounts.id.renderButton(googleButton.current, {
          theme: "outline",
          size: "large",
          width: googleButton.current.clientWidth,
        });
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (window.google) {
      renderGoogleButton();
    } else if (existingScript) {
      existingScript.addEventListener("load", renderGoogleButton, { once: true });
    } else {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = renderGoogleButton;
      script.onerror = () => setError("Could not load Google sign-in");
      document.head.appendChild(script);
    }
  }, [googleClientId, onAuth]);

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
      {googleClientId && (
        <>
          
          <div className="google-signin" ref={googleButton} />
          <p className="auth-divider">or continue with</p>
        </>
      )}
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
