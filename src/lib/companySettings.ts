// Shared types and helpers for company settings
// Used by both CompaniesTab (admin) and Settings page (self-service)

import { getFirebaseAuth, getFirestoreDb } from '@/lib/firebase';
import { collection, getDocs, doc, getDoc, updateDoc } from 'firebase/firestore';

// ── Types ──────────────────────────────────────────────────────────────────────

export type Tier = 'free' | 'field' | 'god';

export const TIER_LABELS: Record<Tier, string> = {
  free: 'Free',
  field: 'Field',
  god: 'God',
};

export const TIER_COLORS: Record<Tier, string> = {
  free: 'bg-gray-600 text-gray-200',
  field: 'bg-blue-600 text-blue-100',
  god: 'bg-yellow-600 text-yellow-100',
};

export const TIER_DESCRIPTIONS: Record<Tier, string> = {
  free: 'WB Mobile only — 5 well cap, demo monitoring',
  field: 'WB Mobile + WB Tickets — no well cap',
  god: 'Everything — Hub + Tickets + Mobile + Dashboard + Billing & Payroll',
};

export const TIER_ORDER: Tier[] = ['free', 'field', 'god'];

export interface RateEntry {
  jobType: string;
  method: 'per_bbl' | 'hourly';
  rate: number;
  frostRate?: number;         // legacy single frost rate (backward compat)
  frostRates?: Record<string, number>;  // per-county frost rates: { "McKenzie": 3, "Mountrail": 4 }
  subtypeRates?: Record<string, number>; // configured subtype rates: { "standby": 80 }
  primaryJobType?: string;    // explicit primary association for standalone subtype entries
}

export interface FrostSeason {
  startDate: string;          // ISO date string (YYYY-MM-DD)
  endDate?: string;           // ISO date string (YYYY-MM-DD), empty = open-ended
}

export interface FrostZone {
  startDate: string;          // ISO date string (YYYY-MM-DD)
  endDate: string;            // ISO date string (YYYY-MM-DD), empty = open-ended
  maxBbls?: number;           // weight limit in BBLs during frost season
}

export interface PayrollColumn {
  id: string;
  label: string;
  align: 'left' | 'right' | 'center';
  field: string;     // key on DriverTimesheetRow
  format?: 'currency' | 'number' | 'decimal' | 'text';
}

export const ALL_PAYROLL_COLUMNS: PayrollColumn[] = [
  { id: 'date',         label: 'Date',          align: 'left',  field: 'date',          format: 'text' },
  { id: 'invoiceNumber',label: 'Invoice #',     align: 'left',  field: 'invoiceNumber', format: 'text' },
  { id: 'operator',     label: 'Company',       align: 'left',  field: 'operator',      format: 'text' },
  { id: 'wellName',     label: 'Well',          align: 'left',  field: 'wellName',      format: 'text' },
  { id: 'jobType',      label: 'Product',       align: 'left',  field: 'jobType',       format: 'text' },
  { id: 'bbls',         label: 'Qty (BBL)',     align: 'right', field: 'bbls',          format: 'number' },
  { id: 'hours',        label: 'Time (hrs)',    align: 'right', field: 'hours',         format: 'decimal' },
  { id: 'rate',         label: 'Rate',          align: 'right', field: 'rate',          format: 'currency' },
  { id: 'amountBilled', label: 'Amount Billed', align: 'right', field: 'amountBilled',  format: 'currency' },
  { id: 'detentionPay', label: 'Detention',     align: 'right', field: 'detentionPay',  format: 'currency' },
  { id: 'employeeTake', label: 'Employee Take', align: 'right', field: 'employeeTake',  format: 'currency' },
];

export const DEFAULT_PAYROLL_COLUMNS = ['date', 'invoiceNumber', 'operator', 'jobType', 'bbls', 'hours', 'rate', 'amountBilled', 'employeeTake'];

export interface PayrollTemplate {
  columns: string[];     // ordered list of column IDs that are enabled
}

export interface PayConfig {
  defaultSplit: number;       // e.g. 0.25 for 25%
  payrollRounding: 'match_billing' | 'none' | 'quarter_hour' | 'half_hour';
  payPeriod: 'weekly' | 'biweekly' | 'monthly';
  autoApproveHours?: number;  // hours before auto-approve (0 = disabled)
  frostSeason?: FrostSeason;  // legacy single frost season (backward compat)
  frostZones?: Record<string, FrostZone>;  // per-county frost zones: { "McKenzie": {...}, "Mountrail": {...} }
  payrollTemplate?: PayrollTemplate;  // customizable column visibility + order
}

// Common Bakken counties for frost zone picker
export const BAKKEN_COUNTIES = [
  'McKenzie', 'Mountrail', 'Williams', 'Dunn', 'Divide', 'Burke', 'Ward',
  'Richland', 'Roosevelt', 'Sheridan',  // MT counties
];

// ── Billing Types ────────────────────────────────────────────────────────────

export type FuelSurchargeMethod = 'none' | 'hourly' | 'per_mile' | 'percentage' | 'flat' | 'flat_doe';
export type PaymentTerms = 'due_on_receipt' | 'net_30' | 'net_60' | 'net_90';

export interface OperatorBillingConfig {
  paymentTerms: PaymentTerms;
  fuelSurchargeMethod: FuelSurchargeMethod;
  fuelSurchargeRate?: number;       // $/load (flat manual only)
  fuelSurchargePercent?: number;    // decimal: 0.08 = 8%
  fuelSurchargeBaseline?: number;   // DOE baseline $/gal (hourly, per_mile, flat_doe)
  fuelSurchargeMPG?: number;        // truck fuel efficiency (hourly + per_mile, default 6)
  fuelSurchargeSpeed?: number;      // average speed MPH (hourly only, default 30)
  fuelSurchargeMultiplier?: number; // gallons per load (flat_doe only, default 8)
  fuelSurchargeStep?: number;       // rounding step (flat_doe only, default 0.10)
  fuelSurchargeFloor?: number;      // Minimum FSC $/hr (Bakken consensus: $1.20)
  fuelSurchargeCeiling?: number;    // Maximum FSC $/hr (Bakken consensus: $14.00)
  // SWD detention — hourly pay for waiting at drop-off beyond threshold (BBL-rate jobs only)
  detentionEnabled?: boolean;
  detentionThresholdMinutes?: number;  // Default 60 — minutes before hourly kicks in
  detentionHourlyRate?: number;        // $/hr — blank/0 falls back to operator's hourly rate
}

export const PAYMENT_TERMS_OPTIONS: { value: PaymentTerms; label: string }[] = [
  { value: 'due_on_receipt', label: 'Due on Receipt' },
  { value: 'net_30', label: 'Net 30' },
  { value: 'net_60', label: 'Net 60' },
  { value: 'net_90', label: 'Net 90' },
];

export const FUEL_SURCHARGE_METHODS: { value: FuelSurchargeMethod; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'flat_doe', label: 'DOE per Hour (Bakken-style)' },
  { value: 'hourly', label: 'Per Hour (DOE-based)' },
  { value: 'per_mile', label: 'Per Mile (DOE-based)' },
  { value: 'percentage', label: '% of Linehaul' },
  { value: 'flat', label: 'Flat per Load (manual)' },
];

// ── DOE/EIA PADD Regions ────────────────────────────────────────────────────
// Weekly diesel prices published by DOE Energy Information Administration
// https://www.eia.gov/petroleum/gasdiesel/

export type DoeRegion = 'us' | 'padd1' | 'padd1a' | 'padd1b' | 'padd1c' | 'padd2' | 'padd3' | 'padd4' | 'padd5' | 'padd5_no_ca' | 'california';

export const DOE_REGIONS: { value: DoeRegion; label: string; description: string }[] = [
  { value: 'us', label: 'U.S. Average', description: 'National average' },
  { value: 'padd1', label: 'East Coast (PADD 1)', description: 'All East Coast states' },
  { value: 'padd1a', label: 'New England (PADD 1A)', description: 'CT, ME, MA, NH, RI, VT' },
  { value: 'padd1b', label: 'Central Atlantic (PADD 1B)', description: 'DE, DC, MD, NJ, NY, PA' },
  { value: 'padd1c', label: 'Lower Atlantic (PADD 1C)', description: 'FL, GA, NC, SC, VA, WV' },
  { value: 'padd2', label: 'Midwest (PADD 2)', description: 'IL, IN, IA, KS, KY, MI, MN, MO, NE, ND, SD, OH, OK, TN, WI' },
  { value: 'padd3', label: 'Gulf Coast (PADD 3)', description: 'AL, AR, LA, MS, NM, TX' },
  { value: 'padd4', label: 'Rocky Mountain (PADD 4)', description: 'CO, ID, MT, UT, WY' },
  { value: 'padd5', label: 'West Coast (PADD 5)', description: 'AK, AZ, CA, HI, NV, OR, WA' },
  { value: 'padd5_no_ca', label: 'West Coast less CA', description: 'AK, AZ, HI, NV, OR, WA' },
  { value: 'california', label: 'California', description: 'California only' },
];

/** Map US state abbreviation to DOE PADD region */
export const STATE_TO_PADD: Record<string, DoeRegion> = {
  // PADD 1A — New England
  CT: 'padd1a', ME: 'padd1a', MA: 'padd1a', NH: 'padd1a', RI: 'padd1a', VT: 'padd1a',
  // PADD 1B — Central Atlantic
  DE: 'padd1b', DC: 'padd1b', MD: 'padd1b', NJ: 'padd1b', NY: 'padd1b', PA: 'padd1b',
  // PADD 1C — Lower Atlantic
  FL: 'padd1c', GA: 'padd1c', NC: 'padd1c', SC: 'padd1c', VA: 'padd1c', WV: 'padd1c',
  // PADD 2 — Midwest (includes ND, SD)
  IL: 'padd2', IN: 'padd2', IA: 'padd2', KS: 'padd2', KY: 'padd2', MI: 'padd2',
  MN: 'padd2', MO: 'padd2', NE: 'padd2', ND: 'padd2', SD: 'padd2', OH: 'padd2',
  OK: 'padd2', TN: 'padd2', WI: 'padd2',
  // PADD 3 — Gulf Coast
  AL: 'padd3', AR: 'padd3', LA: 'padd3', MS: 'padd3', NM: 'padd3', TX: 'padd3',
  // PADD 4 — Rocky Mountain (includes MT)
  CO: 'padd4', ID: 'padd4', MT: 'padd4', UT: 'padd4', WY: 'padd4',
  // PADD 5 — West Coast
  AK: 'padd5', AZ: 'padd5', HI: 'padd5', NV: 'padd5', OR: 'padd5', WA: 'padd5',
  CA: 'california',
};

// ── Ticket Template Types ─────────────────────────────────────────────────

export type FieldSize = 'normal' | 'small' | 'tiny';

export interface TicketTemplate {
  // Header / Branding
  companyLogo: boolean;
  companyName: boolean;
  companyAddress: boolean;
  // Ticket Identity
  ticketNumber: boolean;
  ticketDate: boolean;
  timeGauged: boolean;
  // Pickup Location
  pickupCompany: boolean;
  pickupLocation: boolean;
  pickupApiNo: boolean;
  pickupGps: boolean;
  pickupLegalDesc: boolean;
  pickupCounty: boolean;
  // Pickup BBLs row — pulled-volume row that lives inside the Pickup
  // section. Optional / new (Apr 2026); when undefined, falls back to
  // the legacy `quantity` flag so existing templates keep their look.
  pickupBblsRow?: boolean;
  // Drop-off Location
  dropoffLocation: boolean;
  dropoffApiNo: boolean;
  dropoffGps: boolean;
  dropoffCounty: boolean;
  dropoffLegalDesc: boolean;
  // Drop-off BBLs row — delivered-volume row inside the Drop-off section.
  // Same backward-compat: undefined falls back to `quantity`.
  dropoffBblsRow?: boolean;
  // Invoice
  invoiceNumber: boolean;
  // Measurements
  jobType: boolean;
  quantity: boolean;
  tankTop: boolean;
  tankBottom: boolean;
  // Notes
  notes: boolean;
  // Time Tracking
  startTime: boolean;
  stopTime: boolean;
  hours: boolean;
  // Driver Info
  driverName: boolean;
  truckNumber: boolean;
  trailerNumber: boolean;
  // Signatures
  driverSignature: boolean;
  receiverSignature: boolean;
  // Timeline
  timelineStamps?: boolean; // Legacy master toggle (backward compat)
  tlStartTime: boolean;
  tlPickupArrival: boolean;
  tlLoadedDeparture: boolean;
  tlDropoffArrival: boolean;
  tlUnloadedStop: boolean;
  // Layout customization
  fieldSizes?: Partial<Record<string, FieldSize>>;
  groupOrder?: string[];
  // Package-driven field toggles (keyed by field ID from package fieldGroups)
  // Default: all visible. Set to false to hide a specific field on the receipt.
  fieldToggles?: Record<string, boolean>;
}

export const DEFAULT_TICKET_TEMPLATE: TicketTemplate = {
  companyLogo: true, companyName: true, companyAddress: true,
  ticketNumber: true, ticketDate: true, timeGauged: true,
  pickupCompany: true, pickupLocation: true, pickupApiNo: true,
  pickupGps: true, pickupLegalDesc: true, pickupCounty: true,
  dropoffLocation: true, dropoffApiNo: true, dropoffGps: true,
  dropoffCounty: true, dropoffLegalDesc: true,
  invoiceNumber: true,
  jobType: true, quantity: true, pickupBblsRow: true, dropoffBblsRow: true, tankTop: true, tankBottom: true,
  notes: true,
  startTime: true, stopTime: true, hours: true,
  driverName: true, truckNumber: true, trailerNumber: true,
  driverSignature: true, receiverSignature: true,
  tlStartTime: true, tlPickupArrival: true, tlLoadedDeparture: true,
  tlDropoffArrival: true, tlUnloadedStop: true,
};

export const DEFAULT_GROUP_ORDER: string[] = [
  // 'invoice' lives next to 'identity' by default — invoice number reads
  // naturally below the ticket number / date / time-gauged block.
  // Customers can still drag it elsewhere via the Edit Order button.
  'header', 'identity', 'invoice', 'pickup', 'dropoff',
  'measurements', 'notes', 'time', 'timeline', 'driver', 'signatures',
];

export const DEFAULT_FIELD_SIZES: Record<string, FieldSize> = {
  header: 'normal', identity: 'normal',
  pickup: 'normal', pickup_legal: 'small',
  dropoff: 'normal', dropoff_legal: 'small',
  invoice: 'normal', measurements: 'normal', notes: 'normal',
  time: 'normal', timeline: 'normal', driver: 'normal', signatures: 'normal',
};

export interface TemplateFieldGroup {
  id: string;
  label: string;
  color: string;
  fields: { key: keyof TicketTemplate; label: string; required?: boolean }[];
}

export const TEMPLATE_FIELD_GROUPS: TemplateFieldGroup[] = [
  {
    id: 'header', label: 'Header / Branding', color: 'yellow',
    fields: [
      { key: 'companyLogo', label: 'Company Logo' },
      { key: 'companyName', label: 'Company Name' },
      { key: 'companyAddress', label: 'Address & Phone' },
    ],
  },
  {
    id: 'identity', label: 'Ticket Identity', color: 'yellow',
    fields: [
      { key: 'ticketNumber', label: 'Ticket #', required: true },
      { key: 'ticketDate', label: 'Date', required: true },
      { key: 'timeGauged', label: 'Time Gauged' },
    ],
  },
  {
    id: 'pickup', label: 'Pickup Location', color: 'green',
    fields: [
      { key: 'tlPickupArrival', label: 'Arrival Time' },
      { key: 'pickupCompany', label: 'Operator / Company' },
      { key: 'pickupLocation', label: 'Well Name' },
      { key: 'pickupApiNo', label: 'API #' },
      { key: 'pickupGps', label: 'GPS Coordinates' },
      { key: 'pickupLegalDesc', label: 'Legal Description' },
      { key: 'pickupCounty', label: 'County' },
      { key: 'pickupBblsRow', label: 'BBLs (pulled at pickup)' },
      { key: 'tlLoadedDeparture', label: 'Loaded / Departure Time' },
    ],
  },
  {
    id: 'dropoff', label: 'Drop-off Location', color: 'blue',
    fields: [
      { key: 'tlDropoffArrival', label: 'Arrival Time' },
      { key: 'dropoffLocation', label: 'Location Name' },
      { key: 'dropoffApiNo', label: 'API #' },
      { key: 'dropoffGps', label: 'GPS Coordinates' },
      { key: 'dropoffCounty', label: 'County' },
      { key: 'dropoffLegalDesc', label: 'Legal Description' },
      { key: 'dropoffBblsRow', label: 'BBLs (delivered at drop-off)' },
      { key: 'tlUnloadedStop', label: 'Unloaded / Stop Time' },
    ],
  },
  {
    id: 'invoice', label: 'Invoice', color: 'purple',
    fields: [
      { key: 'invoiceNumber', label: 'Invoice #' },
    ],
  },
  {
    id: 'measurements', label: 'Measurements', color: 'orange',
    fields: [
      { key: 'jobType', label: 'Type' },
      // BBLs row was previously required; now optional since pickupBblsRow
      // and dropoffBblsRow can satisfy "show BBLs somewhere on the ticket."
      // Save Template button warns if ALL three BBLs toggles are off.
      { key: 'quantity', label: 'Quantity (BBLs)' },
      { key: 'tankTop', label: 'Tank Top' },
      { key: 'tankBottom', label: 'Tank Bottom' },
    ],
  },
  {
    id: 'notes', label: 'Notes', color: 'gray',
    fields: [
      { key: 'notes', label: 'Notes / Remarks' },
    ],
  },
  {
    id: 'time', label: 'Time Tracking', color: 'cyan',
    fields: [
      { key: 'startTime', label: 'Start Time' },
      { key: 'stopTime', label: 'Stop Time' },
      { key: 'hours', label: 'Hours' },
    ],
  },
  // Job Timeline group removed — arrival/departure fields moved into Pickup/Drop-off groups
  {
    id: 'driver', label: 'Driver Info', color: 'indigo',
    fields: [
      { key: 'driverName', label: 'Driver Name' },
      { key: 'truckNumber', label: 'Truck #' },
      { key: 'trailerNumber', label: 'Trailer #' },
    ],
  },
  {
    id: 'signatures', label: 'Signatures', color: 'red',
    fields: [
      { key: 'driverSignature', label: 'Driver Signature' },
      { key: 'receiverSignature', label: 'Receiver Signature' },
    ],
  },
];

export interface CompanyConfig {
  id: string;
  name: string;
  ownerUid?: string;
  wellbuiltContract?: { planId?: string };
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
  invoicePrefix?: string;
  invoiceBook?: boolean;
  ticketPrefix?: string;
  rateSheet?: Record<string, number>;  // legacy simple format
  rateSheets?: Record<string, RateEntry[]>;  // per-operator rate sheets
  payConfig?: PayConfig;
  billingConfig?: Record<string, OperatorBillingConfig>;  // per-operator billing config
  currentDieselPrice?: number;  // admin-set DOE regional price, updated weekly
  doeRegion?: DoeRegion;        // DOE PADD region for diesel price lookup
  notes?: string;
  assignedOperators?: string[];
  logoUrl?: string;
  thermalLogoUrl?: string;
  primaryColor?: string;
  phone?: string;
  splitTickets?: boolean;
  tier?: Tier;
  enabledApps?: string[];
  requiredApps?: string[];
  transferRequiresApproval?: boolean;
  ticketTemplates?: Record<string, TicketTemplate>;
  // Well monitoring — true = company uses WB M for flow rate/level tracking
  // false/undefined = WB T only, no RTDB packet sync
  wellMonitoring?: boolean;
  // Cancel job behavior: recycle = delete + reuse numbers, void = keep as VOID for audit
  cancelledNumberHandling?: 'recycle' | 'void';
  // Live Dispatch Sync — controls driver-initiated job visibility on dispatch board
  // undefined = no dispatch sync (standalone WB T)
  // true = driver can create jobs AND they sync to dispatch (dedicated route drivers)
  // false = dispatch-only mode, driver's New Job button greyed out
  liveDispatchSync?: boolean;
  /** Company-wide dispatch planning size; independent of WB-M's device slider. */
  dispatchPlanningLoadBbls?: number;
  etcEndMode?: 'independent' | 'prompt' | 'linked';
  ticketCorrectionPolicy?: { mode: 'off' | 'hours' | 'end_of_shift'; hours: number };
  // Active job packages — references to job_packages/{packageId} docs
  activePackages?: string[];
  // Custom job types added by the company (R&D pipeline — popular ones get promoted to official)
  customJobTypes?: CustomJobType[];
  // Invoicing mode — how invoices and tickets relate
  // invoice_tickets (default): Invoice wraps 1+ tickets. Full billing docs.
  // ticket_only: No invoice wrapper. Ticket = billing doc. Driver skips invoice screen.
  // hybrid: Single ticket acts standalone. Second load auto-creates invoice wrapper.
  invoicingMode?: 'invoice_tickets' | 'ticket_only' | 'hybrid';
  // Photo capture settings
  requirePhotos?: boolean;       // Require CYA photos before closing a job
  minPhotoCount?: number;        // Minimum photos required (default 1 when required)
  photoRetentionDays?: number;   // Auto-delete photos after N days (default 30)
  // JSA (Job Safety Analysis) enforcement mode
  //   off (default): JSA available in overflow menu, no prompts
  //   per_shift: 1 JSA per shift — locations auto-stamped, first job-close
  //              prompts for Read/Ack, shift end blocked until acknowledged
  //   per_job:   1 JSA per job — every job-close prompts for Read/Ack
  // Legacy 'per_load' and 'per_location' values are still readable from
  // existing docs and behave as 'per_job' at runtime (see jsaRules.ts
  // canonicalizeJsaMode); Dashboard UI only writes the 3 new values.
  jsaMode?: 'off' | 'per_shift' | 'per_job' | 'per_load' | 'per_location';
  /**
   * When true (default), the job-close JSA modal shows BOTH "Read JSA" and
   * "Acknowledged" buttons. When false, only "Read JSA" is live and the
   * Acknowledge shortcut is greyed out — driver must walk through the JSA
   * app to satisfy the gate. Audited per-record via acknowledgedMethod.
   */
  jsaAllowAcknowledge?: boolean;
  /**
   * Per-job requirement (vc51.4) — how each per_job JSA requirement is
   * satisfied: 'acknowledge' (job-review Start Job confirmation; a full
   * read also satisfies), 'read' (full WB-JSA flow, no shortcut), or
   * 'read_and_acknowledge' (read first, then the job confirmation).
   * Absent/malformed values fall back to jsaAllowAcknowledge
   * (!== false → acknowledge, === false → read) so existing companies
   * keep their effective behavior until this is explicitly saved. An
   * explicit value always wins in the apps; jsaAllowAcknowledge then
   * only governs the per-shift close shortcut.
   */
  jsaJobPolicy?: 'acknowledge' | 'read' | 'read_and_acknowledge';
  /**
   * Spill notification policy (Safety). Written as
   * companies/{id}.spillReporting.notifyPolicy — same path WB-T snapshots
   * at acceptSpillIncident. Never hardcoded recipients.
   */
  spillReporting?: {
    spillVideoEnabled?: boolean;
    notifyPolicy?: {
      enabled?: boolean;
      recipients?: unknown[];
      externalAccessEnabled?: boolean | null;
      externalAccessExpiresHours?: number | null;
      version?: number;
      updatedAtIso?: string | null;
      updatedByUid?: string | null;
    };
  };
  // JSA contacts — shown on JSA signoff screen. Company-managed via Dashboard Settings.
  emergencyContacts?: { label: string; phone: string }[];
  companyContacts?: { label: string; phone: string }[];
  // Level Reports — auto-send well levels to dispatch via in-app chat on each load
  // Company-wide template ensures consistent format from all drivers
  sendLevelToDispatch?: boolean;
  levelReportTemplate?: string;  // Template with {well}, {top}, {bottom}, {time}, {bbls} placeholders

  // ── Roles & Permissions (per-company overrides) ──────────────────────────
  // Both are optional; when unset, callers fall back to DEFAULT_ROLE_LABELS
  // and DEFAULT_ROLE_CAPABILITIES from @/lib/auth.
  // - roleLabels: rename roles for display ("Dispatcher" → "Coordinator")
  // - roleCapabilities: override which capabilities each role has at this company
  // Only users with the `manageRolesAndCapabilities` capability (default: role 'it')
  // can edit these. Security rules should mirror that.
  roleLabels?: Partial<Record<import('./auth').UserRole, string>>;
  roleCapabilities?: Partial<Record<import('./auth').UserRole, import('./auth').Capability[]>>;
}

export type CustomJobTypeFamily = 'pw' | 'service-work';
export type CustomJobTypePayBasis = 'per_bbl' | 'hourly';
export type CustomJobTypeLifecycle = 'pickup_dropoff' | 'onsite_only';

export interface CustomJobType {
  id?: string;                    // company-scoped stable ID (e.g. 'ground-water')
  label: string;                 // customer-visible display label (e.g. 'Ground Water')
  packages: string[];            // which packages this type appears in, e.g. ['water-hauling', 'aggregate']
  baseJobTypeId: CustomJobTypeFamily; // canonical governed base workflow: 'pw' | 'service-work'
  payBasis?: CustomJobTypePayBasis;   // 'per_bbl' | 'hourly' (optional on legacy entries pending selection)
  lifecycleShape: CustomJobTypeLifecycle; // 'pickup_dropoff' | 'onsite_only'
  capabilities: string[];        // explicit capability grants, e.g. ['lifecycle', 'pickup']
}

export const CUSTOM_JOB_TYPE_FAMILIES: { value: CustomJobTypeFamily; label: string; description: string }[] = [
  { value: 'pw', label: 'Production Water', description: 'Standard water production hauling' },
  { value: 'service-work', label: 'Service Work', description: 'General oilfield service work' },
];

export const CUSTOM_JOB_TYPE_PAY_BASES: { value: CustomJobTypePayBasis; label: string }[] = [
  { value: 'per_bbl', label: 'Per BBL' },
  { value: 'hourly', label: 'Hourly' },
];

export const CUSTOM_JOB_TYPE_LIFECYCLES: { value: CustomJobTypeLifecycle; label: string; description: string }[] = [
  { value: 'pickup_dropoff', label: 'Pickup -> Drop-off', description: 'Hauling from one location to another' },
  { value: 'onsite_only', label: 'On Site only', description: 'Onsite tank transfer / vac pipe / roustabout support' },
];

// Must match WB T's COMMODITY_TYPES + HOURLY_COMMODITY_TYPES in utils/constants.ts
export const JOB_TYPES = [
  'Production Water',
  'Fresh Water',
  'Fresh Water Tank Refill',
  'Flowback Water',
  'Pit Water',
  'Invert',
  'Service Work',
  'Vac Work',
  'Pushers',
  'Rig Work',
  'Fuel Service',
  'Other',
];

// Aliases: legacy rate sheet names → current WB T commodity types,
// and old invoice commodity types → current names
export const JOB_TYPE_ALIASES: Record<string, string> = {
  'Production %': 'Production Water',
  'Frac Water': 'Fresh Water',
  'Hot Shot': 'Fuel Service',
  'Flowback': 'Flowback Water',
  'Pit': 'Pit Water',
};

export const BILLING_METHODS: { value: 'per_bbl' | 'hourly'; label: string }[] = [
  { value: 'per_bbl', label: '$/BBL' },
  { value: 'hourly', label: '$/hr' },
];

// ── Firestore Helpers ──────────────────────────────────────────────────────────

export async function loadAllCompanies(scopeCompanyId?: string): Promise<CompanyConfig[]> {
  // Company-scoped Dashboard users are permitted to get only their own
  // company document by the live Firestore rules.
  if (scopeCompanyId) {
    const company = await loadCompanyById(scopeCompanyId);
    return company ? [company] : [];
  }
  // The public demo identity may read only its own tenant. A collection scan
  // would both fail the scoped rules and disclose other company metadata.
  if (getFirebaseAuth().currentUser?.uid === 'wellbuilt-demo-shared-viewer') {
    const demo = await loadCompanyById('wellbuilt-demo');
    return demo ? [demo] : [];
  }
  const firestore = getFirestoreDb();
  const snap = await getDocs(collection(firestore, 'companies'));
  const list: CompanyConfig[] = [];
  snap.forEach(d => {
    list.push({ id: d.id, ...d.data() } as CompanyConfig);
  });
  list.sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id));
  return list;
}

export async function loadCompanyById(companyId: string): Promise<CompanyConfig | null> {
  const firestore = getFirestoreDb();
  const snap = await getDoc(doc(firestore, 'companies', companyId));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() } as CompanyConfig;
}

export async function updateCompanyFields(
  companyId: string,
  fields: Record<string, any>
): Promise<void> {
  const firestore = getFirestoreDb();
  await updateDoc(doc(firestore, 'companies', companyId), fields);
}

// ── Branding Helpers ───────────────────────────────────────────────────────────

/** Extract up to 5 prominent colors from an image */
export function extractColorPalette(imageUrl: string): Promise<string[]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const size = 100;
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext('2d');
      if (!ctx) { resolve([]); return; }

      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;

      // Bucket colors (quantize to reduce space)
      const colorCounts: Record<string, { r: number; g: number; b: number; count: number }> = {};

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 128) continue;

        const brightness = (r + g + b) / 3;
        if (brightness > 240 || brightness < 15) continue;

        const qr = Math.round(r / 24) * 24;
        const qg = Math.round(g / 24) * 24;
        const qb = Math.round(b / 24) * 24;
        const key = `${qr},${qg},${qb}`;

        if (!colorCounts[key]) {
          colorCounts[key] = { r: qr, g: qg, b: qb, count: 0 };
        }
        colorCounts[key].count++;
      }

      // Score each color: prefer saturated + frequent
      const scored = Object.entries(colorCounts).map(([key, val]) => {
        const maxC = Math.max(val.r, val.g, val.b);
        const minC = Math.min(val.r, val.g, val.b);
        const saturation = maxC > 0 ? (maxC - minC) / maxC : 0;
        const score = val.count * (1 + saturation * 3);
        const hex = '#' + [val.r, val.g, val.b].map(c => Math.min(255, c).toString(16).padStart(2, '0')).join('');
        return { hex: hex.toUpperCase(), score, r: val.r, g: val.g, b: val.b };
      });

      scored.sort((a, b) => b.score - a.score);

      // Pick top colors that are visually distinct
      const palette: string[] = [];
      const colorDistance = (a: typeof scored[0], b: typeof scored[0]) =>
        Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);

      for (const color of scored) {
        if (palette.length >= 5) break;
        const picked = palette.map(hex => scored.find(s => s.hex === hex)!);
        const tooClose = picked.some(p => colorDistance(color, p) < 60);
        if (!tooClose) {
          palette.push(color.hex);
        }
      }

      resolve(palette);
    };
    img.onerror = () => resolve([]);
    img.src = imageUrl;
  });
}

/** Convert a File or Blob to a base64 data URL string */
function fileToDataUrl(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

/**
 * "Upload" company logo — converts to base64 data URL and returns it.
 * The caller saves it to Firestore via updateCompanyFields (no Firebase Storage needed).
 */
export async function uploadCompanyLogo(
  _companyId: string,
  file: File
): Promise<string> {
  return fileToDataUrl(file);
}

/**
 * "Upload" thermal logo — converts to base64 data URL and returns it.
 */
export async function uploadCompanyThermalLogo(
  _companyId: string,
  file: File | Blob
): Promise<string> {
  return fileToDataUrl(file);
}

/**
 * Auto-generate a thermal-printer-friendly B&W version of a color logo.
 * Canvas: resize → greyscale → threshold → monochrome PNG blob.
 */
export function generateThermalLogo(imageUrl: string, maxWidth = 160): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const scale = Math.min(maxWidth / img.width, 1);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) { reject(new Error('No canvas context')); return; }

      // Draw on white background (transparency → white for thermal)
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      const imageData = ctx.getImageData(0, 0, w, h);
      const data = imageData.data;

      // Convert to greyscale then threshold to pure B&W
      for (let i = 0; i < data.length; i += 4) {
        const grey = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
        const bw = grey < 128 ? 0 : 255;
        data[i] = bw;
        data[i + 1] = bw;
        data[i + 2] = bw;
      }

      ctx.putImageData(imageData, 0, 0);
      canvas.toBlob(blob => {
        if (blob) resolve(blob);
        else reject(new Error('Canvas toBlob failed'));
      }, 'image/png');
    };
    img.onerror = () => reject(new Error('Failed to load image for thermal conversion'));
    img.src = imageUrl;
  });
}
