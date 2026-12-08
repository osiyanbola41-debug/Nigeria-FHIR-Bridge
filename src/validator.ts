import { DEFAULT_NIN_OID } from "./fhirMapper.ts";

export type ValidationTier = "base_fhir_r4" | "reference_advisory";

export interface FhirRuleCheck {
  rule_id: string;
  tier: ValidationTier;
  status: "pass" | "warn" | "fail";
  title: string;
  path: string;
  message: string;
}

export interface FhirValidationReport {
  valid: boolean;
  base_fhir_r4_valid: boolean;
  reference_target: string;
  resource_type: string;
  summary: {
    pass: number;
    warn: number;
    fail: number;
  };
  checks: FhirRuleCheck[];
}

export interface ValidationOptions {
  requireProfileMeta?: boolean;
}

const E164_NG_REGEX = /^\+234[1-9]\d{9}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}/;

function validatePatientNode(
  patient: Record<string, unknown>,
  basePath: string,
  requireProfileMeta: boolean
): FhirRuleCheck[] {
  const checks: FhirRuleCheck[] = [];

  const identifiers = Array.isArray(patient.identifier)
    ? (patient.identifier as Array<Record<string, unknown>>)
    : [];
  const hasMr = identifiers.some(
    (idItem) =>
      ((idItem.type as { coding?: Array<{ code?: string }> } | undefined)?.coding?.[0]?.code ??
        "") === "MR"
  );
  const hasNin = identifiers.some((idItem) => idItem.system === DEFAULT_NIN_OID);
  checks.push({
    rule_id: "NG-IDENTIFIERS",
    tier: "base_fhir_r4",
    status: hasMr ? "pass" : "fail",
    title: "Hospital Folder Identifier (MR)",
    path: `${basePath}.identifier`,
    message: hasMr
      ? `Hospital Folder MR identifier present (${hasNin ? "with NIN OID" : "optional NIN omitted"}).`
      : "Missing local Hospital Folder Number (MR) identifier slice.",
  });

  const telecoms = Array.isArray(patient.telecom)
    ? (patient.telecom as Array<{ system?: string; value?: string }>)
    : [];
  const phones = telecoms.filter((t) => t.system === "phone").map((t) => String(t.value ?? ""));
  if (phones.length === 0) {
    checks.push({
      rule_id: "NG-PHONE-E164",
      tier: "reference_advisory",
      status: "warn",
      title: "Nigerian Phone (+234) Omitted",
      path: `${basePath}.telecom`,
      message:
        "No phone telecom present on Patient (allowed in Base FHIR R4; recommended when clinic captures patient phone).",
    });
  } else {
    const validPhone = phones.every((p) => E164_NG_REGEX.test(p));
    checks.push({
      rule_id: "NG-PHONE-E164",
      tier: "base_fhir_r4",
      status: validPhone ? "pass" : "fail",
      title: "Nigerian E.164 Phone (+234)",
      path: `${basePath}.telecom[0].value`,
      message: validPhone
        ? `Valid E.164 Nigerian phone: ${phones[0]}`
        : "Phone number in Patient.telecom is not formatted as Nigerian E.164 (+234XXXXXXXXXX).",
    });
  }

  const dob = String(patient.birthDate ?? "");
  const validDob = ISO_DATE_REGEX.test(dob);
  checks.push({
    rule_id: "FHIR-BIRTHDATE-ISO",
    tier: "base_fhir_r4",
    status: validDob ? "pass" : "fail",
    title: "ISO-8601 Birth Date",
    path: `${basePath}.birthDate`,
    message: validDob ? `Valid ISO date (${dob}).` : "birthDate must follow YYYY-MM-DD.",
  });

  const addresses = Array.isArray(patient.address)
    ? (patient.address as Array<Record<string, unknown>>)
    : [];
  const firstAddr = addresses[0] ?? {};
  const hasLgaState = Boolean(firstAddr.district) && Boolean(firstAddr.state);
  checks.push({
    rule_id: "NG-ADDRESS-LGA-STATE",
    tier: "reference_advisory",
    status: hasLgaState && firstAddr.country === "NG" ? "pass" : "warn",
    title: "Nigerian LGA & State Address Convention",
    path: `${basePath}.address[0]`,
    message: hasLgaState
      ? `LGA=${String(firstAddr.district)}, State=${String(firstAddr.state)}, Country=${String(firstAddr.country ?? "")}.`
      : "Nigerian clinic addresses typically map LGA to district, State to state, and country='NG'.",
  });

  const meta = (patient.meta as { profile?: string[] } | undefined) ?? {};
  const profiles = Array.isArray(meta.profile) ? meta.profile : [];
  if (profiles.length > 0) {
    checks.push({
      rule_id: "NG-CORE-PROFILE-META",
      tier: "reference_advisory",
      status: "pass",
      title: "Reference Meta.profile Declared",
      path: `${basePath}.meta.profile`,
      message: `Profile URI(s) declared: ${profiles.join(", ")}. Ensure exact match with digitalhealth-gov-ng/Nigeria-Core before strict server submission.`,
    });
  } else {
    checks.push({
      rule_id: "NG-CORE-PROFILE-META",
      tier: "reference_advisory",
      status: requireProfileMeta ? "fail" : "warn",
      title: "Base FHIR R4 (Meta.profile Omitted)",
      path: `${basePath}.meta.profile`,
      message: requireProfileMeta
        ? "Meta.profile is required when require_profile_meta=true."
        : "Meta.profile intentionally omitted so resource validates as standard Base FHIR R4 without claiming unverified profile conformance.",
    });
  }

  return checks;
}

export function validateFhirPayload(
  payload: Record<string, unknown>,
  options: ValidationOptions = {}
): FhirValidationReport {
  const requireProfileMeta = Boolean(options.requireProfileMeta);
  const resourceType = String(payload.resourceType ?? "Unknown");
  const checks: FhirRuleCheck[] = [];
  const referenceTarget = "https://github.com/digitalhealth-gov-ng/Nigeria-Core";

  if (resourceType !== "Patient" && resourceType !== "Bundle") {
    checks.push({
      rule_id: "FHIR-RESOURCE-TYPE",
      tier: "base_fhir_r4",
      status: "fail",
      title: "Supported Root Resource",
      path: "resourceType",
      message: `Expected 'Patient' or 'Bundle', got '${resourceType}'.`,
    });
    return {
      valid: false,
      base_fhir_r4_valid: false,
      reference_target: referenceTarget,
      resource_type: resourceType,
      summary: { pass: 0, warn: 0, fail: 1 },
      checks,
    };
  }

  checks.push({
    rule_id: "FHIR-R4-ROOT",
    tier: "base_fhir_r4",
    status: "pass",
    title: "Base HL7 FHIR R4 Structure",
    path: "resourceType",
    message: `Root resourceType '${resourceType}' recognized.`,
  });

  if (resourceType === "Patient") {
    checks.push(...validatePatientNode(payload, "Patient", requireProfileMeta));
  } else {
    const bundleType = String(payload.type ?? "");
    checks.push({
      rule_id: "FHIR-BUNDLE-TRANSACTION",
      tier: "reference_advisory",
      status: bundleType === "transaction" ? "pass" : "warn",
      title: "Atomic Transaction Bundle",
      path: "Bundle.type",
      message:
        bundleType === "transaction"
          ? "Bundle.type is 'transaction'."
          : `Bundle.type is '${bundleType}'; atomic clinic submissions recommend 'transaction'.`,
    });

    const entries = Array.isArray(payload.entry)
      ? (payload.entry as Array<Record<string, unknown>>)
      : [];
    const fullUrls = new Set(entries.map((e) => String(e.fullUrl ?? "")).filter(Boolean));

    const patientEntries = entries
      .map((e, idx) => ({ idx, res: (e.resource ?? {}) as Record<string, unknown> }))
      .filter((item) => item.res.resourceType === "Patient");

    if (patientEntries.length === 0) {
      checks.push({
        rule_id: "NG-BUNDLE-PATIENT",
        tier: "base_fhir_r4",
        status: "fail",
        title: "Patient Entry Present",
        path: "Bundle.entry",
        message: "Transaction Bundle does not contain a Patient resource.",
      });
    } else {
      for (const p of patientEntries) {
        checks.push(
          ...validatePatientNode(p.res, `Bundle.entry[${p.idx}].resource`, requireProfileMeta)
        );
      }
    }

    const brokenRefs: string[] = [];
    entries.forEach((entry, idx) => {
      const res = (entry.resource ?? {}) as Record<string, unknown>;
      for (const refField of ["subject", "patient", "encounter"]) {
        const refObj = res[refField] as { reference?: string } | undefined;
        if (refObj?.reference?.startsWith("urn:uuid:") && !fullUrls.has(refObj.reference)) {
          brokenRefs.push(`entry[${idx}].${refField} -> ${refObj.reference}`);
        }
      }
    });

    checks.push({
      rule_id: "FHIR-REF-INTEGRITY",
      tier: "base_fhir_r4",
      status: brokenRefs.length === 0 ? "pass" : "fail",
      title: "Internal Bundle urn:uuid References",
      path: "Bundle.entry[*].reference",
      message:
        brokenRefs.length === 0
          ? "All internal subject, patient, and encounter urn:uuid references resolve inside the Bundle."
          : `Unresolved internal references: ${brokenRefs.join(", ")}`,
    });

    const vitalObs = entries
      .map((e) => (e.resource ?? {}) as Record<string, unknown>)
      .filter((res) => {
        if (res.resourceType !== "Observation") return false;
        const cats = Array.isArray(res.category) ? res.category : [];
        return cats.some((cat: { coding?: Array<{ code?: string }> }) =>
          (cat.coding ?? []).some((c) => c.code === "vital-signs")
        );
      });

    if (vitalObs.length > 0) {
      const loincOk = vitalObs.every((obs) => {
        const codings = (obs.code as { coding?: Array<{ system?: string }> } | undefined)?.coding ?? [];
        return codings.some((c) => c.system === "http://loinc.org");
      });
      checks.push({
        rule_id: "FHIR-VITALS-LOINC",
        tier: "base_fhir_r4",
        status: loincOk ? "pass" : "fail",
        title: "Vital Signs LOINC Terminology",
        path: "Observation.code.coding",
        message: loincOk
          ? `${vitalObs.length} vital-sign Observation(s) encoded with LOINC.`
          : "One or more vital-sign Observations are missing http://loinc.org coding.",
      });
    }

    const encounterEntries = entries
      .map((e) => (e.resource ?? {}) as Record<string, unknown>)
      .filter((res) => res.resourceType === "Encounter");
    if (encounterEntries.length > 0) {
      const hfrOk = encounterEntries.every((enc) => {
        const sp = enc.serviceProvider as { identifier?: { value?: string } } | undefined;
        return Boolean(sp?.identifier?.value);
      });
      checks.push({
        rule_id: "NG-ENCOUNTER-HFR",
        tier: "reference_advisory",
        status: hfrOk ? "pass" : "warn",
        title: "Encounter Facility HFR Identifier",
        path: "Encounter.serviceProvider.identifier",
        message: hfrOk
          ? "Encounter.serviceProvider carries an HFR facility identifier."
          : "Encounter.serviceProvider.identifier is missing; Nigerian facility reporting recommends attaching the HFR facility code.",
      });
    }
  }

  const summary = {
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
  };
  const base_fhir_r4_valid = checks
    .filter((c) => c.tier === "base_fhir_r4")
    .every((c) => c.status !== "fail");

  return {
    valid: summary.fail === 0,
    base_fhir_r4_valid,
    reference_target: referenceTarget,
    resource_type: resourceType,
    summary,
    checks,
  };
}
