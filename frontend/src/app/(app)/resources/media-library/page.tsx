import { redirect } from "next/navigation";

// Alias Resources Studio > Media Library ke route /media (dashboard analitik). Tautan lama tetap berlaku.
export default function Page() {
  redirect("/media");
}
