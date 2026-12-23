/**
 * "Delete permanently" for an archived place or employee. The database checks that there is
 * no job at all and that an admin asks (`delete_permanently` in supabase/schema.sql).
 */

import { getSyncStatus, pushToCloud } from "@/lib/cloud-sync";
import { flushPendingLocalWrite, forgetDeleted } from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";

export type DeletedKind = "place" | "employee";

export type DeleteResult =
  | { status: "deleted" }
  | { status: "has_jobs"; past: number; planned: number }
  | { status: "failed"; message: string };

const failed = (message: string): DeleteResult => ({
  status: "failed",
  message,
});

const LISTS = { place: "places", employee: "employees" } as const;
const UPLOAD_TRIES = 5;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The database can only count the jobs it knows, so this device uploads its own first. */
async function uploadEverything(): Promise<boolean> {
  for (let i = 0; i < UPLOAD_TRIES; i++) {
    flushPendingLocalWrite();
    if (await pushToCloud(true)) return true;
    // Another upload or download is still running.
    if (getSyncStatus().status === "error") return false;
    await wait(400);
  }
  return false;
}

type Reply = { status?: string; past?: number; planned?: number };

export async function deletePermanently(
  kind: DeletedKind,
  id: string
): Promise<DeleteResult> {
  const supabase = await getSupabaseClient();
  if (!supabase || !(await uploadEverything()))
    return failed(
      "The app could not reach the database. Check your internet connection and try again."
    );
  const { data, error } = await supabase.rpc("delete_permanently", {
    p_kind: kind,
    p_id: id,
  });
  if (error)
    return failed(
      error.code === "PGRST202"
        ? "Deleting permanently is not switched on in the database yet."
        : `It was not deleted: ${error.message}`
    );
  const reply = (data ?? {}) as Reply;
  if (reply.status === "deleted") {
    forgetDeleted(LISTS[kind], id);
    return { status: "deleted" };
  }
  if (reply.status === "has_jobs")
    return {
      status: "has_jobs",
      past: Number(reply.past) || 0,
      planned: Number(reply.planned) || 0,
    };
  return failed(
    reply.status === "not_archived"
      ? "Another device restored it. Archive it first."
      : "The database does not know it. Sync the app and try again."
  );
}

const count = (n: number, what: string) =>
  `${n} ${what} ${n === 1 ? "job" : "jobs"}`;

/** "This place has 12 past jobs, so it can't be deleted. …" */
export function blockedText(
  kind: DeletedKind,
  { past, planned }: { past: number; planned: number }
): string {
  const jobs = [
    past > 0 ? count(past, "past") : "",
    planned > 0 ? count(planned, "planned") : "",
  ].filter(Boolean);
  return `This ${kind} has ${jobs.join(" and ")}, so it can't be deleted. It stays archived and its history is kept.`;
}
