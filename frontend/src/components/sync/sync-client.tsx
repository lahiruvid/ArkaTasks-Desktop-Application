"use client";

import { useEffect, useState } from "react";
import { Cloud, CloudOff, Download, RefreshCw, Upload } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Notice } from "@/components/ui/notice";
import {
  contentSummary,
  disconnectCloud,
  forcePullFromCloud,
  getSyncStatus,
  hasContentData,
  pullFromCloud,
  pushToCloud,
  resetCloudSyncState,
  subscribeSyncStatus,
} from "@/lib/cloud-sync";
import { saveCloudConfig, setCloudDisabled } from "@/lib/cloud-config";
import { readStoreSnapshot } from "@/lib/store";

/** Sync status and the manual sync actions. The project URL and key are in ConnectionSettings. */
export function SyncClient() {
  const [status, setStatus] = useState(getSyncStatus());
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  useEffect(() => subscribeSyncStatus(() => setStatus(getSyncStatus())), []);

  const syncNow = async () => {
    setBusy(true);
    setMessage(null);
    const pull = await pullFromCloud({ respectPendingWrite: false });
    if (pull === "skip") {
      const s = getSyncStatus();
      setMessage(
        s.status === "not_configured"
          ? "Cloud not connected. Enter the project URL and key under App connection first."
          : s.lastError || "Sync failed."
      );
      setBusy(false);
      return;
    }

    const local = readStoreSnapshot();
    if (pull === "applied" || pull === "merged") {
      setMessage(`Synced (merge — nothing deleted): ${contentSummary(local)}.`);
    } else if (pull === "uploaded") {
      setMessage(`Uploaded to cloud: ${contentSummary(local)}.`);
    } else if (pull === "empty") {
      setMessage(
        "No places/employees/jobs in cloud yet. Add data on one device, tap Sync now, then Sync now on the other."
      );
    } else {
      setMessage(
        hasContentData(local)
          ? `Already up to date (${contentSummary(local)}).`
          : "Synced — no work data yet."
      );
    }
    setBusy(false);
  };

  const downloadFromCloud = async () => {
    const ok = await confirm({
      title: "Download from the cloud?",
      body: "Cloud data is merged into this device. Places and jobs on this device are kept; nothing is deleted.",
      action: "Download and merge",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const result = await forcePullFromCloud();
    const local = readStoreSnapshot();
    if (result === "applied" || result === "merged") {
      setMessage(`Merged from cloud: ${contentSummary(local)}.`);
    } else if (result === "empty") {
      setMessage("Cloud has no places/employees/jobs to download.");
    } else if (result === "skip") {
      const s = getSyncStatus();
      setMessage(s.lastError || "Download failed.");
    } else if (result === "kept_local") {
      setMessage("Kept local data (cloud was thinner — blocked wipe).");
    } else {
      setMessage("Download finished.");
    }
    setBusy(false);
  };

  const uploadToCloud = async () => {
    const local = readStoreSnapshot();
    if (!hasContentData(local)) {
      setMessage(
        "Nothing to upload — this device has no places/employees/jobs."
      );
      return;
    }
    const confirmed = await confirm({
      title: "Upload this device to the cloud?",
      body: (
        <>
          This device&apos;s data ({contentSummary(local)}) is merged into the
          cloud. Places, employees and jobs already in the cloud are kept.
        </>
      ),
      action: "Upload and merge",
    });
    if (!confirmed) return;
    setBusy(true);
    setMessage(null);
    resetCloudSyncState();
    const ok = await pushToCloud(true, { allowShrink: false, replace: false });
    const s = getSyncStatus();
    setMessage(
      ok
        ? `Merged into cloud (nothing cleared): ${contentSummary(local)}. On other devices, tap Sync now.`
        : s.lastError || "Upload failed."
    );
    setBusy(false);
  };

  const disconnect = async () => {
    const ok = await confirm({
      title: "Disconnect this device?",
      body: "This device stops syncing and forgets the saved project URL and key. Data on this device and in the cloud stays as it is. To sync again, enter the URL and key under App connection.",
      action: "Disconnect",
      danger: true,
    });
    if (!ok) return;
    saveCloudConfig(null);
    setCloudDisabled(true);
    disconnectCloud();
    setMessage("Cloud disconnected on this device (local data kept).");
  };

  const badge = {
    synced: { label: "Synced", variant: "success" },
    syncing: { label: "Syncing…", variant: "secondary" },
    offline: { label: "Offline", variant: "warning" },
    error: { label: "Error", variant: "warning" },
    not_configured: { label: "Not connected", variant: "warning" },
    idle: { label: "Ready", variant: "secondary" },
  } as const;
  const current = badge[status.status];

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2 text-sm" role="status">
        <Cloud className="h-5 w-5 text-slate-600" aria-hidden />
        <span className="font-medium text-slate-900">Status</span>
        <Badge variant={current.variant}>{current.label}</Badge>
      </div>
      {status.lastError ? (
        <Notice tone="error">{status.lastError}</Notice>
      ) : null}
      {message ? (
        <Notice
          tone={
            /fail|error|could not|not connected|nothing to upload/i.test(
              message
            )
              ? "warning"
              : "success"
          }
        >
          {message}
        </Notice>
      ) : null}

      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          className="gap-2"
          onClick={() => void syncNow()}
          onlineOnly
          disabled={busy}
        >
          <RefreshCw
            className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"}
            aria-hidden
          />
          {busy ? "Working…" : "Sync now"}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="gap-2"
          onClick={() => void downloadFromCloud()}
          onlineOnly
          disabled={busy}
        >
          <Download className="h-4 w-4" aria-hidden />
          Download from cloud
        </Button>
        <Button
          type="button"
          variant="outline"
          className="gap-2"
          onClick={() => void uploadToCloud()}
          onlineOnly
          disabled={busy}
        >
          <Upload className="h-4 w-4" aria-hidden />
          Upload to cloud
        </Button>
        <Button
          type="button"
          variant="outline"
          className="gap-2 text-red-700"
          onClick={() => void disconnect()}
          disabled={busy}
        >
          <CloudOff className="h-4 w-4" aria-hidden />
          Disconnect
        </Button>
      </div>
      <p className="text-sm text-slate-600">
        Syncing happens by itself. Download and Upload merge both sides; they
        never clear existing rows.
      </p>
      {confirmDialog}
    </div>
  );
}
