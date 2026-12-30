import { guestsText, timeTexts, type Cleaner, type Place } from "./day";
import { DoneIcon, DoubleBed, OutIcon, SingleBed } from "./icons";

const FALLBACK_COLOR = "#0d9488";

function Beds({ place, inWords }: { place: Place; inWords: boolean }) {
  const { singleBeds, doubleBeds } = place;
  // Nobody has typed them in yet.
  if (singleBeds + doubleBeds === 0) return null;
  const kinds = [
    { count: singleBeds, word: "single", Icon: SingleBed },
    { count: doubleBeds, word: "double", Icon: DoubleBed },
  ];
  return (
    <p className="beds">
      {kinds.map(({ count, word, Icon }) => (
        <span key={word} className={count === 0 ? "none" : undefined}>
          <Icon />
          <strong>{count}</strong>
          <span className={inWords ? undefined : "only-read"}>{word}</span>
        </span>
      ))}
    </p>
  );
}

function Cleaners({ cleaners }: { cleaners: Cleaner[] }) {
  const [first, ...others] = cleaners;
  if (!first) return <p className="cleaners no-cleaner">No cleaner yet</p>;
  const color = (c: Cleaner) => ({ background: c.color || FALLBACK_COLOR });
  if (others.length === 0)
    return (
      <p className="cleaners">
        <span className="avatar" style={color(first)} aria-hidden>
          {first.name.trim().charAt(0).toUpperCase()}
        </span>
        {first.name}
      </p>
    );
  return (
    <p className="cleaners several">
      {cleaners.map((c, i) => (
        <span key={i}>
          <span className="dot" style={color(c)} aria-hidden />
          {/* Several names have to fit next to each other. */}
          {c.name.trim().split(/\s+/)[0]}
          {i < cleaners.length - 1 ? "," : ""}
        </span>
      ))}
    </p>
  );
}

function Tag({ place, today }: { place: Place; today: string }) {
  if (place.alertId !== null) return <p className="tag new">New check-in</p>;
  if (!place.isKrossbooking) return null;
  return place.checkInDate === today ? (
    <p className="tag same-day">Same-day check-in</p>
  ) : (
    <p className="tag">Krossbooking</p>
  );
}

/** One place, like its card on the desktop dashboard. */
export function PlaceCard({
  place,
  today,
  isPlanned,
  children,
}: {
  place: Place;
  today: string;
  /** The owner planned this day on the computer, so a place without a cleaner stands out. */
  isPlanned: boolean;
  /** The OK button of a new check-in */
  children?: React.ReactNode;
}) {
  const [out, checkIn] = timeTexts(place, today);
  const isNew = place.alertId !== null;
  const kind = isNew ? "is-new" : place.isCleaned ? "is-cleaned" : "";
  return (
    <li className={`card ${kind}`}>
      <h3>
        {place.name}
        {place.isCleaned ? <DoneIcon /> : null}
      </h3>
      <Tag place={place} today={today} />
      <Beds place={place} inWords={isNew} />
      {place.isKrossbooking ? (
        <div className="times">
          <OutIcon />
          <p>
            <strong>{out}</strong>
            <strong>{checkIn}</strong>
            {place.guests ? <span>{guestsText(place.guests)}</span> : null}
          </p>
        </div>
      ) : null}
      {isPlanned ? <Cleaners cleaners={place.cleaners} /> : null}
      {children}
    </li>
  );
}
