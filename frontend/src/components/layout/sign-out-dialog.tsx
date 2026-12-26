"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Laptop, MonitorSmartphone, type LucideIcon } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { currentAdminEmail, signOut, signOutEverywhere } from "@/lib/auth";
import { useIsOnline } from "@/lib/use-connection";

function Choice({
  icon: Icon,
  title,
  text,
  disabled,
  onClick,
}: {
  icon: LucideIcon;
  title: string;
  text: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-xl border p-4 text-left hover:border-primary hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
        <Icon className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0">
        <span className="block font-semibold text-slate-900">{title}</span>
        <span className="block text-sm text-slate-600">{text}</span>
      </span>
    </button>
  );
}

/** Asks where to sign out: `const { open, dialog } = useSignOut()`; render `dialog` once. */
export function useSignOut(): { open: () => void; dialog: React.ReactNode } {
  const router = useRouter();
  const isOnline = useIsOnline();
  const [isOpen, setIsOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const run = async (end: () => Promise<string | null>) => {
    setIsBusy(true);
    setProblem(null);
    const failure = await end();
    setIsBusy(false);
    setProblem(failure);
    if (failure) return;
    router.replace("/");
    window.location.reload();
  };

  const dialog = (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Sign out</DialogTitle>
          <DialogDescription>
            You are signed in as {currentAdminEmail()}.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {problem ? <Notice tone="error">{problem}</Notice> : null}
          <Choice
            icon={Laptop}
            title="On this device"
            text="Your other devices stay signed in."
            disabled={isBusy}
            onClick={() => void run(signOut)}
          />
          <Choice
            icon={MonitorSmartphone}
            title="Everywhere"
            text="Every computer and phone with this Google account, for example a lost one. An open app can take up to 1 hour."
            disabled={isBusy || !isOnline}
            onClick={() => void run(signOutEverywhere)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
  const open = () => {
    setProblem(null);
    setIsOpen(true);
  };
  return { open, dialog };
}
