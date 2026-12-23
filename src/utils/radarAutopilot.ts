// Orquestrador e Agendador Diário (11:00 e 18:00) do Piloto Automático IA no Radar de Oportunidades
// Executa busca no PNCP por múltiplos objetos, valida CAPAG A/B, analisa Edital + Termo de Referência,
// cota preço real de mercado (Mercado Livre, Shopee, distribuidores), calcula tributos estaduais
// (ICMS/DIFAL e regime da empresa) e agenda automaticamente no Calendário com selo "Analisado por IA".

import { DisputaRow, EditalAnalysis } from "../types";
import { apiFetch } from "./aiClientHelper";
import {
  NotaCapag,
  resolverCapagPorOrgaoOuLocal,
  sincronizarCapagOficialMunicipios,
} from "./capagData";
import { extrairDataPncpPreferencial, normalizarDataHoraDisputa } from "./disputaDates";
import {
  SELO_ANALISADO_POR_IA_PREFIXO,
  definirDisputaAnalisadaPorIALocal,
  definirRiscoArmadilhasLocal,
  limparDisputaPendenteSync,
  marcarDisputaPendenteSync,
} from "./disputaSync";
import { addEditalToHistory } from "./editalHistory";
import { buscarContratacoesPncp, listarItensCompraPncp, type ItemPrecoPncp } from "./pncpClient";
import { type StatusBuscaPncp } from "./pncpQuery";
import {
  fetchRadarAutopilotEstadoFromSupabase,
  saveDisputaToSupabase,
  saveRadarAutopilotEstadoToSupabase,
} from "./supabaseClient";
import {
  ConfiguracaoFiscalEmpresa,
  ResultadoCalculoFiscal,
  calcularImpostosEMargemDisputa,
  criarConfiguracaoFiscalSimplificada,
} from "./tributosEstado";
import {
  type AnaliseCompetitividadeOrgao,
  type CalculoFreteDisputa,
  type ItemAnalisadoAutopilot,
  type ItemFornecedorCatalogo,
  type KitPrePreparadoDisputa,
  type RadarArmadilhasResultado,
  type TipoObjetoLicitacao,
  avaliarAderenciaObjetoSolicitado,
  avaliarImpactoCompetitividade,
  buscarItemNoCatalogoFornecedores,
  calcularEstimativaFreteDisputa,
  classificarTipoObjeto,
  detectarArmadilhasEdital,
  extrairNomeCanalDeUrl,
  gerarKitPrePreparado,
  salvarKitPrePreparado,
  verificarExclusaoPorPalavrasNegativas,
  verificarOrgaoIgnorado,
} from "./autopilotIntelligence";

export const AUTOPILOT_CONFIG_STORAGE_KEY = "aip_radar_autopilot_config_v1";
export const AUTOPILOT_RESULTS_STORAGE_KEY = "aip_radar_autopilot_results_v1";
export const AUTOPILOT_HORARIOS_PADRAO = ["11:00", "18:00"] as const;

export interface AutopilotFiltrosBusca {
  ufs: string[];
  cidadeOrgao: string;
  modalidades: string[];
  fontes: string[];
  status: StatusBuscaPncp;
  valorMin: string;
  valorMax: string;
  periodDays: number;
}

export interface AutopilotConfig {
  ativo: boolean;
  /** Marcado apenas quando o usuário clica explicitamente em pausar a rotina diária (11h e 18h). */
  pausadoManualmente?: boolean;
  horariosAgendados: string[];
  janelasExecutadas: Record<string, string>;
  ultimaExecucaoEm?: string;
  objetos: string[];
  /** Palavras-chave negativas: disputas com estes termos são descartadas antes de cotar na IA. */
  palavrasNegativas: string[];
  /** Órgãos bloqueados via botão "Ignorar órgão" nos cards de resultado. */
  orgaosIgnorados: string[];
  /** Chaves de disputas apagadas individualmente pelo usuário para não voltarem nas buscas 11h/18h. */
  disputasExcluidas: string[];
  /** Feedback rápido do usuário por ID de disputa para priorização/revisão. */
  feedbackDisputas: Record<string, "relevante" | "ignorado">;
  /** Catálogo próprio de fornecedores/distribuidores (CSV/XLSX + manual). */
  catalogoFornecedores: ItemFornecedorCatalogo[];
  /** Desconto padrão de atacado (%) aplicado sobre cotações de marketplaces quando não há item na tabela própria. */
  descontoAtacadoPercentual: number;
  /** Ativa cálculo automático de frete regional (UF empresa -> município/UF órgão + porte do produto). */
  freteAutomaticoAtivo: boolean;
  /** Percentual adicional de custos operacionais / taxa de portal sobre o custo do produto. */
  custosOperacionaisPercentual: number;
  filtros: AutopilotFiltrosBusca;
  limitePorExecucao: number;
  configFiscal: ConfiguracaoFiscalEmpresa;
}

export interface AutopilotQuoteOffer {
  id?: string;
  fonte: string;
  lojasExtras?: string;
  titulo: string;
  precoUnitario: number;
  parcelamento?: string;
  avaliacao?: number;
  totalAvaliacoes?: number;
  url: string;
  confiabilidade: "alta" | "media";
  atendeEspecificacaoEdital?: "total" | "parcial";
  destaquesTecnicos?: Array<{ rotulo: string; texto: string }>;
}

export interface AutopilotQuoteResult {
  produtoPesquisado: string;
  tipoObjeto?: TipoObjetoLicitacao;
  fonteConfiavel?: boolean;
  precoUnitarioMinimo: number;
  precoUnitarioMedio: number;
  fontePrincipal: string;
  canalPrincipal?: string;
  urlCanalPrincipal?: string;
  origemPesquisa: "busca_web_tempo_real" | "estimativa_ia" | "tabela_propria" | "pncp_servicos" | "sem_fonte";
  ofertas: AutopilotQuoteOffer[];
  fontesWeb: Array<{ titulo: string; url: string }>;
  observacaoCotacao: string;
  motivoIndisponibilidadeFonte?: string;
  totalCanaisUnicos?: number;
}

export type AutopilotStatusDecisao =
  | "aprovada_calendario"
  | "reprovada_capag"
  | "reprovada_margem"
  | "sem_fonte_confiavel"
  | "erro_analise";

export type RevisaoUsuarioDisputa = "pendente" | "confirmada" | "descartada";

export interface AutopilotDisputaResultado {
  id: string;
  analisadoEm: string;
  executadoEmSegundoPlano?: boolean;
  objetoBuscado: string;
  orgao: string;
  cnpjOrgao?: string;
  municipio: string;
  uf: string;
  modalidade: string;
  portal: string;
  uasg: string;
  numeroCompra: string;
  objetoCompra: string;
  dataHoraDisputa: string;
  valorEstimadoTotal: number;
  quantidadeReferencia: number;
  unidadeReferencia: string;
  linkPNCP: string;
  numeroControlePNCP: string;
  notaCapag: NotaCapag;
  capagStatusPagador: string;
  capagEnteNome: string;
  decisao: AutopilotStatusDecisao;
  motivoDecisao: string;
  agendadaNoCalendario: boolean;
  disputaCalendarioId?: string;
  editalHistoryId?: string;
  resumoEdital?: string;
  especificacoesEdital?: string[];
  prazoEntrega?: string;
  prazoPagamento?: string;
  pontosAlerta?: string[];
  origemCustoPrincipal?: "tabela_propria" | "cotacao_atacado" | "cotacao_web";
  ofertaSelecionadaIndex?: number;
  revisaoUsuario?: RevisaoUsuarioDisputa;
  revisadoEm?: string;
  itensAnalisados?: ItemAnalisadoAutopilot[];
  cotacao?: AutopilotQuoteResult;
  calculoFrete?: CalculoFreteDisputa;
  calculoFiscal?: ResultadoCalculoFiscal;
  radarArmadilhas?: RadarArmadilhasResultado;
  competitividade?: AnaliseCompetitividadeOrgao;
  kitPrePreparado?: KitPrePreparadoDisputa;
}

export interface AutopilotRunProgress {
  ativo: boolean;
  etapaAtual: string;
  disputaAtualLabel?: string;
  processadas: number;
  totalEncontrado: number;
  descartadasNegativas?: number;
  descartadasForaEscopo?: number;
  semFonteConfiavel?: number;
  aprovadas: number;
  reprovadasCapag: number;
  reprovadasMargem: number;
  erros: number;
}

export interface AutopilotRunSummary {
  totalEncontrado: number;
  processadas: number;
  descartadasNegativas: number;
  descartadasForaEscopo?: number;
  semFonteConfiavel?: number;
  aprovadas: number;
  reprovadasCapag: number;
  reprovadasMargem: number;
  erros: number;
  resultados: AutopilotDisputaResultado[];
  cancelado: boolean;
}

export interface ServerAutopilotHistoryEntry {
  id: string;
  executadoEm: string;
  origem: "servidor_agendado" | "servidor_manual" | "navegador_manual";
  janelaKey?: string;
  totalEncontrado: number;
  processadas: number;
  aprovadas: number;
  descartadasNegativas: number;
  descartadasForaEscopo?: number;
  semFonteConfiavel?: number;
  reprovadasCapag: number;
  reprovadasMargem: number;
  erros: number;
  resumo: string;
}

export interface ServerAutopilotNotification {
  id: string;
  criadoEm: string;
  titulo: string;
  mensagem: string;
  aprovadas: number;
  totalProcessadas: number;
}

export interface ServerAutopilotStatusResponse {
  ativoNoServidor: boolean;
  executando: boolean;
  horariosAgendados: string[];
  ultimaSincronizacaoEm: string | null;
  ultimaExecucaoServidorEm: string | null;
  historicoExecucoes: ServerAutopilotHistoryEntry[];
  notificacoesNaoLidas: ServerAutopilotNotification[];
  resultadosServidor: AutopilotDisputaResultado[];
}

export function criarConfigAutopilotPadrao(): AutopilotConfig {
  return {
    ativo: true,
    pausadoManualmente: false,
    horariosAgendados: [...AUTOPILOT_HORARIOS_PADRAO],
    janelasExecutadas: {},
    objetos: [],
    palavrasNegativas: [],
    orgaosIgnorados: [],
    disputasExcluidas: [],
    feedbackDisputas: {},
    catalogoFornecedores: [],
    descontoAtacadoPercentual: 10,
    freteAutomaticoAtivo: true,
    custosOperacionaisPercentual: 0,
    filtros: {
      ufs: [],
      cidadeOrgao: "",
      modalidades: [],
      fontes: [],
      status: "abertas",
      valorMin: "",
      valorMax: "",
      periodDays: 15,
    },
    limitePorExecucao: 8,
    configFiscal: criarConfiguracaoFiscalSimplificada(15, null, ""),
  };
}

function normalizarStatusAutopilot(rawStatus: any): StatusBuscaPncp {
  const s = String(rawStatus || "").trim();
  if (s === "todas" || s === "todos") return "todos";
  if (
    s === "abertas" ||
    s === "recebendo_proposta" ||
    s === "propostas_encerradas" ||
    s === "encerradas"
  ) {
    return s;
  }
  return "abertas";
}

export function carregarConfigAutopilot(): AutopilotConfig {
  const padrao = criarConfigAutopilotPadrao();
  try {
    const raw = localStorage.getItem(AUTOPILOT_CONFIG_STORAGE_KEY);
    if (!raw) return padrao;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return padrao;

    const fiscalSalvo = parsed.configFiscal || {};
    const eraConfigLegada = fiscalSalvo.modoSimplificado !== true;
    const configFiscalNormalizada = eraConfigLegada
      ? criarConfiguracaoFiscalSimplificada(
          typeof fiscalSalvo.margemLucroMinimaPercentual === "number"
            ? fiscalSalvo.margemLucroMinimaPercentual
            : 15,
          typeof fiscalSalvo.aliquotaImpostoManualUnico === "number"
            ? fiscalSalvo.aliquotaImpostoManualUnico
            : null,
          ""
        )
      : {
          ...padrao.configFiscal,
          ...fiscalSalvo,
          modoSimplificado: true,
        };

    const objetosSalvos = Array.isArray(parsed.objetos)
      ? parsed.objetos.map((o: any) => String(o || "").trim()).filter(Boolean)
      : [];
    const pausadoManualmente = parsed.pausadoManualmente === true;
    const ativoNormalizado =
      pausadoManualmente
        ? false
        : typeof parsed.ativo === "boolean"
        ? parsed.ativo || (objetosSalvos.length > 0 && parsed.pausadoManualmente === undefined)
        : true;

    return {
      ...padrao,
      ...parsed,
      ativo: ativoNormalizado,
      pausadoManualmente,
      horariosAgendados:
        Array.isArray(parsed.horariosAgendados) && parsed.horariosAgendados.length > 0
          ? parsed.horariosAgendados
          : [...AUTOPILOT_HORARIOS_PADRAO],
      janelasExecutadas:
        parsed.janelasExecutadas && typeof parsed.janelasExecutadas === "object"
          ? parsed.janelasExecutadas
          : {},
      objetos: objetosSalvos,
      palavrasNegativas: Array.isArray(parsed.palavrasNegativas)
        ? parsed.palavrasNegativas.map((p: any) => String(p || "").trim()).filter(Boolean)
        : [],
      orgaosIgnorados: Array.isArray(parsed.orgaosIgnorados)
        ? parsed.orgaosIgnorados.map((o: any) => String(o || "").trim()).filter(Boolean)
        : [],
      disputasExcluidas: Array.isArray(parsed.disputasExcluidas)
        ? Array.from(
            new Set(
              parsed.disputasExcluidas
                .map((d: any) => String(d || "").trim().toLowerCase())
                .filter(Boolean)
            )
          )
        : [],
      feedbackDisputas:
        parsed.feedbackDisputas && typeof parsed.feedbackDisputas === "object"
          ? parsed.feedbackDisputas
          : {},
      catalogoFornecedores: Array.isArray(parsed.catalogoFornecedores)
        ? parsed.catalogoFornecedores.filter(
            (c: any) => c && typeof c.produto === "string" && Number(c.custoUnitario) > 0
          )
        : [],
      descontoAtacadoPercentual:
        typeof parsed.descontoAtacadoPercentual === "number" &&
        Number.isFinite(parsed.descontoAtacadoPercentual)
          ? Math.min(50, Math.max(0, parsed.descontoAtacadoPercentual))
          : 10,
      freteAutomaticoAtivo:
        typeof parsed.freteAutomaticoAtivo === "boolean" ? parsed.freteAutomaticoAtivo : true,
      custosOperacionaisPercentual:
        typeof parsed.custosOperacionaisPercentual === "number" &&
        Number.isFinite(parsed.custosOperacionaisPercentual)
          ? Math.min(30, Math.max(0, parsed.custosOperacionaisPercentual))
          : 0,
      filtros: {
        ...padrao.filtros,
        ...(parsed.filtros || {}),
        status: normalizarStatusAutopilot(parsed.filtros?.status),
      },
      limitePorExecucao: Math.min(25, Math.max(1, Number(parsed.limitePorExecucao) || 8)),
      configFiscal: configFiscalNormalizada,
    };
  } catch {
    return padrao;
  }
}

function dispararEventoAsync(nomeEvento: string): void {
  const dispatch = () => {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(nomeEvento));
    }
  };
  if (typeof queueMicrotask === "function") {
    queueMicrotask(dispatch);
  } else {
    setTimeout(dispatch, 0);
  }
}

let serverSyncTimeout: ReturnType<typeof setTimeout> | null = null;

export function sincronizarConfigAutopilotComServidor(
  config: AutopilotConfig,
  historyEntry?: Partial<ServerAutopilotHistoryEntry>
): void {
  if (typeof window === "undefined") return;
  const enviar = () => {
    apiFetch("/api/autopilot/server-sync", {
      method: "POST",
      body: { config, historyEntry },
    }).catch(() => {
      // ignora em modo offline ou ambiente de teste sem servidor ativo
    });
  };
  if (historyEntry) {
    enviar();
    return;
  }
  if (serverSyncTimeout) clearTimeout(serverSyncTimeout);
  serverSyncTimeout = setTimeout(enviar, 600);
}

const AUTOPILOT_SUPABASE_MIGRADO_KEY = "aip_radar_autopilot_migrado_v1";
let supabaseAutopilotSyncTimeout: ReturnType<typeof setTimeout> | null = null;

function notificarErroSyncAutopilot(error?: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("aip_autopilot_sync_error", {
      detail: { error: error || "" },
    })
  );
}

function agendarPersistenciaAutopilotSupabase(payload: {
  config?: AutopilotConfig;
  resultados?: AutopilotDisputaResultado[];
}): void {
  if (typeof window === "undefined") return;
  if (supabaseAutopilotSyncTimeout) clearTimeout(supabaseAutopilotSyncTimeout);
  supabaseAutopilotSyncTimeout = setTimeout(() => {
    const configAtual = payload.config ?? carregarConfigAutopilot();
    const resultadosAtuais = (payload.resultados ?? carregarResultadosAutopilot()).slice(0, 80);
    void saveRadarAutopilotEstadoToSupabase({
      config: configAtual as unknown as Record<string, any>,
      resultados: resultadosAtuais as unknown as any[],
    })
      .then((res) => {
        if (!res.ok) {
          notificarErroSyncAutopilot(
            res.error || "Falha ao salvar configurações/resultados do Autopilot no Supabase."
          );
        } else {
          notificarErroSyncAutopilot("");
        }
      })
      .catch((err) => {
        notificarErroSyncAutopilot(
          err?.message || "Falha de rede ao salvar estado do Autopilot no Supabase."
        );
      });
  }, 450);
}

export async function sincronizarAutopilotComSupabase(): Promise<{
  ok: boolean;
  config?: AutopilotConfig;
  resultados?: AutopilotDisputaResultado[];
  migrado?: boolean;
  error?: string;
}> {
  const resp = await fetchRadarAutopilotEstadoFromSupabase();
  if (!resp.ok) {
    return { ok: false, error: resp.error };
  }

  const userId = String(resp.userId || "anon");
  if (resp.exists) {
    let configHidratada: AutopilotConfig | undefined;
    if (resp.config && typeof resp.config === "object" && Object.keys(resp.config).length > 0) {
      const merged = {
        ...carregarConfigAutopilot(),
        ...resp.config,
      } as AutopilotConfig;
      try {
        localStorage.setItem(AUTOPILOT_CONFIG_STORAGE_KEY, JSON.stringify(merged));
      } catch {
        // ignore quota errors
      }
      configHidratada = merged;
      dispararEventoAsync("aip_autopilot_config_updated");
    }

    const resultadosRemotos = Array.isArray(resp.resultados)
      ? (resp.resultados as AutopilotDisputaResultado[]).slice(0, 80)
      : [];
    try {
      localStorage.setItem(AUTOPILOT_RESULTS_STORAGE_KEY, JSON.stringify(resultadosRemotos));
    } catch {
      // ignore quota errors
    }
    dispararEventoAsync("aip_autopilot_results_updated");
    notificarErroSyncAutopilot("");
    return {
      ok: true,
      config: configHidratada ?? carregarConfigAutopilot(),
      resultados: resultadosRemotos,
      migrado: false,
    };
  }

  // Migração automática 1x de dados legados que só existiam no navegador
  let jaMigrado = false;
  try {
    const rawFlag = localStorage.getItem(AUTOPILOT_SUPABASE_MIGRADO_KEY);
    const parsedFlag = rawFlag ? JSON.parse(rawFlag) : {};
    jaMigrado = Boolean(parsedFlag && parsedFlag[userId]);
  } catch {
    jaMigrado = false;
  }

  const temConfigLocal = Boolean(localStorage.getItem(AUTOPILOT_CONFIG_STORAGE_KEY));
  const resultadosLocais = carregarResultadosAutopilot();
  if (!jaMigrado && (temConfigLocal || resultadosLocais.length > 0)) {
    const cfgLocal = carregarConfigAutopilot();
    const saveRes = await saveRadarAutopilotEstadoToSupabase({
      config: cfgLocal as unknown as Record<string, any>,
      resultados: resultadosLocais.slice(0, 80) as unknown as any[],
    });
    if (saveRes.ok) {
      try {
        const rawFlag = localStorage.getItem(AUTOPILOT_SUPABASE_MIGRADO_KEY);
        const parsedFlag = rawFlag ? JSON.parse(rawFlag) : {};
        parsedFlag[userId] = new Date().toISOString();
        localStorage.setItem(AUTOPILOT_SUPABASE_MIGRADO_KEY, JSON.stringify(parsedFlag));
      } catch {
        // ignore
      }
      return {
        ok: true,
        config: cfgLocal,
        resultados: resultadosLocais,
        migrado: true,
      };
    }
    return { ok: false, error: saveRes.error };
  }

  return {
    ok: true,
    config: carregarConfigAutopilot(),
    resultados: resultadosLocais,
    migrado: false,
  };
}

export function salvarConfigAutopilot(config: AutopilotConfig): void {
  try {
    localStorage.setItem(AUTOPILOT_CONFIG_STORAGE_KEY, JSON.stringify(config));
    dispararEventoAsync("aip_autopilot_config_updated");
    sincronizarConfigAutopilotComServidor(config);
    agendarPersistenciaAutopilotSupabase({ config });
  } catch {
    // ignore storage errors
  }
}

export function carregarResultadosAutopilot(): AutopilotDisputaResultado[] {
  try {
    const raw = localStorage.getItem(AUTOPILOT_RESULTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function salvarResultadosAutopilot(resultados: AutopilotDisputaResultado[]): void {
  try {
    const limitados = resultados.slice(0, 80);
    localStorage.setItem(AUTOPILOT_RESULTS_STORAGE_KEY, JSON.stringify(limitados));
    dispararEventoAsync("aip_autopilot_results_updated");
    agendarPersistenciaAutopilotSupabase({ resultados: limitados });
  } catch {
    // ignore storage errors
  }
}

/** Critério definido pelo usuário: apenas CAPAG A+, A ou B são elegíveis para aprovação automática. */
export function ehCapagElegivelAutopilot(nota?: NotaCapag | string | null): boolean {
  const n = String(nota || "").trim().toUpperCase();
  return n === "A+" || n === "A" || n === "B";
}

export function formatarChaveDataLocal(date: Date): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseHorarioSlot(slot: string): { hour: number; minute: number } | null {
  const m = String(slot || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

/**
 * Calcula qual é a próxima execução programada (padrão 11:00 e 18:00 todos os dias).
 */
export function obterProximaExecucaoAgendada(
  config: Pick<AutopilotConfig, "horariosAgendados">,
  agora: Date = new Date()
): { label: string; horario: string; data: Date } {
  const slots = (config.horariosAgendados?.length ? config.horariosAgendados : [...AUTOPILOT_HORARIOS_PADRAO])
    .map((slot) => ({ slot, parsed: parseHorarioSlot(slot) }))
    .filter((x): x is { slot: string; parsed: { hour: number; minute: number } } => x.parsed !== null)
    .sort((a, b) => a.parsed.hour * 60 + a.parsed.minute - (b.parsed.hour * 60 + b.parsed.minute));

  const fallback = slots[0] || { slot: "11:00", parsed: { hour: 11, minute: 0 } };
  const minutosAgora = agora.getHours() * 60 + agora.getMinutes();

  for (const s of slots) {
    const minutosSlot = s.parsed.hour * 60 + s.parsed.minute;
    if (minutosSlot > minutosAgora) {
      const dt = new Date(agora.getFullYear(), agora.getMonth(), agora.getDate(), s.parsed.hour, s.parsed.minute, 0, 0);
      return {
        label: `Hoje às ${s.slot}`,
        horario: s.slot,
        data: dt,
      };
    }
  }

  const amanha = new Date(
    agora.getFullYear(),
    agora.getMonth(),
    agora.getDate() + 1,
    fallback.parsed.hour,
    fallback.parsed.minute,
    0,
    0
  );
  return {
    label: `Amanhã às ${fallback.slot}`,
    horario: fallback.slot,
    data: amanha,
  };
}

/**
 * Verifica se há uma janela diária (11:00 ou 18:00) já vencida hoje que ainda não foi executada.
 * Retorna a chave única da janela ("YYYY-MM-DD@HH:MM") ou null se já foi executada / ainda não chegou o horário.
 */
export function verificarJanelaAgendadaPendente(
  config: Pick<AutopilotConfig, "ativo" | "pausadoManualmente" | "horariosAgendados" | "janelasExecutadas" | "objetos">,
  agora: Date = new Date()
): string | null {
  if (!config.ativo || config.pausadoManualmente === true) return null;
  if (!Array.isArray(config.objetos) || config.objetos.length === 0) return null;

  const slots = (config.horariosAgendados?.length ? config.horariosAgendados : [...AUTOPILOT_HORARIOS_PADRAO])
    .map((slot) => ({ slot, parsed: parseHorarioSlot(slot) }))
    .filter((x): x is { slot: string; parsed: { hour: number; minute: number } } => x.parsed !== null)
    .sort((a, b) => a.parsed.hour * 60 + a.parsed.minute - (b.parsed.hour * 60 + b.parsed.minute));

  const minutosAgora = agora.getHours() * 60 + agora.getMinutes();
  const dataKey = formatarChaveDataLocal(agora);

  let ultimaJanelaVencida: string | null = null;
  for (const s of slots) {
    const minutosSlot = s.parsed.hour * 60 + s.parsed.minute;
    if (minutosAgora >= minutosSlot) {
      ultimaJanelaVencida = `${dataKey}@${s.slot}`;
    }
  }

  if (!ultimaJanelaVencida) return null;
  if (config.janelasExecutadas?.[ultimaJanelaVencida]) return null;
  return ultimaJanelaVencida;
}

export function marcarJanelaExecutada(config: AutopilotConfig, janelaKey: string, agora: Date = new Date()): AutopilotConfig {
  // Mantém somente os últimos 14 registros para não crescer indefinidamente no localStorage
  const entries = Object.entries(config.janelasExecutadas || {});
  const recentes = entries.slice(-13);
  const atualizado: AutopilotConfig = {
    ...config,
    ultimaExecucaoEm: agora.toISOString(),
    janelasExecutadas: {
      ...Object.fromEntries(recentes),
      [janelaKey]: agora.toISOString(),
    },
  };
  return atualizado;
}

function parseValorMonetarioTexto(val?: string | number | null): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  const s = String(val || "").replace(/R\$\s*/gi, "").trim();
  if (!s) return 0;
  const normalized =
    s.includes(",") && s.includes(".")
      ? s.replace(/\./g, "").replace(",", ".")
      : s.includes(",")
      ? s.replace(",", ".")
      : s;
  const n = parseFloat(normalized.replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function formatarMoedaBR(n: number): string {
  return n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function montarLinkPncp(raw: any): string {
  const direto = String(raw?.linkSistemaOrigem || raw?.linkPNCP || raw?.link_pncp || "").trim();
  if (direto && /^https?:\/\//i.test(direto)) return direto;
  const ctrl = String(raw?.numeroControlePNCP || raw?.numero_controle_pncp || "").trim();
  const m = ctrl.match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
  if (m) {
    const [, cnpj, seq, ano] = m;
    return `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${Number(seq)}`;
  }
  const cnpj = String(raw?.orgaoEntidade?.cnpj || raw?.orgao_cnpj || "").replace(/\D/g, "");
  const ano = String(raw?.anoCompra || raw?.ano || "").trim();
  const seq = String(raw?.sequencialCompra || raw?.numero_sequencial || "").trim();
  if (cnpj.length === 14 && ano && seq) {
    return `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${Number(seq)}`;
  }
  return "";
}

function extrairDadosBasicosPncp(raw: any, objetoBuscado: string) {
  const numeroControlePNCP = String(
    raw?.numeroControlePNCP || raw?.numero_controle_pncp || raw?.id || ""
  ).trim();
  const orgao = String(
    raw?.orgaoEntidade?.razaoSocial || raw?.orgao_nome || raw?.orgao || "Órgão Público"
  ).trim();
  const municipio = String(
    raw?.unidadeOrgao?.municipioNome || raw?.municipio_nome || raw?.municipio || ""
  ).trim();
  const codigoIbge = String(
    raw?.unidadeOrgao?.codigoIbge || raw?.municipio_id || raw?.codigoIbge || ""
  ).trim();
  const unidade = String(
    raw?.unidadeOrgao?.nomeUnidade || raw?.unidade_nome || raw?.nomeUnidade || ""
  ).trim();
  const esferaId = String(
    raw?.orgaoEntidade?.esferaId || raw?.esfera_id || raw?.esferaId || ""
  )
    .trim()
    .toUpperCase();
  const uf = String(
    raw?.unidadeOrgao?.ufSigla || raw?.uf || ""
  )
    .trim()
    .toUpperCase();
  const modalidade = String(
    raw?.modalidadeNome || raw?.modalidade_licitacao_nome || raw?.modalidade || "Licitação"
  ).trim();
  const portal = String(
    raw?.nomeUnidade || raw?.fonte || raw?.sistemaOrigem || "PNCP"
  ).trim();
  const uasg = String(
    raw?.unidadeOrgao?.codigoUnidade || raw?.unidade_codigo || ""
  ).trim();
  const numeroCompra = String(
    raw?.numeroCompra
      ? `${modalidade.split(" ")[0]} ${raw.numeroCompra}/${raw.anoCompra || ""}`
      : raw?.processo || raw?.title || numeroControlePNCP
  ).trim();
  const objetoCompra = String(
    raw?.objetoCompra || raw?.description || raw?.objeto || objetoBuscado
  ).trim();
  const valorEstimadoTotal = Math.max(
    0,
    Number(raw?.valorTotalEstimado ?? raw?.valor_global ?? raw?.valorEstimado ?? 0) || 0
  );
  const dataPref = extrairDataPncpPreferencial(raw);
  const dataHoraDisputa =
    dataPref?.dataFormatada ||
    normalizarDataHoraDisputa(raw?.dataEncerramentoProposta || raw?.dataAberturaProposta || "") ||
    "";
  const linkPNCP = montarLinkPncp(raw);
  const cnpjOrgao =
    String(raw?.orgaoEntidade?.cnpj || raw?.orgao_cnpj || "").replace(/\D/g, "") ||
    (numeroControlePNCP.match(/^(\d{14})-/)?.[1] || "");

  return {
    numeroControlePNCP,
    cnpjOrgao,
    orgao,
    municipio,
    codigoIbge,
    unidade,
    esferaId,
    uf,
    modalidade,
    portal,
    uasg,
    numeroCompra,
    objetoCompra,
    valorEstimadoTotal,
    dataHoraDisputa,
    linkPNCP,
  };
}

interface ItemCandidatoTR {
  numeroItem?: number;
  descricaoItem: string;
  especificacao: string;
  quantidade: number;
  unidade: string;
  valorUnitarioEstimado: number;
  receitaBaseTotal: number;
}

/**
 * Seleciona SOMENTE itens estritamente aderentes ao produto ou serviço solicitado pelo usuário.
 * NUNCA retorna itens não solicitados de um edital multi-item.
 */
function selecionarItensRelevantesTR(
  objetoBuscado: string,
  itensPncp: ItemPrecoPncp[],
  analysis: EditalAnalysis | null,
  objetoCompraFallback: string,
  valorEstimadoTotalFallback: number,
  maxItens = 3
): ItemCandidatoTR[] {
  // 1. Itens oficiais do PNCP — filtro rigoroso por aderência ao objeto solicitado
  const validosPncp = itensPncp.filter(
    (it) => it.descricao && (it.valorUnitarioEstimado > 0 || it.valorTotal > 0)
  );
  if (validosPncp.length > 0) {
    const aderentesPncp = validosPncp
      .map((it) => ({
        item: it,
        evalRes: avaliarAderenciaObjetoSolicitado({
          objetoSolicitado: objetoBuscado,
          textoCandidato: it.descricao,
          unidadeCandidato: it.unidadeMedida,
        }),
      }))
      .filter((x) => x.evalRes.aderente)
      .sort((a, b) => b.evalRes.score - a.evalRes.score)
      .slice(0, maxItens);

    // Se o edital possui itens oficiais listados mas NENHUM corresponde ao que o usuário pediu, retorna vazio (NUNCA cotar outro produto!)
    if (aderentesPncp.length === 0) return [];

    return aderentesPncp.map(({ item: escolhido }) => {
      const qtd = Math.max(1, Number(escolhido.quantidade) || 1);
      const unit =
        escolhido.valorUnitarioEstimado > 0
          ? escolhido.valorUnitarioEstimado
          : escolhido.valorTotal > 0
          ? Math.round((escolhido.valorTotal / qtd) * 100) / 100
          : 0;
      const receitaBase = escolhido.valorTotal > 0 ? escolhido.valorTotal : unit * qtd;
      return {
        numeroItem: escolhido.numeroItem,
        descricaoItem: escolhido.descricao,
        especificacao: [
          escolhido.descricao,
          analysis?.descricaoProduto ? `Contexto Edital: ${analysis.descricaoProduto}` : "",
        ]
          .filter(Boolean)
          .join(" | "),
        quantidade: qtd,
        unidade: escolhido.unidadeMedida || "UN",
        valorUnitarioEstimado: unit,
        receitaBaseTotal: receitaBase > 0 ? receitaBase : valorEstimadoTotalFallback,
      };
    });
  }

  // 2. Itens extraídos da análise do Edital/TR pela IA — mesmo filtro rigoroso
  const itensEdital = Array.isArray(analysis?.itensEdital) ? analysis!.itensEdital : [];
  if (itensEdital.length > 0) {
    const aderentesEdital = itensEdital
      .map((it, idx) => ({
        item: it,
        idx,
        evalRes: avaliarAderenciaObjetoSolicitado({
          objetoSolicitado: objetoBuscado,
          textoCandidato: it.descricao || "",
          unidadeCandidato: it.unidade,
        }),
      }))
      .filter((x) => x.evalRes.aderente)
      .sort((a, b) => b.evalRes.score - a.evalRes.score)
      .slice(0, maxItens);

    if (aderentesEdital.length === 0) return [];

    return aderentesEdital.map(({ item: escolhido, idx }) => {
      const qtd = Math.max(1, Number(escolhido.quantidade) || 1);
      const valorItemTexto = parseValorMonetarioTexto(escolhido.valorEstimado);
      const receitaBase =
        valorItemTexto > 0
          ? valorItemTexto
          : aderentesEdital.length === 1 && valorEstimadoTotalFallback > 0
          ? valorEstimadoTotalFallback
          : parseValorMonetarioTexto(analysis?.viabilidadeFinanceira?.valorEstimado);
      const unit = receitaBase > 0 ? Math.round((receitaBase / qtd) * 100) / 100 : 0;
      return {
        numeroItem: idx + 1,
        descricaoItem: escolhido.descricao || objetoCompraFallback,
        especificacao: analysis?.descricaoProduto || escolhido.descricao || objetoCompraFallback,
        quantidade: qtd,
        unidade: escolhido.unidade || "UN",
        valorUnitarioEstimado: unit,
        receitaBaseTotal: receitaBase,
      };
    });
  }

  // 3. Fallback para o objeto principal da compra — SOMENTE se aderente ao objeto solicitado
  const descricaoFallback = analysis?.descricaoProduto || objetoCompraFallback || "";
  const evalFallback = avaliarAderenciaObjetoSolicitado({
    objetoSolicitado: objetoBuscado,
    textoCandidato: `${descricaoFallback} ${objetoCompraFallback}`,
  });
  if (!evalFallback.aderente) return [];

  const receitaFallback =
    valorEstimadoTotalFallback > 0
      ? valorEstimadoTotalFallback
      : parseValorMonetarioTexto(analysis?.viabilidadeFinanceira?.valorEstimado);

  return [
    {
      numeroItem: 1,
      descricaoItem: descricaoFallback || objetoCompraFallback,
      especificacao: descricaoFallback || objetoCompraFallback,
      quantidade: 1,
      unidade: evalFallback.tipoSolicitado === "servico" ? "SV" : "UN",
      valorUnitarioEstimado: receitaFallback,
      receitaBaseTotal: receitaFallback,
    },
  ];
}

/**
 * Grava ou atualiza a disputa aprovada diretamente no Calendário e Planilha de Disputas,
 * com selo "Analisado por IA", selo visível de Alerta de Risco (quando houver armadilhas)
 * e vínculo com o Kit Pré-Preparado.
 */
export function agendarDisputaAutopilotNoCalendario(
  resultado: AutopilotDisputaResultado
): DisputaRow {
  const STORAGE_KEY = "aip_disputas_sheet";
  let rows: DisputaRow[] = [];
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) rows = parsed;
    }
  } catch {
    rows = [];
  }

  const normLink = (resultado.linkPNCP || "").trim().toLowerCase();
  const normOrgao = (resultado.orgao || "").trim().toLowerCase();
  const normNum = (resultado.numeroCompra || "").trim().toLowerCase();

  const existenteIdx = rows.findIndex(
    (r) =>
      (normLink && (r.linkPNCP || "").trim().toLowerCase() === normLink) ||
      (normOrgao &&
        normNum &&
        (r.orgao || "").trim().toLowerCase() === normOrgao &&
        (r.numeroLicitacao || "").trim().toLowerCase() === normNum)
  );

  const calc = resultado.calculoFiscal;
  const cot = resultado.cotacao;
  const frete = resultado.calculoFrete;
  const arm = resultado.radarArmadilhas;
  const receitaItem = calc?.receitaEstimadaTotal || resultado.valorEstimadoTotal || 0;
  const alvo = calc?.nossoValorAlvoTotal || receitaItem;
  const piso = calc?.valorMinimoPisoTotal || 0;

  const seloRiscoObs =
    arm && arm.nivelRisco === "alto"
      ? `[ALERTA RISCO ALTO: ${arm.armadilhas.map((a) => a.titulo).join(" · ")}]`
      : arm && arm.nivelRisco === "medio"
      ? `[ALERTA RISCO MÉDIO: ${arm.armadilhas.map((a) => a.titulo).join(" · ")}]`
      : "";

  const linhasResumo = [
    `${SELO_ANALISADO_POR_IA_PREFIXO} • Piloto Automático]`,
    seloRiscoObs,
    `CAPAG ${resultado.notaCapag} (${resultado.capagStatusPagador})`,
    cot
      ? `Cotação: ${formatarMoedaBR(cot.precoUnitarioMedio)}/un via ${cot.fontePrincipal}${
          cot.ofertas?.[0]?.url ? ` (${cot.ofertas[0].url})` : ""
        }`
      : "",
    frete && frete.valorTotalLogistica > 0
      ? `${frete.resumoCurto} (${formatarMoedaBR(frete.valorTotalLogistica)})`
      : "",
    calc
      ? `Impostos: ${calc.resumoFiscalCurto} (${formatarMoedaBR(calc.valorImpostosTotal)}) | Lance Piso: ${formatarMoedaBR(
          piso
        )} | Lucro Líq.: ${formatarMoedaBR(calc.lucroLiquidoTotal)} (${calc.margemLiquidaPercentual
          .toFixed(1)
          .replace(".", ",")}%)`
      : "",
    resultado.competitividade && resultado.competitividade.amostraAnalisada > 0
      ? `Competitividade: ${resultado.competitividade.descontoMedioHistoricoPct.toFixed(1).replace(".", ",")}% desc. médio (${resultado.competitividade.classificacao})`
      : "",
    resultado.prazoEntrega ? `Entrega: ${resultado.prazoEntrega}` : "",
    resultado.prazoPagamento ? `Pagamento: ${resultado.prazoPagamento}` : "",
  ]
    .filter(Boolean)
    .join(" | ");

  const rowId =
    existenteIdx >= 0
      ? rows[existenteIdx].id
      : typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `ai-disputa-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const novaLinha: DisputaRow = {
    ...(existenteIdx >= 0 ? rows[existenteIdx] : {}),
    id: rowId,
    orgao: resultado.orgao,
    uasgUndCompradora: resultado.uasg || (resultado.municipio ? `${resultado.municipio}/${resultado.uf}` : resultado.uf),
    numeroLicitacao: resultado.numeroCompra || resultado.numeroControlePNCP,
    portal: resultado.portal || "PNCP",
    produtoItem: resultado.objetoCompra.slice(0, 220),
    quantidade: Math.max(1, resultado.quantidadeReferencia || 1),
    unidadeMedida: resultado.unidadeReferencia || "UN",
    valorEstimadoItem: Math.round(receitaItem * 100) / 100,
    nossoValorAlvo: Math.round(alvo * 100) / 100,
    valorMinimoPiso: Math.round(piso * 100) / 100,
    dataHoraDisputa: resultado.dataHoraDisputa || "",
    status: existenteIdx >= 0 ? rows[existenteIdx].status : "Agendada",
    observacoes: linhasResumo,
    linkPNCP: resultado.linkPNCP || undefined,
    noCalendario: true,
    analisadoPorIA: true,
    nivelRiscoArmadilhas: arm?.nivelRisco || "baixo",
    armadilhasResumo: arm && arm.totalArmadilhas > 0 ? arm.resumoCurto : undefined,
    autopilotDisputaId: resultado.id,
  };

  if (existenteIdx >= 0) {
    rows[existenteIdx] = novaLinha;
  } else {
    rows = [novaLinha, ...rows];
  }

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rows));
  } catch {
    // ignore storage quota errors
  }

  definirDisputaAnalisadaPorIALocal(novaLinha.id, true);
  if (arm && arm.totalArmadilhas > 0) {
    definirRiscoArmadilhasLocal(novaLinha.id, {
      nivelRiscoArmadilhas: arm.nivelRisco,
      armadilhasResumo: arm.resumoCurto,
      autopilotDisputaId: resultado.id,
    });
  } else {
    definirRiscoArmadilhasLocal(novaLinha.id, {
      nivelRiscoArmadilhas: "baixo",
      armadilhasResumo: "",
      autopilotDisputaId: resultado.id,
    });
  }

  // Garante que o Kit Pré-Preparado também fique indexado pelo ID da disputa no Calendário
  if (resultado.kitPrePreparado) {
    salvarKitPrePreparado(resultado.kitPrePreparado, [
      novaLinha.id,
      resultado.id,
      resultado.numeroControlePNCP,
    ]);
  }

  marcarDisputaPendenteSync(novaLinha.id);

  saveDisputaToSupabase(novaLinha)
    .then((res) => {
      if (res?.success) {
        limparDisputaPendenteSync(novaLinha.id);
      }
    })
    .catch(() => {});

  window.dispatchEvent(new Event("aip_sync_disputas"));
  return novaLinha;
}

/**
 * Remove uma disputa previamente agendada pelo Piloto Automático do Calendário
 * (acionado quando o usuário revisa as ofertas e marca "Não vale a pena — Descartar").
 */
export function removerDisputaAutopilotDoCalendario(
  resultado: AutopilotDisputaResultado
): boolean {
  const STORAGE_KEY = "aip_disputas_sheet";
  let rows: DisputaRow[] = [];
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (Array.isArray(parsed)) rows = parsed;
    }
  } catch {
    return false;
  }

  const normLink = (resultado.linkPNCP || "").trim().toLowerCase();
  const normOrgao = (resultado.orgao || "").trim().toLowerCase();
  const normNum = (resultado.numeroCompra || "").trim().toLowerCase();
  const targetId = resultado.disputaCalendarioId || "";

  const filtradas = rows.filter((r) => {
    if (targetId && r.id === targetId) return false;
    if (normLink && (r.linkPNCP || "").trim().toLowerCase() === normLink) return false;
    if (
      normOrgao &&
      normNum &&
      (r.orgao || "").trim().toLowerCase() === normOrgao &&
      (r.numeroLicitacao || "").trim().toLowerCase() === normNum
    ) {
      return false;
    }
    return true;
  });

  if (filtradas.length === rows.length) return false;

  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(filtradas));
  } catch {
    // ignore storage quota errors
  }
  window.dispatchEvent(new Event("aip_sync_disputas"));
  return true;
}

/**
 * Gera todas as chaves normalizadas que identificam univocamente uma disputa
 * (ID do resultado, número de controle PNCP, link PNCP e par órgão::número).
 */
export function gerarChavesDisputaExcluida(alvo: {
  id?: string;
  numeroControlePNCP?: string;
  linkPNCP?: string;
  orgao?: string;
  numeroCompra?: string;
}): string[] {
  const bruto = [
    alvo.id || "",
    alvo.numeroControlePNCP || "",
    alvo.linkPNCP || "",
    alvo.orgao && alvo.numeroCompra ? `${alvo.orgao}::${alvo.numeroCompra}` : "",
  ];
  return Array.from(
    new Set(
      bruto
        .map((v) => String(v || "").trim().toLowerCase())
        .filter((v) => v.length >= 3)
    )
  );
}

/**
 * Verifica se uma disputa (ou candidato PNCP) já foi apagada/bloqueada pelo usuário.
 */
export function ehDisputaExcluida(
  alvo: {
    id?: string;
    numeroControlePNCP?: string;
    linkPNCP?: string;
    orgao?: string;
    numeroCompra?: string;
  },
  disputasExcluidas?: string[]
): boolean {
  if (!Array.isArray(disputasExcluidas) || disputasExcluidas.length === 0) return false;
  const setExcluidas = new Set(
    disputasExcluidas.map((c) => String(c || "").trim().toLowerCase()).filter(Boolean)
  );
  if (setExcluidas.size === 0) return false;
  return gerarChavesDisputaExcluida(alvo).some((k) => setExcluidas.has(k));
}

/**
 * Verifica se a disputa analisada está atualmente presente no Calendário / Planilha de Disputas.
 */
export function disputaEstaNoCalendario(resultado: AutopilotDisputaResultado): boolean {
  if (resultado.agendadaNoCalendario) return true;
  try {
    const saved = localStorage.getItem("aip_disputas_sheet");
    if (!saved) return false;
    const rows = JSON.parse(saved);
    if (!Array.isArray(rows)) return false;
    const normLink = (resultado.linkPNCP || "").trim().toLowerCase();
    const normOrgao = (resultado.orgao || "").trim().toLowerCase();
    const normNum = (resultado.numeroCompra || "").trim().toLowerCase();
    const targetId = resultado.disputaCalendarioId || "";
    return rows.some((r: DisputaRow) => {
      if (targetId && r.id === targetId) return true;
      if (r.autopilotDisputaId && r.autopilotDisputaId === resultado.id) return true;
      if (normLink && (r.linkPNCP || "").trim().toLowerCase() === normLink) return true;
      if (
        normOrgao &&
        normNum &&
        (r.orgao || "").trim().toLowerCase() === normOrgao &&
        (r.numeroLicitacao || "").trim().toLowerCase() === normNum
      ) {
        return true;
      }
      return false;
    });
  } catch {
    return false;
  }
}

/**
 * Apaga individualmente uma cotação analisada, bloqueia definitivamente contra retorno
 * nas próximas varreduras automáticas (11h/18h) e opcionalmente remove também do Calendário.
 */
export function excluirResultadoAutopilot(
  resultado: AutopilotDisputaResultado,
  options: { removerDoCalendario: boolean }
): {
  resultadosAtualizados: AutopilotDisputaResultado[];
  configAtualizada: AutopilotConfig;
  removidaDoCalendario: boolean;
} {
  const chavesBloqueio = gerarChavesDisputaExcluida(resultado);
  const bloqueioSet = new Set(chavesBloqueio);

  // 1. Remove da lista local de resultados analisados
  const atuais = carregarResultadosAutopilot();
  const resultadosAtualizados = atuais.filter((r) => {
    if (r.id === resultado.id) return false;
    return !gerarChavesDisputaExcluida(r).some((k) => bloqueioSet.has(k));
  });
  salvarResultadosAutopilot(resultadosAtualizados);

  // 2. Persiste bloqueio definitivo em config.disputasExcluidas (navegador + servidor)
  const cfgAtual = carregarConfigAutopilot();
  const disputasExcluidas = Array.from(
    new Set([...(cfgAtual.disputasExcluidas || []), ...chavesBloqueio])
  ).slice(-500);
  const configAtualizada: AutopilotConfig = {
    ...cfgAtual,
    disputasExcluidas,
  };
  salvarConfigAutopilot(configAtualizada);

  // 3. Remove do Calendário se solicitado pelo usuário
  const removidaDoCalendario = options.removerDoCalendario
    ? removerDisputaAutopilotDoCalendario(resultado)
    : false;

  // 4. Notifica o servidor 24h para remover da fila de segundo plano e registrar bloqueio
  if (typeof window !== "undefined" && chavesBloqueio.length > 0) {
    apiFetch("/api/autopilot/server-delete", {
      method: "POST",
      body: { chaves: chavesBloqueio },
    }).catch(() => {
      // ignora em modo offline ou ambiente de teste sem servidor ativo
    });
  }

  return {
    resultadosAtualizados,
    configAtualizada,
    removidaDoCalendario,
  };
}

function persistirResultadoAutopilotAtualizado(
  atualizado: AutopilotDisputaResultado
): AutopilotDisputaResultado[] {
  const atuais = carregarResultadosAutopilot();
  const existe = atuais.some((r) => r.id === atualizado.id);
  const proximaLista = existe
    ? atuais.map((r) => (r.id === atualizado.id ? atualizado : r))
    : [atualizado, ...atuais];
  salvarResultadosAutopilot(proximaLista);
  return proximaLista;
}

/**
 * Recalcula integralmente frete, tributos estaduais, lucro líquido, lance piso/alvo,
 * Kit Pré-Preparado e evento no Calendário (se agendado) a partir da oferta escolhida pelo usuário.
 */
export function recalcularDisputaPorOferta(
  resultado: AutopilotDisputaResultado,
  novaOfertaIndex: number,
  config: AutopilotConfig
): AutopilotDisputaResultado {
  const cot = resultado.cotacao;
  const ofertas = cot?.ofertas || [];
  if (!cot || ofertas.length === 0) return resultado;

  const idxSeguro = Math.min(Math.max(0, novaOfertaIndex), ofertas.length - 1);
  const oferta = ofertas[idxSeguro];
  if (!oferta || !(oferta.precoUnitario > 0)) return resultado;

  const tipoObj: TipoObjetoLicitacao =
    cot.tipoObjeto || classificarTipoObjeto(resultado.objetoBuscado || resultado.objetoCompra);
  const ehTabelaPropria =
    cot.origemPesquisa === "tabela_propria" ||
    oferta.fonte.toLowerCase().includes("tabela própria");
  const descontoAtacadoPct =
    !ehTabelaPropria && tipoObj === "produto"
      ? Math.min(50, Math.max(0, Number(config.descontoAtacadoPercentual) || 0))
      : 0;
  const fatorAtacado = descontoAtacadoPct > 0 ? 1 - descontoAtacadoPct / 100 : 1;
  const custoUnitEfetivo = Math.round(oferta.precoUnitario * fatorAtacado * 100) / 100;

  const qtdRef = Math.max(1, Number(resultado.quantidadeReferencia) || 1);
  const custoProdutosTotal = Math.round(custoUnitEfetivo * qtdRef * 100) / 100;
  const receitaEstimadaTotal =
    resultado.calculoFiscal?.receitaEstimadaTotal ||
    resultado.valorEstimadoTotal ||
    Math.round(custoProdutosTotal * 1.25 * 100) / 100;

  const ufDisputa = (resultado.uf || config.configFiscal.ufOrigem || "SP").toUpperCase();
  const calculoFrete = calcularEstimativaFreteDisputa({
    ufOrigem: config.configFiscal.ufOrigem,
    ufDestino: ufDisputa,
    municipioDestino: resultado.municipio,
    descricaoObjeto: resultado.objetoCompra,
    custoProdutosTotal,
    freteAutomaticoAtivo: tipoObj === "produto" && config.freteAutomaticoAtivo !== false,
    custosOperacionaisPercentual: config.custosOperacionaisPercentual || 0,
  });

  const calculoFiscal = calcularImpostosEMargemDisputa({
    receitaEstimadaTotal,
    custoProdutosTotal,
    ufDestino: ufDisputa,
    configFiscal: config.configFiscal,
    percentualFreteLogisticaOverride: calculoFrete.percentualTotalLogistica,
  });

  const origemCustoPrincipal: "tabela_propria" | "cotacao_atacado" | "cotacao_web" =
    ehTabelaPropria
      ? "tabela_propria"
      : descontoAtacadoPct > 0
      ? "cotacao_atacado"
      : "cotacao_web";

  const canalEscolhido = oferta.url
    ? extrairNomeCanalDeUrl(oferta.url, oferta.fonte)
    : oferta.fonte;

  const itensAtualizados: ItemAnalisadoAutopilot[] =
    resultado.itensAnalisados && resultado.itensAnalisados.length > 0
      ? resultado.itensAnalisados.map((it, i) =>
          i === 0
            ? {
                ...it,
                custoUnitario: custoUnitEfetivo,
                custoTotal: Math.round(custoUnitEfetivo * it.quantidade * 100) / 100,
                origemCusto: origemCustoPrincipal,
                fornecedorReferencia:
                  descontoAtacadoPct > 0
                    ? `${canalEscolhido} (-${descontoAtacadoPct}% atacado)`
                    : canalEscolhido,
                descontoAtacadoAplicadoPct: descontoAtacadoPct,
                margemBrutaPct:
                  it.valorTotalEstimado > 0
                    ? Math.round(
                        ((it.valorTotalEstimado - custoUnitEfetivo * it.quantidade) /
                          it.valorTotalEstimado) *
                          1000
                      ) / 10
                    : it.margemBrutaPct,
              }
            : it
        )
      : [
          {
            numeroItem: 1,
            descricao: resultado.objetoCompra,
            quantidade: qtdRef,
            unidade: resultado.unidadeReferencia || "UN",
            valorUnitarioEstimado: Math.round((receitaEstimadaTotal / qtdRef) * 100) / 100,
            valorTotalEstimado: receitaEstimadaTotal,
            custoUnitario: custoUnitEfetivo,
            custoTotal: custoProdutosTotal,
            origemCusto: origemCustoPrincipal,
            fornecedorReferencia:
              descontoAtacadoPct > 0
                ? `${canalEscolhido} (-${descontoAtacadoPct}% atacado)`
                : canalEscolhido,
            descontoAtacadoAplicadoPct: descontoAtacadoPct,
            margemBrutaPct:
              receitaEstimadaTotal > 0
                ? Math.round(((receitaEstimadaTotal - custoProdutosTotal) / receitaEstimadaTotal) * 1000) / 10
                : 0,
          },
        ];

  const kitAtualizado = gerarKitPrePreparado({
    disputaId: resultado.id,
    numeroControlePNCP: resultado.numeroControlePNCP,
    linkPNCP: resultado.linkPNCP,
    orgao: resultado.orgao,
    municipio: resultado.municipio,
    uf: ufDisputa,
    numeroCompra: resultado.numeroCompra,
    modalidade: resultado.modalidade,
    portal: resultado.portal,
    dataHoraDisputa: resultado.dataHoraDisputa,
    objetoCompra: resultado.objetoCompra,
    prazoEntrega: resultado.prazoEntrega,
    prazoPagamento: resultado.prazoPagamento,
    itensCotados: itensAtualizados,
    valorEstimadoTotal: receitaEstimadaTotal,
    custoProdutosTotal,
    valorImpostosTotal: calculoFiscal.valorImpostosTotal,
    aliquotaImpostosPct: calculoFiscal.aliquotaTotalImpostos,
    valorFreteLogisticaTotal: calculoFiscal.valorFreteDespesasTotal,
    custoTotalOperacao: calculoFiscal.custoTotalOperacao,
    lancePisoTotal: calculoFiscal.valorMinimoPisoTotal,
    lanceAlvoSugeridoTotal: calculoFiscal.nossoValorAlvoTotal,
    lucroNoEstimadoTotal: calculoFiscal.lucroLiquidoTotal,
    margemNoEstimadoPct: calculoFiscal.margemLiquidaPercentual,
    margemMinimaExigidaPct: calculoFiscal.margemLucroMinimaExigida,
    resumoFiscal: calculoFiscal.resumoFiscalCurto,
    resumoFrete: calculoFrete.resumoCurto,
    radarArmadilhas: resultado.radarArmadilhas,
    competitividade: resultado.competitividade,
  });

  const margemFmt = calculoFiscal.margemLiquidaPercentual.toFixed(1).replace(".", ",");
  const minimoFmt = calculoFiscal.margemLucroMinimaExigida.toFixed(1).replace(".", ",");
  const capagOk = ehCapagElegivelAutopilot(resultado.notaCapag);
  const atingiu = capagOk && calculoFiscal.atingiuMargemMinima;

  const novaDecisao: AutopilotStatusDecisao =
    !capagOk
      ? "reprovada_capag"
      : resultado.revisaoUsuario === "confirmada" || atingiu
      ? "aprovada_calendario"
      : "reprovada_margem";

  const atualizado: AutopilotDisputaResultado = {
    ...resultado,
    ofertaSelecionadaIndex: idxSeguro,
    origemCustoPrincipal,
    decisao: novaDecisao,
    motivoDecisao: atingiu
      ? `Recalculado com ${canalEscolhido} (${formatarMoedaBR(custoUnitEfetivo)}/${resultado.unidadeReferencia.toLowerCase()}): lucro líquido de ${margemFmt}% (${formatarMoedaBR(calculoFiscal.lucroLiquidoTotal)}), acima do mínimo de ${minimoFmt}%.`
      : `Recalculado com ${canalEscolhido} (${formatarMoedaBR(custoUnitEfetivo)}/${resultado.unidadeReferencia.toLowerCase()}): lucro líquido de ${margemFmt}% (${formatarMoedaBR(calculoFiscal.lucroLiquidoTotal)}) abaixo do mínimo de ${minimoFmt}%.`,
    cotacao: {
      ...cot,
      fonteConfiavel: true,
      fontePrincipal: canalEscolhido,
      canalPrincipal: canalEscolhido,
      urlCanalPrincipal: oferta.url || cot.urlCanalPrincipal || "",
      precoUnitarioMedio: custoUnitEfetivo,
    },
    itensAnalisados: itensAtualizados,
    calculoFrete,
    calculoFiscal,
    kitPrePreparado: kitAtualizado,
  };

  salvarKitPrePreparado(kitAtualizado, [
    atualizado.id,
    atualizado.numeroControlePNCP,
    ...(atualizado.disputaCalendarioId ? [atualizado.disputaCalendarioId] : []),
  ]);

  if (atualizado.agendadaNoCalendario) {
    const linhaAtualizada = agendarDisputaAutopilotNoCalendario(atualizado);
    atualizado.disputaCalendarioId = linhaAtualizada.id;
  }

  persistirResultadoAutopilotAtualizado(atualizado);
  return atualizado;
}

/**
 * Registra a decisão final do usuário após revisar o dossiê e os marketplaces:
 * - "confirmada": confirma participação e garante agendamento no Calendário com o produto escolhido.
 * - "descartada": descarta a disputa e remove automaticamente do Calendário se estiver agendada.
 */
export function aplicarRevisaoUsuarioDisputa(
  resultado: AutopilotDisputaResultado,
  revisao: "confirmada" | "descartada",
  config?: AutopilotConfig
): AutopilotDisputaResultado {
  const agoraIso = new Date().toISOString();

  if (revisao === "descartada") {
    removerDisputaAutopilotDoCalendario(resultado);
    const descartado: AutopilotDisputaResultado = {
      ...resultado,
      revisaoUsuario: "descartada",
      revisadoEm: agoraIso,
      agendadaNoCalendario: false,
      disputaCalendarioId: undefined,
    };
    persistirResultadoAutopilotAtualizado(descartado);
    return descartado;
  }

  let base = resultado;
  if (config && resultado.cotacao?.ofertas && resultado.cotacao.ofertas.length > 0 && !resultado.calculoFiscal) {
    base = recalcularDisputaPorOferta(resultado, resultado.ofertaSelecionadaIndex ?? 0, config);
  }

  const confirmado: AutopilotDisputaResultado = {
    ...base,
    revisaoUsuario: "confirmada",
    revisadoEm: agoraIso,
    decisao: "aprovada_calendario",
    agendadaNoCalendario: true,
  };
  const linhaSalva = agendarDisputaAutopilotNoCalendario(confirmado);
  confirmado.disputaCalendarioId = linhaSalva.id;

  persistirResultadoAutopilotAtualizado(confirmado);
  return confirmado;
}

/**
 * Dispara busca web complementar sob demanda para encontrar mais lojas/marketplaces
 * para a disputa aberta na janela lateral, mesclando sem perder as ofertas existentes.
 */
export async function pesquisarMaisOfertasDisputa(
  resultado: AutopilotDisputaResultado,
  config: AutopilotConfig
): Promise<{ atualizado: AutopilotDisputaResultado; novasOfertasCount: number }> {
  const ofertasAtuais = resultado.cotacao?.ofertas || [];
  const canaisJaListados = Array.from(
    new Set(ofertasAtuais.map((o) => o.fonte).filter(Boolean))
  );
  const tipoObj: TipoObjetoLicitacao =
    resultado.cotacao?.tipoObjeto ||
    classificarTipoObjeto(resultado.objetoBuscado || resultado.objetoCompra);
  const qtdRef = Math.max(1, Number(resultado.quantidadeReferencia) || 1);
  const valorUnitEst =
    resultado.valorEstimadoTotal > 0
      ? Math.round((resultado.valorEstimadoTotal / qtdRef) * 100) / 100
      : 0;

  const especificacaoCompleta = [
    resultado.objetoCompra,
    resultado.resumoEdital || "",
    ...(resultado.especificacoesEdital || []),
  ]
    .filter(Boolean)
    .join(" | ")
    .slice(0, 1500);

  const resp = await apiFetch("/api/autopilot/quote-price", {
    method: "POST",
    body: {
      produto: resultado.objetoCompra || resultado.objetoBuscado,
      especificacao: especificacaoCompleta,
      quantidade: qtdRef,
      unidade: resultado.unidadeReferencia || "UN",
      valorUnitarioEstimado: valorUnitEst,
      ufDestino: resultado.uf || "SP",
      tipoObjeto: tipoObj,
      canaisJaListados,
    },
  });

  if (!resp.ok) {
    const errJson = await resp.json().catch(() => null);
    throw new Error(errJson?.error || "Não foi possível pesquisar mais lojas agora.");
  }

  const data = await resp.json().catch(() => null);
  const novaQuote: AutopilotQuoteResult | null = data?.quote || null;
  const ofertasRecebidas = Array.isArray(novaQuote?.ofertas) ? novaQuote!.ofertas : [];

  const chaveOferta = (o: AutopilotQuoteOffer) =>
    `${(o.fonte || "").toLowerCase().trim()}::${(o.titulo || "").toLowerCase().trim().slice(0, 40)}::${Math.round(o.precoUnitario)}`;

  const ofertaSelecionadaAnterior =
    ofertasAtuais[resultado.ofertaSelecionadaIndex ?? 0] || null;
  const chaveSelecionadaAnterior = ofertaSelecionadaAnterior
    ? chaveOferta(ofertaSelecionadaAnterior)
    : "";

  const mapa = new Map<string, AutopilotQuoteOffer>();
  for (const o of ofertasAtuais) {
    if (o.atendeEspecificacaoEdital === "parcial") continue;
    mapa.set(chaveOferta(o), o);
  }
  let novasOfertasCount = 0;
  for (const o of ofertasRecebidas) {
    if (!(o.precoUnitario > 0)) continue;
    if (o.atendeEspecificacaoEdital === "parcial") continue;
    const ch = chaveOferta(o);
    if (!mapa.has(ch)) {
      mapa.set(ch, { ...o, atendeEspecificacaoEdital: "total" });
      novasOfertasCount += 1;
    }
  }

  const ofertasCombinadas = Array.from(mapa.values()).sort(
    (a, b) => a.precoUnitario - b.precoUnitario
  );

  if (ofertasCombinadas.length === 0) {
    return { atualizado: resultado, novasOfertasCount: 0 };
  }

  const fontesWebMap = new Map<string, { titulo: string; url: string }>();
  for (const f of [...(resultado.cotacao?.fontesWeb || []), ...(novaQuote?.fontesWeb || [])]) {
    if (f?.url && !fontesWebMap.has(f.url)) fontesWebMap.set(f.url, f);
  }
  const canaisUnicos = new Set(ofertasCombinadas.map((o) => (o.fonte || "").toLowerCase().trim()));

  const novoIdxSelecionado = chaveSelecionadaAnterior
    ? Math.max(
        0,
        ofertasCombinadas.findIndex((o) => chaveOferta(o) === chaveSelecionadaAnterior)
      )
    : 0;

  const atualizadoBase: AutopilotDisputaResultado = {
    ...resultado,
    cotacao: {
      ...(resultado.cotacao || {
        produtoPesquisado: resultado.objetoCompra,
        precoUnitarioMinimo: ofertasCombinadas[0].precoUnitario,
        precoUnitarioMedio: ofertasCombinadas[0].precoUnitario,
        fontePrincipal: ofertasCombinadas[0].fonte,
        origemPesquisa: "busca_web_tempo_real",
        ofertas: [],
        fontesWeb: [],
        observacaoCotacao: "",
      }),
      tipoObjeto: tipoObj,
      fonteConfiavel: true,
      origemPesquisa:
        novaQuote?.origemPesquisa && novaQuote.origemPesquisa !== "sem_fonte"
          ? novaQuote.origemPesquisa
          : resultado.cotacao?.origemPesquisa === "sem_fonte"
          ? "busca_web_tempo_real"
          : resultado.cotacao?.origemPesquisa || "busca_web_tempo_real",
      precoUnitarioMinimo: ofertasCombinadas[0].precoUnitario,
      ofertas: ofertasCombinadas,
      fontesWeb: Array.from(fontesWebMap.values()).slice(0, 10),
      totalCanaisUnicos: canaisUnicos.size,
      observacaoCotacao: `Pesquisa consolidada em ${canaisUnicos.size} loja${canaisUnicos.size > 1 ? "s" : ""} (${ofertasCombinadas.length} oferta${ofertasCombinadas.length > 1 ? "s" : ""}).`,
    },
  };

  const atualizado = recalcularDisputaPorOferta(atualizadoBase, novoIdxSelecionado, config);
  return { atualizado, novasOfertasCount };
}

export interface ExecutarAutopilotOptions {
  onProgress?: (progress: AutopilotRunProgress) => void;
  onItemComplete?: (item: AutopilotDisputaResultado) => void;
  signal?: AbortSignal;
}

/**
 * Executa a varredura autônoma completa:
 * 1) Busca no PNCP para cada objeto cadastrado com os filtros espelhados do Radar
 * 2) Valida nota CAPAG oficial (exige A+, A ou B)
 * 3) Analisa Edital + Termo de Referência via /api/analyze-edital
 * 4) Cota preço real de mercado (Mercado Livre, Shopee, fornecedores BR) via /api/autopilot/quote-price
 * 5) Calcula impostos por UF de origem/destino e regime tributário
 * 6) Agenda automaticamente no Calendário com selo "Analisado por IA" apenas as aprovadas
 */
export async function executarVarreduraAutopilot(
  config: AutopilotConfig,
  options: ExecutarAutopilotOptions = {}
): Promise<AutopilotRunSummary> {
  const { onProgress, onItemComplete, signal } = options;
  const objetosLimpos = (config.objetos || []).map((o) => o.trim()).filter(Boolean);

  if (objetosLimpos.length === 0) {
    throw new Error("Adicione pelo menos um tipo de produto ou objeto antes de iniciar a varredura.");
  }

  const progress: AutopilotRunProgress = {
    ativo: true,
    etapaAtual: "Buscando disputas no PNCP para os objetos configurados...",
    processadas: 0,
    totalEncontrado: 0,
    descartadasNegativas: 0,
    descartadasForaEscopo: 0,
    semFonteConfiavel: 0,
    aprovadas: 0,
    reprovadasCapag: 0,
    reprovadasMargem: 0,
    erros: 0,
  };
  const emitProgress = () => onProgress?.({ ...progress });
  emitProgress();

  const valorMinNum = parseValorMonetarioTexto(config.filtros.valorMin);
  const valorMaxNum = parseValorMonetarioTexto(config.filtros.valorMax);
  const palavrasNegativas = config.palavrasNegativas || [];
  const orgaosIgnorados = config.orgaosIgnorados || [];

  // 1. Coleta e deduplica disputas no PNCP, descartando palavras negativas, órgãos ignorados,
  //    serviços não solicitados e produtos fora do escopo antes de gastar análise da IA.
  const candidatosMap = new Map<string, { raw: any; objetoBuscado: string }>();

  for (const objeto of objetosLimpos) {
    if (signal?.aborted) break;
    progress.etapaAtual = `Procurando "${objeto}" no PNCP...`;
    emitProgress();

    try {
      const resp = await buscarContratacoesPncp({
        pagina: 1,
        tamanhoPagina: Math.max(12, config.limitePorExecucao * 2),
        status: config.filtros.status || "abertas",
        q: objeto,
        municipio: config.filtros.cidadeOrgao || undefined,
        ufs: config.filtros.ufs,
        modalidades: config.filtros.modalidades,
        fontes: config.filtros.fontes,
        periodDays: config.filtros.periodDays || 15,
      });

      for (const raw of resp.data || []) {
        const basico = extrairDadosBasicosPncp(raw, objeto);
        const chave =
          basico.numeroControlePNCP ||
          basico.linkPNCP ||
          `${basico.orgao}-${basico.numeroCompra}-${basico.objetoCompra.slice(0, 40)}`;
        if (!chave || candidatosMap.has(chave)) continue;

        // Bloqueio definitivo: nunca reanalisar disputas que o usuário apagou manualmente
        if (ehDisputaExcluida({ ...basico, id: chave }, config.disputasExcluidas)) {
          continue;
        }

        // Filtro imediato por órgãos ignorados e palavras-chave negativas
        if (verificarOrgaoIgnorado(basico.orgao, orgaosIgnorados)) {
          progress.descartadasNegativas = (progress.descartadasNegativas || 0) + 1;
          continue;
        }
        if (
          verificarExclusaoPorPalavrasNegativas(
            `${basico.objetoCompra} ${basico.numeroCompra}`,
            palavrasNegativas
          )
        ) {
          progress.descartadasNegativas = (progress.descartadasNegativas || 0) + 1;
          continue;
        }

        // Filtro rigoroso de escopo e tipo (Produto vs. Serviço):
        // Se usuário pediu produto, descarta serviços automaticamente; nunca cota produto não solicitado.
        const aderencia = avaliarAderenciaObjetoSolicitado({
          objetoSolicitado: objeto,
          textoCandidato: basico.objetoCompra,
        });
        if (!aderencia.aderente) {
          progress.descartadasForaEscopo = (progress.descartadasForaEscopo || 0) + 1;
          continue;
        }

        if (valorMinNum > 0 && basico.valorEstimadoTotal > 0 && basico.valorEstimadoTotal < valorMinNum) {
          continue;
        }
        if (valorMaxNum > 0 && basico.valorEstimadoTotal > 0 && basico.valorEstimadoTotal > valorMaxNum) {
          continue;
        }
        candidatosMap.set(chave, { raw, objetoBuscado: objeto });
      }
    } catch (err) {
      console.warn(`[Autopilot] Falha na busca PNCP para "${objeto}":`, err);
    }
  }

  const fila = Array.from(candidatosMap.values()).slice(0, Math.max(1, config.limitePorExecucao || 8));
  progress.totalEncontrado = fila.length;
  emitProgress();

  // Garante sincronização da base oficial de CAPAG municipal antes de pontuar as disputas
  await sincronizarCapagOficialMunicipios().catch(() => 0);

  const resultadosExecucao: AutopilotDisputaResultado[] = [];

  for (let idx = 0; idx < fila.length; idx++) {
    if (signal?.aborted) break;

    const { raw, objetoBuscado } = fila[idx];
    const basico = extrairDadosBasicosPncp(raw, objetoBuscado);
    const idResultado =
      basico.numeroControlePNCP ||
      `ap-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;

    progress.disputaAtualLabel = `${basico.orgao} (${basico.municipio ? `${basico.municipio}/` : ""}${basico.uf || "BR"}) — ${basico.objetoCompra.slice(0, 70)}`;
    progress.etapaAtual = `[${idx + 1}/${fila.length}] Verificando nota CAPAG municipal/do órgão...`;
    emitProgress();

    // Etapa A: Validação oficial CAPAG (Tesouro Nacional — priorizando o Município da disputa)
    const capag = resolverCapagPorOrgaoOuLocal({
      orgao: basico.orgao,
      municipio: basico.municipio,
      codigoIbge: basico.codigoIbge,
      unidade: basico.unidade,
      esferaId: basico.esferaId,
      uf: basico.uf,
      priorizarMunicipio: true,
    });
    const capagEnteLabel =
      capag.esfera === "Município" ? `${capag.nome}/${capag.uf} (Município)` : capag.nome;

    if (!ehCapagElegivelAutopilot(capag.notaCapag)) {
      const reprovadoCapag: AutopilotDisputaResultado = {
        id: idResultado,
        analisadoEm: new Date().toISOString(),
        objetoBuscado,
        orgao: basico.orgao,
        municipio: basico.municipio || (capag.esfera === "Município" ? capag.nome : ""),
        uf: basico.uf || capag.uf,
        modalidade: basico.modalidade,
        portal: basico.portal,
        uasg: basico.uasg,
        numeroCompra: basico.numeroCompra,
        objetoCompra: basico.objetoCompra,
        dataHoraDisputa: basico.dataHoraDisputa,
        valorEstimadoTotal: basico.valorEstimadoTotal,
        quantidadeReferencia: 1,
        unidadeReferencia: "UN",
        linkPNCP: basico.linkPNCP,
        numeroControlePNCP: basico.numeroControlePNCP,
        notaCapag: capag.notaCapag,
        capagStatusPagador: capag.veredito.statusPagador,
        capagEnteNome: capagEnteLabel,
        decisao: "reprovada_capag",
        motivoDecisao: `Reprovada pelo critério CAPAG (${capagEnteLabel}): nota ${capag.notaCapag} (${capag.veredito.statusPagador}). Apenas órgãos CAPAG A+, A ou B são agendados.`,
        agendadaNoCalendario: false,
      };
      resultadosExecucao.push(reprovadoCapag);
      progress.processadas += 1;
      progress.reprovadasCapag += 1;
      onItemComplete?.(reprovadoCapag);
      emitProgress();
      continue;
    }

    try {
      // Etapa B: Itens oficiais do PNCP + Análise do Edital e Termo de Referência na IA
      progress.etapaAtual = `[${idx + 1}/${fila.length}] Baixando e analisando Edital + Termo de Referência...`;
      emitProgress();

      const itensPncp = basico.numeroControlePNCP
        ? await listarItensCompraPncp(basico.numeroControlePNCP).catch(() => [])
        : [];

      const resumoPncpTexto = [
        `Órgão: ${basico.orgao}`,
        `Município/UF: ${basico.municipio ? `${basico.municipio}/${basico.uf}` : basico.uf}`,
        `Modalidade: ${basico.modalidade}`,
        `Número da Compra: ${basico.numeroCompra}`,
        `Objeto: ${basico.objetoCompra}`,
        basico.valorEstimadoTotal > 0 ? `Valor Total Estimado: ${formatarMoedaBR(basico.valorEstimadoTotal)}` : "",
        basico.dataHoraDisputa ? `Data/Hora Sessão (PNCP): ${basico.dataHoraDisputa}` : "",
        basico.linkPNCP ? `Link PNCP: ${basico.linkPNCP}` : "",
      ]
        .filter(Boolean)
        .join("\n");

      let analysis: EditalAnalysis | null = null;
      let editalHistoryId: string | undefined;

      const respAnalise = await apiFetch("/api/analyze-edital", {
        method: "POST",
        signal,
        body: {
          numeroControlePNCP: basico.numeroControlePNCP || undefined,
          textInput: resumoPncpTexto,
        },
      });

      if (respAnalise.ok) {
        const jsonAnalise = await respAnalise.json().catch(() => null);
        if (jsonAnalise?.analysis) {
          analysis = jsonAnalise.analysis as EditalAnalysis;
          (analysis as any).dadosOficiaisPNCP = {
            ...((analysis as any).dadosOficiaisPNCP || {}),
            uf: basico.uf || capag.uf,
            municipio: basico.municipio || (capag.esfera === "Município" ? capag.nome : ""),
            codigoIbge: basico.codigoIbge || capag.codigoIbge || undefined,
            orgao: basico.orgao,
            unidade: basico.unidade || undefined,
            esferaId: basico.esferaId || undefined,
          };
          const hist = await addEditalToHistory(
            analysis,
            `${basico.orgao} — ${basico.numeroCompra || objetoBuscado}`
          ).catch(() => null);
          if (hist?.id) editalHistoryId = hist.id;
        }
      } else {
        const errJson = await respAnalise.json().catch(() => ({}));
        throw new Error(errJson?.error || `Falha na análise do edital (HTTP ${respAnalise.status}).`);
      }

      if (signal?.aborted) break;

      const itensAlvo = selecionarItensRelevantesTR(
        objetoBuscado,
        itensPncp,
        analysis,
        basico.objetoCompra,
        basico.valorEstimadoTotal,
        3
      );

      // Se nenhum item do edital corresponde exatamente ao produto/serviço solicitado, descarta sem cotar
      if (itensAlvo.length === 0) {
        progress.descartadasForaEscopo = (progress.descartadasForaEscopo || 0) + 1;
        progress.processadas += 1;
        emitProgress();
        continue;
      }

      const itemPrincipal = itensAlvo[0];
      const tipoObjetoSolicitado = classificarTipoObjeto(objetoBuscado);

      // Data oficial refinada (prioriza PNCP e usa extração do edital como complemento)
      const dataHoraFinal =
        basico.dataHoraDisputa ||
        normalizarDataHoraDisputa(analysis?.identificacaoCertame?.dataHoraSessao || "") ||
        analysis?.identificacaoCertame?.dataHoraSessao ||
        "";

      // Etapa C: Cotação híbrida calibrada item a item (1º Tabela Própria -> 2º Busca Web/PNCP com canal real verificável)
      const descontoAtacadoPct = Math.min(50, Math.max(0, Number(config.descontoAtacadoPercentual) || 0));
      const catalogo = config.catalogoFornecedores || [];
      const ufDisputa = basico.uf || capag.uf;

      const itensAnalisados: ItemAnalisadoAutopilot[] = [];
      let cotacaoPrincipal: AutopilotQuoteResult | undefined;
      let motivoSemFonte: string | null = null;

      for (let itemIdx = 0; itemIdx < itensAlvo.length; itemIdx++) {
        if (signal?.aborted) break;
        const itemTR = itensAlvo[itemIdx];
        const matchFornecedor = buscarItemNoCatalogoFornecedores(itemTR.descricaoItem, catalogo);

        if (matchFornecedor) {
          const custoUnit = matchFornecedor.item.custoUnitario;
          const custoTotal = Math.round(custoUnit * itemTR.quantidade * 100) / 100;
          const estTotal =
            itemTR.receitaBaseTotal > 0
              ? itemTR.receitaBaseTotal
              : Math.round(custoTotal * 1.3 * 100) / 100;
          const margemBruta =
            estTotal > 0 ? Math.round(((estTotal - custoTotal) / estTotal) * 1000) / 10 : 0;

          itensAnalisados.push({
            numeroItem: itemTR.numeroItem ?? itemIdx + 1,
            descricao: itemTR.descricaoItem,
            quantidade: itemTR.quantidade,
            unidade: itemTR.unidade,
            valorUnitarioEstimado: itemTR.valorUnitarioEstimado || Math.round((estTotal / itemTR.quantidade) * 100) / 100,
            valorTotalEstimado: estTotal,
            custoUnitario: custoUnit,
            custoTotal,
            origemCusto: "tabela_propria",
            fornecedorReferencia: matchFornecedor.item.fornecedor,
            descontoAtacadoAplicadoPct: 0,
            margemBrutaPct: margemBruta,
          });

          if (!cotacaoPrincipal) {
            cotacaoPrincipal = {
              produtoPesquisado: matchFornecedor.item.produto,
              tipoObjeto: tipoObjetoSolicitado,
              fonteConfiavel: true,
              precoUnitarioMinimo: custoUnit,
              precoUnitarioMedio: custoUnit,
              fontePrincipal: `Tabela Própria (${matchFornecedor.item.fornecedor})`,
              canalPrincipal: `Tabela Própria (${matchFornecedor.item.fornecedor})`,
              urlCanalPrincipal: "",
              origemPesquisa: "tabela_propria",
              ofertas: [
                {
                  fonte: matchFornecedor.item.fornecedor,
                  titulo: `${matchFornecedor.item.produto}${matchFornecedor.item.marcaModelo ? ` • ${matchFornecedor.item.marcaModelo}` : ""}`,
                  precoUnitario: custoUnit,
                  url: "",
                  confiabilidade: matchFornecedor.confianca,
                },
              ],
              fontesWeb: [],
              observacaoCotacao: `Custo real encontrado na sua Tabela de Fornecedores (${matchFornecedor.item.fornecedor}).`,
            };
          }
          continue;
        }

        progress.etapaAtual = `[${idx + 1}/${fila.length}] Cotando item ${itemIdx + 1}/${itensAlvo.length} (${
          tipoObjetoSolicitado === "servico" ? "referências de serviço / PNCP" : "sites brasileiros verificáveis"
        })...`;
        emitProgress();

        const respCotacao = await apiFetch("/api/autopilot/quote-price", {
          method: "POST",
          signal,
          body: {
            produto: itemTR.descricaoItem,
            especificacao: itemTR.especificacao,
            quantidade: itemTR.quantidade,
            unidade: itemTR.unidade,
            valorUnitarioEstimado: itemTR.valorUnitarioEstimado,
            ufDestino: ufDisputa,
            tipoObjeto: tipoObjetoSolicitado,
          },
        });

        if (!respCotacao.ok) {
          if (itemIdx === 0) {
            const errCot = await respCotacao.json().catch(() => ({}));
            throw new Error(errCot?.error || `Falha na cotação de mercado (HTTP ${respCotacao.status}).`);
          }
          continue;
        }

        const jsonCotacao = await respCotacao.json().catch(() => null);
        const cotItem = jsonCotacao?.quote as AutopilotQuoteResult | undefined;

        const ofertasBrutasCot = Array.isArray(cotItem?.ofertas) ? cotItem!.ofertas : [];
        // Filtro estrito 100% de especificação: descarta ofertas parciais e ordena pelo MENOR preço 100% compatível
        const ofertas100Compat = ofertasBrutasCot
          .filter(
            (o) => Number(o?.precoUnitario) > 0 && o?.atendeEspecificacaoEdital !== "parcial"
          )
          .sort((a, b) => a.precoUnitario - b.precoUnitario);
        const todasEramParciais = ofertasBrutasCot.length > 0 && ofertas100Compat.length === 0;

        const temUrlRealNaCotacao = Boolean(
          cotItem &&
            (/^https?:\/\//i.test(String(cotItem.urlCanalPrincipal || "")) ||
              ofertas100Compat.some((o) => /^https?:\/\//i.test(String(o?.url || ""))) ||
              cotItem.fontesWeb?.some((f) => /^https?:\/\//i.test(String(f?.url || ""))))
        );
        const ehFonteConfiavel = Boolean(
          cotItem &&
            !todasEramParciais &&
            cotItem.precoUnitarioMedio > 0 &&
            cotItem.fonteConfiavel !== false &&
            cotItem.origemPesquisa !== "sem_fonte" &&
            cotItem.origemPesquisa !== "estimativa_ia" &&
            (cotItem.fonteConfiavel === true || temUrlRealNaCotacao)
        );

        if (!ehFonteConfiavel) {
          if (!motivoSemFonte) {
            motivoSemFonte = todasEramParciais
              ? "Nenhuma oferta 100% compatível com todas as especificações técnicas do edital foi localizada (anúncios parciais foram descartados)."
              : cotItem?.motivoIndisponibilidadeFonte ||
                cotItem?.observacaoCotacao ||
                "Não foi localizado nenhum site ou canal real com preço verificável 100% compatível para este item.";
          }
          if (!cotacaoPrincipal && cotItem) {
            cotacaoPrincipal = { ...cotItem, fonteConfiavel: false, ofertas: [] };
          }
          continue;
        }

        // Usa estritamente o MENOR preço entre os modelos 100% compatíveis
        const ofertasOrdenadas = ofertas100Compat;
        const ofertaMenorPreco = ofertasOrdenadas[0];

        const urlPrincipalReal =
          ofertaMenorPreco?.url ||
          cotItem!.urlCanalPrincipal ||
          cotItem!.fontesWeb?.find((f) => /^https?:\/\//i.test(f.url))?.url ||
          "";
        const canalPrincipalReal =
          (ofertaMenorPreco?.url
            ? extrairNomeCanalDeUrl(ofertaMenorPreco.url, ofertaMenorPreco.fonte)
            : ofertaMenorPreco?.fonte) ||
          cotItem!.canalPrincipal ||
          extrairNomeCanalDeUrl(urlPrincipalReal, cotItem!.fontePrincipal);

        // Preço base: usa a oferta selecionada por padrão (menor preço verificado)
        const precoBaseSelecionado =
          ofertaMenorPreco?.precoUnitario ||
          (cotItem!.precoUnitarioMinimo > 0 ? cotItem!.precoUnitarioMinimo : cotItem!.precoUnitarioMedio);

        // Aplica desconto padrão de atacado somente para produtos físicos sobre varejo/marketplace
        const descontoEfetivoPct = tipoObjetoSolicitado === "produto" ? descontoAtacadoPct : 0;
        const fatorAtacado = descontoEfetivoPct > 0 ? 1 - descontoEfetivoPct / 100 : 1;
        const custoUnitEfetivo = Math.round(precoBaseSelecionado * fatorAtacado * 100) / 100;
        const custoTotal = Math.round(custoUnitEfetivo * itemTR.quantidade * 100) / 100;
        const estTotal =
          itemTR.receitaBaseTotal > 0
            ? itemTR.receitaBaseTotal
            : Math.round(custoTotal * 1.25 * 100) / 100;
        const margemBruta =
          estTotal > 0 ? Math.round(((estTotal - custoTotal) / estTotal) * 1000) / 10 : 0;

        itensAnalisados.push({
          numeroItem: itemTR.numeroItem ?? itemIdx + 1,
          descricao: itemTR.descricaoItem,
          quantidade: itemTR.quantidade,
          unidade: itemTR.unidade,
          valorUnitarioEstimado: itemTR.valorUnitarioEstimado || Math.round((estTotal / itemTR.quantidade) * 100) / 100,
          valorTotalEstimado: estTotal,
          custoUnitario: custoUnitEfetivo,
          custoTotal,
          origemCusto: descontoEfetivoPct > 0 ? "cotacao_atacado" : "cotacao_web",
          fornecedorReferencia:
            descontoEfetivoPct > 0
              ? `${canalPrincipalReal} (-${descontoEfetivoPct}% atacado)`
              : canalPrincipalReal,
          descontoAtacadoAplicadoPct: descontoEfetivoPct,
          margemBrutaPct: margemBruta,
        });

        if (!cotacaoPrincipal) {
          const canaisUnicosCount = new Set(
            ofertasOrdenadas.map((o) => (o.fonte || "").toLowerCase().trim()).filter(Boolean)
          ).size;
          cotacaoPrincipal = {
            ...cotItem!,
            tipoObjeto: tipoObjetoSolicitado,
            fonteConfiavel: true,
            fontePrincipal: canalPrincipalReal,
            canalPrincipal: canalPrincipalReal,
            urlCanalPrincipal: urlPrincipalReal,
            ofertas: ofertasOrdenadas,
            totalCanaisUnicos: Math.max(canaisUnicosCount, cotItem!.totalCanaisUnicos || 1),
            precoUnitarioMedio: custoUnitEfetivo,
            precoUnitarioMinimo: custoUnitEfetivo,
            observacaoCotacao:
              descontoEfetivoPct > 0
                ? `${cotItem!.observacaoCotacao} (Aplicado -${descontoEfetivoPct}% de desconto padrão de atacado sobre ${formatarMoedaBR(precoBaseSelecionado)}).`
                : cotItem!.observacaoCotacao,
          };
        }
      }

      if (signal?.aborted) break;

      // Regra confirmada pelo usuário: se NÃO houve fonte real de preço verificável,
      // NÃO agendar no Calendário e sinalizar claramente que faltou fonte real de preço.
      if (itensAnalisados.length === 0 || !cotacaoPrincipal || cotacaoPrincipal.fonteConfiavel === false) {
        const radarArmadilhasSemFonte = detectarArmadilhasEdital({
          textoBruto: `${resumoPncpTexto}\n${basico.objetoCompra}`,
          prazoEntrega: analysis?.logisticaCronograma?.prazoEntregaReal || analysis?.prazoEntrega,
          pontosAlerta: Array.isArray(analysis?.pontosAlerta) ? analysis!.pontosAlerta : [],
          analysis,
        });
        const semFonteItem: AutopilotDisputaResultado = {
          id: idResultado,
          analisadoEm: new Date().toISOString(),
          objetoBuscado,
          orgao: analysis?.identificacaoCertame?.orgaoComprador || basico.orgao,
          cnpjOrgao: basico.cnpjOrgao,
          municipio: basico.municipio || (capag.esfera === "Município" ? capag.nome : ""),
          uf: ufDisputa,
          modalidade: analysis?.identificacaoCertame?.modalidade || basico.modalidade,
          portal: basico.portal,
          uasg: analysis?.identificacaoCertame?.uasg || basico.uasg,
          numeroCompra: analysis?.identificacaoCertame?.identificacaoNumerica || basico.numeroCompra,
          objetoCompra: itemPrincipal.descricaoItem || basico.objetoCompra,
          dataHoraDisputa: dataHoraFinal,
          valorEstimadoTotal: itemPrincipal.receitaBaseTotal || basico.valorEstimadoTotal,
          quantidadeReferencia: itemPrincipal.quantidade,
          unidadeReferencia: itemPrincipal.unidade,
          linkPNCP: analysis?.linkPNCP || basico.linkPNCP,
          numeroControlePNCP: analysis?.idContratacaoPNCP || basico.numeroControlePNCP,
          notaCapag: capag.notaCapag,
          capagStatusPagador: capag.veredito.statusPagador,
          capagEnteNome: capagEnteLabel,
          decisao: "sem_fonte_confiavel",
          motivoDecisao:
            motivoSemFonte ||
            "Não agendada: nenhum site ou canal real com preço verificável foi encontrado para este item.",
          agendadaNoCalendario: false,
          editalHistoryId,
          cotacao: cotacaoPrincipal || {
            produtoPesquisado: itemPrincipal.descricaoItem,
            tipoObjeto: tipoObjetoSolicitado,
            fonteConfiavel: false,
            precoUnitarioMinimo: 0,
            precoUnitarioMedio: 0,
            fontePrincipal: "Sem fonte real de preço",
            canalPrincipal: "",
            urlCanalPrincipal: "",
            origemPesquisa: "sem_fonte",
            ofertas: [],
            fontesWeb: [],
            observacaoCotacao:
              motivoSemFonte || "Sem fonte real de preço verificável localizada.",
            motivoIndisponibilidadeFonte:
              motivoSemFonte || "Sem fonte real de preço verificável localizada.",
          },
          radarArmadilhas: radarArmadilhasSemFonte,
        };
        resultadosExecucao.push(semFonteItem);
        progress.processadas += 1;
        progress.semFonteConfiavel = (progress.semFonteConfiavel || 0) + 1;
        onItemComplete?.(semFonteItem);
        emitProgress();
        continue;
      }

      const custoProdutosTotal =
        Math.round(itensAnalisados.reduce((acc, it) => acc + it.custoTotal, 0) * 100) / 100;
      const receitaEstimadaTotal =
        Math.round(itensAnalisados.reduce((acc, it) => acc + it.valorTotalEstimado, 0) * 100) / 100;

      const origemCustoPrincipal: "tabela_propria" | "cotacao_atacado" | "cotacao_web" =
        itensAnalisados.every((it) => it.origemCusto === "tabela_propria")
          ? "tabela_propria"
          : itensAnalisados.some((it) => it.origemCusto === "tabela_propria")
          ? "tabela_propria"
          : itensAnalisados[0].origemCusto;

      // Etapa D: Estimativa Automática de Frete (apenas produtos) + Imposto Estadual + Trava de Lucro Mínimo
      progress.etapaAtual = `[${idx + 1}/${fila.length}] Calculando frete (${basico.municipio || ufDisputa}), imposto (${ufDisputa}) e lucro mínimo...`;
      emitProgress();

      const calculoFrete = calcularEstimativaFreteDisputa({
        ufOrigem: config.configFiscal.ufOrigem,
        ufDestino: ufDisputa,
        municipioDestino: basico.municipio,
        descricaoObjeto: `${itemPrincipal.descricaoItem} ${basico.objetoCompra}`,
        custoProdutosTotal,
        freteAutomaticoAtivo: tipoObjetoSolicitado === "produto" && config.freteAutomaticoAtivo !== false,
        custosOperacionaisPercentual: config.custosOperacionaisPercentual || 0,
      });

      const calculoFiscal = calcularImpostosEMargemDisputa({
        receitaEstimadaTotal,
        custoProdutosTotal,
        ufDestino: ufDisputa,
        configFiscal: config.configFiscal,
        percentualFreteLogisticaOverride: calculoFrete.percentualTotalLogistica,
      });

      // Etapa E: Radar de Armadilhas do Edital (não bloqueia, sinaliza com selo de risco visível)
      const radarArmadilhas = detectarArmadilhasEdital({
        textoBruto: `${resumoPncpTexto}\n${basico.objetoCompra}`,
        prazoEntrega: analysis?.logisticaCronograma?.prazoEntregaReal || analysis?.prazoEntrega,
        pontosAlerta: Array.isArray(analysis?.pontosAlerta) ? analysis!.pontosAlerta : [],
        analysis,
      });

      // Etapa F: Análise de Competitividade Histórica do Órgão no PNCP
      progress.etapaAtual = `[${idx + 1}/${fila.length}] Verificando histórico de competitividade do órgão no PNCP...`;
      emitProgress();

      let compRaw: {
        amostraAnalisada: number;
        descontoMedioHistoricoPct: number;
        descontoMinPct?: number;
        descontoMaxPct?: number;
        fonteConsulta?: "pncp_orgao" | "pncp_objeto" | "sem_dados";
      } = { amostraAnalisada: 0, descontoMedioHistoricoPct: 0, fonteConsulta: "sem_dados" };

      try {
        const respComp = await apiFetch("/api/autopilot/competitiveness", {
          method: "POST",
          signal,
          body: {
            cnpjOrgao: basico.cnpjOrgao,
            orgao: basico.orgao,
            objeto: objetoBuscado,
          },
        });
        if (respComp.ok) {
          const jsonComp = await respComp.json().catch(() => null);
          if (jsonComp?.competitiveness && typeof jsonComp.competitiveness.amostraAnalisada === "number") {
            compRaw = jsonComp.competitiveness;
          }
        }
      } catch {
        // segue normalmente se o histórico não responder
      }

      const competitividade = avaliarImpactoCompetitividade({
        amostraAnalisada: compRaw.amostraAnalisada,
        descontoMedioHistoricoPct: compRaw.descontoMedioHistoricoPct,
        descontoMinPct: compRaw.descontoMinPct,
        descontoMaxPct: compRaw.descontoMaxPct,
        fonteConsulta: compRaw.fonteConsulta,
        receitaEstimadaTotal,
        valorMinimoPisoTotal: calculoFiscal.valorMinimoPisoTotal,
        custoDiretoComFreteTotal: custoProdutosTotal + calculoFiscal.valorFreteDespesasTotal,
        aliquotaTotalImpostos: calculoFiscal.aliquotaTotalImpostos,
      });

      const aprovada = ehCapagElegivelAutopilot(capag.notaCapag) && calculoFiscal.atingiuMargemMinima;
      const margemFmt = calculoFiscal.margemLiquidaPercentual.toFixed(1).replace(".", ",");
      const minimoFmt = calculoFiscal.margemLucroMinimaExigida.toFixed(1).replace(".", ",");
      const orgaoFinal = analysis?.identificacaoCertame?.orgaoComprador || basico.orgao;
      const numeroCompraFinal = analysis?.identificacaoCertame?.identificacaoNumerica || basico.numeroCompra;
      const modalidadeFinal = analysis?.identificacaoCertame?.modalidade || basico.modalidade;
      const linkPncpFinal = analysis?.linkPNCP || basico.linkPNCP;
      const numCtrlFinal = analysis?.idContratacaoPNCP || basico.numeroControlePNCP;
      const prazoEntregaFinal = analysis?.logisticaCronograma?.prazoEntregaReal || analysis?.prazoEntrega;
      const prazoPagamentoFinal = analysis?.viabilidadeFinanceira?.prazoPagamento || analysis?.prazoPagamento;

      // Etapa G: Gera Kit Pré-Preparado (Checklist + Lance Piso + Rascunho de Proposta Comercial)
      const kitPrePreparado = gerarKitPrePreparado({
        disputaId: idResultado,
        numeroControlePNCP: numCtrlFinal,
        linkPNCP: linkPncpFinal,
        orgao: orgaoFinal,
        municipio: basico.municipio,
        uf: ufDisputa,
        numeroCompra: numeroCompraFinal,
        modalidade: modalidadeFinal,
        portal: basico.portal,
        dataHoraDisputa: dataHoraFinal,
        objetoCompra: itemPrincipal.descricaoItem || basico.objetoCompra,
        prazoEntrega: prazoEntregaFinal,
        prazoPagamento: prazoPagamentoFinal,
        itensCotados: itensAnalisados,
        valorEstimadoTotal: receitaEstimadaTotal,
        custoProdutosTotal,
        valorImpostosTotal: calculoFiscal.valorImpostosTotal,
        aliquotaImpostosPct: calculoFiscal.aliquotaTotalImpostos,
        valorFreteLogisticaTotal: calculoFiscal.valorFreteDespesasTotal,
        custoTotalOperacao: calculoFiscal.custoTotalOperacao,
        lancePisoTotal: calculoFiscal.valorMinimoPisoTotal,
        lanceAlvoSugeridoTotal: calculoFiscal.nossoValorAlvoTotal,
        lucroNoEstimadoTotal: calculoFiscal.lucroLiquidoTotal,
        margemNoEstimadoPct: calculoFiscal.margemLiquidaPercentual,
        margemMinimaExigidaPct: calculoFiscal.margemLucroMinimaExigida,
        resumoFiscal: calculoFiscal.resumoFiscalCurto,
        resumoFrete: calculoFrete.resumoCurto,
        radarArmadilhas,
        competitividade,
        analysis,
      });

      salvarKitPrePreparado(kitPrePreparado, [idResultado, numCtrlFinal]);

      const avisoRiscoMotivo =
        radarArmadilhas.totalArmadilhas > 0
          ? ` Atenção: ${radarArmadilhas.totalArmadilhas} alerta(s) de risco no edital.`
          : "";

      const especificacoesExtraidas: string[] = [];
      if (analysis?.descricaoProduto) {
        especificacoesExtraidas.push(analysis.descricaoProduto);
      }
      const analysisExtras = analysis as Record<string, any> | null | undefined;
      if (Array.isArray(analysisExtras?.especificacoesTecnicas)) {
        for (const esp of analysisExtras.especificacoesTecnicas.slice(0, 4)) {
          if (typeof esp === "string" && esp.trim()) {
            especificacoesExtraidas.push(esp.trim());
          }
        }
      }
      const itensAnalysis = Array.isArray(analysisExtras?.itens)
        ? analysisExtras.itens
        : Array.isArray(analysisExtras?.itensLicitados)
          ? analysisExtras.itensLicitados
          : [];
      for (const it of itensAnalysis.slice(0, 4)) {
        if (it?.descricao) {
          especificacoesExtraidas.push(
            `${it.descricao}${it.quantidade ? ` (${it.quantidade} ${it.unidade || "UN"})` : ""}`
          );
        }
      }
      if (Array.isArray(analysis?.pontosPositivos)) {
        for (const pp of analysis.pontosPositivos.slice(0, 2)) {
          if (pp) especificacoesExtraidas.push(pp);
        }
      }

      const resultadoItem: AutopilotDisputaResultado = {
        id: idResultado,
        analisadoEm: new Date().toISOString(),
        objetoBuscado,
        orgao: orgaoFinal,
        cnpjOrgao: basico.cnpjOrgao,
        municipio: basico.municipio || (capag.esfera === "Município" ? capag.nome : ""),
        uf: ufDisputa,
        modalidade: modalidadeFinal,
        portal: basico.portal,
        uasg: analysis?.identificacaoCertame?.uasg || basico.uasg,
        numeroCompra: numeroCompraFinal,
        objetoCompra: itemPrincipal.descricaoItem || basico.objetoCompra,
        dataHoraDisputa: dataHoraFinal,
        valorEstimadoTotal: receitaEstimadaTotal,
        quantidadeReferencia: itemPrincipal.quantidade,
        unidadeReferencia: itemPrincipal.unidade,
        linkPNCP: linkPncpFinal,
        numeroControlePNCP: numCtrlFinal,
        notaCapag: capag.notaCapag,
        capagStatusPagador: capag.veredito.statusPagador,
        capagEnteNome: capagEnteLabel,
        decisao: aprovada ? "aprovada_calendario" : "reprovada_margem",
        motivoDecisao: aprovada
          ? `Aprovada e agendada no Calendário: CAPAG ${capag.notaCapag} (${capagEnteLabel}) + lucro líquido de ${margemFmt}% (${formatarMoedaBR(calculoFiscal.lucroLiquidoTotal)}), acima do mínimo de ${minimoFmt}% (${calculoFiscal.resumoFiscalCurto} · ${calculoFrete.resumoCurto}).${avisoRiscoMotivo}`
          : `Não agendada: lucro líquido de ${margemFmt}% (${formatarMoedaBR(calculoFiscal.lucroLiquidoTotal)}) ficou abaixo do mínimo de ${minimoFmt}% após custo, ${calculoFiscal.resumoFiscalCurto} e ${calculoFrete.resumoCurto}.`,
        agendadaNoCalendario: false,
        editalHistoryId,
        resumoEdital:
          analysis?.parecerFinal?.veredito ||
          analysis?.dossieExecutivo?.sinteseTexto ||
          analysis?.descricaoProduto,
        especificacoesEdital: Array.from(new Set(especificacoesExtraidas)).slice(0, 6),
        prazoEntrega: prazoEntregaFinal,
        prazoPagamento: prazoPagamentoFinal,
        pontosAlerta: Array.isArray(analysis?.pontosAlerta) ? analysis!.pontosAlerta.slice(0, 4) : [],
        origemCustoPrincipal,
        ofertaSelecionadaIndex: 0,
        revisaoUsuario: "pendente",
        itensAnalisados,
        cotacao: cotacaoPrincipal,
        calculoFrete,
        calculoFiscal,
        radarArmadilhas,
        competitividade,
        kitPrePreparado,
      };

      // Etapa H: Agendamento automático no Calendário com selo "Analisado por IA" + selo de Risco + Kit Pré-Preparado
      if (aprovada) {
        progress.etapaAtual = `[${idx + 1}/${fila.length}] Marcando disputa aprovada no Calendário com selo IA e Kit Pré-Preparado...`;
        emitProgress();
        const linhaSalva = agendarDisputaAutopilotNoCalendario(resultadoItem);
        resultadoItem.agendadaNoCalendario = true;
        resultadoItem.disputaCalendarioId = linhaSalva.id;
        progress.aprovadas += 1;
      } else {
        progress.reprovadasMargem += 1;
      }

      resultadosExecucao.push(resultadoItem);
      progress.processadas += 1;
      onItemComplete?.(resultadoItem);
      emitProgress();
    } catch (err: any) {
      if (signal?.aborted) break;
      const erroItem: AutopilotDisputaResultado = {
        id: idResultado,
        analisadoEm: new Date().toISOString(),
        objetoBuscado,
        orgao: basico.orgao,
        cnpjOrgao: basico.cnpjOrgao,
        municipio: basico.municipio,
        uf: basico.uf || capag.uf,
        modalidade: basico.modalidade,
        portal: basico.portal,
        uasg: basico.uasg,
        numeroCompra: basico.numeroCompra,
        objetoCompra: basico.objetoCompra,
        dataHoraDisputa: basico.dataHoraDisputa,
        valorEstimadoTotal: basico.valorEstimadoTotal,
        quantidadeReferencia: 1,
        unidadeReferencia: "UN",
        linkPNCP: basico.linkPNCP,
        numeroControlePNCP: basico.numeroControlePNCP,
        notaCapag: capag.notaCapag,
        capagStatusPagador: capag.veredito.statusPagador,
        capagEnteNome: capag.nome,
        decisao: "erro_analise",
        motivoDecisao: err?.message || "Erro temporário ao analisar esta disputa.",
        agendadaNoCalendario: false,
      };
      resultadosExecucao.push(erroItem);
      progress.processadas += 1;
      progress.erros += 1;
      onItemComplete?.(erroItem);
      emitProgress();
    }
  }

  // Persiste histórico combinado (novos resultados primeiro, deduplicados por ID)
  const anteriores = carregarResultadosAutopilot();
  const novosIds = new Set(resultadosExecucao.map((r) => r.id));
  const combinados = [...resultadosExecucao, ...anteriores.filter((a) => !novosIds.has(a.id))];
  salvarResultadosAutopilot(combinados);

  const descartadas = progress.descartadasNegativas || 0;
  const foraEscopo = progress.descartadasForaEscopo || 0;
  const semFonte = progress.semFonteConfiavel || 0;
  const detalhesResumo = [
    foraEscopo > 0 ? `${foraEscopo} fora do escopo/serviços` : "",
    descartadas > 0 ? `${descartadas} por palavras negativas` : "",
    semFonte > 0 ? `${semFonte} sem fonte real de preço` : "",
  ]
    .filter(Boolean)
    .join(", ");

  progress.ativo = false;
  progress.etapaAtual = signal?.aborted
    ? "Varredura interrompida pelo usuário."
    : fila.length === 0
    ? detalhesResumo
      ? `Nenhuma disputa elegível após filtrar (${detalhesResumo}).`
      : "Nenhuma disputa encontrada no PNCP com os filtros atuais."
    : `Varredura concluída: ${progress.aprovadas} agendada(s) no Calendário${detalhesResumo ? ` (${detalhesResumo})` : ""}.`;
  emitProgress();

  // Registra resumo da execução no histórico do servidor
  sincronizarConfigAutopilotComServidor(config, {
    id: `nav-${Date.now()}`,
    executadoEm: new Date().toISOString(),
    origem: "navegador_manual",
    totalEncontrado: progress.totalEncontrado,
    processadas: progress.processadas,
    aprovadas: progress.aprovadas,
    descartadasNegativas: descartadas,
    descartadasForaEscopo: foraEscopo,
    semFonteConfiavel: semFonte,
    reprovadasCapag: progress.reprovadasCapag,
    reprovadasMargem: progress.reprovadasMargem,
    erros: progress.erros,
    resumo: progress.etapaAtual,
  });

  return {
    totalEncontrado: progress.totalEncontrado,
    processadas: progress.processadas,
    descartadasNegativas: descartadas,
    descartadasForaEscopo: foraEscopo,
    semFonteConfiavel: semFonte,
    aprovadas: progress.aprovadas,
    reprovadasCapag: progress.reprovadasCapag,
    reprovadasMargem: progress.reprovadasMargem,
    erros: progress.erros,
    resultados: resultadosExecucao,
    cancelado: Boolean(signal?.aborted),
  };
}

// Coordenador global em memória para evitar execuções simultâneas entre o agendador (11h/18h)
// e o botão manual, mantendo o progresso sincronizado em qualquer aba.
let globalAutopilotController: AbortController | null = null;
let globalAutopilotProgress: AutopilotRunProgress = {
  ativo: false,
  etapaAtual: "",
  processadas: 0,
  totalEncontrado: 0,
  aprovadas: 0,
  reprovadasCapag: 0,
  reprovadasMargem: 0,
  erros: 0,
};
let globalAutopilotLastError: string | null = null;
const progressListeners = new Set<() => void>();

function notificarEstadoGlobalAutopilot() {
  progressListeners.forEach((fn) => {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  });
}

export function obterEstadoGlobalAutopilot(): {
  progress: AutopilotRunProgress;
  lastError: string | null;
} {
  return {
    progress: { ...globalAutopilotProgress },
    lastError: globalAutopilotLastError,
  };
}

export function assinarEstadoGlobalAutopilot(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

export function cancelarVarreduraAutopilotGlobal(): void {
  if (globalAutopilotController) {
    globalAutopilotController.abort();
  }
}

export async function iniciarVarreduraAutopilotGlobal(
  configOverride?: AutopilotConfig,
  origem: "manual" | "agendada" = "manual",
  janelaKey?: string
): Promise<AutopilotRunSummary | null> {
  if (globalAutopilotProgress.ativo) {
    return null;
  }

  const configBase = configOverride || carregarConfigAutopilot();
  const controller = new AbortController();
  globalAutopilotController = controller;
  globalAutopilotLastError = null;

  // Se for execução agendada (11:00 ou 18:00), registra a janela antes de iniciar para impedir duplicação
  if (origem === "agendada" && janelaKey) {
    const atualizada = marcarJanelaExecutada(configBase, janelaKey);
    salvarConfigAutopilot(atualizada);
  } else {
    salvarConfigAutopilot({
      ...configBase,
      ultimaExecucaoEm: new Date().toISOString(),
    });
  }

  try {
    const summary = await executarVarreduraAutopilot(configBase, {
      signal: controller.signal,
      onProgress: (p) => {
        globalAutopilotProgress = p;
        notificarEstadoGlobalAutopilot();
      },
      onItemComplete: () => {
        notificarEstadoGlobalAutopilot();
      },
    });
    return summary;
  } catch (err: any) {
    globalAutopilotLastError = err?.message || "Erro ao executar varredura do Piloto Automático.";
    globalAutopilotProgress = {
      ...globalAutopilotProgress,
      ativo: false,
      etapaAtual: "",
    };
    notificarEstadoGlobalAutopilot();
    return null;
  } finally {
    if (globalAutopilotController === controller) {
      globalAutopilotController = null;
    }
    if (globalAutopilotProgress.ativo) {
      globalAutopilotProgress = { ...globalAutopilotProgress, ativo: false };
      notificarEstadoGlobalAutopilot();
    }
  }
}

export function verificarEDispararAgendamentoAutopilot(agora: Date = new Date()): boolean {
  if (globalAutopilotProgress.ativo) return false;
  const cfg = carregarConfigAutopilot();
  const janela = verificarJanelaAgendadaPendente(cfg, agora);
  if (!janela) return false;
  void iniciarVarreduraAutopilotGlobal(cfg, "agendada", janela);
  return true;
}

/**
 * Consulta status/histórico/notificações do agendador 24h no servidor e incorpora
 * automaticamente quaisquer disputas encontradas em segundo plano ao histórico e Calendário local.
 */
export async function sincronizarResultadosDoServidorAutopilot(): Promise<ServerAutopilotStatusResponse | null> {
  try {
    const resp = await apiFetch("/api/autopilot/server-status", { method: "GET" });
    if (!resp.ok) return null;
    const data = (await resp.json().catch(() => null)) as ServerAutopilotStatusResponse | null;
    if (!data) return null;

    if (Array.isArray(data.resultadosServidor) && data.resultadosServidor.length > 0) {
      const locais = carregarResultadosAutopilot();
      const cfgLocal = carregarConfigAutopilot();
      const idsLocais = new Set(locais.map((r) => r.id));
      const novosParaMesclar: AutopilotDisputaResultado[] = [];

      for (const srvItem of data.resultadosServidor) {
        if (!srvItem?.id || idsLocais.has(srvItem.id)) continue;
        if (ehDisputaExcluida(srvItem, cfgLocal.disputasExcluidas)) continue;
        // Gera Kit Pré-Preparado localmente com os dados da empresa se ainda não tiver
        const itemEnriquecido: AutopilotDisputaResultado = { ...srvItem };
        if (!itemEnriquecido.kitPrePreparado && itemEnriquecido.calculoFiscal) {
          const calc = itemEnriquecido.calculoFiscal;
          const kit = gerarKitPrePreparado({
            disputaId: itemEnriquecido.id,
            numeroControlePNCP: itemEnriquecido.numeroControlePNCP,
            linkPNCP: itemEnriquecido.linkPNCP,
            orgao: itemEnriquecido.orgao,
            municipio: itemEnriquecido.municipio,
            uf: itemEnriquecido.uf,
            numeroCompra: itemEnriquecido.numeroCompra,
            modalidade: itemEnriquecido.modalidade,
            portal: itemEnriquecido.portal,
            dataHoraDisputa: itemEnriquecido.dataHoraDisputa,
            objetoCompra: itemEnriquecido.objetoCompra,
            itensCotados: itemEnriquecido.itensAnalisados || [],
            valorEstimadoTotal: calc.receitaEstimadaTotal,
            custoProdutosTotal: calc.custoProdutosTotal,
            valorImpostosTotal: calc.valorImpostosTotal,
            aliquotaImpostosPct: calc.aliquotaTotalImpostos,
            valorFreteLogisticaTotal: calc.valorFreteDespesasTotal,
            custoTotalOperacao: calc.custoTotalOperacao,
            lancePisoTotal: calc.valorMinimoPisoTotal,
            lanceAlvoSugeridoTotal: calc.nossoValorAlvoTotal,
            lucroNoEstimadoTotal: calc.lucroLiquidoTotal,
            margemNoEstimadoPct: calc.margemLiquidaPercentual,
            margemMinimaExigidaPct: calc.margemLucroMinimaExigida,
            resumoFiscal: calc.resumoFiscalCurto,
            resumoFrete: itemEnriquecido.calculoFrete?.resumoCurto || "Frete estimado",
            radarArmadilhas: itemEnriquecido.radarArmadilhas,
            competitividade: itemEnriquecido.competitividade,
          });
          itemEnriquecido.kitPrePreparado = kit;
          salvarKitPrePreparado(kit, [itemEnriquecido.id, itemEnriquecido.numeroControlePNCP]);
        }

        if (itemEnriquecido.decisao === "aprovada_calendario" && !itemEnriquecido.agendadaNoCalendario) {
          const salvo = agendarDisputaAutopilotNoCalendario(itemEnriquecido);
          itemEnriquecido.agendadaNoCalendario = true;
          itemEnriquecido.disputaCalendarioId = salvo.id;
        }
        novosParaMesclar.push(itemEnriquecido);
      }

      if (novosParaMesclar.length > 0) {
        salvarResultadosAutopilot([...novosParaMesclar, ...locais]);
      }
    }

    return data;
  } catch {
    return null;
  }
}

export async function dispararVarreduraNoServidorAgora(
  config: AutopilotConfig
): Promise<{ ok: boolean; error?: string }> {
  try {
    const resp = await apiFetch("/api/autopilot/server-run", {
      method: "POST",
      body: { config },
    });
    const json = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      return { ok: false, error: json?.error || `HTTP ${resp.status}` };
    }
    await sincronizarResultadosDoServidorAutopilot();
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Erro ao acionar o servidor." };
  }
}

export async function marcarNotificacoesServidorLidas(limparResultados = false): Promise<void> {
  try {
    await apiFetch("/api/autopilot/server-ack", {
      method: "POST",
      body: { limparResultados },
    });
  } catch {
    // ignore
  }
}

