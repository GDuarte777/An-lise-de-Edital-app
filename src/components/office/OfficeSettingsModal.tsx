import React, { useEffect, useState } from "react";
import { X, RotateCcw, Save, Building2, ListChecks, Cpu, Activity } from "lucide-react";
import {
  AGENTS_CATALOG,
  AGENT_STATUS_LABELS,
  AgentRuntimeStatus,
  AgentStatusKind,
  OfficeCompanyConfig,
} from "../../office/types";
import { UNREGISTERED_LEGAL_NAME_LABEL } from "../../office/officeConfigStore";

interface OfficeSettingsModalProps {
  open: boolean;
  onClose: () => void;
  config: OfficeCompanyConfig;
  statuses: AgentRuntimeStatus[];
  onSaveConfig: (updater: (prev: OfficeCompanyConfig) => OfficeCompanyConfig) => void;
  onResetConfig: () => void;
}

type SettingsTab = "identity" | "rules" | "brain" | "simulator";

const ALL_STATUS_KINDS: AgentStatusKind[] = [
  "working",
  "waiting",
  "blocked",
  "error",
  "done",
  "idle",
  "offline",
];

function linesToArray(text: string, fallback: string[]): string[] {
  const arr = text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  return arr.length ? arr : fallback;
}

export default function OfficeSettingsModal({
  open,
  onClose,
  config,
  statuses,
  onSaveConfig,
  onResetConfig,
}: OfficeSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("identity");

  // Identity & Screen fields
  const [legalName, setLegalName] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [accent, setAccent] = useState("#0e9f7a");
  const [accent2, setAccent2] = useState("#f5b942");
  const [logoUrl, setLogoUrl] = useState("");
  const [approverName, setApproverName] = useState("");
  const [schedule, setSchedule] = useState("");
  const [screenLinesText, setScreenLinesText] = useState("");

  // Rules, Categories, Routines
  const [rulesText, setRulesText] = useState("");
  const [categoriesText, setCategoriesText] = useState("");
  const [routinesText, setRoutinesText] = useState("");

  // Brain & Movement
  const [stage1VisualPreview, setStage1VisualPreview] = useState(true);
  const [brainEnabled, setBrainEnabled] = useState(false);
  const [authorizedBy, setAuthorizedBy] = useState("");
  const [scope, setScope] = useState("");
  const [maxWalkers, setMaxWalkers] = useState(3);
  const [pace, setPace] = useState(1);
  const [patrolIntervalSec, setPatrolIntervalSec] = useState(120);

  // Stage 1 Agent Runtime Status Simulator
  const [simAgentId, setSimAgentId] = useState<string>(AGENTS_CATALOG[0].agentId);
  const [simStatus, setSimStatus] = useState<AgentStatusKind>("working");
  const [simTask, setSimTask] = useState("");
  const [simDispute, setSimDispute] = useState("");
  const [simProgress, setSimProgress] = useState<string>("");
  const [simMessage, setSimMessage] = useState("");
  const [simBlockReason, setSimBlockReason] = useState("");
  const [simLastResult, setSimLastResult] = useState("");

  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLegalName(config.legalName === UNREGISTERED_LEGAL_NAME_LABEL ? "" : config.legalName);
    setCnpj(config.cnpj);
    setAccent(config.accent);
    setAccent2(config.accent2);
    setLogoUrl(config.logoUrl);
    setApproverName(config.approverName);
    setSchedule(config.schedule);
    setScreenLinesText(config.screenLines.join("\n"));
    setRulesText(config.rules.join("\n"));
    setCategoriesText(config.categories.join("\n"));
    setRoutinesText(config.routines.join("\n"));
    setStage1VisualPreview(config.stage1VisualPreview);
    setBrainEnabled(config.brainAuthorization.enabled);
    setAuthorizedBy(config.brainAuthorization.authorizedBy);
    setScope(config.brainAuthorization.scope);
    setMaxWalkers(config.movement.maxWalkers);
    setPace(config.movement.pace);
    setPatrolIntervalSec(config.movement.patrolIntervalSec);
    setFeedback(null);
  }, [open, config]);

  useEffect(() => {
    if (!open) return;
    const st = statuses.find((s) => s.agent_id === simAgentId);
    if (st) {
      setSimStatus(st.status);
      setSimTask(st.current_task || "");
      setSimDispute(st.dispute_label || "");
      setSimProgress(typeof st.progress === "number" ? String(st.progress) : "");
      setSimMessage(st.message || "");
      setSimBlockReason(st.block_reason || "");
      setSimLastResult(st.last_result || "");
    }
  }, [open, simAgentId, statuses]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const handleLogoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 400_000) {
      setFeedback("Selecione uma imagem de logo com até 400 KB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setLogoUrl(reader.result);
        setFeedback("Logo carregada. Clique em Salvar alterações para aplicar.");
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveGeneral = () => {
    const cleanLegal = legalName.trim();
    if (cleanLegal.includes("@")) {
      setFeedback("Informe a razão social conforme o CNPJ — não utilize e-mail.");
      return;
    }

    onSaveConfig((prev) => ({
      ...prev,
      legalName: cleanLegal || prev.legalName,
      cnpj: cnpj.trim(),
      accent,
      accent2,
      logoUrl: logoUrl.trim(),
      approverName: approverName.trim() || "responsável pela conta",
      schedule: schedule.trim() || prev.schedule,
      screenLines: linesToArray(screenLinesText, prev.screenLines).slice(0, 4),
      rules: linesToArray(rulesText, prev.rules).slice(0, 10),
      categories: linesToArray(categoriesText, prev.categories).slice(0, 14),
      routines: linesToArray(routinesText, prev.routines).slice(0, 8),
      stage1VisualPreview,
      movement: {
        maxWalkers,
        pace,
        patrolIntervalSec,
      },
      brainAuthorization: {
        enabled: brainEnabled,
        authorizedBy: authorizedBy.trim(),
        scope: scope.trim(),
        authorizedAt: brainEnabled
          ? prev.brainAuthorization.authorizedAt || new Date().toISOString()
          : "",
      },
    }));

    setFeedback("Configurações salvas para esta conta e aplicadas na cena 3D.");
  };

  const handleApplyAgentSimulation = (simulateStaleSignal = false) => {
    const parsedProgress =
      simProgress.trim() === "" ? null : Math.max(0, Math.min(100, Number(simProgress)));
    const updatedAt = simulateStaleSignal
      ? new Date(Date.now() - 20 * 60 * 1000).toISOString()
      : new Date().toISOString();

    onSaveConfig((prev) => ({
      ...prev,
      runtimeOverrides: {
        ...prev.runtimeOverrides,
        [simAgentId]: {
          status: simulateStaleSignal ? "working" : simStatus,
          current_task: simTask.trim(),
          dispute_label: simDispute.trim() || null,
          progress: Number.isFinite(parsedProgress as number) ? parsedProgress : null,
          message: simMessage.trim(),
          block_reason: simBlockReason.trim() || null,
          last_result: simLastResult.trim() || null,
          updated_at: updatedAt,
        },
      },
    }));

    setFeedback(
      simulateStaleSignal
        ? "Sinal antigo (>10 min) simulado: o agente passou automaticamente para 'Sem sinal'."
        : "Status de teste aplicado ao agente selecionado na cena 3D."
    );
  };

  const handleClearAgentSimulation = () => {
    onSaveConfig((prev) => {
      const nextOv = { ...prev.runtimeOverrides };
      delete nextOv[simAgentId];
      return { ...prev, runtimeOverrides: nextOv };
    });
    setFeedback("Simulação deste agente removida (voltou ao padrão da conta).");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="office-settings-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-700 bg-slate-900 text-slate-100 shadow-2xl overflow-hidden">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-4 border-b border-slate-800 px-6 py-4">
          <div>
            <h2 id="office-settings-title" className="text-base font-bold text-white">
              Configurações do Escritório desta Conta
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Todas as alterações ficam isoladas nesta conta autenticada e atualizam o telão e a equipe imediatamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 p-2 text-slate-300 hover:bg-slate-700 hover:text-white cursor-pointer"
            aria-label="Fechar configurações"
          >
            <X className="size-4" />
          </button>
        </div>

        {/* Abas internas */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-800 bg-slate-950/60 px-6 py-2.5">
          {[
            { id: "identity" as const, label: "Identidade & Telão", icon: Building2 },
            { id: "rules" as const, label: "Regras & Categorias", icon: ListChecks },
            { id: "brain" as const, label: "Cérebro & Movimento", icon: Cpu },
            { id: "simulator" as const, label: "Testar Status (Etapa 1)", icon: Activity },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer transition-colors ${
                tab === item.id
                  ? "bg-emerald-600 text-white"
                  : "border border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
            >
              <item.icon className="size-3.5" />
              {item.label}
            </button>
          ))}
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
          {feedback && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2.5 text-emerald-200 font-medium">
              {feedback}
            </div>
          )}

          {tab === "identity" && (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Razão Social (exata conforme CNPJ)
                  </span>
                  <input
                    type="text"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                    placeholder="Ex.: EMPRESA EXEMPLO LTDA"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">CNPJ</span>
                  <input
                    type="text"
                    value={cnpj}
                    onChange={(e) => setCnpj(e.target.value)}
                    placeholder="00.000.000/0001-00"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Cor primária</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={accent}
                      onChange={(e) => setAccent(e.target.value)}
                      className="h-9 w-12 rounded border border-slate-700 bg-slate-950 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={accent}
                      onChange={(e) => setAccent(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100"
                    />
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Cor secundária</span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={accent2}
                      onChange={(e) => setAccent2(e.target.value)}
                      className="h-9 w-12 rounded border border-slate-700 bg-slate-950 cursor-pointer"
                    />
                    <input
                      type="text"
                      value={accent2}
                      onChange={(e) => setAccent2(e.target.value)}
                      className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100"
                    />
                  </div>
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Responsável / Aprovador</span>
                  <input
                    type="text"
                    value={approverName}
                    onChange={(e) => setApproverName(e.target.value)}
                    placeholder="Ex.: Gabriel"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Logo da empresa (upload opcional)</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={handleLogoFileChange}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-slate-300 file:mr-2 file:rounded file:border-0 file:bg-slate-800 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-100"
                  />
                  {logoUrl && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl("")}
                      className="text-[11px] text-rose-400 hover:underline cursor-pointer"
                    >
                      Remover logo atual
                    </button>
                  )}
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Horários da rotina</span>
                  <input
                    type="text"
                    value={schedule}
                    onChange={(e) => setSchedule(e.target.value)}
                    placeholder="Ex.: Rodadas às 11:00 e 18:00"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
              </div>

              <label className="block space-y-1.5">
                <span className="font-semibold text-slate-300">
                  Linhas do Telão da Sala de Reunião (máximo 4 linhas, 1 por linha)
                </span>
                <textarea
                  rows={4}
                  value={screenLinesText}
                  onChange={(e) => setScreenLinesText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                />
              </label>
            </div>
          )}

          {tab === "rules" && (
            <div className="space-y-4">
              <label className="block space-y-1.5">
                <span className="font-semibold text-slate-300">
                  Regras e critérios de aprovação desta conta (1 por linha)
                </span>
                <textarea
                  rows={5}
                  value={rulesText}
                  onChange={(e) => setRulesText(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                />
              </label>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Categorias acompanhadas (1 por linha)
                  </span>
                  <textarea
                    rows={5}
                    value={categoriesText}
                    onChange={(e) => setCategoriesText(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Rotinas e horários (1 por linha)
                  </span>
                  <textarea
                    rows={5}
                    value={routinesText}
                    onChange={(e) => setRoutinesText(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 leading-relaxed focus:border-emerald-500 focus:outline-none"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === "brain" && (
            <div className="space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-4 space-y-3">
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={stage1VisualPreview}
                    onChange={(e) => setStage1VisualPreview(e.target.checked)}
                    className="mt-0.5 size-4 accent-emerald-500"
                  />
                  <div>
                    <div className="font-semibold text-slate-100">
                      Prévia visual da Etapa 1 ativa (Demonstração)
                    </div>
                    <p className="text-slate-400 mt-0.5 leading-relaxed">
                      Mantém caminhadas, rondas, balões e Reunião agora ativos como demonstração visual enquanto o cérebro ainda não está conectado ao vivo. Desmarque para deixar a equipe sentada aguardando autorização.
                    </p>
                  </div>
                </label>

                <div className="border-t border-slate-800 pt-3">
                  <label className="flex items-start gap-3 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={brainEnabled}
                      onChange={(e) => setBrainEnabled(e.target.checked)}
                      className="mt-0.5 size-4 accent-amber-500"
                    />
                    <div>
                      <div className="font-semibold text-amber-300">
                        Autorização explícita do Cérebro nesta conta (preparado para Etapa 2)
                      </div>
                      <p className="text-slate-400 mt-0.5 leading-relaxed">
                        Desligado por padrão para toda conta nova. Na Etapa 1 altera apenas a simulação local e o selo exibido no telão; nenhuma ação real é disparada em portais.
                      </p>
                    </div>
                  </label>

                  {brainEnabled && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2 pl-7">
                      <label className="block space-y-1">
                        <span className="text-slate-300 font-semibold">Autorizado por</span>
                        <input
                          type="text"
                          value={authorizedBy}
                          onChange={(e) => setAuthorizedBy(e.target.value)}
                          placeholder="Ex.: Gabriel"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-slate-300 font-semibold">Escopo autorizado</span>
                        <input
                          type="text"
                          value={scope}
                          onChange={(e) => setScope(e.target.value)}
                          placeholder="Ex.: Captação e preparo sem envio automático"
                          className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-100"
                        />
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Máx. andando ao mesmo tempo ({maxWalkers})
                  </span>
                  <input
                    type="range"
                    min={1}
                    max={5}
                    step={1}
                    value={maxWalkers}
                    onChange={(e) => setMaxWalkers(Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Ritmo de caminhada ({pace.toFixed(2)}x)
                  </span>
                  <input
                    type="range"
                    min={0.75}
                    max={1.3}
                    step={0.05}
                    value={pace}
                    onChange={(e) => setPace(Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">
                    Intervalo de rondas ({patrolIntervalSec}s)
                  </span>
                  <input
                    type="range"
                    min={45}
                    max={300}
                    step={15}
                    value={patrolIntervalSec}
                    onChange={(e) => setPatrolIntervalSec(Number(e.target.value))}
                    className="w-full accent-emerald-500"
                  />
                </label>
              </div>
            </div>
          )}

          {tab === "simulator" && (
            <div className="space-y-4">
              <p className="text-slate-400 leading-relaxed">
                Teste como o escritório 3D e o painel de detalhes reagem a cada estado operacional que o Muse gravará na Etapa 2 (incluindo <strong className="text-slate-200">Bloqueado</strong>, <strong className="text-slate-200">Erro</strong>, <strong className="text-slate-200">Concluído</strong> e <strong className="text-slate-200">Sem sinal</strong>).
              </p>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Cargo / Agente (17 oficiais)</span>
                  <select
                    value={simAgentId}
                    onChange={(e) => setSimAgentId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  >
                    {AGENTS_CATALOG.map((a) => (
                      <option key={a.agentId} value={a.agentId}>
                        {a.role} ({a.sector})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Status operacional</span>
                  <select
                    value={simStatus}
                    onChange={(e) => setSimStatus(e.target.value as AgentStatusKind)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  >
                    {ALL_STATUS_KINDS.map((st) => (
                      <option key={st} value={st}>
                        {AGENT_STATUS_LABELS[st]} ({st})
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block space-y-1.5 sm:col-span-2">
                  <span className="font-semibold text-slate-300">Tarefa atual</span>
                  <input
                    type="text"
                    value={simTask}
                    onChange={(e) => setSimTask(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Progresso (0–100%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={simProgress}
                    onChange={(e) => setSimProgress(e.target.value)}
                    placeholder="Opcional"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Disputa vinculada (opcional)</span>
                  <input
                    type="text"
                    value={simDispute}
                    onChange={(e) => setSimDispute(e.target.value)}
                    placeholder="Ex.: PE 042/2026 — Pref. Campinas"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Frase do balão</span>
                  <input
                    type="text"
                    value={simMessage}
                    onChange={(e) => setSimMessage(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Motivo de bloqueio / erro (opcional)</span>
                  <input
                    type="text"
                    value={simBlockReason}
                    onChange={(e) => setSimBlockReason(e.target.value)}
                    placeholder="Ex.: Link PNCP divergente do edital"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="font-semibold text-slate-300">Último resultado (opcional)</span>
                  <input
                    type="text"
                    value={simLastResult}
                    onChange={(e) => setSimLastResult(e.target.value)}
                    placeholder="Ex.: 14 candidatas triadas com motivo"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => handleApplyAgentSimulation(false)}
                  className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  Aplicar status de teste ao agente
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyAgentSimulation(true)}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-500/20 cursor-pointer"
                >
                  Simular sem sinal (&gt;10 min)
                </button>
                <button
                  type="button"
                  onClick={handleClearAgentSimulation}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 cursor-pointer"
                >
                  Limpar override deste agente
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/60 px-6 py-3.5">
          <button
            type="button"
            onClick={() => {
              onResetConfig();
              setFeedback("Configurações desta conta restauradas para o padrão.");
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white cursor-pointer"
          >
            <RotateCcw className="size-3.5" />
            Restaurar padrões da conta
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              Fechar
            </button>
            {tab !== "simulator" && (
              <button
                type="button"
                onClick={handleSaveGeneral}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-500 cursor-pointer"
              >
                <Save className="size-3.5" />
                Salvar alterações
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
