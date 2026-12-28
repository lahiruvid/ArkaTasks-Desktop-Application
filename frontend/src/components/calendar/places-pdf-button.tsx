import { FileDown } from "lucide-react";
import { SavedNotice } from "@/components/reports/saved-notice";
import { usePdfDownload } from "@/components/reports/use-pdf-download";
import { Button } from "@/components/ui/button";
import type { PlacesReport } from "@/lib/places-report";
import { reporting } from "@/lib/report-problem";

/**
 * The places from Krossbooking on one day as a PDF for the phone. Stands in a row that wraps:
 * what happened to the file is on a line of its own below.
 */
export function PlacesPdfButton({
  hasPlaces,
  makeReport,
}: {
  hasPlaces: boolean;
  makeReport: () => PlacesReport;
}) {
  const { isSaving, notice, download, open } = usePdfDownload(() =>
    // The code for PDFs is only loaded when somebody wants one.
    reporting("pdf", "PDF not made", async () =>
      (await import("@/lib/places-pdf")).placesPdf(makeReport())
    )
  );
  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="gap-1.5 md:ml-auto"
        disabled={!hasPlaces || isSaving}
        title={
          hasPlaces
            ? "All places from Krossbooking on this day, by hotel"
            : "No places from Krossbooking on this day"
        }
        onClick={() => void download()}
      >
        <FileDown className="h-4 w-4" aria-hidden />
        Places PDF
      </Button>
      {notice ? (
        <div className="basis-full">
          <SavedNotice notice={notice} onOpen={() => void open()} />
        </div>
      ) : null}
    </>
  );
}
