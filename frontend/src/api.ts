export const today = () => new Date().toLocaleDateString("en-CA"); // local YYYY-MM-DD
export const notifyWorkoutDataChanged = () => window.dispatchEvent(new Event("workout-data-changed"));

export async function uploadImage<T>(path: string, file: File): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch("/api" + path, {
    method: "POST",
    headers: {
      "Content-Type": file.type,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: file,
  });
  if (res.status === 401 && token) {
    localStorage.removeItem("token");
    location.reload();
  }
  if (!res.ok) {
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const err: unknown = await res.json();
      if (typeof err === "object" && err !== null && "detail" in err && typeof err.detail === "string") {
        throw new Error(err.detail);
      }
    }
    throw new Error(`Photo upload failed (${res.status}${res.statusText ? ` ${res.statusText}` : ""})`);
  }
  return res.json();
}

export async function api<T = unknown>(method: string, path: string, body?: unknown): Promise<T> {
  const token = localStorage.getItem("token");
  const res = await fetch("/api" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401 && token) {
    localStorage.removeItem("token");
    location.reload();
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(typeof err.detail === "string" ? err.detail : "Something went wrong, check your input");
  }
  return res.status === 204 ? (undefined as T) : res.json();
}
