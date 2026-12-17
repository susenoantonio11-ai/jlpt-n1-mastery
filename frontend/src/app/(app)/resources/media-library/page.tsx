import { redirect } from "next/navigation";

// Alias Resources Studio > Media Library ke route lama /media (tautan lama tetap berlaku).
export default function Page() {
  redirect("/media");
}
