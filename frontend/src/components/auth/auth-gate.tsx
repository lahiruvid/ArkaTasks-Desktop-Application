"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { Briefcase, Cloud, Loader2, UserRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/notice";
import { EmployeeTiles } from "@/components/employee/employee-tiles";
import { saveCloudConfig } from "@/lib/cloud-config";
import { onServerAnswer } from "@/lib/connection";
import { finishSignIn, isDesktopApp, onAuthCallback } from "@/lib/desktop";
import {
  finishDesktopSignIn,
  onSignedOut,
  resolveAuth,
  signInWithGoogle,
  signOut,
  type AuthSession,
  type SignInIntent,
} from "@/lib/auth";

type GateState =
  | { kind: "loading" }
  | { kind: "unconfigured" }
  | {
      kind: "signed-out";
      message?: string;
      error?: boolean;
      /** The sign-in did not finish: the button offers another try. */
      retry?: boolean;
    }
  | { kind: "ready"; session: AuthSession };

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-4 w-4" aria-hidden>
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}

export function AuthGate({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<GateState>({ kind: "loading" });
  const [busy, setBusy] = useState<SignInIntent | null>(null);
  const [cloudUrl, setCloudUrl] = useState(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  );
  const [cloudKey, setCloudKey] = useState("");

  /** True when somebody is signed in. */
  const refresh = useCallback(async (): Promise<boolean> => {
    const result = await resolveAuth();
    switch (result.status) {
      case "unconfigured":
        setState({ kind: "unconfigured" });
        break;
      case "signed-out":
        setState({ kind: "signed-out", message: result.message });
        break;
      case "denied":
        setState({ kind: "signed-out", message: result.message, error: true });
        break;
      case "error":
        setState({ kind: "signed-out", message: result.message, error: true });
        break;
      case "ok":
        setState({ kind: "ready", session: result.session });
        break;
    }
    return result.status === "ok";
  }, []);

  useEffect(() => {
    void refresh();
    // Wakes the free Supabase project if it was paused. Best effort.
    import("@/lib/cloud-keepalive")
      .then(({ maybeRunCloudKeepAlive }) => maybeRunCloudKeepAlive())
      .catch(() => undefined);
  }, [refresh]);

  // The access can be gone since the last check. After it the plan is not view only any more.
  useEffect(() => onServerAnswer(() => void refresh()), [refresh]);

  // The session can end while the app is open, for example with "Sign out" on another device.
  useEffect(
    () =>
      onSignedOut(() =>
        setState((current) =>
          current.kind === "ready"
            ? { kind: "signed-out", message: "You were signed out." }
            : current
        )
      ),
    []
  );

  // Desktop app: the browser has brought the answer of the sign-in.
  useEffect(() => {
    if (!isDesktopApp()) return;
    const finish = async () => {
      const outcome = await finishDesktopSignIn();
      if (outcome === "none") return;
      let isSignedIn = false;
      if (outcome === "ok") {
        setState({ kind: "loading" });
        isSignedIn = await refresh();
      } else {
        // Any web page can open an arkatasks:// link. A bad one must not close the app
        // of an owner who is already signed in.
        setState((current) =>
          current.kind === "ready"
            ? current
            : {
                kind: "signed-out",
                message: "Sign-in didn't finish.",
                error: true,
                retry: true,
              }
        );
      }
      // The browser tab waits for this.
      await finishSignIn(isSignedIn);
    };
    const listening = onAuthCallback(() => void finish());
    void finish();
    return () => {
      void listening.then((unlisten) => unlisten());
    };
  }, [refresh]);

  const startGoogle = async (intent: SignInIntent) => {
    setBusy(intent);
    if (isDesktopApp()) {
      // Before the browser opens: its answer must not be overwritten by this text.
      setState({
        kind: "signed-out",
        message:
          "Finish the Google sign-in in your browser. This window continues by itself.",
      });
    }
    const message = await signInWithGoogle(intent);
    // On the web, success means that the page has already left for Google.
    if (message || isDesktopApp()) setBusy(null);
    if (message)
      setState({
        kind: "signed-out",
        message,
        error: true,
        retry: isDesktopApp(),
      });
  };

  const handleSignOut = async () => {
    await signOut();
    setState({ kind: "signed-out", message: "Signed out." });
  };

  const handleConnect = (e: FormEvent) => {
    e.preventDefault();
    saveCloudConfig({ supabaseUrl: cloudUrl, supabaseAnonKey: cloudKey });
    setCloudKey("");
    setState({ kind: "loading" });
    void refresh();
  };

  if (state.kind === "loading") {
    return (
      <div
        role="status"
        className="flex min-h-screen items-center justify-center gap-2 bg-slate-50 text-base text-slate-600"
      >
        <Loader2
          className="h-5 w-5 animate-spin text-primary motion-reduce:animate-none"
          aria-hidden
        />
        Checking sign-in…
      </div>
    );
  }

  if (state.kind === "ready" && state.session.role === "employee") {
    return (
      <EmployeeTiles
        home={state.session}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (state.kind === "ready") {
    return <>{children}</>;
  }

  const isRetry = state.kind === "signed-out" && !!state.retry;
  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm space-y-6 rounded-2xl border bg-white p-6 shadow-sm sm:p-8">
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/favicon.svg"
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 rounded-xl shadow-sm"
          />
          <div>
            <h1 className="text-2xl font-black tracking-tight text-slate-900">
              ArkaTasks
            </h1>
            <p className="text-sm text-slate-600">Sign in to continue</p>
          </div>
        </div>

        {state.kind === "signed-out" && state.message ? (
          <Notice tone={state.error ? "error" : "success"}>
            {state.message}
          </Notice>
        ) : null}

        {state.kind === "unconfigured" ? (
          <form onSubmit={handleConnect} className="space-y-3">
            <p className="text-sm text-slate-600">
              This copy of the app is not connected to Supabase. Enter the
              project URL and the publishable (anon) key. Never enter the
              service_role key.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="cloud-url">Supabase project URL</Label>
              <Input
                id="cloud-url"
                value={cloudUrl}
                onChange={(e) => setCloudUrl(e.target.value)}
                placeholder="https://xxxx.supabase.co"
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="cloud-key">Publishable (anon) key</Label>
              <Input
                id="cloud-key"
                value={cloudKey}
                onChange={(e) => setCloudKey(e.target.value)}
                required
              />
            </div>
            <Button type="submit" className="w-full gap-2">
              <Cloud className="h-4 w-4" aria-hidden />
              Connect
            </Button>
          </form>
        ) : (
          <div className="space-y-3">
            <Button
              type="button"
              className="h-12 w-full gap-2"
              disabled={busy !== null}
              onClick={() => void startGoogle("owner")}
            >
              <span className="rounded-full bg-white p-0.5" aria-hidden>
                <GoogleMark />
              </span>
              {isRetry ? null : <Briefcase className="h-4 w-4" aria-hidden />}
              {busy === "owner"
                ? "Opening Google…"
                : isRetry
                  ? "Try again"
                  : "Owner sign-in with Google"}
            </Button>
            {/* The desktop app is for the owner. Cleaners use the web app on their phone. */}
            {isDesktopApp() ? null : (
              <Button
                type="button"
                variant="outline"
                className="h-12 w-full gap-2"
                disabled={busy !== null}
                onClick={() => void startGoogle("employee")}
              >
                <GoogleMark />
                <UserRound className="h-4 w-4" aria-hidden />
                {busy === "employee"
                  ? "Opening Google…"
                  : "Employee sign-in with Google"}
              </Button>
            )}
            <p className="text-sm text-slate-600">
              {isDesktopApp()
                ? "Your normal browser opens for the Google sign-in. Only emails on the ArkaTasks access list get in."
                : "Both use your Google account. Only emails on the ArkaTasks access list get in; the owner adds employees by Gmail in Employees."}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
