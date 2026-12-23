/**
 * Gives the owner the files that the app has made: reports and backups. A browser downloads
 * them. The desktop window has no downloads, so there Windows asks where to save them.
 */

import { isDesktopApp, saveFilesWithDialog } from "@/lib/desktop";

export type FileKind = "pdf" | "json";

export type NewFile = {
  /** Without extension */
  name: string;
  kind: FileKind;
  content: Blob;
};

export type SaveResult =
  /** Desktop app. `file` is null when there are several files in the folder. */
  | { state: "saved"; file: string | null; folder: string }
  | { state: "downloaded" }
  | { state: "cancelled" };

/** Browsers drop a download that starts right after another one. */
const BETWEEN_DOWNLOADS_MS = 350;
/** As long as a browser may need the address of a download. */
const KEEP_ADDRESS_MS = 40_000;

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

function download({ name, kind, content }: NewFile) {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name}.${kind}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), KEEP_ADDRESS_MS);
}

async function toBase64(content: Blob): Promise<string> {
  const bytes = new Uint8Array(await content.arrayBuffer());
  const parts: string[] = [];
  // In pieces: a function takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000)
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(""));
}

/** Fails with a sentence for the owner when a file could not be written. */
export async function saveFiles(files: NewFile[]): Promise<SaveResult> {
  if (!isDesktopApp()) {
    for (const [i, file] of files.entries()) {
      if (i > 0) await wait(BETWEEN_DOWNLOADS_MS);
      download(file);
    }
    return { state: "downloaded" };
  }
  const saved = await saveFilesWithDialog(
    await Promise.all(
      files.map(async ({ name, kind, content }) => ({
        name,
        kind,
        content: await toBase64(content),
      }))
    )
  );
  return saved ? { state: "saved", ...saved } : { state: "cancelled" };
}

/** "Report.pdf, in Documents" or "5 files, in Reports" */
export const placeText = (
  { file, folder }: Extract<SaveResult, { state: "saved" }>,
  count: number
): string => `${file ?? `${count} files`}, in ${folder}`;
