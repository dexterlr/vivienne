import { profileIdPattern, reviewIdPattern } from "./expert-review";

export type TeacherSource = Readonly<{
  teacherProvider?: "chatgpt" | "anthropic";
  teacherReceiptId?: string;
}>;

const decisionFields = ["route", "reason", "answer", "guidance", "teacherModel", "inputTokens", "outputTokens"];

export function isAnthropicTeacherProfile(profileId: string): boolean {
  return /^anthropic-[a-f0-9]{32}$/.test(profileId);
}

/** Old saved decisions predate provider attribution. New receipts always carry both fields. */
export function readDecisionTeacherSource(value: Record<string, unknown>): TeacherSource | null {
  if (!decisionFields.every(key => Object.hasOwn(value, key))) return null;
  const count = Object.keys(value).length;
  if (count === decisionFields.length) return {};
  const { teacherProvider, teacherReceiptId } = value;
  if (count !== decisionFields.length + 2 || value.route !== "teacher" ||
      (teacherProvider !== "chatgpt" && teacherProvider !== "anthropic") || typeof teacherReceiptId !== "string") return null;
  const [profileId, reviewId, extra] = teacherReceiptId.split("/");
  if (extra !== undefined || !profileIdPattern.test(profileId) || !reviewIdPattern.test(reviewId ?? "") ||
      (teacherProvider === "anthropic") !== isAnthropicTeacherProfile(profileId)) return null;
  return { teacherProvider, teacherReceiptId };
}
