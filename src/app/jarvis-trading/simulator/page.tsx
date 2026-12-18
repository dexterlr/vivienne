import type { Metadata } from "next";
import { OfflineSimulator } from "./OfflineSimulator";

export const metadata: Metadata = {
  title: "Offline trading simulator",
  description: "Open and close virtual positions at deterministic sample prices.",
};

export default function SimulatorPage() {
  return <OfflineSimulator />;
}
