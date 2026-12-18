import type { ChatVoiceState } from "./chat-voice";
import styles from "./JarvisChatPanel.module.css";

export function ComposerVoiceButtons({ state, disabled, onDictate, onStop, onInstall }: {
  state: ChatVoiceState; disabled: boolean; onDictate: () => void; onStop: () => void; onInstall: () => void;
}) {
  const dictating = state.mode === "starting" || state.mode === "listening" || state.mode === "finishing";
  return <>
    <button type="button" className={styles.messageAction} disabled={state.installing || (!dictating && disabled)}
      aria-describedby="jarvis-chat-voice-status" onClick={dictating ? onStop : onDictate}>
      {state.mode === "finishing" ? "Cancel dictation" : dictating ? "Stop dictation" : "Dictate"}
    </button>
    {state.download && <button type="button" className={styles.messageAction} onClick={onInstall} disabled={disabled}>
      Download speech pack ({state.download})
    </button>}
    {state.mode === "reading" && <button type="button" className={styles.messageAction} onClick={onStop}>Stop reading</button>}
  </>;
}

export function ReadReplyButton({ state, id, ordinal, onRead, onStop }: {
  state: ChatVoiceState; id: string; ordinal: number; onRead: (id: string, text: string) => void; onStop: () => void;
}) {
  const reading = state.mode === "reading" && state.readingId === id;
  const label = reading ? "Stop reading" : "Read aloud";
  return <>
    <button type="button" className={styles.messageAction} aria-label={`${label} reply ${ordinal}`}
      onClick={event => {
        if (reading) { onStop(); return; }
        const reply = event.currentTarget.closest("article")?.querySelector<HTMLElement>("[data-voice-reply]");
        if (reply) onRead(id, reply.innerText);
      }}>{label}</button>
    {state.mode === "idle" && state.readingId === id && <span className={styles.messageActionStatus}>{state.message}</span>}
  </>;
}
