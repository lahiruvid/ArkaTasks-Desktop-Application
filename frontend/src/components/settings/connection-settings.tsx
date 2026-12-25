"use client";

import { useCallback, useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import { SettingsField } from "@/components/settings/settings-section";
import {
  connectAndSync,
  contentSummary,
  hasContentData,
  resetCloudSyncState,
  subscribeSyncStatus,
} from "@/lib/cloud-sync";
import {
  loadSavedCloudConfig,
  normalizeSupabaseUrl,
  saveCloudConfig,
  type CloudConfig,
} from "@/lib/cloud-config";
import { readStoreSnapshot } from "@/lib/store";

/** Which Supabase project this device uses. */
export function ConnectionSettings() {
  const [url, setUrl] = useState("");
  const [key, setKey] = useState("");
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [confirm, confirmDialog] = useConfirm();

  // Follows "Disconnect" in Cloud sync, but never while the owner is typing.
  const load = useCallback(() => {
    if (dirty) return;
    const saved = loadSavedCloudConfig();
    setUrl(saved?.supabaseUrl ?? "");
    setKey(saved?.supabaseAnonKey ?? "");
  }, [dirty]);

  useEffect(() => {
    load();
    return subscribeSyncStatus(load);
  }, [load]);

  const urlError =
    url.trim() && !/^https:\/\/[^/\s]+$/.test(normalizeSupabaseUrl(url))
      ? "Enter the project URL, starting with https://"
      : null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (urlError) return;
    const config: CloudConfig = {
      supabaseUrl: url.trim(),
      supabaseAnonKey: key.trim(),
    };
    const local = readStoreSnapshot();
    if (hasContentData(local)) {
      const ok = await confirm({
        title: "Clear this device and load the cloud?",
        body: (
          <>
            This device has data ({contentSummary(local)}). Saving{" "}
            <strong>clears it</strong> and downloads whatever is in the project
            you entered. The data in the cloud is not changed.
          </>
        ),
        action: "Clear device and load cloud",
        danger: true,
      });
      if (!ok) return;
    }
    setState({ kind: "saving" });
    resetCloudSyncState();
    saveCloudConfig(config);
    // Always clear local and load from this cloud. Never upload on connect.
    const result = await connectAndSync();
    setDirty(false);
    setState(
      result.ok
        ? { kind: "saved", message: result.message }
        : { kind: "error", message: result.message }
    );
  };

  return (
    <form
      onSubmit={(e) => void handleSave(e)}
      className="max-w-xl space-y-4"
      noValidate
    >
      <SettingsField
        id="supabase-url"
        label="Supabase project URL"
        help="Only the base address, without /rest/v1 at the end."
        error={urlError}
      >
        <Input
          id="supabase-url"
          value={url}
          onChange={(e) => {
            setDirty(true);
            setState({ kind: "idle" });
            setUrl(e.target.value);
          }}
          placeholder="https://xxxx.supabase.co"
          autoComplete="off"
          aria-describedby="supabase-url-help"
          aria-invalid={!!urlError}
        />
      </SettingsField>
      <SettingsField
        id="supabase-key"
        label="Publishable (anon) key"
        help="From Supabase, Project Settings, API keys. Never enter the service_role key here."
      >
        <Input
          id="supabase-key"
          value={key}
          onChange={(e) => {
            setDirty(true);
            setState({ kind: "idle" });
            setKey(e.target.value);
          }}
          placeholder="sb_publishable_… or eyJhbGciOi…"
          autoComplete="off"
          aria-describedby="supabase-key-help"
        />
      </SettingsField>
      <SaveButton
        state={state}
        disabled={!url.trim() || !key.trim() || !!urlError}
      >
        Save and connect
      </SaveButton>
      <details className="text-sm text-slate-700">
        <summary className="flex min-h-11 cursor-pointer items-center font-medium text-teal-800">
          First-time setup
        </summary>
        <ol className="list-decimal space-y-1 pl-5">
          <li>
            Create a free project at{" "}
            <a
              className="text-teal-800 underline"
              href="https://supabase.com"
              target="_blank"
              rel="noreferrer"
            >
              supabase.com
            </a>{" "}
            and run <code className="text-xs">schema.sql</code>.
          </li>
          <li>Copy the project URL and the publishable (anon) key.</li>
          <li>
            Paste them above and tap Save and connect. This device is cleared
            and loads what is in that project.
          </li>
        </ol>
      </details>
      {confirmDialog}
    </form>
  );
}
