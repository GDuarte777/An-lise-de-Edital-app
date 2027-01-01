import React from "react";
import {
  AlertTriangle,
  Building2,
  ListTodo,
  RefreshCw,
  ScrollText,
  Settings,
} from "lucide-react";
import {
  AGENT_STATUS_COLORS,
  AGENT_STATUS_LABELS,
  AGENTS_CATALOG,
  AgentRuntimeStatus,
  BRAIN_STATE_LABELS,
  BrainConnectionState,
  DbAgentEventRow,
  OFFICE_ROOMS,
  OfficeCompanyConfig,
  OfficeRoomId,
  OfficialAgentKey,
} from "../../office/types";

interface OfficeFallback2DProps {
  reason: string;
  config: OfficeCompanyConfig;
  brainState: BrainConnectionState;
  statusByKey: Record<OfficialAgentKey, AgentRuntimeStatus>;
  events: DbAgentEventRow[];
  selectedIdx: number;
  activeTasksCount: number;
  networkError: string | null;
  onSelectAgent: (idx: number) => void;
  onOpenTasks: () => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
  onRetryNetwork: () => void;
  onNavigateToCompanyDocs?: () => void;
}

const ROOM_LIST: Exclude<OfficeRoomId, "all">[] = [
  "captacao",
  "preparo",
  "execucao",
  "suporte",
  "reuniao",
  "controle",
];

function formatTime(iso: string | null | undefined): string {
  if (!iso) return "Sem sinal";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export const OfficeFallback2D: React.FC<OfficeFallback2DProps> = ({
  reason,
  config,
  brainState,
  statusByKey,
  events,
  selectedIdx,
  activeTasksCount,
  networkError,
  onSelectAgent,
  onOpenTasks,
  onOpenRules,
  onOpenSettings,
  onRetryNetwork,
  onNavigateToCompanyDocs,
}) => {
  const selectedDef = AGENTS_CATALOG[selectedIdx] || AGENTS_CATALOG[0];
  const selectedStatus = statusByKey[selectedDef.agentKey];
  const selectedEvents = events
    .filter((e) => e.agent_key === selectedDef.agentKey)
    .slice(0, 6);

  const totalAgents = AGENTS_CATALOG.length;
  const workingNow = AGENTS_CATALOG.filter(
    (def) => statusByKey[def.agentKey]?.status === "working"
  ).length;

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-[#0b1322] p-4 text-slate-100 space-y-4">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-white/10 bg-[#101a2d] p-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-bold text-white">
              {config.hasRegisteredLegalName ? config.legalName : "Escritório dos Agentes"}
            </h2>
            <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-slate-200">
              {BRAIN_STATE_LABELS[brainState]}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            {config.hasRegisteredCnpj ? `CNPJ ${config.cnpj} · ` : ""}
            <strong className="text-slate-200">{totalAgents} agentes</strong> ·{" "}
            <strong className="text-emerald-300">{workingNow} trabalhando agora</strong>
          </p>
          {(!config.hasRegisteredLegalName || !config.hasRegisteredCnpj) && (
            <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-amber-200">
              <Building2 className="size-3.5 shrink-0" />
              <span>Cadastre Razão Social e CNPJ em Certidões &amp; Habilitação.</span>
              {onNavigateToCompanyDocs && (
                <button
                  type="button"
                  onClick={onNavigateToCompanyDocs}
                  className="underline font-semibold hover:text-amber-100"
                >
                  Ir agora
                </button>
              )}
            </div>
          )}
          <p className="text-[11px] text-slate-400">{reason}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenTasks}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/35 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
          >
            <ListTodo className="size-3.5" />
            Fila de tarefas ({activeTasksCount})
          </button>
          <button
            type="button"
            onClick={onOpenRules}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
          >
            <ScrollText className="size-3.5" />
            Mural de regras
          </button>
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
          >
            <Settings className="size-3.5" />
            Configurações
          </button>
        </div>
      </div>

      {networkError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-400/40 bg-red-500/15 px-4 py-2.5 text-xs text-red-100">
          <span className="inline-flex items-center gap-2">
            <AlertTriangle className="size-4 shrink-0 text-red-300" />
            {networkError}
          </span>
          <button
            type="button"
            onClick={onRetryNetwork}
            className="inline-flex items-center gap-1 rounded-md border border-red-300/40 bg-red-500/20 px-2.5 py-1 text-[11px] font-bold hover:bg-red-500/30"
          >
            <RefreshCw className="size-3" />
            Tentar novamente
          </button>
        </div>
      )}

      {/* Grade 2D das 6 salas + painel do selecionado */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:col-span-2">
          {ROOM_LIST.map((roomId) => {
            const roomAgents = AGENTS_CATALOG.filter((a) => a.roomId === roomId);
            return (
              <div
                key={roomId}
                className="rounded-xl border border-white/10 bg-[#101a2d] p-3 space-y-2"
              >
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  {OFFICE_ROOMS[roomId].name} ({roomAgents.length})
                </div>
                <div className="space-y-1.5">
                  {roomAgents.map((def) => {
                    const rt = statusByKey[def.agentKey];
                    const st = rt?.status || "offline";
                    const stColor = AGENT_STATUS_COLORS[st];
                    const isSelected = def.idx === selectedIdx;
                    return (
                      <button
                        key={def.agentKey}
                        type="button"
                        onClick={() => onSelectAgent(def.idx)}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          isSelected
                            ? "border-amber-400/70 bg-amber-500/10"
                            : "border-white/10 bg-[#0b1322] hover:border-white/25"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="truncate text-xs font-semibold text-white">
                            {rt?.agent_name || def.role}
                          </div>
                          {rt?.task_title && (
                            <div className="truncate text-[10px] text-slate-400">
                              {rt.task_title}
                            </div>
                          )}
                        </div>
                        <span
                          className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold"
                          style={{
                            color: stColor.css,
                            backgroundColor: stColor.bg,
                            border: `1px solid ${stColor.border}`,
                          }}
                        >
                          {AGENT_STATUS_LABELS[st]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Detalhes do agente selecionado */}
        <div className="rounded-xl border border-white/10 bg-[#101a2d] p-4 space-y-3 h-fit">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              {selectedDef.sector}
            </div>
            <h3 className="text-sm font-bold text-white">
              {selectedStatus?.agent_name || selectedDef.role}
            </h3>
            <p className="text-[11px] text-slate-400">{selectedDef.role}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span
              className="rounded-md px-2 py-0.5 text-[11px] font-bold"
              style={{
                color: AGENT_STATUS_COLORS[selectedStatus?.status || "offline"].css,
                backgroundColor: AGENT_STATUS_COLORS[selectedStatus?.status || "offline"].bg,
                border: `1px solid ${AGENT_STATUS_COLORS[selectedStatus?.status || "offline"].border}`,
              }}
            >
              {AGENT_STATUS_LABELS[selectedStatus?.status || "offline"]}
            </span>
            <span className="text-[11px] text-slate-400">
              Último sinal: {formatTime(selectedStatus?.last_seen_at)}
            </span>
          </div>

          {selectedStatus?.task_title && (
            <div className="rounded-lg border border-white/10 bg-[#0b1322] p-2.5 text-xs">
              <div className="text-[10px] uppercase text-slate-400">Tarefa atual</div>
              <div className="mt-0.5 font-semibold text-white">{selectedStatus.task_title}</div>
            </div>
          )}

          {selectedStatus?.message && (
            <div className="rounded-lg border border-white/10 bg-[#0b1322] p-2.5 text-xs text-slate-200">
              {selectedStatus.message}
            </div>
          )}

          <div className="space-y-1 text-xs text-slate-300">
            <div>
              <strong className="text-slate-400">Missão: </strong>
              {selectedDef.mission}
            </div>
            <div>
              <strong className="text-slate-400">Entrega: </strong>
              {selectedDef.delivery}
            </div>
          </div>

          <div className="space-y-1.5 border-t border-white/10 pt-3">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Eventos recentes deste agente
            </div>
            {selectedEvents.length === 0 ? (
              <p className="text-[11px] text-slate-500">Sem eventos registrados para este cargo.</p>
            ) : (
              <ul className="space-y-1.5">
                {selectedEvents.map((ev) => (
                  <li
                    key={ev.id}
                    className="rounded-lg bg-[#0b1322] px-2.5 py-1.5 text-[11px] text-slate-300"
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                      <span className="font-semibold text-slate-200">{ev.event_type}</span>
                      <span>{formatTime(ev.created_at)}</span>
                    </div>
                    {ev.message && <p className="mt-0.5 text-slate-300">{ev.message}</p>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
