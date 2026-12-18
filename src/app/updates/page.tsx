import Link from "@/LocalLink";
import styles from "./updates.module.css";

export const metadata = { title: "Update Vivienne" };


export default function Updates() {
  const edition = process.env.VIVIENNE_DESKTOP_VERSION;
  return <main className={styles.page}>
    <Link href="/" prefetch={false}>← Vivienne Home</Link>
    <section>
      <span className={styles.label}>Windows · {edition ? "Local edition " + edition : "Development workspace"}</span>
      <h1>Update <span>Vivienne</span></h1>
      <p>Updates are manual. Vivienne never needs to send your files or a list of your installed models to check for a download.</p>
      <p>This is a source preview. No installer is available from this page.</p>
      <ol>
        <li>Use only the project’s official release page. Check the installer’s SHA-256 and Windows signature.</li>
        <li>Save your work and close Vivienne before updating.</li>
        <li>Run VivienneSetup.exe under the same Windows account.</li>
      </ol>
      <aside><h2>What leaves this PC?</h2>
        <p>GitHub receives normal connection details when you follow a link. Setup downloads software from the npm registry and optional models from Ollama. You can skip the models.</p>
        <p>There is no request for your inbox, chat history or account details during setup. Never attach private files or logs to a public issue.</p>
      </aside>
    </section>
  </main>;
}
