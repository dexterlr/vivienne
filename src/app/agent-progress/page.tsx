import type { Metadata } from "next";
import SpecialistProgressPage from "./page-client";

export const metadata: Metadata = {
  title: "Specialist progress",
  description: "Track local specialist planning episodes and the verified project checks that informed them.",
};

export default function Page() {
  return <SpecialistProgressPage />;
}
