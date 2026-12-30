import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  Settings2,
  Maximize2,
  Minimize2,
  EyeOff,
  Eye,
  Users,
  Pause,
  Play,
  RotateCw,
  Tag,
  MessageSquareText,
  ChevronDown,
  ChevronUp,
  GripHorizontal,
  Crosshair,
} from "lucide-react";
import { CompanyData } from "../types";
import {
  AGENTS_CATALOG,
  AGENT_STATUS_COLORS,
  AGENT_STATUS_LABELS,
  OFFICE_ROOMS,
  OFFICE_ROOM_ORDER,
  OfficeRoomId,
} from "../office/types";
import {
  AgentStatusProvider,
  useAgentStatus,
} from "../office/officeConfigStore";
import {
  OfficeSceneEngine,
  isWebGLAvailable,
} from "../office/OfficeSceneEngine";
import OfficeRulesModal from "./office/OfficeRulesModal";
import OfficeSettingsModal from "./office/OfficeSettingsModal";
import OfficeFallback2D from "./office/OfficeFallback2D";

export interface AgentsOfficeTabProps {
  accountUserId: string;
  companyData: CompanyData;
  companyProfileReady?: boolean;
  onSyncCompanyIdentity?: (patch: { razonSocial?: string; cnpj?: string }) => void;
}

interface LogEntry {
  id: number;
  time: string;
  text: string;
}

interface DragOffset {
  x: number;
  y: number;
}

function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function clampOffset(next: DragOffset, maxX: number, maxY: number): DragOffset {
  return {
    x: Math.max(-maxX, Math.min(maxX, next.x)),
    y: Math.max(-maxY, Math.min(maxY, next.y)),
  };
}

function AgentsOfficeCanvasShell() {
  const {
    config,
    statuses,
    statusByAgentId,
    badgeLabel,
    updateConfig,
    applyExternalContext,
    resetAccountConfig,
  } = useAgentStatus();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const labelsMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<OfficeSceneEngine | null>(null);

  const [webglError, setWebglError] = useState<string | null>(() =>
    isWebGLAvailable()
      ? null
      : "Seu navegador ou dispositivo não oferece suporte ativo a WebGL para renderizar o escritório em 3D."
  );

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [activeRoom, setActiveRoom] = useState<OfficeRoomId>("all");
  const [meetingActive, setMeetingActive] = useState(false);
  const [paused, setPaused] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showNames, setShowNames] = useState(true);
  const [showBubbles, setShowBubbles] = useState(true);
  const [uiHidden, setUiHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  // Minimização individual dos painéis (em mobile <= 900px, detalhes começa minimizado)
  const [brandMin, setBrandMin] = useState(false);
  const [detailsMin, setDetailsMin] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [logMin, setLogMin] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 900 : false
  );
  const [roomsMin, setRoomsMin] = useState(false);

  // Reposicionamento (drag) seguro dos painéis sem sair da tela
  const [brandOffset, setBrandOffset] = useState<DragOffset>({ x: 0, y: 0 });
  const [detailsOffset, setDetailsOffset] = useState<DragOffset>({ x: 0, y: 0 });

  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logIdRef = useRef(1);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Anti-flicker: linha de status do painel segura no mínimo 4s salvo troca de funcionário/conta
  const [stableStatusLine, setStableStatusLine] = useState<string>("");
  const lastStatusCommitRef = useRef<{ idx: number; account: string; at: number; text: string }>({
    idx: -1,
    account: "",
    at: 0,
    text: "",
  });

  const pushLog = useCallback((text: string) => {
    const id = logIdRef.current++;
    setLogs((prev) => [{ id, time: nowHHMM(), text }, ...prev].slice(0, 14));
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3400);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) {
        el.requestFullscreen().catch(() => {
          showToast("Tela cheia não permitida neste ambiente.");
        });
      } else {
        showToast("Tela cheia indisponível neste navegador.");
      }
    } else if (document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }, [showToast]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  // Escuta postMessage do host apenas para atualizar contexto da mesma conta (anti-alternação no provider)
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.origin !== window.location.origin) return;
      if (ev.data && ev.data.type === "HORASIS_OFFICE_CONTEXT" && ev.data.payload) {
        applyExternalContext(ev.data.payload);
      }
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [applyExternalContext]);

  // Montagem única da cena 3D por conta autenticada (desmonta e limpa 100% ao sair)
  useEffect(() => {
    if (webglError) return;
    const container = canvasMountRef.current;
    const labels = labelsMountRef.current;
    if (!container || !labels) return;

    let engine: OfficeSceneEngine | null = null;
    try {
      engine = new OfficeSceneEngine({
        container,
        labelsContainer: labels,
        config,
        statuses,
        callbacks: {
          onSelectAgent: (idx) => {
            setSelectedIdx(idx);
            const liveText = engine?.getSelectedAgentStatusText() || "";
            lastStatusCommitRef.current = {
              idx,
              account: config.accountUserId,
              at: performance.now(),
              text: liveText,
            };
            setStableStatusLine(liveText);
          },
          onLog: pushLog,
          onToast: showToast,
          onMeetingChanged: setMeetingActive,
          onToggleUiShortcut: () => setUiHidden((prev) => !prev),
          onToggleFullscreenShortcut: toggleFullscreen,
          onRoomChange: setActiveRoom,
          onContextLost: (lost) => {
            if (lost) {
              setWebglError("O contexto gráfico WebGL foi interrompido pelo navegador.");
            }
          },
          onSelectedAgentStatusTick: (idx, statusText) => {
            const now = performance.now();
            const last = lastStatusCommitRef.current;
            const changedAgent = last.idx !== idx || last.account !== config.accountUserId;
            if (changedAgent || (statusText !== last.text && now - last.at >= 4000)) {
              lastStatusCommitRef.current = {
                idx,
                account: config.accountUserId,
                at: now,
                text: statusText,
              };
              setStableStatusLine(statusText);
            }
          },
        },
      });
      engineRef.current = engine;
      const initialLine = engine.getSelectedAgentStatusText();
      lastStatusCommitRef.current = {
        idx: 0,
        account: config.accountUserId,
        at: performance.now(),
        text: initialLine,
      };
      setStableStatusLine(initialLine);
      pushLog(
        `Escritório carregado para ${config.legalName}. ${badgeLabel}.`
      );
    } catch {
      setWebglError(
        "Não foi possível inicializar a renderização 3D WebGL neste dispositivo."
      );
    }

    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
      engine?.dispose();
      engineRef.current = null;
    };
    // Instância única vinculada à conta autenticada; atualizações de config/statuses vão via syncConfigAndStatuses
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.accountUserId, webglError]);

  // Sincroniza atualizações de configuração e status dos agentes sem recriar cena 3D
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    engine.syncConfigAndStatuses(config, statuses);
    const live = engine.getSelectedAgentStatusText();
    lastStatusCommitRef.current = {
      idx: selectedIdx,
      account: config.accountUserId,
      at: performance.now(),
      text: live,
    };
    setStableStatusLine(live);
  }, [config, statuses, selectedIdx]);

  // Sincroniza controles visuais com a engine
  useEffect(() => {
    engineRef.current?.setPaused(paused);
  }, [paused]);
  useEffect(() => {
    engineRef.current?.setAutoRotate(autoRotate);
  }, [autoRotate]);
  useEffect(() => {
    engineRef.current?.setShowNames(showNames);
  }, [showNames]);
  useEffect(() => {
    engineRef.current?.setShowBubbles(showBubbles);
  }, [showBubbles]);
  useEffect(() => {
    engineRef.current?.setUiHidden(uiHidden);
  }, [uiHidden]);

  // Arrastar painéis mantendo sempre dentro do contêiner
  const startPanelDrag = useCallback(
    (
      e: React.PointerEvent,
      current: DragOffset,
      setter: React.Dispatch<React.SetStateAction<DragOffset>>
    ) => {
      if (window.innerWidth <= 900) return;
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const origin = { ...current };
      const maxX = Math.max(120, Math.floor((rootRef.current?.clientWidth || 1000) * 0.45));
      const maxY = Math.max(100, Math.floor((rootRef.current?.clientHeight || 700) * 0.45));

      const onMove = (mv: PointerEvent) => {
        setter(
          clampOffset(
            { x: origin.x + (mv.clientX - startX), y: origin.y + (mv.clientY - startY) },
            maxX,
            maxY
          )
        );
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    },
    []
  );

  const selectedDef = AGENTS_CATALOG[selectedIdx] || AGENTS_CATALOG[0];
  const selectedRuntime = statusByAgentId[selectedDef.agentId];
  const selectedStatusKind = selectedRuntime?.status || "idle";
  const selectedStatusPalette = AGENT_STATUS_COLORS[selectedStatusKind];
  const selectedSector =
    config.agentSectors[selectedDef.role] ||
    config.agentSectors[selectedDef.legacyRoleKey] ||
    selectedDef.sector;

  const activeCountSummary = useMemo(() => {
    const counts = { working: 0, waiting: 0, alert: 0, offline: 0 };
    for (const s of statuses) {
      if (s.status === "working" || s.status === "done") counts.working++;
      else if (s.status === "waiting" || s.status === "idle") counts.waiting++;
      else if (s.status === "blocked" || s.status === "error") counts.alert++;
      else if (s.status === "offline") counts.offline++;
    }
    return counts;
  }, [statuses]);

  if (webglError) {
    return (
      <>
        <OfficeFallback2D
          reason={webglError}
          config={config}
          statuses={statuses}
          badgeLabel={badgeLabel}
          selectedIdx={selectedIdx}
          onSelectAgent={setSelectedIdx}
          onOpenRules={() => setRulesOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <OfficeRulesModal
          open={rulesOpen}
          onClose={() => setRulesOpen(false)}
          config={config}
          badgeLabel={badgeLabel}
          onOpenSettings={() => setSettingsOpen(true)}
        />
        <OfficeSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          config={config}
          statuses={statuses}
          onSaveConfig={updateConfig}
          onResetConfig={resetAccountConfig}
        />
      </>
    );
  }

  return (
    <div
      ref={rootRef}
      className="relative h-full w-full overflow-hidden bg-[#0b1220] text-slate-100 select-none"
    >
      {/* Palco 3D nativo */}
      <div
        ref={canvasMountRef}
        className="absolute inset-0 h-full w-full"
        aria-label="Escritório 3D dos Agentes de Licitações"
      />

      {/* Camada de placas 2D e balões de fala projetados */}
      <div
        ref={labelsMountRef}
        className="pointer-events-none absolute inset-0 overflow-hidden"
      />

      {/* Botão flutuante sempre visível quando a interface estiver oculta */}
      {uiHidden && (
        <div className="absolute right-4 top-4 z-30">
          <button
            type="button"
            onClick={() => setUiHidden(false)}
            className="inline-flex items-center gap-2 rounded-xl border border-emerald-400/50 bg-slate-900 px-3.5 py-2 text-xs font-bold text-white shadow-xl hover:bg-slate-800 cursor-pointer"
          >
            <Eye className="size-4 text-emerald-400" />
            Mostrar interface (H)
          </button>
        </div>
      )}

      {/* HUD principal */}
      {!uiHidden && (
        <>
          {/* Topo esquerdo: Identidade da conta conectada (sem seletor de empresa) */}
          <div
            className="absolute left-3 top-3 z-20 w-[min(370px,calc(100vw-24px))] rounded-2xl border border-slate-700/80 bg-[#0d1628]/95 shadow-2xl"
            style={{ transform: `translate(${brandOffset.x}px, ${brandOffset.y}px)` }}
          >
            <div
              onPointerDown={(e) => startPanelDrag(e, brandOffset, setBrandOffset)}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 cursor-grab active:cursor-grabbing border-b border-slate-800/80"
            >
              <div className="flex items-center gap-2 min-w-0">
                <GripHorizontal className="size-3.5 text-slate-500 shrink-0 hidden md:block" />
                {config.logoUrl ? (
                  <img
                    src={config.logoUrl}
                    alt={config.legalName}
                    className="size-6 rounded object-contain bg-white/90 p-0.5 shrink-0"
                  />
                ) : (
                  <span
                    className="inline-block size-3 rounded-full shrink-0"
                    style={{ backgroundColor: config.accent }}
                  />
                )}
                <div className="min-w-0">
                  <div className="truncate text-xs font-extrabold text-white" title={config.legalName}>
                    {config.legalName}
                  </div>
                  <div className="truncate text-[10px] text-slate-400">
                    {config.cnpj ? `CNPJ ${config.cnpj}` : "Escritório individual da conta"}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setBrandMin((m) => !m);
                }}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label={brandMin ? "Expandir cabeçalho" : "Minimizar cabeçalho"}
              >
                {brandMin ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
              </button>
            </div>

            {!brandMin && (
              <div className="px-3.5 py-2.5 space-y-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold text-amber-200">
                    {badgeLabel}
                  </span>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      config.brainAuthorization.enabled
                        ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                        : "border-slate-700 bg-slate-800 text-slate-300"
                    }`}
                  >
                    {config.brainAuthorization.enabled
                      ? "Cérebro autorizado (simulação)"
                      : "Cérebro desligado"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-slate-300">
                  <span>17 agentes · 6 salas</span>
                  <span className="text-emerald-300">{activeCountSummary.working} ativos</span>
                  {activeCountSummary.alert > 0 && (
                    <span className="text-rose-300 font-semibold">
                      {activeCountSummary.alert} alerta{activeCountSummary.alert > 1 ? "s" : ""}
                    </span>
                  )}
                  {activeCountSummary.offline > 0 && (
                    <span className="text-slate-400">{activeCountSummary.offline} sem sinal</span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Topo direito: Botões de ação (sem Baixar HTML e sem seletor de empresa) */}
          <div className="absolute right-3 top-3 z-20 flex flex-wrap justify-end gap-1.5 max-w-[calc(100vw-24px)] md:max-w-[52%]">
            <button
              type="button"
              onClick={() => engineRef.current?.callMeeting()}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold shadow-lg transition-colors cursor-pointer ${
                meetingActive
                  ? "border-amber-400 bg-amber-500 text-slate-950"
                  : "border-emerald-500/60 bg-emerald-600 text-white hover:bg-emerald-500"
              }`}
            >
              <Users className="size-3.5" />
              {meetingActive ? "Em reunião" : "Reunião agora"}
            </button>

            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0d1628]/95 px-3 py-2 text-xs font-semibold text-slate-100 shadow-lg hover:bg-slate-800 cursor-pointer"
            >
              <BookOpen className="size-3.5 text-sky-400" />
              <span className="hidden sm:inline">Mural de regras</span>
              <span className="sm:hidden">Regras</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0d1628]/95 px-3 py-2 text-xs font-semibold text-slate-100 shadow-lg hover:bg-slate-800 cursor-pointer"
            >
              <Settings2 className="size-3.5 text-amber-400" />
              <span className="hidden sm:inline">Configurações</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0d1628]/95 px-2.5 py-2 text-xs font-semibold text-slate-100 shadow-lg hover:bg-slate-800 cursor-pointer"
              title="Tela cheia (F)"
              aria-label="Alternar tela cheia"
            >
              {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>

            <button
              type="button"
              onClick={() => setUiHidden(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-[#0d1628]/95 px-2.5 py-2 text-xs font-semibold text-slate-100 shadow-lg hover:bg-slate-800 cursor-pointer"
              title="Ocultar interface (H)"
              aria-label="Ocultar interface"
            >
              <EyeOff className="size-3.5" />
            </button>
          </div>

          {/* Direita: Painel de Detalhes do Funcionário */}
          <div
            className="absolute right-3 top-16 z-20 w-[min(340px,calc(100vw-24px))] rounded-2xl border border-slate-700/80 bg-[#0d1628]/95 shadow-2xl"
            style={{ transform: `translate(${detailsOffset.x}px, ${detailsOffset.y}px)` }}
          >
            <div
              onPointerDown={(e) => startPanelDrag(e, detailsOffset, setDetailsOffset)}
              className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800/80 cursor-grab active:cursor-grabbing"
            >
              <div className="flex items-center gap-2 min-w-0">
                <GripHorizontal className="size-3.5 text-slate-500 shrink-0 hidden md:block" />
                <span className="truncate text-xs font-bold text-slate-100">
                  {detailsMin ? selectedDef.shortLabel : "Detalhes do Agente"}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    engineRef.current?.selectAgent(selectedIdx, true);
                  }}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-amber-300 cursor-pointer"
                  title="Focar câmera neste agente"
                  aria-label="Focar câmera neste agente"
                >
                  <Crosshair className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDetailsMin((m) => !m);
                  }}
                  className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                  aria-label={detailsMin ? "Expandir detalhes" : "Minimizar detalhes"}
                >
                  {detailsMin ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
                </button>
              </div>
            </div>

            {!detailsMin && (
              <div className="max-h-[calc(100dvh-230px)] overflow-y-auto p-3.5 space-y-3 text-xs">
                {/* Seletor dos 17 funcionários */}
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Selecionar funcionário (17 cargos)
                  </label>
                  <select
                    value={selectedIdx}
                    onChange={(e) => {
                      const idx = Number(e.target.value);
                      engineRef.current?.selectAgent(idx, true);
                    }}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-semibold text-slate-100 focus:border-emerald-500 focus:outline-none"
                  >
                    {AGENTS_CATALOG.map((a) => (
                      <option key={a.agentId} value={a.idx}>
                        {a.role} — {a.sector}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Cargo, setor e status explícito */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                      {selectedSector}
                    </span>
                    <span
                      className="rounded-md px-2 py-0.5 text-[10px] font-bold"
                      style={{
                        color: selectedStatusPalette.css,
                        backgroundColor: selectedStatusPalette.bg,
                        border: `1px solid ${selectedStatusPalette.border}`,
                      }}
                    >
                      {AGENT_STATUS_LABELS[selectedStatusKind]}
                    </span>
                  </div>
                  <div className="text-sm font-extrabold text-white leading-snug break-words">
                    {selectedDef.role}
                  </div>
                  <div className="text-[11px] text-slate-300 leading-relaxed break-words">
                    {stableStatusLine || AGENT_STATUS_LABELS[selectedStatusKind]}
                  </div>
                </div>

                {/* Disputa e progresso (quando informados) */}
                {(selectedRuntime?.dispute_label || typeof selectedRuntime?.progress === "number") && (
                  <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2.5 space-y-1.5">
                    {selectedRuntime.dispute_label && (
                      <div className="text-[11px] text-amber-200 font-semibold break-words">
                        Disputa: {selectedRuntime.dispute_label}
                      </div>
                    )}
                    {typeof selectedRuntime.progress === "number" && (
                      <div>
                        <div className="flex justify-between text-[10px] text-slate-400 mb-1">
                          <span>Progresso</span>
                          <span className="font-bold text-slate-200">{selectedRuntime.progress}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all"
                            style={{
                              width: `${selectedRuntime.progress}%`,
                              backgroundColor: selectedStatusPalette.css,
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Alerta de bloqueio/erro ou último resultado */}
                {selectedRuntime?.block_reason &&
                  (selectedStatusKind === "blocked" || selectedStatusKind === "error") && (
                    <div className="rounded-lg border border-rose-500/45 bg-rose-500/15 p-2.5 text-[11px] text-rose-200 break-words">
                      <strong className="block text-[10px] uppercase tracking-wider text-rose-300 mb-0.5">
                        Motivo do bloqueio / erro
                      </strong>
                      {selectedRuntime.block_reason}
                    </div>
                  )}

                {selectedRuntime?.last_result && (
                  <div className="rounded-lg border border-sky-500/35 bg-sky-500/10 p-2.5 text-[11px] text-sky-100 break-words">
                    <strong className="block text-[10px] uppercase tracking-wider text-sky-300 mb-0.5">
                      Último resultado
                    </strong>
                    {selectedRuntime.last_result}
                  </div>
                )}

                {/* Função, tarefa atual, entrega e cobrança */}
                <dl className="space-y-2 border-t border-slate-800 pt-2.5 text-[11px]">
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Função
                    </dt>
                    <dd className="text-slate-200 leading-relaxed mt-0.5 break-words">
                      {selectedDef.mission}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      Tarefa atual
                    </dt>
                    <dd className="text-slate-100 leading-relaxed mt-0.5 break-words">
                      {selectedRuntime?.current_task || selectedDef.defaultTask}
                    </dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                      <dt className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                        Entrega
                      </dt>
                      <dd className="text-slate-200 mt-0.5 leading-snug break-words">
                        {selectedDef.delivery}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-2">
                      <dt className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400">
                        Quem cobra
                      </dt>
                      <dd className="text-slate-200 mt-0.5 leading-snug break-words">
                        {selectedDef.chargedBy}
                      </dd>
                    </div>
                  </div>
                </dl>

                {/* Ajuda curta de câmera */}
                <div className="rounded-lg border border-slate-800/80 bg-slate-950/50 px-2.5 py-2 text-[10px] text-slate-400 leading-relaxed">
                  Arraste para girar · Botão direito/2 dedos para mover · Roda/pinça para zoom · Clique em um agente para inspecionar · Duplo clique para focar · Teclas WASD, Q/E, 0 (geral), H (UI).
                </div>
              </div>
            )}
          </div>

          {/* Esquerda inferior (acima da barra de salas): Registro de atividades */}
          <div className="hidden md:block absolute left-3 bottom-16 z-20 w-[330px] rounded-2xl border border-slate-700/80 bg-[#0d1628]/95 shadow-2xl">
            <div className="flex items-center justify-between px-3.5 py-2 border-b border-slate-800/80">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                Movimentação da Equipe
              </span>
              <button
                type="button"
                onClick={() => setLogMin((m) => !m)}
                className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label={logMin ? "Expandir registro" : "Minimizar registro"}
              >
                {logMin ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
              </button>
            </div>
            {!logMin && (
              <div className="max-h-36 overflow-y-auto px-3.5 py-2 space-y-1.5 text-[11px]">
                {logs.length === 0 ? (
                  <p className="text-slate-400">Aguardando próxima movimentação...</p>
                ) : (
                  logs.map((entry) => (
                    <div key={entry.id} className="leading-snug text-slate-300 break-words">
                      <span className="font-mono text-[10px] text-slate-500 mr-1.5">
                        {entry.time}
                      </span>
                      {entry.text}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>

          {/* Barra inferior: 6 Salas + Visão geral + Controles de exibição */}
          <div className="absolute inset-x-3 bottom-3 z-20 flex justify-center pointer-events-none">
            <div className="pointer-events-auto max-w-full rounded-2xl border border-slate-700/80 bg-[#0d1628]/95 px-2.5 py-2 shadow-2xl">
              <div className="flex flex-wrap items-center justify-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRoomsMin((m) => !m)}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-slate-800 cursor-pointer"
                  title={roomsMin ? "Expandir barra de salas" : "Recolher barra de salas"}
                >
                  {roomsMin ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  {roomsMin && <span>Salas</span>}
                </button>

                {!roomsMin && (
                  <>
                    {OFFICE_ROOM_ORDER.map((roomId) => {
                      const room = OFFICE_ROOMS[roomId];
                      const active = activeRoom === roomId;
                      return (
                        <button
                          key={roomId}
                          type="button"
                          onClick={() => engineRef.current?.flyToRoom(roomId)}
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors cursor-pointer ${
                            active
                              ? "bg-emerald-600 text-white"
                              : "border border-slate-800 bg-slate-900 text-slate-200 hover:bg-slate-800"
                          }`}
                        >
                          {room.name}
                        </button>
                      );
                    })}

                    <span className="mx-1 h-4 w-px bg-slate-700 hidden sm:inline-block" />

                    <button
                      type="button"
                      onClick={() => setAutoRotate((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        autoRotate
                          ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                          : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                      title="Girar câmera suavemente"
                    >
                      <RotateCw className="size-3" />
                      <span className="hidden lg:inline">Girar</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setPaused((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        paused
                          ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                          : "border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800"
                      }`}
                      title={paused ? "Retomar equipe" : "Pausar equipe"}
                    >
                      {paused ? <Play className="size-3" /> : <Pause className="size-3" />}
                      <span className="hidden lg:inline">{paused ? "Retomar" : "Pausar"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowNames((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        showNames
                          ? "border-sky-500/50 bg-sky-500/15 text-sky-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800"
                      }`}
                      title="Mostrar ou ocultar nomes dos cargos"
                    >
                      <Tag className="size-3" />
                      <span className="hidden sm:inline">Nomes</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowBubbles((v) => !v)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold cursor-pointer ${
                        showBubbles
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-200"
                          : "border-slate-800 bg-slate-900 text-slate-400 hover:bg-slate-800"
                      }`}
                      title="Mostrar ou ocultar balões de fala"
                    >
                      <MessageSquareText className="size-3" />
                      <span className="hidden sm:inline">Balões</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Toast discreto */}
      {toast && (
        <div
          role="status"
          className="pointer-events-none absolute left-1/2 top-16 z-30 -translate-x-1/2 rounded-xl border border-emerald-500/50 bg-slate-900 px-4 py-2 text-xs font-semibold text-emerald-200 shadow-2xl max-w-[90vw] text-center"
        >
          {toast}
        </div>
      )}

      {/* Modais da conta */}
      <OfficeRulesModal
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        config={config}
        badgeLabel={badgeLabel}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      <OfficeSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={config}
        statuses={statuses}
        onSaveConfig={updateConfig}
        onResetConfig={resetAccountConfig}
      />
    </div>
  );
}

export default function AgentsOfficeTab({
  accountUserId,
  companyData,
  companyProfileReady = true,
  onSyncCompanyIdentity,
}: AgentsOfficeTabProps) {
  return (
    <AgentStatusProvider
      accountUserId={accountUserId}
      companyData={companyData}
      companyProfileReady={companyProfileReady}
      onSyncCompanyIdentity={onSyncCompanyIdentity}
    >
      <AgentsOfficeCanvasShell />
    </AgentStatusProvider>
  );
}
