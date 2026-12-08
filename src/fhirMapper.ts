export type VisitType = "outpatient" | "emergency" | "inpatient";
export type ProfilePresetId = "base_r4" | "nphcda_immunization_ig" | "nigeria_core_experimental";

export interface VitalSignsInput {
  systolic_bp?: number | null;
  diastolic_bp?: number | null;
  temperature_c?: number | null;
  weight_kg?: number | null;
  muac_cm?: number | null;
}

export interface LabResultInput {
  test_name: string;
  loinc_code?: string | null;
  value: string;
  unit?: string | null;
  interpretation?: string | null;
}

export interface ImmunizationInput {
  vaccine_name: string;
  vaccine_code?: string | null;
  dose_number?: number | null;
  lot_number?: string | null;
  administration_date?: string | null;
}

export interface MedicationInput {
  medication_name: string;
  dosage_text: string;
  route?: string | null;
  frequency?: string | null;
  duration_days?: number | null;
}

export interface AllergyInput {
  substance: string;
  criticality?: "high" | "low" | "unable-to-assess" | string;
  reaction?: string | null;
}

export interface NhiaCoverageInput {
  enrollee_id: string;
  scheme_name?: string;
  plan_code?: string | null;
  payor_name?: string | null;
  status?: "active" | "cancelled" | "draft" | string;
}

export interface ReferralInput {
  target_facility_name: string;
  target_hfr_code?: string | null;
  reason: string;
  priority?: "routine" | "urgent" | "asap" | "stat" | string;
}

export interface ConsentInput {
  status: "active" | "inactive" | "rejected";
  purpose: "TREAT" | "HRES" | "HMARK";
  guardian_name?: string | null;
  guardian_relationship?: string | null;
  timestamp?: string | null;
}

export interface LegacyEncounterInput {
  facility_code: string;
  hospital_patient_id: string;
  nin?: string | null;
  surname: string;
  other_names: string;
  gender: string;
  date_of_birth: string;
  phone_number?: string | null;
  address_line: string;
  lga: string;
  state: string;
  encounter_date: string;
  visit_type: VisitType;
  diagnosis_text: string;
  icd10_code?: string | null;
  vitals?: VitalSignsInput | null;
  lab_results?: LabResultInput[];
  immunizations?: ImmunizationInput[];
  medications?: MedicationInput[];
  allergies?: AllergyInput[];
  nhia_coverage?: NhiaCoverageInput | null;
  referral?: ReferralInput | null;
  consent?: ConsentInput | null;
}

export interface ValidationCheckItem {
  id: string;
  status: "pass" | "info" | "fail";
  label: string;
  detail: string;
}

export interface FieldErrorItem {
  field: string;
  message: string;
}

export interface TranslationOptions {
  includeProfileMeta?: boolean;
  profilePreset?: ProfilePresetId;
  anonymize?: boolean;
  anonymizeSalt?: string;
  referenceProfiles?: Partial<typeof DEFAULT_REFERENCE_PROFILES>;
}

export interface TranslationOutcome {
  ok: boolean;
  errors: string[];
  fieldErrors: FieldErrorItem[];
  warnings: string[];
  checks: ValidationCheckItem[];
  patientResource: Record<string, unknown> | null;
  bundleResource: Record<string, unknown> | null;
}

export interface PhoneNormalizationResult {
  value: string | null;
  warnings: string[];
}

export const STANDARD_NG_MOBILE_PREFIXES = new Set(["70", "71", "80", "81", "90", "91"]);

export const DEFAULT_NIN_OID = "urn:oid:2.16.840.1.113883.3.9143.1";
export const DEFAULT_HFR_URI = "https://hfr.health.gov.ng";
export const DEFAULT_NHIA_URI = "https://www.nhia.gov.ng/enrollee";

export const PROFILE_PRESET_DEFS: Record<
  ProfilePresetId,
  {
    id: ProfilePresetId;
    label: string;
    status: string;
    description: string;
    profiles: Record<string, string>;
  }
> = {
  base_r4: {
    id: "base_r4",
    label: "Base HL7 FHIR R4 (Default)",
    status: "production_safe",
    description:
      "Omits unverified Meta.profile URIs so Bundles validate cleanly against standard HL7 FHIR R4.",
    profiles: {},
  },
  nphcda_immunization_ig: {
    id: "nphcda_immunization_ig",
    label: "NPHCDA-ImmunizationIG (WHO SMART)",
    status: "domain_ig",
    description:
      "Attaches NgImmPatient, NgImmEncounter, and NgImmImmunization canonical profiles.",
    profiles: {
      patient:
        "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmPatient",
      encounter:
        "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmEncounter",
      immunization:
        "https://build.fhir.org/ig/Nigeria-FHIR-Community/NPHCDA-ImmunizationIG/StructureDefinition/NgImmImmunization",
    },
  },
  nigeria_core_experimental: {
    id: "nigeria_core_experimental",
    label: "Nigeria-Core CI Build 0.0.0 (Experimental)",
    status: "experimental_ci_0_0_0",
    description:
      "Unauthorized continuous build (v0.0.0). Inspect digitalhealth-gov-ng/Nigeria-Core before production use.",
    profiles: {
      patient: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgPatient",
      encounter: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgEncounter",
      condition: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgCondition",
      observation: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgObservation",
      immunization: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgImmunization",
      medicationrequest:
        "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgMedicationRequest",
    },
  },
};

export const DEFAULT_REFERENCE_PROFILES = {
  patient: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgPatient",
  encounter: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgEncounter",
  condition: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgCondition",
  observation: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgObservation",
  immunization: "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgImmunization",
  medicationrequest:
    "https://nigeria-fhir.health.gov.ng/StructureDefinition/NgMedicationRequest",
};

const GENDER_MAP: Record<string, "male" | "female" | "other" | "unknown"> = {
  m: "male",
  male: "male",
  f: "female",
  female: "female",
  o: "other",
  other: "other",
  u: "unknown",
  unk: "unknown",
  unknown: "unknown",
};

const VISIT_TYPE_MAP: Record<VisitType, { code: string; display: string; label: string }> = {
  outpatient: { code: "AMB", display: "ambulatory", label: "Outpatient Consultation" },
  emergency: { code: "EMER", display: "emergency", label: "Emergency Encounter" },
  inpatient: { code: "IMP", display: "inpatient encounter", label: "Inpatient Admission" },
};

const INTERPRETATION_MAP: Record<string, { code: string; display: string }> = {
  normal: { code: "N", display: "Normal" },
  n: { code: "N", display: "Normal" },
  high: { code: "H", display: "High" },
  h: { code: "H", display: "High" },
  low: { code: "L", display: "Low" },
  l: { code: "L", display: "Low" },
  positive: { code: "POS", display: "Positive" },
  pos: { code: "POS", display: "Positive" },
  negative: { code: "NEG", display: "Negative" },
  neg: { code: "NEG", display: "Negative" },
};

const ICD10_REGEX = /^[A-TV-Z][0-9][0-9AB](?:\.[0-9A-TV-Z]{1,4})?$/;
const LOINC_REGEX = /^\d{1,7}-\d$/;
const NHIA_REGEX = /^[A-Za-z0-9\-/]{5,32}$/;

export function normalizeNigerianPhoneWithDiagnostics(
  rawPhone?: string | null
): PhoneNormalizationResult {
  if (rawPhone == null || !String(rawPhone).trim()) {
    return {
      value: null,
      warnings: ["phone_number omitted; Patient.telecom was left empty."],
    };
  }

  const rawText = String(rawPhone).trim();
  const cleaned = rawText.replace(/[\s\-().]+/g, "");
  if (!cleaned) {
    return {
      value: null,
      warnings: ["phone_number omitted; Patient.telecom was left empty."],
    };
  }

  const plusCount = (cleaned.match(/\+/g) ?? []).length;
  if (plusCount > 1 || (cleaned.includes("+") && !cleaned.startsWith("+"))) {
    throw new Error(`Invalid Nigerian phone number '${rawText}': malformed '+' placement.`);
  }

  const digitsCheck = cleaned.startsWith("+") ? cleaned.slice(1) : cleaned;
  if (!/^\d+$/.test(digitsCheck)) {
    throw new Error(
      `Invalid Nigerian phone number '${rawText}': contains non-numeric characters.`
    );
  }

  let nationalDigits = "";
  if (cleaned.startsWith("+")) {
    if (!cleaned.startsWith("+234")) {
      throw new Error(
        `Invalid Nigerian phone number '${rawText}': foreign or unsupported country code (expected +234).`
      );
    }
    nationalDigits = cleaned.slice(4);
    if (nationalDigits.startsWith("234") && nationalDigits.length > 10) {
      throw new Error(
        `Invalid Nigerian phone number '${rawText}': duplicate country code '+234234...'.`
      );
    }
  } else if (cleaned.startsWith("234") && cleaned.length >= 11) {
    nationalDigits = cleaned.slice(3);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    nationalDigits = cleaned.slice(1);
  } else {
    throw new Error(
      `Invalid Nigerian phone number '${rawText}'. Expected 11-digit local format (e.g. 08031234567) or +234 followed by 10 national digits.`
    );
  }

  if (nationalDigits.length !== 10) {
    throw new Error(
      `Invalid Nigerian phone number '${rawText}': expected 10 national digits after +234, got ${nationalDigits.length}.`
    );
  }

  if (nationalDigits[0] === "0" || new Set(nationalDigits.split("")).size === 1) {
    throw new Error(
      `Invalid Nigerian phone number '${rawText}': cannot be all zeros, repeating digits, or start with 0 after +234.`
    );
  }

  const normalized = `+234${nationalDigits}`;
  const prefix = nationalDigits.slice(0, 2);
  if (STANDARD_NG_MOBILE_PREFIXES.has(prefix)) {
    return { value: normalized, warnings: [] };
  }

  return {
    value: normalized,
    warnings: [
      `Unusual or fixed-line Nigerian prefix '${prefix}' on '${rawText}' normalized to '${normalized}'.`,
    ],
  };
}

export function normalizeNigerianPhone(rawPhone: string): string {
  const result = normalizeNigerianPhoneWithDiagnostics(rawPhone);
  if (result.value === null) {
    throw new Error("Phone number cannot be empty.");
  }
  return result.value;
}

export function normalizeGender(rawGender: string): "male" | "female" | "other" | "unknown" {
  const mapped = GENDER_MAP[rawGender.trim().toLowerCase()];
  if (!mapped) {
    throw new Error(
      `Unsupported gender '${rawGender}'. Expected M, F, Male, Female, Other, or Unknown.`
    );
  }
  return mapped;
}

export function parseLegacyDate(rawDate: string, allowFuture = false): string {
  const text = rawDate.trim();
  if (!text) {
    throw new Error("Date cannot be empty.");
  }

  let year = 0;
  let month = 0;
  let day = 0;

  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [y, m, d] = text.split("-").map(Number);
    year = y;
    month = m;
    day = d;
  } else if (/^\d{2}[/-]\d{2}[/-]\d{4}$/.test(text)) {
    const [d, m, y] = text.split(/[/-]/).map(Number);
    year = y;
    month = m;
    day = d;
  } else {
    throw new Error(
      `Invalid calendar date '${rawDate}'. Supported formats: YYYY-MM-DD, DD/MM/YYYY (day-first), or DD-MM-YYYY.`
    );
  }

  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    throw new Error(`Calendar date '${rawDate}' does not exist.`);
  }

  const iso = `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (!allowFuture) {
    const todayIso = nigeriaTodayIso();
    if (iso > todayIso) {
      throw new Error(`Date '${iso}' cannot be in the future.`);
    }
  }
  return iso;
}

export function nigeriaTodayIso(): string {
  // Nigeria operates on West Africa Time (WAT, UTC+1) year-round.
  return new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
}

function isValidCalendarParts(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function parseEncounterDatetime(rawDt: string, allowFuture = false): string {
  const text = rawDt.trim();
  if (!text) {
    throw new Error("Encounter date cannot be empty.");
  }

  const isoMatch = text.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|([+-])(\d{2}):(\d{2}))?$/
  );
  if (isoMatch) {
    const [, yyyy, mm, dd, hh, min, ss = "00", tzRaw, tzSign, tzH, tzM] = isoMatch;
    const year = Number(yyyy);
    const month = Number(mm);
    const day = Number(dd);
    if (!isValidCalendarParts(year, month, day)) {
      throw new Error(`Invalid encounter datetime '${rawDt}': calendar date does not exist.`);
    }
    const hour = Number(hh);
    const minute = Number(min);
    const second = Number(ss);
    if (hour > 23 || minute > 59 || second > 59) {
      throw new Error(
        `Invalid encounter datetime '${rawDt}': time '${hh}:${min}:${ss}' is out of range.`
      );
    }

    let offsetMinutes = 60; // Default Nigeria WAT (+01:00)
    let tzOut = "+01:00";
    if (tzRaw === "Z") {
      offsetMinutes = 0;
      tzOut = "+00:00";
    } else if (tzRaw && tzSign && tzH && tzM) {
      const tzHour = Number(tzH);
      const tzMinute = Number(tzM);
      if (tzHour > 23 || tzMinute > 59) {
        throw new Error(`Invalid encounter datetime '${rawDt}': timezone offset '${tzRaw}' is out of range.`);
      }
      offsetMinutes = (tzSign === "-" ? -1 : 1) * (tzHour * 60 + tzMinute);
      tzOut = tzRaw;
    }

    const utcMs = Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60_000;
    const watDateIso = new Date(utcMs + 3600_000).toISOString().slice(0, 10);
    if (!allowFuture && watDateIso > nigeriaTodayIso()) {
      throw new Error(`Encounter date '${watDateIso}' cannot be in the future.`);
    }
    return `${yyyy}-${mm}-${dd}T${hh}:${min}:${ss}${tzOut}`;
  }

  const dmyTimeMatch = text.match(/^(\d{2})[/-](\d{2})[/-](\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dmyTimeMatch) {
    const [, dd, mm, yyyy, hh, min, ss = "00"] = dmyTimeMatch;
    const isoDate = parseLegacyDate(`${dd}-${mm}-${yyyy}`, true);
    const hour = Number(hh);
    const minute = Number(min);
    const second = Number(ss);
    if (hour > 23 || minute > 59 || second > 59) {
      throw new Error(
        `Invalid encounter datetime '${rawDt}': time '${hh}:${min}:${ss}' is out of range.`
      );
    }
    if (!allowFuture && isoDate > nigeriaTodayIso()) {
      throw new Error(`Encounter date '${isoDate}' cannot be in the future.`);
    }
    return `${isoDate}T${hh}:${min}:${ss}+01:00`;
  }

  if (/^\d{4}-\d{2}-\d{2}[T ].+$/.test(text) || /^\d{2}[/-]\d{2}[/-]\d{4}\s+.+$/.test(text)) {
    throw new Error(
      `Invalid encounter datetime '${rawDt}'. Expected HH:MM or HH:MM:SS time (e.g. 2026-10-14T09:30 or 14/10/2026 09:30).`
    );
  }

  return parseLegacyDate(text, allowFuture);
}

export function computeAgeYears(dobIso: string): number {
  const [y, m, d] = dobIso.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return 30;
  const [curY, curM, curD] = nigeriaTodayIso().split("-").map(Number);
  let age = curY - y;
  if (curM < m || (curM === m && curD < d)) age -= 1;
  return Math.max(0, age);
}

export const NIGERIAN_STATES = [
  "Abia", "Adamawa", "Akwa Ibom", "Anambra", "Bauchi", "Bayelsa", "Benue", "Borno",
  "Cross River", "Delta", "Ebonyi", "Edo", "Ekiti", "Enugu", "FCT Abuja", "Gombe",
  "Imo", "Jigawa", "Kaduna", "Kano", "Katsina", "Kebbi", "Kogi", "Kwara", "Lagos",
  "Nasarawa", "Niger", "Ogun", "Ondo", "Osun", "Oyo", "Plateau", "Rivers", "Sokoto",
  "Taraba", "Yobe", "Zamfara",
];

const STATE_CANONICAL_LOOKUP = new Map(NIGERIAN_STATES.map((s) => [s.toLowerCase(), s]));
const STATE_ALIASES: Record<string, string> = {
  fct: "FCT Abuja",
  abuja: "FCT Abuja",
  "abuja fct": "FCT Abuja",
  "fct abuja": "FCT Abuja",
  "fct - abuja": "FCT Abuja",
  "federal capital territory": "FCT Abuja",
  nassarawa: "Nasarawa",
  "akwa-ibom": "Akwa Ibom",
  "cross-river": "Cross River",
};

export function normalizeNigerianState(rawState: string): { value: string; warnings: string[] } {
  const cleaned = rawState.trim().replace(/\s+/g, " ");
  if (cleaned.length < 2) {
    throw new Error("state is required.");
  }
  const lowered = cleaned.toLowerCase();
  const base =
    lowered.endsWith(" state") && lowered.length > 6 ? lowered.slice(0, -6).trim() : lowered;
  if (STATE_ALIASES[base]) {
    return { value: STATE_ALIASES[base], warnings: [] };
  }
  const canonical = STATE_CANONICAL_LOOKUP.get(base);
  if (canonical) {
    return { value: canonical, warnings: [] };
  }
  return {
    value: cleaned,
    warnings: [
      `Unrecognized Nigerian state '${cleaned}' retained verbatim; verify spelling against Nigeria 36 states + FCT.`,
    ],
  };
}

export function deterministicUuid(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  let h3 = 0x811c9dc5 ^ 0x85ebca6b;
  let h4 = 0x811c9dc5 ^ 0xc2b2ae35;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x01000193) >>> 0;
    h3 = Math.imul(h3 ^ (c * 31), 0x01000193) >>> 0;
    h4 = Math.imul(h4 ^ (c + 17), 0x01000193) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, "0") +
    h2.toString(16).padStart(8, "0") +
    h3.toString(16).padStart(8, "0") +
    h4.toString(16).padStart(8, "0");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function saltedPseudonym(value: string, salt: string, prefix = "NDPA"): string {
  const digest = deterministicUuid(`${salt}:${value}`).replace(/-/g, "").slice(0, 12).toUpperCase();
  return `${prefix}-${digest}`;
}

function resolveMeta(
  resourceKey: string,
  profilePreset: ProfilePresetId,
  includeProfileMeta: boolean,
  customProfiles: Partial<typeof DEFAULT_REFERENCE_PROFILES>
): { meta: { profile: string[] } } | Record<string, never> {
  const presetProfiles = PROFILE_PRESET_DEFS[profilePreset]?.profiles ?? {};
  if (profilePreset !== "base_r4" && presetProfiles[resourceKey]) {
    return { meta: { profile: [presetProfiles[resourceKey]] } };
  }
  const customUri = customProfiles[resourceKey as keyof typeof DEFAULT_REFERENCE_PROFILES];
  if (includeProfileMeta && customUri && customUri.trim()) {
    return { meta: { profile: [customUri.trim()] } };
  }
  return {};
}

export function translateLegacyRecord(
  input: LegacyEncounterInput,
  options: TranslationOptions = {}
): TranslationOutcome {
  const profilePreset: ProfilePresetId = options.profilePreset ?? "base_r4";
  const includeProfileMeta = Boolean(options.includeProfileMeta) || profilePreset !== "base_r4";
  const anonymize = Boolean(options.anonymize);
  const salt = options.anonymizeSalt ?? "nigeria-fhir-bridge-ndpa-salt";
  const customProfiles = { ...DEFAULT_REFERENCE_PROFILES, ...(options.referenceProfiles ?? {}) };

  const fieldErrors: FieldErrorItem[] = [];
  const pushError = (field: string, message: string) => {
    fieldErrors.push({ field, message });
  };
  const clean = (v?: string | null) => (v ?? "").trim().replace(/\s+/g, " ");

  const facilityCode = clean(input.facility_code);
  const hospitalPatientId = clean(input.hospital_patient_id);
  const surname = clean(input.surname);
  const otherNames = clean(input.other_names);
  const addressLine = clean(input.address_line);
  const lga = clean(input.lga);
  const rawState = clean(input.state);
  const diagnosisText = clean(input.diagnosis_text);
  const visitType = (clean(input.visit_type).toLowerCase() || "outpatient") as VisitType;

  if (facilityCode.length < 2) pushError("facility_code", "facility_code is required.");
  if (!hospitalPatientId) pushError("hospital_patient_id", "hospital_patient_id is required.");
  if (!surname) pushError("surname", "surname is required.");
  if (!otherNames) pushError("other_names", "other_names is required.");
  if (addressLine.length < 2) pushError("address_line", "address_line is required.");
  if (lga.length < 2) pushError("lga", "lga is required.");
  let state = rawState;
  let stateWarnings: string[] = [];
  if (rawState.length < 2) {
    pushError("state", "state is required.");
  } else {
    const stateRes = normalizeNigerianState(rawState);
    state = stateRes.value;
    stateWarnings = stateRes.warnings;
  }
  if (diagnosisText.length < 2) pushError("diagnosis_text", "diagnosis_text is required.");
  if (!VISIT_TYPE_MAP[visitType]) {
    pushError(
      "visit_type",
      `Invalid visit_type '${input.visit_type}'. Expected outpatient, emergency, or inpatient.`
    );
  }

  let nin: string | null = null;
  const rawNin = (input.nin ?? "").replace(/[\s-]/g, "");
  if (rawNin) {
    if (!/^\d{11}$/.test(rawNin)) {
      pushError("nin", "NIN must be exactly 11 digits when provided.");
    } else {
      nin = rawNin;
    }
  }

  let normalizedGender: "male" | "female" | "other" | "unknown" = "unknown";
  try {
    normalizedGender = normalizeGender(String(input.gender ?? ""));
  } catch (err) {
    pushError("gender", (err as Error).message);
  }

  let isoDob = "";
  try {
    isoDob = parseLegacyDate(String(input.date_of_birth ?? ""), false);
  } catch (err) {
    pushError("date_of_birth", (err as Error).message);
  }

  let normalizedPhone: string | null = null;
  let phoneWarnings: string[] = [];
  try {
    const phoneDiag = normalizeNigerianPhoneWithDiagnostics(input.phone_number);
    normalizedPhone = phoneDiag.value;
    phoneWarnings = phoneDiag.warnings;
  } catch (err) {
    pushError("phone_number", (err as Error).message);
  }

  let encounterDateIso = "";
  try {
    encounterDateIso = parseEncounterDatetime(String(input.encounter_date ?? ""), false);
  } catch (err) {
    pushError("encounter_date", (err as Error).message);
  }

  if (isoDob && encounterDateIso && encounterDateIso.slice(0, 10) < isoDob) {
    pushError(
      "encounter_date",
      `encounter_date '${encounterDateIso.slice(0, 10)}' cannot be earlier than patient date_of_birth '${isoDob}'.`
    );
  }

  let icd10: string | null = null;
  const rawIcd = clean(input.icd10_code).toUpperCase();
  if (rawIcd) {
    if (!ICD10_REGEX.test(rawIcd)) {
      pushError(
        "icd10_code",
        `Invalid ICD-10 code '${rawIcd}'. Expected format such as 'B50.9' or 'I10'.`
      );
    } else {
      icd10 = rawIcd;
    }
  }

  const nhiaIn = input.nhia_coverage;
  let nhiaEnrolleeId: string | null = null;
  if (nhiaIn && clean(nhiaIn.enrollee_id)) {
    const cand = clean(nhiaIn.enrollee_id).replace(/\s+/g, "").toUpperCase();
    if (!NHIA_REGEX.test(cand)) {
      pushError("nhia_coverage.enrollee_id", "Invalid NHIA Enrollee ID format.");
    } else {
      nhiaEnrolleeId = cand;
    }
  }

  if (input.referral) {
    const refTarget = clean(input.referral.target_facility_name);
    const refReason = clean(input.referral.reason);
    if ((refTarget || refReason) && (refTarget.length < 2 || refReason.length < 2)) {
      if (refTarget.length < 2) {
        pushError(
          "referral.target_facility_name",
          "Referral Target Facility is required (min 2 characters) when Referral Reason is provided."
        );
      }
      if (refReason.length < 2) {
        pushError(
          "referral.reason",
          "Referral Reason is required (min 2 characters) when Referral Target Facility is provided."
        );
      }
    }
  }

  const v = input.vitals;
  if (v) {
    const checkVitalRange = (
      val: unknown,
      field: string,
      min: number,
      max: number,
      unit: string,
      exclusiveMin = false
    ) => {
      if (val == null) return;
      const num = typeof val === "number" ? val : Number(String(val).trim());
      if (
        Number.isNaN(num) ||
        !Number.isFinite(num) ||
        (exclusiveMin ? num <= min : num < min) ||
        num > max
      ) {
        pushError(`vitals.${field}`, `${field} must be a valid number between ${min} and ${max} ${unit}.`);
      }
    };
    checkVitalRange(v.systolic_bp, "systolic_bp", 40, 320, "mmHg");
    checkVitalRange(v.diastolic_bp, "diastolic_bp", 20, 200, "mmHg");
    checkVitalRange(v.temperature_c, "temperature_c", 30.0, 45.0, "°C");
    checkVitalRange(v.weight_kg, "weight_kg", 0.5, 350.0, "kg", true);
    checkVitalRange(v.muac_cm, "muac_cm", 5.0, 60.0, "cm");
  }

  const labResults = input.lab_results ?? [];
  labResults.forEach((lab, idx) => {
    if (!clean(lab.test_name) || !clean(lab.value)) {
      pushError(`lab_results.${idx}`, "Each lab result requires test_name and value.");
    }
    if (lab.loinc_code && clean(lab.loinc_code) && !LOINC_REGEX.test(clean(lab.loinc_code))) {
      pushError(
        `lab_results.${idx}.loinc_code`,
        `Invalid LOINC code '${lab.loinc_code}' on lab '${lab.test_name}'.`
      );
    }
  });

  const immunizations = input.immunizations ?? [];
  const normalizedImmDates = new Map<number, string>();
  immunizations.forEach((imm, idx) => {
    if (!clean(imm.vaccine_name)) {
      pushError(`immunizations.${idx}.vaccine_name`, "Each immunization entry requires vaccine_name.");
    }
    const rawAdminDate = clean(imm.administration_date);
    if (rawAdminDate) {
      try {
        normalizedImmDates.set(idx, parseEncounterDatetime(rawAdminDate, false));
      } catch (err) {
        pushError(`immunizations.${idx}.administration_date`, (err as Error).message);
      }
    }
  });

  const medications = input.medications ?? [];
  medications.forEach((med, idx) => {
    if (!clean(med.medication_name) || !clean(med.dosage_text)) {
      pushError(
        `medications.${idx}`,
        "Each medication order requires medication_name and dosage_text."
      );
    }
  });

  const errors = fieldErrors.map((e) => e.message);
  if (fieldErrors.length > 0) {
    return {
      ok: false,
      errors,
      fieldErrors,
      warnings: [],
      checks: fieldErrors.slice(0, 4).map((fe, idx) => ({
        id: idx === 0 ? "validation" : `validation-${idx}`,
        status: "fail" as const,
        label: `Validation Failed (${fe.field})`,
        detail: fe.message,
      })),
      patientResource: null,
      bundleResource: null,
    };
  }

  // NDPA 2023 Salted Pseudonymization when anonymize=true
  const effectiveFolderId = anonymize
    ? saltedPseudonym(`${facilityCode}:${hospitalPatientId}`, salt, "MR-ANON")
    : hospitalPatientId;
  const effectiveNin = nin ? (anonymize ? saltedPseudonym(nin, salt, "NIN-HASH") : nin) : null;
  const effectiveSurname = anonymize ? "Redacted" : surname;
  const effectiveOtherNames = anonymize
    ? saltedPseudonym(`${facilityCode}:${hospitalPatientId}:${nin ?? ""}`, salt, "ANON")
    : otherNames;
  const effectivePhone = anonymize ? null : normalizedPhone;
  const effectiveAddressLine = anonymize ? "[REDACTED - NDPA 2023 De-Identified]" : addressLine;
  const effectiveNhiaId = nhiaEnrolleeId
    ? anonymize
      ? saltedPseudonym(nhiaEnrolleeId, salt, "NHIA-HASH")
      : nhiaEnrolleeId
    : null;

  const facilityPatientSystem = `urn:ng:hfr:${facilityCode}:patient-id`;
  const identifiers: Record<string, unknown>[] = [];

  if (effectiveNin) {
    identifiers.push({
      use: "official",
      type: {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/v2-0203",
            code: "NI",
            display: "National unique individual identifier",
          },
        ],
        text: `National Identification Number (NIN)${anonymize ? " [NDPA Pseudonym]" : ""}`,
      },
      system: DEFAULT_NIN_OID,
      value: effectiveNin,
    });
  }

  identifiers.push({
    use: "usual",
    type: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/v2-0203",
          code: "MR",
          display: "Medical record number",
        },
      ],
      text: `Hospital Patient Folder Number${anonymize ? " [NDPA Pseudonym]" : ""}`,
    },
    system: facilityPatientSystem,
    value: effectiveFolderId,
    assigner: {
      display: `HFR Facility ${facilityCode}`,
    },
  });

  const fullName = `${effectiveOtherNames} ${effectiveSurname}`.trim();
  const patientResource: Record<string, unknown> = {
    resourceType: "Patient",
    ...resolveMeta("patient", profilePreset, includeProfileMeta, customProfiles),
    identifier: identifiers,
    active: true,
    name: [
      {
        use: anonymize ? "anonymous" : "official",
        text: fullName,
        family: effectiveSurname,
        given: effectiveOtherNames.split(" ").filter(Boolean),
      },
    ],
    ...(effectivePhone
      ? {
          telecom: [
            {
              system: "phone",
              value: effectivePhone,
              use: "mobile",
            },
          ],
        }
      : {}),
    gender: normalizedGender,
    birthDate: isoDob,
    address: [
      {
        use: "home",
        type: "physical",
        text: `${effectiveAddressLine}, ${lga} LGA, ${state}, Nigeria`,
        line: [effectiveAddressLine],
        district: lga,
        state,
        country: "NG",
      },
    ],
    managingOrganization: {
      identifier: {
        system: DEFAULT_HFR_URI,
        value: facilityCode,
      },
      display: `HFR Facility ${facilityCode}`,
    },
  };

  const patientUuid = deterministicUuid(
    `patient:${facilityCode}:${hospitalPatientId}:${anonymize ? "anon" : "raw"}`
  );
  const encounterUuid = deterministicUuid(
    `encounter:${facilityCode}:${hospitalPatientId}:${encounterDateIso}:${visitType}:${anonymize ? "anon" : "raw"}`
  );
  const conditionUuid = deterministicUuid(`condition:${encounterUuid}:${icd10 ?? diagnosisText}`);

  const patientRef = `urn:uuid:${patientUuid}`;
  const encounterRef = `urn:uuid:${encounterUuid}`;
  const visitMeta = VISIT_TYPE_MAP[visitType];

  const encounterResource: Record<string, unknown> = {
    resourceType: "Encounter",
    ...resolveMeta("encounter", profilePreset, includeProfileMeta, customProfiles),
    status: "finished",
    class: {
      system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
      code: visitMeta.code,
      display: visitMeta.display,
    },
    type: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/v3-ActCode",
            code: visitMeta.code,
            display: visitMeta.label,
          },
        ],
        text: visitMeta.label,
      },
    ],
    subject: { reference: patientRef, display: fullName },
    period: { start: encounterDateIso },
    serviceProvider: {
      identifier: { system: DEFAULT_HFR_URI, value: facilityCode },
      display: `HFR Facility ${facilityCode}`,
    },
  };

  const conditionResource: Record<string, unknown> = {
    resourceType: "Condition",
    ...resolveMeta("condition", profilePreset, includeProfileMeta, customProfiles),
    clinicalStatus: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/condition-clinical",
          code: "active",
          display: "Active",
        },
      ],
    },
    verificationStatus: {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/condition-ver-status",
          code: "confirmed",
          display: "Confirmed",
        },
      ],
    },
    category: [
      {
        coding: [
          {
            system: "http://terminology.hl7.org/CodeSystem/condition-category",
            code: "encounter-diagnosis",
            display: "Encounter Diagnosis",
          },
        ],
      },
    ],
    code: {
      ...(icd10
        ? {
            coding: [
              {
                system: "http://hl7.org/fhir/sid/icd-10",
                code: icd10,
                display: diagnosisText,
              },
            ],
          }
        : {}),
      text: diagnosisText,
    },
    subject: { reference: patientRef, display: fullName },
    encounter: { reference: encounterRef },
    recordedDate: encounterDateIso,
  };

  const entries: Record<string, unknown>[] = [
    {
      fullUrl: patientRef,
      resource: patientResource,
      request: {
        method: "POST",
        url: "Patient",
        ifNoneExist: `identifier=${facilityPatientSystem}|${effectiveFolderId}`,
      },
    },
    {
      fullUrl: encounterRef,
      resource: encounterResource,
      request: { method: "POST", url: "Encounter" },
    },
    {
      fullUrl: `urn:uuid:${conditionUuid}`,
      resource: conditionResource,
      request: { method: "POST", url: "Condition" },
    },
  ];

  // Vitals
  const vitalCategory = [
    {
      coding: [
        {
          system: "http://terminology.hl7.org/CodeSystem/observation-category",
          code: "vital-signs",
          display: "Vital Signs",
        },
      ],
    },
  ];

  if (v && (v.systolic_bp != null || v.diastolic_bp != null)) {
    const components: Record<string, unknown>[] = [];
    if (v.systolic_bp != null) {
      components.push({
        code: { coding: [{ system: "http://loinc.org", code: "8480-6", display: "Systolic blood pressure" }] },
        valueQuantity: { value: Number(v.systolic_bp), unit: "mmHg", system: "http://unitsofmeasure.org", code: "mm[Hg]" },
      });
    }
    if (v.diastolic_bp != null) {
      components.push({
        code: { coding: [{ system: "http://loinc.org", code: "8462-4", display: "Diastolic blood pressure" }] },
        valueQuantity: { value: Number(v.diastolic_bp), unit: "mmHg", system: "http://unitsofmeasure.org", code: "mm[Hg]" },
      });
    }
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`vital-bp:${encounterUuid}`)}`,
      resource: {
        resourceType: "Observation",
        ...resolveMeta("observation", profilePreset, includeProfileMeta, customProfiles),
        status: "final",
        category: vitalCategory,
        code: {
          coding: [{ system: "http://loinc.org", code: "85354-9", display: "Blood pressure panel with all children optional" }],
          text: "Blood Pressure",
        },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        effectiveDateTime: encounterDateIso,
        component: components,
      },
      request: { method: "POST", url: "Observation" },
    });
  }

  const scalarVitals = [
    { key: "temp", val: v?.temperature_c, loinc: "8310-5", display: "Body temperature", text: "Body Temperature", unit: "Cel", ucum: "Cel" },
    { key: "weight", val: v?.weight_kg, loinc: "29463-7", display: "Body weight", text: "Body Weight", unit: "kg", ucum: "kg" },
    { key: "muac", val: v?.muac_cm, loinc: "56072-2", display: "Circumference Mid upper arm - right", text: "Mid-Upper Arm Circumference (MUAC)", unit: "cm", ucum: "cm" },
  ];

  for (const sv of scalarVitals) {
    if (sv.val == null || Number.isNaN(Number(sv.val))) continue;
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`vital-${sv.key}:${encounterUuid}`)}`,
      resource: {
        resourceType: "Observation",
        ...resolveMeta("observation", profilePreset, includeProfileMeta, customProfiles),
        status: "final",
        category: vitalCategory,
        code: { coding: [{ system: "http://loinc.org", code: sv.loinc, display: sv.display }], text: sv.text },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        effectiveDateTime: encounterDateIso,
        valueQuantity: { value: Number(sv.val), unit: sv.unit, system: "http://unitsofmeasure.org", code: sv.ucum },
      },
      request: { method: "POST", url: "Observation" },
    });
  }

  // Labs
  if (labResults.length > 0) {
    const resultRefs: Array<{ reference: string; display: string }> = [];
    labResults.forEach((lab, idx) => {
      const obsUuid = deterministicUuid(`lab:${encounterUuid}:${idx}:${lab.test_name}`);
      const obsRef = `urn:uuid:${obsUuid}`;
      resultRefs.push({ reference: obsRef, display: lab.test_name });

      const interpKey = clean(lab.interpretation).toLowerCase();
      const interpMeta = interpKey
        ? INTERPRETATION_MAP[interpKey] || { code: "IND", display: clean(lab.interpretation) }
        : null;
      const numericVal = Number(lab.value);
      const isNumeric = lab.value.trim() !== "" && Number.isFinite(numericVal);

      entries.push({
        fullUrl: obsRef,
        resource: {
          resourceType: "Observation",
          ...resolveMeta("observation", profilePreset, includeProfileMeta, customProfiles),
          status: "final",
          category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory", display: "Laboratory" }] }],
          code: {
            ...(lab.loinc_code
              ? { coding: [{ system: "http://loinc.org", code: clean(lab.loinc_code), display: lab.test_name }] }
              : {}),
            text: lab.test_name,
          },
          subject: { reference: patientRef, display: fullName },
          encounter: { reference: encounterRef },
          effectiveDateTime: encounterDateIso,
          ...(isNumeric
            ? {
                valueQuantity: {
                  value: numericVal,
                  unit: clean(lab.unit) || "1",
                  ...(clean(lab.unit) ? { system: "http://unitsofmeasure.org", code: clean(lab.unit) } : {}),
                },
              }
            : { valueString: clean(lab.value) }),
          ...(interpMeta
            ? {
                interpretation: [
                  {
                    coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", code: interpMeta.code, display: interpMeta.display }],
                    text: clean(lab.interpretation),
                  },
                ],
              }
            : {}),
        },
        request: { method: "POST", url: "Observation" },
      });
    });

    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`diagnostic-report:${encounterUuid}`)}`,
      resource: {
        resourceType: "DiagnosticReport",
        status: "final",
        category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/v2-0074", code: "LAB", display: "Laboratory" }] }],
        code: { text: "Clinic Laboratory Diagnostic Panel" },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        effectiveDateTime: encounterDateIso,
        result: resultRefs,
      },
      request: { method: "POST", url: "DiagnosticReport" },
    });
  }

  // Immunizations
  immunizations.forEach((imm, idx) => {
    const immUuid = deterministicUuid(`immunization:${encounterUuid}:${idx}:${imm.vaccine_name}`);
    entries.push({
      fullUrl: `urn:uuid:${immUuid}`,
      resource: {
        resourceType: "Immunization",
        ...resolveMeta("immunization", profilePreset, includeProfileMeta, customProfiles),
        status: "completed",
        vaccineCode: {
          ...(clean(imm.vaccine_code)
            ? { coding: [{ system: "http://hl7.org/fhir/sid/cvx", code: clean(imm.vaccine_code), display: imm.vaccine_name }] }
            : {}),
          text: imm.vaccine_name,
        },
        patient: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        occurrenceDateTime: normalizedImmDates.get(idx) ?? encounterDateIso,
        ...(clean(imm.lot_number) ? { lotNumber: clean(imm.lot_number) } : {}),
        ...(imm.dose_number != null ? { protocolApplied: [{ doseNumberPositiveInt: Number(imm.dose_number) }] } : {}),
      },
      request: { method: "POST", url: "Immunization" },
    });
  });

  // Medications
  medications.forEach((med, idx) => {
    const medUuid = deterministicUuid(`medication:${encounterUuid}:${idx}:${med.medication_name}`);
    entries.push({
      fullUrl: `urn:uuid:${medUuid}`,
      resource: {
        resourceType: "MedicationRequest",
        ...resolveMeta("medicationrequest", profilePreset, includeProfileMeta, customProfiles),
        status: "active",
        intent: "order",
        medicationCodeableConcept: { text: med.medication_name },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        authoredOn: encounterDateIso,
        dosageInstruction: [
          {
            text: med.dosage_text,
            ...(clean(med.route) ? { route: { text: clean(med.route) } } : {}),
            ...(clean(med.frequency) ? { timing: { code: { text: clean(med.frequency) } } } : {}),
          },
        ],
        ...(med.duration_days != null
          ? {
              dispenseRequest: {
                expectedSupplyDuration: {
                  value: Number(med.duration_days),
                  unit: "days",
                  system: "http://unitsofmeasure.org",
                  code: "d",
                },
              },
            }
          : {}),
      },
      request: { method: "POST", url: "MedicationRequest" },
    });
  });

  // Allergies
  (input.allergies ?? []).forEach((alg, idx) => {
    if (!clean(alg.substance)) return;
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`allergy:${encounterUuid}:${idx}:${alg.substance}`)}`,
      resource: {
        resourceType: "AllergyIntolerance",
        clinicalStatus: {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical", code: "active", display: "Active" }],
        },
        verificationStatus: {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/allergyintolerance-verification", code: "confirmed", display: "Confirmed" }],
        },
        criticality: alg.criticality || "high",
        code: { text: clean(alg.substance) },
        patient: { reference: patientRef, display: fullName },
        ...(clean(alg.reaction) ? { note: [{ text: clean(alg.reaction) }] } : {}),
      },
      request: { method: "POST", url: "AllergyIntolerance" },
    });
  });

  // NHIA Coverage
  if (effectiveNhiaId) {
    const schemeName = clean(nhiaIn?.scheme_name) || "NHIA Formal Sector Social Health Insurance";
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`nhia-coverage:${encounterUuid}:${effectiveNhiaId}`)}`,
      resource: {
        resourceType: "Coverage",
        identifier: [{ system: DEFAULT_NHIA_URI, value: effectiveNhiaId }],
        status: nhiaIn?.status || "active",
        type: {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ActCode", code: "PUBLICPOL", display: "Public Health Program" }],
          text: schemeName,
        },
        subscriber: { reference: patientRef, display: fullName },
        subscriberId: effectiveNhiaId,
        beneficiary: { reference: patientRef, display: fullName },
        payor: [{ display: clean(nhiaIn?.payor_name) || "National Health Insurance Authority (NHIA)" }],
        class: [
          {
            type: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/coverage-class", code: "plan", display: "Plan" }] },
            value: clean(nhiaIn?.plan_code) || "NHIA-GIFSHIP",
            name: schemeName,
          },
        ],
      },
      request: { method: "POST", url: "Coverage" },
    });
  }

  // Upward Referral ServiceRequest
  if (input.referral && clean(input.referral.target_facility_name) && clean(input.referral.reason)) {
    const ref = input.referral;
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`referral:${encounterUuid}:${ref.target_facility_name}`)}`,
      resource: {
        resourceType: "ServiceRequest",
        status: "active",
        intent: "order",
        category: [{ coding: [{ system: "http://snomed.info/sct", code: "3457005", display: "Patient referral" }], text: "Upward Facility Referral" }],
        priority: ref.priority || "urgent",
        code: { text: `Clinical Referral to ${clean(ref.target_facility_name)}` },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        authoredOn: encounterDateIso,
        requester: {
          identifier: { system: DEFAULT_HFR_URI, value: facilityCode },
          display: `HFR Facility ${facilityCode}`,
        },
        performer: [
          {
            display: clean(ref.target_facility_name),
            ...(clean(ref.target_hfr_code)
              ? { identifier: { system: DEFAULT_HFR_URI, value: clean(ref.target_hfr_code) } }
              : {}),
          },
        ],
        reasonCode: [{ text: clean(ref.reason) }],
      },
      request: { method: "POST", url: "ServiceRequest" },
    });
  }

  // NDPA 2023 & GAID 2025 Consent
  const consentWarnings: string[] = [];
  if (input.consent) {
    const cStatus = input.consent.status || "active";
    const cPurpose = input.consent.purpose || "TREAT";
    const age = computeAgeYears(isoDob);
    const rawGuardianName = clean(input.consent.guardian_name) || null;
    const hasGuardian = Boolean(rawGuardianName);
    const guardianName = anonymize ? null : rawGuardianName;
    if (age < 18 && cStatus === "active" && !hasGuardian) {
      consentWarnings.push(
        `GAID 2025 Minor Consent Check: Patient age is ${age} (<18); guardian_name should be captured.`
      );
    }
    const consentTime = input.consent.timestamp || new Date().toISOString();
    const relLabel = clean(input.consent.guardian_relationship) || "Parent/Guardian";
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`consent:${encounterUuid}:${cStatus}`)}`,
      resource: {
        resourceType: "Consent",
        status: cStatus,
        scope: {
          coding: [{ system: "http://terminology.hl7.org/CodeSystem/consentscope", code: "patient-privacy", display: "Privacy Consent" }],
          text: "NDPA 2023 & GAID 2025 Article 18 Explicit Privacy Consent",
        },
        category: [{ coding: [{ system: "http://loinc.org", code: "59284-0", display: "Consent Document" }], text: "Withdrawable Electronic Health Data Consent" }],
        patient: { reference: patientRef, display: fullName },
        dateTime: consentTime,
        performer: [
          guardianName
            ? { display: `${guardianName} (${relLabel})` }
            : anonymize && hasGuardian
            ? { display: `Parent/Guardian [REDACTED] (${relLabel})` }
            : { reference: patientRef, display: fullName },
        ],
        organization: [{ display: `HFR Facility ${facilityCode}` }],
        policyRule: {
          coding: [{ system: "https://ndpc.gov.ng/ndpa-2023", code: "GAID-2025-ART18", display: "Nigeria Data Protection Act 2023 / GAID 2025 Article 18" }],
          text: "NDPA 2023 & GAID 2025",
        },
        verification: [{ verified: cStatus === "active" && (age >= 18 || hasGuardian), verificationDate: consentTime }],
        provision: {
          type: cStatus === "active" ? "permit" : "deny",
          purpose: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ActReason", code: cPurpose, display: cPurpose }],
        },
      },
      request: { method: "POST", url: "Consent" },
    });
  }

  const bundleResource: Record<string, unknown> = {
    resourceType: "Bundle",
    type: "transaction",
    entry: entries,
  };

  const phoneCheck: ValidationCheckItem = anonymize
    ? {
        id: "privacy",
        status: "pass",
        label: "NDPA 2023 Anonymized",
        detail: `Salted pseudonyms applied (${effectiveOtherNames}) · telecom & street redacted`,
      }
    : normalizedPhone === null
    ? {
        id: "phone",
        status: "info",
        label: "Phone Omitted (Optional)",
        detail: phoneWarnings[0] ?? "Patient.telecom left empty.",
      }
    : phoneWarnings.length > 0
    ? {
        id: "phone",
        status: "info",
        label: "Phone Normalized (Advisory)",
        detail: phoneWarnings[0],
      }
    : {
        id: "phone",
        status: "pass",
        label: "Phone E.164 Normalized",
        detail: `${String(input.phone_number).trim()} -> ${normalizedPhone}`,
      };

  const checks: ValidationCheckItem[] = [
    phoneCheck,
    {
      id: "date-gender",
      status: "pass",
      label: "Date & Gender Mapped",
      detail: `birthDate=${isoDob} · gender=${normalizedGender}`,
    },
    {
      id: "identifiers",
      status: effectiveNin ? "pass" : "info",
      label: effectiveNin ? "NIN + HFR IDs Sliced" : "Optional NIN Omitted",
      detail: effectiveNin ? `NI:${effectiveNin} + MR:${effectiveFolderId}` : `MR:${effectiveFolderId}`,
    },
    {
      id: "bundle",
      status: profilePreset === "nigeria_core_experimental" ? "info" : "pass",
      label:
        profilePreset === "nphcda_immunization_ig"
          ? "NPHCDA-ImmunizationIG"
          : profilePreset === "nigeria_core_experimental"
          ? "Nigeria-Core 0.0.0 (Exp.)"
          : "Base FHIR R4 Transaction",
      detail: `${entries.length} resources · Meta.profile ${includeProfileMeta ? "attached" : "omitted by default"}`,
    },
  ];

  return {
    ok: true,
    errors: [],
    fieldErrors: [],
    warnings: [...phoneWarnings, ...stateWarnings, ...consentWarnings],
    checks,
    patientResource,
    bundleResource,
  };
}

export interface IpsExportResult {
  ips_bundle: Record<string, unknown>;
  qr_payload: string;
  summary_card: {
    v: string;
    hfr: string;
    mr: string;
    name: string;
    dob: string;
    sex: string;
    dx: string;
    rx: string[];
    imm: string[];
    alg: string[];
    nhia: string | null;
    ref: string | null;
    anon: boolean;
  };
  generated_at: string;
}

export function buildIpsPatientSummary(
  input: LegacyEncounterInput,
  options: TranslationOptions = {}
): IpsExportResult | null {
  const outcome = translateLegacyRecord(input, options);
  if (!outcome.ok || !outcome.bundleResource || !outcome.patientResource) return null;

  const entries = (outcome.bundleResource.entry as Array<Record<string, unknown>>) ?? [];
  const patientEntry = entries.find(
    (e) => (e.resource as Record<string, unknown>)?.resourceType === "Patient"
  );
  if (!patientEntry) return null;

  const patientRef = String(patientEntry.fullUrl);
  const pRes = patientEntry.resource as Record<string, unknown>;
  const pName = String(((pRes.name as Array<{ text?: string }>) ?? [{}])[0]?.text ?? "Patient");
  const pMr = String(((pRes.identifier as Array<{ value?: string }>) ?? []).slice(-1)[0]?.value ?? "");
  const anonymize = Boolean(options.anonymize);

  const refsFor = (types: string[]) =>
    entries
      .filter((e) => types.includes(String((e.resource as Record<string, unknown>)?.resourceType)))
      .map((e) => ({ reference: String(e.fullUrl) }));

  const condRefs = refsFor(["Condition"]);
  const medRefs = refsFor(["MedicationRequest"]);
  const algRefs = refsFor(["AllergyIntolerance"]);
  const immRefs = refsFor(["Immunization"]);
  const obsRefs = refsFor(["Observation", "DiagnosticReport"]);
  const nowIso = new Date().toISOString();
  const compUuid = deterministicUuid(`ips-composition:${patientRef}:${input.encounter_date}`);

  const composition = {
    resourceType: "Composition",
    status: "final",
    type: {
      coding: [{ system: "http://loinc.org", code: "60591-5", display: "Patient summary Document" }],
      text: "International Patient Summary (IPS - Nigeria)",
    },
    subject: { reference: patientRef, display: pName },
    date: nowIso,
    author: [
      {
        identifier: { system: DEFAULT_HFR_URI, value: input.facility_code },
        display: `HFR Facility ${input.facility_code}`,
      },
    ],
    title: `Nigeria Patient Summary Card - ${pName}`,
    section: [
      {
        title: "Active Problems & Diagnoses",
        code: { coding: [{ system: "http://loinc.org", code: "11450-4", display: "Problem list - Reported" }] },
        ...(condRefs.length > 0
          ? { entry: condRefs }
          : {
              emptyReason: {
                coding: [
                  {
                    system: "http://terminology.hl7.org/CodeSystem/list-empty-reason",
                    code: "nilknown",
                    display: "No active problems recorded",
                  },
                ],
              },
            }),
      },
      {
        title: "Medication Summary",
        code: { coding: [{ system: "http://loinc.org", code: "10160-0", display: "History of Medication use Narrative" }] },
        ...(medRefs.length > 0
          ? { entry: medRefs }
          : { emptyReason: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "nilknown", display: "Nil Known" }] } }),
      },
      {
        title: "Allergies and Intolerances",
        code: { coding: [{ system: "http://loinc.org", code: "48765-2", display: "Allergies and adverse reactions Document" }] },
        ...(algRefs.length > 0
          ? { entry: algRefs }
          : { emptyReason: { coding: [{ system: "http://terminology.hl7.org/CodeSystem/list-empty-reason", code: "nilknown", display: "No known allergies recorded" }] } }),
      },
      {
        title: "Immunization History",
        code: { coding: [{ system: "http://loinc.org", code: "11369-6", display: "History of Immunization Narrative" }] },
        ...(immRefs.length > 0
          ? { entry: immRefs }
          : {
              emptyReason: {
                coding: [
                  {
                    system: "http://terminology.hl7.org/CodeSystem/list-empty-reason",
                    code: "nilknown",
                    display: "No immunizations recorded",
                  },
                ],
              },
            }),
      },
      ...(obsRefs.length > 0
        ? [
            {
              title: "Vital Signs & Diagnostic Results",
              code: { coding: [{ system: "http://loinc.org", code: "30954-2", display: "Relevant diagnostic tests/laboratory data Narrative" }] },
              entry: obsRefs,
            },
          ]
        : []),
    ],
  };

  const ipsBundle = {
    resourceType: "Bundle",
    identifier: {
      system: "https://nigeria-fhir-bridge.org/ips",
      value: `IPS-${compUuid.slice(0, 12).toUpperCase()}`,
    },
    type: "document",
    timestamp: nowIso,
    entry: [
      { fullUrl: `urn:uuid:${compUuid}`, resource: composition },
      ...entries.map((e) => ({ fullUrl: e.fullUrl, resource: e.resource })),
    ],
  };

  const summaryCard = {
    v: "IPS-NG-V1",
    hfr: input.facility_code,
    mr: pMr,
    name: pName,
    dob: String(pRes.birthDate ?? ""),
    sex: String(pRes.gender ?? ""),
    dx: `${input.icd10_code ? `${input.icd10_code} ` : ""}${input.diagnosis_text}`.trim(),
    rx: (input.medications ?? []).slice(0, 4).map((m) => m.medication_name),
    imm: (input.immunizations ?? []).slice(0, 5).map((i) => `${i.vaccine_name}#D${i.dose_number ?? 1}`),
    alg:
      (input.allergies ?? []).length > 0
        ? (input.allergies ?? []).slice(0, 4).map((a) => a.substance)
        : ["None recorded"],
    nhia: input.nhia_coverage && !anonymize ? input.nhia_coverage.enrollee_id : null,
    ref: input.referral?.target_facility_name ?? null,
    anon: anonymize,
  };

  return {
    ips_bundle: ipsBundle,
    qr_payload: JSON.stringify(summaryCard),
    summary_card: summaryCard,
    generated_at: nowIso,
  };
}
