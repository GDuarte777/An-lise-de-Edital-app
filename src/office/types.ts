// ═══════════════════════════════════════════════════════════════════════
// ESCRITÓRIO DOS AGENTES DE LICITAÇÕES — TIPOS E CATÁLOGO OFICIAL (17 CARGOS)
//
// Separa completamente os contratos de dados da cena 3D para que na Etapa 2
// a fonte local de demonstração seja substituída por leitura em tempo real
// no Supabase da Horasis (gravada pelo Muse), mantendo isolamento total
// por conta autenticada.
// ═══════════════════════════════════════════════════════════════════════

export type AgentStatusKind =
  | "idle"
  | "working"
  | "waiting"
  | "blocked"
  | "done"
  | "error"
  | "offline";

export type OfficeRoomId =
  | "all"
  | "captacao"
  | "preparo"
  | "execucao"
  | "suporte"
  | "reuniao"
  | "controle";

export interface AgentRuntimeStatus {
  agent_id: string;
  company_id: string;
  role_name: string;
  status: AgentStatusKind;
  current_task: string;
  dispute_id?: string | null;
  dispute_label?: string | null;
  progress?: number | null; // 0 a 100
  message: string; // frase para o balão de fala
  started_at: string; // ISO-8601
  updated_at: string; // ISO-8601 (último sinal de vida)
  last_result?: string | null;
  block_reason?: string | null;
}

export interface OfficeBrainAuthorization {
  /** Desligado por padrão em toda conta nova. Só ativa mediante autorização explícita de Gabriel. */
  enabled: boolean;
  authorizedBy: string;
  scope: string;
  authorizedAt: string;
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

export interface OfficeWorkflowTarget {
  to: string | number;
  purpose?: string;
  say?: string;
  reply?: string;
}

export interface OfficeCompanyConfig {
  /** Identifica se ainda está em fonte de demonstração local (Etapa 1). */
  isDemo: boolean;
  /** Na Etapa 1, permite exibir prévia visual de caminhada mesmo com cérebro desligado. */
  stage1VisualPreview: boolean;
  /** ID do usuário/conta autenticada no Supabase (isolamento estrito). */
  accountUserId: string;
  /** ID único da empresa da conta autenticada. */
  companyId: string;
  /** Razão social EXATA conforme o CNPJ cadastrado na conta (nunca apelido, nome pessoal ou e-mail). */
  legalName: string;
  /** Indica se a conta já possui razão social oficial cadastrada no CNPJ. */
  hasRegisteredLegalName: boolean;
  cnpj: string;
  logoUrl: string;
  accent: string;
  accent2: string;
  approverName: string;
  schedule: string;
  routines: string[];
  categories: string[];
  rules: string[];
  screenLines: string[];
  tasks: Record<string, string>;
  statuses: Record<string, string>;
  speeches: Record<string, string>;
  /** Sobrescritas manuais de status operacional para testes na Etapa 1 (e futuras atualizações). */
  runtimeOverrides: Record<
    string,
    Partial<
      Pick<
        AgentRuntimeStatus,
        "status" | "current_task" | "dispute_id" | "dispute_label" | "progress" | "message" | "last_result" | "block_reason" | "updated_at"
      >
    >
  >;
  meetingParticipants: string[] | null;
  patrolStops: { chief?: string[]; auditor?: string[] } | null;
  workflow: Record<string, (string | OfficeWorkflowTarget)[]> | null;
  movement: OfficeMovementConfig;
  brainAuthorization: OfficeBrainAuthorization;
  agentSeats: Record<string, OfficeAgentSeatOverride> | null;
  agentSectors: Record<string, string>;
}

export type HairStyle = "short" | "curly" | "long" | "bun" | "mohawk" | "bald";

export interface OfficeAgentDefinition {
  idx: number;
  agentId: string;
  /** Nome completo oficial do cargo (os 17 cargos da Horasis). */
  role: string;
  /** Nome curto exibido na plaquinha 3D flutuante para manter legibilidade. */
  shortLabel: string;
  /** Apelido legado do HTML de referência para compatibilidade de chaves. */
  legacyRoleKey: string;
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
  defaultTask: string;
  defaultSpeech: string;
  previewSeatedLine: string;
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

/** Os 17 cargos oficiais do Escritório dos Agentes de Licitações. */
export const AGENTS_CATALOG: OfficeAgentDefinition[] = [
  {
    idx: 0,
    agentId: "chefe-licitacoes",
    role: "Chefe de Licitações",
    shortLabel: "Chefe de Licitações",
    legacyRoleKey: "Chefe de Licitações",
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
    defaultTask: "Distribuindo a rodada e cobrando cobertura das buscas.",
    defaultSpeech: "Quero cobertura, lacunas e próxima decisão — sem relatório superficial.",
    previewSeatedLine: "Prévia visual: reunião e rondas aqui são só demonstração.",
  },
  {
    idx: 1,
    agentId: "radar-buscas",
    role: "Radar e Buscas",
    shortLabel: "Radar e Buscas",
    legacyRoleKey: "Radar e Buscas",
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
    defaultTask: "Varrendo categorias e sinônimos, página por página.",
    defaultSpeech: "Nada de parar na página 1: vou esgotar a fatia planejada.",
    previewSeatedLine: "Meu posto é a Captação, à esquerda do corredor.",
  },
  {
    idx: 2,
    agentId: "triagem-filtros",
    role: "Triagem e Filtros",
    shortLabel: "Triagem e Filtros",
    legacyRoleKey: "Triagem e Filtros",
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
    defaultTask: "Filtrando CAPAG, prazo e categoria das candidatas.",
    defaultSpeech: "Sem motivo verificável, nenhuma candidata passa.",
    previewSeatedLine: "Prévia: aqui eu ficaria na Triagem e Filtros.",
  },
  {
    idx: 3,
    agentId: "analista-editais",
    role: "Analista de Editais e Termos de Referência",
    shortLabel: "Analista de Editais",
    legacyRoleKey: "Analista de Editais",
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
    defaultTask: "Lendo todos os itens e exigências do edital.",
    defaultSpeech: "Vou ler todos os lotes — inclusive o item escondido no fim.",
    previewSeatedLine: "Editais e TR ficam nesta sala da Captação.",
  },
  {
    idx: 4,
    agentId: "dossie-pncp",
    role: "Dossiê e Conferência PNCP",
    shortLabel: "Dossiê e PNCP",
    legacyRoleKey: "Dossiê e PNCP",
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
    defaultTask: "Conferindo o link do PNCP na disputa certa.",
    defaultSpeech: "Link que não abre na disputa certa não conta.",
    previewSeatedLine: "Prévia: dossiê e PNCP, sem execução real.",
  },
  {
    idx: 5,
    agentId: "cotador-manual",
    role: "Cotador Manual",
    shortLabel: "Cotador Manual",
    legacyRoleKey: "Cotador Manual",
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
    defaultTask: "Cotando item a item, com link em cada linha.",
    defaultSpeech: "Uma cotação só, todos os itens, link em cada linha.",
    previewSeatedLine: "Cotação fica na sala do Preparo.",
  },
  {
    idx: 6,
    agentId: "viabilidade-piso",
    role: "Viabilidade, Imposto e Preço-Piso",
    shortLabel: "Viabilidade e Piso",
    legacyRoleKey: "Viabilidade e Preço-Piso",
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
    defaultTask: "Calculando custo, margem e piso pela fórmula da conta.",
    defaultSpeech: "Piso é interno: nunca vai para o portal.",
    previewSeatedLine: "Prévia: piso e viabilidade, só no visual.",
  },
  {
    idx: 7,
    agentId: "documentos-habilitacao",
    role: "Documentos e Habilitação",
    shortLabel: "Documentos e Hab.",
    legacyRoleKey: "Documentos e Habilitação",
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
    defaultTask: "Conferindo certidões e vencimentos da conta.",
    defaultSpeech: "Documento vencido descoberto na sessão é tarde demais.",
    previewSeatedLine: "Documentos e Habilitação, neste posto.",
  },
  {
    idx: 8,
    agentId: "propostas-portais",
    role: "Propostas e Portais",
    shortLabel: "Propostas e Portais",
    legacyRoleKey: "Propostas e Portais",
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
    defaultTask: "Preparando a proposta e aguardando ordem do responsável.",
    defaultSpeech: "Sem ordem explícita, eu preparo — não envio.",
    previewSeatedLine: "Prévia: proposta só com ordem — aqui, nada sai.",
  },
  {
    idx: 9,
    agentId: "disputas-lances",
    role: "Disputas e Lances",
    shortLabel: "Disputas e Lances",
    legacyRoleKey: "Disputas e Lances",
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
    defaultTask: "Definindo estratégia e mecanismo testado para a sessão.",
    defaultSpeech: "Tela aberta não é robô: mecanismo testado ou responsável na tela.",
    previewSeatedLine: "Disputas e Lances, na sala de Execução.",
  },
  {
    idx: 10,
    agentId: "pos-vitoria-contratos",
    role: "Pós-Vitória, Contratos e Entrega",
    shortLabel: "Pós-Vitória e Contratos",
    legacyRoleKey: "Pós-Vitória e Contratos",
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
    defaultTask: "Acompanhando empenho, entrega e recebimento.",
    defaultSpeech: "Ganhar é metade: entregar e receber é a outra.",
    previewSeatedLine: "Prévia: pós-vitória, apenas demonstração.",
  },
  {
    idx: 11,
    agentId: "prazos-agenda",
    role: "Prazos, Agenda e Alertas",
    shortLabel: "Prazos e Alertas",
    legacyRoleKey: "Prazos, Agenda e Alertas",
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
    defaultTask: "Organizando as sessões e decisões de amanhã.",
    defaultSpeech: "Decisão vencendo sem preparo não passa por mim.",
    previewSeatedLine: "Prazos e Alertas ficam no Suporte.",
  },
  {
    idx: 12,
    agentId: "concorrentes-mercado",
    role: "Concorrentes e Mercado",
    shortLabel: "Concorrentes e Mercado",
    legacyRoleKey: "Concorrentes e Mercado",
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
    defaultTask: "Mapeando nichos menos concorridos para esta conta.",
    defaultSpeech: "Nicho bom sem CNAE é só uma ideia bonita.",
    previewSeatedLine: "Prévia: mercado e nichos, sem busca real.",
  },
  {
    idx: 13,
    agentId: "horasis-cockpit",
    role: "Horasis e Cockpit",
    shortLabel: "Horasis e Cockpit",
    legacyRoleKey: "Horasis e Cockpit",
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
    defaultTask: "Conferindo se o painel bate com o PNCP.",
    defaultSpeech: "Divergência painel × PNCP eu aponto na hora.",
    previewSeatedLine: "Horasis e Cockpit, neste posto do Suporte.",
  },
  {
    idx: 14,
    agentId: "memoria-relatorios",
    role: "Memória, Registros e Relatórios",
    shortLabel: "Memória e Relatórios",
    legacyRoleKey: "Memória e Relatórios",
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
    defaultTask: "Registrando antes × depois da rodada.",
    defaultSpeech: "Entrega sem registro não aconteceu.",
    previewSeatedLine: "Prévia: memória e relatórios da demonstração.",
  },
  {
    idx: 15,
    agentId: "auditor-qualidade",
    role: "Auditor de Qualidade e Cobrança",
    shortLabel: "Auditor de Qualidade",
    legacyRoleKey: "Auditor de Qualidade",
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
    defaultTask: "Auditando a rodada antes do relatório sair.",
    defaultSpeech: "Mostra a cobertura e o link — ou eu bloqueio com motivo.",
    previewSeatedLine: "Auditoria fica na sala de Controle.",
  },
  {
    idx: 16,
    agentId: "risco-conformidade",
    role: "Risco e Conformidade",
    shortLabel: "Risco e Conformidade",
    legacyRoleKey: "Risco e Conformidade",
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
    defaultTask: "Checando risco e conformidade antes de qualquer envio.",
    defaultSpeech: "Se o risco não fecha, eu paro antes de enviar.",
    previewSeatedLine: "Prévia: risco e conformidade, só visual.",
  },
];

export const AGENT_STATUS_LABELS: Record<AgentStatusKind, string> = {
  working: "Trabalhando",
  waiting: "Aguardando",
  blocked: "Bloqueado",
  done: "Concluído",
  idle: "Aguardando trabalho",
  error: "Erro",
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
  error: {
    hex: 0xdc2626,
    css: "#fca5a5",
    bg: "rgba(220, 38, 38, 0.22)",
    border: "rgba(248, 113, 113, 0.6)",
  },
  done: {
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
  company: {
    legalName: string;
    cnpj: string;
    isDemo: boolean;
    companyId: string;
    categories: string[];
  };
  brainAuthorization: OfficeBrainAuthorization;
  companySelectorPresent: boolean;
  walkers: number;
  seated: number;
  preview: boolean;
  bubbles: number;
  meeting: boolean;
  meetingPhase: string | null;
  reservations: number;
  stats: OfficeSimulationStats;
  agents: Array<{
    agentId: string;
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

/**
 * Contrato da camada de dados dos agentes.
 *
 * ETAPA 1 (atual): Implementada por `LocalDemoStatusSource` com dados locais
 * de demonstração claramente marcados na UI ("Demonstração — aguardando conexão ao vivo").
 *
 * ETAPA 2 (futura): Substituir a fonte por `SupabaseRealtimeStatusSource`, que
 * consultará e assinará via Supabase Realtime (filtrado pelo `company_id` /
 * `user_id` autenticado e protegido por RLS) os registros gravados pelo Muse,
 * sem alterar a cena 3D nem a interface.
 */
export interface AgentStatusDataSource {
  readonly mode: "demo" | "supabase-realtime";
  readonly badgeLabel: string;
  getStatuses(config: OfficeCompanyConfig, nowMs?: number): AgentRuntimeStatus[];
}
