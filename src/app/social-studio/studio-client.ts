import { useEffect, useState } from "react";

export const studioEndpoint = "/api/codexforge/social-studio";

export class StudioRequestError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

export async function studioRequest<T>(
  url: string, method: "GET" | "POST" | "PATCH", body?: unknown, signal?: AbortSignal,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method, signal, cache: "no-store", mode: "same-origin", credentials: "same-origin",
      ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new StudioRequestError("Vivienne couldn’t reach the local studio. Try again.", 0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) {
    throw new StudioRequestError(
      typeof data?.error?.message === "string" ? data.error.message : "Vivienne couldn’t read the local studio response.",
      response.status,
    );
  }
  return data as T;
}

export function useStudioRead<T>(url?: string) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    studioRequest<T>(url, "GET", undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) { setData(result); setError(""); }
    }).catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [url, refresh]);
  return { data, error, setData, reload: () => { setError(""); setRefresh(n => n + 1); } };
}

export function productionHref(id: string) {
  return "/social-studio?production=" + encodeURIComponent(id);
}

export function libraryHref(kind: "character" | "scene", pin?: { assetId: string; version: number }) {
  const query = new URLSearchParams({ library: kind });
  if (pin) { query.set("asset", pin.assetId); query.set("version", String(pin.version)); }
  return "/social-studio?" + query.toString();
}

export function platformLabel(platform: string) {
  const labels: Record<string, string> = {
    unspecified: "Choose later", instagram: "Instagram", youtube: "YouTube", tiktok: "TikTok",
    linkedin: "LinkedIn", x: "X", facebook: "Facebook", other: "Other",
  };
  return labels[platform] ?? platform;
}
