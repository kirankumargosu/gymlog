import { FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../api";
import { useRestTime } from "../components/RestTimeContext";
import { isTheme, setTheme, Theme } from "../theme";

const THEME_OPTIONS: { value: Theme; colors: [string, string] }[] = [
  { value: "dark", colors: ["#1e1e1e", "#b94d5d"] },
  { value: "light", colors: ["#ffffff", "#2563eb"] },
  { value: "ocean", colors: ["#08111f", "#5eead4"] },
  { value: "forest", colors: ["#101a14", "#a3e635"] },
  { value: "ember", colors: ["#fffaf5", "#c2410c"] },
  { value: "lavender", colors: ["#faf8ff", "#7c3aed"] },
];

function ThemeSwatches({ colors }: { colors: [string, string] }) {
  return (
    <span className="theme-swatches" aria-hidden="true">
      {colors.map((color) => (
        <span key={color} style={{ backgroundColor: color }} />
      ))}
    </span>
  );
}

type P = {
  name: string;
  date_of_birth: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  goal: string;
  theme: Theme;
};
const num = (v: string) => (v === "" ? null : Number(v));

function ageFromDateOfBirth(value: string | null): number | null {
  if (!value) return null;
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return null;
  const today = new Date();
  return today.getFullYear() - year - (
    today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day) ? 1 : 0
  );
}

export default function Profile({ onLogout }: { onLogout: () => void }) {
  const [p, setP] = useState<P | null>(null);
  const [msg, setMsg] = useState("");
  const [appearanceError, setAppearanceError] = useState("");
  const [appearanceSaving, setAppearanceSaving] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const themePickerRef = useRef<HTMLDivElement>(null);
  const themeTriggerRef = useRef<HTMLButtonElement>(null);
  const {
    automaticRestTimer,
    loadPreviousData,
    settingsReady,
    settingsSaving,
    settingsError,
    setAutomaticRestTimer,
    setLoadPreviousData,
  } = useRestTime();

  useEffect(() => {
    api<P>("GET", "/profile").then((profile) => {
      setP(profile);
      setTheme(profile.theme);
    });
  }, []);

  useEffect(() => {
    if (!appearanceOpen) return;
    const closeOnOutsideClick = (event: PointerEvent) => {
      if (event.target instanceof Node && !themePickerRef.current?.contains(event.target)) {
        setAppearanceOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAppearanceOpen(false);
        themeTriggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [appearanceOpen]);

  async function save(e: FormEvent) {
    e.preventDefault();
    try {
      await api("PUT", "/profile", p);
      setMsg("Saved");
    } catch (err) {
      setMsg((err as Error).message);
    }
  }

  async function changeTheme(value: string) {
    if (!p || !isTheme(value)) return;
    const previousTheme = p.theme;
    setP({ ...p, theme: value });
    setTheme(value);
    setAppearanceSaving(true);
    setAppearanceError("");
    try {
      await api("PUT", "/profile/theme", { theme: value });
    } catch (err) {
      setP((profile) => profile ? { ...profile, theme: previousTheme } : profile);
      setTheme(previousTheme);
      setAppearanceError((err as Error).message);
    } finally {
      setAppearanceSaving(false);
    }
  }

  if (!p) return <p>Loading…</p>;
  const selectedTheme = THEME_OPTIONS.find((option) => option.value === p.theme) ?? THEME_OPTIONS[0];
  const age = ageFromDateOfBirth(p.date_of_birth);
  const today = new Date();
  const maxDate = new Date(today.getTime() - today.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  return (
    <>
      <h1>Personal details</h1>
      <form onSubmit={save}>
        <label>Name<input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></label>
        {/* <div className="profile-form-row profile-form-row--birth"> */}
          <label>Date of Birth<input type="date" value={p.date_of_birth ?? ""} max={maxDate} onChange={(e) => setP({ ...p, date_of_birth: e.target.value || null })} /></label>
          {/* <label>Age<input type="number" value={age ?? ""} readOnly /></label> */}
        {/* </div> */}
        <div className="profile-form-row">
          <label>Height (cm)<input type="number" value={p.height_cm ?? ""} onChange={(e) => setP({ ...p, height_cm: num(e.target.value) })} /></label>
          <label>Body weight (kg)<input type="number" step="0.1" value={p.weight_kg ?? ""} onChange={(e) => setP({ ...p, weight_kg: num(e.target.value) })} /></label>
        </div>
        <label>Goal<input value={p.goal} onChange={(e) => setP({ ...p, goal: e.target.value })} /></label>
        <button>Save</button>
        {msg && <p className="muted">{msg}</p>}
      </form>
      <h2>Preferences</h2>
      <div className="preferences-list">
        <div className="preference-row">
          <span className="preference-row__title">Appearance</span>
          <div className="theme-picker" ref={themePickerRef}>
            <button
              ref={themeTriggerRef}
              type="button"
              className="theme-picker__trigger"
              aria-expanded={appearanceOpen}
              aria-controls="theme-picker-options"
              aria-label={`Theme: ${selectedTheme.value}`}
              disabled={appearanceSaving}
              onClick={() => setAppearanceOpen((open) => !open)}
            >
              <span className="theme-picker__choice">
                <span>{selectedTheme.value[0].toLocaleUpperCase() + selectedTheme.value.slice(1)}</span>
                <span aria-hidden="true">-</span>
                <ThemeSwatches colors={selectedTheme.colors} />
              </span>
              <span className="theme-picker__chevron" aria-hidden="true">⌄</span>
            </button>
            {appearanceOpen && (
              <div id="theme-picker-options" className="theme-picker__options" role="group" aria-label="Choose a theme">
                {THEME_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="theme-picker__option"
                    aria-pressed={p.theme === option.value}
                    disabled={appearanceSaving}
                    onClick={() => {
                      setAppearanceOpen(false);
                      void changeTheme(option.value);
                    }}
                  >
                    <span className="theme-picker__choice">
                      <span>{option.value[0].toLocaleUpperCase() + option.value.slice(1)}</span>
                      <span aria-hidden="true">-</span>
                      <ThemeSwatches colors={option.colors} />
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        {appearanceError && <p className="error" role="alert">{appearanceError}</p>}
        <div className="preference-row">
          <span className="preference-row__title">Auto Timer</span>
          <label className="check preference-row__timer">
            <input
              type="checkbox"
              checked={automaticRestTimer}
              disabled={!settingsReady || settingsSaving}
              onChange={(e) => { void setAutomaticRestTimer(e.target.checked); }}
            />
            {/* Auto Timer */}
          </label>
        </div>
        <div className="preference-row">
          <span className="preference-row__title">Load Previous data</span>
          <label className="check preference-row__timer">
            <input
              type="checkbox"
              checked={loadPreviousData}
              disabled={!settingsReady || settingsSaving}
              onChange={(e) => { void setLoadPreviousData(e.target.checked); }}
            />
            {/* Load Previous Data */}
          </label>
        </div>
      </div>
      {settingsError && <p className="error">{settingsError}</p>}
      <h2>Help &amp; Guide</h2>
      <p><Link to="/help">Open the help and guide</Link></p>
      <h2>Account</h2>
      <button className="secondary" onClick={onLogout}>Log out</button>
    </>
  );
}
