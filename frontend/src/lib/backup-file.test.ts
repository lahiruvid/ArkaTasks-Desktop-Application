// @vitest-environment jsdom
import { expect, it } from "vitest";
import { parseBackup } from "@/lib/backup-file";

const data = {
  properties: [{ id: "p_1", name: "Suite One" }],
  employees: [],
  jobs: [],
};
const text = JSON.stringify(data);
const email = { marker: "ARKATASK_BACKUP_V1", data };

it.each([
  ["a downloaded file", text],
  ["the text of an old backup email", JSON.stringify(email)],
  [
    "an email with its markers",
    `Hello\n-----BEGIN ARKATASK_BACKUP_V1-----\n${text}\n-----END ARKATASK_BACKUP_V1-----`,
  ],
])("reads %s", (_name, file) => {
  expect(parseBackup(file).properties).toMatchObject([{ name: "Suite One" }]);
});

it("refuses a summary and a file that is no backup", () => {
  const summary = { ...email, data: { properties: 3, employees: 1, jobs: 9 } };
  expect(() => parseBackup(JSON.stringify(summary))).toThrow("summary only");
  expect(() => parseBackup("[]")).toThrow("Invalid backup file");
});
