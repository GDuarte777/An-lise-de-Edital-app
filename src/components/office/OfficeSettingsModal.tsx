import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ExternalLink,
  RotateCcw,
  Save,
  Upload,
  X,
} from "lucide-react";
import { EditableOfficeConfigPayload, OfficeCompanyConfig } from "../../office/types";
import { extractEditableConfig } from "../../office/officeConfigStore";

interface OfficeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  config: OfficeCompanyConfig;
  onSave: (editable: EditableOfficeConfigPayload) => Promise<{ ok: boolean; error?: string }>;
  onReset: () => Promise<{ ok: boolean; error?: string }>;
  onNavigateToCompanyDocs?: () => void;
}

type SettingsTab = "visual" | "rules" | "movement";

export const OfficeSettingsModal: React.FC<OfficeSettingsModalProps> = ({
  open,
  onClose,
  config,
  onSave,
  onReset,
  onNavigateToCompanyDocs,
}) => {
  const [tab, setTab] = useState<SettingsTab>("visual");
  const [draft, setDraft] = useState<EditableOfficeConfigPayload>(() =>
    extractEditableConfig(config)
  );
  const [rulesText, setRulesText] = useState(() => config.rules.join("\n"));
  const [categoriesText, setCategoriesText] = useState(() => config.categories.join("\n"));
  const [routinesText, setRoutinesText] = useState(() => config.routines.join("\n"));
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const base = extractEditableConfig(config);
    setDraft(base);
    setRulesText(base.rules.join("\n"));
    setCategoriesText(base.categories.join("\n"));
    setRoutinesText(base.routines.join("\n"));
    setFeedback(null);
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const parseLines = (text: string, max: number) =>
    text
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, max);

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setFeedback({ type: "err", text: "A imagem da logo deve ter no máximo 400 KB." });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setDraft((prev) => ({ ...prev, logoUrl: reader.result as string }));
        setFeedback(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    if (saving || resetting) return;
    setSaving(true);
    setFeedback(null);

    const payload: EditableOfficeConfigPayload = {
      ...draft,
      rules: parseLines(rulesText, 10),
      categories: parseLines(categoriesText, 14),
      routines: parseLines(routinesText, 8),
      screenLines: [0, 1, 2, 3].map((i) => (draft.screenLines[i] || "").trim()).filter(Boolean),
    };

    const res = await onSave(payload);
    setSaving(false);

    if (!res.ok) {
      setFeedback({
        type: "err",
        text: res.error || "Não foi possível salvar no Supabase.",
      });
      return;
    }
    setFeedback({
      type: "ok",
      text: "Configurações salvas em agent_office_config no Supabase da sua conta.",
    });
  };

  const handleReset = async () => {
    if (saving || resetting) return;
    setResetting(true);
    setFeedback(null);
    const res = await onReset();
    setResetting(false);
    if (!res.ok) {
      setFeedback({
        type: "err",
        text: res.error || "Não foi possível restaurar os padrões.",
      });
      return;
    }
    setFeedback({ type: "ok", text: "Configurações padrão restauradas no Supabase." });
  };

  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Configurações do escritório da conta"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90%] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0b1322] text-slate-100 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white">Configurações do Escritório</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Gravadas diretamente em{" "}
              <code className="rounded bg-white/5 px-1 text-[11px] text-emerald-300">
                agent_office_config
              </code>{" "}
              para a conta autenticada.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="Fechar configurações"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="flex items-center gap-1 border-b border-white/10 bg-[#080f1c] px-5 py-2">
          {(
            [
              { id: "visual", label: "Visual & Telão" },
              { id: "rules", label: "Regras & Categorias" },
              { id: "movement", label: "Movimentação" },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                tab === item.id
                  ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
                  : "text-slate-400 hover:bg-white/5 hover:text-white border border-transparent"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                feedback.type === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-red-500/40 bg-red-500/10 text-red-200"
              }`}
            >
              {feedback.type === "ok" ? (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 size-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {tab === "visual" && (
            <div className="space-y-4">
              {/* Identidade somente leitura vinda de dados_empresa */}
              <div className="rounded-xl border border-white/10 bg-[#101a2d] p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-white">
                    <Building2 className="size-4 text-emerald-400" />
                    Empresa da conta (somente leitura · dados_empresa)
                  </div>
                  {onNavigateToCompanyDocs && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigateToCompanyDocs();
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/10"
                    >
                      Editar em Certidões &amp; Habilitação
                      <ExternalLink className="size-3" />
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 text-xs">
                  <div className="rounded-lg bg-[#09111f] px-3 py-2">
                    <span className="block text-[10px] text-slate-400">Razão Social</span>
                    <strong className={config.hasRegisteredLegalName ? "text-white" : "text-amber-300"}>
                      {config.hasRegisteredLegalName
                        ? config.legalName
                        : "Não cadastrada — preencha em Certidões & Habilitação"}
                    </strong>
                  </div>
                  <div className="rounded-lg bg-[#09111f] px-3 py-2">
                    <span className="block text-[10px] text-slate-400">CNPJ</span>
                    <strong className={config.hasRegisteredCnpj ? "text-white" : "text-amber-300"}>
                      {config.hasRegisteredCnpj ? config.cnpj : "Não cadastrado"}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Cores */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Cor principal do escritório
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.accent}
                      onChange={(e) => setDraft((p) => ({ ...p, accent: e.target.value }))}
                      className="h-9 w-12 cursor-pointer rounded border border-white/15 bg-transparent"
                    />
                    <input
                      type="text"
                      value={draft.accent}
                      onChange={(e) => setDraft((p) => ({ ...p, accent: e.target.value }))}
                      className="flex-1 rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Cor secundária (destaque)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={draft.accent2}
                      onChange={(e) => setDraft((p) => ({ ...p, accent2: e.target.value }))}
                      className="h-9 w-12 cursor-pointer rounded border border-white/15 bg-transparent"
                    />
                    <input
                      type="text"
                      value={draft.accent2}
                      onChange={(e) => setDraft((p) => ({ ...p, accent2: e.target.value }))}
                      className="flex-1 rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 font-mono text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Logo */}
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Logo da empresa (URL HTTPS autorizada ou upload local)
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={draft.logoUrl}
                    onChange={(e) => setDraft((p) => ({ ...p, logoUrl: e.target.value }))}
                    placeholder="https://horasis.vercel.app/... ou envie PNG/JPG"
                    className="min-w-[200px] flex-1 rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                  />
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10">
                    <Upload className="size-3.5" />
                    Enviar imagem
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleLogoFile}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {/* Responsável & agenda */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Responsável pelas aprovações
                  </label>
                  <input
                    type="text"
                    value={draft.approverName}
                    onChange={(e) => setDraft((p) => ({ ...p, approverName: e.target.value }))}
                    className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Horários / rotina operacional
                  </label>
                  <input
                    type="text"
                    value={draft.schedule}
                    onChange={(e) => setDraft((p) => ({ ...p, schedule: e.target.value }))}
                    className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 text-xs text-white"
                  />
                </div>
              </div>

              {/* Linhas do telão 3D */}
              <div className="space-y-2">
                <label className="block text-xs font-medium text-slate-300">
                  4 linhas exibidas no telão principal da sala de reunião
                </label>
                {[0, 1, 2, 3].map((idx) => (
                  <input
                    key={idx}
                    type="text"
                    value={draft.screenLines[idx] || ""}
                    onChange={(e) => {
                      const next = [0, 1, 2, 3].map((k) =>
                        k === idx ? e.target.value : draft.screenLines[k] || ""
                      );
                      setDraft((p) => ({ ...p, screenLines: next }));
                    }}
                    placeholder={`Linha ${idx + 1} do telão`}
                    className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                  />
                ))}
              </div>
            </div>
          )}

          {tab === "rules" && (
            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Regras de negócio (uma por linha, até 10)
                </label>
                <textarea
                  rows={5}
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Categorias priorizadas (uma por linha, até 14)
                </label>
                <textarea
                  rows={4}
                  value={categoriesText}
                  onChange={(e) => setCategoriesText(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-2 text-xs text-white"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  Rotinas operacionais (uma por linha, até 8)
                </label>
                <textarea
                  rows={3}
                  value={routinesText}
                  onChange={(e) => setRoutinesText(e.target.value)}
                  className="w-full rounded-lg border border-white/15 bg-[#09111f] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
          )}

          {tab === "movement" && (
            <div className="space-y-4">
              <p className="rounded-xl border border-white/10 bg-[#101a2d] p-3 text-xs text-slate-300">
                Quando o cérebro estiver conectado e um agente reportar trabalho com deslocamento
                (ex.: visita a outro cargo ou mesa), estes limites controlam a fluidez visual na
                cena 3D. Agentes sem sinal ou parados permanecem sempre em suas mesas.
              </p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Máx. agentes andando ({draft.movement.maxWalkers})
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={draft.movement.maxWalkers}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        movement: { ...p.movement, maxWalkers: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Ritmo de caminhada ({draft.movement.pace.toFixed(2)}x)
                  </label>
                  <input
                    type="range"
                    min={0.75}
                    max={1.3}
                    step={0.05}
                    value={draft.movement.pace}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        movement: { ...p.movement, pace: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-emerald-500"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    Intervalo base ({draft.movement.patrolIntervalSec}s)
                  </label>
                  <input
                    type="range"
                    min={45}
                    max={600}
                    step={15}
                    value={draft.movement.patrolIntervalSec}
                    onChange={(e) =>
                      setDraft((p) => ({
                        ...p,
                        movement: { ...p.movement, patrolIntervalSec: Number(e.target.value) },
                      }))
                    }
                    className="w-full accent-emerald-500"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-5 py-3">
          <button
            type="button"
            disabled={saving || resetting}
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
          >
            <RotateCcw className="size-3.5" />
            {resetting ? "Restaurando..." : "Restaurar padrão"}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-white/15 bg-white/5 px-3.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              Fechar
            </button>
            <button
              type="button"
              disabled={saving || resetting}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <Save className="size-3.5" />
              {saving ? "Salvando..." : "Salvar no Supabase"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
