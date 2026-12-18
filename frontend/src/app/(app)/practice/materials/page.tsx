import { redirect } from "next/navigation";

// Learning Materials sekarang menyatu di dashboard Learning Center (/practice). Tautan lama tetap berfungsi:
// level dan kategori dibawa ke Learning Setup. Halaman materi (/practice/materials/[id]) tetap ada.
export default async function Page({ searchParams }: PageProps<"/practice/materials">) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const key of ["level", "cats", "mode", "count"]) {
    const v = sp[key];
    if (typeof v === "string" && v) q.set(key, v);
  }
  redirect(q.size ? `/practice?${q}` : "/practice");
}
