/**
 * Desktop app: records the screen for Sentry (session replay), to see what happened before a
 * problem. Text, inputs and pictures are hidden here, before anything leaves the page.
 *
 * Every session with a problem is sent, from a minute before it, and one in ten of the others.
 * The problems themselves come from Rust (`report-problem.ts`, telemetry.rs), which says when
 * there is a new one.
 */

import {
  createTransport,
  getReplay,
  init,
  replayIntegration,
  type BrowserOptions,
} from "@sentry/react";
import {
  getReplaySettings,
  onIssue,
  sendReplay,
  tellReplay,
} from "@/lib/desktop";

const SESSIONS_WITH_PROBLEM = 1;
const OTHER_SESSIONS = 0.1;
/** A recording ends after an hour or a long pause, and the next one has another number. */
const CHECK_NUMBER_EVERY = 5_000;

/** The page may not reach Sentry itself (Content Security Policy). */
const throughRust: BrowserOptions["transport"] = (options) =>
  createTransport(options, async ({ body }) => {
    await sendReplay(
      typeof body === "string" ? new TextEncoder().encode(body) : body
    );
    return { statusCode: 200 };
  });

const PRIVACY: Parameters<typeof replayIntegration>[0] = {
  maskAllText: true,
  maskAllInputs: true,
  blockAllMedia: true,
  maskAttributes: ["title", "placeholder", "aria-label", "alt"],
  // Their address has a phone number and the text of the message.
  block: ['a[href*="wa.me"]'],
};

/** By itself Sentry collects all of this, for example the address of the computer. */
const COLLECT: BrowserOptions["dataCollection"] = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  databaseQueryData: false,
  stackFrameVariables: false,
};

/** Does nothing when Sentry is off. */
export async function startReplay(): Promise<void> {
  const settings = await getReplaySettings();
  if (!settings) return;
  init({
    ...settings,
    transport: throughRust,
    // Only recordings come from here. Rust sends the problems, each of them once.
    defaultIntegrations: false,
    beforeSend: () => null,
    sendClientReports: false,
    dataCollection: COLLECT,
    replaysOnErrorSampleRate: SESSIONS_WITH_PROBLEM,
    replaysSessionSampleRate: OTHER_SESSIONS,
    integrations: [
      // Compressing needs a worker from a blob, which the page may not start.
      replayIntegration({ ...PRIVACY, useCompression: false }),
    ],
  });
  const replay = getReplay();
  if (!replay) throw new Error("The recording did not start.");
  let told = "";
  const tellNumber = () => {
    const number = replay.getReplayId() ?? "";
    if (number === told) return;
    told = number;
    void tellReplay(number);
  };
  tellNumber();
  window.setInterval(tellNumber, CHECK_NUMBER_EVERY);
  await onIssue(() => void replay.flush());
}
