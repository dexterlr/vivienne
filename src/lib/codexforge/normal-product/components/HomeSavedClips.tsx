import Link from "@/LocalLink";
import library from "./HomeResumePanel.module.css";
import styles from "./ProductHomePanel.module.css";

export type HomeClipSummary = {
  id: string;
  title: string;
  projectId: string;
  renderId: string;
};

export function HomeSavedClips({ clips }: { clips: readonly HomeClipSummary[] | null }) {
  if (clips?.length === 0) return null;

  return (
    <section className={library.panel} id="saved-clips" aria-labelledby="home-saved-clips">
      <h2 id="home-saved-clips">Saved clips</h2>
      {clips === null ? (
        <div className={library.attentionError}>
          <p className={library.empty}>Couldn’t load your saved clips.</p>
          <form action="/#saved-clips" method="get">
            <button className={library.reload} type="submit">Try again</button>
          </form>
        </div>
      ) : (
        <ul className={library.list} role="list">
          {clips.map(clip => {
            const href = `/clips/${encodeURIComponent(clip.id)}`;
            const titleId = `home-clip-${clip.id}`;
            return (
              <li key={clip.id} className={styles.clipRow}>
                <div>
                  <h3 id={titleId}>{clip.title}</h3>
                  <span className={library.detail}>{clip.projectId} · {clip.renderId}</span>
                </div>
                <div className={styles.clipLinks}>
                  <Link prefetch={false} href={href} aria-describedby={titleId}>Watch clip</Link>
                  <Link prefetch={false} href={`${href}#post-draft`} aria-describedby={titleId}>Edit post draft</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
