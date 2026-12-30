import { useState } from "react";
import { signOut, type AlertState } from "./alerts";
import {
  groups,
  loginProblem,
  longDayText,
  needsPassword,
  updatedText,
  type Day,
  type Place,
} from "./day";
import { Sun } from "./icons";
import { PlaceCard } from "./place-card";

/** What every card of the day has to know */
type OfDay = { today: string; isPlanned: boolean };

function NewCheckIn({
  place,
  ofDay,
  onSeen,
}: {
  place: Place;
  ofDay: OfDay;
  onSeen: () => Promise<void>;
}) {
  const [state, setState] = useState<"ready" | "busy" | "failed">("ready");
  const press = async () => {
    setState("busy");
    try {
      await onSeen();
    } catch {
      setState("failed");
    }
  };
  return (
    <PlaceCard place={place} {...ofDay}>
      {state === "failed" ? <p>No connection. Press OK again.</p> : null}
      <button
        type="button"
        className="button white"
        disabled={state === "busy"}
        onClick={() => void press()}
      >
        OK, I saw it
      </button>
    </PlaceCard>
  );
}

function Section({
  title,
  places,
  ofDay,
}: {
  title: string;
  places: Place[];
  ofDay: OfDay;
}) {
  if (places.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <ul className="cards">
        {places.map((p) => (
          <PlaceCard key={p.key} place={p} {...ofDay} />
        ))}
      </ul>
    </section>
  );
}

const ALERTS_OFF: Partial<Record<AlertState, string>> = {
  blocked:
    "Alerts are off. Open the iPhone's Settings, Notifications, ArkaTasks and allow them.",
  "not-possible": "This browser cannot show alerts.",
  ask: "Alerts are off.",
};

export function DayScreen({
  day,
  isOffline,
  alerts,
  onSeen,
  onOpenLogins,
}: {
  day: Day;
  isOffline: boolean;
  alerts: AlertState | "failed";
  onSeen: (alertId: number) => Promise<void>;
  onOpenLogins: () => void;
}) {
  const { added, today, later } = groups(day);
  const { places, logins } = day;
  const checkIns = places.filter((p) => p.checkInDate === day.day).length;
  const counts = [
    { count: places.length, word: "places" },
    { count: checkIns, word: "check-in today" },
    { count: places.length - checkIns, word: "later" },
  ];
  const ofDay = {
    today: day.day,
    isPlanned: places.some((p) => p.cleaners.length > 0),
  };
  const notes = [
    isOffline ? "No connection. This is what the phone knew last." : null,
    alerts === "failed"
      ? "Alerts do not work now. Close ArkaTasks and open it again."
      : (ALERTS_OFF[alerts] ?? null),
  ].filter((text) => text !== null);
  const broken = logins.flatMap((login) => {
    const problem = isOffline ? null : loginProblem(login, day.day);
    return problem ? [{ login, problem }] : [];
  });

  return (
    <main className="day">
      <header>
        <Sun size={50} />
        <div>
          <p className="app-name">ArkaTasks</p>
          <p className="updated">{updatedText(day)}</p>
        </div>
      </header>
      <section className="summary">
        <h1>Today, {longDayText(day.day)}</h1>
        <ul>
          {counts.map(({ count, word }) => (
            <li key={word}>
              <strong>{count}</strong> {word}
            </li>
          ))}
        </ul>
      </section>
      {added.length > 0 ? (
        <ul className="new-check-ins" aria-label="New check-ins">
          {added.map((p) => (
            <NewCheckIn
              key={p.key}
              place={p}
              ofDay={ofDay}
              onSeen={() => onSeen(p.alertId)}
            />
          ))}
        </ul>
      ) : null}
      {notes.map((text) => (
        <p key={text} className="note" role="status">
          {text}
        </p>
      ))}
      {broken.map(({ login, problem }) => (
        <div key={login.id} className="note" role="status">
          <p>
            No alerts from {login.hotel}. {problem}
          </p>
          {needsPassword(login) ? (
            <button type="button" className="button" onClick={onOpenLogins}>
              Type the new password
            </button>
          ) : null}
        </div>
      ))}
      {logins.length === 0 ? (
        <div className="note">
          <p>
            Add your Krossbooking login. Then your phone tells you when a
            check-in is added today.
          </p>
          <button type="button" className="button" onClick={onOpenLogins}>
            Add a login
          </button>
        </div>
      ) : null}
      <Section title="Check-in today" places={today} ofDay={ofDay} />
      <Section title="Check-in later" places={later} ofDay={ofDay} />
      {places.length === 0 && logins.length > 0 ? (
        <p className="empty">No places to clean today.</p>
      ) : null}
      <footer>
        <button type="button" className="link" onClick={onOpenLogins}>
          Krossbooking logins
        </button>
        <button type="button" className="link" onClick={() => void signOut()}>
          Sign out
        </button>
      </footer>
    </main>
  );
}
