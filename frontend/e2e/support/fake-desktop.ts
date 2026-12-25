/**
 * Pretends to be the Rust side of the desktop app (window.__TAURI_INTERNALS__), so the
 * desktop-only screens can be tested in a normal browser. The real app is tested in
 * desktop/e2e.
 */
import { expect, type Page } from "@playwright/test";

/** The account of a computer that used version 1.0.1 before. */
export const ACCOUNT = {
  id: "first",
  name: "Account 1",
  hotel_id: "demo-hotel",
};

/** Where the app waits for the browser. The last part is another one for every sign-in. */
export const SIGN_IN_ADDRESS =
  "http://127.0.0.1:4710/auth-callback/0123456789abcdef";

type Args = Record<string, unknown>;
type Handler = (args: Args) => unknown;

export type FakeDesktop = {
  /** Answers of the Rust commands. Throw a string or an object to make one fail. */
  commands: Record<string, Handler>;
  calls: { command: string; args: Args }[];
  emit: (event: string, payload?: unknown) => Promise<void>;
};

/**
 * Does something that syncs, and waits until the result is saved. Every start of the app syncs as
 * well: a test that goes on before that can meet this sync at any later moment.
 */
export async function untilSynced(
  { calls }: FakeDesktop,
  act: () => Promise<unknown>
): Promise<void> {
  const saved = () => calls.filter((c) => c.command === "kb_saved").length;
  const before = saved();
  await act();
  await expect.poll(saved).toBeGreaterThan(before);
}

export async function useFakeDesktop(page: Page): Promise<FakeDesktop> {
  const desktop: FakeDesktop = {
    calls: [],
    commands: {
      app_info: () => ({
        version: "1.0.6",
        update: { state: "off", new_version: null, last_check: null },
      }),
      connection_get: () => ({
        update_url: "",
        default_update_url: "https://updates.example.test/latest.json",
        sentry_dsn: "",
        has_default_sentry_dsn: false,
      }),
      connection_save: () => true,
      connection_set_supabase: () => null,
      heartbeat: () => null,
      kb_settings_get: () => ({
        accounts: [ACCOUNT],
      }),
      start_sign_in: () => SIGN_IN_ADDRESS,
      open_sign_in: () => null,
      take_auth_callback: () => null,
      finish_sign_in: () => null,
      report_problem: () => null,
      // Null: Sentry is off.
      replay_settings: () => null,
      replay_started: () => null,
      send_replay: () => null,
      kb_saved: () => null,
      save_files: () => null,
      open_saved: () => null,
      app_restart: () => null,
    },
    emit: (event, payload = null) =>
      page.evaluate(
        ([name, data]) => {
          const w = window as unknown as {
            __fakeEmit: (event: string, payload: unknown) => void;
          };
          w.__fakeEmit(name as string, data);
        },
        [event, payload] as const
      ),
  };
  await page.exposeFunction(
    "__fakeInvoke",
    async (
      command: string,
      args: Args
    ): Promise<{ ok?: unknown; error?: unknown }> => {
      desktop.calls.push({ command, args });
      const handler = desktop.commands[command];
      if (!handler) return { error: `unknown command ${command}` };
      try {
        return { ok: await handler(args) };
      } catch (e) {
        // Rust fails with a sentence, or with an object of one of its own types.
        return { error: e instanceof Error ? e.message : e };
      }
    }
  );
  await page.addInitScript(() => {
    type Listener = { event: string; handler: number };
    const callbacks = new Map<number, (data: unknown) => void>();
    const listeners = new Map<number, Listener>();
    let next = 1;
    const w = window as unknown as Record<string, unknown> & {
      __fakeInvoke: (
        command: string,
        args: unknown
      ) => Promise<{ ok?: unknown; error?: unknown }>;
    };
    w.isTauri = true;
    w.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener: (_event: string, id: number) => listeners.delete(id),
    };
    w.__TAURI_INTERNALS__ = {
      transformCallback: (callback: (data: unknown) => void) => {
        callbacks.set(next, callback);
        return next++;
      },
      invoke: async (command: string, args: Record<string, unknown>) => {
        if (command === "plugin:event|listen") {
          listeners.set(next, args as unknown as Listener);
          return next++;
        }
        if (command === "plugin:event|unlisten") return null;
        // A recording is not JSON.
        const isRaw = args instanceof Uint8Array;
        const text = isRaw ? new TextDecoder().decode(args) : "";
        const reply = await w.__fakeInvoke(command, isRaw ? { text } : args);
        if (reply.error !== undefined) throw reply.error;
        return reply.ok;
      },
    };
    w.__fakeEmit = (event: string, payload: unknown) => {
      for (const [id, l] of listeners)
        if (l.event === event)
          callbacks.get(l.handler)?.({ event, id, payload });
    };
  });
  return desktop;
}
