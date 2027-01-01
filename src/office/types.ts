// ═══════════════════════════════════════════════════════════════════════
// ESCRITÓRIO DOS AGENTES DE LICITAÇÕES — CONTRATOS ETAPA 2 (SUPABASE REAL)
//
// Alinhado exatamente às 6 tabelas existentes no Supabase da Horasis:
// - public.dados_empresa
// - public.agent_brain_authorizations
// - public.agent_office_config
// - public.agent_status
// - public.agent_tasks
// - public.agent_events
// E às 17 chaves oficiais dos agentes.
// ═══════════════════════════════════════════════════════════════════════

export type AgentStatusKind =
  | "idle"
  | "queued"
  | "working"
  | "waiting"
  | "blocked"
  | "completed"
  | "failed"
  | "offline";

export type AgentTaskStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type BrainConnectionState = "disabled" | "no_signal" | "connected";

export type OfficeRoomId =
  | "all"
  | "captacao"
  | "preparo"
  | "execucao"
  | "suporte"
  | "reuniao"
  | "controle";

/** Chaves oficiais dos 17 agentes no banco de dados Supabase / Muse. */
export type OfficialAgentKey =
  | "chefe"
  | "radar"
  | "triagem"
  | "editais"
  | "dossie_pncp"
  | "cotacao"
  | "viabilidade"
  | "documentos"
  | "propostas"
  | "lances"
  | "prazos"
  | "pos_vitoria"
  | "mercado"
  | "horasis_cockpit"
  | "memoria_relatorios"
  | "auditoria"
  | "risco";

// ── Linhas reais das tabelas Supabase ──────────────────────────────────

export interface DbDadosEmpresaRow {
  user_id: string;
  razon_social?: string | null;
  cnpj?: string | null;
  email?: string | null;
}

export interface DbBrainAuthorizationRow {
  user_id: string;
  gabriel_authorized: boolean;
  account_authorized: boolean;
  scope?: string | null;
  authorized_at?: string | null;
  revoked_at?: string | null;
}

export interface DbOfficeConfigRow {
  user_id: string;
  config: Record<string, unknown> | null;
}

export interface DbAgentTaskRow {
  id: string;
  user_id: string;
  requested_by?: string | null;
  title: string;
  description?: string | null;
  agent_key?: string | null;
  priority?: number | null;
  status: AgentTaskStatus;
  result?: string | null;
  error?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
  updated_at?: string | null;
}

export interface DbAgentStatusRow {
  user_id: string;
  agent_key: string;
  agent_name?: string | null;
  role?: string | null;
  status: AgentStatusKind | string;
  task_id?: string | null;
  task_title?: string | null;
  message?: string | null;
  progress?: number | null;
  metadata?: Record<string, unknown> | null;
  last_seen_at?: string | null;
}

export interface DbAgentEventRow {
  id: string;
  user_id: string;
  agent_key?: string | null;
  task_id?: string | null;
  event_type: string;
  message?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

// ── Estado efetivo em tempo real por agente ────────────────────────────

export interface AgentRuntimeStatus {
  agent_key: OfficialAgentKey;
  company_id: string;
  agent_name: string;
  role_name: string;
  status: AgentStatusKind;
  raw_status: AgentStatusKind;
  task_id: string | null;
  task_title: string;
  message: string;
  progress: number | null;
  metadata: Record<string, unknown> | null;
  last_seen_at: string | null;
  block_reason: string | null;
  last_result: string | null;
  is_stale: boolean;
  has_db_record: boolean;
}

export interface OfficeBrainAuthorization {
  enabled: boolean;
  gabrielAuthorized: boolean;
  accountAuthorized: boolean;
  scope: string;
  authorizedAt: string;
  revokedAt: string;
}

export interface OfficeMovementConfig {
  maxWalkers: number;
  pace: number;
  patrolIntervalSec: number;
}

export interface OfficeAgentSeatOverride {
  x: number;
  z: number;
  facing?: number;
}

export interface OfficeCompanyConfig {
  accountUserId: string;
  companyId: string;
  /** Exatamente `dados_empresa.razon_social` (ou vazio se não cadastrado). */
  legalName: string;
  hasRegisteredLegalName: boolean;
  cnpj: string;
  hasRegisteredCnpj: boolean;
  logoUrl: string;
  accent: string;
  accent2: string;
  approverName: string;
  schedule: string;
  routines: string[];
  categories: string[];
  rules: string[];
  screenLines: string[];
  movement: OfficeMovementConfig;
  brainAuthorization: OfficeBrainAuthorization;
  agentSeats: Record<string, OfficeAgentSeatOverride> | null;
  agentSectors: Record<string, string>;
}

/** Subconjunto editável gravado em `public.agent_office_config.config` (JSONB). */
export interface EditableOfficeConfigPayload {
  logoUrl: string;
  accent: string;
  accent2: string;
  approverName: string;
  schedule: string;
  routines: string[];
  categories: string[];
  rules: string[];
  screenLines: string[];
  movement: OfficeMovementConfig;
  agentSectors: Record<string, string>;
}

export type HairStyle = "short" | "curly" | "long" | "bun" | "mohawk" | "bald";

export interface OfficeAgentDefinition {
  idx: number;
  agentKey: OfficialAgentKey;
  /** Nome oficial do cargo (os 17 cargos oficiais da Horasis). */
  role: string;
  /** Nome curto exibido na plaquinha 3D flutuante. */
  shortLabel: string;
  sector: string;
  roomId: Exclude<OfficeRoomId, "all">;
  shirt: number;
  skin: number;
  hair: number;
  hairStyle: HairStyle;
  seatX: number;
  seatZ: number;
  facing: number;
  mission: string;
  delivery: string;
  chargedBy: string;
}

export interface OfficeRoomView {
  id: OfficeRoomId;
  name: string;
  target: [number, number, number];
  pos: [number, number, number];
}

export const OFFICE_ROOMS: Record<OfficeRoomId, OfficeRoomView> = {
  all: { id: "all", name: "Visão geral", target: [-1.5, 0, 0], pos: [19.5, 19, 25] },
  captacao: { id: "captacao", name: "Captação", target: [-12.5, 0, -6], pos: [-12.5, 15, 7] },
  preparo: { id: "preparo", name: "Preparo", target: [0, 0, -6], pos: [0, 15, 7] },
  execucao: { id: "execucao", name: "Execução", target: [12, 0, -6], pos: [12, 15, 7] },
  suporte: { id: "suporte", name: "Suporte", target: [-12.5, 0, 6], pos: [-12.5, 15, 19] },
  reuniao: { id: "reuniao", name: "Reunião / Chefia", target: [0, 0, 5.5], pos: [0, 14, 19] },
  controle: { id: "controle", name: "Controle", target: [12.5, 0, 6], pos: [12.5, 15, 19] },
};

export const OFFICE_ROOM_ORDER: OfficeRoomId[] = [
  "all",
  "captacao",
  "preparo",
  "execucao",
  "suporte",
  "reuniao",
  "controle",
];

/** Os 17 cargos oficiais e suas chaves exatas no banco Supabase / Muse. */
export const AGENTS_CATALOG: OfficeAgentDefinition[] = [
  {
    idx: 0,
    agentKey: "chefe",
    role: "Chefe de Licitações",
    shortLabel: "Chefe de Licitações",
    sector: "Reunião / Chefia",
    roomId: "reuniao",
    shirt: 0x14294d,
    skin: 0xc68863,
    hair: 0x1c1714,
    hairStyle: "short",
    seatX: 0,
    seatZ: 9.3,
    facing: Math.PI,
    mission: "Gerir a equipe, distribuir tarefas, cobrar entregas e levar ao responsável pela conta só as decisões críticas.",
    delivery: "Plano da rodada e relatório final",
    chargedBy: "Responsável pela conta",
  },
  {
    idx: 1,
    agentKey: "radar",
    role: "Radar e Buscas",
    shortLabel: "Radar e Buscas",
    sector: "Captação",
    roomId: "captacao",
    shirt: 0x0e9f7a,
    skin: 0x8d5524,
    hair: 0x111111,
    hairStyle: "curly",
    seatX: -14.5,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Procurar disputas nas fontes autorizadas, expandir sinônimos e esgotar as páginas planejadas.",
    delivery: "Candidatas com cobertura e cursor salvo",
    chargedBy: "Chefe e Auditor",
  },
  {
    idx: 2,
    agentKey: "triagem",
    role: "Triagem e Filtros",
    shortLabel: "Triagem e Filtros",
    sector: "Captação",
    roomId: "captacao",
    shirt: 0x2f80ed,
    skin: 0xf1c27d,
    hair: 0x4a2c14,
    hairStyle: "long",
    seatX: -10.5,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Aplicar filtros duros e separar aprovadas, atenção e descartadas com motivo verificável.",
    delivery: "Veredito entra / atenção / fora",
    chargedBy: "Auditor",
  },
  {
    idx: 3,
    agentKey: "editais",
    role: "Analista de Editais e Termos de Referência",
    shortLabel: "Analista de Editais",
    sector: "Captação",
    roomId: "captacao",
    shirt: 0xf2994a,
    skin: 0xffdbac,
    hair: 0x2b2118,
    hairStyle: "bun",
    seatX: -14.5,
    seatZ: -4.15,
    facing: Math.PI,
    mission: "Ler edital, termo de referência e anexos, verificando todos os itens, lotes e armadilhas.",
    delivery: "Ficha de exigências e armadilhas",
    chargedBy: "Auditor",
  },
  {
    idx: 4,
    agentKey: "dossie_pncp",
    role: "Dossiê e Conferência PNCP",
    shortLabel: "Dossiê e PNCP",
    sector: "Captação",
    roomId: "captacao",
    shirt: 0x9b51e0,
    skin: 0xe0ac69,
    hair: 0x191919,
    hairStyle: "short",
    seatX: -10.5,
    seatZ: -4.15,
    facing: Math.PI,
    mission: "Garantir dossiê completo e link oficial do PNCP aberto e conferido na disputa certa.",
    delivery: "Dossiê + link PNCP conferido",
    chargedBy: "Auditor",
  },
  {
    idx: 5,
    agentKey: "cotacao",
    role: "Cotador Manual",
    shortLabel: "Cotador Manual",
    sector: "Preparo",
    roomId: "preparo",
    shirt: 0xeb5757,
    skin: 0xc68863,
    hair: 0x3a2410,
    hairStyle: "mohawk",
    seatX: -3.6,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Achar o produto mais barato 100% conforme, com marca/modelo reais e link em toda linha.",
    delivery: "Cotação única completa e selo Verificado",
    chargedBy: "Auditor",
  },
  {
    idx: 6,
    agentKey: "viabilidade",
    role: "Viabilidade, Imposto e Preço-Piso",
    shortLabel: "Viabilidade e Piso",
    sector: "Preparo",
    roomId: "preparo",
    shirt: 0x219653,
    skin: 0x8d5524,
    hair: 0x0f0f0f,
    hairStyle: "bald",
    seatX: 0,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Calcular custo, imposto, lucro e piso pela fórmula definida nesta conta.",
    delivery: "Piso por item/grupo e veredito",
    chargedBy: "Chefe e Auditor",
  },
  {
    idx: 7,
    agentKey: "documentos",
    role: "Documentos e Habilitação",
    shortLabel: "Documentos e Hab.",
    sector: "Preparo",
    roomId: "preparo",
    shirt: 0x56ccf2,
    skin: 0xf1c27d,
    hair: 0x6b4423,
    hairStyle: "long",
    seatX: 3.6,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Controlar certidões, vencimentos e pacotes documentais do CNPJ desta conta.",
    delivery: "Mapa de vencimentos e pacote pronto",
    chargedBy: "Prazos e Chefe",
  },
  {
    idx: 8,
    agentKey: "propostas",
    role: "Propostas e Portais",
    shortLabel: "Propostas e Portais",
    sector: "Execução",
    roomId: "execucao",
    shirt: 0x2d9cdb,
    skin: 0xe0ac69,
    hair: 0x221812,
    hairStyle: "short",
    seatX: 10,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Preparar propostas e, só com ordem explícita, cadastrar conferindo empresa, itens e valores.",
    delivery: "Proposta conferida ou preparo aguardando ordem",
    chargedBy: "Risco e Auditor",
  },
  {
    idx: 9,
    agentKey: "lances",
    role: "Disputas e Lances",
    shortLabel: "Disputas e Lances",
    sector: "Execução",
    roomId: "execucao",
    shirt: 0xd64545,
    skin: 0xffdbac,
    hair: 0x111111,
    hairStyle: "curly",
    seatX: 13.9,
    seatZ: -7.7,
    facing: Math.PI,
    mission: "Preparar estratégia, posição-alvo, piso e mecanismo testado para cada sessão.",
    delivery: "Folha de estratégia da sessão",
    chargedBy: "Risco e Chefe",
  },
  {
    idx: 10,
    agentKey: "pos_vitoria",
    role: "Pós-Vitória, Contratos e Entrega",
    shortLabel: "Pós-Vitória e Contratos",
    sector: "Execução",
    roomId: "execucao",
    shirt: 0x27ae60,
    skin: 0xc68863,
    hair: 0x4a2c14,
    hairStyle: "bun",
    seatX: 11.95,
    seatZ: -4.15,
    facing: Math.PI,
    mission: "Acompanhar homologação, empenho, contrato, entrega, faturamento e recebimento.",
    delivery: "Linha do tempo pós-vitória",
    chargedBy: "Chefe",
  },
  {
    idx: 11,
    agentKey: "prazos",
    role: "Prazos, Agenda e Alertas",
    shortLabel: "Prazos e Alertas",
    sector: "Suporte",
    roomId: "suporte",
    shirt: 0xf2c94c,
    skin: 0x8d5524,
    hair: 0x191919,
    hairStyle: "short",
    seatX: -14.5,
    seatZ: 7.7,
    facing: 0,
    mission: "Monitorar sessões, vencimentos e decisões pendentes, sem alerta duplicado ou atrasado.",
    delivery: "Agenda do dia seguinte e fila de decisões",
    chargedBy: "Chefe",
  },
  {
    idx: 12,
    agentKey: "mercado",
    role: "Concorrentes e Mercado",
    shortLabel: "Concorrentes e Mercado",
    sector: "Suporte",
    roomId: "suporte",
    shirt: 0x6fcf97,
    skin: 0xf1c27d,
    hair: 0x2b2118,
    hairStyle: "long",
    seatX: -10.5,
    seatZ: 7.7,
    facing: 0,
    mission: "Pesquisar nichos menos disputados, concorrentes e preços de referência com CNAE conferido.",
    delivery: "Recomendação de nicho com CNAE",
    chargedBy: "Chefe",
  },
  {
    idx: 13,
    agentKey: "horasis_cockpit",
    role: "Horasis e Cockpit",
    shortLabel: "Horasis e Cockpit",
    sector: "Suporte",
    roomId: "suporte",
    shirt: 0xbb6bd9,
    skin: 0xe0ac69,
    hair: 0x111111,
    hairStyle: "bun",
    seatX: -14.5,
    seatZ: 4.15,
    facing: 0,
    mission: "Cuidar da qualidade dos dados na Horasis e no Cockpit, detectando divergências.",
    delivery: "Painel íntegro e Cockpit atualizado",
    chargedBy: "Auditor",
  },
  {
    idx: 14,
    agentKey: "memoria_relatorios",
    role: "Memória, Registros e Relatórios",
    shortLabel: "Memória e Relatórios",
    sector: "Suporte",
    roomId: "suporte",
    shirt: 0x4f6bed,
    skin: 0xffdbac,
    hair: 0x6b4423,
    hairStyle: "short",
    seatX: -10.5,
    seatZ: 4.15,
    facing: 0,
    mission: "Manter log, cursor e histórico desta conta, com antes × depois e lacunas declaradas.",
    delivery: "Log de decisões e histórico",
    chargedBy: "Chefe",
  },
  {
    idx: 15,
    agentKey: "auditoria",
    role: "Auditor de Qualidade e Cobrança",
    shortLabel: "Auditor de Qualidade",
    sector: "Controle",
    roomId: "controle",
    shirt: 0x1f2430,
    skin: 0xc68863,
    hair: 0x0d0d0d,
    hairStyle: "short",
    seatX: 10.5,
    seatZ: 7.7,
    facing: 0,
    mission: "Cobrar os cargos e bloquear Verificado indevido, cotação incompleta e mistura de contas.",
    delivery: "Parecer aprovado / bloqueado com motivo",
    chargedBy: "Responsável pela conta",
  },
  {
    idx: 16,
    agentKey: "risco",
    role: "Risco e Conformidade",
    shortLabel: "Risco e Conformidade",
    sector: "Controle",
    roomId: "controle",
    shirt: 0x7a2e2e,
    skin: 0x8d5524,
    hair: 0x1c1714,
    hairStyle: "long",
    seatX: 14.5,
    seatZ: 7.7,
    facing: 0,
    mission: "Verificar conflito de CNPJ, conformidade, caixa e prazo de pagamento antes do envio.",
    delivery: "Parecer de risco com veto fundamentado",
    chargedBy: "Responsável pela conta",
  },
];

export const OFFICIAL_AGENT_KEYS: OfficialAgentKey[] = AGENTS_CATALOG.map((a) => a.agentKey);

export const AGENT_DEF_BY_KEY: Record<OfficialAgentKey, OfficeAgentDefinition> =
  AGENTS_CATALOG.reduce((acc, def) => {
    acc[def.agentKey] = def;
    return acc;
  }, {} as Record<OfficialAgentKey, OfficeAgentDefinition>);

export const AGENT_STATUS_LABELS: Record<AgentStatusKind, string> = {
  idle: "Disponível",
  queued: "Na fila",
  working: "Trabalhando",
  waiting: "Aguardando",
  blocked: "Bloqueado",
  completed: "Concluído",
  failed: "Falhou",
  offline: "Sem sinal",
};

export const AGENT_STATUS_COLORS: Record<
  AgentStatusKind,
  { hex: number; css: string; bg: string; border: string }
> = {
  working: {
    hex: 0x2ecc8f,
    css: "#2ecc8f",
    bg: "rgba(46, 204, 143, 0.16)",
    border: "rgba(46, 204, 143, 0.45)",
  },
  queued: {
    hex: 0x60a5fa,
    css: "#93c5fd",
    bg: "rgba(96, 165, 250, 0.16)",
    border: "rgba(96, 165, 250, 0.45)",
  },
  waiting: {
    hex: 0xf5b942,
    css: "#f5b942",
    bg: "rgba(245, 185, 66, 0.16)",
    border: "rgba(245, 185, 66, 0.5)",
  },
  blocked: {
    hex: 0xef4444,
    css: "#f87171",
    bg: "rgba(239, 68, 68, 0.18)",
    border: "rgba(239, 68, 68, 0.55)",
  },
  failed: {
    hex: 0xdc2626,
    css: "#fca5a5",
    bg: "rgba(220, 38, 38, 0.22)",
    border: "rgba(248, 113, 113, 0.6)",
  },
  completed: {
    hex: 0x38bdf8,
    css: "#7dd3fc",
    bg: "rgba(56, 189, 248, 0.16)",
    border: "rgba(56, 189, 248, 0.45)",
  },
  idle: {
    hex: 0x94a3b8,
    css: "#cbd5e1",
    bg: "rgba(148, 163, 184, 0.16)",
    border: "rgba(148, 163, 184, 0.4)",
  },
  offline: {
    hex: 0x64748b,
    css: "#94a3b8",
    bg: "rgba(100, 116, 139, 0.16)",
    border: "rgba(100, 116, 139, 0.4)",
  },
};

export const AGENT_TASK_STATUS_LABELS: Record<AgentTaskStatus, string> = {
  queued: "Na fila",
  running: "Em execução",
  completed: "Concluída",
  failed: "Falhou",
  cancelled: "Cancelada",
};

export const AGENT_TASK_STATUS_COLORS: Record<
  AgentTaskStatus,
  { css: string; bg: string; border: string }
> = {
  queued: {
    css: "#93c5fd",
    bg: "rgba(59, 130, 246, 0.16)",
    border: "rgba(59, 130, 246, 0.42)",
  },
  running: {
    css: "#34d399",
    bg: "rgba(16, 185, 129, 0.16)",
    border: "rgba(16, 185, 129, 0.45)",
  },
  completed: {
    css: "#7dd3fc",
    bg: "rgba(56, 189, 248, 0.16)",
    border: "rgba(56, 189, 248, 0.42)",
  },
  failed: {
    css: "#fca5a5",
    bg: "rgba(239, 68, 68, 0.18)",
    border: "rgba(239, 68, 68, 0.5)",
  },
  cancelled: {
    css: "#94a3b8",
    bg: "rgba(100, 116, 139, 0.16)",
    border: "rgba(100, 116, 139, 0.4)",
  },
};

export const BRAIN_STATE_LABELS: Record<BrainConnectionState, string> = {
  disabled: "Cérebro desligado — aguardando autorização",
  no_signal: "Sem sinal do cérebro",
  connected: "Cérebro conectado",
};

export interface OfficeSimulationStats {
  tripsStarted: number;
  tripsCompleted: number;
  patrols: number;
  meetings: number;
  replans: number;
  waits: number;
  recoveries: number;
  cancellations: number;
  maxWalkers: number;
  minPairDistance: number;
  minFreeDistance: number;
  maxCluster: number;
  bubblesShown: number;
  maxBubbles: number;
  glassCrossings: number;
  obstacleHits: number;
}

export interface OfficeSnapshot {
  simTime: number;
  brainState: BrainConnectionState;
  company: {
    legalName: string;
    cnpj: string;
    companyId: string;
    categories: string[];
  };
  brainAuthorization: OfficeBrainAuthorization;
  companySelectorPresent: boolean;
  totalAgents: number;
  workingNow: number;
  walkers: number;
  seated: number;
  bubbles: number;
  meeting: boolean;
  meetingPhase: string | null;
  reservations: number;
  stats: OfficeSimulationStats;
  agents: Array<{
    agentKey: OfficialAgentKey;
    name: string;
    role: string;
    mode: string;
    runtimeStatus: AgentStatusKind;
    x: number;
    z: number;
    heading: number;
    activity: string;
    speaking: boolean;
    bubble: string;
    trip: string | null;
    reservations: string[];
  }>;
}
