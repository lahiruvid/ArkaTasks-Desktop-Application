// Runs inside the Krossbooking window, before its pages. Asks Krossbooking for the cleaning
// list and the cleaning page of each day as the logged-in owner, and hands the texts to the
// app. Reads nothing else on the page.
(() => {
  const {
    origin,
    days,
    acceptLanguage,
    maxLength,
    listTimeout,
    tryAgainAfter,
  } = __SETTINGS__;
  if (window !== window.top || window.location.origin !== origin) return;

  let leaving = false;
  window.addEventListener("pagehide", () => {
    leaving = true;
  });

  const load = async (path, { headers, timeout } = {}) => {
    try {
      const response = await fetch(path, {
        credentials: "include",
        cache: "no-store",
        headers: { "Accept-Language": acceptLanguage, ...headers },
        signal: timeout ? AbortSignal.timeout(timeout) : undefined,
      });
      const text = await response.text();
      return { status: response.status, text: text.slice(0, maxLength) };
    } catch (error) {
      // As a server says it: 408 for no answer in time. 0: no connection.
      return { status: error?.name === "TimeoutError" ? 408 : 0, text: "" };
    }
  };

  const loadDay = async ({ day, list, page }) => {
    // Asked before the list, which the cleanings do not need. The header is the one of
    // Krossbooking's own page: only the rooms, without the menu.
    const rooms = await load(page, {
      headers: { "X-Requested-With": "XMLHttpRequest" },
    });
    const details = await load(list, { timeout: listTimeout });
    const reply = { day, page: rooms, list: details };
    // The next page asks again.
    if (leaving) return;
    await window.__TAURI_INTERNALS__.invoke("kb_list_received", { reply });
  };

  const loadAll = async () => {
    for (const day of days) await loadDay(day);
    // While the owner is still logging in.
    if (tryAgainAfter) setTimeout(loadAll, tryAgainAfter);
  };
  void loadAll();
})();
