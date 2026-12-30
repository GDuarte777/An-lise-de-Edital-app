// ═══════════════════════════════════════════════════════════════════════
// MOTOR DE SIMULAÇÃO DO ESCRITÓRIO — A*, OBSTÁCULOS, RESERVAS E ROTINAS
//
// Totalmente desacoplado de WebGL/DOM para permitir testes contínuos
// acelerados de vários minutos em Vitest garantindo:
// - 0 travessias de vidro/parede;
// - 0 penetrações em obstáculos/mesas;
// - Separação mínima entre agentes;
// - Nenhum agente preso ou girando no mesmo local (watchdog + recuperação);
// - Reação direta a mudanças de `AgentRuntimeStatus`.
// ═══════════════════════════════════════════════════════════════════════

import {
  AGENTS_CATALOG,
  AgentRuntimeStatus,
  AgentStatusKind,
  OfficeAgentDefinition,
  OfficeCompanyConfig,
  OfficeSimulationStats,
  OfficeSnapshot,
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
  walkSay?: string;
  replyTarget?: number;
  replyText?: string;
  standSec?: number;
  key?: string;
  activity?: string;
  finalSeat?: { seat: Vec2; facing: number; modeAfter: "sit" | "meetSit" };
}

interface ActiveTrip {
  kind: "visit" | "spot" | "patrol" | "meeting" | "return";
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
  agentId: string;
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
  cooldownUntil: number;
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
  replyAt: number;
  replyTarget: number;
  replyText: string | null;
  riseThen: "stop" | "meetingExit" | null;
  meetingApproach: Vec2 | null;
  replanAfterSidestep: boolean;
  runtimeStatus: AgentRuntimeStatus;
}

interface RectObstacle {
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  r?: undefined;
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
  text: string | null;
  seconds: number;
  priority: number;
  kind: "say" | "ambient";
  expiresAt: number;
}

interface MeetingState {
  queue: Array<{ idx: number; spot: number; at: number; sent: boolean }>;
  phase: "gather" | "seated" | "return";
  gatherDeadline: number;
  endsAt: number;
  returns: Array<{ idx: number; spot: number; at: number; done: boolean }>;
}

const DEPART_ORDER = [1, 5, 9, 2, 6, 11, 3, 8, 13, 4, 7, 12, 10, 14, 16, 0, 15];

const DEFAULT_WORKFLOW: Record<
  number,
  Array<{ to: number; purpose: string; say: string; reply: string }>
> = {
  1: [
    {
      to: 2,
      purpose: "Entregando candidatas à Triagem",
      say: "Triagem, fechei a fatia: termos, páginas e cursor registrados.",
      reply: "Recebido. Filtro com motivo verificável e te devolvo o veredito.",
    },
    {
      to: 3,
      purpose: "Levando candidata ao Analista de Editais",
      say: "Editais, esta candidata passou no filtro. Confere os itens escondidos?",
      reply: "Confiro todos os lotes e te passo as armadilhas.",
    },
  ],
  2: [
    {
      to: 3,
      purpose: "Passando aprovada para leitura do edital",
      say: "Aprovada na triagem. Lê o termo de referência inteiro?",
      reply: "Leio inteiro, inclusive garantia e atestados.",
    },
    {
      to: 4,
      purpose: "Pedindo dossiê e link do PNCP",
      say: "Dossiê, monta a pasta e confere o link oficial desta?",
      reply: "Monto e só fecho com o link aberto na disputa certa.",
    },
  ],
  3: [
    {
      to: 4,
      purpose: "Entregando ficha de exigências",
      say: "Ficha pronta: exigências e armadilhas marcadas para o dossiê.",
      reply: "Perfeito, anexo ao dossiê e confiro o PNCP.",
    },
    {
      to: 5,
      purpose: "Alinhando especificação com o Cotador",
      say: "Cotador, atenção à garantia: é o item que mais reprova.",
      reply: "Anotado. Só produto 100% conforme, com link.",
    },
  ],
  4: [
    {
      to: 5,
      purpose: "Entregando dossiê para cotação",
      say: "Dossiê fechado e PNCP conferido. Pode cotar item a item.",
      reply: "Recebido. Uma cotação só, todos os itens.",
    },
    {
      to: 15,
      purpose: "Levando dossiê para auditoria",
      say: "Auditor, dossiê e link conferidos. Valida antes do selo?",
      reply: "Valido. Sem link certo, não passa.",
    },
  ],
  5: [
    {
      to: 6,
      purpose: "Entregando cotação para o cálculo do piso",
      say: "Cotação completa, link em cada linha. Calcula o piso?",
      reply: "Calculo pela fórmula da conta e te passo o veredito.",
    },
    {
      to: 4,
      purpose: "Conferindo item do dossiê com Dossiê/PNCP",
      say: "Um item da cotação diverge do dossiê. Conferimos juntos?",
      reply: "Conferimos agora, linha a linha.",
    },
  ],
  6: [
    {
      to: 8,
      purpose: "Passando piso fechado para Propostas",
      say: "Piso fechado e interno. Prepara, mas não envia sem ordem.",
      reply: "Preparo conferido e aguardo a ordem do responsável.",
    },
    {
      to: 15,
      purpose: "Mostrando cálculo do piso ao Auditor",
      say: "Auditor, confere a conta do piso antes de eu liberar?",
      reply: "Confiro. Fórmula da conta, sem misturar nada.",
    },
  ],
  7: [
    {
      to: 8,
      purpose: "Entregando pacote documental",
      say: "Pacote documental pronto e dentro da validade.",
      reply: "Recebido. Confiro empresa, itens e valores.",
    },
    {
      to: 11,
      purpose: "Alinhando vencimentos com Prazos",
      say: "Prazos, duas certidões vencem esta semana. Agenda o alerta?",
      reply: "Agendado, sem duplicar alerta.",
    },
  ],
  8: [
    {
      to: 9,
      purpose: "Alinhando proposta com Disputas e Lances",
      say: "Proposta preparada. Sua estratégia de sessão está fechada?",
      reply: "Fechada: posição-alvo, piso e mecanismo testado.",
    },
    {
      to: 16,
      purpose: "Pedindo parecer de Risco antes do envio",
      say: "Risco, valida caixa e prazo antes de qualquer envio?",
      reply: "Valido. Se não fechar, veto com motivo.",
    },
  ],
  9: [
    {
      to: 16,
      purpose: "Conferindo risco da sessão ao vivo",
      say: "Sessão amanhã: risco de caixa e prazo está ok?",
      reply: "Ok com o piso definido. Abaixo disso, para.",
    },
    {
      to: 0,
      purpose: "Levando estratégia da sessão ao Chefe",
      say: "Chefe, estratégia pronta. Falta só a decisão do responsável.",
      reply: "Ótimo. Levo a decisão com piso e posição-alvo.",
    },
  ],
  10: [
    {
      to: 0,
      purpose: "Reportando pós-vitória ao Chefe",
      say: "Chefe, empenho e entrega andando. Recebimento no prazo.",
      reply: "Registra a linha do tempo e me avisa se travar.",
    },
    {
      to: 11,
      purpose: "Alinhando prazos de contrato e entrega",
      say: "Prazos, marca entrega e faturamento na agenda?",
      reply: "Marcado, com alerta antes do vencimento.",
    },
  ],
  11: [
    {
      to: 0,
      purpose: "Levando fila de decisões ao Chefe",
      say: "Chefe, fila de decisões de amanhã organizada por urgência.",
      reply: "Perfeito. Decisão vencendo sem preparo não passa.",
    },
    {
      to: 7,
      purpose: "Cobrando vencimento de documento",
      say: "Documentos, certidão vencendo: já renovou?",
      reply: "Renovando hoje e atualizo o mapa.",
    },
  ],
  12: [
    {
      to: 0,
      purpose: "Apresentando nicho ao Chefe",
      say: "Chefe, nicho menos disputado com CNAE conferido.",
      reply: "Boa. Testa na próxima rodada e mede o retorno.",
    },
    {
      to: 1,
      purpose: "Passando termos novos ao Radar",
      say: "Radar, sinônimos novos do nicho para sua próxima varredura.",
      reply: "Incluo e esgoto as páginas da fatia.",
    },
  ],
  13: [
    {
      to: 15,
      purpose: "Reportando divergência ao Auditor",
      say: "Auditor, achei divergência painel × PNCP. Bloqueia o selo?",
      reply: "Bloqueado até corrigir, com motivo registrado.",
    },
    {
      to: 4,
      purpose: "Conferindo linha do painel com Dossiê/PNCP",
      say: "Esta linha está sem dossiê no painel. É sua?",
      reply: "É minha, completo agora e confiro o link.",
    },
  ],
  14: [
    {
      to: 0,
      purpose: "Entregando relatório da rodada ao Chefe",
      say: "Chefe, antes × depois e lacunas declaradas no relatório.",
      reply: "É assim que eu quero: sem lacuna escondida.",
    },
    {
      to: 15,
      purpose: "Passando log para conferência do Auditor",
      say: "Auditor, log e cursor atualizados para sua conferência.",
      reply: "Confiro e aponto o que faltar.",
    },
  ],
  16: [
    {
      to: 8,
      purpose: "Passando parecer de risco a Propostas",
      say: "Parecer pronto: pode preparar, envio só com ordem.",
      reply: "Entendido. Nada sai sem a ordem registrada.",
    },
    {
      to: 0,
      purpose: "Levando veto fundamentado ao Chefe",
      say: "Chefe, veto fundamentado: motivo e o que destrava, por escrito.",
      reply: "Recebido. Levo ao responsável com as opções.",
    },
  ],
};

const OFFICE_SPOTS: Array<{
  id: string;
  point: Vec2;
  face: number;
  standSec: number;
  purpose: string;
  say: string;
}> = [
  {
    id: "printer",
    point: { x: -15.5, z: -1.15 },
    face: -Math.PI / 2,
    standSec: 5,
    purpose: "Imprimindo a folha da sessão",
    say: "Imprimindo a folha da sessão e já volto para a mesa.",
  },
  {
    id: "water",
    point: { x: 15.7, z: 1.2 },
    face: Math.PI / 2,
    standSec: 4.5,
    purpose: "Pausa rápida no bebedouro",
    say: "Água, respiro e de volta ao edital.",
  },
  {
    id: "board-fluxo",
    point: { x: -16.7, z: -6 },
    face: -Math.PI / 2,
    standSec: 5,
    purpose: "Conferindo o fluxo da rodada no quadro",
    say: "Conferindo o fluxo: radar, triagem, dossiê, cotação.",
  },
  {
    id: "board-sessao",
    point: { x: 16.9, z: -7.0 },
    face: Math.PI / 4,
    standSec: 5,
    purpose: "Conferindo o quadro da sessão ao vivo",
    say: "Posição-alvo, piso e escada de descida: tudo no quadro.",
  },
  {
    id: "board-veto",
    point: { x: 16.75, z: 6 },
    face: Math.PI / 2,
    standSec: 5,
    purpose: "Relendo o quadro de veto fundamentado",
    say: "Motivo escrito e o que destrava. Sem exceção.",
  },
  {
    id: "screen",
    point: { x: -4.4, z: 5.0 },
    face: -Math.PI / 2,
    standSec: 5,
    purpose: "Conferindo o telão da sala de reunião",
    say: "Telão conferido: critérios desta conta, nada de outra.",
  },
];

const COBRANCAS_CHEFE = [
  "Cobertura declarada? Quero termos, páginas e cursor.",
  "Antes × depois no relatório, com lacunas escritas.",
  "Sessão de amanhã tem prioridade sobre cobertura nova.",
  "Quem bloqueia escreve o motivo e o que destrava.",
];

const COBRANCAS_AUDITOR = [
  "Mostra o link do PNCP aberto na disputa certa.",
  "Cotação incompleta não ganha Verificado.",
  "Marca “Genérica” eu derrubo na hora.",
  "Nada de misturar conta, critério ou histórico.",
];

const PATROL_PLAN: Record<number, number[]> = {
  0: [1, 5, 9, 11, 2, 6, 14],
  15: [4, 5, 6, 13, 8, 2, 7],
};

const NAV = { minX: -17.6, maxX: 17.6, minZ: -10.6, maxZ: 10.6, step: 0.5, pad: 0.26 };
const NAV_NX = Math.floor((NAV.maxX - NAV.minX) / NAV.step) + 1;
const NAV_NZ = Math.floor((NAV.maxZ - NAV.minZ) / NAV.step) + 1;

function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function angleDiff(a: number, b: number): number {
  return ((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
}

function initialCooldown(idx: number, base: number): number {
  const rank = DEPART_ORDER.indexOf(idx);
  return base + 2.2 + (rank < 0 ? 16 : rank) * 3.1;
}

export interface OfficeSimCallbacks {
  onLog?: (text: string) => void;
  onToast?: (msg: string) => void;
  onMeetingChanged?: (meetingActive: boolean) => void;
}

export class OfficeSimulation {
  config: OfficeCompanyConfig;
  agents: SimAgent[] = [];
  simTime = 0;
  stats: OfficeSimulationStats;
  meeting: MeetingState | null = null;

  private obstacles: Obstacle[] = [];
  private navStatic: Uint8Array;
  private reservations: Record<string, number> = {};
  private lastDeparture = -10;
  private directorAt = 0;
  private nextPatrol: Record<number, number> = { 0: 38, 15: 92 };
  private patrolRound: Record<number, number> = { 0: 0, 15: 0 };
  private speechQueue: SpeechQueueItem[] = [];
  private lastBubbleStart = -10;
  private nextAmbientSpeech = 3.2;
  private ambientCount = 0;
  private speechCursor = 0;
  private rngSeed = 1234567;
  private callbacks: OfficeSimCallbacks;
  private isNarrowViewport = false;

  constructor(
    config: OfficeCompanyConfig,
    statuses: AgentRuntimeStatus[],
    callbacks: OfficeSimCallbacks = {},
    seed?: number
  ) {
    this.config = config;
    this.callbacks = callbacks;
    this.rngSeed = ((seed ?? Date.now()) >>> 0) || 1;
    this.stats = this.createEmptyStats();

    // Monta os 17 agentes aplicando eventuais overrides de assento/setor da conta
    const seats = this.resolveAgentSeats(config);
    const statusMap = new Map(statuses.map((s) => [s.agent_id, s]));

    this.agents = AGENTS_CATALOG.map((def, idx) => {
      const seatInfo = seats[idx];
      const sector = config.agentSectors[def.role] || config.agentSectors[def.legacyRoleKey] || def.sector;
      const fx = Math.sin(seatInfo.facing);
      const fz = Math.cos(seatInfo.facing);
      const sideX = Math.cos(seatInfo.facing);
      const sideZ = -Math.sin(seatInfo.facing);
      const runtime = statusMap.get(def.agentId) || this.fallbackRuntime(def, config);

      return {
        idx,
        def,
        agentId: def.agentId,
        role: def.role,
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
        cooldownUntil: initialCooldown(idx, 0),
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
        replyAt: 0,
        replyTarget: -1,
        replyText: null,
        riseThen: null,
        meetingApproach: null,
        replanAfterSidestep: false,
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

    if (this.movementEnabled()) {
      this.speak(
        this.agents[0],
        this.previewMode()
          ? "Prévia visual: assim a equipe caminha e conversa."
          : "Bom dia, equipe. Rodada organizada: cada cargo na sua entrega.",
        5.2,
        3
      );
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
    const now = new Date().toISOString();
    return {
      agent_id: def.agentId,
      company_id: cfg.companyId,
      role_name: def.role,
      status: cfg.brainAuthorization.enabled || cfg.stage1VisualPreview ? "working" : "idle",
      current_task: def.defaultTask,
      message: def.defaultSpeech,
      started_at: now,
      updated_at: now,
    };
  }

  private resolveAgentSeats(cfg: OfficeCompanyConfig): Array<{ x: number; z: number; facing: number }> {
    const resolved = AGENTS_CATALOG.map((d) => ({ x: d.seatX, z: d.seatZ, facing: d.facing }));
    if (!cfg.agentSeats) return resolved;

    AGENTS_CATALOG.forEach((def, idx) => {
      const custom = cfg.agentSeats?.[def.role] || cfg.agentSeats?.[def.legacyRoleKey] || cfg.agentSeats?.[def.agentId];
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

  setSeed(n: number): void {
    this.rngSeed = (Number(n) >>> 0) || 1;
  }

  setNarrowViewport(narrow: boolean): void {
    this.isNarrowViewport = narrow;
  }

  private rand(): number {
    this.rngSeed |= 0;
    this.rngSeed = (this.rngSeed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.rngSeed ^ (this.rngSeed >>> 15), 1 | this.rngSeed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  brainEnabled(): boolean {
    return this.config.brainAuthorization.enabled === true;
  }

  /**
   * Prévia visual na Etapa 1: ativa quando `stage1VisualPreview` está ligado
   * e o cérebro ainda não está autorizado — sempre claramente identificada como
   * demonstração/prévia, sem fingir execução real.
   */
  previewMode(): boolean {
    return !this.brainEnabled() && this.config.stage1VisualPreview;
  }

  movementEnabled(): boolean {
    return this.brainEnabled() || this.previewMode();
  }

  private maxWalkers(): number {
    return this.config.movement.maxWalkers;
  }

  private patrolInterval(): number {
    return this.config.movement.patrolIntervalSec;
  }

  private maxBubblesNow(): number {
    return this.isNarrowViewport ? 1 : 2;
  }

  private canAgentWalk(agent: SimAgent): boolean {
    if (!this.movementEnabled()) return false;
    const st = agent.runtimeStatus.status;
    // Agentes offline, bloqueados, com erro ou ociosos nunca simulam trabalho caminhando
    if (st === "offline" || st === "blocked" || st === "error" || st === "idle") {
      return false;
    }
    return true;
  }

  private defaultActivityForStatus(rt: AgentRuntimeStatus): string {
    switch (rt.status) {
      case "working":
        return "Trabalhando na mesa";
      case "waiting":
        return "Aguardando decisão ou etapa";
      case "blocked":
        return rt.block_reason ? `Bloqueado: ${rt.block_reason}` : "Bloqueado — aguardando destravamento";
      case "error":
        return rt.block_reason ? `Erro: ${rt.block_reason}` : "Erro na execução";
      case "done":
        return rt.last_result ? `Concluído: ${rt.last_result}` : "Entrega concluída";
      case "idle":
        return "Aguardando trabalho";
      case "offline":
      default:
        return "Sem sinal";
    }
  }

  /** Atualiza configuração e/ou status em tempo real sem teleportar a equipe à toa. */
  syncConfigAndStatuses(nextConfig: OfficeCompanyConfig, nextStatuses: AgentRuntimeStatus[]): void {
    const prevModeKey = `${this.config.companyId}|${this.brainEnabled()}|${this.previewMode()}`;
    this.config = nextConfig;
    const nextModeKey = `${this.config.companyId}|${this.brainEnabled()}|${this.previewMode()}`;

    const map = new Map(nextStatuses.map((s) => [s.agent_id, s]));
    for (const agent of this.agents) {
      const prevSt = agent.runtimeStatus.status;
      const nextRt = map.get(agent.agentId) || this.fallbackRuntime(agent.def, nextConfig);
      agent.runtimeStatus = nextRt;
      agent.sector =
        nextConfig.agentSectors[agent.role] ||
        nextConfig.agentSectors[agent.def.legacyRoleKey] ||
        agent.def.sector;

      if (!agent.trip) {
        agent.activity = this.defaultActivityForStatus(nextRt);
      }

      // Se agente entrou em offline/blocked/error enquanto caminhava, cancela deslocamento e volta ao posto
      if (
        (nextRt.status === "offline" || nextRt.status === "blocked" || nextRt.status === "error") &&
        agent.trip &&
        agent.trip.phase !== "return"
      ) {
        this.cancelTrip(agent, nextRt.status === "offline" ? "sem sinal" : "status bloqueado/erro");
      }

      // Destaque imediato no balão ao transicionar para blocked/error/done
      if (prevSt !== nextRt.status) {
        if (nextRt.status === "blocked" || nextRt.status === "error") {
          this.showBubble(
            agent,
            nextRt.block_reason || nextRt.message || "Atenção: etapa bloqueada.",
            5.0
          );
        } else if (nextRt.status === "done" && nextRt.last_result) {
          this.showBubble(agent, `Concluído: ${nextRt.last_result}`, 4.6);
        } else if (nextRt.status === "offline") {
          agent.speakUntil = 0;
          agent.bubbleText = "";
        }
      }
    }

    if (prevModeKey !== nextModeKey) {
      this.resetToSeats();
    }
  }

  resetToSeats(): void {
    this.reservations = {};
    this.meeting = null;
    this.lastDeparture = this.simTime - 10;
    this.speechQueue = [];
    this.nextAmbientSpeech = this.simTime + 3.2;
    this.lastBubbleStart = -10;
    this.callbacks.onMeetingChanged?.(false);

    this.agents.forEach((a, i) => {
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
      a.cooldownUntil = initialCooldown(i, this.simTime);
      a.speakUntil = 0;
      a.bubbleCooldownUntil = 0;
      a.bubbleText = "";
      a.replyAt = 0;
      a.prevX = a.pos.x;
      a.prevZ = a.pos.z;
    });

    this.nextPatrol = { 0: this.simTime + 38, 15: this.simTime + 92 };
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

    // Divisórias envidraçadas com portas em x = -12, 0, 12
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

    // Suavização por linha de visão livre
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

  // ── Balões de fala racionados ────────────────────────────────────────

  speakingCount(): number {
    let n = 0;
    for (const a of this.agents) {
      if (this.simTime < a.speakUntil) n++;
    }
    return n;
  }

  private lineForAgent(agent: SimAgent): string {
    const rt = agent.runtimeStatus;
    if (rt.status === "offline") return "";
    if (rt.status === "blocked" || rt.status === "error") {
      return rt.block_reason || rt.message || "Etapa bloqueada — aguardando ação.";
    }
    if (rt.status === "done" && rt.last_result) {
      return `Entrega concluída: ${rt.last_result}`;
    }
    const preview = this.previewMode();
    if (agent.trip && agent.trip.phase === "return") {
      return preview ? "Prévia: voltando ao meu posto." : "Voltando ao meu posto.";
    }
    if (agent.mode === "meetSit") {
      return preview
        ? "Prévia de reunião — sem execução real."
        : "Em reunião: cobertura, piso, veto e decisão.";
    }
    if (agent.trip && agent.mode !== "sit") {
      const stop = agent.trip.stops[agent.trip.stopIndex];
      if (stop?.walkSay) return stop.walkSay;
      return `${preview ? "Prévia: " : ""}${agent.activity}.`;
    }
    if (rt.message) return rt.message;
    if (preview) return agent.def.previewSeatedLine;
    return agent.def.defaultSpeech;
  }

  private showBubble(agent: SimAgent, rawText: string, seconds = 4.6): boolean {
    if (agent.runtimeStatus.status === "offline") return false;
    let text = String(rawText || "").trim();
    if (text.length > 112) text = text.slice(0, 109).trim() + "…";
    if (!text) return false;
    agent.bubbleText = text;
    agent.speakUntil = this.simTime + Math.max(3.8, Math.min(5.2, seconds));
    agent.bubbleCooldownUntil = agent.speakUntil + 2.2;
    this.lastBubbleStart = this.simTime;
    agent.gesture = 1;
    this.stats.bubblesShown++;
    this.stats.maxBubbles = Math.max(this.stats.maxBubbles, this.speakingCount());
    return true;
  }

  speak(
    agent: SimAgent,
    text: string | null,
    seconds = 4.6,
    priority = 1,
    kind: "say" | "ambient" = "say"
  ): boolean {
    if (!this.movementEnabled()) return false;
    if (agent.runtimeStatus.status === "offline") return false;
    if (this.simTime < agent.bubbleCooldownUntil) return false;
    if (this.speakingCount() < this.maxBubblesNow() && this.simTime >= this.lastBubbleStart + 0.9) {
      return this.showBubble(agent, kind === "ambient" ? this.lineForAgent(agent) : text || "", seconds);
    }
    for (const q of this.speechQueue) {
      if (q.agent === agent && q.kind === kind) return false;
    }
    if (this.speechQueue.length >= 4) {
      if (priority < 2) return false;
      this.speechQueue.sort((a, b) => a.priority - b.priority);
      this.speechQueue.shift();
    }
    this.speechQueue.push({
      agent,
      text,
      seconds,
      priority,
      kind,
      expiresAt: this.simTime + 7,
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
      this.showBubble(q.agent, q.kind === "ambient" ? this.lineForAgent(q.agent) : q.text || "", q.seconds);
    }
  }

  private ambientSpeech(): void {
    if (!this.movementEnabled() || this.simTime < this.nextAmbientSpeech) return;
    this.nextAmbientSpeech = this.simTime + 8 + this.rand() * 4;
    this.ambientCount++;
    const wantWalker = this.ambientCount % 2 === 0;
    for (let k = 0; k < this.agents.length; k++) {
      const agent = this.agents[(this.speechCursor + k) % this.agents.length];
      if (this.simTime < agent.bubbleCooldownUntil || agent.runtimeStatus.status === "offline") {
        continue;
      }
      const walking =
        Boolean(agent.trip) && agent.mode !== "sit" && agent.mode !== "meetSit" && agent.mode !== "stand";
      const seated = agent.mode === "sit" || agent.mode === "meetSit";
      if (wantWalker ? walking : seated) {
        this.speechCursor = (agent.idx + 1) % this.agents.length;
        this.speak(agent, null, 4.6, 1, "ambient");
        return;
      }
    }
  }

  // ── Log helper ───────────────────────────────────────────────────────

  private logTrip(text: string): void {
    const prefix = this.previewMode() ? "Prévia visual: " : "";
    this.callbacks.onLog?.(`${prefix}${text}`);
  }

  // ── Máquina de viagens e diretor ─────────────────────────────────────

  activeWalkers(): number {
    let n = 0;
    for (const a of this.agents) {
      if (a.trip && a.mode !== "sit" && a.mode !== "meetSit") n++;
    }
    return n;
  }

  private roleIndex(nameOrId: string | number): number {
    if (typeof nameOrId === "number") return nameOrId >= 0 && nameOrId < this.agents.length ? nameOrId : -1;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.role === nameOrId || a.def.legacyRoleKey === nameOrId || a.agentId === nameOrId) {
        return i;
      }
    }
    return -1;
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
    this.lastDeparture = this.simTime;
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
      this.logTrip(`${agent.role} cancelou o deslocamento: destino sem rota livre. Voltando ao posto.`);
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
      agent.timer = 3.5;
      agent.leg = { type: "retryHome" };
      agent.activity = "Aguardando corredor livre para voltar";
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
    agent.cooldownUntil = this.simTime + (this.previewMode() ? 34 : 44) + this.rand() * 42;
    if (agent.idx === 0 || agent.idx === 15) {
      this.nextPatrol[agent.idx] = this.simTime + this.patrolInterval() * (0.8 + this.rand() * 0.45);
    }
    if (kind && kind !== "return") this.stats.tripsCompleted++;
  }

  private cancelTrip(agent: SimAgent, reason: string): void {
    if (!agent.trip || agent.trip.phase === "return") return;
    this.stats.cancellations++;
    this.releaseStopKeys(agent);
    this.logTrip(`${agent.role} interrompeu o deslocamento (${reason}) e volta ao posto.`);
    agent.trip.stops = [];
    agent.trip.stopIndex = 0;
    agent.trip.kind = "return";
    agent.trip.startedAt = this.simTime;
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
      agent.timer = stop.standSec || 5;
      if (agent.trip) agent.trip.phase = "talk";
      if (stop.say) this.speak(agent, stop.say, 5, 2);
      if (stop.replyTarget != null && stop.replyText) {
        agent.replyAt = this.simTime + 2.6;
        agent.replyTarget = stop.replyTarget;
        agent.replyText = stop.replyText;
      }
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
    if (!agent.trip) {
      agent.mode = "sit";
      return;
    }
    const stop = agent.trip.stops[agent.trip.stopIndex];
    if (stop?.key) this.release(stop.key, agent);
    agent.trip.stopIndex++;
    if (agent.trip.stopIndex < agent.trip.stops.length) this.beginStop(agent);
    else this.returnHome(agent);
  }

  private workflowOptions(agent: SimAgent) {
    const configured =
      this.config.workflow?.[agent.role] || this.config.workflow?.[agent.def.legacyRoleKey];
    if (Array.isArray(configured) && configured.length) {
      const out: Array<{ to: number; purpose: string; say: string; reply: string }> = [];
      for (const item of configured) {
        const to =
          typeof item === "string"
            ? this.roleIndex(item)
            : item && item.to != null
            ? this.roleIndex(item.to)
            : -1;
        if (to < 0 || to === agent.idx || !this.agents[to]) continue;
        out.push({
          to,
          purpose:
            (typeof item === "object" && item.purpose) || `Alinhando entrega com ${this.agents[to].role}`,
          say:
            (typeof item === "object" && item.say) ||
            `Passando para alinhar a entrega com você, ${this.agents[to].shortLabel}.`,
          reply:
            (typeof item === "object" && item.reply) || "Recebido. Registro e te devolvo o andamento.",
        });
      }
      if (out.length) return out;
    }
    return (DEFAULT_WORKFLOW[agent.idx] || []).slice();
  }

  private tryVisit(agent: SimAgent): boolean {
    let options = this.workflowOptions(agent);
    if (!options.length) return false;
    const rot = Math.floor(this.simTime / 47 + agent.idx) % options.length;
    options = options.slice(rot).concat(options.slice(0, rot));

    for (const opt of options) {
      const target = this.agents[opt.to];
      if (!this.seatedAndFree(target) || target.runtimeStatus.status === "offline") continue;
      const key = `visit:${opt.to}`;
      if (this.isReservedByOther(key, agent)) continue;
      if (!this.destinationFree(target.visitPoint, agent.idx, opt.to)) continue;
      if (!this.reserve(key, agent)) continue;

      const face = Math.atan2(target.seat.x - target.visitPoint.x, target.seat.z - target.visitPoint.z);
      const preview = this.previewMode();
      this.startTrip(
        agent,
        [
          {
            point: { ...target.visitPoint },
            face,
            say: preview ? `Prévia: alinhamento com ${target.shortLabel}.` : opt.say,
            walkSay: preview ? `Prévia: a caminho de ${target.shortLabel}.` : `A caminho de ${target.shortLabel}.`,
            replyTarget: opt.to,
            replyText: preview ? "Prévia: recebido, obrigado." : opt.reply,
            standSec: 5.5 + this.rand() * 2,
            key,
          },
        ],
        opt.purpose,
        "visit"
      );
      this.logTrip(`${agent.role} levantou para: ${opt.purpose.toLowerCase()} (${target.shortLabel}).`);
      return true;
    }
    return false;
  }

  private trySpot(agent: SimAgent): boolean {
    const rot = Math.floor(this.simTime / 31 + agent.idx * 2) % OFFICE_SPOTS.length;
    const order = OFFICE_SPOTS.slice(rot).concat(OFFICE_SPOTS.slice(0, rot));
    for (const spot of order) {
      const key = `spot:${spot.id}`;
      if (this.isReservedByOther(key, agent)) continue;
      if (!this.destinationFree(spot.point, agent.idx, -1)) continue;
      if (!this.reserve(key, agent)) continue;
      const preview = this.previewMode();
      this.startTrip(
        agent,
        [
          {
            point: { ...spot.point },
            face: spot.face,
            say: preview ? `Prévia: ${spot.purpose.toLowerCase()}.` : spot.say,
            walkSay: preview ? `Prévia: a caminho — ${spot.purpose.toLowerCase()}.` : `${spot.purpose}.`,
            standSec: spot.standSec,
            key,
          },
        ],
        spot.purpose,
        "spot"
      );
      this.logTrip(`${agent.role} levantou para: ${spot.purpose.toLowerCase()}.`);
      return true;
    }
    return false;
  }

  private startPatrol(agent: SimAgent): boolean {
    const configuredStops =
      this.config.patrolStops &&
      (agent.idx === 0 ? this.config.patrolStops.chief : this.config.patrolStops.auditor);
    let plan = PATROL_PLAN[agent.idx] || [];
    if (Array.isArray(configuredStops) && configuredStops.length) {
      const mapped = configuredStops
        .map((n) => this.roleIndex(n))
        .filter((i) => i >= 0 && i !== agent.idx);
      if (mapped.length >= 2) plan = mapped;
    }

    const round = this.patrolRound[agent.idx]++;
    const stops: TripStop[] = [];
    const lines = agent.idx === 0 ? COBRANCAS_CHEFE : COBRANCAS_AUDITOR;
    for (let i = 0; i < plan.length && stops.length < 3; i++) {
      const target = this.agents[plan[(round * 3 + i) % plan.length]];
      if (!this.seatedAndFree(target)) continue;
      const key = `visit:${target.idx}`;
      if (this.isReservedByOther(key, agent) || !this.destinationFree(target.visitPoint, agent.idx, target.idx)) {
        continue;
      }
      if (!this.reserve(key, agent)) continue;
      const preview = this.previewMode();
      stops.push({
        point: { ...target.visitPoint },
        face: Math.atan2(target.seat.x - target.visitPoint.x, target.seat.z - target.visitPoint.z),
        say: preview ? `Prévia: ronda de conferência com ${target.shortLabel}.` : lines[(round + i) % lines.length],
        walkSay: preview ? `Prévia: ronda até ${target.shortLabel}.` : `Ronda: próximo, ${target.shortLabel}.`,
        replyTarget: target.idx,
        replyText: preview ? "Prévia: conferido, obrigado." : "Entendido. Registro, ajusto e te mostro a evidência.",
        standSec: 5,
        key,
        activity: `${agent.idx === 0 ? "Ronda de cobrança: " : "Ronda de auditoria: "}${target.shortLabel}`,
      });
    }

    if (stops.length < 2) {
      stops.forEach((s) => s.key && this.release(s.key, agent));
      this.nextPatrol[agent.idx] = this.simTime + 16;
      return false;
    }

    this.stats.patrols++;
    this.startTrip(
      agent,
      stops,
      agent.idx === 0 ? "Ronda de cobrança pelas salas" : "Ronda de auditoria pelas salas",
      "patrol"
    );
    this.logTrip(`${agent.role} saiu em ronda com paradas diante de funcionários específicos.`);
    return true;
  }

  private director(): void {
    if (!this.movementEnabled()) return;
    if (this.simTime < this.directorAt) return;
    this.directorAt = this.simTime + 0.4;
    this.stats.maxWalkers = Math.max(this.stats.maxWalkers, this.activeWalkers());
    if (this.meeting) {
      this.processMeeting();
      return;
    }
    if (this.activeWalkers() >= this.maxWalkers() || this.simTime - this.lastDeparture < 3) return;

    // Rondas do Chefe (0) e Auditor (15), nunca ambos simultaneamente
    for (let p = 0; p < 2; p++) {
      const patroller = this.agents[p === 0 ? 0 : 15];
      const other = this.agents[p === 0 ? 15 : 0];
      if (
        this.canAgentWalk(patroller) &&
        this.simTime >= this.nextPatrol[patroller.idx] &&
        this.seatedAndFree(patroller) &&
        !other.trip
      ) {
        if (this.activeWalkers() < this.maxWalkers()) {
          if (this.startPatrol(patroller)) return;
        } else {
          return;
        }
      }
    }

    const candidates = this.agents
      .filter(
        (a) =>
          a.idx !== 0 &&
          a.idx !== 15 &&
          this.canAgentWalk(a) &&
          this.seatedAndFree(a) &&
          this.simTime >= a.cooldownUntil
      )
      .sort((a, b) => a.cooldownUntil - b.cooldownUntil);

    for (const agent of candidates) {
      const went =
        this.rand() < 0.18
          ? this.trySpot(agent) || this.tryVisit(agent)
          : this.tryVisit(agent) || this.trySpot(agent);
      if (went) return;
      agent.cooldownUntil = this.simTime + 14;
    }
  }

  // ── Reunião agora ────────────────────────────────────────────────────

  callMeeting(): boolean {
    if (!this.movementEnabled()) {
      this.callbacks.onToast?.("Cérebro desligado nesta conta — ative a prévia visual ou aguarde autorização explícita.");
      this.callbacks.onLog?.(
        "Cérebro desligado. Nenhum agente executa trabalho nesta conta até a autorização explícita ser registrada."
      );
      return false;
    }
    if (this.meeting) {
      this.callbacks.onToast?.("A reunião já está em andamento.");
      return false;
    }

    let ids = [0, 1, 5, 6, 9, 11, 15, 16];
    if (this.config.meetingParticipants?.length) {
      const mapped: number[] = [];
      for (const n of this.config.meetingParticipants) {
        const i = this.roleIndex(n);
        if (i >= 0 && !mapped.includes(i)) mapped.push(i);
      }
      if (mapped.length >= 2) ids = mapped.slice(0, 8);
    }

    // Filtra apenas agentes que podem participar (não offline)
    ids = ids.filter((id) => this.agents[id]?.runtimeStatus.status !== "offline");
    if (ids.length < 2) {
      this.callbacks.onToast?.("Não há agentes disponíveis com sinal ativo para reunião.");
      return false;
    }

    const spotFor: Record<number, number> = {};
    let nextSpot = 0;
    ids.forEach((id) => {
      if (id === 0) spotFor[id] = 7;
      else spotFor[id] = nextSpot++;
    });

    const queue: MeetingState["queue"] = [];
    for (let i = 0; i < ids.length; i++) {
      const spotIdx = spotFor[ids[i]];
      const key = `meeting:${spotIdx}`;
      if (!this.reserve(key, this.agents[ids[i]])) {
        queue.forEach((q) => this.release(`meeting:${q.spot}`, this.agents[q.idx]));
        this.callbacks.onToast?.("Sala de reunião ocupada agora. Tente em instantes.");
        return false;
      }
      queue.push({ idx: ids[i], spot: spotIdx, at: this.simTime + i * 1.7, sent: false });
    }

    this.meeting = {
      queue,
      phase: "gather",
      gatherDeadline: this.simTime + 75,
      endsAt: 0,
      returns: [],
    };
    this.stats.meetings++;
    this.callbacks.onMeetingChanged?.(true);

    this.speak(
      this.agents[0],
      this.previewMode()
        ? "Prévia visual de reunião — sem execução real."
        : `Reunião rápida: cobertura, piso, veto e próxima decisão de ${this.config.approverName}.`,
      5.2,
      3
    );
    this.logTrip(
      "Reunião chamada pelo Chefe. Participantes a caminho, um de cada vez, cada um para sua cadeira reservada."
    );
    this.callbacks.onToast?.(
      this.previewMode()
        ? "Prévia visual de reunião — a equipe está se reunindo na sala da Chefia."
        : "Reunião chamada — a equipe está se reunindo na sala da Chefia."
    );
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
              walkSay: this.previewMode() ? "Prévia: a caminho da sala de reunião." : "A caminho da reunião.",
              activity: "Em reunião na sala da Chefia",
            },
          ],
          agent.idx === 0 ? "Conduzindo a reunião" : "A caminho da reunião",
          "meeting"
        );
        q.sent = true;
      }

      const allSeated = m.queue.every((item) => this.agents[item.idx].mode === "meetSit");
      if (allSeated) {
        m.phase = "seated";
        m.endsAt = this.simTime + 26;
        m.queue.forEach((item) => {
          this.agents[item.idx].activity = "Em reunião na sala da Chefia";
        });
        this.speak(
          this.agents[0],
          this.previewMode()
            ? "Prévia: todos sentados na sala de reunião."
            : "Todos a postos. Cobertura, piso, veto e decisão — nessa ordem.",
          5.2,
          3
        );
        this.logTrip(
          `Reunião em andamento com todos sentados. O restante da equipe segue ${
            this.previewMode() ? "na prévia visual." : "trabalhando nas mesas."
          }`
        );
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
        at: this.simTime + i * 1.5,
        done: false,
      }));
      this.logTrip("Reunião encerrada. Cada participante volta ao seu posto, sem aglomeração na porta.");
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
        this.logTrip(
          "Equipe de volta aos postos. A maioria segue sentada; deslocamentos só com propósito, em rodízio."
        );
      }
    }
  }

  // ── Recuperação de agente parado/preso ───────────────────────────────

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
      agent.activity = "Aguardando corredor livre para voltar";
      agent.recoveryStage = 0;
    } else {
      this.cancelTrip(agent, reason);
      agent.recoveryStage = 0;
    }
  }

  // ── Atualização por agente e passo da simulação ──────────────────────

  private turnToward(agent: SimAgent, target: number, maxRate: number, dt: number): void {
    const d = angleDiff(target, agent.heading);
    const step = Math.max(-maxRate * dt, Math.min(maxRate * dt, d));
    agent.heading = angleDiff(agent.heading + step, 0);
  }

  private updateAgent(agent: SimAgent, dt: number): void {
    if (agent.replyAt && this.simTime >= agent.replyAt) {
      const target = this.agents[agent.replyTarget];
      if (target && (target.mode === "sit" || target.mode === "stand" || target.mode === "meetSit")) {
        this.speak(target, agent.replyText, 4.6, 2);
      }
      agent.replyAt = 0;
      agent.replyText = null;
    }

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
      const tripLimit = agent.trip.kind === "patrol" ? 230 : 130;
      if (this.simTime - agent.trip.startedAt > tripLimit) {
        this.cancelTrip(agent, "tempo máximo do deslocamento");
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
          if (o.mode === "stand" || otherPriority < myPriority) {
            yieldFactor = Math.min(yieldFactor, 0.12);
          } else {
            yieldFactor = Math.min(yieldFactor, 0.45);
          }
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
    this.director();
    this.processSpeechQueue();
    this.ambientSpeech();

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

    // Garantia de separação mínima sem empurrar ninguém para dentro de vidro/mesa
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

    // Monitoramento de aglomeração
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

  /** Avança N segundos em passos fixos de 1/30 s (útil para testes contínuos). */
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
    const rt = agent.runtimeStatus;
    if (rt.status === "offline") return "Sem sinal";
    if (rt.status === "blocked") {
      return rt.block_reason ? `Bloqueado · ${rt.block_reason}` : "Bloqueado";
    }
    if (rt.status === "error") {
      return rt.block_reason ? `Erro · ${rt.block_reason}` : "Erro na execução";
    }
    if (rt.status === "done") {
      return rt.last_result ? `Concluído · ${rt.last_result}` : "Entrega concluída";
    }
    if (this.previewMode()) {
      return agent.trip
        ? `Prévia visual: ${agent.activity}`
        : rt.status === "waiting"
        ? "Prévia visual · aguardando ordem"
        : "Prévia visual — cérebro desligado";
    }
    if (!this.brainEnabled()) {
      return "Cérebro desligado — aguardando autorização";
    }
    if (agent.mode === "meetSit") return "Em reunião na sala da Chefia";
    if (agent.trip) return agent.activity;
    const configured =
      this.config.statuses[agent.role] || this.config.statuses[agent.def.legacyRoleKey];
    if (configured) return configured;
    if (rt.status === "waiting") return "Aguardando decisão ou próxima etapa";
    if (rt.status === "idle") return "Aguardando trabalho";
    if (agent.idx === 8) return "Trabalhando na mesa · aguardando ordem para enviar";
    if (agent.idx === 15) return "Trabalhando na mesa · conferindo regras";
    return "Trabalhando na mesa";
  }

  snapshot(): OfficeSnapshot {
    let walkers = 0;
    let seated = 0;
    const list = this.agents.map((a) => {
      if (a.trip && a.mode !== "sit" && a.mode !== "meetSit") walkers++;
      if (a.mode === "sit" || a.mode === "meetSit") seated++;
      return {
        agentId: a.agentId,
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
      company: {
        legalName: this.config.legalName,
        cnpj: this.config.cnpj,
        isDemo: this.config.isDemo,
        companyId: this.config.companyId,
        categories: this.config.categories.slice(),
      },
      brainAuthorization: { ...this.config.brainAuthorization },
      companySelectorPresent: false,
      walkers,
      seated,
      preview: this.previewMode(),
      bubbles: this.speakingCount(),
      meeting: Boolean(this.meeting),
      meetingPhase: this.meeting ? this.meeting.phase : null,
      reservations: Object.keys(this.reservations).length,
      stats: { ...this.stats },
      agents: list,
    };
  }
}
