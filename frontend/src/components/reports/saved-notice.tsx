import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";

export type PdfNotice =
  | { state: "saved"; place: string }
  /** The PDF could not be saved or opened. */
  | { state: "failed"; title: string; reason: string; retry: () => void };

/** After "Download PDF" in the desktop app: where the file is, or why there is none. */
export function SavedNotice({
  notice,
  onOpen,
}: {
  notice: PdfNotice;
  onOpen: () => void;
}) {
  const isSaved = notice.state === "saved";
  return (
    <Notice
      tone={isSaved ? "success" : "error"}
      className="items-center [&>svg]:mt-0"
    >
      <span className="flex flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 break-words">
          <strong>{isSaved ? "PDF saved:" : notice.title}</strong>{" "}
          {isSaved ? notice.place : notice.reason}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={isSaved ? onOpen : notice.retry}
        >
          {isSaved ? "Open PDF" : "Try again"}
        </Button>
      </span>
    </Notice>
  );
}
