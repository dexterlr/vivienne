export type LocalStatus = { name: string; status: "running" | "installed" | "connected" | "offline" | "unknown"; detail: string };
export type OnlineStatus = { name: string; status: "connected" | "configured" | "disconnected" | "unknown"; detail: string };
export type HomeAiStatus = { ok: true; local: LocalStatus[]; online: OnlineStatus[]; checkedAt: string };
