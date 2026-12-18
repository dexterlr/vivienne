import { useState } from "react";
import type { StudioClipOption } from "@/lib/codexforge/social-studio/clip-binding.server";
import { cues, directionSheet, measuredCuts, readNotes, type Focus, type Note } from "./realism";
import s from "./Workbench.module.css";

function load(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return { raw, notes: readNotes(raw), error: "" };
  } catch {
    return { raw: null, notes: [], error: "Couldn’t read this browser’s notes. Existing notes are protected." };
  }
}

type Props = {
  clip: StudioClipOption; seek: (time: number) => void; getTime: () => number;
  loop: (topic: Focus) => void; looping: Focus | null; stop: () => void; ready: boolean;
};

export function ShotReview({ clip, seek, getTime, loop, looping, stop, ready }: Props) {
  const key = "vivienne.review.1." + clip.clipId + "." + clip.sha256;
  const [record, setRecord] = useState(() => load(key));
  const [text, setText] = useState("");
  const [topic, setTopic] = useState<Focus>("contact");
  const [status, setStatus] = useState("");
  const measured = measuredCuts.has(clip.sha256);
  function save() {
    if (!text.trim() || !ready || record.error || record.notes.length >= 80) return;
    try {
      if (localStorage.getItem(key) !== record.raw) {
        setRecord(load(key));
        setStatus("Another tab changed your notes. Check the updated list and save again.");
        return;
      }
      const notes: Note[] = [...record.notes, { at: getTime(), text: text.trim(), focus: topic }];
      const raw = JSON.stringify(notes);
      localStorage.setItem(key, raw);
      setRecord({ notes, raw, error: "" });
      setText("");
      setStatus("Saved in this browser for this version.");
    } catch { setStatus("Couldn’t save. Your text is still here."); }
  }
  function download() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([directionSheet(clip, record.notes)], { type: "text/plain;charset=utf-8" }));
    a.download = "shot-notes-" + clip.sha256.slice(0, 8) + ".txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  return <section className={s.stack} aria-label="Realism review">
    <div><h2>Review the details</h2>
      <p className={s.soft}>{measured ? "Loop either shot at half speed. Compare versions in the player." :
        "Pause on a detail, then loop the two seconds around it."}</p></div>
    <div className={s.tiles}>
      {(["contact","surface"] as const).map(k => <button type="button" key={k} className={s.tile} disabled={!ready}
        aria-pressed={k === looping} onClick={() => { setTopic(k); if (looping === k) stop(); else loop(k); }}>
        <span className={s.kicker}>{looping === k ? "Stop loop" : "↻  Loop"} · {measured ? k === "contact" ? "3.25 – 6.50 s" : "0 – 1.50 s" : "At playhead"}</span>
        <strong>{k === "contact" ? "Grip & weight" : measured ? "Clock & glass" : "Surface & light"}</strong>
        <span>{k === "contact" ? "Check the fingers, the lift and the shadow underneath." :
          "Check reflection, texture and wear as the camera moves."}</span>
      </button>)}
    </div>
    <div className={s.box}>
      <div className={s.spread}><h3>Shot notes</h3>
        <select aria-label="Note category" className={s.select} value={topic} onChange={e => setTopic(e.target.value === "contact" ? "contact" : "surface")}>
          <option value="contact">Grip & weight</option><option value="surface">Materials</option>
        </select>
      </div>
      <p className={s.soft}>{cues[topic]}</p>
      <textarea className={s.input} maxLength={500} aria-label="What needs to change at the playhead?" rows={2}
        placeholder={topic === "contact" ? "e.g. Keep the tool still until the thumb closes." : "e.g. Soften the reflection on the rim."}
        value={text} onFocus={stop} onChange={e => {setText(e.target.value); setStatus("");}} />
      <div className={s.inline}>
        <button className={s.primary} type="button" disabled={!ready || !text.trim() || !!record.error || record.notes.length >= 80} onClick={save}>Save at playhead</button>
        {record.notes.length > 0 && <button className={s.button} type="button" onClick={download}>Export directions</button>}
      </div>
      <small role="status" className={s.soft}>{record.error || status || (record.notes.length >= 80 ? "80 notes saved. Export a copy." : "Notes stay in this browser. The video and drafts stay unchanged.")}</small>
      {record.notes.map((n,i) => <button type="button" key={i} className={s.note} onClick={() => seek(n.at)}>
        <b>{n.at.toFixed(2)} s</b> {n.text}</button>)}
    </div>
  </section>;
}
