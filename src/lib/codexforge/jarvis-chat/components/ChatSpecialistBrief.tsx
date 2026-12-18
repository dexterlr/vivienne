import { useEffect, useRef, useState } from "react";
import { requestProgress } from "@/app/agent-progress/progress-request";
import { NewTeam, SavedTeam } from "@/app/agent-progress/team-panel";
import type { AgentProgress } from "@/lib/codexforge/agents/runtime/agent-progress";
import type { TeamCommand } from "@/lib/codexforge/agents/runtime/team-workflow";
import { specialistWorkflowId } from "../jarvis-specialist-brief";
import styles from "@/app/agent-progress/progress.module.css";

type Props = { conversationId: string; turnId: string; message: string; latest: boolean; disabled: boolean };

export function ChatSpecialistBrief({ conversationId, turnId, message, latest, disabled }: Props) {
  const id = specialistWorkflowId(conversationId, turnId);
  const [open, setOpen] = useState(latest);
  const [progress, setProgress] = useState<AgentProgress | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const sending = useRef(false);
  const team = progress?.teams.find(t => t.id === id);

  // Reopen only this turn. Loading a preview must never create work.
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    requestProgress({ signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setProgress(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("I couldn’t read this project’s verified results. No work was started by this preview.");
    });
    return () => controller.abort();
  }, [open, refresh]);

  async function send(command: TeamCommand) {
    if (disabled || sending.current || command.id !== id) return false;
    sending.current = true;
    setSaving(true);
    try {
      const snapshot = await requestProgress(command);
      const saved = snapshot.teams.find(t => t.id === id);
      if (!saved || (command.action === "team_start"
        ? !saved.steps.length || saved.sourceRevision !== command.revision ||
          saved.order[0] !== (command.lead ?? command.expectedLead) || saved.goal !== command.goal
        : saved.revision !== command.expectedRevision + 1)) throw new Error("Unconfirmed workflow");
      setProgress(snapshot);
      return true;
    } catch {
      setProgress(null);
      setError("I couldn’t confirm that change. The check or assignment may have changed. Reload to see what was saved before trying again.");
      return false;
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return <section className={styles.page} aria-label="Local specialist plan" aria-busy={saving}>
    {!open ? <button type="button" onClick={() => setOpen(true)}>Open specialist plan</button>
      : error ? <><p role="alert">{error}</p>
        <button type="button" onClick={() => { setError(""); setRefresh(n => n + 1); }}>Reload specialist plan</button></>
      : !progress ? <p role="status">Checking verified specialist results…</p>
      : team ? <SavedTeam key={team.revision} team={team} progress={progress} saving={saving || disabled}
          send={send} destination="/agent-progress" />
      : <NewTeam brief={{ id, message }} progress={progress} saving={saving || disabled} send={send} />}
    {open && !saving && <button type="button" onClick={() => {
      setOpen(false);
      setProgress(null);
      setError("");
    }}>{team ? "Close specialist plan" : "Not now"}</button>}
  </section>;
}
