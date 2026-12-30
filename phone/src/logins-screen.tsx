/** The Krossbooking logins: what the checks need to read the cleaning page of each hotel. */

import { useState, type FormEvent } from "react";
import { loginProblem, momentText, needsPassword, type Login } from "./day";
import { BackIcon } from "./icons";
import { removeLogin, saveLogin, type SavedLogin } from "./supabase";

/** What the developer has to know comes after a colon. */
const FAILURES: Record<NonNullable<SavedLogin["problem"]>, string> = {
  address:
    "This is not a Krossbooking address. It looks like your-hotel.krossbooking.com.",
  login: "Krossbooking says that the username or the password is wrong.",
  refused:
    "Krossbooking does not accept this login. Check the address. Then log in there yourself: it may want a new password or a code. For your developer:",
  blocked: "Krossbooking does not let ArkaTasks in. Try again later.",
  "no-answer": "Krossbooking did not answer. Check the address and try again.",
  changed:
    "ArkaTasks does not understand Krossbooking's answer. Check the address. If it is right, tell your developer:",
};

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? "" : "s"}`;

const PLAIN = {
  autoCapitalize: "none",
  autoCorrect: "off",
  spellCheck: false,
  required: true,
} as const;

/** `login`: only its password is new. */
function LoginForm({
  login,
  onSaved,
  onCancel,
}: {
  login?: Login;
  onSaved: (message: string) => Promise<void>;
  onCancel?: () => void;
}) {
  const [isShown, setIsShown] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  const send = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Not kept by React: it would write the password into the page.
    const typed = new FormData(event.currentTarget);
    const text = (name: string) => String(typed.get(name) ?? "");
    setIsBusy(true);
    setFailure(null);
    try {
      const saved = await saveLogin({
        address: login?.hotelId ?? text("address"),
        username: login?.username ?? text("username"),
        password: text("password"),
      });
      if (saved.problem === null) {
        const name = login?.hotel ?? "The login";
        await onSaved(
          `${name} works: ${plural(saved.checkOuts, "check-out")} today.`
        );
        return;
      }
      const why = FAILURES[saved.problem];
      setFailure(why.endsWith(":") ? `${why} ${saved.detail}` : why);
    } catch (e) {
      setFailure(`That did not work: ${(e as Error).message}. Try again.`);
    }
    setIsBusy(false);
  };

  return (
    <form
      className="login-form"
      onSubmit={(event) => void send(event)}
      autoComplete="off"
    >
      {login ? null : (
        <>
          <label>
            Krossbooking address
            <input
              {...PLAIN}
              name="address"
              placeholder="your-hotel.krossbooking.com"
              inputMode="url"
              maxLength={200}
            />
          </label>
          <label>
            Username
            <input
              {...PLAIN}
              name="username"
              autoComplete="off"
              maxLength={200}
            />
          </label>
        </>
      )}
      <label>
        {login ? "New password" : "Password"}
        <input
          {...PLAIN}
          name="password"
          type={isShown ? "text" : "password"}
          autoComplete="new-password"
          maxLength={500}
        />
      </label>
      <label className="tick">
        <input
          type="checkbox"
          checked={isShown}
          onChange={(e) => setIsShown(e.target.checked)}
        />
        Show the password
      </label>
      {failure ? (
        <p className="problem" role="alert">
          {failure}
        </p>
      ) : null}
      <button type="submit" className="button" disabled={isBusy}>
        {isBusy ? "Testing… up to a minute" : "Test and save"}
      </button>
      {onCancel ? (
        <button
          type="button"
          className="link"
          disabled={isBusy}
          onClick={onCancel}
        >
          Cancel
        </button>
      ) : null}
      <p className="small">
        The password is stored encrypted. Nobody can read it here again.
      </p>
    </form>
  );
}

function LoginCard({
  login,
  today,
  onChanged,
}: {
  login: Login;
  today: string;
  onChanged: (message: string) => Promise<void>;
}) {
  const problem = loginProblem(login, today);
  const [open, setOpen] = useState<"password" | "remove" | null>(
    needsPassword(login) ? "password" : null
  );
  const [failure, setFailure] = useState<string | null>(null);
  const close = () => setOpen(null);

  const remove = async () => {
    try {
      await removeLogin(login.id);
      await onChanged(`${login.hotel} is removed.`);
    } catch {
      setFailure("No connection. Try again.");
    }
  };

  return (
    <li className={`login ${problem ? "is-broken" : ""}`}>
      <h2>{login.hotel}</h2>
      <p>
        {login.hotelId}.krossbooking.com
        <br />
        Username: {login.username}
      </p>
      <p className="state">
        {problem ??
          (login.readAt
            ? `Works. Read at ${momentText(login.readAt, today)}.`
            : "Saved. The next check reads it.")}
      </p>
      {login.detail ? (
        <p className="detail">For your developer: {login.detail}</p>
      ) : null}
      {open === "password" ? (
        <LoginForm
          login={login}
          onSaved={async (message) => {
            close();
            await onChanged(message);
          }}
          onCancel={close}
        />
      ) : open === "remove" ? (
        <>
          <p>Remove it? You get no more alerts from {login.hotel}.</p>
          {failure ? (
            <p className="problem" role="alert">
              {failure}
            </p>
          ) : null}
          <div className="two">
            <button
              type="button"
              className="button red"
              onClick={() => void remove()}
            >
              Remove
            </button>
            <button type="button" className="button outline" onClick={close}>
              Keep
            </button>
          </div>
        </>
      ) : (
        <div className="two">
          <button
            type="button"
            className="button outline"
            onClick={() => setOpen("password")}
          >
            New password
          </button>
          <button
            type="button"
            className="button outline"
            onClick={() => setOpen("remove")}
          >
            Remove
          </button>
        </div>
      )}
    </li>
  );
}

export function LoginsScreen({
  logins,
  today,
  onChanged,
  onBack,
}: {
  logins: Login[];
  today: string;
  /** Reads the logins again. */
  onChanged: () => Promise<void>;
  onBack: () => void;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(logins.length === 0);
  const say = async (text: string) => {
    setMessage(text);
    await onChanged();
  };
  return (
    <main className="day logins">
      <button type="button" className="back" onClick={onBack}>
        <BackIcon />
        Today
      </button>
      <h1>Krossbooking logins</h1>
      <p>
        ArkaTasks looks at the cleaning page of each hotel every 15 minutes from
        8:00 to 19:00.
      </p>
      {message ? (
        <p className="note good" role="status">
          {message}
        </p>
      ) : null}
      <ul>
        {logins.map((login) => (
          <LoginCard
            key={login.id}
            login={login}
            today={today}
            onChanged={say}
          />
        ))}
      </ul>
      {isAdding ? (
        <section className="login">
          <h2>Add a login</h2>
          <LoginForm
            onSaved={async (text) => {
              setIsAdding(false);
              await say(text);
            }}
            onCancel={logins.length > 0 ? () => setIsAdding(false) : undefined}
          />
        </section>
      ) : (
        <button
          type="button"
          className="button"
          onClick={() => {
            setMessage(null);
            setIsAdding(true);
          }}
        >
          Add a login
        </button>
      )}
    </main>
  );
}
