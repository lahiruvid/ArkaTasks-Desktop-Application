/** A big company, all invented: 80 places, 16 of them from Krossbooking, and 20 employees. */
import { day, sampleData } from "./fake-cloud";

type Row = Record<string, unknown>;

export const LONG_PLACE = "Appartamento Porta Antica con Terrazza";
const LONG_EMPLOYEE = "Alessandra Colombo Ferrari";

const FIRST = ["Casa", "Suite", "Loft", "Villa", "Studio", "Attico"];
const SECOND = [
  "Aurora",
  "Bellini",
  "Navona",
  "Limone",
  "Canova",
  "Duomo",
  "Giulia",
  "Trevi",
  "Olivo",
  "Marina",
  "Rialto",
  "Verdi",
  "Luna",
  "Arco",
];
const EMPLOYEES = [
  "Maria Rossi",
  LONG_EMPLOYEE,
  "Luca Bianchi",
  "Nadia Wickramasinghe",
  "Sofia Conti",
  "Karim Perera",
  "Elena Ferri",
  "Marco Riva",
  "Giulia Sala",
  "Chiara Jayawardena",
  "Paolo Greco",
  "Teo Silva",
  "Anna Moretti",
  "Francesca De Santis",
  "Remo Fernando",
  "Clara Galli",
  "Davide Costa",
  "Sandra Rathnayake",
  "Matteo Villa",
  "Ilaria Monti",
];
const COLORS = ["#2563eb", "#be185d", "#c2410c", "#0f766e", "#7c3aed"];
const OWNERS = ["Owner One", "Owner Two", "Example Srl"];

/** Days until the next check-in, its time and the guests. */
const CHECK_INS: [number, string | null, number][] = [
  [0, "14:00", 4],
  [0, "15:00", 6],
  [0, "15:00", 2],
  [0, "16:00", 5],
  [0, "16:00", 3],
  [0, "17:00", 2],
  [0, null, 6],
  [0, null, 4],
  [1, "14:00", 2],
  [1, "16:00", 4],
  [1, null, 3],
  [2, "16:00", 6],
  [2, null, 2],
  [3, "15:00", 5],
  [4, "16:00", 10],
  [4, null, 2],
];
const WITHOUT_BEDS = [1, 3, 8];
const WITHOUT_CLEANER = [3, 6, 11];

const nameOf = (i: number) =>
  i === 3
    ? LONG_PLACE
    : `${FIRST[(i * 5 + Math.floor(i / 14)) % 6]} ${SECOND[(i * 3 + Math.floor(i / 14) * 5) % 14]}${i > 41 ? " 2" : ""}`;

export function manyPlaces(): Row {
  const data = sampleData();
  const [placeRow] = data.properties as Row[];
  const [jobRow] = data.jobs as Row[];
  const properties: Row[] = [];
  const jobs: Row[] = [];
  for (let i = 0; i < 80; i++) {
    const checkIn = CHECK_INS[i];
    const noBeds = WITHOUT_BEDS.includes(i);
    const beds = {
      single_beds: noBeds ? 0 : (i * 7) % 3,
      double_beds: noBeds ? 0 : 1 + ((i * 5) % 3),
    };
    const name = nameOf(i);
    const owner = OWNERS[i % 3];
    properties.push({
      ...placeRow,
      id: `p${i}`,
      name,
      owner,
      ...beds,
      ...(checkIn && {
        external_source: "krossbooking",
        external_key: `kb:${name.toLowerCase()}|`,
      }),
    });
    const hasCleaner = checkIn ? !WITHOUT_CLEANER.includes(i) : i % 11 !== 3;
    if (!checkIn && !hasCleaner) continue;
    const ids = !hasCleaner ? [] : i % 4 ? [i % 20] : [i % 20, (i + 7) % 20];
    jobs.push({
      ...jobRow,
      id: `j${i}`,
      property_id: `p${i}`,
      date: day(0),
      place_name: name,
      owner_name: owner,
      notes: null,
      ...beds,
      status: i % 7 === 5 && !checkIn ? "completed" : "pending",
      job_assignments: ids.map((e) => ({
        id: `a${i}-${e}`,
        employee_id: `e${e}`,
        employee_name: EMPLOYEES[e],
      })),
      ...(checkIn && {
        krossbooking: {
          check_in_date: day(checkIn[0]),
          check_in_time: checkIn[1],
          listed_on: [day(0)],
          guests: checkIn[2],
          check_out: i % 4 === 0 ? "10:00" : "",
          beds_type: "",
          notes: i === 2 ? "Baby cot in the wardrobe" : "",
          changed_at: "2026-01-02T08:00:00.000Z",
        },
      }),
    });
  }
  return {
    ...data,
    properties,
    jobs,
    employees: EMPLOYEES.map((name, i) => ({
      id: `e${i}`,
      name,
      phone: `3900000001${String(i).padStart(2, "0")}`,
      email: null,
      color_code: COLORS[i % COLORS.length],
      archived: false,
    })),
  };
}
