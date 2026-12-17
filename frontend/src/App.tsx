import { useEffect, useState } from "react";
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api } from "./api";
import { getLastTheme, getThemeLogoPath, isTheme, setTheme, Theme } from "./theme";
import { RestTimeProvider } from "./components/RestTimeContext";
import RestWidget from "./components/RestWidget";
import Auth from "./pages/Auth";
import Workout from "./pages/Workout";
import ExerciseDetail from "./pages/ExerciseDetail";
import PlanPage from "./pages/PlanPage";
import PlanFlowPage from "./pages/PlanFlowPage";
import Profile from "./pages/Profile";
import HelpPage from "./pages/HelpPage";
import HistoryPage, { ExerciseHistoryDetailPage, HistoryDetailPage } from "./pages/HistoryPage";
import ReportsPage from "./pages/ReportsPage";

type ProfileSummary = { name: string; theme: Theme; avatar_url: string | null };

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase();
}

function AppShell({ onLogout }: { onLogout: () => void }) {
  const [profile, setProfile] = useState<ProfileSummary | null>(null);
  const [profileError, setProfileError] = useState(false);
  const location = useLocation();

  useEffect(() => {
    const handleThemeChange = (event: Event) => {
      if (event instanceof CustomEvent && isTheme(event.detail)) {
        setProfile((current) => current ? { ...current, theme: event.detail } : current);
      }
    };
    window.addEventListener("gymlog:theme-change", handleThemeChange);
    api<ProfileSummary>("GET", "/profile")
      .then((summary) => {
        setProfile(summary);
        setTheme(summary.theme);
      })
      .catch(() => setProfileError(true));
    return () => window.removeEventListener("gymlog:theme-change", handleThemeChange);
  }, []);

  return (
    <>
      <header className="app-header">
        <Link className="app-brand" to="/" aria-label="Gosu Gym home">
          <img src={getThemeLogoPath(profile?.theme ?? getLastTheme())} alt="Gosu Gym" />
        </Link>
        <Link
          className="profile-avatar"
          to="/profile"
          aria-label="Profile"
          title={profile?.name || (profileError ? "Profile unavailable" : "Profile")}
        >
          {profile?.avatar_url && (
            <img
              className="profile-avatar-image"
              src={profile.avatar_url}
              alt=""
              referrerPolicy="no-referrer"
              onError={(event) => { event.currentTarget.hidden = true; }}
            />
          )}
          {profile ? initials(profile.name) : profileError ? "?" : "…"}
        </Link>
      </header>
      <main>
        <Routes>
          <Route path="/" element={<Workout />} />
          <Route path="/exercise/:id" element={<ExerciseDetail />} />
          <Route path="/plan" element={<PlanFlowPage />} />
          <Route path="/plan/classic" element={<PlanPage />} />
          <Route path="/profile" element={<Profile onLogout={onLogout} />} />
          <Route path="/help" element={<HelpPage />} />
          <Route path="/history" element={<HistoryPage />} />
          <Route path="/history/reports" element={<ReportsPage />} />
          <Route path="/history/exercises/:exerciseId" element={<ExerciseHistoryDetailPage />} />
          <Route path="/history/workouts/:workoutId" element={<HistoryDetailPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <nav className="bottom-nav" aria-label="Main navigation">
        <NavLink to="/plan" className={({ isActive }) => isActive ? "bottom-nav-item active" : "bottom-nav-item"}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 5.5v15A2.5 2.5 0 0 1 6.5 18H20M8 7h8M8 11h8" /></svg>
          <span>My Plan</span>
        </NavLink>
        <NavLink
          to="/"
          end
          className={({ isActive }) => isActive || location.pathname.startsWith("/exercise/")
            ? "bottom-nav-item active"
            : "bottom-nav-item"}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 6.5v11M3.5 9v6M17.5 6.5v11M20.5 9v6M6.5 12h11" /></svg>
          <span>Workout</span>
        </NavLink>
        <NavLink to="/history" className={({ isActive }) => isActive ? "bottom-nav-item active" : "bottom-nav-item"}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3v18h18M7 14l4-4 4 3 6-7" /><path d="M17 6h4v4" /></svg>
          <span>History</span>
        </NavLink>
      </nav>
      <RestWidget />
    </>
  );
}

export default function App() {
  const [token, setToken] = useState(localStorage.getItem("token"));

  if (!token) {
    return (
      <Auth
        onAuth={(t, isNew) => {
          sessionStorage.removeItem("sel");
          history.replaceState(null, "", isNew ? "/profile" : "/");
          localStorage.setItem("token", t);
          setToken(t);
        }}
      />
    );
  }

  const logout = () => {
    const activeTheme = document.documentElement.dataset.theme;
    setTheme(activeTheme && isTheme(activeTheme) ? activeTheme : getLastTheme());
    localStorage.removeItem("token");
    sessionStorage.removeItem("sel");
    setToken(null);
  };

  return (
    <BrowserRouter>
      <RestTimeProvider>
        <AppShell onLogout={logout} />
      </RestTimeProvider>
    </BrowserRouter>
  );
}
