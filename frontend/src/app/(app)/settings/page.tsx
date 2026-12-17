import type { Metadata } from "next";
import { SettingsForm } from "@/components/common/settings-form";

export const metadata: Metadata = { title: "Setting" };

export default function SettingsPage() {
  return <SettingsForm />;
}
