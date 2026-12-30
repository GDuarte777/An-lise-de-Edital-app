import React from "react";
import { AlertTriangle, BookOpen, Settings2 } from "lucide-react";
import {
  AGENTS_CATALOG,
  AGENT_STATUS_COLORS,
  AGENT_STATUS_LABELS,
  AgentRuntimeStatus,
  OFFICE_ROOMS,
  OfficeCompanyConfig,
  OfficeRoomId,
} from "../../office/types";

interface OfficeFallback2DProps {
  reason: string;
  config: OfficeCompanyConfig;
  statuses: AgentRuntimeStatus[];
  badgeLabel: string;
  selectedIdx: number;
  onSelectAgent: (idx: number) => void;
  onOpenRules: () => void;
  onOpenSettings: () => void;
}

const ROOM_LIST: Exclude<OfficeRoomId, "all">[] = [
  "captacao",
  "preparo",
  "execucao",
  "suporte",
  "reuniao",
  "controle",
];

export default function OfficeFallback2D({
  reason,
  config,
  statuses,
  badgeLabel,
  selectedIdx,
  onSelectAgent,
  onOpenRules,
  onOpenSettings,
}: OfficeFallback2DProps) {
  const statusMap = new Map(statuses.map((s) => [s.agent_id, s]));
  const selected = AGENTS_CATALOG[selectedIdx] || AGENTS_CATALOG[0];
  const selectedStatus = statusMap.get(selected.agentId);

  return (
    <div className="h-full w-full overflow-y-auto bg-slate-950 text-slate-100 p-4 md:p-6">
      <div className="mx-auto max-w-6xl space-y-5">
        {/* Aviso WebGL + cabeçalho da conta */}
        <div className="rounded-2xl border border-amber-500/40 bg-slate-900 p-5 flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <AlertTriangle className="size-4 text-amber-400 shrink-0" />
              <span className="text-xs font-bold uppercase tracking-wider text-amber-300">
                Modo de contingência 2D (WebGL indisponível)
              </span>
              <span className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                {badgeLabel}
              </span>
            </div>
            <h2 className="text-lg font-bold text-white">{config.legalName}</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {reason} Os demais módulos da Horasis continuam funcionando normalmente e você ainda pode inspecionar os 17 cargos, status e regras desta conta abaixo.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenRules}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-700 cursor-pointer"
            >
              <BookOpen className="size-3.5" />
              Mural de regras
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
            >
              <Settings2 className="size-3.5" />
              Configurações
            </button>
          </div>
        </div>

        {/* Grade das 6 salas e 17 cargos */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {ROOM_LIST.map((roomId) => {
            const roomAgents = AGENTS_CATALOG.filter((a) => a.roomId === roomId);
            return (
              <section
                key={roomId}
                className="rounded-xl border border-slate-800 bg-slate-900 p-4 space-y-3"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                    {OFFICE_ROOMS[roomId].name}
                  </h3>
                  <span className="text-[11px] text-slate-400">
                    {roomAgents.length} {roomAgents.length === 1 ? "cargo" : "cargos"}
                  </span>
                </div>
                <div className="space-y-2">
                  {roomAgents.map((agent) => {
                    const rt = statusMap.get(agent.agentId);
                    const st = rt?.status || "idle";
                    const color = AGENT_STATUS_COLORS[st];
                    const isSelected = agent.idx === selectedIdx;
                    return (
                      <button
                        key={agent.agentId}
                        type="button"
                        onClick={() => onSelectAgent(agent.idx)}
                        className={`w-full text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                          isSelected
                            ? "border-amber-400 bg-slate-800"
                            : "border-slate-800 bg-slate-950/60 hover:border-slate-700"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-slate-100">{agent.role}</span>
                          <span
                            className="rounded-md px-1.5 py-0.5 text-[10px] font-bold shrink-0"
                            style={{
                              color: color.css,
                              backgroundColor: color.bg,
                              border: `1px solid ${color.border}`,
                            }}
                          >
                            {AGENT_STATUS_LABELS[st]}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] text-slate-400 line-clamp-2">
                          {rt?.current_task || agent.defaultTask}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>

        {/* Detalhes do cargo selecionado */}
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 grid gap-3 sm:grid-cols-3 text-xs">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Cargo selecionado
            </div>
            <div className="mt-1 font-bold text-sm text-white">{selected.role}</div>
            <div className="text-slate-400 mt-0.5">{selected.sector}</div>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Função e tarefa atual
            </div>
            <p className="mt-1 text-slate-200">{selected.mission}</p>
            <p className="mt-1 text-slate-400">
              {selectedStatus?.current_task || selected.defaultTask}
            </p>
          </div>
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Entrega e cobrança
            </div>
            <p className="mt-1 text-slate-200">Entrega: {selected.delivery}</p>
            <p className="mt-1 text-slate-400">Quem cobra: {selected.chargedBy}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
