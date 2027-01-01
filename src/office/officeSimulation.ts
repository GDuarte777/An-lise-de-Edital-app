// ═══════════════════════════════════════════════════════════════════════
// MOTOR DE SIMULAÇÃO DO ESCRITÓRIO — ETAPA 2 (STATUS REAIS + A* SEM COLISÃO)
//
// - Totalmente desacoplado de WebGL/DOM para testes automatizados em Vitest.
// - Sem caminhada aleatória permanente e sem textos de demonstração:
//   * Cérebro desligado / Sem sinal: equipe sentada, zero simulação.
//   * Cérebro conectado:
//     - idle / queued / waiting / blocked / failed / offline: sentado no posto.
//     - completed: conclui e retorna ao posto.
//     - working: trabalha na mesa e só caminha quando tarefa/mensagem/metadata
//       indicar deslocamento coerente (no máximo 1 vez por assinatura, sem loop).
// - Balões usam exclusivamente `agent_status.message` real.
// ═══════════════════════════════════════════════════════════════════════

import {
  AGENTS_CATALOG,
  AGENT_STATUS_LABELS,
  AgentRuntimeStatus,
  BrainConnectionState,
  OfficeAgentDefinition,
  OfficeCompanyConfig,
  OfficeSimulationStats,
  OfficeSnapshot,
  OfficialAgentKey,
} from "./types";

export interface Vec2 {
  x: number;
  z: number;
}

export interface MeetingSpot {
  x: number;
  z: number;
  facing: number;
}

/** 8 cadeiras da sala de reunião com corredor livre atrás de cada uma. */
export const MEETING_SPOTS: MeetingSpot[] = [
  { x: -1.7, z: 3.6, facing: 0 },
  { x: -0.55, z: 3.6, facing: 0 },
  { x: 0.6, z: 3.6, facing: 0 },
  { x: 1.75, z: 3.6, facing: 0 },
  { x: -1.7, z: 6.4, facing: Math.PI },
  { x: 1.75, z: 6.4, facing: Math.PI },
  { x: -2.95, z: 5.0, facing: Math.PI / 2 },
  { x: 2.95, z: 5.0, facing: -Math.PI / 2 },
];

export type AgentPoseMode = "sit" | "meetSit" | "rise" | "enterSeat" | "stand" | "walk";

interface TripStop {
  point: Vec2;
  face: number;
  say?: string;
  standSec?: number;
  key?: string;
  activity?: string;
  finalSeat?: { seat: Vec2; facing: number; modeAfter: "sit" | "meetSit" };
}

interface ActiveTrip {
  kind: "visit" | "spot" | "meeting" | "return";
  stops: TripStop[];
  stopIndex: number;
  phase: "rise" | "go" | "talk" | "return";
  startedAt: number;
  purpose: string;
}

interface AgentLeg {
  type: "exit" | "exitMeeting" | "stop" | "home" | "enterSeat" | "retryHome";
  stop?: TripStop;
  seat?: Vec2;
  facing?: number;
  modeAfter?: "sit" | "meetSit";
}

export interface SimAgent {
  idx: number;
  def: OfficeAgentDefinition;
  agentKey: OfficialAgentKey;
  displayName: string;
  role: string;
  shortLabel: string;
  sector: string;
  seat: Vec2;
  facing: number;
  standPoint: Vec2;
  visitPoint: Vec2;
  pos: Vec2;
  heading: number;
  vel: Vec2;
  cruise: number;
  speedFactor: number;
  mode: AgentPoseMode;
  sit: number;
  path: Vec2[];
  leg: AgentLeg | null;
  trip: ActiveTrip | null;
  timer: number;
  walkPhase: number;
  activity: string;
  speakUntil: number;
  bubbleCooldownUntil: number;
  gesture: number;
  bubbleText: string;
  prevX: number;
  prevZ: number;
  inObstacle: boolean;
  reservations: string[];
  waitTime: number;
  recoveryStage: number;
  progressMark: Vec2 | null;
  progressAt: number;
  riseThen: "stop" | "meetingExit" | null;
  meetingApproach: Vec2 | null;
  replanAfterSidestep: boolean;
  lastMovementSignature: string;
  lastAnnouncedMessage: string;
  runtimeStatus: AgentRuntimeStatus;
}

interface RectObstacle {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
}

interface CircleObstacle {
  cx: number;
  cz: number;
  r: number;
}

type Obstacle = RectObstacle | CircleObstacle;

interface AvoidCircle {
  x: number;
  z: number;
  r: number;
}

interface SpeechQueueItem {
  agent: SimAgent;
  text: string;
  seconds: number;
  priority: number;
  expiresAt: number;
}

interface MeetingState {
  queue: Array<{ idx: number; spot: number; at: number; sent: boolean }>;
  phase: "gather" | "seated" | "return";
  gatherDeadline: number;
  endsAt: number;
  returns: Array<{ idx: number; spot: number; at: number; done: boolean }>;
}

const OFFICE_SPOTS: Record<
  string,
  { id: string; point: Vec2; face: number; standSec: number; purpose: string }
> = {
  printer: {
    id: "printer",
    point: { x: -15.5, z: -1.15 },
    face: -Math.PI / 2,
    standSec: 4.5,
    purpose: "Imprimindo documento da disputa",
  },
  water: {
    id: "water",
    point: { x: 15.7, z: 1.2 },
    face: Math.PI / 2,
    standSec: 4,
    purpose: "Pausa rápida no corredor",
  },
  "board-fluxo": {
    id: "board-fluxo",
    point: { x: -16.7, z: -6 },
    face: -Math.PI / 2,
    standSec: 4.5,
    purpose: "Conferindo o quadro de Captação",
  },
  "board-sessao": {
    id: "board-sessao",
    point: { x: 16.9, z: -7.0 },
    face: Math.PI / 4,
    standSec: 4.5,
    purpose: "Conferindo o quadro da sessão",
  },
  "board-veto": {
    id: "board-veto",
    point: { x: 16.75, z: 6 },
    face: Math.PI / 2,
    standSec: 4.5,
    purpose: "Conferindo o quadro de Auditoria",
  },
  screen: {
    id: "screen",
    point: { x: -4.4, z: 5.0 },
    face: -Math.PI / 2,
    standSec: 4.5,
    purpose: "Conferindo o telão da sala de reunião",
  },
};

/** Palavras-chave que indicam deslocamento coerente para outro cargo ou ponto da sala. */
const COHERENT_AGENT_HINTS: Array<{ key: OfficialAgentKey; patterns: RegExp }> = [
  { key: "chefe", patterns: /\b(chefe|chefia|alinhamento|reuni[aã]o)\b/i },
  { key: "radar", patterns: /\b(radar|varredura|busca)\b/i },
  { key: "triagem", patterns: /\b(triagem|filtro)\b/i },
  { key: "editais", patterns: /\b(edital|editais|termo de refer[eê]ncia)\b/i },
  { key: "dossie_pncp", patterns: /\b(dossi[eê]|pncp)\b/i },
  { key: "cotacao", patterns: /\b(cota[cç][aã]o|cotador)\b/i },
  { key: "viabilidade", patterns: /\b(viabilidade|piso|imposto)\b/i },
  { key: "documentos", patterns: /\b(certid[aã]o|certid[oõ]es|habilita[cç][aã]o|documento)\b/i },
  { key: "propostas", patterns: /\b(proposta|portal|portais)\b/i },
  { key: "lances", patterns: /\b(lance|disputa|sess[aã]o)\b/i },
  { key: "prazos", patterns: /\b(prazo|agenda|alerta)\b/i },
  { key: "pos_vitoria", patterns: /\b(p[oó]s-vit[oó]ria|empenho|contrato)\b/i },
  { key: "mercado", patterns: /\b(concorrente|mercado|nicho)\b/i },
  { key: "horasis_cockpit", patterns: /\b(cockpit|horasis)\b/i },
  { key: "memoria_relatorios", patterns: /\b(mem[oó]ria|relat[oó]rio|hist[oó]rico)\b/i },
  { key: "auditoria", patterns: /\b(auditor|auditoria|cobran[cç]a)\b/i },
  { key: "risco", patterns: /\b(risco|conformidade|veto)\b/i },
];

const MOVEMENT_VERB_PATTERN =
  /\b(levando|entregando|passando|visitando|alinhando|conferindo com|cobrando|indo|reuni[aã]o|imprimindo|quadro|tel[aã]o|ronda)\b/i;

const NAV = { minX: -17.6, maxX: 17.6, minZ: -10.6, maxZ: 10.6, step: 0.5, pad: 0.26 };
const NAV_NX = Math.floor((NAV.maxX - NAV.minX) / NAV.step) + 1;
const NAV_NZ = Math.floor((NAV.maxZ - NAV.minZ) / NAV.step) + 1;

function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function angleDiff(a: number, b: number): number {
  return ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

export interface OfficeSimCallbacks {
  onLog?: (text: string) => void;
  onToast?: (msg: string) => void;
  onMeetingChanged?: (meetingActive: boolean) => void;
}

export class OfficeSimulation {
  config: OfficeCompanyConfig;
  brainState: BrainConnectionState;
  agents: SimAgent[] = [];
  simTime = 0;
  stats: OfficeSimulationStats;
  meeting: MeetingState | null = null;

  private obstacles: Obstacle[] = [];
  private navStatic: Uint8Array;
  private reservations: Record<string, number> = {};
  private speechQueue: SpeechQueueItem[] = [];
  private lastBubbleStart = -10;
  private nextMessageRotation = 6;
  private messageCursor = 0;
  private callbacks: OfficeSimCallbacks;
  private isNarrowViewport = false;

  constructor(
    config: OfficeCompanyConfig,
    statuses: AgentRuntimeStatus[],
    brainState: BrainConnectionState,
    callbacks: OfficeSimCallbacks = {}
  ) {
    this.config = config;
    this.brainState = brainState;
    this.callbacks = callbacks;
    this.stats = this.createEmptyStats();

    const seats = this.resolveAgentSeats(config);
    const statusMap = new Map(statuses.map((s) => [s.agent_key, s]));

    this.agents = AGENTS_CATALOG.map((def, idx) => {
      const seatInfo = seats[idx];
      const sector = config.agentSectors[def.agentKey] || config.agentSectors[def.role] || def.sector;
      const fx = Math.sin(seatInfo.facing);
      const fz = Math.cos(seatInfo.facing);
      const sideX = Math.cos(seatInfo.facing);
      const sideZ = -Math.sin(seatInfo.facing);
      const runtime = statusMap.get(def.agentKey) || this.fallbackRuntime(def, config);

      return {
        idx,
        def,
        agentKey: def.agentKey,
        displayName: runtime.agent_name || def.role,
        role: runtime.role_name || def.role,
        shortLabel: def.shortLabel,
        sector,
        seat: { x: seatInfo.x, z: seatInfo.z },
        facing: seatInfo.facing,
        standPoint: { x: seatInfo.x - fx * 1.0, z: seatInfo.z - fz * 1.0 },
        visitPoint: {
          x: seatInfo.x - fx * 1.18 + sideX * 0.82,
          z: seatInfo.z - fz * 1.18 + sideZ * 0.82,
        },
        pos: { x: seatInfo.x, z: seatInfo.z },
        heading: seatInfo.facing,
        vel: { x: 0, z: 0 },
        cruise: 1.18 + ((idx * 37) % 10) * 0.035,
        speedFactor: 0,
        mode: "sit",
        sit: 1,
        path: [],
        leg: null,
        trip: null,
        timer: 0,
        walkPhase: idx * 1.31,
        activity: this.defaultActivityForStatus(runtime),
        speakUntil: 0,
        bubbleCooldownUntil: 0,
        gesture: 0,
        bubbleText: "",
        prevX: seatInfo.x,
        prevZ: seatInfo.z,
        inObstacle: false,
        reservations: [],
        waitTime: 0,
        recoveryStage: 0,
        progressMark: null,
        progressAt: 0,
        riseThen: null,
        meetingApproach: null,
        replanAfterSidestep: false,
        lastMovementSignature: "",
        lastAnnouncedMessage: "",
        runtimeStatus: runtime,
      };
    });

    this.buildObstacleMap();
    this.navStatic = new Uint8Array(NAV_NX * NAV_NZ);
    for (let nz = 0; nz < NAV_NZ; nz++) {
      for (let nx = 0; nx < NAV_NX; nx++) {
        this.navStatic[nz * NAV_NX + nx] = this.pointBlocked(
          NAV.minX + nx * NAV.step,
          NAV.minZ + nz * NAV.step,
          NAV.pad,
          null
        )
          ? 1
          : 0;
      }
    }

    // Avalia status iniciais se o cérebro já entrou conectado
    if (this.brainState === "connected") {
      for (const a of this.agents) {
        this.reactToRuntimeStatus(a, null);
      }
    }
  }

  private createEmptyStats(): OfficeSimulationStats {
    return {
      tripsStarted: 0,
      tripsCompleted: 0,
      patrols: 0,
      meetings: 0,
      replans: 0,
      waits: 0,
      recoveries: 0,
      cancellations: 0,
      maxWalkers: 0,
      minPairDistance: 99,
      minFreeDistance: 99,
      maxCluster: 0,
      bubblesShown: 0,
      maxBubbles: 0,
      glassCrossings: 0,
      obstacleHits: 0,
    };
  }

  private fallbackRuntime(def: OfficeAgentDefinition, cfg: OfficeCompanyConfig): AgentRuntimeStatus {
    return {
      agent_key: def.agentKey,
      company_id: cfg.companyId,
      agent_name: def.role,
      role_name: def.role,
      status: this.brainState === "disabled" ? "idle" : "offline",
      raw_status: this.brainState === "disabled" ? "idle" : "offline",
      task_id: null,
      task_title: "",
      message: "",
      progress: null,
      metadata: null,
      last_seen_at: null,
      block_reason: null,
      last_result: null,
      is_stale: this.brainState !== "disabled",
      has_db_record: false,
    };
  }

  private resolveAgentSeats(cfg: OfficeCompanyConfig): Array<{ x: number; z: number; facing: number }> {
    const resolved = AGENTS_CATALOG.map((d) => ({ x: d.seatX, z: d.seatZ, facing: d.facing }));
    if (!cfg.agentSeats) return resolved;

    AGENTS_CATALOG.forEach((def, idx) => {
      const custom = cfg.agentSeats?.[def.agentKey] || cfg.agentSeats?.[def.role];
      if (!custom) return;
      const x = Number(custom.x);
      const z = Number(custom.z);
      if (!Number.isFinite(x) || !Number.isFinite(z) || x < -16.5 || x > 16.5 || z < -10.2 || z > 10.2) {
        return;
      }
      for (let j = 0; j < resolved.length; j++) {
        if (j === idx) continue;
        if (Math.hypot(resolved[j].x - x, resolved[j].z - z) < 1.7) return;
      }
      resolved[idx] = {
        x,
        z,
        facing: Number.isFinite(custom.facing) ? Number(custom.facing) : resolved[idx].facing,
      };
    });
    return resolved;
  }

  setNarrowViewport(narrow: boolean): void {
    this.isNarrowViewport = narrow;
  }

  isBrainConnected(): boolean {
    return this.brainState === "connected";
  }

  private maxWalkers(): number {
    return this.config.movement.maxWalkers;
  }

  private maxBubblesNow(): number {
    return this.isNarrowViewport ? 1 : 2;
  }

  private defaultActivityForStatus(rt: AgentRuntimeStatus): string {
    if (this.brainState === "disabled") {
      return "Cérebro desligado — aguardando autorização";
    }
    if (this.brainState === "no_signal" || rt.status === "offline") {
      return "Sem sinal";
    }
    switch (rt.status) {
      case "working":
        return rt.task_title ? `Trabalhando: ${rt.task_title}` : "Trabalhando no posto";
      case "queued":
        return rt.task_title ? `Na fila: ${rt.task_title}` : "Tarefa na fila";
      case "waiting":
        return rt.message || "Aguardando informação ou aprovação";
      case "blocked":
        return rt.block_reason ? `Bloqueado: ${rt.block_reason}` : "Bloqueado";
      case "failed":
        return rt.block_reason ? `Falhou: ${rt.block_reason}` : "Falhou na execução";
      case "completed":
        return rt.last_result ? `Concluído: ${rt.last_result}` : "Última tarefa concluída";
      case "idle":
      default:
        return "Disponível no posto";
    }
  }

  /**
   * Atualiza configuração, estado do cérebro e status reais do Supabase sem
   * recriar a cena nem gerar loops.
   */
  syncFromSupabase(
    nextConfig: OfficeCompanyConfig,
    nextStatuses: AgentRuntimeStatus[],
    nextBrainState: BrainConnectionState
  ): void {
    const prevAccount = this.config.accountUserId;
    const prevBrain = this.brainState;

    this.config = nextConfig;
    this.brainState = nextBrainState;

    const map = new Map(nextStatuses.map((s) => [s.agent_key, s]));
    for (const agent of this.agents) {
      const prevStatus = agent.runtimeStatus;
      const nextRt = map.get(agent.agentKey) || this.fallbackRuntime(agent.def, nextConfig);
      agent.runtimeStatus = nextRt;
      agent.displayName = nextRt.agent_name || agent.def.role;
      agent.role = nextRt.role_name || agent.def.role;
      agent.sector =
        nextConfig.agentSectors[agent.agentKey] ||
        nextConfig.agentSectors[agent.def.role] ||
        agent.def.sector;

      if (!agent.trip) {
        agent.activity = this.defaultActivityForStatus(nextRt);
      }

      this.reactToRuntimeStatus(agent, prevStatus);
    }

    // Troca de conta ou desligamento/perda de sinal do cérebro -> retorna imediatamente aos postos
    if (prevAccount !== nextConfig.accountUserId || (prevBrain === "connected" && nextBrainState !== "connected")) {
      this.resetToSeats();
    }
  }

  private reactToRuntimeStatus(agent: SimAgent, prev: AgentRuntimeStatus | null): void {
    const rt = agent.runtimeStatus;

    // Sem conexão do cérebro ou agente sem sinal -> limpa balão e volta ao posto
    if (this.brainState !== "connected" || rt.status === "offline") {
      agent.speakUntil = 0;
      agent.bubbleText = "";
      agent.lastAnnouncedMessage = "";
      if (agent.trip && agent.trip.phase !== "return") {
        this.cancelTrip(agent, "sem sinal");
      }
      return;
    }

    // Estados que devem permanecer sentados no posto (idle, queued, waiting, blocked, failed, completed)
    if (rt.status !== "working") {
      agent.lastMovementSignature = "";
      if (agent.trip && agent.trip.phase !== "return" && agent.trip.kind !== "meeting") {
        this.cancelTrip(agent, AGENT_STATUS_LABELS[rt.status]);
      }
    }

    // Exibe balão real SOMENTE quando `agent_status.message` real mudou (sem inventar resultado)
    const realMsg = (rt.message || "").trim();
    if (realMsg && realMsg !== agent.lastAnnouncedMessage) {
      agent.lastAnnouncedMessage = realMsg;
      const priority = rt.status === "blocked" || rt.status === "failed" ? 3 : 2;
      this.speak(agent, realMsg, 4.8, priority);
    } else if (!realMsg && prev?.message) {
      agent.lastAnnouncedMessage = "";
    }

    // Se `working`, verifica se a tarefa/mensagem/metadata indica deslocamento coerente (no máximo 1 vez por assinatura)
    if (rt.status === "working" && !this.meeting) {
      const moveSig = `${rt.task_id || ""}|${rt.task_title}|${rt.message}|${String(
        rt.metadata?.target_agent_key || rt.metadata?.spot || ""
      )}`;
      if (moveSig !== agent.lastMovementSignature && this.seatedAndFree(agent)) {
        const started = this.tryStartCoherentWorkTrip(agent);
        if (started) {
          agent.lastMovementSignature = moveSig;
        }
      }
    }
  }

  /**
   * Inicia caminhada coerente APENAS quando o próprio status `working` (via
   * `metadata.target_agent_key`, `metadata.spot`, ou texto explícito em
   * `task_title`/`message`) indicar deslocamento a outro cargo ou ponto da sala.
   * Nunca faz caminhada aleatória permanente.
   */
  private tryStartCoherentWorkTrip(agent: SimAgent): boolean {
    if (!this.isBrainConnected() || this.activeWalkers() >= this.maxWalkers()) return false;

    const rt = agent.runtimeStatus;
    const meta = rt.metadata || {};

    // 1. Destino explícito via metadata.spot
    const spotKey = typeof meta.spot === "string" ? meta.spot.trim() : "";
    if (spotKey && OFFICE_SPOTS[spotKey]) {
      return this.launchSpotTrip(agent, OFFICE_SPOTS[spotKey], rt.message || undefined);
    }

    // 2. Destino explícito via metadata.target_agent_key
    const explicitTargetKey =
      typeof meta.target_agent_key === "string" ? meta.target_agent_key.trim().toLowerCase() : "";
    if (explicitTargetKey && explicitTargetKey !== agent.agentKey) {
      const target = this.agents.find((a) => a.agentKey === explicitTargetKey);
      if (target) {
        return this.launchVisitTrip(agent, target, rt.task_title || `Alinhando com ${target.role}`, rt.message || undefined);
      }
    }

    // 3. Inferência conservadora: exige verbo de deslocamento + menção a ponto ou outro cargo
    const combined = `${rt.task_title || ""} ${rt.message || ""}`.trim();
    if (!combined || !MOVEMENT_VERB_PATTERN.test(combined)) {
      return false;
    }

    if (/\b(imprim|impressora)\b/i.test(combined)) {
      return this.launchSpotTrip(agent, OFFICE_SPOTS.printer, rt.message || undefined);
    }
    if (/\b(tel[aã]o)\b/i.test(combined)) {
      return this.launchSpotTrip(agent, OFFICE_SPOTS.screen, rt.message || undefined);
    }
    if (/\b(quadro)\b/i.test(combined)) {
      const boardSpot =
        agent.def.roomId === "captacao"
          ? OFFICE_SPOTS["board-fluxo"]
          : agent.def.roomId === "controle"
          ? OFFICE_SPOTS["board-veto"]
          : OFFICE_SPOTS["board-sessao"];
      return this.launchSpotTrip(agent, boardSpot, rt.message || undefined);
    }

    for (const hint of COHERENT_AGENT_HINTS) {
      if (hint.key === agent.agentKey) continue;
      if (hint.patterns.test(combined)) {
        const target = this.agents.find((a) => a.agentKey === hint.key);
        if (target) {
          return this.launchVisitTrip(
            agent,
            target,
            rt.task_title || `Alinhando com ${target.role}`,
            rt.message || undefined
          );
        }
      }
    }

    return false;
  }

  private launchVisitTrip(
    agent: SimAgent,
    target: SimAgent,
    purpose: string,
    realSay?: string
  ): boolean {
    const key = `visit:${target.idx}`;
    if (this.isReservedByOther(key, agent)) return false;
    if (!this.destinationFree(target.visitPoint, agent.idx, target.idx)) return false;
    const face = Math.atan2(target.pos.x - target.visitPoint.x, target.pos.z - target.visitPoint.z);
    if (!this.reserve(key, agent)) return false;
    this.startTrip(
      agent,
      [
        {
          point: { ...target.visitPoint },
          face,
          say: realSay,
          standSec: 4.5,
          key,
          activity: purpose,
        },
      ],
      purpose,
      "visit"
    );
    this.callbacks.onLog?.(`${agent.displayName}: ${purpose}.`);
    return true;
  }

  private launchSpotTrip(
    agent: SimAgent,
    spot: { id: string; point: Vec2; face: number; standSec: number; purpose: string },
    realSay?: string
  ): boolean {
    const key = `spot:${spot.id}`;
    if (this.isReservedByOther(key, agent)) return false;
    if (!this.destinationFree(spot.point, agent.idx, -1)) return false;
    if (!this.reserve(key, agent)) return false;
    this.startTrip(
      agent,
      [
        {
          point: { ...spot.point },
          face: spot.face,
          say: realSay,
          standSec: spot.standSec,
          key,
          activity: spot.purpose,
        },
      ],
      spot.purpose,
      "spot"
    );
    this.callbacks.onLog?.(`${agent.displayName}: ${spot.purpose}.`);
    return true;
  }

  resetToSeats(): void {
    this.reservations = {};
    this.meeting = null;
    this.speechQueue = [];
    this.lastBubbleStart = -10;
    this.callbacks.onMeetingChanged?.(false);

    this.agents.forEach((a) => {
      a.trip = null;
      a.leg = null;
      a.path = [];
      a.reservations = [];
      a.pos.x = a.seat.x;
      a.pos.z = a.seat.z;
      a.heading = a.facing;
      a.vel.x = 0;
      a.vel.z = 0;
      a.mode = "sit";
      a.sit = 1;
      a.activity = this.defaultActivityForStatus(a.runtimeStatus);
      a.speakUntil = 0;
      a.bubbleCooldownUntil = 0;
      a.bubbleText = "";
      a.prevX = a.pos.x;
      a.prevZ = a.pos.z;
    });
  }

  // ── Mapa de obstáculos + A* ──────────────────────────────────────────

  private addRect(x1: number, z1: number, x2: number, z2: number): void {
    this.obstacles.push({
      x1: Math.min(x1, x2),
      z1: Math.min(z1, z2),
      x2: Math.max(x1, x2),
      z2: Math.max(z1, z2),
    });
  }

  private addRectC(cx: number, cz: number, w: number, d: number): void {
    this.addRect(cx - w / 2, cz - d / 2, cx + w / 2, cz + d / 2);
  }

  private addCircle(cx: number, cz: number, r: number): void {
    this.obstacles.push({ cx, cz, r });
  }

  private buildObstacleMap(): void {
    this.obstacles = [];
    this.agents.forEach((a, idx) => {
      const fx = Math.sin(a.facing);
      const fz = Math.cos(a.facing);
      const off = idx === 0 ? 1.05 : 0.92;
      this.addRectC(a.seat.x + fx * off, a.seat.z + fz * off, 2.15, 0.95);
      this.addRectC(a.seat.x, a.seat.z, 0.66, 0.66);
    });
    MEETING_SPOTS.forEach((s) => this.addRectC(s.x, s.z, 0.66, 0.66));
    this.addRectC(0, 5.0, 4.6, 1.9);

    // Divisórias de vidro com portas em x = -12, 0, 12
    [
      [-18, -13.2],
      [-10.8, -1.2],
      [1.2, 10.8],
      [13.2, 18],
    ].forEach(([a, b]) => {
      this.addRect(a, -2.06, b, -1.94);
      this.addRect(a, 1.94, b, 2.06);
    });
    [-6.1, 6.1].forEach((x) => {
      this.addRect(x - 0.06, -11, x + 0.06, -2);
      this.addRect(x - 0.06, 2, x + 0.06, 11);
    });

    // Plantas
    [
      [-17.2, -10.2],
      [17.2, -10.2],
      [-17.2, 10.2],
      [17.2, 10.2],
      [-6.8, -2.9],
      [6.8, 2.9],
      [-6.8, 10.3],
      [6.8, -10.3],
      [-17.3, 0],
      [17.3, 0],
    ].forEach(([x, z]) => this.addCircle(x, z, 0.45));

    // Estantes, sofá, impressora, bebedouro, telão
    this.addRectC(-6.9, -10.55, 1.8, 0.42);
    this.addRectC(6.9, -10.55, 1.8, 0.42);
    this.addRectC(-17.55, 10.4, 1.8, 0.42);
    this.addRectC(17.55, 3.1, 0.42, 1.8);
    this.addRectC(15.9, -4.6, 1.15, 2.7);
    this.addRectC(-16.9, -1.15, 1.15, 0.8);
    this.addRectC(16.9, 1.2, 0.55, 0.55);
    this.addRectC(-5.85, 5.0, 0.3, 4.7);
  }

  pointBlocked(x: number, z: number, pad: number, avoid: AvoidCircle[] | null): boolean {
    if (x < NAV.minX || x > NAV.maxX || z < NAV.minZ || z > NAV.maxZ) return true;
    for (let i = 0; i < this.obstacles.length; i++) {
      const o = this.obstacles[i];
      if ("cx" in o) {
        const dx = x - o.cx;
        const dz = z - o.cz;
        const rr = o.r + pad;
        if (dx * dx + dz * dz < rr * rr) return true;
      } else if (x > o.x1 - pad && x < o.x2 + pad && z > o.z1 - pad && z < o.z2 + pad) {
        return true;
      }
    }
    if (avoid) {
      for (let j = 0; j < avoid.length; j++) {
        const ax = x - avoid[j].x;
        const az = z - avoid[j].z;
        const ar = avoid[j].r + pad;
        if (ax * ax + az * az < ar * ar) return true;
      }
    }
    return false;
  }

  segmentBlocked(
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    pad: number,
    avoid: AvoidCircle[] | null
  ): boolean {
    const dist = Math.hypot(x2 - x1, z2 - z1);
    const steps = Math.max(1, Math.ceil(dist / 0.18));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this.pointBlocked(x1 + (x2 - x1) * t, z1 + (z2 - z1) * t, pad, avoid)) return true;
    }
    return false;
  }

  findPath(start: Vec2, goal: Vec2, avoid: AvoidCircle[] | null): Vec2[] | null {
    const blocked = new Uint8Array(this.navStatic);
    if (avoid && avoid.length) {
      for (const av of avoid) {
        const rr = av.r + NAV.pad;
        const ix0 = Math.max(0, Math.floor((av.x - rr - NAV.minX) / NAV.step));
        const ix1 = Math.min(NAV_NX - 1, Math.ceil((av.x + rr - NAV.minX) / NAV.step));
        const iz0 = Math.max(0, Math.floor((av.z - rr - NAV.minZ) / NAV.step));
        const iz1 = Math.min(NAV_NZ - 1, Math.ceil((av.z + rr - NAV.minZ) / NAV.step));
        for (let iz = iz0; iz <= iz1; iz++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const cx = NAV.minX + ix * NAV.step;
            const cz = NAV.minZ + iz * NAV.step;
            const dx = cx - av.x;
            const dz = cz - av.z;
            if (dx * dx + dz * dz < rr * rr) blocked[iz * NAV_NX + ix] = 1;
          }
        }
      }
    }

    const snap = (p: Vec2): number => {
      const gx = Math.round((p.x - NAV.minX) / NAV.step);
      const gz = Math.round((p.z - NAV.minZ) / NAV.step);
      for (let r = 0; r <= 7; r++) {
        for (let dz = -r; dz <= r; dz++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const x = gx + dx;
            const z = gz + dz;
            if (x < 0 || z < 0 || x >= NAV_NX || z >= NAV_NZ) continue;
            if (!blocked[z * NAV_NX + x]) return z * NAV_NX + x;
          }
        }
      }
      return -1;
    };

    const sIdx = snap(start);
    const gIdx = snap(goal);
    if (sIdx < 0 || gIdx < 0) return null;

    const total = NAV_NX * NAV_NZ;
    const gScore = new Float32Array(total).fill(Infinity);
    const came = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const heap: number[] = [];
    const heapF: number[] = [];

    const push = (idx: number, f: number) => {
      heap.push(idx);
      heapF.push(f);
      let c = heap.length - 1;
      while (c > 0) {
        const par = (c - 1) >> 1;
        if (heapF[par] <= heapF[c]) break;
        [heap[par], heap[c]] = [heap[c], heap[par]];
        [heapF[par], heapF[c]] = [heapF[c], heapF[par]];
        c = par;
      }
    };

    const pop = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      const lastF = heapF.pop()!;
      if (heap.length) {
        heap[0] = last;
        heapF[0] = lastF;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1;
          const r = l + 1;
          let m = c;
          if (l < heap.length && heapF[l] < heapF[m]) m = l;
          if (r < heap.length && heapF[r] < heapF[m]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c], heap[m]];
          [heapF[m], heapF[c]] = [heapF[c], heapF[m]];
          c = m;
        }
      }
      return top;
    };

    const gx2 = gIdx % NAV_NX;
    const gz2 = Math.floor(gIdx / NAV_NX);
    const heur = (idx: number) => {
      const dx = (idx % NAV_NX) - gx2;
      const dz = Math.floor(idx / NAV_NX) - gz2;
      return Math.hypot(dx, dz) * NAV.step;
    };

    gScore[sIdx] = 0;
    push(sIdx, heur(sIdx));
    let found = false;
    let guard = 0;

    while (heap.length && guard++ < total * 2) {
      const cur = pop();
      if (closed[cur]) continue;
      closed[cur] = 1;
      if (cur === gIdx) {
        found = true;
        break;
      }
      const cx0 = cur % NAV_NX;
      const cz0 = Math.floor(cur / NAV_NX);
      const wz = NAV.minZ + cz0 * NAV.step;
      for (let dz2 = -1; dz2 <= 1; dz2++) {
        for (let dx2 = -1; dx2 <= 1; dx2++) {
          if (!dx2 && !dz2) continue;
          const nx = cx0 + dx2;
          const nzz = cz0 + dz2;
          if (nx < 0 || nzz < 0 || nx >= NAV_NX || nzz >= NAV_NZ) continue;
          const nIdx = nzz * NAV_NX + nx;
          if (blocked[nIdx] || closed[nIdx]) continue;
          if (dx2 && dz2 && (blocked[cz0 * NAV_NX + nx] || blocked[nzz * NAV_NX + cx0])) continue;
          let stepCost = Math.hypot(dx2, dz2) * NAV.step;
          if (Math.abs(wz) < 1.75) {
            if (dx2 > 0 && wz > 0.25) stepCost *= 1.45;
            else if (dx2 < 0 && wz < -0.25) stepCost *= 1.45;
          }
          const ng = gScore[cur] + stepCost;
          if (ng < gScore[nIdx]) {
            gScore[nIdx] = ng;
            came[nIdx] = cur;
            push(nIdx, ng + heur(nIdx));
          }
        }
      }
    }

    if (!found) return null;

    const cells: number[] = [];
    let cur2 = gIdx;
    while (cur2 > -1) {
      cells.push(cur2);
      cur2 = came[cur2];
    }
    cells.reverse();

    const pts: Vec2[] = [{ x: start.x, z: start.z }];
    for (const idx of cells) {
      pts.push({
        x: NAV.minX + (idx % NAV_NX) * NAV.step,
        z: NAV.minZ + Math.floor(idx / NAV_NX) * NAV.step,
      });
    }
    if (!this.segmentBlocked(pts[pts.length - 1].x, pts[pts.length - 1].z, goal.x, goal.z, 0.18, avoid)) {
      pts.push({ x: goal.x, z: goal.z });
    }

    const smooth: Vec2[] = [pts[0]];
    let anchor = 0;
    while (anchor < pts.length - 1) {
      let far = anchor + 1;
      for (let k = anchor + 2; k < pts.length; k++) {
        if (this.segmentBlocked(pts[anchor].x, pts[anchor].z, pts[k].x, pts[k].z, 0.22, avoid)) break;
        far = k;
      }
      smooth.push(pts[far]);
      anchor = far;
    }

    return smooth.slice(1);
  }

  private avoidList(agent: SimAgent, mode: "all" | "standing"): AvoidCircle[] {
    const out: AvoidCircle[] = [];
    for (const o of this.agents) {
      if (o === agent) continue;
      if (mode === "all") out.push({ x: o.pos.x, z: o.pos.z, r: 0.5 });
      else if (o.mode === "stand" || o.mode === "meetSit") {
        out.push({ x: o.pos.x, z: o.pos.z, r: 0.5 });
      }
    }
    return out;
  }

  private destinationFree(point: Vec2, selfIdx: number, ignoreIdx: number): boolean {
    for (const o of this.agents) {
      if (o.idx === selfIdx || o.idx === ignoreIdx) continue;
      if (dist2D(o.pos, point) < 0.85) return false;
    }
    return !this.pointBlocked(point.x, point.z, 0.2, null);
  }

  // ── Reservas ─────────────────────────────────────────────────────────

  private reserve(key: string, agent: SimAgent): boolean {
    if (this.reservations[key] != null && this.reservations[key] !== agent.idx) return false;
    this.reservations[key] = agent.idx;
    if (!agent.reservations.includes(key)) agent.reservations.push(key);
    return true;
  }

  private release(key: string, agent: SimAgent): void {
    if (this.reservations[key] === agent.idx) delete this.reservations[key];
    const i = agent.reservations.indexOf(key);
    if (i > -1) agent.reservations.splice(i, 1);
  }

  private releaseAll(agent: SimAgent): void {
    agent.reservations.slice().forEach((k) => this.release(k, agent));
  }

  private isReservedByOther(key: string, agent: SimAgent): boolean {
    return this.reservations[key] != null && this.reservations[key] !== agent.idx;
  }

  // ── Balões de fala reais (`agent_status.message`) ────────────────────

  speakingCount(): number {
    let n = 0;
    for (const a of this.agents) {
      if (this.simTime < a.speakUntil) n++;
    }
    return n;
  }

  private showBubble(agent: SimAgent, rawText: string, seconds = 4.6): boolean {
    if (!this.isBrainConnected() || agent.runtimeStatus.status === "offline") return false;
    let text = String(rawText || "").trim();
    if (!text) return false;
    if (text.length > 112) text = text.slice(0, 109).trim() + "…";
    agent.bubbleText = text;
    agent.speakUntil = this.simTime + Math.max(3.8, Math.min(5.2, seconds));
    agent.bubbleCooldownUntil = agent.speakUntil + 2.2;
    this.lastBubbleStart = this.simTime;
    agent.gesture = 1;
    this.stats.bubblesShown++;
    this.stats.maxBubbles = Math.max(this.stats.maxBubbles, this.speakingCount());
    return true;
  }

  speak(agent: SimAgent, text: string | null, seconds = 4.6, priority = 1): boolean {
    if (!this.isBrainConnected()) return false;
    if (agent.runtimeStatus.status === "offline") return false;
    const clean = String(text || "").trim();
    if (!clean) return false;
    if (this.simTime < agent.bubbleCooldownUntil) return false;
    if (this.speakingCount() < this.maxBubblesNow() && this.simTime >= this.lastBubbleStart + 0.9) {
      return this.showBubble(agent, clean, seconds);
    }
    for (const q of this.speechQueue) {
      if (q.agent === agent) {
        q.text = clean;
        q.priority = Math.max(q.priority, priority);
        return true;
      }
    }
    if (this.speechQueue.length >= 4) {
      if (priority < 2) return false;
      this.speechQueue.sort((a, b) => a.priority - b.priority);
      this.speechQueue.shift();
    }
    this.speechQueue.push({
      agent,
      text: clean,
      seconds,
      priority,
      expiresAt: this.simTime + 8,
    });
    return true;
  }

  private processSpeechQueue(): void {
    if (!this.speechQueue.length) return;
    this.speechQueue = this.speechQueue.filter(
      (q) =>
        this.simTime < q.expiresAt &&
        this.simTime >= q.agent.bubbleCooldownUntil &&
        q.agent.runtimeStatus.status !== "offline"
    );
    if (this.speakingCount() >= this.maxBubblesNow() || this.simTime < this.lastBubbleStart + 0.9) {
      return;
    }
    this.speechQueue.sort((a, b) => b.priority - a.priority);
    const q = this.speechQueue.shift();
    if (q) {
      this.showBubble(q.agent, q.text, q.seconds);
    }
  }

  /**
   * Rodízio suave exibindo EXCLUSIVAMENTE `agent_status.message` real de agentes
   * ativos no banco (nunca inventa frases nem fala por agentes sem mensagem).
   */
  private rotateRealStatusMessages(): void {
    if (!this.isBrainConnected() || this.simTime < this.nextMessageRotation) return;
    this.nextMessageRotation = this.simTime + 9.5;
    for (let k = 0; k < this.agents.length; k++) {
      const agent = this.agents[(this.messageCursor + k) % this.agents.length];
      if (agent.runtimeStatus.status === "offline") continue;
      if (this.simTime < agent.bubbleCooldownUntil) continue;
      const realMsg = (agent.runtimeStatus.message || "").trim();
      if (!realMsg) continue;
      this.messageCursor = (agent.idx + 1) % this.agents.length;
      this.speak(agent, realMsg, 4.6, 1);
      return;
    }
  }

  // ── Viagens, Reunião (somente com cérebro conectado) e Recuperação ───

  activeWalkers(): number {
    let n = 0;
    for (const a of this.agents) {
      if (a.trip && a.mode !== "sit" && a.mode !== "meetSit") n++;
    }
    return n;
  }

  private seatedAndFree(agent: SimAgent): boolean {
    return (
      agent.mode === "sit" &&
      agent.sit > 0.9 &&
      !agent.trip &&
      this.reservations[`visit:${agent.idx}`] == null
    );
  }

  private startTrip(
    agent: SimAgent,
    stops: TripStop[],
    purpose: string,
    kind: ActiveTrip["kind"]
  ): void {
    agent.trip = {
      kind,
      stops,
      stopIndex: 0,
      phase: "rise",
      startedAt: this.simTime,
      purpose,
    };
    agent.riseThen = "stop";
    agent.activity = purpose;
    agent.mode = "rise";
    agent.timer = 0.55;
    agent.vel.x = 0;
    agent.vel.z = 0;
    agent.waitTime = 0;
    agent.recoveryStage = 0;
    agent.progressMark = null;
    this.stats.tripsStarted++;
  }

  private beginLeg(agent: SimAgent, point: Vec2, legInfo: AgentLeg): boolean {
    const path = this.findPath(agent.pos, point, this.avoidList(agent, "standing"));
    if (!path || !path.length) return false;
    agent.path = path;
    agent.leg = legInfo;
    agent.mode = "walk";
    agent.waitTime = 0;
    agent.progressMark = { x: agent.pos.x, z: agent.pos.z };
    agent.progressAt = this.simTime;
    return true;
  }

  private releaseStopKeys(agent: SimAgent): void {
    if (!agent.trip) return;
    agent.trip.stops.forEach((s) => {
      if (s.key) this.release(s.key, agent);
    });
  }

  private beginStop(agent: SimAgent): void {
    const trip = agent.trip;
    if (!trip) return;
    const stop = trip.stops[trip.stopIndex];
    trip.phase = "go";
    if (stop.activity) agent.activity = stop.activity;
    if (!this.beginLeg(agent, stop.point, { type: "stop", stop })) {
      this.stats.cancellations++;
      this.releaseStopKeys(agent);
      this.returnHome(agent);
    }
  }

  private returnHome(agent: SimAgent): void {
    if (!agent.trip) {
      agent.trip = {
        kind: "return",
        stops: [],
        stopIndex: 0,
        phase: "return",
        startedAt: this.simTime,
        purpose: "Voltando ao posto",
      };
    }
    agent.trip.phase = "return";
    agent.activity = "Voltando ao posto";
    if (dist2D(agent.pos, agent.standPoint) < 0.2) {
      this.enterSeat(agent, agent.seat, agent.facing, "sit");
      return;
    }
    if (!this.beginLeg(agent, agent.standPoint, { type: "home" })) {
      agent.mode = "stand";
      agent.timer = 3.0;
      agent.leg = { type: "retryHome" };
      agent.activity = "Aguardando corredor livre";
    }
  }

  private enterSeat(agent: SimAgent, seat: Vec2, facing: number, modeAfter: "sit" | "meetSit"): void {
    agent.mode = "enterSeat";
    agent.leg = { type: "enterSeat", seat, facing, modeAfter };
    agent.path = [];
  }

  private completeTrip(agent: SimAgent): void {
    const kind = agent.trip ? agent.trip.kind : null;
    this.releaseAll(agent);
    agent.trip = null;
    agent.leg = null;
    agent.path = [];
    agent.activity = this.defaultActivityForStatus(agent.runtimeStatus);
    if (kind && kind !== "return") this.stats.tripsCompleted++;
  }

  private cancelTrip(agent: SimAgent, reason: string): void {
    if (!agent.trip || agent.trip.phase === "return") return;
    this.stats.cancellations++;
    this.releaseStopKeys(agent);
    agent.trip.stops = [];
    agent.trip.stopIndex = 0;
    agent.trip.kind = "return";
    agent.trip.startedAt = this.simTime;
    this.callbacks.onLog?.(`${agent.displayName} retornando ao posto (${reason}).`);
    this.returnHome(agent);
  }

  private arriveLeg(agent: SimAgent): void {
    const leg = agent.leg;
    agent.leg = null;
    agent.vel.x = 0;
    agent.vel.z = 0;
    if (!leg) {
      agent.mode = "stand";
      agent.timer = 2;
      return;
    }
    if (leg.type === "exit") {
      this.beginStop(agent);
      return;
    }
    if (leg.type === "exitMeeting") {
      this.returnHome(agent);
      return;
    }
    if (leg.type === "home") {
      this.enterSeat(agent, agent.seat, agent.facing, "sit");
      return;
    }
    if (leg.type === "stop" && leg.stop) {
      const stop = leg.stop;
      if (stop.finalSeat) {
        this.enterSeat(agent, stop.finalSeat.seat, stop.finalSeat.facing, stop.finalSeat.modeAfter);
        return;
      }
      agent.mode = "stand";
      agent.timer = stop.standSec || 4.5;
      if (agent.trip) agent.trip.phase = "talk";
      if (stop.say) this.speak(agent, stop.say, 4.8, 2);
      return;
    }
    agent.mode = "stand";
    agent.timer = 2;
  }

  private finishStand(agent: SimAgent): void {
    if (agent.leg && agent.leg.type === "retryHome") {
      agent.leg = null;
      this.returnHome(agent);
      return;
    }
    const trip = agent.trip;
    if (!trip) {
      this.returnHome(agent);
      return;
    }
    const finished = trip.stops[trip.stopIndex];
    if (finished?.key) this.release(finished.key, agent);
    trip.stopIndex++;
    if (trip.stopIndex < trip.stops.length) {
      this.beginStop(agent);
    } else {
      this.returnHome(agent);
    }
  }

  /**
   * Reunião agora — liberada APENAS com cérebro autorizado e conectado com sinal recente.
   */
  callMeeting(): boolean {
    if (!this.isBrainConnected()) {
      this.callbacks.onToast?.(
        this.brainState === "disabled"
          ? "Cérebro desligado — aguardando autorização nesta conta."
          : "Sem sinal do cérebro — aguardando status recente dos agentes."
      );
      return false;
    }
    if (this.meeting) {
      this.callbacks.onToast?.("A reunião já está em andamento na sala da Chefia.");
      return false;
    }

    // Convoca até 8 agentes que possuem sinal recente (não offline)
    const eligible = this.agents
      .filter((a) => a.runtimeStatus.status !== "offline")
      .slice(0, MEETING_SPOTS.length);

    if (eligible.length === 0) {
      this.callbacks.onToast?.("Nenhum agente com sinal recente disponível para reunião.");
      return false;
    }

    const queue: Array<{ idx: number; spot: number; at: number; sent: boolean }> = [];
    eligible.forEach((agent, i) => {
      if (agent.trip && agent.trip.phase !== "return") {
        this.cancelTrip(agent, "chamado para reunião");
      }
      this.reserve(`meeting:${i}`, agent);
      queue.push({ idx: agent.idx, spot: i, at: this.simTime + i * 1.6, sent: false });
    });

    this.meeting = {
      queue,
      phase: "gather",
      gatherDeadline: this.simTime + 80,
      endsAt: 0,
      returns: [],
    };
    this.stats.meetings++;
    this.callbacks.onMeetingChanged?.(true);
    this.callbacks.onLog?.("Reunião convocada na sala da Chefia.");
    this.callbacks.onToast?.("Reunião chamada — agentes com sinal recente a caminho da sala da Chefia.");
    return true;
  }

  private processMeeting(): void {
    const m = this.meeting;
    if (!m) return;

    if (m.phase === "gather") {
      for (const q of m.queue) {
        const agent = this.agents[q.idx];
        if (q.sent || this.simTime < q.at) continue;
        if (agent.mode === "meetSit") {
          q.sent = true;
          continue;
        }
        if (!this.seatedAndFree(agent)) {
          q.at = this.simTime + 2;
          continue;
        }
        if (this.activeWalkers() >= this.maxWalkers()) break;
        const s = MEETING_SPOTS[q.spot];
        const seat: Vec2 = { x: s.x, z: s.z };
        const approach: Vec2 = {
          x: s.x - Math.sin(s.facing) * 1.0,
          z: s.z - Math.cos(s.facing) * 1.0,
        };
        this.startTrip(
          agent,
          [
            {
              point: approach,
              face: s.facing,
              key: `meeting:${q.spot}`,
              finalSeat: { seat, facing: s.facing, modeAfter: "meetSit" },
              activity: "Em reunião na sala da Chefia",
            },
          ],
          "A caminho da reunião",
          "meeting"
        );
        q.sent = true;
      }

      const allSeated = m.queue.every((item) => this.agents[item.idx].mode === "meetSit");
      if (allSeated) {
        m.phase = "seated";
        m.endsAt = this.simTime + 22;
        m.queue.forEach((item) => {
          this.agents[item.idx].activity = "Em reunião na sala da Chefia";
        });
      } else if (this.simTime > m.gatherDeadline) {
        m.phase = "seated";
        m.endsAt = this.simTime + 4;
      }
      return;
    }

    if (m.phase === "seated" && this.simTime >= m.endsAt) {
      m.phase = "return";
      m.returns = m.queue.map((item, i) => ({
        idx: item.idx,
        spot: item.spot,
        at: this.simTime + i * 1.4,
        done: false,
      }));
      this.callbacks.onLog?.("Reunião encerrada. Participantes retornando aos postos.");
    }

    if (m.phase === "return") {
      let allHome = true;
      for (const q of m.returns) {
        const agent = this.agents[q.idx];
        if (!q.done && this.simTime >= q.at) {
          if (agent.mode === "meetSit") {
            if (this.activeWalkers() < this.maxWalkers()) {
              this.release(`meeting:${q.spot}`, agent);
              if (agent.trip) {
                agent.trip.stops = [];
                agent.trip.kind = "return";
                agent.trip.startedAt = this.simTime;
              }
              const ms = MEETING_SPOTS[q.spot];
              agent.meetingApproach = {
                x: ms.x - Math.sin(ms.facing) * 1.0,
                z: ms.z - Math.cos(ms.facing) * 1.0,
              };
              agent.activity = "Voltando ao posto";
              agent.riseThen = "meetingExit";
              agent.mode = "rise";
              agent.timer = 0.55;
              q.done = true;
            }
          } else if (!agent.trip || agent.trip.kind !== "meeting") {
            this.release(`meeting:${q.spot}`, agent);
            q.done = true;
          }
        }
        if (!q.done || (agent.trip && agent.trip.kind === "return") || agent.mode === "meetSit") {
          allHome = false;
        }
      }

      if (allHome) {
        this.meeting = null;
        this.callbacks.onMeetingChanged?.(false);
      }
    }
  }

  private recover(agent: SimAgent, reason: string): void {
    if (agent.mode !== "walk" || !agent.leg) return;
    this.stats.recoveries++;

    if (agent.recoveryStage === 0) {
      agent.recoveryStage = 1;
      agent.waitTime = 0;
      const dest =
        agent.leg.type === "stop"
          ? agent.leg.stop?.point
          : agent.leg.type === "home"
          ? agent.standPoint
          : agent.path[agent.path.length - 1];
      const path = dest ? this.findPath(agent.pos, dest, this.avoidList(agent, "all")) : null;
      if (path && path.length) {
        agent.path = path;
        this.stats.replans++;
        return;
      }
    }

    if (agent.recoveryStage <= 1) {
      agent.recoveryStage = 2;
      agent.waitTime = 0;
      const px = Math.cos(agent.heading);
      const pz = -Math.sin(agent.heading);
      for (let s = -1; s <= 1; s += 2) {
        const cand: Vec2 = { x: agent.pos.x + px * 0.95 * s, z: agent.pos.z + pz * 0.95 * s };
        if (
          this.destinationFree(cand, agent.idx, -1) &&
          !this.segmentBlocked(agent.pos.x, agent.pos.z, cand.x, cand.z, 0.2, null)
        ) {
          agent.path.unshift(cand);
          agent.replanAfterSidestep = true;
          return;
        }
      }
    }

    if (agent.leg.type === "home") {
      agent.mode = "stand";
      agent.timer = 3;
      agent.leg = { type: "retryHome" };
      agent.activity = "Aguardando corredor livre";
      agent.recoveryStage = 0;
    } else {
      this.cancelTrip(agent, reason);
      agent.recoveryStage = 0;
    }
  }

  private turnToward(agent: SimAgent, target: number, maxRate: number, dt: number): void {
    const d = angleDiff(target, agent.heading);
    const step = Math.max(-maxRate * dt, Math.min(maxRate * dt, d));
    agent.heading = angleDiff(agent.heading + step, 0);
  }

  private updateAgent(agent: SimAgent, dt: number): void {
    if (agent.mode === "sit") {
      agent.sit = Math.min(1, agent.sit + dt * 2.6);
      agent.vel.x = 0;
      agent.vel.z = 0;
      this.turnToward(agent, agent.facing, 2.2, dt);
    } else if (agent.mode === "meetSit") {
      agent.sit = Math.min(1, agent.sit + dt * 2.6);
      agent.vel.x = 0;
      agent.vel.z = 0;
      if (agent.leg?.facing != null) this.turnToward(agent, agent.leg.facing, 2.2, dt);
      else if (agent.trip?.stops[0]) this.turnToward(agent, agent.trip.stops[0].face, 2.2, dt);
    } else if (agent.mode === "rise") {
      agent.sit = Math.max(0, agent.sit - dt * 2.8);
      agent.timer -= dt;
      if (agent.timer <= 0) {
        if (agent.riseThen === "meetingExit" && agent.meetingApproach) {
          agent.leg = { type: "exitMeeting" };
          agent.path = [{ ...agent.meetingApproach }];
        } else {
          agent.leg = { type: "exit" };
          agent.path = [{ ...agent.standPoint }];
        }
        agent.riseThen = null;
        agent.mode = "walk";
        agent.progressMark = { x: agent.pos.x, z: agent.pos.z };
        agent.progressAt = this.simTime;
      }
    } else if (agent.mode === "enterSeat" && agent.leg?.seat) {
      const leg = agent.leg;
      const dx = leg.seat!.x - agent.pos.x;
      const dz = leg.seat!.z - agent.pos.z;
      const dist = Math.hypot(dx, dz);
      agent.sit = Math.min(1, agent.sit + dt * 2.2);
      this.turnToward(agent, leg.facing ?? agent.facing, 3.0, dt);
      if (dist < 0.05) {
        agent.pos.x = leg.seat!.x;
        agent.pos.z = leg.seat!.z;
        agent.heading = leg.facing ?? agent.facing;
        agent.vel.x = 0;
        agent.vel.z = 0;
        if (leg.modeAfter === "meetSit") {
          agent.mode = "meetSit";
          agent.activity = "Em reunião na sala da Chefia";
        } else {
          agent.mode = "sit";
          this.completeTrip(agent);
        }
      } else {
        const step = Math.min(dist, 0.62 * dt);
        agent.pos.x += (dx / dist) * step;
        agent.pos.z += (dz / dist) * step;
        agent.vel.x = (dx / dist) * 0.62;
        agent.vel.z = (dz / dist) * 0.62;
      }
    } else if (agent.mode === "stand") {
      agent.sit = Math.max(0, agent.sit - dt * 3);
      agent.vel.x = 0;
      agent.vel.z = 0;
      const face = agent.trip?.stops[agent.trip.stopIndex]?.face;
      if (face != null) this.turnToward(agent, face, 2.8, dt);
      agent.timer -= dt;
      if (agent.timer <= 0) this.finishStand(agent);
    } else if (agent.mode === "walk") {
      agent.sit = Math.max(0, agent.sit - dt * 3.2);
      this.updateWalk(agent, dt);
    }

    if (agent.trip && agent.trip.kind !== "meeting" && agent.trip.phase !== "return") {
      if (this.simTime - agent.trip.startedAt > 120) {
        this.cancelTrip(agent, "tempo limite do deslocamento");
      }
    }

    agent.gesture = Math.max(0, agent.gesture - dt * 0.32);
  }

  private updateWalk(agent: SimAgent, dt: number): void {
    let target = agent.path[0];
    if (!target) {
      this.arriveLeg(agent);
      return;
    }
    let dx = target.x - agent.pos.x;
    let dz = target.z - agent.pos.z;
    let dist = Math.hypot(dx, dz);
    let isFinal = agent.path.length === 1;

    if (dist < (isFinal ? 0.16 : 0.24)) {
      agent.path.shift();
      agent.waitTime = 0;
      if (agent.replanAfterSidestep && agent.path.length) {
        agent.replanAfterSidestep = false;
        const dest =
          agent.leg?.type === "stop"
            ? agent.leg.stop?.point
            : agent.leg?.type === "home"
            ? agent.standPoint
            : null;
        if (dest) {
          const replanned = this.findPath(agent.pos, dest, this.avoidList(agent, "all"));
          if (replanned && replanned.length) {
            agent.path = replanned;
            this.stats.replans++;
          }
        }
      }
      if (!agent.path.length) {
        this.arriveLeg(agent);
        return;
      }
      target = agent.path[0];
      dx = target.x - agent.pos.x;
      dz = target.z - agent.pos.z;
      dist = Math.hypot(dx, dz);
      isFinal = agent.path.length === 1;
    }

    const dirX = dx / Math.max(dist, 0.001);
    const dirZ = dz / Math.max(dist, 0.001);
    const pace = this.config.movement.pace;
    let speed = agent.cruise * pace;
    if (isFinal && dist < 0.9) speed *= 0.45 + 0.55 * (dist / 0.9);

    let sepX = 0;
    let sepZ = 0;
    let yieldFactor = 1;
    let blockedAhead = false;

    for (const o of this.agents) {
      if (o === agent) continue;
      const ox = agent.pos.x - o.pos.x;
      const oz = agent.pos.z - o.pos.z;
      const d = Math.hypot(ox, oz);
      if (d < 1.05 && d > 0.001) {
        let push = (1.05 - d) / 1.05;
        if (o.mode === "sit" || o.mode === "meetSit") push *= 0.35;
        sepX += (ox / d) * push * 1.25;
        sepZ += (oz / d) * push * 1.25;
      }
      if (d < 1.15 && d > 0.001) {
        const ahead = (-ox / d) * dirX + (-oz / d) * dirZ;
        if (ahead > 0.72 && (o.mode === "walk" || o.mode === "stand")) {
          blockedAhead = true;
          const otherPriority = o.trip?.kind === "meeting" ? 100 : o.idx;
          const myPriority = agent.trip?.kind === "meeting" ? 100 : agent.idx;
          yieldFactor = Math.min(yieldFactor, o.mode === "stand" || otherPriority < myPriority ? 0.12 : 0.45);
        }
      }
    }

    let desiredX = dirX * speed * yieldFactor + sepX;
    let desiredZ = dirZ * speed * yieldFactor + sepZ;
    const desiredSpeed = Math.hypot(desiredX, desiredZ);
    const maxSpeed = agent.cruise * pace * 1.12;
    if (desiredSpeed > maxSpeed) {
      desiredX *= maxSpeed / desiredSpeed;
      desiredZ *= maxSpeed / desiredSpeed;
    }

    const accel = 2.6 * dt;
    agent.vel.x += Math.max(-accel, Math.min(accel, desiredX - agent.vel.x));
    agent.vel.z += Math.max(-accel, Math.min(accel, desiredZ - agent.vel.z));

    const prevX = agent.pos.x;
    const prevZ = agent.pos.z;
    agent.pos.x += agent.vel.x * dt;
    agent.pos.z += agent.vel.z * dt;

    if (
      agent.leg &&
      (agent.leg.type === "stop" || agent.leg.type === "home") &&
      dist2D(agent.pos, agent.seat) > 1.3 &&
      this.pointBlocked(agent.pos.x, agent.pos.z, 0.1, null) &&
      !this.pointBlocked(prevX, prevZ, 0.1, null)
    ) {
      agent.pos.x = prevX;
      agent.pos.z = prevZ;
      agent.vel.x *= 0.25;
      agent.vel.z *= 0.25;
    }

    const actualSpeed = Math.hypot(agent.vel.x, agent.vel.z);
    agent.speedFactor = Math.min(1, actualSpeed / (agent.cruise * pace));
    agent.walkPhase += actualSpeed * dt * 5.4;
    if (actualSpeed > 0.14) {
      this.turnToward(agent, Math.atan2(agent.vel.x, agent.vel.z), 3.4, dt);
    }

    if ((blockedAhead && yieldFactor < 0.3) || actualSpeed < 0.1) {
      agent.waitTime += dt;
      if (agent.waitTime > 2.4) {
        this.stats.waits++;
        this.recover(agent, "rota ocupada");
      }
    } else {
      agent.waitTime = Math.max(0, agent.waitTime - dt * 2);
      if (actualSpeed > 0.5) agent.recoveryStage = 0;
    }

    if (this.simTime - agent.progressAt > 1.8) {
      const moved = agent.progressMark ? dist2D(agent.pos, agent.progressMark) : 99;
      if (moved < 0.09 && dist > 0.35 && agent.waitTime < 1) {
        this.recover(agent, "sem progresso na rota");
      }
      agent.progressMark = { x: agent.pos.x, z: agent.pos.z };
      agent.progressAt = this.simTime;
    }
  }

  private checkGlassCrossing(a: SimAgent): void {
    const doors: Array<[number, number]> = [
      [-13.3, -10.7],
      [-1.3, 1.3],
      [10.7, 13.3],
    ];
    [-2, 2].forEach((gz) => {
      if ((a.prevZ - gz) * (a.pos.z - gz) < 0) {
        const t = (gz - a.prevZ) / (a.pos.z - a.prevZ);
        const x = a.prevX + (a.pos.x - a.prevX) * t;
        const inDoor = doors.some(([d0, d1]) => x > d0 && x < d1);
        if (!inDoor) this.stats.glassCrossings++;
      }
    });
    [-6.1, 6.1].forEach((gx) => {
      if ((a.prevX - gx) * (a.pos.x - gx) < 0) {
        const t = (gx - a.prevX) / (a.pos.x - a.prevX);
        const z = a.prevZ + (a.pos.z - a.prevZ) * t;
        if (z < -2 || z > 2) this.stats.glassCrossings++;
      }
    });
  }

  step(dt: number): void {
    this.simTime += dt;
    if (this.meeting) {
      this.processMeeting();
    }
    this.processSpeechQueue();
    this.rotateRealStatusMessages();

    for (const a of this.agents) {
      a.prevX = a.pos.x;
      a.prevZ = a.pos.z;
      this.updateAgent(a, dt);
      if (a.mode === "walk") this.checkGlassCrossing(a);
      const inside =
        a.mode === "walk" &&
        a.leg &&
        (a.leg.type === "stop" || a.leg.type === "home") &&
        a.sit < 0.5 &&
        dist2D(a.pos, a.seat) > 1.35 &&
        this.pointBlocked(a.pos.x, a.pos.z, 0.02, null);
      if (inside && !a.inObstacle) this.stats.obstacleHits++;
      a.inObstacle = Boolean(inside);
    }

    // Separação mínima sem empurrar ninguém para dentro de vidro/mobília
    for (let i = 0; i < this.agents.length; i++) {
      for (let j = i + 1; j < this.agents.length; j++) {
        const a = this.agents[i];
        const b = this.agents[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < this.stats.minPairDistance * this.stats.minPairDistance) {
          this.stats.minPairDistance = Math.sqrt(d2);
        }
        const aFree = a.sit < 0.6;
        const bFree = b.sit < 0.6;
        if (aFree && bFree && d2 < this.stats.minFreeDistance * this.stats.minFreeDistance) {
          this.stats.minFreeDistance = Math.sqrt(d2);
        }
        const d = Math.sqrt(d2);
        if (d < 0.58 && d > 0.001 && !(a.sit >= 0.6 && b.sit >= 0.6)) {
          const push = (0.58 - d) / 2;
          const ux = dx / d;
          const uz = dz / d;
          const ax0 = a.pos.x;
          const az0 = a.pos.z;
          const bx0 = b.pos.x;
          const bz0 = b.pos.z;
          if (aFree && bFree) {
            a.pos.x -= ux * push;
            a.pos.z -= uz * push;
            b.pos.x += ux * push;
            b.pos.z += uz * push;
          } else if (aFree) {
            a.pos.x -= ux * push * 2;
            a.pos.z -= uz * push * 2;
          } else if (bFree) {
            b.pos.x += ux * push * 2;
            b.pos.z += uz * push * 2;
          }
          if (
            aFree &&
            dist2D(a.pos, a.seat) > 1.3 &&
            this.pointBlocked(a.pos.x, a.pos.z, 0.08, null) &&
            !this.pointBlocked(ax0, az0, 0.08, null)
          ) {
            a.pos.x = ax0;
            a.pos.z = az0;
          }
          if (
            bFree &&
            dist2D(b.pos, b.seat) > 1.3 &&
            this.pointBlocked(b.pos.x, b.pos.z, 0.08, null) &&
            !this.pointBlocked(bx0, bz0, 0.08, null)
          ) {
            b.pos.x = bx0;
            b.pos.z = bz0;
          }
        }
      }
    }

    for (const ca of this.agents) {
      if (ca.sit >= 0.6) continue;
      let n = 0;
      for (const co of this.agents) {
        if (co.sit >= 0.6) continue;
        const cdx = co.pos.x - ca.pos.x;
        const cdz = co.pos.z - ca.pos.z;
        if (cdx * cdx + cdz * cdz < 1.3225) n++;
      }
      if (n > this.stats.maxCluster) this.stats.maxCluster = n;
    }
    this.stats.maxWalkers = Math.max(this.stats.maxWalkers, this.activeWalkers());
  }

  stepSeconds(seconds: number): OfficeSnapshot {
    let remaining = Math.min(Math.max(seconds || 0, 0), 1800);
    while (remaining > 0) {
      const dt = Math.min(1 / 30, remaining);
      this.step(dt);
      remaining -= dt;
    }
    return this.snapshot();
  }

  statusDisplayFor(agent: SimAgent): string {
    if (this.brainState === "disabled") {
      return "Cérebro desligado — aguardando autorização";
    }
    if (this.brainState === "no_signal" || agent.runtimeStatus.status === "offline") {
      return "Sem sinal";
    }
    if (agent.mode === "meetSit") return "Em reunião na sala da Chefia";
    if (agent.trip) return agent.activity;
    return this.defaultActivityForStatus(agent.runtimeStatus);
  }

  snapshot(): OfficeSnapshot {
    let walkers = 0;
    let seated = 0;
    let workingNow = 0;
    const list = this.agents.map((a) => {
      if (a.trip && a.mode !== "sit" && a.mode !== "meetSit") walkers++;
      if (a.mode === "sit" || a.mode === "meetSit") seated++;
      if (a.runtimeStatus.status === "working") workingNow++;
      return {
        agentKey: a.agentKey,
        name: a.displayName,
        role: a.role,
        mode: a.mode,
        runtimeStatus: a.runtimeStatus.status,
        x: +a.pos.x.toFixed(2),
        z: +a.pos.z.toFixed(2),
        heading: +a.heading.toFixed(2),
        activity: a.activity,
        speaking: this.simTime < a.speakUntil,
        bubble: this.simTime < a.speakUntil ? a.bubbleText : "",
        trip: a.trip ? a.trip.kind : null,
        reservations: a.reservations.slice(),
      };
    });

    return {
      simTime: +this.simTime.toFixed(1),
      brainState: this.brainState,
      company: {
        legalName: this.config.legalName,
        cnpj: this.config.cnpj,
        companyId: this.config.companyId,
        categories: this.config.categories.slice(),
      },
      brainAuthorization: { ...this.config.brainAuthorization },
      companySelectorPresent: false,
      totalAgents: this.agents.length,
      workingNow,
      walkers,
      seated,
      bubbles: this.speakingCount(),
      meeting: Boolean(this.meeting),
      meetingPhase: this.meeting ? this.meeting.phase : null,
      reservations: Object.keys(this.reservations).length,
      stats: { ...this.stats },
      agents: list,
    };
  }
}
