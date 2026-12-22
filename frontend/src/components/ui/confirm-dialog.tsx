"use client";

import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export type ConfirmRequest = {
  title: string;
  /** Says exactly what will happen, and what stays as it is. */
  body: React.ReactNode;
  /** The button that does it, for example "Restore backup". */
  action: string;
  danger?: boolean;
};

/**
 * Replaces window.confirm for actions that change or remove data.
 * `const [confirm, confirmDialog] = useConfirm()`; render confirmDialog once.
 */
export function useConfirm(): [
  (request: ConfirmRequest) => Promise<boolean>,
  React.ReactNode,
] {
  const [request, setRequest] = useState<ConfirmRequest | null>(null);
  const answer = useRef<((ok: boolean) => void) | null>(null);

  const confirm = useCallback((next: ConfirmRequest) => {
    answer.current?.(false);
    setRequest(next);
    return new Promise<boolean>((resolve) => {
      answer.current = resolve;
    });
  }, []);

  const close = (ok: boolean) => {
    answer.current?.(ok);
    answer.current = null;
    setRequest(null);
  };

  const dialog = (
    <Dialog open={request !== null} onOpenChange={(o) => !o && close(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{request?.title}</DialogTitle>
          <DialogDescription asChild>
            <div className="text-slate-700">{request?.body}</div>
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={request?.danger ? "destructive" : "default"}
            onClick={() => close(true)}
          >
            {request?.action}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  return [confirm, dialog];
}
