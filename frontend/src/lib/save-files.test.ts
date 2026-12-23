// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { placeText, saveFiles, type NewFile } from "@/lib/save-files";

const desktop = vi.hoisted(() => ({
  isDesktopApp: vi.fn(),
  saveFilesWithDialog: vi.fn(),
}));
vi.mock("@/lib/desktop", () => desktop);

const file = (name: string, content: string): NewFile => ({
  name,
  kind: "pdf",
  // jsdom's own Blob cannot be read.
  content: {
    arrayBuffer: async () => new TextEncoder().encode(content).buffer,
  } as Blob,
});

beforeEach(() => {
  desktop.isDesktopApp.mockReturnValue(true);
  desktop.saveFilesWithDialog.mockReset();
});

it("the desktop app hands the whole content to the Save dialog", async () => {
  const long = "%PDF-é".repeat(20_000);
  const answer = { file: "Report.pdf", folder: "Documents" };
  desktop.saveFilesWithDialog.mockResolvedValue(answer);
  const result = await saveFiles([file("Report", long)]);
  expect(result).toEqual({ state: "saved", ...answer });
  const [[[sent]]] = desktop.saveFilesWithDialog.mock.calls;
  expect(sent).toMatchObject({ name: "Report", kind: "pdf" });
  expect(Buffer.from(sent.content, "base64").toString()).toBe(long);
});

it("a closed dialog is no error, a file that is not written is", async () => {
  desktop.saveFilesWithDialog.mockResolvedValueOnce(null);
  expect(await saveFiles([file("Report", "%PDF")])).toEqual({
    state: "cancelled",
  });
  desktop.saveFilesWithDialog.mockRejectedValueOnce("The disk is full.");
  await expect(saveFiles([file("Report", "%PDF")])).rejects.toBe(
    "The disk is full."
  );
});

it("says where the files are", () => {
  const saved = { state: "saved" as const, folder: "Reports" };
  expect(placeText({ ...saved, file: "A.pdf" }, 1)).toBe("A.pdf, in Reports");
  expect(placeText({ ...saved, file: null }, 5)).toBe("5 files, in Reports");
});
