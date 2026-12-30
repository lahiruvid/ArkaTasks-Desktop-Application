import type { Session } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { alertState, readKey, savePhone, showNumber } from "./alerts";
import type { Day } from "./day";
import { DayScreen } from "./day-screen";
import { needsHomeScreen } from "./device";
import { LoginsScreen } from "./logins-screen";
import {
  AddToHomeScreen,
  GoogleWindow,
  Loading,
  NoAccessScreen,
  SignIn,
  TurnOnAlerts,
} from "./screens";
import { markSeen, NoAccess, readDay, supabase } from "./supabase";

/** While the page is open. A push refreshes it at once. */
const REFRESH_EVERY = 60_000;

/** What Google sent the owner back with: a code, or the reason why it did not work. A sign-in
 * that worked has taken its code out of the address. */
function readGoogleAnswer(): { code: string | null } | null {
  const query = new URLSearchParams(window.location.search);
  return query.has("code") || query.has("error")
    ? { code: query.get("code") }
    : null;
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
  /** For the developer: it is not always the connection. */
  const [detail, setDetail] = useState("");
  const newest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    try {
      const next = await readDay();
      // A slow answer must not replace a newer one.
      if (mine !== newest.current) return;
      setDay(next);
      setProblem(null);
      void showNumber(next.places.filter((p) => p.alertId !== null).length);
    } catch (e) {
      if (mine !== newest.current) return;
      setProblem(e instanceof NoAccess ? "no-access" : "offline");
      setDetail((e as Error).message);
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

  return { day, problem, detail, refresh };
}

const LOGINS = "#logins";

const isLoginsAddress = () => window.location.hash === LOGINS;

/** In the address, so that the way back of a phone works too. */
function useIsLoginsOpen(): boolean {
  const [isOpen, setIsOpen] = useState(isLoginsAddress);
  useEffect(() => {
    const update = () => {
      setIsOpen(isLoginsAddress());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return isOpen;
}

function Owner({ email }: { email: string }) {
  const { day, problem, detail, refresh } = useDay();
  const isLoginsOpen = useIsLoginsOpen();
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
        <p className="small">{detail}</p>
      </main>
    ) : (
      <Loading />
    );
  if (isLoginsOpen)
    return (
      <LoginsScreen
        logins={day.logins}
        today={day.day}
        onChanged={refresh}
        onBack={() => (window.location.hash = "")}
      />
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
      onSeen={async (alertId) => {
        await markSeen(alertId);
        await refresh();
      }}
      onOpenLogins={() => (window.location.hash = LOGINS)}
    />
  );
}

export function App() {
  const session = useSession();
  const answer = readGoogleAnswer();
  if (needsHomeScreen())
    return answer ? <GoogleWindow code={answer.code} /> : <AddToHomeScreen />;
  if (session === undefined) return <Loading />;
  if (!session) return <SignIn hasFailed={answer !== null} />;
  // Another person: nothing of the one before stays.
  return <Owner key={session.user.id} email={session.user.email ?? ""} />;
}
