import type { FieldTimes } from "@/lib/field-times";

export type JobStatus = "pending" | "completed" | "cancelled";

/** Extra named cost line on a property (e.g. detergent, bags). */
export interface PropertyCostItem {
  id: string;
  label: string;
  amount: number;
}

export interface Owner {
  id: string;
  name: string;
  /** WhatsApp / mobile number (international format preferred) */
  whatsapp: string | null;
  /** Soft-delete — kept in backups and recoverable */
  archived?: boolean;
  updated_at?: string;
  field_times?: FieldTimes;
}

export type PropertySize =
  | "Camera"
  | "Monolocale"
  | "Bilocale"
  | "Trilocale"
  | "Quadrilocale"
  | "Quadrilocale +"
  /** @deprecated kept so existing client properties still load */
  | "Doppia"
  | "";

export interface Property {
  id: string;
  owner: string;
  name: string;
  /** Apartment size category */
  size: PropertySize;
  /** @deprecated prefer single_beds + double_beds; kept as total bed units */
  beds: number;
  single_beds: number;
  double_beds: number;
  /** Pillow covers needed per single bed */
  pillow_covers_single: number;
  /** Pillow covers needed per double bed */
  pillow_covers_double: number;
  /** Extra pillows beyond bed covers (count) */
  extra_pillows: number;
  /** What the owner is charged for a clean (EUR) */
  owner_amount: number;
  /** Total employee pay for this place per clean (EUR), split by team size */
  employee_pay_amount: number;
  /** @deprecated use owner_amount — kept in sync for older data */
  amount: number;
  /** Cost per single bed (EUR) */
  single_sheet_cost: number;
  /** Cost per double bed (EUR) */
  double_sheet_cost: number;
  /** Flat extra sheet cost for a clean (EUR) — Money section */
  extra_sheet_cost: number;
  /** Cost per extra pillow only — bed pillow covers are inventory, not billed */
  pillow_cost: number;
  /** Custom cost lines (label + price) */
  extra_costs: PropertyCostItem[];
  /** Sum of extra_costs — kept for job/product_cost snapshots */
  other_cost: number;
  /**
   * @deprecated legacy flat bedsheet total — kept for old data / reports.
   * Prefer single_sheet_cost + double_sheet_cost.
   */
  bedsheet_cost: number;
  /** @deprecated use other_cost / extra_costs */
  product_cost: number;
  archived?: boolean;
  created_at?: string;
  /** Bumped on edit/archive so sync can LWW soft-delete */
  updated_at?: string;
  /** When each field was changed, so that the newest price and the newest beds both stay. */
  field_times?: FieldTimes;
  /** Set on places from Krossbooking. Missing: the owner added the place by hand. */
  external_source?: "krossbooking";
  /** "kb:<room>|<address>". Also on a place added by hand that Krossbooking lists too. */
  external_key?: string;
  /** The account that listed this place first. Its id is only known on one computer. */
  external_account?: string;
  /** Its hotel in Krossbooking. Missing: nothing was synced since version 1.0.5. */
  external_hotel?: string;
  /** Krossbooking's own number of the room in `external_hotel`. It never changes. */
  external_room_id?: string;
  /** Street address, from Krossbooking or typed by the owner */
  address?: string;
  /** Last time a sync changed this place */
  external_synced_at?: string;
  /** Set when the owner merged this place into another one. It stays archived. */
  merged_into?: string;
}

export interface Employee {
  id: string;
  name: string;
  /** Display and WhatsApp only. Never used to sign in. */
  phone: string | null;
  /** Google (Gmail) address the employee signs in with. Copied to the Supabase allowlist. */
  email?: string | null;
  color_code: string;
  archived?: boolean;
  created_at?: string;
  updated_at?: string;
  field_times?: FieldTimes;
  /** kept optional for older records */
  hourly_rate?: number;
  is_active?: boolean;
}

/** Snapshot fields keep history even if place/cleaner is later archived */
export interface JobAssignment {
  id: string;
  job_id: string;
  employee_id: string;
  employee_name: string;
  employees?: Employee;
}

/** What the owner has to know about a cleaning that Krossbooking took off its list. */
export interface KrossbookingRemoval {
  /** yyyy-MM-dd */
  day: string;
  /** The ids of the employees who were planned. They have to be told. */
  cleaners: string[];
  /** The owner knows it: he has pressed "OK, I know". */
  is_seen?: boolean;
}

/** What Krossbooking's cleaning list says about one job: a place and its next check-in. */
export interface KrossbookingDetails {
  /** yyyy-MM-dd of the next check-in, null when there is none. Missing: from version 1.0.1. */
  check_in_date?: string | null;
  /** True: Krossbooking does not say who comes next. Then `check_in_date` is null. */
  next_unknown?: boolean;
  /** The days (yyyy-MM-dd) whose cleaning list has this job. Missing: from version 1.0.1. */
  listed_on?: string[];
  /** Set when the newest list of its day does not have this job any more */
  removal?: KrossbookingRemoval;
  /** The same until version 1.0.6, which kept such a job in the plan of these days. */
  removed_from?: string[];
  /** The account that listed this job first. Its id is only known on one computer. */
  account_id?: string;
  /** The hotel whose list has this job. Missing: from a version before 1.0.6. */
  hotel_id?: string;
  /** The list's own ID, only for reference: the same job gets another one in every list. */
  row_id?: string;
  /** HH:mm. Null when the list has only a date. */
  check_in_time: string | null;
  check_out: string;
  guests: number | null;
  beds_type: string;
  notes: string;
  /** How many guests leave before this cleaning. Missing: from a version before 1.0.4. */
  guests_leaving?: number | null;
  /** The next guests come on the day of the check-out. Missing: see `check_in_date`. */
  same_day?: boolean;
  /** When these values last changed. The newest ones win on every device. */
  changed_at: string;
}

export interface Job {
  id: string;
  property_id: string;
  date: string;
  status: JobStatus;
  linen_cost: number;
  product_cost: number;
  /** Snapshot: owner charge for this clean */
  charged_amount: number;
  /** Snapshot: employee pay pool for this clean (split by team) */
  employee_pay_amount: number;
  place_name: string;
  owner_name: string;
  /** Size snapshot for reports (Intervento) */
  place_size?: PropertySize;
  /** Day-specific bed counts (override property defaults) */
  single_beds: number;
  double_beds: number;
  /** Day snapshot: total pillow covers for single beds */
  pillow_covers_single: number;
  /** Day snapshot: total pillow covers for double beds */
  pillow_covers_double: number;
  /** Day snapshot: extra pillows count */
  extra_pillows: number;
  /** Day snapshot: flat extra sheet cost (EUR) */
  extra_sheet_cost: number;
  /** Day rate snapshots (override property rates for this day) */
  single_sheet_cost?: number;
  double_sheet_cost?: number;
  pillow_cost?: number;
  job_assignments: JobAssignment[];
  properties?: Property;
  notes?: string | null;
  hours_worked?: number;
  /** Only on jobs from Krossbooking. The owner's own note stays in `notes`. */
  krossbooking?: KrossbookingDetails;
  created_at?: string;
  /** Bumped when its cleaners or its status change — LWW sync (untick must stick). */
  updated_at?: string;
  /**
   * When the owner last changed the beds, pillows or prices of this day. Its own time: a tick
   * on a computer with older details must not bring them back.
   */
  details_at?: string;
  /** The same for `notes`. */
  notes_at?: string;
  /** When its place changed the last time that this job followed it. */
  followed_at?: string;
}

export interface ReportRow {
  date: string;
  place: string;
  owner: string;
  /** Distinguishes same-named places under different properties */
  propertyId?: string;
  /** Apartment size — shown as Intervento */
  size: string;
  cleaners: string;
  /** Owner base fee (Importo) */
  placePrice: number;
  /** Flat Extra cost (€) for the day */
  productCost: number;
  /** Flat Extra sheet cost (€) for the day */
  extraSheetCost: number;
  /** Full linen snapshot (sheets + extra pillows) — internal */
  otherCost: number;
  /** Extra pillows × per-extra-pillow rate (owner-facing add-on) */
  extraPillowCost: number;
  extraPillows: number;
  singleBeds: number;
  doubleBeds: number;
  pillowCoversSingle: number;
  pillowCoversDouble: number;
}

/** Compact employee summary: unique dates/places, total share of property amounts */
export interface EmployeeReportRow {
  employeeId: string;
  name: string;
  dates: string[];
  places: string[];
  amount: number;
}

/** Day view: one row per place cleaned that day */
export interface EmployeeDayPlaceRow {
  propertyId: string;
  place: string;
  employees: string[];
  teamSize: number;
  /** Employee pay ÷ team size (first share; cent-exact) */
  payByEmployee: number;
  /** When shares differ by a cent, show range e.g. "33,33–33,34 €" */
  payNote?: string;
  /** Full employee pay for the place */
  amount: number;
}

/** Default night schedule: propertyId → employeeIds (empty [] = place cleared). */
export type DefaultSchedule = Record<string, string[]>;

/** Application / company settings (you — not property owners) */
export interface AppSettings {
  company_name: string;
  whatsapp: string | null;
  /** Address of the web app that employees open on their phone */
  phone_link: string | null;
  /**
   * Bumped on intentional wipe / replace. Devices with a lower generation
   * replace local data from cloud instead of union-merging (so purged
   * test rows cannot resurrect).
   */
  sync_generation?: number;
  updated_at?: string;
  field_times?: FieldTimes;
}

/** Somebody in the company, next to the owner, who gets the list of a day on WhatsApp. */
export interface CompanyNumber {
  /** For example "Office". Can be empty. */
  name: string;
  phone: string;
}

/** The newest list wins on every device. */
export interface CompanyNumbers {
  list: CompanyNumber[];
  updated_at: string;
}

/** One section of the Schedule, in the order the owner dragged the rows into. */
export interface PlaceOrder {
  /** Place ids, also of places that are not on every day */
  ids: string[];
  /** The newest order wins on every device. */
  updated_at: string;
}

export type ScheduleOrder = {
  krossbooking?: PlaceOrder;
  own?: PlaceOrder;
};

/** What the owner calls a Krossbooking hotel. The newest name wins on every device. */
export interface KrossbookingHotel {
  name: string;
  updated_at: string;
}

/** By hotel ID, the first part of its address: https://<hotel ID>.krossbooking.com */
export type KrossbookingHotels = Record<string, KrossbookingHotel>;

/** Ids of what was deleted permanently. Written by the database only. */
export interface DeletedItems {
  places: string[];
  employees: string[];
}

export interface AppData {
  /** See `DATA_VERSION`. Missing: a version before 1.0.7 was the last one that saved it. */
  data_version?: number;
  properties: Property[];
  employees: Employee[];
  jobs: Job[];
  owners: Owner[];
  /** Template used by Schedule → Apply default */
  default_schedule: DefaultSchedule;
  /** When the default of each place was saved. Missing: not since version 1.0.7. */
  default_schedule_times?: FieldTimes;
  settings: AppSettings;
  /** Missing: the owner never moved a row. */
  schedule_order?: ScheduleOrder;
  /** Missing: no Krossbooking hotel was synced yet. */
  krossbooking_hotels?: KrossbookingHotels;
  /** Missing: the owner never added a number. */
  company_numbers?: CompanyNumbers;
  /** Missing: nothing was ever deleted. */
  deleted?: DeletedItems;
}

/** Loose typing for Supabase client — schema matches supabase/schema.sql */
export type Database = {
  public: {
    Tables: {
      properties: {
        Row: Property;
        Insert: Partial<Property>;
        Update: Partial<Property>;
      };
      employees: {
        Row: Employee;
        Insert: Partial<Employee>;
        Update: Partial<Employee>;
      };
      jobs: { Row: Job; Insert: Partial<Job>; Update: Partial<Job> };
      job_assignments: {
        Row: JobAssignment;
        Insert: Partial<JobAssignment>;
        Update: Partial<JobAssignment>;
      };
    };
  };
};
