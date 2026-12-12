"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { GrammarImportHistory, GrammarImportUploader } from "./grammar-import";

export function GrammarImportCenter() {
  const [tick, setTick] = useState(0);
  return (
    <>
      <PageHeader
        title="Import Dokumen Grammar"
        description="Upload materi grammar (PDF, DOCX, XLSX, PPTX, TXT, JPG, PNG). Pola dideteksi, diberi perkiraan level, lalu kamu review sebelum masuk library."
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/grammar">
              <ArrowLeft /> Grammar Library
            </Link>
          </Button>
        }
      />
      <Card className="mb-6 py-4">
        <CardContent className="px-4">
          <GrammarImportUploader onJobDone={() => setTick((t) => t + 1)} />
        </CardContent>
      </Card>
      <h2 className="mb-2 font-semibold">Riwayat import</h2>
      <GrammarImportHistory refreshKey={tick} />
    </>
  );
}
