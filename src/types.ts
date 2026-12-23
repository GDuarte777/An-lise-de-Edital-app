export interface CompanyData {
  razonSocial: string;
  cnpj: string;
  address: string;
  phone: string;
  email: string;
  representativeName: string;
  representativeCpf: string;
  bankDetails: string;
}

export interface Certificate {
  id: string;
  name: string;
  emissionDate: string;
  expirationDate: string;
  status: "expired" | "expiring_soon" | "valid";
  notes?: string;
  fileUploaded?: boolean;
  fileName?: string;
  fileBase64?: string;
  fileMimeType?: string;
  documentMatchesRow?: boolean;
  validationFeedback?: string;
  position?: number;
}

export interface EditalAnalysis {
  /** Campos que a IA não localizou no edital. Ficam em branco em vez de preenchidos por suposição. */
  camposNaoIdentificados?: string[];
  pontosPositivos: string[];
  pontosAlerta: string[];
  prazoEntrega: string;
  prazoPagamento: string;
  descricaoProduto: string;
  documentosExigidos: string[];
  rawText?: string;
  
  // Decoded 6 premium pillars
  identificacaoCertame?: {
    orgaoComprador: string;
    cnpjOrgao?: string;
    modalidade: string;
    identificacaoNumerica: string;
    dataHoraSessao: string;
    uasg?: string;
    idContratacaoPNCP?: string;
    linkPNCP?: string;
  };
  idContratacaoPNCP?: string;
  linkPNCP?: string;
  especificacoesTecnicas?: {
    exigenciasFisicas: string[];
    pegadinhasOcultas: string[];
  };
  burocraciaBarreiras?: {
    exigeAmostra: string;
    exigeCartaSolidariedade: string;
    exigenciaGarantia: string;
    consorcioSubcontratacao: string;
  };
  logisticaCronograma?: {
    prazoEntregaReal: string;
    classificacaoPrazo: string;
    enderecoEntrega: string;
    prazoGarantia: string;
  };
  viabilidadeFinanceira?: {
    valorEstimado: string;
    distorcoesPreco: string;
    prazoPagamento: string;
  };
  parecerFinal?: {
    veredito: string;
    grauRisco: string;
    estrategiaLances: string;
  };
  reportMarkdown?: string;
  itensEdital?: {
    numero: number;
    descricao: string;
    quantidade: number;
    unidade?: string;
    valorEstimado?: string;
  }[];
  dossieExecutivo?: DossieExecutivoData;
}

export interface DossieParametroOficial {
  parametro: string;
  regra: string;
  referencia?: string;
}

export interface DossiePontoAtencao {
  prefixo: string;
  titulo: string;
  descricao: string;
  referencia?: string;
}

export interface DossieChecklistCategoria {
  categoria: string;
  descricao: string;
  referencia?: string;
}

export interface DossieSecaoParametroItem {
  rotulo: string;
  valor: string;
  referencia?: string;
}

export interface DossieSecaoTopico {
  titulo: string;
  detalhe: string;
  referencia?: string;
}

export type DossieSecaoPersonalizadaTipo =
  | "tabela_parametros"
  | "tabela_comparativa"
  | "lista_regras";

export interface DossieSecaoPersonalizada {
  id: string;
  titulo: string;
  subtitulo?: string;
  tipo: DossieSecaoPersonalizadaTipo;
  referenciaClausulas?: string;
  /** Usado quando tipo === "tabela_parametros" */
  itens?: DossieSecaoParametroItem[];
  /** Usado quando tipo === "tabela_comparativa" */
  colunas?: string[];
  linhas?: string[][];
  /** Usado quando tipo === "lista_regras" */
  topicos?: DossieSecaoTopico[];
}

export interface DossieExecutivoData {
  kicker: string;
  titulo: string;
  subtituloOrgao: string;
  naturezaObjeto?: string;
  auditoriaAprofundada?: boolean;
  sinteseTitulo: string;
  sinteseTexto: string;
  secao1Titulo: string;
  colunaRegraTitulo: string;
  dadosOficiais: DossieParametroOficial[];
  secao2Titulo: string;
  especificacaoComum?: string;
  /** Seções dinâmicas criadas pela IA conforme o domínio e regras reais de cada edital */
  secoesPersonalizadas?: DossieSecaoPersonalizada[];
  secao3Titulo: string;
  pontosAtencao: DossiePontoAtencao[];
  secao4Titulo: string;
  checklistCategorizado: DossieChecklistCategoria[];
  rodapeTexto: string;
  temaCor?: "emerald" | "terracotta" | "navy";
}

export type ChatRole = "user" | "assistant";

export interface Attachment {
  name: string;
  type: string;
  data: string; // Base64 representation of imagery/data files
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  timestamp: string;
  attachment?: Attachment;
}

export interface ChatSession {
  id: string;
  title: string;
  selectedEditalId: string; // Empty string for none, "active" for active in memory, or edital timestamp/id
  messages: ChatMessage[];
  createdAt: string;
}

export interface SyncItem {
  id: string;
  name: string;
  type: "document" | "sheet" | "proposal" | "declaration";
  path: string;
  timestamp: string;
  url?: string;
}

export interface CompetitorIrregularity {
  campoExigido: string;
  propostaConcorrente: string;
  gravidade: "ALTA" | "MÉDIA" | "BAIXA";
  baseLegal: string;
  impacto: string;
}

export interface CompetitorAnalysis {
  competitorName?: string;
  isCompliant: boolean;
  irregularidadesEncontradas: CompetitorIrregularity[];
  pontosFortesConcorrente: string[];
  modeloRecurso: string;
  analiseEstiloMarkdown: string;
}

export interface CompetitorHistoryItem {
  id: string;
  competitorName: string;
  focusItems: string;
  date: string;
  editalTitle?: string;
  analysis: CompetitorAnalysis;
}

// Status livre: além dos padrões (Agendada, Em Disputa, Vencida, Perdida, Em Recurso,
// Homologada, Cancelada), cada usuário pode criar seus próprios tipos de status —
// ver DisputaStatusType abaixo.
export type DisputaStatus = string;

export interface DisputaStatusType {
  id: string;
  label: string;
  color: string; // hex color, ex: "#f97316"
  position: number;
}

export interface DisputaRow {
  id: string;
  orgao: string; // Nome do Órgão
  uasgUndCompradora: string; // UASG / Código da Unidade Compradora
  numeroLicitacao: string; // Nº Pregão/Processo (ex: PE 45/2026)
  portal: string; // Portal da disputa (ex: Compras.gov.br, BLL, PNCP)
  produtoItem: string; // Produto / Item / Objeto
  quantidade: number; // Qtd
  unidadeMedida: string; // Und (ex: Unidade, Caixa, Kit)
  valorEstimadoItem: number; // R$ Valor Estimado
  nossoValorAlvo: number; // R$ Nosso Lance Alvo / Proposta
  valorMinimoPiso: number; // R$ Nosso Preço Mínimo (Piso)
  dataHoraDisputa: string; // Data e Hora da disputa
  status: DisputaStatus; // Status da Disputa
  observacoes?: string; // Anotações / Estratégia
  linkPNCP?: string; // Link direto do edital/contratação no PNCP
  noCalendario?: boolean; // Controla se a disputa deve aparecer no Calendário (default: true quando agendada)
  verificado?: boolean; // Controla se o usuário já estudou/verificou esta disputa (default: false)
  analisadoPorIA?: boolean; // Indica que a disputa foi analisada e agendada pelo Piloto Automático IA
  nivelRiscoArmadilhas?: "baixo" | "medio" | "alto"; // Selo de Alerta de Risco do Radar de Armadilhas
  armadilhasResumo?: string; // Resumo curto das armadilhas detectadas no edital
  autopilotDisputaId?: string; // Referência para abrir o Kit Pré-Preparado no Calendário
}

// Bloco de Notas — pastas e notas são texto do próprio usuário, sem nada
// derivado de edital. Ver src/utils/notas.ts para as regras de organização.
export interface PastaNotas {
  id: string;
  nome: string;
  cor: string; // hex, ex: "#6366f1"
  posicao: number;
}

export interface Nota {
  id: string;
  pastaId: string; // "" = sem pasta (raiz do bloco)
  titulo: string;
  conteudo: string;
  fixada: boolean;
  criadaEm: string; // ISO
  atualizadaEm: string; // ISO
}
