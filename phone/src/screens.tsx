/** The pages before the plan of the day: home screen, sign-in and alerts. */

import { useEffect, useState } from "react";
import { readKey, signOut, turnOn } from "./alerts";
import { isOnHomeScreen } from "./device";
import { GoogleIcon, ShareIcon, Sun } from "./icons";
import { signIn, signInWithCode } from "./supabase";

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
          Press <ShareIcon /> <strong>Share</strong>. You don&apos;t see it?
          Press <strong>•••</strong> first.
        </li>
        <li>
          Press <strong>Add to Home Screen</strong>, then <strong>Add</strong>
        </li>
        <li>Open the sun on your home screen</li>
      </ol>
    </main>
  );
}

export function SignIn({ hasFailed }: { hasFailed: boolean }) {
  const [failure, setFailure] = useState(
    hasFailed ? "The sign-in did not work. Try again." : null
  );
  /** Google is open in a window of its own, on top of this app. */
  const [isWaiting, setIsWaiting] = useState(false);
  const start = () => {
    setFailure(null);
    setIsWaiting(isOnHomeScreen());
    signIn().catch(() => setFailure("No connection. Try again."));
  };
  return (
    <main className="screen center">
      <Sun size={128} />
      <h1>ArkaTasks</h1>
      <p>Sign in with the same Google account as on the computer.</p>
      {failure ? (
        <p className="problem" role="alert">
          {failure}
        </p>
      ) : null}
      <div className="bottom">
        {isWaiting ? <PasteCode onFailure={setFailure} /> : null}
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

const looksLikeCode = (text: string) => /^[\w-]{20,200}$/.test(text);

/** The second half of a sign-in that ended in `GoogleWindow`. */
function PasteCode({ onFailure }: { onFailure: (text: string) => void }) {
  /** The iPhone did not let the button read what was copied. */
  const [isField, setIsField] = useState(false);

  const finish = async (text: string) => {
    const code = text.trim();
    if (!looksLikeCode(code)) {
      onFailure("This is not the code. Copy it in the window of Google.");
      return;
    }
    try {
      await signInWithCode(code);
    } catch {
      onFailure("This code does not work. Press Continue with Google again.");
    }
  };
  const paste = async () => {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      setIsField(true);
      return;
    }
    await finish(text);
  };

  return isField ? (
    <label className="paste">
      Hold your finger on the field, then press Paste
      <input
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => void finish(event.target.value)}
      />
    </label>
  ) : (
    <button type="button" className="button" onClick={() => void paste()}>
      Paste the code
    </button>
  );
}

/**
 * This page in the window that an iPhone opens for Google, on top of the app on the home screen.
 * The two share nothing, so this one cannot sign the app in: the owner takes the code along.
 * `code`: null when Google said no.
 */
export function GoogleWindow({ code }: { code: string | null }) {
  const [isCopied, setIsCopied] = useState(false);
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setIsCopied(true);
    } catch {
      // The code is on the page: it can be copied by hand.
    }
  };
  if (!code)
    return (
      <main className="screen center">
        <Sun size={128} />
        <h1>That did not work</h1>
        <p>Close this window and press Continue with Google again.</p>
      </main>
    );
  return (
    <main className="screen center">
      <Sun size={96} />
      <h1>Almost done</h1>
      <ol className="steps">
        <li>
          Press <strong>Copy the code</strong>
        </li>
        <li>
          Close this window: <strong>Done</strong> or <strong>✕</strong>
        </li>
        <li>
          Press <strong>Paste the code</strong>
        </li>
      </ol>
      <p className="code">{code}</p>
      <div className="bottom">
        <button
          type="button"
          className="button"
          onClick={() => void copy(code)}
        >
          {isCopied ? "Copied. Close this window" : "Copy the code"}
        </button>
        <p className="small">
          It works once and for 5 minutes. Never send it to anybody.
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
