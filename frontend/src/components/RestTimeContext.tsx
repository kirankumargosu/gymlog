import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api } from "../api";

type Settings = {
  unit: "kg" | "lb";
  auto_advance: boolean;
  automatic_rest_timer: boolean;
  load_previous_data: boolean;
};

type RestTimeContextValue = {
  startedAt: number | null;
  automaticRestTimer: boolean;
  loadPreviousData: boolean;
  settingsReady: boolean;
  settingsSaving: boolean;
  settingsError: string;
  getElapsedRestSeconds: () => number | null;
  startRestTimer: () => void;
  pauseRestTimer: () => void;
  resetRestTimer: () => void;
  restartRestTimer: () => void;
  setAutomaticRestTimer: (enabled: boolean) => Promise<void>;
  setLoadPreviousData: (enabled: boolean) => Promise<void>;
};

const RestTimeContext = createContext<RestTimeContextValue | null>(null);

export function RestTimeProvider({ children }: { children: ReactNode }) {
  const [timer, setTimer] = useState<{ startedAt: number | null; elapsedBeforeStartMs: number | null }>({
    startedAt: null,
    elapsedBeforeStartMs: null,
  });
  const [settings, setSettings] = useState<Settings | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const { startedAt, elapsedBeforeStartMs } = timer;

  useEffect(() => {
    api<Settings>("GET", "/settings")
      .then(setSettings)
      .catch((error: Error) => setSettingsError(error.message));
  }, []);

  const getElapsedRestSeconds = useCallback(
    () => {
      if (startedAt === null && elapsedBeforeStartMs === null) return null;
      const elapsedMs = (elapsedBeforeStartMs ?? 0) + (startedAt === null ? 0 : Date.now() - startedAt);
      return Math.floor(elapsedMs / 1000);
    },
    [startedAt, elapsedBeforeStartMs],
  );
  const startRestTimer = useCallback(() => setTimer((current) => current.startedAt === null
    ? { ...current, startedAt: Date.now(), elapsedBeforeStartMs: current.elapsedBeforeStartMs ?? 0 }
    : current), []);
  const pauseRestTimer = useCallback(() => setTimer((current) => current.startedAt === null
    ? current
    : {
      startedAt: null,
      elapsedBeforeStartMs: (current.elapsedBeforeStartMs ?? 0) + Date.now() - current.startedAt,
    }), []);
  const resetRestTimer = useCallback(() => setTimer({ startedAt: null, elapsedBeforeStartMs: null }), []);
  const restartRestTimer = useCallback(() => setTimer({ startedAt: Date.now(), elapsedBeforeStartMs: 0 }), []);
  const saveBooleanSetting = useCallback(async (
    key: "automatic_rest_timer" | "load_previous_data",
    enabled: boolean,
  ) => {
    if (!settings) {
      setSettingsError("Settings are not ready yet.");
      return;
    }
    setSettingsSaving(true);
    setSettingsError("");
    try {
      await api("PUT", "/settings", { [key]: enabled });
      setSettings((current) => current ? { ...current, [key]: enabled } : current);
    } catch (error) {
      setSettingsError((error as Error).message);
    } finally {
      setSettingsSaving(false);
    }
  }, [settings]);
  const setAutomaticRestTimer = useCallback(
    (enabled: boolean) => saveBooleanSetting("automatic_rest_timer", enabled),
    [saveBooleanSetting],
  );
  const setLoadPreviousData = useCallback(
    (enabled: boolean) => saveBooleanSetting("load_previous_data", enabled),
    [saveBooleanSetting],
  );

  const value = useMemo(() => ({
    startedAt,
    automaticRestTimer: settings?.automatic_rest_timer ?? false,
    loadPreviousData: settings?.load_previous_data ?? false,
    settingsReady: settings !== null,
    settingsSaving,
    settingsError,
    getElapsedRestSeconds,
    startRestTimer,
    pauseRestTimer,
    resetRestTimer,
    restartRestTimer,
    setAutomaticRestTimer,
    setLoadPreviousData,
  }), [
    startedAt,
    settings,
    settingsSaving,
    settingsError,
    getElapsedRestSeconds,
    startRestTimer,
    pauseRestTimer,
    resetRestTimer,
    restartRestTimer,
    setAutomaticRestTimer,
    setLoadPreviousData,
  ]);

  return <RestTimeContext.Provider value={value}>{children}</RestTimeContext.Provider>;
}

export function useRestTime() {
  const context = useContext(RestTimeContext);
  if (!context) throw new Error("useRestTime must be used within a RestTimeProvider");
  return context;
}

export function formatRestTime(seconds: number) {
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  return minutes > 0
    ? `${minutes}m ${remainingSeconds}s`
    : `${remainingSeconds}s`;
}
