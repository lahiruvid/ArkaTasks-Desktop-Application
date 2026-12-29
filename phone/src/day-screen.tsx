import { useState } from "react";
import { signOut, type AlertState } from "./alerts";
import {
  groups,
  longDayText,
  problemText,
  updatedText,
  type Day,
  type Place,
} from "./day";
import { Sun } from "./icons";
import { PlaceCard } from "./place-card";

function NewCheckIn({
  place,
  today,
  onSeen,
}: {
  place: Place;
  today: string;
  onSeen: (jobId: string) => Promise<void>;
}) {
  const [state, setState] = useState<"ready" | "busy" | "failed">("ready");
  const press = async () => {
    setState("busy");
    try {
      await onSeen(place.jobId);
    } catch {
      setState("failed");
    }
  };
  return (
    <PlaceCard place={place} today={today}>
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
  today,
}: {
  title: string;
  places: Place[];
  today: string;
}) {
  if (places.length === 0) return null;
  return (
    <section>
      <h2>{title}</h2>
      <ul className="cards">
        {places.map((p) => (
          <PlaceCard key={p.jobId} place={p} today={today} />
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
}: {
  day: Day;
  isOffline: boolean;
  alerts: AlertState | "failed";
  onSeen: (jobId: string) => Promise<void>;
}) {
  const { added, today, later } = groups(day);
  const checkIns = day.places.filter((p) => p.checkInDate === day.day).length;
  const counts = [
    { count: day.places.length, word: "places" },
    { count: checkIns, word: "check-in today" },
    { count: day.places.length - checkIns, word: "later" },
  ];
  const notes = [
    isOffline ? "No connection. This is what the phone knew last." : null,
    isOffline ? null : problemText(day),
    alerts === "failed"
      ? "Alerts do not work now. Close ArkaTasks and open it again."
      : (ALERTS_OFF[alerts] ?? null),
  ].filter((text) => text !== null);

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
      {notes.map((text) => (
        <p key={text} className="note" role="status">
          {text}
        </p>
      ))}
      {added.length > 0 ? (
        <ul className="new-check-ins" aria-label="New check-ins">
          {added.map((p) => (
            <NewCheckIn
              key={p.jobId}
              place={p}
              today={day.day}
              onSeen={onSeen}
            />
          ))}
        </ul>
      ) : null}
      <Section title="Check-in today" places={today} today={day.day} />
      <Section title="Check-in later" places={later} today={day.day} />
      {day.places.length === 0 ? (
        <p className="empty">No places to clean today.</p>
      ) : null}
      <button type="button" className="link" onClick={() => void signOut()}>
        Sign out
      </button>
    </main>
  );
}
