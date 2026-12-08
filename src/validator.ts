import { DEFAULT_NIN_OID, type ProfilePresetId } from "./fhirMapper.ts";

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
  profile_preset: string;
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
  profilePreset?: ProfilePresetId | string;
}

const E164_NG_REGEX = /^\+234[1-9]\d{9}$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const FHIR_DATETIME_REGEX =
  /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;

function isValidFhirDateTime(raw: string): boolean {
  const m = raw.match(FHIR_DATETIME_REGEX);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return false;
  }
  if (m[4] !== undefined) {
    const hour = Number(m[4]);
    const min = Number(m[5]);
    const sec = Number(m[6]);
    if (hour > 23 || min > 59 || sec > 59) return false;
  }
  return true;
}

function validatePatientNode(
  patient: Record<string, unknown>,
  basePath: string,
  requireProfileMeta: boolean,
  profilePreset: string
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
        "No phone telecom present on Patient (allowed in Base FHIR R4 or NDPA anonymized mode).",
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
    const isExp = profiles.some((p) => p.includes("Nigeria-Core") || p.includes("NgPatient"));
    checks.push({
      rule_id: "NG-CORE-PROFILE-META",
      tier: "reference_advisory",
      status: isExp ? "warn" : "pass",
      title: "Profile Meta.profile Declared",
      path: `${basePath}.meta.profile`,
      message: isExp
        ? `Declared ${profiles[0]} (Experimental Nigeria-Core CI 0.0.0 build — not frozen).`
        : `Profile URI(s) declared: ${profiles.join(", ")}.`,
    });
  } else {
    const strict = requireProfileMeta || profilePreset === "nphcda_immunization_ig";
    checks.push({
      rule_id: "NG-CORE-PROFILE-META",
      tier: "reference_advisory",
      status: strict ? "fail" : "warn",
      title: "Base FHIR R4 (Meta.profile Omitted)",
      path: `${basePath}.meta.profile`,
      message: strict
        ? "Meta.profile is required under strict/IG validation mode."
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
  const profilePreset = String(options.profilePreset ?? "base_r4");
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
      profile_preset: profilePreset,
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
    checks.push(...validatePatientNode(payload, "Patient", requireProfileMeta, profilePreset));
  } else {
    const bundleType = String(payload.type ?? "");
    const isIpsDoc = bundleType === "document";
    checks.push({
      rule_id: "FHIR-BUNDLE-TYPE",
      tier: "reference_advisory",
      status: bundleType === "transaction" || isIpsDoc ? "pass" : "warn",
      title: isIpsDoc ? "IPS Document Bundle" : "Atomic Transaction Bundle",
      path: "Bundle.type",
      message: isIpsDoc
        ? "Bundle.type is 'document' (IPS Patient Summary structure)."
        : bundleType === "transaction"
        ? "Bundle.type is 'transaction'."
        : `Bundle.type is '${bundleType}'; atomic clinic submissions recommend 'transaction' or 'document'.`,
    });

    const entries = Array.isArray(payload.entry)
      ? (payload.entry as Array<Record<string, unknown>>)
      : [];
    const fullUrls = new Set(entries.map((e) => String(e.fullUrl ?? "")).filter(Boolean));

    if (isIpsDoc) {
      const firstRes = (entries[0]?.resource ?? {}) as Record<string, unknown>;
      const typeCodings =
        (firstRes.type as { coding?: Array<{ code?: string }> } | undefined)?.coding ?? [];
      const compOk =
        firstRes.resourceType === "Composition" && typeCodings.some((c) => c.code === "60591-5");
      checks.push({
        rule_id: "IPS-COMPOSITION-ROOT",
        tier: "base_fhir_r4",
        status: compOk ? "pass" : "fail",
        title: "IPS Composition Entry[0] (LOINC 60591-5)",
        path: "Bundle.entry[0].resource",
        message: compOk
          ? "IPS Document anchored by Composition LOINC 60591-5."
          : "IPS Document Bundles must start with a Composition coded LOINC 60591-5.",
      });
      const sections = Array.isArray(firstRes.section)
        ? (firstRes.section as Array<Record<string, unknown>>)
        : [];
      const cmp1Ok =
        sections.length > 0 &&
        sections.every(
          (sec) =>
            Boolean(sec.text) ||
            (Array.isArray(sec.entry) && sec.entry.length > 0) ||
            (Array.isArray(sec.section) && sec.section.length > 0) ||
            Boolean(sec.emptyReason)
        );
      checks.push({
        rule_id: "IPS-COMPOSITION-CMP1",
        tier: "base_fhir_r4",
        status: cmp1Ok ? "pass" : "fail",
        title: "IPS Composition.section Invariant (cmp-1)",
        path: "Composition.section",
        message: cmp1Ok
          ? "Every IPS Composition.section includes text, entry, subsection, or emptyReason."
          : "FHIR R4 cmp-1 violation: Composition.section must include at least one of text, entry, section, or emptyReason.",
      });
    }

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
        message: "Bundle does not contain a Patient resource.",
      });
    } else {
      for (const p of patientEntries) {
        checks.push(
          ...validatePatientNode(
            p.res,
            `Bundle.entry[${p.idx}].resource`,
            requireProfileMeta,
            profilePreset
          )
        );
      }
    }

    const brokenRefs: string[] = [];
    entries.forEach((entry, idx) => {
      const res = (entry.resource ?? {}) as Record<string, unknown>;
      for (const refField of ["subject", "patient", "encounter", "beneficiary"]) {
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
          ? "All internal subject, patient, encounter, and beneficiary urn:uuid references resolve inside the Bundle."
          : `Unresolved internal references: ${brokenRefs.join(", ")}`,
    });

    const immEntries = entries
      .map((e) => (e.resource ?? {}) as Record<string, unknown>)
      .filter((res) => res.resourceType === "Immunization");
    if (immEntries.length > 0 || profilePreset === "nphcda_immunization_ig") {
      if (immEntries.length === 0) {
        checks.push({
          rule_id: "NPHCDA-IMM-PRESENCE",
          tier: "reference_advisory",
          status: "warn",
          title: "NPHCDA-ImmunizationIG Event Presence",
          path: "Bundle.entry",
          message: "NPHCDA-ImmunizationIG preset selected, but Bundle contains no Immunization resource.",
        });
      } else {
        const immOk = immEntries.every(
          (im) =>
            Boolean(im.occurrenceDateTime) &&
            Boolean(
              (im.vaccineCode as { text?: string; coding?: unknown[] } | undefined)?.text ||
                (im.vaccineCode as { coding?: unknown[] } | undefined)?.coding?.length
            )
        );
        checks.push({
          rule_id: "NPHCDA-IMM-SCHEDULE",
          tier: "base_fhir_r4",
          status: immOk ? "pass" : "fail",
          title: "NPHCDA Immunization Vaccine & Occurrence",
          path: "Immunization.vaccineCode",
          message: immOk
            ? `${immEntries.length} Immunization event(s) carry vaccine coding/text and occurrenceDateTime.`
            : "Immunization entry missing vaccineCode or occurrenceDateTime.",
        });
      }
    }

    const covEntries = entries
      .map((e) => (e.resource ?? {}) as Record<string, unknown>)
      .filter((res) => res.resourceType === "Coverage");
    if (covEntries.length > 0) {
      const covOk = covEntries.every(
        (c) =>
          Boolean(c.subscriberId) &&
          Boolean((c.beneficiary as { reference?: string } | undefined)?.reference)
      );
      checks.push({
        rule_id: "NHIA-COVERAGE-LINK",
        tier: "base_fhir_r4",
        status: covOk ? "pass" : "fail",
        title: "NHIA Coverage Subscriber & Beneficiary",
        path: "Coverage.subscriberId",
        message: covOk
          ? "NHIA Coverage includes subscriberId and Patient beneficiary link."
          : "Coverage entry missing subscriberId or beneficiary reference.",
      });
    }

    const consentEntries = entries
      .map((e) => (e.resource ?? {}) as Record<string, unknown>)
      .filter((res) => res.resourceType === "Consent");
    if (consentEntries.length > 0) {
      const consentOk = consentEntries.every(
        (c) =>
          Boolean(c.policyRule) &&
          ["active", "inactive", "rejected"].includes(String(c.status ?? ""))
      );
      checks.push({
        rule_id: "NDPA-2023-CONSENT",
        tier: "reference_advisory",
        status: consentOk ? "pass" : "fail",
        title: "NDPA 2023 / GAID 2025 Consent Policy",
        path: "Consent.policyRule",
        message: consentOk
          ? "FHIR Consent encodes NDPA 2023 / GAID 2025 Article 18 policyRule and explicit status."
          : "Consent resource missing valid NDPA policyRule or status.",
      });
    }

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

      const badEncDates = encounterEntries
        .map((enc) => String((enc.period as { start?: string } | undefined)?.start ?? ""))
        .filter((startVal) => !isValidFhirDateTime(startVal));
      checks.push({
        rule_id: "FHIR-ENCOUNTER-DATE-ISO",
        tier: "base_fhir_r4",
        status: badEncDates.length === 0 ? "pass" : "fail",
        title: "Encounter.period.start FHIR Date/DateTime",
        path: "Encounter.period.start",
        message:
          badEncDates.length === 0
            ? "Encounter.period.start conforms to HL7 FHIR R4 date/dateTime format."
            : `Encounter.period.start '${badEncDates[0] || "(missing)"}' must follow YYYY-MM-DD or YYYY-MM-DDThh:mm:ss+zz:zz.`,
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
    profile_preset: profilePreset,
    reference_target: referenceTarget,
    resource_type: resourceType,
    summary,
    checks,
  };
}
