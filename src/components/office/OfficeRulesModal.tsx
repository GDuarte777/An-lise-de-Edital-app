import React, { useEffect } from "react";
import { X, ShieldCheck, CalendarClock, Tag, Scale, Cpu } from "lucide-react";
import { OfficeCompanyConfig } from "../../office/types";

interface OfficeRulesModalProps {
  open: boolean;
  onClose: () => void;
  config: OfficeCompanyConfig;
  badgeLabel: string;
  onOpenSettings: () => void;
}

const GENERAL_OFFICE_RULES = [
  "O escritório é individual por conta autenticada: nenhuma informação, tarefa, regra ou histórico de outra empresa pode aparecer aqui.",
  "O nome exibido da empresa segue rigorosamente a razão social cadastrada no CNPJ desta conta.",
  "Nenhuma proposta, lance ou ação externa em portal acontece sem autorização explícita do responsável pela conta.",
  "Na Etapa 1 os dados exibidos são de demonstração local; na Etapa 2 serão alimentados em tempo real pelo Muse via Supabase protegido por RLS.",
];

export default function OfficeRulesModal({
  open,
  onClose,
  config,
  badgeLabel,
  onOpenSettings,
}: OfficeRulesModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="office-rules-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[86vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl">
        {/* Cabeçalho */}
        <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-slate-800 bg-slate-900 px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-block size-2.5 rounded-full shrink-0"
                style={{ backgroundColor: config.accent }}
              />
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Mural de Regras da Conta
              </span>
              <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300">
                {badgeLabel}
              </span>
            </div>
            <h2
              id="office-rules-title"
              className="mt-1 text-lg font-bold text-white break-words"
            >
              {config.legalName}
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {config.cnpj ? `CNPJ ${config.cnpj} · ` : ""}
              Aprovador: <strong className="text-slate-200">{config.approverName}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white cursor-pointer"
            aria-label="Fechar mural de regras"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Conteúdo */}
        <div className="space-y-5 p-6 text-sm">
          {/* Status do cérebro */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Cpu className="size-4 text-emerald-400" />
              Autorização do Cérebro (Muse)
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {config.brainAuthorization.enabled ? (
                <>
                  <span className="font-semibold text-emerald-400">Autorizado nesta conta (simulação Etapa 1)</span>
                  {config.brainAuthorization.authorizedBy
                    ? ` por ${config.brainAuthorization.authorizedBy}`
                    : ""}
                  {config.brainAuthorization.scope ? ` — escopo: ${config.brainAuthorization.scope}.` : "."}
                </>
              ) : (
                <>
                  <span className="font-semibold text-amber-300">Desligado por padrão nesta conta.</span>{" "}
                  Nenhuma ação real é executada sem autorização explícita.
                  {config.stage1VisualPreview
                    ? " A movimentação atual é apenas prévia visual da Etapa 1."
                    : " A equipe permanece sentada aguardando ativação."}
                </>
              )}
            </p>
          </div>

          {/* Critérios e regras da conta */}
          <section>
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <Scale className="size-4 text-sky-400" />
              Regras e critérios desta conta
            </h3>
            <ul className="mt-2.5 space-y-2">
              {config.rules.map((rule, idx) => (
                <li
                  key={idx}
                  className="flex items-start gap-2.5 rounded-lg border border-slate-800 bg-slate-800/50 px-3.5 py-2.5 text-xs leading-relaxed text-slate-200"
                >
                  <span
                    className="mt-1 inline-block size-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: config.accent }}
                  />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Categorias & Rotinas */}
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <Tag className="size-3.5 text-amber-400" />
                Categorias acompanhadas
              </h3>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {config.categories.map((cat, idx) => (
                  <span
                    key={idx}
                    className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200"
                  >
                    {cat}
                  </span>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
              <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                <CalendarClock className="size-3.5 text-emerald-400" />
                Horários e rotinas
              </h3>
              <p className="mt-2 text-xs font-medium text-slate-200">{config.schedule}</p>
              <ul className="mt-2 space-y-1.5 text-xs text-slate-400">
                {config.routines.map((r, idx) => (
                  <li key={idx}>• {r}</li>
                ))}
              </ul>
            </section>
          </div>

          {/* Governança geral */}
          <section className="rounded-xl border border-slate-800 bg-slate-950/60 p-4">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
              <ShieldCheck className="size-4 text-emerald-400" />
              Governança do Escritório dos Agentes
            </h3>
            <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-300">
              {GENERAL_OFFICE_RULES.map((item, idx) => (
                <li key={idx}>• {item}</li>
              ))}
            </ul>
          </section>
        </div>

        {/* Rodapé */}
        <div className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-slate-800 bg-slate-900 px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenSettings();
            }}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer"
          >
            Editar configurações da conta
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
          >
            Entendi
          </button>
        </div>
      </div>
    </div>
  );
}
