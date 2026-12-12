import type { Metadata } from "next";
import { Suspense } from "react";
import { MediaLibrary } from "@/components/media/media-library";

export const metadata: Metadata = { title: "Media Library" };

export default function Page() {
  return (
    <Suspense>
      <MediaLibrary />
    </Suspense>
  );
}
