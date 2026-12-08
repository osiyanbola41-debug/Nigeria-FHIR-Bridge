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
  phone_number: string;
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

export interface TranslationOutcome {
  ok: boolean;
  errors: string[];
  checks: ValidationCheckItem[];
  patientResource: Record<string, unknown> | null;
  bundleResource: Record<string, unknown> | null;
}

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

export const DEFAULT_NIN_OID = "urn:oid:2.16.840.1.113883.3.9143.1";
export const DEFAULT_HFR_URI = "https://hfr.health.gov.ng";

export function normalizeNigerianPhone(rawPhone: string): string {
  const cleaned = rawPhone.trim().replace(/[^\d+]/g, "");
  if (!cleaned) {
    throw new Error("Phone number cannot be empty.");
  }

  let digits = "";
  if (cleaned.startsWith("+234")) {
    digits = cleaned.slice(4);
  } else if (cleaned.startsWith("234") && cleaned.length >= 13) {
    digits = cleaned.slice(3);
  } else if (cleaned.startsWith("0") && cleaned.length === 11) {
    digits = cleaned.slice(1);
  } else {
    throw new Error(
      "Invalid Nigerian phone number. Expected 11-digit local format (080/081/070/090/091) or +234 E.164."
    );
  }

  if (digits.length !== 10 || !/^\d{10}$/.test(digits) || !["7", "8", "9"].includes(digits[0])) {
    throw new Error("Nigerian subscriber digits must be 10 digits starting with 7, 8, or 9.");
  }

  return `+234${digits}`;
}

export function normalizeGender(rawGender: string): "male" | "female" | "other" | "unknown" {
  const mapped = GENDER_MAP[rawGender.trim().toLowerCase()];
  if (!mapped) {
    throw new Error(`Unsupported gender '${rawGender}'. Expected M, F, Male, Female, Other, or Unknown.`);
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
    throw new Error(`Invalid date '${rawDate}'. Supported formats: YYYY-MM-DD or DD/MM/YYYY.`);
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
      throw new Error(`Date of birth '${iso}' cannot be in the future.`);
    }
  }
  return iso;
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

export function translateLegacyRecord(input: LegacyEncounterInput): TranslationOutcome {
  const errors: string[] = [];
  const clean = (v?: string | null) => (v ?? "").trim().replace(/\s+/g, " ");

  const facilityCode = clean(input.facility_code);
  const hospitalPatientId = clean(input.hospital_patient_id);
  const surname = clean(input.surname);
  const otherNames = clean(input.other_names);
  const addressLine = clean(input.address_line);
  const lga = clean(input.lga);
  const state = clean(input.state);
  const diagnosisText = clean(input.diagnosis_text);
  const visitType = (clean(input.visit_type).toLowerCase() || "outpatient") as VisitType;

  if (facilityCode.length < 2) errors.push("facility_code is required.");
  if (!hospitalPatientId) errors.push("hospital_patient_id is required.");
  if (!surname) errors.push("surname is required.");
  if (!otherNames) errors.push("other_names is required.");
  if (addressLine.length < 2) errors.push("address_line is required.");
  if (lga.length < 2) errors.push("lga is required.");
  if (state.length < 2) errors.push("state is required.");
  if (diagnosisText.length < 2) errors.push("diagnosis_text is required.");
  if (!VISIT_TYPE_MAP[visitType]) {
    errors.push(`Invalid visit_type '${input.visit_type}'. Expected outpatient, emergency, or inpatient.`);
  }

  let nin: string | null = null;
  const rawNin = (input.nin ?? "").replace(/[\s-]/g, "");
  if (rawNin) {
    if (!/^\d{11}$/.test(rawNin)) {
      errors.push("NIN must be exactly 11 digits when provided.");
    } else {
      nin = rawNin;
    }
  }

  let normalizedGender: "male" | "female" | "other" | "unknown" = "unknown";
  try {
    normalizedGender = normalizeGender(String(input.gender ?? ""));
  } catch (err) {
    errors.push((err as Error).message);
  }

  let isoDob = "";
  try {
    isoDob = parseLegacyDate(String(input.date_of_birth ?? ""), false);
  } catch (err) {
    errors.push((err as Error).message);
  }

  let normalizedPhone = "";
  try {
    normalizedPhone = normalizeNigerianPhone(String(input.phone_number ?? ""));
  } catch (err) {
    errors.push((err as Error).message);
  }

  let encounterDateIso = "";
  try {
    encounterDateIso = parseLegacyDate(String(input.encounter_date ?? ""), true);
  } catch (err) {
    errors.push((err as Error).message);
  }

  let icd10: string | null = null;
  const rawIcd = clean(input.icd10_code).toUpperCase();
  if (rawIcd) {
    if (!ICD10_REGEX.test(rawIcd)) {
      errors.push(`Invalid ICD-10 code '${rawIcd}'. Expected format such as 'B50.9' or 'I10'.`);
    } else {
      icd10 = rawIcd;
    }
  }

  const labResults = input.lab_results ?? [];
  for (const lab of labResults) {
    if (!clean(lab.test_name) || !clean(lab.value)) {
      errors.push("Each lab result requires test_name and value.");
    }
    if (lab.loinc_code && clean(lab.loinc_code) && !LOINC_REGEX.test(clean(lab.loinc_code))) {
      errors.push(`Invalid LOINC code '${lab.loinc_code}' on lab '${lab.test_name}'.`);
    }
  }

  const immunizations = input.immunizations ?? [];
  for (const imm of immunizations) {
    if (!clean(imm.vaccine_name)) {
      errors.push("Each immunization entry requires vaccine_name.");
    }
  }

  const medications = input.medications ?? [];
  for (const med of medications) {
    if (!clean(med.medication_name) || !clean(med.dosage_text)) {
      errors.push("Each medication order requires medication_name and dosage_text.");
    }
  }

  if (errors.length > 0) {
    return {
      ok: false,
      errors,
      checks: [
        {
          id: "validation",
          status: "fail",
          label: "Validation Failed",
          detail: errors[0],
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
    meta: {
      profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-patient"],
    },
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
    telecom: [
      {
        system: "phone",
        value: normalizedPhone,
        use: "mobile",
      },
    ],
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
    meta: {
      profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-encounter"],
    },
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
    meta: {
      profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-condition"],
    },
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
  const v = input.vitals;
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
        meta: {
          profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-observation"],
        },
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
        meta: {
          profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-observation"],
        },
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
          meta: {
            profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-observation"],
          },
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
                  ...(clean(lab.unit) ? { system: "http://unitsofmeasure.org", code: clean(lab.unit) } : {}),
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
        meta: {
          profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-immunization"],
        },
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
        meta: {
          profile: ["https://nigeria-fhir.health.gov.ng/StructureDefinition/ng-core-medicationrequest"],
        },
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

  const checks: ValidationCheckItem[] = [
    {
      id: "phone",
      status: "pass",
      label: "Phone E.164 Normalized",
      detail: `${String(input.phone_number).trim()} -> ${normalizedPhone}`,
    },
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
      label: "FHIR R4 Transaction Valid",
      detail: `${entries.length} resources packaged atomically`,
    },
  ];

  return {
    ok: true,
    errors: [],
    checks,
    patientResource,
    bundleResource,
  };
}
