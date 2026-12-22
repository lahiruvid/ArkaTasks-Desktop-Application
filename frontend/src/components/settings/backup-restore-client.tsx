"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  History,
  Lock,
  Mail,
  RotateCcw,
  Upload,
  Database,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import {
  SettingsField,
  SettingsPart,
} from "@/components/settings/settings-section";
import { confirmAdminEmail } from "@/lib/auth";
import {
  downloadDataJson,
  getLocalBackup,
  listLocalBackups,
  readBackupFile,
  type BackupMeta,
} from "@/lib/backup";
import {
  contentSummary,
  hasContentData,
  listCloudHistory,
  restoreFromCloudHistory,
  type CloudHistoryMeta,
} from "@/lib/cloud-sync";
import {
  getBackupEmailAddress,
  getEmailBackupStatus,
  sendDailyEmailBackup,
  type EmailBackupStatus,
} from "@/lib/email-backup";
import {
  downloadFullBackup,
  getFullBackupStatus,
  listFullBackups,
  restoreFullBackup,
  saveFullBackupToCloud,
  type FullBackupMeta,
  type FullBackupStatus,
} from "@/lib/full-backup";
import {
  leanAppData,
  readStoreSnapshot,
  restoreAppData,
  SYNC_EVENT,
} from "@/lib/store";

function fmtWhen(ts: number) {
  if (!ts) return "—";
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return "—";
  }
}

export function BackupRestoreClient() {
  const [localBackups, setLocalBackups] = useState<BackupMeta[]>([]);
  const [cloudHistory, setCloudHistory] = useState<CloudHistoryMeta[]>([]);
  const [fullBackups, setFullBackups] = useState<FullBackupMeta[]>([]);
  const [fullStatus, setFullStatus] = useState<FullBackupStatus | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const messageIsError = Boolean(
    message &&
    (/blocked|not found|failed|error|no places|summary only|invalid|missing|wrong password/i.test(
      message
    ) ||
      message.toLowerCase().includes("could not"))
  );
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  const [emailStatus, setEmailStatus] = useState<EmailBackupStatus | null>(
    null
  );
  const [advancedUnlocked, setAdvancedUnlocked] = useState(false);
  const [advancedPassword, setAdvancedPassword] = useState("");
  const [advancedError, setAdvancedError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLDivElement>(null);

  // The buttons are spread over a long card: bring the result into view.
  useEffect(() => {
    if (message) messageRef.current?.scrollIntoView({ block: "nearest" });
  }, [message]);

  const refreshLocal = useCallback(async () => {
    if (!advancedUnlocked) return;
    setLocalBackups(await listLocalBackups());
  }, [advancedUnlocked]);

  const refreshFull = useCallback(async () => {
    setFullBackups(await listFullBackups(30));
    setFullStatus(getFullBackupStatus());
  }, []);

  const refreshAdvanced = useCallback(async () => {
    setLocalBackups(await listLocalBackups());
    setCloudHistory(await listCloudHistory(40));
  }, []);

  useEffect(() => {
    void refreshFull();
    setEmailStatus(getEmailBackupStatus());
    setFullStatus(getFullBackupStatus());
    let t: ReturnType<typeof setTimeout> | null = null;
    const onSync = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => void refreshLocal(), 1500);
    };
    window.addEventListener(SYNC_EVENT, onSync);
    return () => {
      window.removeEventListener(SYNC_EVENT, onSync);
      if (t) clearTimeout(t);
    };
  }, [refreshFull, refreshLocal]);

  useEffect(() => {
    if (!advancedUnlocked) {
      setLocalBackups([]);
      setCloudHistory([]);
      return;
    }
    void refreshAdvanced();
  }, [advancedUnlocked, refreshAdvanced]);

  const unlockAdvanced = (e: FormEvent) => {
    e.preventDefault();
    setAdvancedError(null);
    if (!confirmAdminEmail(advancedPassword)) {
      setAdvancedError("That is not the Google email you are signed in with.");
      return;
    }
    setAdvancedUnlocked(true);
    setAdvancedPassword("");
  };

  const sendEmailBackupNow = async () => {
    setBusy(true);
    setMessage(null);
    const result = await sendDailyEmailBackup({ force: true });
    setEmailStatus(getEmailBackupStatus());
    setMessage(result.message);
    setBusy(false);
  };

  const saveFullNow = async () => {
    setBusy(true);
    setMessage(null);
    const result = await saveFullBackupToCloud({
      force: true,
      reason: "manual",
    });
    setFullStatus(getFullBackupStatus());
    setFullBackups(await listFullBackups(30));
    setMessage(result.message);
    setBusy(false);
  };

  const restoreFull = async (id: number) => {
    const ok = await confirm({
      title: `Restore full backup #${id}?`,
      body: "The backup replaces the data on this device, and is then uploaded to the live cloud for every device.",
      action: "Restore backup",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const result = await restoreFullBackup(id);
    setMessage(result.message);
    setBusy(false);
  };

  const downloadFull = async (id: number) => {
    setBusy(true);
    setMessage(null);
    const result = await downloadFullBackup(id);
    setMessage(result.message);
    setBusy(false);
  };

  const restoreLocal = async (id: string) => {
    const ok = await confirm({
      title: "Restore this snapshot?",
      body: "It replaces the schedule, places and employees on this device only. The live cloud is not changed until you upload.",
      action: "Restore snapshot",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const row = await getLocalBackup(id);
    if (!row || !hasContentData(row.payload)) {
      setMessage("That snapshot is empty or missing.");
      setBusy(false);
      return;
    }
    const applied = restoreAppData(row.payload, `local-${id}`, {
      allowShrink: true,
    });
    setMessage(
      applied
        ? `Restored on this device: ${contentSummary(row.payload)}. Tap Upload to cloud if you want live cloud to match.`
        : "Restore blocked."
    );
    setBusy(false);
  };

  const restoreCloud = async (id: number) => {
    const ok = await confirm({
      title: `Restore cloud history #${id}?`,
      body: "It replaces the data on this device, and is then uploaded to the live cloud for every device.",
      action: "Restore history",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const result = await restoreFromCloudHistory(id);
    setMessage(result.message);
    setBusy(false);
  };

  const exportNow = () => {
    const data = leanAppData(readStoreSnapshot());
    if (!hasContentData(data)) {
      setMessage("Nothing to download yet.");
      return;
    }
    downloadDataJson(data);
    setMessage(`Downloaded ${contentSummary(data)}.`);
  };

  const onImportFile = async (file: File | null) => {
    if (!file) return;
    setBusy(true);
    setMessage(null);
    try {
      const data = await readBackupFile(file);
      if (!hasContentData(data)) {
        setMessage("That file has no places/employees/jobs.");
        setBusy(false);
        return;
      }
      const okConfirm = await confirm({
        title: "Import this backup file?",
        body: `The file has ${contentSummary(data)}. It replaces the data on this device.`,
        action: "Import file",
        danger: true,
      });
      if (!okConfirm) {
        setBusy(false);
        return;
      }
      const ok = restoreAppData(data, "import-file", {
        allowShrink: true,
      });
      setMessage(
        ok
          ? `Imported ${contentSummary(data)}. Tap Upload to cloud if needed.`
          : "Import blocked."
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Invalid JSON file.");
    }
    setBusy(false);
  };

  const backupEmail = getBackupEmailAddress();

  return (
    <>
      {message ? (
        <div ref={messageRef}>
          <Notice tone={messageIsError ? "warning" : "success"}>
            {message}
          </Notice>
        </div>
      ) : null}

      <SettingsPart
        title="Full cloud backups"
        help={
          <>
            Every day the app saves the whole dataset in Supabase (table{" "}
            <code className="rounded border bg-slate-50 px-1 text-xs">
              app_full_backups
            </code>
            ). Use these first when something goes wrong.
          </>
        }
      >
        <p className="text-sm text-slate-700">
          {fullStatus
            ? `Last save: ${fullStatus.message}${fullStatus.at ? ` (${fmtWhen(fullStatus.at)})` : ""}`
            : "No full backup from this device yet."}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={() => void saveFullNow()}
            disabled={busy}
          >
            <Database className="h-4 w-4" aria-hidden />
            Save full backup now
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="gap-2"
            onClick={() => {
              void refreshFull();
              if (advancedUnlocked) void refreshAdvanced();
            }}
            disabled={busy}
          >
            <History className="h-4 w-4" aria-hidden />
            Refresh list
          </Button>
        </div>
        {fullBackups.length > 0 ? (
          <BackupList>
            {fullBackups.map((b) => (
              <BackupRow
                key={b.id}
                title={`#${b.id} · ${b.summary}`}
                detail={`${fmtWhen(b.createdAt)} · ${b.reason}`}
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void downloadFull(b.id)}
                >
                  Download
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="text-red-700"
                  disabled={busy}
                  onClick={() => void restoreFull(b.id)}
                >
                  Restore
                </Button>
              </BackupRow>
            ))}
          </BackupList>
        ) : null}
      </SettingsPart>

      <SettingsPart
        title="Backup file"
        help="Download everything as one JSON file, or load such a file on this device."
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={exportNow}
            disabled={busy}
          >
            <Download className="h-4 w-4" aria-hidden />
            Download JSON
          </Button>
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
          >
            <Upload className="h-4 w-4" aria-hidden />
            Import JSON
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            aria-label="Backup file to import"
            className="hidden"
            onChange={(e) => {
              void onImportFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        </div>
      </SettingsPart>

      <SettingsPart
        title="Email backup"
        help={
          backupEmail
            ? `A free daily email to ${backupEmail}. If the data is large, the email has a summary only; the full copy is in the cloud backups above.`
            : undefined
        }
      >
        {backupEmail ? (
          <>
            <p className="text-sm text-slate-700">
              {emailStatus
                ? `Last try: ${emailStatus.message}${emailStatus.at ? ` (${fmtWhen(emailStatus.at)})` : ""}`
                : "No email sent from this device yet."}
            </p>
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              onClick={() => void sendEmailBackupNow()}
              disabled={busy}
            >
              <Mail className="h-4 w-4" aria-hidden />
              Send backup email now
            </Button>
          </>
        ) : (
          <Notice tone="info">
            Email backup is off for this build. To turn it on, set{" "}
            <code className="text-xs">NEXT_PUBLIC_BACKUP_EMAIL</code> in the
            Cloudflare Pages settings and deploy again. Cloud backups still run.
          </Notice>
        )}
      </SettingsPart>

      <SettingsPart
        title="Advanced restore points"
        help="Extra snapshots: copies kept in this browser, and a short trail of past cloud uploads. Use the full cloud backups first."
      >
        {!advancedUnlocked ? (
          <form onSubmit={unlockAdvanced} className="max-w-sm space-y-3">
            <SettingsField
              id="advanced-restore-pass"
              label="Retype your Google email to unlock"
              error={advancedError}
            >
              <Input
                id="advanced-restore-pass"
                type="email"
                autoComplete="email"
                value={advancedPassword}
                onChange={(e) => setAdvancedPassword(e.target.value)}
                aria-describedby="advanced-restore-pass-help"
                aria-invalid={!!advancedError}
                required
              />
            </SettingsField>
            <Button type="submit" variant="outline" className="gap-2">
              <Lock className="h-4 w-4" aria-hidden />
              Unlock advanced restore
            </Button>
          </form>
        ) : (
          <div className="space-y-5">
            <div className="space-y-2">
              <h4 className="font-semibold text-slate-900">On this device</h4>
              {localBackups.length === 0 ? (
                <p className="text-sm text-slate-600">
                  No snapshots yet. They appear after you edit or sync.
                </p>
              ) : (
                <BackupList>
                  {localBackups.slice(0, 25).map((b) => (
                    <BackupRow
                      key={b.id}
                      title={
                        b.id === "last_good" ? "Last good copy" : b.summary
                      }
                      detail={`${fmtWhen(b.createdAt)} · ${b.reason}`}
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 text-red-700"
                        disabled={busy || b.contentScore === 0}
                        onClick={() => void restoreLocal(b.id)}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden />
                        Restore
                      </Button>
                    </BackupRow>
                  ))}
                </BackupList>
              )}
            </div>

            <div className="space-y-2">
              <h4 className="font-semibold text-slate-900">Cloud history</h4>
              {cloudHistory.length === 0 ? (
                <p className="text-sm text-slate-600">
                  No cloud history yet. It starts after the first upload or
                  sync.
                </p>
              ) : (
                <BackupList>
                  {cloudHistory.map((h) => (
                    <BackupRow
                      key={h.id}
                      title={h.summary || "Snapshot"}
                      detail={`${fmtWhen(h.createdAt)} · ${h.reason}`}
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 text-red-700"
                        disabled={busy}
                        onClick={() => void restoreCloud(h.id)}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden />
                        Restore
                      </Button>
                    </BackupRow>
                  ))}
                </BackupList>
              )}
            </div>
          </div>
        )}
      </SettingsPart>
      {confirmDialog}
    </>
  );
}

function BackupList({ children }: { children: React.ReactNode }) {
  return (
    <ul className="max-h-72 divide-y overflow-auto rounded-lg border">
      {children}
    </ul>
  );
}

function BackupRow({
  title,
  detail,
  children,
}: {
  title: string;
  detail: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
      <div className="min-w-0">
        <p className="break-words font-medium text-slate-900">{title}</p>
        <p className="text-xs text-slate-600">{detail}</p>
      </div>
      <div className="flex shrink-0 gap-2">{children}</div>
    </li>
  );
}
