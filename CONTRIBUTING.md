# Contributing to Nigeria FHIR Bridge

Thank you for helping strengthen open-source healthcare interoperability in Nigeria!

## Core Principles

1. **100% Deterministic & Zero Paid APIs**: Never introduce LLM SDKs, AI model wrappers, or required paid external APIs into mapping or validation paths.
2. **Synthetic Data Only**: Never commit real patient names, real NINs, real clinic extracts, or live facility API keys (`HFR_API_KEY`).
3. **Accurate Standards Language**: Reference `digitalhealth-gov-ng/Nigeria-Core` clearly as an evolving `0.0.0` continuous build and align immunization workflows with `NPHCDA-ImmunizationIG`.
4. **NDPA 2023 & GAID 2025**: Privacy features must treat health records as sensitive personal data requiring explicit, withdrawable consent and verifiable audit logs.

## Submitting New EMR/DHIS2 Mapping Presets

Add a JSON preset under `mappings/` following the schema in `mappings/openmrs_export.json`, include synthetic-only sample CSV rows, and add a corresponding unit test in `tests/`.
