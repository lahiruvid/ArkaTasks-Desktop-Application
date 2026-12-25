"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchBox } from "@/components/ui/search-box";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import {
  blockedText,
  deletePermanently,
  type DeletedKind,
} from "@/lib/delete-permanently";
import { filterByText, SEARCH_FROM } from "@/lib/search";

export type ArchivedItem = {
  id: string;
  name: string;
  /** Next to the name, for example the owner */
  detail?: React.ReactNode;
  /** What the search box looks through */
  searchText: string;
};

const titles: Record<DeletedKind, string> = {
  place: "Archived places",
  employee: "Archived employees",
};

const confirmText: Record<DeletedKind, string> = {
  place:
    "Only a place without any job can be deleted. It is removed for good. You can't undo this.",
  employee:
    "Only an employee without any job can be deleted. The employee is removed for good and can't sign in any more. You can't undo this.",
};

/** The archived places or employees, to restore them or to delete them for good. */
export function ArchivedList({
  kind,
  items,
  onRestore,
}: {
  kind: DeletedKind;
  items: ArchivedItem[];
  onRestore: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<{ name: string; why: string } | null>(
    null
  );
  const [message, setMessage] = useState<{
    tone: NoticeTone;
    text: string;
  } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const found = filterByText(items, text, (i) => i.searchText);

  const remove = async ({ id, name }: ArchivedItem) => {
    setMessage(null);
    const isSure = await confirm({
      title: `Delete ${name} permanently?`,
      body: confirmText[kind],
      action: "Delete permanently",
      danger: true,
    });
    if (!isSure) return;
    setDeleting(id);
    try {
      const result = await deletePermanently(kind, id);
      if (result.status === "deleted")
        setMessage({ tone: "success", text: `${name} was deleted.` });
      else if (result.status === "has_jobs")
        setBlocked({ name, why: blockedText(kind, result) });
      else setMessage({ tone: "error", text: result.message });
    } catch {
      setMessage({
        tone: "error",
        text: "It was not deleted. Check your internet connection and try again.",
      });
    } finally {
      setDeleting(null);
    }
  };

  if (items.length === 0 && !message) return null;
  return (
    <section
      aria-label={titles[kind]}
      className="space-y-3 rounded-xl border bg-white p-4 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold text-slate-800">
            {titles[kind]} ({items.length})
          </h2>
          <p className="text-sm text-slate-600">
            Not in the Schedule and dashboard. Past jobs and reports stay.
          </p>
        </div>
        {items.length >= SEARCH_FROM ? (
          <SearchBox
            label={`Search: ${titles[kind]}`}
            value={text}
            onChange={setText}
            className="sm:w-72"
          />
        ) : null}
      </div>
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {found.length > 0 ? (
        <ul
          // So that the arrow keys can scroll it.
          tabIndex={0}
          className="scroll-list max-h-[25rem] divide-y rounded-lg border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {found.map((item) => (
            <li
              key={item.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5"
            >
              <span className="min-w-[10rem] flex-1 break-words text-base text-slate-900">
                {item.name}
                {item.detail ? (
                  <span className="ml-2 text-sm text-slate-600">
                    {item.detail}
                  </span>
                ) : null}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Restore ${item.name}`}
                onlineOnly
                disabled={deleting === item.id}
                onClick={() => onRestore(item.id)}
              >
                Restore
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Delete ${item.name} permanently`}
                onlineOnly
                disabled={deleting !== null}
                onClick={() => void remove(item)}
                className="gap-1.5 border-alarm-400 text-alarm-800 hover:bg-alarm-50 hover:text-alarm-800"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                {deleting === item.id ? "Deleting…" : "Delete permanently"}
              </Button>
            </li>
          ))}
        </ul>
      ) : items.length > 0 ? (
        <p className="text-sm text-slate-700">Nothing found.</p>
      ) : null}
      {confirmDialog}
      <Dialog open={!!blocked} onOpenChange={(o) => !o && setBlocked(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{blocked?.name} can&apos;t be deleted</DialogTitle>
            <DialogDescription className="text-slate-700">
              {blocked?.why}
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end pt-2">
            <Button type="button" onClick={() => setBlocked(null)}>
              OK
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
