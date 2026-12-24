"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import {
  SettingsField,
  SettingsPart,
} from "@/components/settings/settings-section";
import {
  errorText,
  getDesktopConnection,
  isDesktopApp,
  restartApp,
  saveDesktopConnection,
  type DesktopConnection,
} from "@/lib/desktop";
import { reportProblem } from "@/lib/report-problem";

/** Update address and Sentry DSN. Only the desktop app has them. */
export function DesktopConnectionSettings() {
  const [connection, setConnection] = useState<DesktopConnection | null>(null);
  const [updateUrl, setUpdateUrl] = useState("");
  const [dsn, setDsn] = useState("");
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [needsRestart, setNeedsRestart] = useState(false);

  useEffect(() => {
    if (!isDesktopApp()) return;
    void getDesktopConnection()
      .then((c) => {
        setConnection(c);
        setUpdateUrl(c.update_url);
        setDsn(c.sentry_dsn);
      })
      .catch((e: unknown) =>
        reportProblem("settings", "Desktop settings not read", e)
      );
  }, []);

  if (!connection) return null;

  const notHttps = (value: string) =>
    value.trim() && !/^https:\/\/\S+$/.test(value.trim())
      ? "The address must start with https://"
      : null;
  const updateError = notHttps(updateUrl);
  const dsnError = notHttps(dsn);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (updateError || dsnError) return;
    setState({ kind: "saving" });
    try {
      const changed = await saveDesktopConnection(updateUrl, dsn);
      setNeedsRestart((before) => before || changed);
      setState({
        kind: "saved",
        message: changed ? "Saved, restart the app to use it." : "Saved.",
      });
    } catch (error) {
      setState({ kind: "error", message: errorText(error) });
    }
  };

  return (
    <SettingsPart
      title="Desktop app"
      help="Leave a field empty to use the built-in value."
    >
      <form
        onSubmit={(e) => void save(e)}
        className="max-w-xl space-y-4"
        noValidate
      >
        <SettingsField
          id="update-url"
          label="Update address"
          help="Where the app looks for a new version when it opens."
          error={updateError}
        >
          <Input
            id="update-url"
            value={updateUrl}
            onChange={(e) => {
              setState({ kind: "idle" });
              setUpdateUrl(e.target.value);
            }}
            placeholder={connection.default_update_url}
            aria-describedby="update-url-help"
            aria-invalid={!!updateError}
            autoComplete="off"
          />
        </SettingsField>
        <SettingsField
          id="sentry-dsn"
          label="Sentry DSN"
          help={
            connection.has_default_sentry_dsn
              ? "Where errors, logs and screen recordings go. Recordings hide all text. Empty: the built-in project."
              : "Where errors, logs and screen recordings go. Recordings hide all text. Empty: nothing is sent."
          }
          error={dsnError}
        >
          <Input
            id="sentry-dsn"
            value={dsn}
            onChange={(e) => {
              setState({ kind: "idle" });
              setDsn(e.target.value);
            }}
            aria-describedby="sentry-dsn-help"
            aria-invalid={!!dsnError}
            autoComplete="off"
          />
        </SettingsField>
        <SaveButton state={state} disabled={!!updateError || !!dsnError}>
          Save desktop settings
        </SaveButton>
        {needsRestart ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => void restartApp()}
          >
            Restart now
          </Button>
        ) : null}
      </form>
    </SettingsPart>
  );
}
