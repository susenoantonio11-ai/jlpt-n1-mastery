import { redirect } from "next/navigation";

/** Editor Choukai adalah alat admin Content Studio. Rute lama diarahkan ke lokasi barunya. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/resources/content-studio/choukai/${encodeURIComponent(id)}/studio`);
}
