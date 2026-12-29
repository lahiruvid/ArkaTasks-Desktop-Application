import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { alertState, readKey, savePhone, showNumber } from "./alerts";
import type { Day } from "./day";
import { DayScreen } from "./day-screen";
import { needsHomeScreen } from "./device";
import {
  AddToHomeScreen,
  Loading,
  NoAccessScreen,
  SignIn,
  TurnOnAlerts,
} from "./screens";
import { markSeen, NoAccess, readDay, supabase } from "./supabase";

/** While the page is open. A push refreshes it at once. */
const REFRESH_EVERY = 60_000;

/** Google or Supabase sends the owner back with a reason when a sign-in fails. */
function takeSignInProblem(): string | null {
  const isFailed = new URLSearchParams(window.location.search).has("error");
  if (!isFailed) return null;
  window.history.replaceState(null, "", "/");
  return "The sign-in did not work. Try again.";
}

/** Null: signed out. Undefined: not known yet. */
function useSession(): Session | null | undefined {
  const [session, setSession] = useState<Session | null>();
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, next) =>
      setSession(next)
    );
    return () => data.subscription.unsubscribe();
  }, []);
  return session;
}

function useDay() {
  const [day, setDay] = useState<Day | null>(null);
  const [problem, setProblem] = useState<"no-access" | "offline" | null>(null);
  const newest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const next = await readDay();
      // A slow answer must not replace a newer one.
      if (mine !== newest.current) return;
      setDay(next);
      setProblem(null);
      void showNumber(next.places.filter((p) => p.isNew).length);
    } catch (e) {
      if (mine === newest.current)
        setProblem(e instanceof NoAccess ? "no-access" : "offline");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const ifVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(ifVisible, REFRESH_EVERY);
    const worker = navigator.serviceWorker as
      ServiceWorkerContainer | undefined;
    document.addEventListener("visibilitychange", ifVisible);
    window.addEventListener("online", ifVisible);
    worker?.addEventListener("message", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", ifVisible);
      window.removeEventListener("online", ifVisible);
      worker?.removeEventListener("message", refresh);
    };
  }, [refresh]);

  return { day, problem, refresh };
}

function Owner({ email }: { email: string }) {
  const { day, problem, refresh } = useDay();
  const [alerts, setAlerts] = useState<
    ReturnType<typeof alertState> | "failed"
  >(alertState);
  const [isAsked, setIsAsked] = useState(false);

  // At every start, because the address of a phone can change.
  useEffect(() => {
    if (alertState() !== "on") return;
    readKey()
      .then(savePhone)
      .catch(() => setAlerts("failed"));
  }, []);

  if (problem === "no-access") return <NoAccessScreen email={email} />;
  if (!day)
    return problem === "offline" ? (
      <main className="screen center">
        <p>No connection.</p>
        <button type="button" className="button" onClick={() => void refresh()}>
          Try again
        </button>
      </main>
    ) : (
      <Loading />
    );
  if (alerts === "ask" && !isAsked)
    return (
      <TurnOnAlerts
        onDone={() => {
          setIsAsked(true);
          setAlerts(alertState());
        }}
      />
    );
  return (
    <DayScreen
      day={day}
      isOffline={problem === "offline"}
      alerts={alerts}
      onSeen={async (jobId) => {
        await markSeen(jobId);
        await refresh();
      }}
    />
  );
}

export function App() {
  const session = useSession();
  const [signInProblem] = useState(takeSignInProblem);
  if (needsHomeScreen()) return <AddToHomeScreen />;
  if (session === undefined) return <Loading />;
  if (!session) return <SignIn problem={signInProblem} />;
  // Another person: nothing of the one before stays.
  return <Owner key={session.user.id} email={session.user.email ?? ""} />;
}
