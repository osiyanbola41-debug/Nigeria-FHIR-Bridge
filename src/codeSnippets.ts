import type { LegacyEncounterInput, ProfilePresetId } from "./fhirMapper";

export type SnippetLanguage = "curl" | "python" | "node";

export function generateClientSnippet(
  lang: SnippetLanguage,
  baseUrl: string,
  payload: LegacyEncounterInput,
  options: { profilePreset?: ProfilePresetId; anonymize?: boolean } = {}
): string {
  const qsParams = new URLSearchParams();
  if (options.profilePreset && options.profilePreset !== "base_r4") {
    qsParams.set("profile_preset", options.profilePreset);
  }
  if (options.anonymize) {
    qsParams.set("anonymize", "true");
  }
  const qs = qsParams.toString() ? `?${qsParams.toString()}` : "";
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/api/v1/translate/bundle${qs}`;
  const jsonBody = JSON.stringify(payload, null, 2);

  if (lang === "curl") {
    const escaped = jsonBody.replace(/'/g, `'\\''`);
    return `curl -s -X POST "${endpoint}" \\
  -H "Content-Type: application/json" \\
  -d '${escaped}'`;
  }

  if (lang === "python") {
    const pyDict = jsonBody
      .replace(/\bnull\b/g, "None")
      .replace(/\btrue\b/g, "True")
      .replace(/\bfalse\b/g, "False");
    return `import httpx

payload = ${pyDict}

with httpx.Client(timeout=15.0) as client:
    response = client.post("${endpoint}", json=payload)
    response.raise_for_status()
    fhir_bundle = response.json()

print(f"Bundle entries: {len(fhir_bundle['entry'])}")`;
  }

  return `const payload = ${jsonBody};

const response = await fetch("${endpoint}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});

if (!response.ok) {
  throw new Error(\`FHIR Bridge error: \${response.status}\`);
}

const fhirBundle = await response.json();
console.log("Generated FHIR R4 Bundle entries:", fhirBundle.entry.length);`;
}
