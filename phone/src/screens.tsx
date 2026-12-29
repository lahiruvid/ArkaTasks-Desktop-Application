/** The pages before the plan of the day: home screen, sign-in and alerts. */

import { useEffect, useState } from "react";
import { readKey, signOut, turnOn } from "./alerts";
import { GoogleIcon, ShareIcon, Sun } from "./icons";
import { signIn } from "./supabase";

export function Loading() {
  return (
    <main className="screen center">
      <Sun size={96} />
      <p role="status">Loading…</p>
    </main>
  );
}

export function AddToHomeScreen() {
  return (
    <main className="screen center">
      <Sun size={128} />
      <h1>ArkaTasks</h1>
      <p>Put this page on your home screen first.</p>
      <ol className="steps">
        <li>
          Press <ShareIcon /> <strong>Share</strong>
        </li>
        <li>
          Press <strong>Add to Home Screen</strong>
        </li>
        <li>Open the sun on your home screen</li>
      </ol>
    </main>
  );
}

export function SignIn({ problem }: { problem: string | null }) {
  const [failure, setFailure] = useState(problem);
  const start = () =>
    signIn().catch(() => setFailure("No connection. Try again."));
  return (
    <main className="screen center">
      <Sun size={128} />
      <h1>ArkaTasks</h1>
      <p>Sign in with the same Google account as on the computer.</p>
      {failure ? <p className="problem">{failure}</p> : null}
      <div className="bottom">
        <button type="button" className="button outline" onClick={start}>
          <GoogleIcon />
          Continue with Google
        </button>
        <p className="small">
          Only the owner&apos;s account can open this page.
        </p>
      </div>
    </main>
  );
}

export function NoAccessScreen({ email }: { email: string }) {
  return (
    <main className="screen center">
      <Sun size={128} />
      <h1>No access</h1>
      <p>
        <strong>{email}</strong> is not the owner&apos;s account.
      </p>
      <div className="bottom">
        <button
          type="button"
          className="button outline"
          onClick={() => void signOut()}
        >
          Use another account
        </button>
      </div>
    </main>
  );
}

export function TurnOnAlerts({ onDone }: { onDone: () => void }) {
  const [key, setKey] = useState<string | null>(null);
  const [state, setState] = useState<"ready" | "busy" | "failed">("ready");

  useEffect(() => {
    readKey().then(setKey, () => setState("failed"));
  }, []);

  const start = async () => {
    setState("busy");
    try {
      // A new try also gets the key again.
      await turnOn(key ?? (await readKey()));
      onDone();
    } catch {
      setState("failed");
    }
  };

  return (
    <main className="screen alerts">
      <Sun size={104} />
      <h1>Get an alert when a guest is added today</h1>
      <p>
        If a place has a check-out today and a check-in is added, your phone
        tells you.
      </p>
      <div className="bottom">
        {state === "failed" ? (
          <p className="problem">The alerts could not be turned on.</p>
        ) : null}
        <button
          type="button"
          className="button"
          disabled={state === "busy" || (!key && state === "ready")}
          onClick={() => void start()}
        >
          {state === "busy"
            ? "One moment…"
            : state === "failed"
              ? "Try again"
              : "Turn on alerts"}
        </button>
        {state === "failed" ? (
          <button type="button" className="link" onClick={onDone}>
            Go on without alerts
          </button>
        ) : (
          <p className="small">Then press Allow on the iPhone question.</p>
        )}
      </div>
    </main>
  );
}
