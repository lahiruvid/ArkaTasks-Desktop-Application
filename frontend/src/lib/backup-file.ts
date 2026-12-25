/** Reads a backup file the owner picked: one made here, or saved from an old backup email. */

import { normalizeSettings } from "@/lib/records";
import { leanAppData, optionalParts } from "@/lib/store";
import type { AppData } from "@/types/database";

/** Around the data in the backup emails that older versions sent. */
const MARKER = "ARKATASK_BACKUP_V1";
const BEGIN = `-----BEGIN ${MARKER}-----`;
const END = `-----END ${MARKER}-----`;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const listOf = <T>(value: unknown): T[] =>
  Array.isArray(value) ? (value as T[]) : [];

function withoutMarkers(text: string): string {
  const begin = text.indexOf(BEGIN);
  const end = text.indexOf(END);
  return begin >= 0 && end > begin
    ? text.slice(begin + BEGIN.length, end)
    : text;
}

export function parseBackup(text: string): AppData {
  const parsed: unknown = JSON.parse(withoutMarkers(text.trim()));
  if (!isObject(parsed)) throw new Error("Invalid backup file");
  const data = isObject(parsed.data) ? parsed.data : parsed;
  if (parsed.marker === MARKER && !Array.isArray(data.jobs))
    throw new Error(
      "This email backup is a summary only. Use a downloaded JSON file, or restore from the device or cloud backups."
    );
  return leanAppData({
    properties: listOf(data.properties),
    employees: listOf(data.employees),
    jobs: listOf(data.jobs),
    owners: listOf(data.owners),
    ...optionalParts(data),
    default_schedule: isObject(data.default_schedule)
      ? (data.default_schedule as AppData["default_schedule"])
      : {},
    settings: normalizeSettings(data.settings),
  });
}

export const readBackupFile = async (file: File): Promise<AppData> =>
  parseBackup(await file.text());
