import type { ProductionSummary } from "../social-studio/production-types";
import type { CreatorProjectStatus } from "../creator/creator-types";
import { stages, type Summary as DirectorPlanSummary } from "../creative-director/plan";
import { directorReviewPath } from "../creative-director/review-link";
import { createHash } from "node:crypto";
import { codingTrialLinks } from "../jarvis-chat/jarvis-coding-trial";
import type { HomeAttentionItem } from "./home-resume";
import { workNoteSentenceAnchor, type WorkNoteAction } from "../work-assistant/work-note-actions";

const zone = "Europe/London";
const calendarDay = new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
const headingDay = new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long" });
const dueLabel = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });
const plannedTime = new Intl.DateTimeFormat("en-GB", { timeZone: zone, day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export type HomeNoteTask = { title: string; due: string; href: string; revision?: number };
export type HomeNoteTasks = { items: HomeNoteTask[]; partial: boolean };
type TodayLink = { title: string; detail: string; href: string };
const priority = { overdue: 0, blocked: 1, dueToday: 2, reviewSchedule: 3, soon: 4, review: 5, resume: 6, later: 7 } as const;
export type TodaySuggestion = TodayLink & {
  id: string; version: string; action: string; rank: number; sortKey: string; upcoming?: string; warning?: boolean;
};
function digest(parts: readonly unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

function suggestion(row: TodayLink, action: string, rank: number, sortKey: string, revision?: string | number,
  options: Pick<TodaySuggestion, "upcoming" | "warning"> & { identity?: string } = {}): TodaySuggestion {
  const { identity = row.href, ...signals } = options;
  return { ...row, action, rank, sortKey, ...signals, id: digest([identity]),
    version: digest([row.title, row.detail, action, rank, revision, signals.upcoming]) };
}

const reviewActions = {
  failed: ["Open failed check", "The saved file check failed."],
  blocked: ["Inspect blocked check", "The saved file check could not run."],
  proposed: ["Review proposal", "This change is waiting for your approval."],
  approved: ["Inspect approved change", "The change is approved and still awaits application."],
  applying: ["Inspect pending change", "The saved change is still marked as applying."],
  applied: ["Open validation", "The change was applied and still needs a file check."],
} as const;

export function rankedHomeSuggestions(today: HomeToday, attention: readonly HomeAttentionItem[] | null) {
  const rows = [...today.suggestions];
  for (const item of attention ?? []) {
    const links = codingTrialLinks({ conversationId: item.conversationId, turnId: item.proposalId });
    const warning = item.kind === "failed" || item.kind === "blocked";
    const [action, reason] = reviewActions[item.kind];
    rows.push(suggestion({ title: item.conversationTitle, detail: reason + " " + item.filePath,
      href: warning || item.kind === "applied" ? links.validation : links.review }, action,
      warning ? priority.blocked : priority.review, "", item.kind, { warning }));
  }
  return rows.sort((a, b) => a.rank - b.rank || a.sortKey.localeCompare(b.sortKey) || a.href.localeCompare(b.href));
}

export type HomeWebsite = { id: string; title: string; status: CreatorProjectStatus; updatedAt: string };
export type HomeToday = {
  day: string;
  checkedAt?: string;
  approvals?: { count: number; partial: boolean; links: TodayLink[] };
  suggestions: TodaySuggestion[];
  dayLabel: string;
  due: TodayLink[];
  projects: TodayLink[];
  missing: { notes: boolean; social: boolean; websites: boolean; director?: boolean };
};

export function homeNoteTasks(actions: readonly WorkNoteAction[], note: {
  turnId: string; messageId: string; messageTextDigest: string;
}, conversationId: string): HomeNoteTask[] {
  return actions.flatMap(({ status, source, text, dueDate, revision }) => {
    if (status !== "open" || !dueDate || source.conversationId !== conversationId ||
        source.turnId !== note.turnId || source.messageId !== note.messageId ||
        source.messageTextDigest !== note.messageTextDigest) return [];
    return [{ title: text, due: dueDate, revision, href: `/work-assistant?conversation=${encodeURIComponent(conversationId)}#${workNoteSentenceAnchor(source.sentenceOrdinal)}` }];
  });
}

type SavedProduction = Pick<ProductionSummary, "id" | "title" | "status" | "updatedAt" | "plannedAt" | "scheduleNeedsReview" | "clipAvailability">;
function projectDetail(project: SavedProduction) {
  if (project.scheduleNeedsReview) return "Review the saved schedule";
  if (project.clipAvailability === "unavailable") return "Check the linked clip";
  switch (project.status) {
    case "ready_to_review": return "Ready for review";
    case "in_production": return "In production";
    case "planned": return "Continue brief";
    case "scheduled_locally": return "Scheduled locally";
    default: return "";
  }
}

export function buildHomeToday(
  notes: HomeNoteTasks | undefined, productions: readonly SavedProduction[] | null, websites: readonly HomeWebsite[] | null,
  now: Date, directorPlans: readonly DirectorPlanSummary[] | null = null,
): HomeToday {
  const today = calendarDay.format(now);
  // Compare calendar days across the London clock changes. Saved note deadlines have no time of day.
  const soonThrough = new Date(Date.parse(today) + 2 * 86_400_000).toISOString().slice(0, 10);
  const due: (TodayLink & { day: string })[] = [];
  const suggestions: TodaySuggestion[] = [];
  for (const task of notes?.items ?? []) {
    const overdue = task.due < today;
    const dueToday = task.due === today;
    const near = task.due > today && task.due <= soonThrough;
    const date = dueLabel.format(new Date(task.due + "T12:00:00Z"));
    const row = { title: task.title, href: task.href, detail: dueToday ? "Due today · Saved note" :
      `${overdue ? "Overdue" : "Due"} · ${date} · Saved note` };
    if (task.due <= today) due.push({ ...row, day: task.due });
    const reason = overdue ? `This open note action was due on ${date}.` :
      dueToday ? "This open note action is due today." : `The saved note sets a deadline of ${date}.`;
    suggestions.push(suggestion({ ...row, detail: reason }, "Open note action",
      overdue ? priority.overdue : dueToday ? priority.dueToday : near ? priority.soon : priority.later,
      task.due, task.revision, { upcoming: overdue ? undefined : task.due, warning: near }));
  }
  const projects = (productions ?? []).filter(project => project.status !== "manually_posted").flatMap(project => {
    const href = "/social-studio?production=" + encodeURIComponent(project.id);
    const detail = projectDetail(project) + " · Social Studio";
    const warning = project.scheduleNeedsReview || project.clipAvailability === "unavailable";
    const needsReview = warning || project.status === "ready_to_review";
    if (project.status === "scheduled_locally" && !warning && project.plannedAt && Number.isFinite(Date.parse(project.plannedAt))) {
      const instant = new Date(project.plannedAt);
      const day = calendarDay.format(instant);
      const elapsed = instant <= now;
      const near = day <= soonThrough;
      const date = plannedTime.format(instant);
      // Within a local day, use the absolute instant to order both occurrences of a time at the autumn clock change.
      const order = day + "/" + instant.toISOString();
      suggestions.push(suggestion({ title: project.title, href, detail: elapsed ?
        `The planned time (${date}) has passed. Posting is still unconfirmed.` :
        `The post is scheduled locally for ${date}, London time.` }, "Open planned post",
        elapsed || day === today ? priority.dueToday : near ? priority.soon : priority.later, order, project.updatedAt,
        { upcoming: elapsed ? undefined : order, warning: elapsed || near }));
      if (day <= today) {
        due.push({ href, day, title: project.title, detail: `${day < today ? "Past planned date" : "Planned today"} · ${plannedTime.format(instant)} · Check post status` });
        return [];
      }
    } else {
      suggestions.push(suggestion({ title: project.title, href, detail }, "Open production",
        warning ? priority.reviewSchedule : needsReview ? priority.review : priority.resume, "", project.updatedAt, { warning }));
    }
    return [{ title: project.title, detail, href, needsReview, updatedAt: project.updatedAt }];
  });
  for (const project of websites ?? []) {
    if (["ready", "preview_available", "exported", "stopped", "canceled"].includes(project.status)) continue;
    const needsReview = project.status.startsWith("awaiting_") || ["failed", "rejected_output"].includes(project.status);
    const status = project.status.replaceAll("_", " ");
    const row = { title: project.title, detail: status[0].toUpperCase() + status.slice(1) + " · Website Creator",
      href: "/jarvis-websites?project=" + encodeURIComponent(project.id) };
    projects.push({ ...row, updatedAt: project.updatedAt, needsReview });
    const warning = project.status === "failed" || project.status === "rejected_output";
    suggestions.push(suggestion(row, "Open website project", warning ? priority.blocked : needsReview ? priority.review : priority.resume,
      "", project.updatedAt, { warning }));
  }
  for (const plan of directorPlans ?? []) {
    if (plan.approved === stages.length) continue;
    const row = {
      title: plan.title,
      detail: `Creative Director · ${plan.approved} of ${stages.length} stages approved · Revision ${plan.revision}`,
      href: directorReviewPath(plan),
    };
    projects.push({ ...row, updatedAt: plan.updated, needsReview: false });
    suggestions.push(suggestion(row, "Continue creative plan", priority.resume, "", plan.revision, { identity: "creative-director:" + plan.id }));
  }
  projects.sort((a, b) => Number(b.needsReview) - Number(a.needsReview) || b.updatedAt.localeCompare(a.updatedAt) || a.href.localeCompare(b.href));
  due.sort((a, b) => a.day.localeCompare(b.day) || a.title.localeCompare(b.title, "en-GB") || a.href.localeCompare(b.href));
  return {
    day: today, dayLabel: headingDay.format(now), checkedAt: now.toISOString(), suggestions,
    missing: { notes: notes?.partial ?? true, social: productions === null, websites: websites === null, director: directorPlans === null },
    due: due.map(({ title, detail, href }) => ({ title, detail, href })),
    projects: projects.map(({ title, detail, href }) => ({ title, detail, href })),
  };
}
