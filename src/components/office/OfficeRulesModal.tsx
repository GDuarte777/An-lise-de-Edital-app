import React, { useEffect } from "react";
import { Building2, ExternalLink, ShieldAlert, ShieldCheck, X } from "lucide-react";
import {
  BRAIN_STATE_LABELS,
  BrainConnectionState,
  DbBrainAuthorizationRow,
  OfficeCompanyConfig,
} from "../../office/types";

interface OfficeRulesModalProps {
  open: boolean;
  onClose: () => void;
  config: OfficeCompanyConfig;
  brainState: BrainConnectionState;
  brainAuthRow: DbBrainAuthorizationRow | null;
  onNavigateToCompanyDocs?: () => void;
}

function formatIsoDate(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR");
}

export const OfficeRulesModal: React.FC<OfficeRulesModalProps> = ({
  open,
  onClose,
  config,
  brainState,
  brainAuthRow,
  onNavigateToCompanyDocs,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const isConnected = brainState === "connected";
  const isAuthorized = config.brainAuthorization.enabled;

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Mural de regras da conta"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88%] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0b1322] text-slate-100 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white">Mural de Regras &amp; Autorização</h2>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {config.hasRegisteredLegalName
                ? config.legalName
                : "Razão social não cadastrada em Certidões & Habilitação"}
              {config.hasRegisteredCnpj ? ` · CNPJ ${config.cnpj}` : ""}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Fechar mural"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Empresa da conta */}
          {(!config.hasRegisteredLegalName || !config.hasRegisteredCnpj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/35 bg-amber-500/10 p-3.5 text-xs text-amber-100">
              <div className="flex items-start gap-2.5">
                <Building2 className="mt-0.5 size-4 shrink-0 text-amber-300" />
                <div>
                  <div className="font-bold text-amber-200">
                    Dados da empresa incompletos nesta conta
                  </div>
                  <p className="mt-0.5 text-[11px] text-amber-100/90">
                    Cadastre a Razão Social e o CNPJ em <strong>Certidões &amp; Habilitação</strong>{" "}
                    para identificá-los automaticamente no telão e no cabeçalho do escritório.
                  </p>
                </div>
              </div>
              {onNavigateToCompanyDocs && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onNavigateToCompanyDocs();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 px-3 py-1.5 text-[11px] font-bold text-amber-200 border border-amber-400/40 hover:bg-amber-500/30"
                >
                  Abrir Certidões &amp; Habilitação
                  <ExternalLink className="size-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Autorização do cérebro */}
          <section
            className={`rounded-xl border p-3.5 text-xs ${
              isConnected
                ? "border-emerald-500/35 bg-emerald-500/10"
                : isAuthorized
                ? "border-amber-500/35 bg-amber-500/10"
                : "border-slate-500/35 bg-slate-800/45"
            }`}
          >
            <div className="flex items-start gap-2.5">
              {isConnected ? (
                <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-400" />
              ) : (
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-amber-300" />
              )}
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="font-bold text-white">{BRAIN_STATE_LABELS[brainState]}</div>
                <p className="text-[11px] leading-relaxed text-slate-300">
                  A autorização do cérebro é concedida <strong>individualmente por conta</strong>{" "}
                  via <code className="rounded bg-black/30 px-1 text-[10px]">agent_brain_authorizations</code>.
                  O cérebro só fica ativo quando tanto a plataforma quanto o responsável pela conta
                  autorizam e não existe revogação registrada.
                </p>
                <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] sm:grid-cols-3">
                  <div className="rounded-lg bg-black/25 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-400">Autorização Gabriel</span>
                    <strong className={brainAuthRow?.gabriel_authorized ? "text-emerald-300" : "text-slate-300"}>
                      {brainAuthRow?.gabriel_authorized ? "Autorizado" : "Pendente"}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-black/25 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-400">Autorização da Conta</span>
                    <strong className={brainAuthRow?.account_authorized ? "text-emerald-300" : "text-slate-300"}>
                      {brainAuthRow?.account_authorized ? "Autorizado" : "Pendente"}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-black/25 px-2.5 py-1.5">
                    <span className="block text-[10px] text-slate-400">Escopo</span>
                    <strong className="text-slate-200">{config.brainAuthorization.scope || "—"}</strong>
                  </div>
                </div>
                {(config.brainAuthorization.authorizedAt || config.brainAuthorization.revokedAt) && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10px] text-slate-400">
                    {config.brainAuthorization.authorizedAt && (
                      <span>Autorizado em: {formatIsoDate(config.brainAuthorization.authorizedAt)}</span>
                    )}
                    {config.brainAuthorization.revokedAt && (
                      <span className="text-red-300">
                        Revogado em: {formatIsoDate(config.brainAuthorization.revokedAt)}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Aprovação & agenda */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-white/10 bg-[#101a2d] p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Responsável pelas decisões
              </div>
              <div className="mt-1 text-xs font-semibold text-white">{config.approverName}</div>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#101a2d] p-3">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Janela de operação
              </div>
              <div className="mt-1 text-xs font-semibold text-white">{config.schedule}</div>
            </div>
          </div>

          {/* Regras da conta */}
          <section className="space-y-2">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
              Regras de ouro desta conta
            </h3>
            <ul className="space-y-1.5">
              {config.rules.map((rule, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2 rounded-lg border border-white/10 bg-[#101a2d] px-3 py-2 text-xs text-slate-200"
                >
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-emerald-500/20 text-[10px] font-bold text-emerald-300">
                    {idx + 1}
                  </span>
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Categorias & rotinas */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <section className="rounded-xl border border-white/10 bg-[#101a2d] p-3 space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                Categorias priorizadas
              </h3>
              <div className="flex flex-wrap gap-1.5">
                {config.categories.map((cat, idx) => (
                  <span
                    key={idx}
                    className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] text-slate-200"
                  >
                    {cat}
                  </span>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-white/10 bg-[#101a2d] p-3 space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                Rotinas definidas
              </h3>
              <ul className="space-y-1 text-xs text-slate-300">
                {config.routines.map((rt, idx) => (
                  <li key={idx} className="leading-snug">
                    • {rt}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>

        <div className="flex justify-end border-t border-white/10 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-white/10 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/15"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
