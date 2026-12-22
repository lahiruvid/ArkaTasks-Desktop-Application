"use client";

import { useCallback, useEffect, useState } from "react";
import { FolderOpen, HardDrive, Unlink } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Notice } from "@/components/ui/notice";
import { SettingsPart } from "@/components/settings/settings-section";
import {
  canUseFolderPicker,
  DEVICE_BACKUP_FOLDER_NAME,
  getDeviceBackupStatus,
  isBackupFolderLinked,
  linkBackupFolder,
  saveDeviceFolderBackup,
  unlinkBackupFolder,
  type DeviceBackupStatus,
} from "@/lib/device-folder-backup";

function fmtWhen(ts: number) {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return "—";
  }
}

export function DeviceFolderBackupClient() {
  const [status, setStatus] = useState<DeviceBackupStatus | null>(null);
  const [linked, setLinked] = useState(false);
  const [folderOk, setFolderOk] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  const refresh = useCallback(async () => {
    setStatus(getDeviceBackupStatus());
    setFolderOk(canUseFolderPicker());
    setLinked(await isBackupFolderLinked());
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const link = async () => {
    setBusy(true);
    setMessage(null);
    const result = await linkBackupFolder();
    setMessage(result.message);
    await refresh();
    setBusy(false);
  };

  const saveNow = async () => {
    setBusy(true);
    setMessage(null);
    const result = await saveDeviceFolderBackup({ force: true });
    setMessage(result.message);
    await refresh();
    setBusy(false);
  };

  const unlink = async () => {
    const ok = await confirm({
      title: "Unlink the backup folder?",
      body: "The app stops saving a daily copy to this folder. Backup files that are already there stay.",
      action: "Unlink folder",
      danger: true,
    });
    if (!ok) return;
    setBusy(true);
    await unlinkBackupFolder();
    setMessage("Folder unlinked.");
    await refresh();
    setBusy(false);
  };

  return (
    <SettingsPart
      title="Copy on this computer or phone"
      help="A full copy is saved once a day when you open the app."
    >
      <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">
        <li>
          <strong>Laptop (Chrome or Edge):</strong> create a folder named{" "}
          <code className="rounded border bg-slate-50 px-1 text-xs">
            {DEVICE_BACKUP_FOLDER_NAME}
          </code>{" "}
          on the Desktop, then link it once here.
        </li>
        <li>
          <strong>Phone:</strong> the copy goes to Files / Downloads.
        </li>
      </ul>
      <p className="text-sm text-slate-700">
        {linked
          ? "A folder is linked."
          : folderOk
            ? "No folder is linked yet."
            : "This browser cannot link a folder, so copies are downloaded."}{" "}
        {status
          ? `Last copy: ${status.message}${status.at ? ` (${fmtWhen(status.at)})` : ""}`
          : "No copy saved yet."}
      </p>

      {message ? (
        <Notice
          tone={
            /cancel|fail|could not|not granted|not available/i.test(message)
              ? "warning"
              : "success"
          }
        >
          {message}
        </Notice>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {folderOk ? (
          <Button
            type="button"
            variant={linked ? "outline" : "default"}
            className="gap-2"
            disabled={busy}
            onClick={() => void link()}
          >
            <FolderOpen className="h-4 w-4" aria-hidden />
            {linked ? "Link another folder" : "Link Desktop folder"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="outline"
          className="gap-2"
          disabled={busy}
          onClick={() => void saveNow()}
        >
          <HardDrive className="h-4 w-4" aria-hidden />
          Save to device now
        </Button>
        {linked ? (
          <Button
            type="button"
            variant="outline"
            className="gap-2 text-red-700"
            disabled={busy}
            onClick={() => void unlink()}
          >
            <Unlink className="h-4 w-4" aria-hidden />
            Unlink folder
          </Button>
        ) : null}
      </div>
      {confirmDialog}
    </SettingsPart>
  );
}
