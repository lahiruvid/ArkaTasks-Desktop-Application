// Runs inside the Krossbooking window, before its pages. Asks Krossbooking for the cleaning
// list and the cleaning page of each day as the logged-in owner, and hands the texts to the
// app. Reads nothing else on the page.
(() => {
  const { origin, days, acceptLanguage, maxLength, tryAgainAfter } =
    __SETTINGS__;
  if (window !== window.top || window.location.origin !== origin) return;

  let leaving = false;
  window.addEventListener("pagehide", () => {
    leaving = true;
  });

  const load = async (path, headers = {}) => {
    try {
      const response = await fetch(path, {
        credentials: "include",
        cache: "no-store",
        headers: { "Accept-Language": acceptLanguage, ...headers },
      });
      const text = await response.text();
      return { status: response.status, text: text.slice(0, maxLength) };
    } catch {
      // No connection: status 0 says so.
      return { status: 0, text: "" };
    }
  };

  const loadDay = async ({ day, list, page }) => {
    const reply = {
      day,
      list: await load(list),
      // As Krossbooking's own page asks for it: only the rooms, without the menu.
      page: await load(page, { "X-Requested-With": "XMLHttpRequest" }),
    };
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
