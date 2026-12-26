/**
 * A fake Supabase and cleaning API for the browser tests. Everything runs inside
 * Playwright's request interception: no network, no real data.
 */
import { expect, type Page, type Route } from "@playwright/test";

export const SUPABASE_URL = "https://project.example.test";
export const ADMIN_EMAIL = "owner@example.com";

type Row = Record<string, unknown>;

export type FakeCloud = {
  /** public.app_state row 'main'. */
  appState: { payload: Row; updated_at: string } | null;
  /** Rows returned for GET /rest/v1/<table>. */
  tables: Record<string, Row[]>;
  /** Replies for POST /rest/v1/rpc/<name>. */
  rpc: Record<string, (args: Row) => unknown>;
  /** Tables that do not exist yet in this project (PostgREST answers 404). */
  missingTables: Set<string>;
  /** Every request the page made, for assertions. */
  requests: { method: string; path: string; body: unknown }[];
  /** Answer of POST /api/cleans. */
  cleanStatus: number;
  employeeHome: Row;
  /** What the database's triggers do with an upload. */
  beforeSave: (payload: Row) => Row;
  /**
   * Null: it answers. "no-internet": nobody answers. A number: every request gets this HTTP
   * status. "unreadable": the error page of a broken server, which a web page cannot read.
   */
  outage: "no-internet" | "unreadable" | number | null;
};

/** yyyy-MM-dd in the test time zone, offset in days from today. */
export function day(offset: number): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(
    d
  );
}

const place = (id: string, name: string, extra: Row = {}): Row => ({
  id,
  owner: "Owner One",
  name,
  size: "Bilocale",
  beds: 3,
  single_beds: 1,
  double_beds: 2,
  pillow_covers_single: 1,
  pillow_covers_double: 2,
  extra_pillows: 0,
  owner_amount: 60,
  employee_pay_amount: 30,
  amount: 60,
  single_sheet_cost: 3,
  double_sheet_cost: 5,
  extra_sheet_cost: 0,
  pillow_cost: 1,
  extra_costs: [],
  other_cost: 0,
  bedsheet_cost: 13,
  product_cost: 0,
  archived: false,
  created_at: "2026-01-01T08:00:00.000Z",
  updated_at: "2026-01-01T08:00:00.000Z",
  ...extra,
});

const job = (
  id: string,
  placeRow: Row,
  date: string,
  cleaners: [string, string][],
  extra: Row = {}
): Row => ({
  id,
  property_id: placeRow.id,
  date,
  status: "pending",
  linen_cost: 13,
  product_cost: 0,
  charged_amount: 60,
  employee_pay_amount: 30,
  place_name: placeRow.name,
  owner_name: placeRow.owner,
  place_size: "Bilocale",
  single_beds: 1,
  double_beds: 2,
  pillow_covers_single: 1,
  pillow_covers_double: 4,
  extra_pillows: 0,
  extra_sheet_cost: 0,
  job_assignments: cleaners.map(([employee_id, employee_name], i) => ({
    id: `${id}-a${i}`,
    job_id: id,
    employee_id,
    employee_name,
  })),
  created_at: "2026-01-02T08:00:00.000Z",
  updated_at: "2026-01-02T08:00:00.000Z",
  ...extra,
});

export function sampleData(): Row {
  const places = [
    place("p_aurora", "Casa Aurora"),
    place("p_belvedere", "Belvedere Loft"),
    place("p_corte", "Corte Verde Apartment with a long name", {
      owner: "Owner Two",
    }),
    place("p_duomo", "Duomo Studio", {
      owner: "Owner Two",
      size: "Monolocale",
    }),
  ];
  const [aurora, belvedere, corte] = places;
  return {
    properties: places,
    employees: [
      {
        id: "e_anna",
        name: "Anna Example",
        phone: "390000000001",
        email: "anna@example.com",
        color_code: "#0d9488",
        archived: false,
      },
      {
        id: "e_bruno",
        name: "Bruno Example",
        phone: "390000000002",
        email: null,
        color_code: "#7c3aed",
        archived: false,
      },
      {
        id: "e_carla",
        name: "Carla Example",
        phone: null,
        email: null,
        color_code: "#ea580c",
        archived: false,
      },
    ],
    jobs: [
      job("j1", aurora, day(0), [["e_anna", "Anna Example"]], {
        notes: "Keys with reception",
      }),
      job(
        "j2",
        belvedere,
        day(0),
        [
          ["e_bruno", "Bruno Example"],
          ["e_carla", "Carla Example"],
        ],
        { status: "completed" }
      ),
      job("j3", corte, day(0), [["e_anna", "Anna Example"]]),
      job("j4", aurora, day(1), [["e_bruno", "Bruno Example"]]),
      job("j5", aurora, day(-10), [["e_bruno", "Bruno Example"]]),
    ],
    owners: [
      {
        id: "o_1",
        name: "Owner One",
        whatsapp: "390000000011",
        archived: false,
      },
      { id: "o_2", name: "Owner Two", whatsapp: null, archived: false },
    ],
    default_schedule: {},
    settings: { company_name: "Example Cleaning", whatsapp: "390000000099" },
  };
}

/** The only code of a Google sign-in that this Supabase trades for a session. */
export const GOOD_CODE = "good-code";
const REFRESH_TOKEN = "refresh";

function fakeJwt(email: string): string {
  const part = (value: Row) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 6 * 3600;
  return `${part({ alg: "none" })}.${part({ sub: "00000000-0000-4000-8000-000000000001", email, exp, role: "authenticated" })}.sig`;
}

const sessionOf = (email: string): Row => ({
  access_token: fakeJwt(email),
  refresh_token: REFRESH_TOKEN,
  token_type: "bearer",
  expires_in: 21600,
  expires_at: Math.floor(Date.now() / 1000) + 21600,
  user: {
    id: "00000000-0000-4000-8000-000000000001",
    email,
    aud: "authenticated",
  },
});

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Allow-Methods": "*",
};

/** A place that an earlier sync has put into the cloud, with its job in today's list. */
export function addKrossbookingPlace(
  cloud: FakeCloud,
  id: string,
  name: string,
  details: Row = {}
) {
  const places = cloud.appState?.payload.properties as Row[];
  places.push({
    id: `kb_${id}`,
    name,
    owner: "",
    size: "",
    single_beds: 1,
    double_beds: 1,
    address: "Via Esempio 1",
    external_source: "krossbooking",
    external_key: `kb:${name.toLowerCase()}|via esempio 1`,
  });
  const jobs = cloud.appState?.payload.jobs as Row[];
  jobs.push({
    ...jobs[0],
    id: `j_kb_${id}`,
    property_id: `kb_${id}`,
    place_name: name,
    date: day(0),
    single_beds: 1,
    double_beds: 1,
    notes: null,
    job_assignments: [],
    krossbooking: {
      check_in_date: day(0),
      check_in_time: "15:00",
      listed_on: [day(0)],
      check_out: "",
      guests: 4,
      beds_type: "",
      notes: "",
      changed_at: "2026-01-02T08:00:00.000Z",
    },
    ...details,
  });
}

/** Like `delete_permanently` and its trigger in supabase/schema.sql, for the browser tests. */
export function addDeletePermanently(cloud: FakeCloud) {
  const deleted = { places: [] as string[], employees: [] as string[] };
  const lists = {
    place: { list: "properties", ids: deleted.places },
    employee: { list: "employees", ids: deleted.employees },
  };
  cloud.beforeSave = (payload) => {
    const next = { ...payload };
    for (const { list, ids } of Object.values(lists))
      next[list] = (payload[list] as Row[]).filter(
        (item) => !ids.includes(String(item.id))
      );
    return deleted.places.length + deleted.employees.length > 0
      ? { ...next, deleted }
      : next;
  };
  cloud.rpc.delete_permanently = ({ p_kind, p_id }) => {
    const { list, ids } = lists[p_kind as keyof typeof lists];
    const payload = cloud.appState?.payload ?? {};
    const item = (payload[list] as Row[]).find((i) => i.id === p_id);
    if (!item) return { status: "not_found" };
    if (!item.archived) return { status: "not_archived" };
    const own = (payload.jobs as Row[]).filter(
      (j) =>
        j.status !== "cancelled" &&
        (p_kind === "place"
          ? j.property_id === p_id
          : (j.job_assignments as Row[]).some((a) => a.employee_id === p_id))
    );
    const past = own.filter((j) => String(j.date) < day(0)).length;
    if (own.length > 0)
      return { status: "has_jobs", past, planned: own.length - past };
    ids.push(String(p_id));
    if (cloud.appState)
      cloud.appState.payload = cloud.beforeSave(cloud.appState.payload);
    return { status: "deleted" };
  };
}

/** The app was closed for some hours: the token of its session is over. */
export const expireToken = (page: Page) =>
  page.evaluate(() => {
    const key = "arkatasks-auth";
    const session = JSON.parse(localStorage.getItem(key) ?? "{}") as Row;
    const before = Math.floor(Date.now() / 1000) - 7200;
    localStorage.setItem(
      key,
      JSON.stringify({ ...session, expires_at: before })
    );
  });

/** The list of who may sign in answers like PostgREST, with one row for each Gmail. */
function accessList(
  cloud: FakeCloud,
  method: string,
  url: URL,
  body: unknown
): [status: number, reply: unknown] {
  const rows = (cloud.tables.access_allowlist ??= []);
  const filters = [...url.searchParams].filter(([, v]) => v.startsWith("eq."));
  const isMeant = (row: Row) =>
    filters.every(([column, value]) => `eq.${String(row[column])}` === value);
  const meant = rows.filter(isMeant);
  if (method === "GET") return [200, meant];
  if (method === "DELETE") {
    cloud.tables.access_allowlist = rows.filter((row) => !isMeant(row));
    return [204, undefined];
  }
  if (method === "PATCH") {
    for (const row of meant) Object.assign(row, body);
    return [200, meant];
  }
  const next = body as Row;
  const same = rows.find((row) => row.email === next.email);
  if (same && !url.searchParams.has("on_conflict"))
    return [409, { code: "23505", message: "duplicate key value" }];
  if (same) Object.assign(same, next);
  else rows.push(next);
  return [201, undefined];
}

/** Installs the fake cloud and signs in. Call before the first page.goto(). */
export async function useFakeCloud(
  page: Page,
  options: {
    role?: "admin" | "employee" | "none";
    data?: Row;
    signedIn?: boolean;
    /** The cloud of another page, which is another computer then. */
    shared?: FakeCloud;
  } = {}
): Promise<FakeCloud> {
  const role = options.role ?? "admin";
  const email = role === "admin" ? ADMIN_EMAIL : "anna@example.com";
  const cloud: FakeCloud = options.shared ?? {
    appState: {
      payload: options.data ?? sampleData(),
      updated_at: "2026-01-02T08:00:00.000Z",
    },
    tables: {},
    rpc: {
      my_access: () =>
        role === "none"
          ? []
          : [
              {
                email,
                role,
                employee_id: role === "employee" ? "e_anna" : null,
                display_name: "Test",
              },
            ],
    },
    missingTables: new Set(),
    requests: [],
    cleanStatus: 202,
    beforeSave: (payload) => payload,
    outage: null,
    employeeHome: {
      employeeId: "e_anna",
      name: "Anna Example",
      phone: "390000000001",
      notifyWhatsapp: "390000000099",
      companyName: "Example Cleaning",
      todayDate: day(0),
      tomorrowDate: day(1),
      today: [
        { apartmentId: "p_aurora", name: "Casa Aurora" },
        { apartmentId: "p_belvedere", name: "Belvedere Loft" },
        {
          apartmentId: "p_corte",
          name: "Corte Verde Apartment with a long name",
        },
      ],
      tomorrow: [{ apartmentId: "p_aurora", name: "Casa Aurora" }],
    },
  };

  const json = (route: Route, status: number, body: unknown) =>
    route.fulfill({
      status,
      headers: { ...cors, "Content-Type": "application/json" },
      body: body === undefined ? "" : JSON.stringify(body),
    });

  // A new window is not part of the page: without this it would open the real WhatsApp. A test
  // can give another answer.
  await page
    .context()
    .route("https://wa.me/**", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: "WhatsApp" })
    );
  await page.route(/^https?:\/\/(?!127\.0\.0\.1)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    let body: unknown = null;
    try {
      body = request.postDataJSON();
    } catch {
      body = request.postData();
    }
    cloud.requests.push({
      method: request.method(),
      path: `${url.pathname}${url.search}`,
      body,
    });
    if (cloud.outage === "no-internet")
      return route.abort("internetdisconnected");
    if (cloud.outage === "unreadable")
      return route.fulfill({ status: 522, body: "<html>" });
    if (cloud.outage)
      return json(route, cloud.outage, { message: "upstream problem" });

    if (url.pathname === "/api/login")
      return json(route, 200, cloud.employeeHome);
    if (url.pathname === "/api/cleans") {
      return cloud.cleanStatus < 300
        ? json(route, cloud.cleanStatus, { status: "accepted" })
        : json(route, cloud.cleanStatus, {
            error: "The server could not save this clean.",
          });
    }
    if (url.origin !== SUPABASE_URL)
      return json(route, 404, { message: "blocked in tests" });

    if (url.pathname === "/auth/v1/token") {
      const { auth_code, refresh_token } = body as Row;
      return auth_code === GOOD_CODE || refresh_token === REFRESH_TOKEN
        ? json(route, 200, sessionOf(email))
        : json(route, 400, { code: "bad_code", message: "invalid code" });
    }
    const rpc = /^\/rest\/v1\/rpc\/(\w+)$/.exec(url.pathname);
    if (rpc) {
      const handler = cloud.rpc[rpc[1]];
      return handler
        ? json(route, 200, handler((body ?? {}) as Row))
        : json(route, 404, {
            code: "PGRST202",
            message: `Could not find the function public.${rpc[1]}`,
          });
    }
    const table = /^\/rest\/v1\/(\w+)$/.exec(url.pathname)?.[1];
    if (table && cloud.missingTables.has(table)) {
      return json(route, 404, {
        code: "PGRST205",
        message: `Could not find the table 'public.${table}'`,
      });
    }
    if (table === "app_state") {
      if (request.method() === "GET")
        return json(route, 200, cloud.appState ? [cloud.appState] : []);
      const next = (Array.isArray(body) ? body[0] : body) as {
        payload: Row;
        updated_at: string;
      };
      cloud.appState = {
        payload: cloud.beforeSave(next.payload),
        updated_at: next.updated_at,
      };
      return json(route, 201, undefined);
    }
    if (table === "access_allowlist") {
      const [status, reply] = accessList(cloud, request.method(), url, body);
      return json(route, status, reply);
    }
    if (table) {
      if (request.method() === "GET")
        return json(route, 200, cloud.tables[table] ?? []);
      return json(route, 201, undefined);
    }
    return json(route, 200, {});
  });

  if (options.signedIn !== false) {
    await page.addInitScript(
      ([url, session]) => {
        localStorage.setItem(
          "dclean_cloud_config",
          JSON.stringify({
            supabaseUrl: url,
            supabaseAnonKey: "sb_publishable_example_key_000000",
          })
        );
        // Only the first page: after that the session is what the app made of it.
        if (localStorage.getItem("fake-signed-in")) return;
        localStorage.setItem("fake-signed-in", "1");
        localStorage.setItem("arkatasks-auth", session);
      },
      [SUPABASE_URL, JSON.stringify(sessionOf(email))] as const
    );
  } else {
    await page.addInitScript((url) => {
      localStorage.setItem(
        "dclean_cloud_config",
        JSON.stringify({
          supabaseUrl: url,
          supabaseAnonKey: "sb_publishable_example_key_000000",
        })
      );
    }, SUPABASE_URL);
  }
  return cloud;
}

/** The page itself must never scroll sideways; wide tables scroll inside their own box. */
export async function expectNoSidewaysScroll(page: Page) {
  const extra = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth
  );
  expect(extra, "horizontal page scroll in px").toBeLessThanOrEqual(0);
}
