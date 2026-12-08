"""Optional Health Facility Registry (HFR) External API lookup with offline synthetic fallback."""

from __future__ import annotations

from typing import Any, Dict, List, Optional

import httpx

from app.config import Settings, get_settings

SYNTHETIC_HFR_DIRECTORY: List[Dict[str, str]] = [
    {
        "facility_code": "NG-LA-HFR-00412",
        "facility_name": "Surulere Model Primary Health Centre (Synthetic)",
        "facility_level": "Primary",
        "ownership": "Public",
        "state": "Lagos",
        "lga": "Surulere",
    },
    {
        "facility_code": "NG-LA-HFR-00001",
        "facility_name": "Lagos University Teaching Hospital - LUTH (Reference)",
        "facility_level": "Tertiary",
        "ownership": "Public",
        "state": "Lagos",
        "lga": "Idi-Araba / Mushin",
    },
    {
        "facility_code": "NG-KN-HFR-00108",
        "facility_name": "Tarauni Maternal & Child Clinic (Synthetic)",
        "facility_level": "Primary",
        "ownership": "Public",
        "state": "Kano",
        "lga": "Tarauni",
    },
    {
        "facility_code": "NG-FC-HFR-00019",
        "facility_name": "Wuse General Specialist Annex (Synthetic)",
        "facility_level": "Secondary",
        "ownership": "Public",
        "state": "FCT Abuja",
        "lga": "Abuja Municipal",
    },
    {
        "facility_code": "NG-OY-HFR-00214",
        "facility_name": "Ring Road Specialist Outpatient Unit (Synthetic)",
        "facility_level": "Secondary",
        "ownership": "Public",
        "state": "Oyo",
        "lga": "Ibadan North",
    },
    {
        "facility_code": "NG-ED-HFR-00077",
        "facility_name": "Oredo Viral Hemorrhagic Isolation Ward (Synthetic)",
        "facility_level": "Tertiary",
        "ownership": "Public",
        "state": "Edo",
        "lga": "Oredo",
    },
    {
        "facility_code": "NG-RV-HFR-00309",
        "facility_name": "Diobu Community Health Centre (Synthetic)",
        "facility_level": "Primary",
        "ownership": "Public",
        "state": "Rivers",
        "lga": "Port Harcourt",
    },
]


async def lookup_hfr_facilities(
    *,
    query: Optional[str] = None,
    state: Optional[str] = None,
    settings: Settings | None = None,
) -> Dict[str, Any]:
    """Search official HFR API if HFR_API_KEY is configured, otherwise return offline synthetic directory."""
    cfg = settings or get_settings()
    q_norm = (query or "").strip().lower()
    st_norm = (state or "").strip().lower()

    if cfg.hfr_api_key:
        base_url = cfg.hfr_api_base_url.rstrip("/")
        params: Dict[str, str] = {}
        if query:
            params["search"] = query.strip()
        if state:
            params["state"] = state.strip()
        try:
            async with httpx.AsyncClient(timeout=10.0) as client:
                resp = await client.get(
                    f"{base_url}/facilities",
                    params=params,
                    headers={"X-API-Key": cfg.hfr_api_key, "Accept": "application/json"},
                )
            if resp.status_code == 200:
                payload = resp.json()
                raw_items = payload.get("data") if isinstance(payload, dict) else payload
                if isinstance(raw_items, list):
                    normalized = [
                        {
                            "facility_code": str(item.get("facility_code") or item.get("hfr_id") or item.get("id") or ""),
                            "facility_name": str(item.get("facility_name") or item.get("name") or ""),
                            "facility_level": str(item.get("facility_level") or item.get("level") or "Unknown"),
                            "ownership": str(item.get("ownership") or "Unknown"),
                            "state": str(item.get("state") or ""),
                            "lga": str(item.get("lga") or ""),
                        }
                        for item in raw_items[:25]
                    ]
                    return {
                        "source": "live_hfr_api",
                        "api_key_configured": True,
                        "facilities": normalized,
                    }
        except httpx.HTTPError:
            pass

    filtered = [
        item
        for item in SYNTHETIC_HFR_DIRECTORY
        if (
            not q_norm
            or q_norm in item["facility_code"].lower()
            or q_norm in item["facility_name"].lower()
            or q_norm in item["lga"].lower()
        )
        and (not st_norm or st_norm in item["state"].lower())
    ]
    return {
        "source": "offline_synthetic_directory",
        "api_key_configured": bool(cfg.hfr_api_key),
        "note": (
            "Set HFR_API_KEY from https://hfr.fmohconnect.gov.ng/developers for live FMOH facility verification."
            if not cfg.hfr_api_key
            else "Live HFR endpoint unavailable; served cached synthetic reference entries."
        ),
        "facilities": filtered,
    }
