import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Download, Printer, X } from "lucide-react";
import type { IpsExportResult } from "./fhirMapper";

interface IpsQrModalProps {
  data: IpsExportResult | null;
  onClose: () => void;
  onDownloadBundle: (bundle: unknown, filename: string) => void;
}

export function IpsQrModal({ data, onClose, onDownloadBundle }: IpsQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [showRawBundle, setShowRawBundle] = useState<boolean>(false);

  useEffect(() => {
    if (!data?.qr_payload) {
      setQrDataUrl("");
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(data.qr_payload, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl("");
      });
    return () => {
      cancelled = true;
    };
  }, [data?.qr_payload]);

  if (!data) return null;
  const card = data.summary_card;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-xl">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              International Patient Summary (IPS) & Printable Clinic Card
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Offline-scannable 40 mm x 40 mm QR backup for non-smartphone clinics & upward referrals
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close patient summary modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Printable Slip Area */}
          <div
            id="ips-printable-card"
            className="border border-slate-300 rounded-lg p-5 bg-white text-slate-900"
          >
            <div className="flex flex-col sm:flex-row items-start justify-between gap-5">
              <div className="space-y-2.5 flex-1">
                <div className="border-b border-slate-200 pb-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-emerald-800 font-bold">
                    Nigeria Patient-Mediated Summary · {card.v}
                  </div>
                  <div className="text-lg font-bold text-slate-900 mt-0.5">{card.name}</div>
                  <div className="text-xs text-slate-600 font-mono tabular-nums mt-0.5">
                    MR: {card.mr} · DOB: {card.dob} · Sex: {card.sex.toUpperCase()}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  <div>
                    <span className="font-semibold text-slate-500 block">Issuing HFR Facility</span>
                    <span className="font-mono text-slate-900">{card.hfr}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-500 block">NHIA Coverage</span>
                    <span className="font-mono text-slate-900">
                      {card.nhia ? card.nhia : card.anon ? "Redacted (NDPA)" : "Self-pay / Omitted"}
                    </span>
                  </div>
                </div>

                <div className="text-xs space-y-1.5 pt-1">
                  <div>
                    <span className="font-semibold text-slate-700">Primary Diagnosis: </span>
                    <span className="text-slate-900">{card.dx}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Allergies: </span>
                    <span className="text-slate-900">{card.alg.join(", ")}</span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Current Medications (INN): </span>
                    <span className="text-slate-900">
                      {card.rx.length > 0 ? card.rx.join("; ") : "None active"}
                    </span>
                  </div>
                  <div>
                    <span className="font-semibold text-slate-700">Immunizations: </span>
                    <span className="text-slate-900">
                      {card.imm.length > 0 ? card.imm.join(", ") : "None recorded"}
                    </span>
                  </div>
                  {card.ref && (
                    <div>
                      <span className="font-semibold text-emerald-800">Upward Referral To: </span>
                      <span className="text-slate-900 font-medium">{card.ref}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* 40mm x 40mm Printable QR Code Box */}
              <div className="shrink-0 flex flex-col items-center border border-slate-200 rounded-lg p-3 bg-slate-50">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt="Offline IPS Patient Summary QR Code"
                    className="w-[152px] h-[152px] bg-white p-1 border border-slate-200"
                  />
                ) : (
                  <div className="w-[152px] h-[152px] flex items-center justify-center text-xs text-slate-400">
                    Generating QR...
                  </div>
                )}
                <span className="mt-2 text-[10px] font-mono text-slate-600 text-center">
                  40 mm x 40 mm Offline QR
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print Clinic QR Card
              </button>
              <button
                type="button"
                onClick={() =>
                  onDownloadBundle(
                    data.ips_bundle,
                    `ips-summary-${card.mr.replace(/[^\w-]/g, "_")}.json`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-lg cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Download IPS Document (.json)
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowRawBundle((v) => !v)}
              className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline cursor-pointer"
            >
              {showRawBundle ? "Hide IPS Bundle JSON" : "Inspect IPS Bundle JSON"}
            </button>
          </div>

          {showRawBundle && (
            <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono rounded-lg overflow-auto max-h-64">
              {JSON.stringify(data.ips_bundle, null, 2)}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}
