import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronUp,
  Clock,
  Eye,
  EyeOff,
  ListTodo,
  Maximize2,
  MessageSquare,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ScrollText,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Users,
  WifiOff,
} from "lucide-react";
import {
  AGENT_STATUS_COLORS,
  AGENT_STATUS_LABELS,
  AGENTS_CATALOG,
  BRAIN_STATE_LABELS,
  OFFICE_ROOM_ORDER,
  OFFICE_ROOMS,
  OfficeRoomId,
} from "../office/types";
import { AgentStatusProvider, useAgentStatus } from "../office/officeConfigStore";
import { isWebGLAvailable, OfficeSceneEngine } from "../office/OfficeSceneEngine";
import { OfficeRulesModal } from "./office/OfficeRulesModal";
import { OfficeSettingsModal } from "./office/OfficeSettingsModal";
import { OfficeTasksDrawer } from "./office/OfficeTasksDrawer";
import { OfficeFallback2D } from "./office/OfficeFallback2D";

export interface AgentsOfficeTabProps {
  accountUserId: string;
  onNavigateToCompanyDocs?: () => void;
}

function formatHeartbeatTime(iso: string | null | undefined): string {
  if (!iso) return "Sem sinal recente";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Sem sinal recente";
  return d.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function formatEventTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

interface InnerProps {
  onNavigateToCompanyDocs?: () => void;
}

const AgentsOfficeInner: React.FC<InnerProps> = ({ onNavigateToCompanyDocs }) => {
  const {
    accountUserId,
    loading,
    hasLoadedOnce,
    networkError,
    realtimeStatus,
    brainState,
    brainAuthorized,
    brainAuthRow,
    config,
    statuses,
    statusByKey,
    tasks,
    events,
    refreshNow,
    createTask,
    cancelTask,
    saveOfficeConfig,
    resetOfficeConfig,
  } = useAgentStatus();

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const labelsHostRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<OfficeSceneEngine | null>(null);

  const [webglSupported] = useState<boolean>(() => isWebGLAvailable());
  const [contextLost, setContextLost] = useState(false);

  const [selectedIdx, setSelectedIdx] = useState(0);
  const [currentRoom, setCurrentRoom] = useState<OfficeRoomId>("all");
  const [paused, setPaused] = useState(false);
  const [autoRotate, setAutoRotate] = useState(false);
  const [showNames, setShowNames] = useState(true);
  const [showBubbles, setShowBubbles] = useState(true);
  const [uiHidden, setUiHidden] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Responsividade: detecta tela estreita para impedir sobreposição de painéis
  const [isNarrow, setIsNarrow] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 960 : false
  );
  const [brandMin, setBrandMin] = useState(false);
  const [detailsMin, setDetailsMin] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.innerWidth <= 960 : false
  );
  const [roomsMin, setRoomsMin] = useState(false);

  const [tasksOpen, setTasksOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [meetingActive, setMeetingActive] = useState(false);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Monitora largura do container para adaptar painéis em telas estreitas/móveis
  useEffect(() => {
    const el = rootRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? window.innerWidth;
      const narrow = w <= 960;
      setIsNarrow(narrow);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Sincroniza estado de fullscreen real
  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      el.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }, []);

  const toggleUiHidden = useCallback(() => {
    setUiHidden((prev) => {
      const next = !prev;
      engineRef.current?.setUiHidden(next);
      return next;
    });
  }, []);

  // Refs com estado inicial para montar o motor Three.js uma vez por conta
  const initialConfigRef = useRef(config);
  const initialStatusesRef = useRef(statuses);
  const initialBrainStateRef = useRef(brainState);
  initialConfigRef.current = config;
  initialStatusesRef.current = statuses;
  initialBrainStateRef.current = brainState;

  // Monta e desmonta o motor 3D de forma limpa ao trocar de conta
  useEffect(() => {
    if (!webglSupported) return;
    const container = canvasHostRef.current;
    const labels = labelsHostRef.current;
    if (!container || !labels) return;

    const engine = new OfficeSceneEngine({
      container,
      labelsContainer: labels,
      config: initialConfigRef.current,
      statuses: initialStatusesRef.current,
      brainState: initialBrainStateRef.current,
      callbacks: {
        onSelectAgent: (idx) => {
          setSelectedIdx(idx);
          if (window.innerWidth > 960) {
            setDetailsMin(false);
          }
        },
        onToast: (msg) => showToast(msg),
        onMeetingChanged: (active) => setMeetingActive(active),
        onRoomChange: (room) => setCurrentRoom(room),
        onContextLost: (lost) => setContextLost(lost),
        onToggleUiShortcut: () => toggleUiHidden(),
        onToggleFullscreenShortcut: () => toggleFullscreen(),
      },
    });
    engineRef.current = engine;

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, [accountUserId, webglSupported, showToast, toggleFullscreen, toggleUiHidden]);

  // Propaga atualizações reais do Supabase/Realtime para o motor 3D sem recriar cena
  useEffect(() => {
    engineRef.current?.syncFromSupabase(config, statuses, brainState);
  }, [config, statuses, brainState]);

  // Contadores exatos calculados diretamente sobre os 17 agentes exibidos
  const counters = useMemo(() => {
    const totalAgents = AGENTS_CATALOG.length;
    let workingNow = 0;
    let queuedCount = 0;
    let alertCount = 0;
    for (const st of statuses) {
      if (st.status === "working") workingNow++;
      else if (st.status === "queued") queuedCount++;
      else if (st.status === "blocked" || st.status === "failed") alertCount++;
    }
    return { totalAgents, workingNow, queuedCount, alertCount };
  }, [statuses]);

  const activeTasksCount = useMemo(
    () => tasks.filter((t) => t.status === "queued" || t.status === "running").length,
    [tasks]
  );

  const selectedDef = AGENTS_CATALOG[selectedIdx] || AGENTS_CATALOG[0];
  const selectedStatus = statusByKey[selectedDef.agentKey];
  const selectedAgentEvents = useMemo(
    () => events.filter((e) => e.agent_key === selectedDef.agentKey).slice(0, 6),
    [events, selectedDef.agentKey]
  );

  const handleSelectAgent = (idx: number, focusCamera = false) => {
    setSelectedIdx(idx);
    engineRef.current?.selectAgent(idx, focusCamera);
  };

  const handleFlyToRoom = (roomId: OfficeRoomId) => {
    setCurrentRoom(roomId);
    engineRef.current?.flyToRoom(roomId);
  };

  const handleCallMeeting = () => {
    if (brainState !== "connected") {
      showToast(
        brainState === "disabled"
          ? "Reunião bloqueada: cérebro desligado nesta conta."
          : "Reunião bloqueada: sem sinal recente do cérebro."
      );
      return;
    }
    const ok = engineRef.current?.callMeeting();
    if (!ok) {
      showToast("Não foi possível iniciar reunião agora.");
    }
  };

  const handleTogglePause = () => {
    setPaused((prev) => {
      const next = !prev;
      engineRef.current?.setPaused(next);
      return next;
    });
  };

  const handleToggleAutoRotate = () => {
    setAutoRotate((prev) => {
      const next = !prev;
      engineRef.current?.setAutoRotate(next);
      return next;
    });
  };

  const handleToggleNames = () => {
    setShowNames((prev) => {
      const next = !prev;
      engineRef.current?.setShowNames(next);
      return next;
    });
  };

  const handleToggleBubbles = () => {
    setShowBubbles((prev) => {
      const next = !prev;
      engineRef.current?.setShowBubbles(next);
      return next;
    });
  };

  // Cor e estilo do selo do cérebro
  const brainBadgeStyle =
    brainState === "connected"
      ? "border-emerald-400/45 bg-emerald-500/15 text-emerald-200"
      : brainState === "no_signal"
      ? "border-amber-400/45 bg-amber-500/15 text-amber-200"
      : "border-slate-400/35 bg-slate-700/40 text-slate-200";

  // Fallback 2D caso WebGL indisponível ou perdido
  if (!webglSupported || contextLost) {
    return (
      <div
        ref={rootRef}
        className="relative h-[calc(100dvh-120px)] min-h-[560px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0b1322]"
      >
        <OfficeFallback2D
          reason={
            contextLost
              ? "O contexto WebGL foi interrompido pelo navegador. Exibindo o painel operacional 2D em tempo real."
              : "WebGL indisponível neste navegador. Exibindo o painel operacional 2D em tempo real."
          }
          config={config}
          brainState={brainState}
          statusByKey={statusByKey}
          events={events}
          selectedIdx={selectedIdx}
          activeTasksCount={activeTasksCount}
          networkError={networkError}
          onSelectAgent={(idx) => setSelectedIdx(idx)}
          onOpenTasks={() => setTasksOpen(true)}
          onOpenRules={() => setRulesOpen(true)}
          onOpenSettings={() => setSettingsOpen(true)}
          onRetryNetwork={() => void refreshNow()}
          onNavigateToCompanyDocs={onNavigateToCompanyDocs}
        />

        <OfficeTasksDrawer
          open={tasksOpen}
          onClose={() => setTasksOpen(false)}
          brainState={brainState}
          brainAuthorized={brainAuthorized}
          tasks={tasks}
          loading={loading}
          onRefresh={refreshNow}
          onCreateTask={createTask}
          onCancelTask={cancelTask}
        />
        <OfficeRulesModal
          open={rulesOpen}
          onClose={() => setRulesOpen(false)}
          config={config}
          brainState={brainState}
          brainAuthRow={brainAuthRow}
          onNavigateToCompanyDocs={onNavigateToCompanyDocs}
        />
        <OfficeSettingsModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          config={config}
          onSave={saveOfficeConfig}
          onReset={resetOfficeConfig}
          onNavigateToCompanyDocs={onNavigateToCompanyDocs}
        />
      </div>
    );
  }

  const selStatusColor =
    AGENT_STATUS_COLORS[selectedStatus?.status || "offline"] || AGENT_STATUS_COLORS.offline;

  return (
    <div
      ref={rootRef}
      className="relative h-[calc(100dvh-116px)] min-h-[580px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#0b1322] select-none"
    >
      {/* Palco 3D Three.js */}
      <div ref={canvasHostRef} className="absolute inset-0 h-full w-full" />
      <div
        ref={labelsHostRef}
        className="pointer-events-none absolute inset-0 overflow-hidden z-10"
      />

      {/* Botão flutuante quando a interface está oculta */}
      {uiHidden && (
        <div className="absolute right-3 top-3 z-30">
          <button
            type="button"
            onClick={toggleUiHidden}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/20 bg-[#0b1322]/95 px-3 py-1.5 text-xs font-semibold text-white shadow-lg hover:bg-[#132038]"
          >
            <Eye className="size-3.5" />
            Mostrar interface (H)
          </button>
        </div>
      )}

      {/* HUD Superior — flex estruturado sem colisões em telas estreitas */}
      {!uiHidden && (
        <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-col gap-2 lg:flex-row lg:items-start lg:justify-between">
          {/* Cartão da Conta / Empresa + Estado do Cérebro + Contadores exatos */}
          <div className="pointer-events-auto w-full max-w-full rounded-xl border border-white/15 bg-[#0b1322]/95 px-3.5 py-2.5 text-slate-100 shadow-xl lg:max-w-[460px]">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-sm"
                    style={{ backgroundColor: config.accent }}
                    aria-hidden="true"
                  />
                  <h1 className="truncate text-xs sm:text-sm font-bold text-white">
                    {config.hasRegisteredLegalName
                      ? config.legalName
                      : "Escritório dos Agentes"}
                  </h1>
                </div>
                {!brandMin && (
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-300">
                    {config.hasRegisteredCnpj ? (
                      <span className="font-mono text-[10px] text-slate-400">
                        CNPJ {config.cnpj}
                      </span>
                    ) : null}
                    <span>
                      <strong className="text-white">{counters.totalAgents} agentes</strong> ·{" "}
                      <strong className="text-emerald-300">
                        {counters.workingNow} trabalhando agora
                      </strong>
                      {counters.queuedCount > 0 ? ` · ${counters.queuedCount} na fila` : ""}
                      {counters.alertCount > 0 ? (
                        <span className="text-red-300"> · {counters.alertCount} em alerta</span>
                      ) : null}
                    </span>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setBrandMin((v) => !v)}
                title={brandMin ? "Expandir cabeçalho" : "Minimizar cabeçalho"}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                {brandMin ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
              </button>
            </div>

            {!brandMin && (
              <div className="mt-2 space-y-1.5">
                {/* Selo real de estado do cérebro */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${brainBadgeStyle}`}
                  >
                    {brainState === "connected" ? (
                      <ShieldCheck className="size-3.5 shrink-0" />
                    ) : brainState === "no_signal" ? (
                      <WifiOff className="size-3.5 shrink-0" />
                    ) : (
                      <ShieldAlert className="size-3.5 shrink-0" />
                    )}
                    {BRAIN_STATE_LABELS[brainState]}
                  </span>

                  {loading && !hasLoadedOnce && (
                    <span className="text-[10px] text-slate-400">Sincronizando conta...</span>
                  )}

                  {realtimeStatus === "error" && (
                    <button
                      type="button"
                      onClick={() => void refreshNow()}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/25"
                    >
                      <RefreshCw className="size-3" />
                      Reconectar
                    </button>
                  )}
                </div>

                {/* Orientação quando dados_empresa ainda não tem razão social ou CNPJ */}
                {hasLoadedOnce && (!config.hasRegisteredLegalName || !config.hasRegisteredCnpj) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-400/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-100">
                    <span className="inline-flex items-center gap-1.5">
                      <Building2 className="size-3.5 shrink-0 text-amber-300" />
                      Cadastre Razão Social e CNPJ em Certidões &amp; Habilitação.
                    </span>
                    {onNavigateToCompanyDocs && (
                      <button
                        type="button"
                        onClick={onNavigateToCompanyDocs}
                        className="font-bold text-amber-200 underline hover:text-white"
                      >
                        Cadastrar
                      </button>
                    )}
                  </div>
                )}

                {/* Banner de erro de rede sem apagar a cena */}
                {networkError && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-400/40 bg-red-500/15 px-2.5 py-1.5 text-[11px] text-red-100">
                    <span className="inline-flex items-center gap-1.5 min-w-0">
                      <AlertTriangle className="size-3.5 shrink-0 text-red-300" />
                      <span className="truncate">{networkError}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshNow()}
                      className="inline-flex shrink-0 items-center gap-1 rounded border border-red-300/40 bg-red-500/20 px-2 py-0.5 text-[10px] font-bold hover:bg-red-500/30"
                    >
                      <RefreshCw className="size-3" />
                      Tentar novamente
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Barra superior de ações */}
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-white/15 bg-[#0b1322]/95 p-1.5 shadow-xl">
            <button
              type="button"
              onClick={() => setTasksOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
            >
              <ListTodo className="size-3.5" />
              <span>Fila de tarefas</span>
              {activeTasksCount > 0 && (
                <span className="rounded bg-emerald-400/25 px-1.5 py-0.2 text-[10px] font-bold text-emerald-100">
                  {activeTasksCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleCallMeeting}
              disabled={brainState !== "connected"}
              title={
                brainState === "connected"
                  ? "Chamar representantes para a mesa de reunião"
                  : "Disponível somente quando o cérebro estiver conectado"
              }
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                brainState === "connected"
                  ? meetingActive
                    ? "border-amber-400/50 bg-amber-500/20 text-amber-200"
                    : "border-white/15 bg-white/5 text-slate-100 hover:bg-white/10"
                  : "cursor-not-allowed border-white/10 bg-white/[0.03] text-slate-500"
              }`}
            >
              <Users className="size-3.5" />
              <span>{meetingActive ? "Em reunião" : "Reunião agora"}</span>
            </button>

            <button
              type="button"
              onClick={() => setRulesOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              <ScrollText className="size-3.5" />
              <span className="hidden sm:inline">Mural</span>
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10"
            >
              <Settings className="size-3.5" />
              <span className="hidden sm:inline">Configurações</span>
            </button>

            <button
              type="button"
              onClick={toggleFullscreen}
              title="Tela cheia (F)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
            >
              {isFullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </button>

            <button
              type="button"
              onClick={toggleUiHidden}
              title="Ocultar interface (H)"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
            >
              <EyeOff className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Painel Detalhes do Funcionário — posicionamento responsivo anti-sobreposição */}
      {!uiHidden && (
        <aside
          aria-label="Detalhes do agente selecionado"
          className={`pointer-events-auto absolute z-20 flex flex-col overflow-hidden rounded-xl border border-white/15 bg-[#0b1322]/95 text-slate-100 shadow-2xl ${
            isNarrow
              ? detailsMin
                ? "right-3 bottom-16 w-auto max-w-[calc(100%-24px)]"
                : "inset-x-3 bottom-16 max-h-[42%]"
              : detailsMin
              ? "right-3 top-[74px] w-[260px]"
              : "right-3 top-[74px] w-[336px] max-h-[calc(100%-156px)]"
          }`}
        >
          {/* Cabeçalho do painel do funcionário */}
          <div className="flex items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
            <div className="min-w-0 flex items-center gap-2">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: selStatusColor.css }}
              />
              <span className="truncate text-xs font-bold text-white">
                {detailsMin
                  ? selectedStatus?.agent_name || selectedDef.shortLabel
                  : "Detalhes do agente"}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setDetailsMin((v) => !v)}
              title={detailsMin ? "Expandir detalhes do agente" : "Minimizar detalhes do agente"}
              className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              {detailsMin ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
          </div>

          {!detailsMin && (
            <div className="flex-1 overflow-y-auto px-3 py-2.5 space-y-2.5 text-xs">
              {/* Seletor dos 17 agentes */}
              <div>
                <select
                  aria-label="Selecionar cargo do escritório"
                  value={selectedIdx}
                  onChange={(e) => handleSelectAgent(Number(e.target.value), true)}
                  className="w-full rounded-lg border border-white/15 bg-[#080f1d] px-2.5 py-1.5 text-xs font-semibold text-white focus:border-emerald-400/60 focus:outline-none"
                >
                  {AGENTS_CATALOG.map((ag) => {
                    const st = statusByKey[ag.agentKey]?.status || "offline";
                    return (
                      <option key={ag.agentKey} value={ag.idx}>
                        {ag.role} — {AGENT_STATUS_LABELS[st]}
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Nome, cargo, setor, status e último sinal */}
              <div className="space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-white leading-tight">
                      {selectedStatus?.agent_name || selectedDef.role}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {selectedStatus?.role_name || selectedDef.role} · {selectedDef.sector}
                    </div>
                  </div>
                  <span
                    className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold"
                    style={{
                      color: selStatusColor.css,
                      backgroundColor: selStatusColor.bg,
                      border: `1px solid ${selStatusColor.border}`,
                    }}
                  >
                    {AGENT_STATUS_LABELS[selectedStatus?.status || "offline"]}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                  <Clock className="size-3 shrink-0" />
                  <span>Último sinal: {formatHeartbeatTime(selectedStatus?.last_seen_at)}</span>
                </div>
              </div>

              {/* Tarefa atual e progresso real */}
              <div className="rounded-lg border border-white/10 bg-[#101a2d] p-2.5 space-y-1.5">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Atividade atual
                </div>
                {brainState === "disabled" ? (
                  <p className="text-[11px] text-slate-300">
                    Cérebro desligado nesta conta — aguardando autorização para operar.
                  </p>
                ) : selectedStatus?.status === "offline" ? (
                  <p className="text-[11px] text-slate-400">
                    Sem sinal recente deste agente nos últimos 2 minutos.
                  </p>
                ) : (
                  <>
                    {selectedStatus?.task_title && (
                      <div className="font-semibold text-white break-words">
                        {selectedStatus.task_title}
                      </div>
                    )}
                    {selectedStatus?.message ? (
                      <p className="text-[11px] leading-relaxed text-slate-200 break-words">
                        {selectedStatus.message}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-400">
                        Nenhuma mensagem de execução registrada no momento.
                      </p>
                    )}

                    {selectedStatus?.progress !== null && selectedStatus?.progress !== undefined && (
                      <div className="space-y-1 pt-0.5">
                        <div className="flex justify-between text-[10px] text-slate-300">
                          <span>Progresso</span>
                          <span className="font-mono font-bold">{selectedStatus.progress}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-emerald-400 transition-all"
                            style={{ width: `${selectedStatus.progress}%` }}
                          />
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Motivo de bloqueio ou erro */}
              {selectedStatus?.block_reason && (
                <div className="rounded-lg border border-red-400/35 bg-red-500/10 px-2.5 py-2 text-[11px] text-red-200 break-words">
                  <strong className="text-red-300">Motivo / Alerta: </strong>
                  {selectedStatus.block_reason}
                </div>
              )}

              {/* Último resultado */}
              {selectedStatus?.last_result && (
                <div className="rounded-lg border border-sky-400/30 bg-sky-500/10 px-2.5 py-2 text-[11px] text-sky-100 break-words">
                  <strong className="text-sky-300">Último resultado: </strong>
                  {selectedStatus.last_result}
                </div>
              )}

              {/* Missão & Entrega */}
              <div className="space-y-1 rounded-lg border border-white/10 bg-[#080f1d] p-2.5 text-[11px] text-slate-300">
                <div>
                  <span className="font-semibold text-slate-400">Missão: </span>
                  {selectedDef.mission}
                </div>
                <div>
                  <span className="font-semibold text-slate-400">Entrega: </span>
                  {selectedDef.delivery}
                </div>
                <div>
                  <span className="font-semibold text-slate-400">Cobrado por: </span>
                  {selectedDef.chargedBy}
                </div>
              </div>

              {/* Eventos recentes deste agente (`public.agent_events`) */}
              <div className="space-y-1.5 border-t border-white/10 pt-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Eventos recentes deste agente ({selectedAgentEvents.length})
                </div>
                {selectedAgentEvents.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Nenhum evento recente registrado para este cargo.
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {selectedAgentEvents.map((ev) => (
                      <li
                        key={ev.id}
                        className="rounded-lg border border-white/5 bg-[#101a2d] px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span className="font-semibold text-slate-200 truncate">
                            {ev.event_type}
                          </span>
                          <span className="shrink-0 font-mono">{formatEventTime(ev.created_at)}</span>
                        </div>
                        {ev.message && (
                          <p className="mt-0.5 text-slate-300 break-words leading-snug">
                            {ev.message}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Barra inferior de Salas e Controles de Câmera */}
      {!uiHidden && (
        <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex justify-center">
          <div className="pointer-events-auto flex max-w-full items-center gap-1.5 overflow-x-auto rounded-xl border border-white/15 bg-[#0b1322]/95 px-2 py-1.5 shadow-xl">
            <button
              type="button"
              onClick={() => setRoomsMin((v) => !v)}
              title={roomsMin ? "Mostrar barra de salas" : "Minimizar barra de salas"}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              {roomsMin ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>

            {!roomsMin && (
              <>
                <div className="flex items-center gap-1">
                  {OFFICE_ROOM_ORDER.map((roomId) => (
                    <button
                      key={roomId}
                      type="button"
                      onClick={() => handleFlyToRoom(roomId)}
                      className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        currentRoom === roomId
                          ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/45"
                          : "bg-white/5 text-slate-300 border border-transparent hover:bg-white/10 hover:text-white"
                      }`}
                    >
                      {OFFICE_ROOMS[roomId].name}
                    </button>
                  ))}
                </div>

                <div className="mx-1 h-4 w-px shrink-0 bg-white/15" />

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleToggleAutoRotate}
                    title="Girar câmera automaticamente"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      autoRotate
                        ? "border-emerald-400/45 bg-emerald-500/20 text-emerald-200"
                        : "border-white/10 bg-white/5 text-slate-300 hover:text-white"
                    }`}
                  >
                    <RotateCw className="size-3" />
                    <span className="hidden md:inline">Girar</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePause}
                    title={paused ? "Retomar animação" : "Pausar animação"}
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      paused
                        ? "border-amber-400/45 bg-amber-500/20 text-amber-200"
                        : "border-white/10 bg-white/5 text-slate-300 hover:text-white"
                    }`}
                  >
                    {paused ? <Play className="size-3" /> : <Pause className="size-3" />}
                    <span className="hidden md:inline">{paused ? "Retomar" : "Pausar"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleNames}
                    title="Exibir ou ocultar nomes"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      showNames
                        ? "border-white/20 bg-white/10 text-white"
                        : "border-white/10 bg-white/5 text-slate-400"
                    }`}
                  >
                    <Tag className="size-3" />
                    <span className="hidden md:inline">Nomes</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleBubbles}
                    title="Exibir ou ocultar balões de status"
                    className={`inline-flex shrink-0 items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-semibold ${
                      showBubbles
                        ? "border-white/20 bg-white/10 text-white"
                        : "border-white/10 bg-white/5 text-slate-400"
                    }`}
                  >
                    <MessageSquare className="size-3" />
                    <span className="hidden md:inline">Balões</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Toast discreto */}
      {toast && (
        <div className="pointer-events-none absolute left-1/2 top-20 z-30 -translate-x-1/2 rounded-lg border border-white/20 bg-[#0b1322]/95 px-3.5 py-2 text-xs font-semibold text-white shadow-xl">
          {toast}
        </div>
      )}

      {/* Gaveta de Fila de Tarefas + Modais */}
      <OfficeTasksDrawer
        open={tasksOpen}
        onClose={() => setTasksOpen(false)}
        brainState={brainState}
        brainAuthorized={brainAuthorized}
        tasks={tasks}
        loading={loading}
        onRefresh={refreshNow}
        onCreateTask={createTask}
        onCancelTask={cancelTask}
      />

      <OfficeRulesModal
        open={rulesOpen}
        onClose={() => setRulesOpen(false)}
        config={config}
        brainState={brainState}
        brainAuthRow={brainAuthRow}
        onNavigateToCompanyDocs={onNavigateToCompanyDocs}
      />

      <OfficeSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={config}
        onSave={saveOfficeConfig}
        onReset={resetOfficeConfig}
        onNavigateToCompanyDocs={onNavigateToCompanyDocs}
      />
    </div>
  );
};

export const AgentsOfficeTab: React.FC<AgentsOfficeTabProps> = ({
  accountUserId,
  onNavigateToCompanyDocs,
}) => {
  return (
    <AgentStatusProvider accountUserId={accountUserId}>
      <AgentsOfficeInner onNavigateToCompanyDocs={onNavigateToCompanyDocs} />
    </AgentStatusProvider>
  );
};

export default AgentsOfficeTab;
