import { DEFAULT_NIN_OID } from "./fhirMapper.ts";

export interface FhirRuleCheck {
  rule_id: string;
  status: "pass" | "warn" | "fail";
  title: string;
  path: string;
  message: string;
}

export interface FhirValidationReport {
  valid: boolean;
  resource_type: string;
  summary: {
    pass: number;
    warn: number;
    fail: number;
  };
  checks: FhirRuleCheck[];
}

const E164_NG_REGEX = /^\+234[789]\d{9}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}/;

function validatePatientNode(
  patient: Record<string, unknown>,
  basePath: string
): FhirRuleCheck[] {
  const checks: FhirRuleCheck[] = [];

  const meta = (patient.meta as { profile?: string[] } | undefined) ?? {};
  const profiles = Array.isArray(meta.profile) ? meta.profile : [];
  const hasNgProfile = profiles.some((p) => String(p).includes("ng-core-patient"));
  checks.push({
    rule_id: "NG-CORE-PATIENT-PROFILE",
    status: hasNgProfile ? "pass" : "warn",
    title: "Nigeria Core Patient Profile",
    path: `${basePath}.meta.profile`,
    message: hasNgProfile
      ? "ng-core-patient profile URI declared."
      : "Missing Nigeria Core Patient canonical profile URI in meta.profile.",
  });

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
    status: hasMr ? "pass" : "fail",
    title: "Patient Identifier Slicing (MR & NIN)",
    path: `${basePath}.identifier`,
    message: hasMr
      ? `Hospital Folder MR present (${hasNin ? "with NIN OID" : "optional NIN omitted"}).`
      : "Missing local Hospital Folder Number (MR) identifier slice.",
  });

  const telecoms = Array.isArray(patient.telecom)
    ? (patient.telecom as Array<{ system?: string; value?: string }>)
    : [];
  const phones = telecoms.filter((t) => t.system === "phone").map((t) => String(t.value ?? ""));
  const validPhone = phones.length > 0 && phones.every((p) => E164_NG_REGEX.test(p));
  checks.push({
    rule_id: "NG-PHONE-E164",
    status: validPhone ? "pass" : "fail",
    title: "Nigerian E.164 Phone (+234)",
    path: `${basePath}.telecom[0].value`,
    message: validPhone
      ? `Valid E.164 Nigerian phone: ${phones[0]}`
      : "Missing or non-E.164 Nigerian phone number (+234[789]XXXXXXXXX).",
  });

  const dob = String(patient.birthDate ?? "");
  const validDob = ISO_DATE_REGEX.test(dob);
  checks.push({
    rule_id: "FHIR-BIRTHDATE-ISO",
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
    status: hasLgaState && firstAddr.country === "NG" ? "pass" : "warn",
    title: "Nigerian LGA & State Address",
    path: `${basePath}.address[0]`,
    message: hasLgaState
      ? `LGA=${String(firstAddr.district)}, State=${String(firstAddr.state)}, Country=${String(firstAddr.country ?? "")}.`
      : "Nigeria Core addresses should include district (LGA), state, and country='NG'.",
  });

  return checks;
}

export function validateFhirPayload(payload: Record<string, unknown>): FhirValidationReport {
  const resourceType = String(payload.resourceType ?? "Unknown");
  const checks: FhirRuleCheck[] = [];

  if (resourceType !== "Patient" && resourceType !== "Bundle") {
    checks.push({
      rule_id: "FHIR-RESOURCE-TYPE",
      status: "fail",
      title: "Supported Root Resource",
      path: "resourceType",
      message: `Expected 'Patient' or 'Bundle', got '${resourceType}'.`,
    });
    return {
      valid: false,
      resource_type: resourceType,
      summary: { pass: 0, warn: 0, fail: 1 },
      checks,
    };
  }

  checks.push({
    rule_id: "FHIR-R4-ROOT",
    status: "pass",
    title: "HL7 FHIR R4 Resource Structure",
    path: "resourceType",
    message: `Root resourceType '${resourceType}' recognized.`,
  });

  if (resourceType === "Patient") {
    checks.push(...validatePatientNode(payload, "Patient"));
  } else {
    const bundleType = String(payload.type ?? "");
    checks.push({
      rule_id: "FHIR-BUNDLE-TRANSACTION",
      status: bundleType === "transaction" ? "pass" : "warn",
      title: "Atomic Transaction Bundle",
      path: "Bundle.type",
      message:
        bundleType === "transaction"
          ? "Bundle.type is 'transaction'."
          : `Bundle.type is '${bundleType}'; NDHI atomic submissions recommend 'transaction'.`,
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
        status: "fail",
        title: "Patient Entry Present",
        path: "Bundle.entry",
        message: "Transaction Bundle does not contain a Patient resource.",
      });
    } else {
      for (const p of patientEntries) {
        checks.push(...validatePatientNode(p.res, `Bundle.entry[${p.idx}].resource`));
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
        status: loincOk ? "pass" : "fail",
        title: "Vital Signs LOINC Terminology",
        path: "Observation.code.coding",
        message: loincOk
          ? `${vitalObs.length} vital-sign Observation(s) encoded with LOINC.`
          : "One or more vital-sign Observations are missing http://loinc.org coding.",
      });
    }
  }

  const summary = {
    pass: checks.filter((c) => c.status === "pass").length,
    warn: checks.filter((c) => c.status === "warn").length,
    fail: checks.filter((c) => c.status === "fail").length,
  };

  return {
    valid: summary.fail === 0,
    resource_type: resourceType,
    summary,
    checks,
  };
}
