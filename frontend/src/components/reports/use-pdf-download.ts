import { useState } from "react";
import type { PdfNotice } from "@/components/reports/saved-notice";
import { errorText, openSaved } from "@/lib/desktop";
import { placeText, saveFiles, type NewFile } from "@/lib/save-files";

/** What a "Download PDF" button does, and what `SavedNotice` says afterwards. */
export function usePdfDownload(make: () => Promise<NewFile>) {
  const [isSaving, setIsSaving] = useState(false);
  const [notice, setNotice] = useState<PdfNotice | null>(null);

  const download = async () => {
    setIsSaving(true);
    setNotice(null);
    try {
      const result = await saveFiles([await make()]);
      if (result.state === "saved")
        setNotice({ state: "saved", place: placeText(result, 1) });
    } catch (e) {
      setNotice({
        state: "failed",
        title: "The PDF was not saved.",
        reason: errorText(e),
        retry: () => void download(),
      });
    } finally {
      setIsSaving(false);
    }
  };

  const open = (): Promise<void> =>
    openSaved().catch((e: unknown) =>
      setNotice({
        state: "failed",
        title: "The PDF did not open.",
        reason: errorText(e),
        retry: () => void open(),
      })
    );

  return { isSaving, notice, download, open };
}
