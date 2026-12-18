/** Browser-safe contract for GET and POST /api/codexforge/chatgpt/brain-policy. */
export const DEFAULT_TEACHER_DAILY_LIMIT = 3;
export const MIN_TEACHER_DAILY_LIMIT = 1;
export const MAX_TEACHER_DAILY_LIMIT = 10;

export type BrainTeacherProvider = "chatgpt" | "anthropic";
type TeacherRegistration = Readonly<{ profileId: string | null; available: boolean }>;

export type BrainTeacherPolicy = Readonly<{
  teacherProvider: BrainTeacherProvider;
  providers: Readonly<{
    chatgpt: TeacherRegistration;
    anthropic: TeacherRegistration & Readonly<{ model: string | null }>;
  }>;
  profileId: string | null;
  available: boolean;
  enabled: boolean;
  dailyLimit: number;
  dayUtc: string;
  /** Includes failed and unconfirmed attempts. Switching the setting off does not clear usage. */
  usedToday: number;
  remainingToday: number;
  latestAttempt: Readonly<{
    startedAt: string;
    status: "pending" | "completed" | "failed" | "uncertain";
    inputTokens: number | null;
    outputTokens: number | null;
  }> | null;
}>;

/** Send the profile shown by GET. Omitting dailyLimit keeps the existing allowance. */
export type BrainTeacherPolicyUpdate = Readonly<{
  /** Selecting another provider requires enabled:false before it can be enabled. */
  teacherProvider?: BrainTeacherProvider;
  profileId: string | null;
  enabled: boolean;
  dailyLimit?: number;
}>;

export type BrainTeacherPolicyResponse =
  | { ok: true; policy: BrainTeacherPolicy }
  | { ok: false; error: { code: string; message: string } };

/** already_completed includes the original result and profileId. An uncertain outcome
 * can include a disconnect or revoked consent after dispatch; usage may be unknown. */
export type BrainTeacherReason =
  | "completed" | "already_completed" | "disabled" | "disconnected" | "account_changed"
  | "daily_limit" | "provider_limit" | "pending" | "failed" | "uncertain" | "unavailable" | "invalid_turn";
