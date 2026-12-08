export type VisitType = "outpatient" | "emergency" | "inpatient";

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

export const DEFAULT_REFERENCE_PROFILES = {
  patient: "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-patient",
  encounter: "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-encounter",
  condition: "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-condition",
  observation: "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-observation",
  immunization: "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-immunization",
  medicationrequest:
    "https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-medicationrequest",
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
    // Explicit Nigerian day-first convention (DD/MM/YYYY or DD-MM-YYYY)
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
    const todayIso = new Date().toISOString().slice(0, 10);
    if (iso > todayIso) {
      throw new Error(`Date '${iso}' cannot be in the future.`);
    }
  }
  return iso;
}

export function parseEncounterDatetime(rawDt: string): string {
  const text = rawDt.trim();
  if (!text) {
    throw new Error("Encounter date cannot be empty.");
  }
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:\d{2})?$/.test(text)) {
    const parsed = new Date(text);
    if (!Number.isNaN(parsed.getTime())) {
      return text.endsWith("Z") || /[+-]\d{2}:\d{2}$/.test(text) ? text : `${text}+01:00`;
    }
  }
  const dmyTimeMatch = text.match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (dmyTimeMatch) {
    const [, dd, mm, yyyy, hh, min, ss = "00"] = dmyTimeMatch;
    const isoDate = parseLegacyDate(`${dd}/${mm}/${yyyy}`, true);
    const hour = Number(hh);
    const minute = Number(min);
    const second = Number(ss);
    if (hour <= 23 && minute <= 59 && second <= 59) {
      return `${isoDate}T${hh}:${min}:${ss}+01:00`;
    }
  }
  return parseLegacyDate(text, true);
}

export const NIGERIAN_STATES = [
  "Abia",
  "Adamawa",
  "Akwa Ibom",
  "Anambra",
  "Bauchi",
  "Bayelsa",
  "Benue",
  "Borno",
  "Cross River",
  "Delta",
  "Ebonyi",
  "Edo",
  "Ekiti",
  "Enugu",
  "FCT Abuja",
  "Gombe",
  "Imo",
  "Jigawa",
  "Kaduna",
  "Kano",
  "Katsina",
  "Kebbi",
  "Kogi",
  "Kwara",
  "Lagos",
  "Nasarawa",
  "Niger",
  "Ogun",
  "Ondo",
  "Osun",
  "Oyo",
  "Plateau",
  "Rivers",
  "Sokoto",
  "Taraba",
  "Yobe",
  "Zamfara",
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

function optionalMeta(
  enabled: boolean,
  profileUri?: string
): { meta: { profile: string[] } } | Record<string, never> {
  if (enabled && profileUri && profileUri.trim()) {
    return { meta: { profile: [profileUri.trim()] } };
  }
  return {};
}

export function translateLegacyRecord(
  input: LegacyEncounterInput,
  options: TranslationOptions = {}
): TranslationOutcome {
  const includeProfileMeta = Boolean(options.includeProfileMeta);
  const profiles = { ...DEFAULT_REFERENCE_PROFILES, ...(options.referenceProfiles ?? {}) };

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
    encounterDateIso = parseEncounterDatetime(String(input.encounter_date ?? ""));
  } catch (err) {
    pushError("encounter_date", (err as Error).message);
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
  immunizations.forEach((imm, idx) => {
    if (!clean(imm.vaccine_name)) {
      pushError(`immunizations.${idx}.vaccine_name`, "Each immunization entry requires vaccine_name.");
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
      checks: [
        {
          id: "validation",
          status: "fail",
          label: `Validation Failed (${fieldErrors[0].field})`,
          detail: fieldErrors[0].message,
        },
      ],
      patientResource: null,
      bundleResource: null,
    };
  }

  const facilityPatientSystem = `urn:ng:hfr:${facilityCode}:patient-id`;
  const identifiers: Record<string, unknown>[] = [];

  if (nin) {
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
        text: "National Identification Number (NIN)",
      },
      system: DEFAULT_NIN_OID,
      value: nin,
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
      text: "Hospital Patient Folder Number",
    },
    system: facilityPatientSystem,
    value: hospitalPatientId,
    assigner: {
      display: `HFR Facility ${facilityCode}`,
    },
  });

  const fullName = `${otherNames} ${surname}`.trim();
  const patientResource: Record<string, unknown> = {
    resourceType: "Patient",
    ...optionalMeta(includeProfileMeta, profiles.patient),
    identifier: identifiers,
    active: true,
    name: [
      {
        use: "official",
        text: fullName,
        family: surname,
        given: otherNames.split(" ").filter(Boolean),
      },
    ],
    ...(normalizedPhone
      ? {
          telecom: [
            {
              system: "phone",
              value: normalizedPhone,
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
        text: `${addressLine}, ${lga} LGA, ${state}, Nigeria`,
        line: [addressLine],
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

  const patientUuid = deterministicUuid(`patient:${facilityCode}:${hospitalPatientId}`);
  const encounterUuid = deterministicUuid(
    `encounter:${facilityCode}:${hospitalPatientId}:${encounterDateIso}:${visitType}`
  );
  const conditionUuid = deterministicUuid(`condition:${encounterUuid}:${icd10 ?? diagnosisText}`);

  const patientRef = `urn:uuid:${patientUuid}`;
  const encounterRef = `urn:uuid:${encounterUuid}`;
  const visitMeta = VISIT_TYPE_MAP[visitType];

  const encounterResource: Record<string, unknown> = {
    resourceType: "Encounter",
    ...optionalMeta(includeProfileMeta, profiles.encounter),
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
    subject: {
      reference: patientRef,
      display: fullName,
    },
    period: {
      start: encounterDateIso,
    },
    serviceProvider: {
      identifier: {
        system: DEFAULT_HFR_URI,
        value: facilityCode,
      },
      display: `HFR Facility ${facilityCode}`,
    },
  };

  const conditionResource: Record<string, unknown> = {
    resourceType: "Condition",
    ...optionalMeta(includeProfileMeta, profiles.condition),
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
    subject: {
      reference: patientRef,
      display: fullName,
    },
    encounter: {
      reference: encounterRef,
    },
    recordedDate: encounterDateIso,
  };

  const entries: Record<string, unknown>[] = [
    {
      fullUrl: patientRef,
      resource: patientResource,
      request: {
        method: "POST",
        url: "Patient",
        ifNoneExist: `identifier=${facilityPatientSystem}|${hospitalPatientId}`,
      },
    },
    {
      fullUrl: encounterRef,
      resource: encounterResource,
      request: {
        method: "POST",
        url: "Encounter",
      },
    },
    {
      fullUrl: `urn:uuid:${conditionUuid}`,
      resource: conditionResource,
      request: {
        method: "POST",
        url: "Condition",
      },
    },
  ];

  // Vital Signs Observations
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
        code: {
          coding: [{ system: "http://loinc.org", code: "8480-6", display: "Systolic blood pressure" }],
        },
        valueQuantity: {
          value: Number(v.systolic_bp),
          unit: "mmHg",
          system: "http://unitsofmeasure.org",
          code: "mm[Hg]",
        },
      });
    }
    if (v.diastolic_bp != null) {
      components.push({
        code: {
          coding: [{ system: "http://loinc.org", code: "8462-4", display: "Diastolic blood pressure" }],
        },
        valueQuantity: {
          value: Number(v.diastolic_bp),
          unit: "mmHg",
          system: "http://unitsofmeasure.org",
          code: "mm[Hg]",
        },
      });
    }
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`vital-bp:${encounterUuid}`)}`,
      resource: {
        resourceType: "Observation",
        ...optionalMeta(includeProfileMeta, profiles.observation),
        status: "final",
        category: vitalCategory,
        code: {
          coding: [
            {
              system: "http://loinc.org",
              code: "85354-9",
              display: "Blood pressure panel with all children optional",
            },
          ],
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

  const scalarVitals: Array<{
    key: string;
    val: number | null | undefined;
    loinc: string;
    display: string;
    text: string;
    unit: string;
    ucum: string;
  }> = [
    {
      key: "temp",
      val: v?.temperature_c,
      loinc: "8310-5",
      display: "Body temperature",
      text: "Body Temperature",
      unit: "Cel",
      ucum: "Cel",
    },
    {
      key: "weight",
      val: v?.weight_kg,
      loinc: "29463-7",
      display: "Body weight",
      text: "Body Weight",
      unit: "kg",
      ucum: "kg",
    },
    {
      key: "muac",
      val: v?.muac_cm,
      loinc: "56072-2",
      display: "Circumference Mid upper arm - right",
      text: "Mid-Upper Arm Circumference (MUAC)",
      unit: "cm",
      ucum: "cm",
    },
  ];

  for (const sv of scalarVitals) {
    if (sv.val == null || Number.isNaN(Number(sv.val))) continue;
    entries.push({
      fullUrl: `urn:uuid:${deterministicUuid(`vital-${sv.key}:${encounterUuid}`)}`,
      resource: {
        resourceType: "Observation",
        ...optionalMeta(includeProfileMeta, profiles.observation),
        status: "final",
        category: vitalCategory,
        code: {
          coding: [{ system: "http://loinc.org", code: sv.loinc, display: sv.display }],
          text: sv.text,
        },
        subject: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        effectiveDateTime: encounterDateIso,
        valueQuantity: {
          value: Number(sv.val),
          unit: sv.unit,
          system: "http://unitsofmeasure.org",
          code: sv.ucum,
        },
      },
      request: { method: "POST", url: "Observation" },
    });
  }

  // Laboratory Results + DiagnosticReport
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
      const isNumeric = lab.value.trim() !== "" && !Number.isNaN(numericVal);

      entries.push({
        fullUrl: obsRef,
        resource: {
          resourceType: "Observation",
          ...optionalMeta(includeProfileMeta, profiles.observation),
          status: "final",
          category: [
            {
              coding: [
                {
                  system: "http://terminology.hl7.org/CodeSystem/observation-category",
                  code: "laboratory",
                  display: "Laboratory",
                },
              ],
            },
          ],
          code: {
            ...(lab.loinc_code
              ? {
                  coding: [
                    {
                      system: "http://loinc.org",
                      code: clean(lab.loinc_code),
                      display: lab.test_name,
                    },
                  ],
                }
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
                  ...(clean(lab.unit)
                    ? { system: "http://unitsofmeasure.org", code: clean(lab.unit) }
                    : {}),
                },
              }
            : { valueString: clean(lab.value) }),
          ...(interpMeta
            ? {
                interpretation: [
                  {
                    coding: [
                      {
                        system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation",
                        code: interpMeta.code,
                        display: interpMeta.display,
                      },
                    ],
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
        category: [
          {
            coding: [
              {
                system: "http://terminology.hl7.org/CodeSystem/v2-0074",
                code: "LAB",
                display: "Laboratory",
              },
            ],
          },
        ],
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
        ...optionalMeta(includeProfileMeta, profiles.immunization),
        status: "completed",
        vaccineCode: {
          ...(clean(imm.vaccine_code)
            ? {
                coding: [
                  {
                    system: "http://hl7.org/fhir/sid/cvx",
                    code: clean(imm.vaccine_code),
                    display: imm.vaccine_name,
                  },
                ],
              }
            : {}),
          text: imm.vaccine_name,
        },
        patient: { reference: patientRef, display: fullName },
        encounter: { reference: encounterRef },
        occurrenceDateTime: clean(imm.administration_date) || encounterDateIso,
        ...(clean(imm.lot_number) ? { lotNumber: clean(imm.lot_number) } : {}),
        ...(imm.dose_number != null
          ? { protocolApplied: [{ doseNumberPositiveInt: Number(imm.dose_number) }] }
          : {}),
      },
      request: { method: "POST", url: "Immunization" },
    });
  });

  // MedicationRequests
  medications.forEach((med, idx) => {
    const medUuid = deterministicUuid(`medication:${encounterUuid}:${idx}:${med.medication_name}`);
    entries.push({
      fullUrl: `urn:uuid:${medUuid}`,
      resource: {
        resourceType: "MedicationRequest",
        ...optionalMeta(includeProfileMeta, profiles.medicationrequest),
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

  const bundleResource: Record<string, unknown> = {
    resourceType: "Bundle",
    type: "transaction",
    entry: entries,
  };

  const phoneCheck: ValidationCheckItem =
    normalizedPhone === null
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
      status: nin ? "pass" : "info",
      label: nin ? "NIN + HFR IDs Sliced" : "Optional NIN Omitted",
      detail: nin ? `NI:${nin} + MR:${hospitalPatientId}` : `MR:${hospitalPatientId}`,
    },
    {
      id: "bundle",
      status: "pass",
      label: includeProfileMeta ? "FHIR R4 + Reference Meta" : "Base FHIR R4 Transaction",
      detail: `${entries.length} resources · Meta.profile ${includeProfileMeta ? "attached" : "omitted by default"}`,
    },
  ];

  return {
    ok: true,
    errors: [],
    fieldErrors: [],
    warnings: [...phoneWarnings, ...stateWarnings],
    checks,
    patientResource,
    bundleResource,
  };
}
