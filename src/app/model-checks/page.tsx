import Link from "@/LocalLink";
import { CodexForgeAppShell } from "@/lib/codexforge/navigation-shell/components/CodexForgeAppShell";
import { LocalModels } from "./LocalModels";
import s from "./model-checks.module.css";

export const dynamic = "force-dynamic";
export const metadata = { title: "Local models" };
export default function ModelChecks() {
  return <CodexForgeAppShell activePath="/model-checks" workspaceLabel="Local models" workspaceDescription=""
    focusMode pageChrome="minimal" contentMaxWidth="wide" showRightRail={false}>
    <div className={s.page}>
      <header>
        <p className={s.kicker}>Vivienne · Windows edition</p>
        <h1>Local models</h1>
        <p>Online accounts are off. Vivienne checks the model again before it sends your message to Ollama.</p>
      </header>
      <LocalModels />
      <footer><Link href="/">Home</Link><Link href="/ai-efficiency">AI efficiency</Link></footer>
    </div>
  </CodexForgeAppShell>;
}
