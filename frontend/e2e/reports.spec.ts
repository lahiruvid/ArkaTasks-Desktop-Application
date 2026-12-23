import { expect, test } from "@playwright/test";
import { useFakeCloud } from "./support/fake-cloud";
import { useFakeDesktop } from "./support/fake-desktop";

test.beforeEach(async ({ page }) => {
  await useFakeCloud(page);
  await page.goto("/reports/");
});

test("the month detail adds up and the PDF downloads", async ({ page }) => {
  await page.getByRole("button", { name: "Monthly" }).click();
  const rows = page.locator("tbody tr");
  await expect(rows.first()).toContainText("60,00");
  const count = await rows.count();
  await expect(page.locator("tfoot")).toContainText(`Totale (${count})`);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.pdf$/);
});

test.describe("in the desktop app", () => {
  type Sent = { name: string; kind: string; content: string };

  test("Download PDF asks where to save, then says where it is", async ({
    page,
  }) => {
    const desktop = await useFakeDesktop(page);
    await page.goto("/reports/");
    await page.getByRole("button", { name: "Monthly" }).click();
    const button = page.getByRole("button", { name: "Download PDF" });
    const saved = page.getByRole("status").filter({ hasText: "PDF saved:" });
    const sent = () =>
      desktop.calls
        .filter((c) => c.command === "save_files")
        .map((c) => c.args.files as Sent[]);

    // The owner closes the question of Windows.
    await button.click();
    await expect.poll(() => sent().length).toBe(1);
    await expect(button).toBeEnabled();
    await expect(saved).toHaveCount(0);
    await expect(page.getByText("was not saved")).toHaveCount(0);

    desktop.commands.save_files = () => {
      throw "The file is open in another program. Close it or choose another name.";
    };
    await button.click();
    const problem = page.getByRole("alert").filter({ hasText: "PDF" });
    await expect(problem).toContainText(
      "The PDF was not saved. The file is open in another program."
    );
    desktop.commands.save_files = () => ({
      file: "Report.pdf",
      folder: "Documents",
    });
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(saved).toContainText("Report.pdf, in Documents");
    await expect(problem).toHaveCount(0);

    const [[file]] = sent().slice(-1);
    expect(file.kind).toBe("pdf");
    expect(file.name).toMatch(/_detail_/);
    const pdf = Buffer.from(file.content, "base64").toString("latin1");
    expect(pdf.startsWith("%PDF-")).toBe(true);
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);

    await page.getByRole("button", { name: "Open PDF" }).click();
    await expect.poll(() => desktop.calls.at(-1)?.command).toBe("open_saved");
  });

  test("several WhatsApp PDFs go into one folder", async ({ page }) => {
    const desktop = await useFakeDesktop(page);
    await page.goto("/reports/");
    await page.getByRole("button", { name: "Monthly" }).click();
    await page.getByLabel("Owner").click();
    await page.getByRole("option", { name: "Owner One" }).click();
    const send = page.getByRole("button", { name: /open WhatsApp/ });
    await page.getByRole("button", { name: "Send WhatsApp PDF" }).click();
    await send.click();
    await expect(page.getByText("Nothing was saved or sent.")).toBeVisible();
    desktop.commands.save_files = ({ files }) => ({
      file: (files as Sent[]).length === 1 ? "Report.pdf" : null,
      folder: "Reports",
    });
    await send.click();
    await expect(page.getByText("Saved 2 files, in Reports.")).toBeVisible();
    const calls = desktop.calls.filter((c) => c.command === "save_files");
    expect(calls).toHaveLength(2);
    expect((calls[1].args.files as Sent[]).length).toBe(2);
  });
});

test("owner filter, report types and periods still work", async ({ page }) => {
  await page.getByRole("button", { name: "Monthly" }).click();
  await page.getByLabel("Owner").click();
  await page.getByRole("option", { name: "Owner Two" }).click();
  await expect(page.locator("tbody tr").first()).toContainText("Corte Verde");
  await expect(page.locator("tbody")).not.toContainText("Casa Aurora");

  await page.getByRole("button", { name: "Employee pay" }).click();
  await expect(page.getByLabel("Report day")).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(3);
  await expect(page.locator("tfoot")).toContainText("90,00");
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.locator("tbody tr")).toHaveCount(1);

  await page.getByRole("button", { name: "Calendar" }).click();
  await expect(
    page.getByRole("columnheader", { name: "House Name" })
  ).toBeVisible();
});
