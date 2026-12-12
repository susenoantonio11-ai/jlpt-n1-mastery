import { Construction } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Halaman modul yang BELUM diimplementasikan. Sengaja tidak menampilkan UI palsu.
export function ModulePlaceholder({
  title,
  description,
  phase,
  planned,
}: {
  title: string;
  description: string;
  phase: number;
  planned: string[];
}) {
  return (
    <>
      <PageHeader title={title} description={description} actions={<Badge variant="outline">Phase {phase}</Badge>} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Construction className="size-4" /> Belum tersedia
          </CardTitle>
          <CardDescription>
            Modul ini dijadwalkan di Phase {phase} roadmap. Struktur database untuk modul ini sudah dibuat di Phase 1.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="mb-2 text-sm font-medium">Rencana fitur</p>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-sm">
            {planned.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </>
  );
}
