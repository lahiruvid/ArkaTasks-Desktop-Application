// Runs inside the Krossbooking window, before its pages. Asks Krossbooking for the cleaning
// lists as the logged-in owner and hands the texts to the app. Reads nothing else on the page.
(() => {
  const { origin, lists, maxLength, tryAgainAfter } = __SETTINGS__;
  if (window !== window.top || window.location.origin !== origin) return;

  let leaving = false;
  window.addEventListener("pagehide", () => {
    leaving = true;
  });

  const load = async ({ day, path }) => {
    const reply = { day, status: 0, text: "" };
    try {
      const response = await fetch(path, {
        credentials: "include",
        cache: "no-store",
      });
      const text = await response.text();
      reply.status = response.status;
      reply.text = text.slice(0, maxLength);
    } catch {
      // No connection: status 0 says so.
    }
    // The next page asks again.
    if (leaving) return;
    await window.__TAURI_INTERNALS__.invoke("kb_list_received", reply);
  };

  const loadAll = async () => {
    for (const list of lists) await load(list);
    // While the owner is still logging in.
    if (tryAgainAfter) setTimeout(loadAll, tryAgainAfter);
  };
  void loadAll();
})();
