import type { DisputaRow } from "../types";
import * as supabaseClient from "./supabaseClient";

export const COTACOES_MANUAIS_STORAGE_KEY = "aip_disputas_cotacoes_manuais_v1";
export const COTACOES_MANUAIS_MIGRADAS_KEY = "aip_cotacoes_manuais_migradas_v1";
export const COTACOES_MANUAIS_EVENT = "aip_cotacoes_manuais_updated";

export type ModoImpostoCotacaoManual = "valor" | "percentual";
export type OrigemColetaProduto = "direta" | "fallback_web" | "manual";
export type PeriodoCobrancaCotacao = "unico" | "mensal" | "anual";
export type MoedaCotacaoManual = "BRL" | "USD";
export type ConformidadeOferta = "conforme" | "parcial" | "nao_conforme" | "a_verificar";

export interface EventoAuditoriaCotacao {
  id: string;
  quando: string;
  usuarioEmail: string;
  usuarioNome: string;
  acao: "criacao" | "atualizacao" | "migracao" | "exclusao";
  resumo: string;
  detalhes?: string[];
}

export interface OfertaCotacaoManual {
  id: string;
  produto: string;
  descricao?: string;
  imagemUrl?: string;
  fornecedor: string;
  link: string;
  precoUnitario: number;
  quantidade: number;
  frete: number;
  freteGratis?: boolean;
  modoImposto?: ModoImpostoCotacaoManual;
  impostoValor?: number;
  impostoPercentual?: number;
  valorOrgao?: number;
  modoLucroDesejado?: ModoImpostoCotacaoManual;
  lucroDesejadoPercentual?: number;
  lucroDesejadoValor?: number;
  avaliacao?: number;
  totalAvaliacoes?: number;
  origemColeta?: OrigemColetaProduto;
  observacao?: string;
  itemEditalId?: string;
  numeroItemEdital?: string;
  descricaoEdital?: string;
  unidadeEdital?: string;
  custoSobConsulta?: boolean;
  selecionadaNoItem?: boolean;
  dataPesquisa?: string;
  validadeProposta?: string;
  conformidade?: ConformidadeOferta;
  notaConformidade?: string;
  periodoCotado?: PeriodoCobrancaCotacao;
  periodoEdital?: PeriodoCobrancaCotacao;
  moeda?: MoedaCotacaoManual;
  taxaCambio?: number;
  dataCambio?: string;
}

export interface CotacaoManualDisputa {
  disputaId: string;
  ofertas: OfertaCotacaoManual[];
  ofertaSelecionadaId: string | null;
  valorVendaReferencia: number;
  quantidadeGlobal?: number;
  modoImposto: ModoImpostoCotacaoManual;
  impostoValorTotal: number;
  impostoPercentual: number;
  ufImpostoSugestao?: string;
  custosExtras: number;
  margemMinimaAlvo: number;
  observacoesGerais?: string;
  empresaCnpj?: string;
  empresaRazaoSocial?: string;
  atualizadoEm: string;
  atualizadoPorEmail?: string;
  atualizadoPorNome?: string;
  historico?: EventoAuditoriaCotacao[];
}

export interface NormalizacaoPrecoResultado {
  moeda: MoedaCotacaoManual;
  taxaCambio: number;
  dataCambio: string;
  periodoCotado: PeriodoCobrancaCotacao;
  periodoEdital: PeriodoCobrancaCotacao;
  precoOriginal: number;
  precoNormalizadoBRL: number;
  fatorPeriodo: number;
  foiConvertido: boolean;
  formulaTexto: string;
}

export interface MetricasOfertaExcel {
  quantidade: number;
  precoUnitario: number;
  precoUnitarioOriginal: number;
  normalizacao: NormalizacaoPrecoResultado;
  custoSobConsulta: boolean;
  temCustoConfirmado: boolean;
  subtotalProdutos: number;
  frete: number;
  freteUnitario: number;
  custosExtras: number;
  custosExtrasUnitario: number;
  custoBaseSemImposto: number;
  custoBaseSemImpostoUnitario: number;
  modoImposto: ModoImpostoCotacaoManual;
  valorImpostoTotal: number;
  valorImpostoUnitario: number;
  aliquotaImpostoEfetiva: number;
  custoTotal: number;
  custoUnitario: number;
  valorOrgao: number;
  valorOrgaoUnitario: number;
  valorOrgaoTotal: number;
  temValorOrgao: boolean;
  diferencaCustoEstimadoUnitario: number;
  diferencaCustoEstimadoTotal: number;
  diferencaCustoEstimadoPercentual: number;
  custoAcimaEstimado: boolean;
  modoLucroDesejado: ModoImpostoCotacaoManual;
  lucroDesejadoPercentual: number;
  lucroDesejadoValor: number;
  lucroNoLanceLimiteUnitario: number;
  lucroNoLanceLimite: number;
  temLucroCalculavel: boolean;
  lucroLiquidoUnitario: number;
  lucroLiquido: number;
  margemLiquidaPercentual: number;
  precoPisoUnitario: number;
  precoPisoSugerido: number;
  lanceAlvoSugerido: number;
  lanceLimiteUnitario: number;
  lanceLimite: number;
  lanceLimiteInviavel: boolean;
  lanceLimiteAcimaOrgao: boolean;
  folgaLanceUnitaria: number;
  folgaLance: number;
  precoDesatualizado: boolean;
  diasDesdePesquisa: number | null;
  statusMargem: "saudavel" | "atencao" | "prejuizo" | "sem_receita" | "sob_consulta";
}

export interface GrupoItemCotacao {
  grupoId: string;
  numeroItemEdital: string;
  descricaoEdital: string;
  unidadeEdital: string;
  periodoEdital: PeriodoCobrancaCotacao;
  quantidade: number;
  valorEstimadoUnitario: number;
  valorEstimadoTotal: number;
  ofertas: OfertaCotacaoManual[];
  ofertaSelecionada: OfertaCotacaoManual;
  metricasSelecionada: MetricasOfertaExcel;
  ofertaMaisBarataConformeId: string | null;
  temCustoConfirmado: boolean;
  custoSobConsulta: boolean;
  custoAcimaEstimado: boolean;
  temPrecoDesatualizado: boolean;
}

export interface ResumoCotacaoManual {
  temOferta: boolean;
  ofertaPrincipal: OfertaCotacaoManual | null;
  vencedorExplicitamenteMarcado: boolean;
  totalOfertas: number;
  totalItens: number;
  totalItensConfirmados: number;
  totalItensSobConsulta: number;
  totalItensAcimaEstimado: number;
  totalOfertasDesatualizadas: number;
  quantidadeGlobal: number;
  valorOrgaoUnitario: number;
  receitaReferencia: number;
  custoProdutos: number;
  custoFrete: number;
  custosExtras: number;
  valorImpostoTotal: number;
  valorImpostoUnitario: number;
  aliquotaImpostoEfetiva: number;
  custoUnitarioOperacao: number;
  custoTotalOperacao: number;
  lucroLiquidoUnitario: number;
  lucroLiquido: number;
  margemLiquidaPercentual: number;
  precoPisoUnitario: number;
  precoPisoSugerido: number;
  lanceAlvoSugerido: number;
  lanceLimiteUnitario: number;
  lanceLimite: number;
  lanceLimiteInviavel: boolean;
  lanceLimiteAcimaOrgao: boolean;
  folgaLanceUnitaria: number;
  folgaLance: number;
  statusMargem: "saudavel" | "atencao" | "prejuizo" | "sem_receita" | "sob_consulta";
  gruposItens: GrupoItemCotacao[];
  custoProdutosConfirmadoGeral: number;
  custoFreteConfirmadoGeral: number;
  valorImpostoConfirmadoGeral: number;
  custoTotalConfirmadoGeral: number;
  valorEstimadoTotalGeral: number;
  valorEstimadoConfirmadosGeral: number;
  diferencaCustoEstimadoGeralReais: number;
  diferencaCustoEstimadoGeralPercentual: number;
  precoPisoGeral: number;
  lanceLimiteGeral: number;
  folgaTetoGeral: number;
  lucroNoEstimadoGeral: number;
  margemNoEstimadoGeral: number;
}

export interface DadosExtraidosLinkProduto {
  titulo: string;
  descricao: string;
  imagemUrl: string;
  precoUnitario: number;
  fornecedor: string;
  link: string;
  freteGratis: boolean;
  avaliacao?: number;
  totalAvaliacoes?: number;
  origemColeta?: OrigemColetaProduto;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function obterDataHojeIso(): string {
  const agora = new Date();
  const y = agora.getFullYear();
  const m = String(agora.getMonth() + 1).padStart(2, "0");
  const d = String(agora.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function labelPeriodoCotacao(periodo?: PeriodoCobrancaCotacao): string {
  if (periodo === "mensal") return "mês";
  if (periodo === "anual") return "ano";
  return "un";
}

export function labelPeriodoExtenso(periodo?: PeriodoCobrancaCotacao): string {
  if (periodo === "mensal") return "Mensal";
  if (periodo === "anual") return "Anual";
  return "Único";
}

function formatBRLCurto(value: number): string {
  return (Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatUSDCurto(value: number): string {
  return `US$ ${(Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function parseNumeroMonetario(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  const limpo = String(raw || "")
    .replace(/R\$/gi, "")
    .replace(/US\$/gi, "")
    .replace(/%/g, "")
    .replace(/\s+/g, "")
    .trim();
  if (!limpo) return 0;

  let normalizado = limpo;
  if (limpo.includes(",") && limpo.includes(".")) {
    const ultimaVirgula = limpo.lastIndexOf(",");
    const ultimoPonto = limpo.lastIndexOf(".");
    if (ultimaVirgula > ultimoPonto) {
      normalizado = limpo.replace(/\./g, "").replace(",", ".");
    } else {
      normalizado = limpo.replace(/,/g, "");
    }
  } else if (limpo.includes(",")) {
    normalizado = limpo.replace(",", ".");
  }

  const parsed = Number(normalizado);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

export function extrairUrlDeTextoColado(raw: string): string {
  const texto = String(raw || "").trim();
  if (!texto) return "";
  const match = texto.match(/https?:\/\/[^\s<>"']+/i);
  if (match && match[0]) {
    return match[0].replace(/[),.;!?]+$/, "");
  }
  return texto;
}

export function normalizarLinkSeguro(raw: string): { valido: boolean; url: string; erro?: string } {
  const textoBruto = String(raw || "").trim();
  if (!textoBruto) return { valido: true, url: "" };

  const texto = extrairUrlDeTextoColado(textoBruto);
  const lower = texto.toLowerCase();
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("data:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:")
  ) {
    return { valido: false, url: "", erro: "Link inválido. Use um endereço web (https://...)." };
  }

  const candidato = /^https?:\/\//i.test(texto) ? texto : `https://${texto}`;
  try {
    const parsed = new URL(candidato);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { valido: false, url: "", erro: "Link inválido. Use apenas http:// ou https://." };
    }
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return { valido: false, url: "", erro: "Informe um domínio válido (ex: loja.com.br/produto)." };
    }
    return { valido: true, url: parsed.toString() };
  } catch {
    return { valido: false, url: "", erro: "Formato de link inválido." };
  }
}

export function extrairNomeFornecedorDeLink(url: string): string {
  const validado = normalizarLinkSeguro(url);
  if (!validado.valido || !validado.url) return "";
  try {
    const host = new URL(validado.url).hostname.replace(/^www\./i, "").toLowerCase();
    if (host.includes("mercadolivre") || host.includes("mercadolibre")) return "Mercado Livre";
    if (host.includes("amazon.") || host === "a.co") return "Amazon";
    if (host.includes("shopee.")) return "Shopee";
    if (host.includes("magazineluiza") || host.includes("magalu")) return "Magalu";
    if (host.includes("kabum.")) return "KaBuM!";
    if (host.includes("kalunga.")) return "Kalunga";
    if (host.includes("americanas.")) return "Americanas";
    if (host.includes("casasbahia.")) return "Casas Bahia";
    if (host.includes("leroymerlin.")) return "Leroy Merlin";
    if (host.includes("pichau.")) return "Pichau";
    if (host.includes("terabyteshop.")) return "Terabyte";
    if (host.includes("dell.")) return "Dell";
    if (host.includes("lenovo.")) return "Lenovo";
    const base = host.split(".")[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return "";
  }
}

export function gerarIdOfertaManual(): string {
  return `of_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function gerarIdEventoAuditoria(): string {
  return `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function avaliarIdadePreco(
  dataPesquisa?: string,
  referencia: Date = new Date()
): { desatualizado: boolean; dias: number | null } {
  if (!dataPesquisa || !/^\d{4}-\d{2}-\d{2}/.test(dataPesquisa.trim())) {
    return { desatualizado: false, dias: null };
  }
  const [y, m, d] = dataPesquisa.trim().slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return { desatualizado: false, dias: null };
  const dataRefUtc = Date.UTC(referencia.getFullYear(), referencia.getMonth(), referencia.getDate());
  const dataPesqUtc = Date.UTC(y, m - 1, d);
  const diffDias = Math.floor((dataRefUtc - dataPesqUtc) / 86_400_000);
  if (!Number.isFinite(diffDias)) return { desatualizado: false, dias: null };
  return { desatualizado: diffDias > 7, dias: Math.max(0, diffDias) };
}

export function normalizarPrecoOferta(
  oferta: Pick<
    OfertaCotacaoManual,
    "precoUnitario" | "moeda" | "taxaCambio" | "dataCambio" | "periodoCotado" | "periodoEdital" | "custoSobConsulta"
  >
): NormalizacaoPrecoResultado {
  const moeda: MoedaCotacaoManual = oferta.moeda === "USD" ? "USD" : "BRL";
  const taxaCambioRaw = Number(oferta.taxaCambio);
  const taxaCambio = moeda === "USD" ? (Number.isFinite(taxaCambioRaw) && taxaCambioRaw > 0 ? taxaCambioRaw : 0) : 1;
  const dataCambio = String(oferta.dataCambio || "").trim();
  const periodoCotado: PeriodoCobrancaCotacao =
    oferta.periodoCotado === "mensal" || oferta.periodoCotado === "anual" ? oferta.periodoCotado : "unico";
  const periodoEdital: PeriodoCobrancaCotacao =
    oferta.periodoEdital === "mensal" || oferta.periodoEdital === "anual" ? oferta.periodoEdital : "unico";

  const precoOriginal = round2(Math.max(0, Number(oferta.precoUnitario) || 0));

  let fatorPeriodo = 1;
  if (periodoCotado === "mensal" && periodoEdital === "anual") {
    fatorPeriodo = 12;
  } else if (periodoCotado === "anual" && periodoEdital === "mensal") {
    fatorPeriodo = 1 / 12;
  }

  const foiConvertido = moeda === "USD" || fatorPeriodo !== 1;
  if (oferta.custoSobConsulta || precoOriginal <= 0) {
    return {
      moeda,
      taxaCambio,
      dataCambio,
      periodoCotado,
      periodoEdital,
      precoOriginal,
      precoNormalizadoBRL: 0,
      fatorPeriodo,
      foiConvertido,
      formulaTexto: "",
    };
  }

  const emBrl = moeda === "USD" ? precoOriginal * taxaCambio : precoOriginal;
  const precoNormalizadoBRL = round2(emBrl * fatorPeriodo);

  let formulaTexto = "";
  if (foiConvertido) {
    const parteOrigem =
      moeda === "USD"
        ? `${formatUSDCurto(precoOriginal)}/${labelPeriodoCotacao(periodoCotado)}`
        : `${formatBRLCurto(precoOriginal)}/${labelPeriodoCotacao(periodoCotado)}`;
    const passos: string[] = [parteOrigem];
    if (moeda === "USD") {
      if (taxaCambio > 0) {
        const cambioFmt = taxaCambio.toLocaleString("pt-BR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 4,
        });
        passos.push(`× ${cambioFmt}${dataCambio ? ` (${dataCambio})` : ""}`);
      } else {
        passos.push("× (informe câmbio)");
      }
    }
    if (fatorPeriodo === 12) {
      passos.push("× 12 meses");
    } else if (fatorPeriodo < 1) {
      passos.push("÷ 12 meses");
    }
    formulaTexto =
      moeda === "USD" && taxaCambio <= 0
        ? `${passos.join(" ")} = câmbio pendente`
        : `${passos.join(" ")} = ${formatBRLCurto(precoNormalizadoBRL)}/${labelPeriodoCotacao(periodoEdital)}`;
  }

  return {
    moeda,
    taxaCambio,
    dataCambio,
    periodoCotado,
    periodoEdital,
    precoOriginal,
    precoNormalizadoBRL,
    fatorPeriodo,
    foiConvertido,
    formulaTexto,
  };
}

function normalizarTextoComparacao(str: string): string {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function detectarDivergenciasComEdital(
  tituloProduto: string,
  descricaoProduto?: string,
  descricaoEdital?: string
): string[] {
  const edital = normalizarTextoComparacao(descricaoEdital || "");
  if (!edital || edital.length < 6) return [];

  const anuncio = normalizarTextoComparacao(`${tituloProduto || ""} ${descricaoProduto || ""}`);
  if (!anuncio.trim()) return [];

  const alertas: string[] = [];

  const edital220 = /\b220\s*v\b/.test(edital);
  const edital110 = /\b(110|127)\s*v\b/.test(edital);
  const anuncio220 = /\b220\s*v\b/.test(anuncio);
  const anuncio110 = /\b(110|127)\s*v\b/.test(anuncio);
  const anuncioBivolt = /\bbivolt\b/.test(anuncio);
  if (edital220 && anuncio110 && !anuncio220 && !anuncioBivolt) {
    alertas.push("Edital exige 220V, mas o anúncio cita 110V/127V.");
  } else if (edital110 && anuncio220 && !anuncio110 && !anuncioBivolt) {
    alertas.push("Edital exige 110V/127V, mas o anúncio cita 220V.");
  }

  const capsEdital = Array.from(edital.matchAll(/\b(\d{1,4})\s*(gb|tb)\b/g)).map((m) => ({
    num: Number(m[1]),
    unit: m[2],
    raw: `${m[1]}${m[2].toUpperCase()}`,
  }));
  const capsAnuncio = Array.from(anuncio.matchAll(/\b(\d{1,4})\s*(gb|tb)\b/g)).map((m) => ({
    num: Number(m[1]),
    unit: m[2],
    raw: `${m[1]}${m[2].toUpperCase()}`,
  }));
  if (capsEdital.length > 0 && capsAnuncio.length > 0) {
    for (const cap of capsEdital) {
      const encontrou = capsAnuncio.some((a) => a.num === cap.num && a.unit === cap.unit);
      if (!encontrou) {
        alertas.push(`Edital menciona ${cap.raw}, não localizado exatamente no anúncio.`);
        break;
      }
    }
  }

  const procEdital = edital.match(/\b(i[3579]|ryzen\s*[3579])\b/);
  const procAnuncio = anuncio.match(/\b(i[3579]|ryzen\s*[3579])\b/);
  if (procEdital && procAnuncio) {
    const pEd = procEdital[1].replace(/\s+/g, " ");
    const pAn = procAnuncio[1].replace(/\s+/g, " ");
    if (pEd !== pAn) {
      alertas.push(`Processador diferente: edital pede ${pEd.toUpperCase()}, anúncio indica ${pAn.toUpperCase()}.`);
    }
  }

  if (/\bwindows\b/.test(edital) && /\blinux\b/.test(anuncio) && !/\bwindows\b/.test(anuncio)) {
    alertas.push("Edital exige Windows, mas o anúncio indica Linux.");
  }

  const btuEdital = edital.match(/\b(\d{4,5})\s*btu/);
  const btuAnuncio = anuncio.match(/\b(\d{4,5})\s*btu/);
  if (btuEdital && btuAnuncio && btuEdital[1] !== btuAnuncio[1]) {
    alertas.push(`Capacidade divergente: edital pede ${btuEdital[1]} BTUs, anúncio indica ${btuAnuncio[1]} BTUs.`);
  }

  const tokensEdital = edital
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !/^\d+$/.test(t) && !["para", "com", "tipo", "modelo", "unidade", "minimo", "minima", "garantia", "meses"].includes(t));
  if (tokensEdital.length >= 3 && alertas.length === 0) {
    const unicos = Array.from(new Set(tokensEdital)).slice(0, 8);
    const matches = unicos.filter((tok) => anuncio.includes(tok));
    if (matches.length === 0) {
      alertas.push("Título/especificação do anúncio diverge bastante da descrição do item no edital — confirme a aderência.");
    }
  }

  return alertas;
}

export function criarCotacaoManualInicial(
  disputa: Pick<DisputaRow, "id"> & { valorEstimadoItem?: number; quantidade?: number },
  empresa?: { cnpj?: string; razonSocial?: string } | null
): CotacaoManualDisputa {
  return {
    disputaId: disputa.id,
    ofertas: [],
    ofertaSelecionadaId: null,
    valorVendaReferencia: 0,
    quantidadeGlobal: Math.max(1, Math.round(Number(disputa.quantidade) || 1)),
    modoImposto: "valor",
    impostoValorTotal: 0,
    impostoPercentual: 0,
    ufImpostoSugestao: "",
    custosExtras: 0,
    margemMinimaAlvo: 0,
    observacoesGerais: "",
    empresaCnpj: empresa?.cnpj || "",
    empresaRazaoSocial: empresa?.razonSocial || "",
    atualizadoEm: new Date().toISOString(),
    historico: [],
  };
}

export function resolverQuantidadeCotacao(
  cotacao: Pick<CotacaoManualDisputa, "quantidadeGlobal">,
  oferta?: Pick<OfertaCotacaoManual, "quantidade"> | null
): number {
  const qOferta = Number(oferta?.quantidade);
  if (Number.isFinite(qOferta) && qOferta >= 1) return Math.round(qOferta);
  const qGlobal = Number(cotacao.quantidadeGlobal);
  if (Number.isFinite(qGlobal) && qGlobal >= 1) return Math.round(qGlobal);
  return 1;
}

export function calcularSubtotalOferta(
  oferta: OfertaCotacaoManual,
  quantidadeOverride?: number
): number {
  if (oferta.custoSobConsulta) return 0;
  const norm = normalizarPrecoOferta(oferta);
  const preco = Math.max(0, norm.precoNormalizadoBRL);
  const qtd = Math.max(1, Math.round(Number(quantidadeOverride ?? oferta.quantidade) || 1));
  const frete = Math.max(0, Number(oferta.frete) || 0);
  return round2(preco * qtd + frete);
}

export function calcularMetricasOfertaExcel(
  oferta: OfertaCotacaoManual,
  cotacao: CotacaoManualDisputa,
  fallbackReceitaTotal = 0,
  dataReferencia?: Date
): MetricasOfertaExcel {
  const quantidade = resolverQuantidadeCotacao(cotacao, oferta);
  const custoSobConsulta = Boolean(oferta.custoSobConsulta);
  const normalizacao = normalizarPrecoOferta(oferta);
  const precoUnitarioOriginal = normalizacao.precoOriginal;
  const precoUnitario = custoSobConsulta ? 0 : round2(Math.max(0, normalizacao.precoNormalizadoBRL));
  const temCustoConfirmado = !custoSobConsulta && precoUnitario > 0;
  const subtotalProdutos = temCustoConfirmado ? round2(precoUnitario * quantidade) : 0;

  const frete = custoSobConsulta ? 0 : round2(Math.max(0, Number(oferta.frete) || 0));
  const freteUnExato = frete / quantidade;
  const freteUnitario = round2(freteUnExato);

  const custosExtras = custoSobConsulta ? 0 : round2(Math.max(0, Number(cotacao.custosExtras) || 0));
  const custosExtrasUnExato = custosExtras / quantidade;
  const custosExtrasUnitario = round2(custosExtrasUnExato);

  const margemPadraoCotacao = Math.min(94, Math.max(0, Number(cotacao.margemMinimaAlvo) || 0));

  let valorOrgaoUnitarioBruto = 0;
  if (oferta.valorOrgao !== undefined && oferta.valorOrgao !== null) {
    valorOrgaoUnitarioBruto = Number(oferta.valorOrgao);
  } else if (
    cotacao.valorVendaReferencia !== undefined &&
    cotacao.valorVendaReferencia !== null &&
    Number(cotacao.valorVendaReferencia) > 0
  ) {
    valorOrgaoUnitarioBruto = Number(cotacao.valorVendaReferencia);
  } else if (fallbackReceitaTotal > 0) {
    valorOrgaoUnitarioBruto = Number(fallbackReceitaTotal) / quantidade;
  }

  const valorOrgaoUnitario = round2(
    Math.max(0, Number.isFinite(valorOrgaoUnitarioBruto) ? valorOrgaoUnitarioBruto : 0)
  );
  const valorOrgaoTotal = round2(valorOrgaoUnitario * quantidade);
  const temValorOrgao = valorOrgaoUnitario > 0;

  const modoImposto: ModoImpostoCotacaoManual =
    oferta.modoImposto ?? cotacao.modoImposto ?? "valor";

  let valorImpostoTotal = 0;
  let valorImpostoUnExato = 0;
  let valorImpostoUnitario = 0;
  let aliquotaImpostoEfetiva = 0;
  let aliquotaImpostoFracao = 0;

  if (modoImposto === "percentual") {
    const rawAliq =
      oferta.impostoPercentual !== undefined
        ? Number(oferta.impostoPercentual)
        : Number(cotacao.impostoPercentual);
    const aliq = Math.min(94, Math.max(0, Number.isFinite(rawAliq) ? rawAliq : 0));
    aliquotaImpostoEfetiva = round2(aliq);
    aliquotaImpostoFracao = aliq / 100;
    if (!custoSobConsulta) {
      const baseUnitaria = temValorOrgao ? valorOrgaoUnitario : precoUnitario;
      valorImpostoUnExato = (baseUnitaria * aliq) / 100;
      valorImpostoUnitario = round2(valorImpostoUnExato);
      valorImpostoTotal = round2(valorImpostoUnExato * quantidade);
    }
  } else if (!custoSobConsulta) {
    const rawImpVal =
      oferta.impostoValor !== undefined
        ? Number(oferta.impostoValor)
        : Number(cotacao.impostoValorTotal);
    valorImpostoTotal = round2(Math.max(0, Number.isFinite(rawImpVal) ? rawImpVal : 0));
    valorImpostoUnExato = valorImpostoTotal / quantidade;
    valorImpostoUnitario = round2(valorImpostoUnExato);
    const baseRefTotal = temValorOrgao ? valorOrgaoTotal : subtotalProdutos;
    aliquotaImpostoEfetiva =
      baseRefTotal > 0 ? round2((valorImpostoTotal / baseRefTotal) * 100) : 0;
  }

  const modoLucroDesejado: ModoImpostoCotacaoManual =
    oferta.modoLucroDesejado ?? "percentual";
  const rawLucroPct =
    oferta.lucroDesejadoPercentual !== undefined
      ? Number(oferta.lucroDesejadoPercentual)
      : margemPadraoCotacao;
  const lucroDesejadoPercentual = round2(
    Math.min(94, Math.max(0, Number.isFinite(rawLucroPct) ? rawLucroPct : 0))
  );
  const rawLucroVal =
    oferta.lucroDesejadoValor !== undefined ? Number(oferta.lucroDesejadoValor) : 0;
  const lucroDesejadoValor = round2(
    Math.max(0, Number.isFinite(rawLucroVal) ? rawLucroVal : 0)
  );

  const custoBaseSemImpostoUnExato = temCustoConfirmado
    ? precoUnitario + freteUnExato + custosExtrasUnExato
    : 0;
  const custoBaseSemImpostoUnitario = round2(custoBaseSemImpostoUnExato);
  const custoBaseSemImposto = temCustoConfirmado
    ? round2(subtotalProdutos + frete + custosExtras)
    : 0;

  const custoUnitarioExato = temCustoConfirmado
    ? custoBaseSemImpostoUnExato + valorImpostoUnExato
    : 0;
  const custoUnitario = round2(custoUnitarioExato);
  const custoTotal = temCustoConfirmado ? round2(custoBaseSemImposto + valorImpostoTotal) : 0;

  const diferencaCustoEstimadoUnitario =
    temCustoConfirmado && temValorOrgao ? round2(custoUnitarioExato - valorOrgaoUnitario) : 0;
  const diferencaCustoEstimadoTotal =
    temCustoConfirmado && temValorOrgao ? round2(custoTotal - valorOrgaoTotal) : 0;
  const diferencaCustoEstimadoPercentual =
    temCustoConfirmado && temValorOrgao
      ? round2(((custoUnitarioExato - valorOrgaoUnitario) / valorOrgaoUnitario) * 100)
      : 0;
  const custoAcimaEstimado =
    temCustoConfirmado && temValorOrgao && custoUnitarioExato > valorOrgaoUnitario;

  const temLucroCalculavel = temValorOrgao && temCustoConfirmado && custoUnitario > 0;
  const lucroLiquidoUnitario = temLucroCalculavel
    ? round2(valorOrgaoUnitario - custoUnitarioExato)
    : 0;
  const lucroLiquido = temLucroCalculavel ? round2(valorOrgaoTotal - custoTotal) : 0;
  const margemLiquidaPercentual = temLucroCalculavel
    ? round2((lucroLiquidoUnitario / valorOrgaoUnitario) * 100)
    : 0;

  let precoPisoUnitario = 0;
  let lanceLimiteUnitario = 0;
  let lanceLimiteInviavel = false;
  let lucroNoLanceLimiteUnitario = 0;

  const temBaseParaLance =
    temCustoConfirmado &&
    (custoBaseSemImpostoUnExato > 0 ||
      (modoImposto === "valor" && valorImpostoUnExato > 0) ||
      (modoLucroDesejado === "valor" && lucroDesejadoValor > 0));

  if (temBaseParaLance) {
    const p = modoImposto === "percentual" ? aliquotaImpostoFracao : 0;
    const m = modoLucroDesejado === "percentual" ? lucroDesejadoPercentual / 100 : 0;

    if (modoImposto === "percentual") {
      if (p >= 0.95) {
        precoPisoUnitario = 0;
      } else {
        precoPisoUnitario = round2(custoBaseSemImpostoUnExato / (1 - p));
      }
    } else {
      precoPisoUnitario = round2(custoBaseSemImpostoUnExato + valorImpostoUnExato);
    }

    if (modoImposto === "percentual" && modoLucroDesejado === "percentual") {
      if (p + m >= 0.95) {
        lanceLimiteInviavel = true;
      } else {
        lanceLimiteUnitario = round2(custoBaseSemImpostoUnExato / (1 - p - m));
        lucroNoLanceLimiteUnitario = round2(lanceLimiteUnitario * m);
      }
    } else if (modoImposto === "percentual" && modoLucroDesejado === "valor") {
      if (p >= 0.95) {
        lanceLimiteInviavel = true;
      } else {
        lanceLimiteUnitario = round2((custoBaseSemImpostoUnExato + lucroDesejadoValor) / (1 - p));
        lucroNoLanceLimiteUnitario = lucroDesejadoValor;
      }
    } else if (modoImposto === "valor" && modoLucroDesejado === "percentual") {
      if (m >= 0.95) {
        lanceLimiteInviavel = true;
      } else {
        lanceLimiteUnitario = round2(
          (custoBaseSemImpostoUnExato + valorImpostoUnExato) / (1 - m)
        );
        lucroNoLanceLimiteUnitario = round2(lanceLimiteUnitario * m);
      }
    } else {
      lanceLimiteUnitario = round2(
        custoBaseSemImpostoUnExato + valorImpostoUnExato + lucroDesejadoValor
      );
      lucroNoLanceLimiteUnitario = lucroDesejadoValor;
    }
  }

  const precoPisoSugerido = round2(precoPisoUnitario * quantidade);
  const lanceLimite = lanceLimiteInviavel ? 0 : round2(lanceLimiteUnitario * quantidade);
  const lucroNoLanceLimite = lanceLimiteInviavel
    ? 0
    : round2(lucroNoLanceLimiteUnitario * quantidade);
  const lanceAlvoSugerido = lanceLimite;

  const lanceLimiteAcimaOrgao =
    temValorOrgao &&
    temCustoConfirmado &&
    !lanceLimiteInviavel &&
    lanceLimiteUnitario > 0 &&
    lanceLimiteUnitario > valorOrgaoUnitario;

  const folgaLanceUnitaria =
    temValorOrgao && temCustoConfirmado && !lanceLimiteInviavel && lanceLimiteUnitario > 0
      ? round2(valorOrgaoUnitario - lanceLimiteUnitario)
      : 0;
  const folgaLance =
    temValorOrgao && temCustoConfirmado && !lanceLimiteInviavel && lanceLimite > 0
      ? round2(valorOrgaoTotal - lanceLimite)
      : 0;

  const idade = avaliarIdadePreco(oferta.dataPesquisa, dataReferencia);

  let statusMargem: MetricasOfertaExcel["statusMargem"] = "sem_receita";
  if (custoSobConsulta) {
    statusMargem = "sob_consulta";
  } else if (temLucroCalculavel) {
    if (lucroLiquidoUnitario < 0 || custoAcimaEstimado) {
      statusMargem = "prejuizo";
    } else if (
      lanceLimiteAcimaOrgao ||
      (modoLucroDesejado === "percentual" &&
        lucroDesejadoPercentual > 0 &&
        margemLiquidaPercentual < lucroDesejadoPercentual) ||
      (modoLucroDesejado === "valor" &&
        lucroDesejadoValor > 0 &&
        lucroLiquidoUnitario < lucroDesejadoValor)
    ) {
      statusMargem = "atencao";
    } else {
      statusMargem = "saudavel";
    }
  }

  return {
    quantidade,
    precoUnitario,
    precoUnitarioOriginal,
    normalizacao,
    custoSobConsulta,
    temCustoConfirmado,
    subtotalProdutos,
    frete,
    freteUnitario,
    custosExtras,
    custosExtrasUnitario,
    custoBaseSemImposto,
    custoBaseSemImpostoUnitario,
    modoImposto,
    valorImpostoTotal,
    valorImpostoUnitario,
    aliquotaImpostoEfetiva,
    custoTotal,
    custoUnitario,
    valorOrgao: valorOrgaoUnitario,
    valorOrgaoUnitario,
    valorOrgaoTotal,
    temValorOrgao,
    diferencaCustoEstimadoUnitario,
    diferencaCustoEstimadoTotal,
    diferencaCustoEstimadoPercentual,
    custoAcimaEstimado,
    modoLucroDesejado,
    lucroDesejadoPercentual,
    lucroDesejadoValor,
    lucroNoLanceLimiteUnitario,
    lucroNoLanceLimite,
    temLucroCalculavel,
    lucroLiquidoUnitario,
    lucroLiquido,
    margemLiquidaPercentual,
    precoPisoUnitario,
    precoPisoSugerido,
    lanceAlvoSugerido,
    lanceLimiteUnitario,
    lanceLimite,
    lanceLimiteInviavel,
    lanceLimiteAcimaOrgao,
    folgaLanceUnitaria,
    folgaLance,
    precoDesatualizado: idade.desatualizado,
    diasDesdePesquisa: idade.dias,
    statusMargem,
  };
}

function obterChaveGrupoItem(oferta: OfertaCotacaoManual): string {
  const itemEditalId = String(oferta.itemEditalId || "").trim();
  if (itemEditalId) return itemEditalId;
  const num = String(oferta.numeroItemEdital || "").trim();
  if (num) return `item:${num.toLowerCase()}`;
  return `oferta:${oferta.id}`;
}

export function agruparOfertasPorItem(
  cotacao: CotacaoManualDisputa,
  fallbackReceitaTotal = 0,
  dataReferencia?: Date
): GrupoItemCotacao[] {
  const ofertas = Array.isArray(cotacao.ofertas) ? cotacao.ofertas : [];
  if (ofertas.length === 0) return [];

  const mapa = new Map<string, OfertaCotacaoManual[]>();
  for (const oferta of ofertas) {
    const chave = obterChaveGrupoItem(oferta);
    const lista = mapa.get(chave) || [];
    lista.push(oferta);
    mapa.set(chave, lista);
  }

  const grupos: GrupoItemCotacao[] = [];
  for (const [grupoId, lista] of mapa.entries()) {
    const comMetricas = lista.map((o) => ({
      oferta: o,
      metricas: calcularMetricasOfertaExcel(o, cotacao, fallbackReceitaTotal, dataReferencia),
    }));

    const conformesConfirmadas = comMetricas
      .filter((x) => x.oferta.conformidade === "conforme" && x.metricas.temCustoConfirmado)
      .sort((a, b) => a.metricas.custoTotal - b.metricas.custoTotal);
    const ofertaMaisBarataConformeId = conformesConfirmadas[0]?.oferta.id || null;

    let escolhida =
      comMetricas.find((x) => x.oferta.selecionadaNoItem) ||
      comMetricas.find((x) => x.oferta.id === cotacao.ofertaSelecionadaId) ||
      (ofertaMaisBarataConformeId
        ? comMetricas.find((x) => x.oferta.id === ofertaMaisBarataConformeId)
        : undefined);

    if (!escolhida) {
      const confirmadas = comMetricas
        .filter((x) => x.metricas.temCustoConfirmado)
        .sort((a, b) => a.metricas.custoTotal - b.metricas.custoTotal);
      escolhida = confirmadas[0] || comMetricas[0];
    }

    const ref = escolhida.oferta;
    const m = escolhida.metricas;
    const temPrecoDesatualizado = comMetricas.some((x) => x.metricas.precoDesatualizado);

    grupos.push({
      grupoId,
      numeroItemEdital: String(ref.numeroItemEdital || "").trim(),
      descricaoEdital: String(ref.descricaoEdital || "").trim(),
      unidadeEdital: String(ref.unidadeEdital || "UN").trim() || "UN",
      periodoEdital: ref.periodoEdital || "unico",
      quantidade: m.quantidade,
      valorEstimadoUnitario: m.valorOrgaoUnitario,
      valorEstimadoTotal: m.valorOrgaoTotal,
      ofertas: lista,
      ofertaSelecionada: ref,
      metricasSelecionada: m,
      ofertaMaisBarataConformeId,
      temCustoConfirmado: m.temCustoConfirmado,
      custoSobConsulta: m.custoSobConsulta,
      custoAcimaEstimado: m.custoAcimaEstimado,
      temPrecoDesatualizado,
    });
  }

  return grupos;
}

export function calcularResumoCotacaoManual(
  cotacao: CotacaoManualDisputa,
  fallbackReceitaTotal = 0,
  dataReferencia?: Date
): ResumoCotacaoManual {
  const ofertas = Array.isArray(cotacao.ofertas) ? cotacao.ofertas : [];
  const gruposItens = agruparOfertasPorItem(cotacao, fallbackReceitaTotal, dataReferencia);

  const quantidadeGlobal = resolverQuantidadeCotacao(cotacao, ofertas[0] || null);
  const valorOrgaoUnitarioBase = round2(
    Math.max(
      0,
      cotacao.valorVendaReferencia !== undefined &&
        cotacao.valorVendaReferencia !== null &&
        Number(cotacao.valorVendaReferencia) > 0
        ? Number(cotacao.valorVendaReferencia)
        : fallbackReceitaTotal > 0
          ? Number(fallbackReceitaTotal) / quantidadeGlobal
          : 0
    )
  );
  const receitaReferencia = round2(valorOrgaoUnitarioBase * quantidadeGlobal);

  let ofertaPrincipal: OfertaCotacaoManual | null = null;
  let vencedorExplicitamenteMarcado = false;

  if (ofertas.length > 0) {
    const marcada = cotacao.ofertaSelecionadaId
      ? ofertas.find((o) => o.id === cotacao.ofertaSelecionadaId) || null
      : null;
    if (marcada) {
      ofertaPrincipal = marcada;
      vencedorExplicitamenteMarcado = true;
    } else {
      const confirmadas = ofertas.filter((o) => {
        const m = calcularMetricasOfertaExcel(o, cotacao, fallbackReceitaTotal, dataReferencia);
        return m.temCustoConfirmado;
      });
      const baseBusca = confirmadas.length > 0 ? confirmadas : ofertas;
      ofertaPrincipal =
        [...baseBusca].sort(
          (a, b) =>
            calcularMetricasOfertaExcel(a, cotacao, fallbackReceitaTotal, dataReferencia)
              .custoUnitario -
            calcularMetricasOfertaExcel(b, cotacao, fallbackReceitaTotal, dataReferencia)
              .custoUnitario
        )[0] || null;
    }
  }

  let totalItensConfirmados = 0;
  let totalItensSobConsulta = 0;
  let totalItensAcimaEstimado = 0;
  let custoProdutosConfirmadoGeral = 0;
  let custoFreteConfirmadoGeral = 0;
  let valorImpostoConfirmadoGeral = 0;
  let custoTotalConfirmadoGeral = 0;
  let valorEstimadoTotalGeral = 0;
  let valorEstimadoConfirmadosGeral = 0;
  let precoPisoGeral = 0;
  let lanceLimiteGeral = 0;

  const cotacaoSemExtrasParaSoma: CotacaoManualDisputa = { ...cotacao, custosExtras: 0 };
  for (const grupo of gruposItens) {
    const mItem = calcularMetricasOfertaExcel(
      grupo.ofertaSelecionada,
      cotacaoSemExtrasParaSoma,
      fallbackReceitaTotal,
      dataReferencia
    );
    valorEstimadoTotalGeral = round2(valorEstimadoTotalGeral + mItem.valorOrgaoTotal);

    if (grupo.custoSobConsulta) {
      totalItensSobConsulta += 1;
      continue;
    }
    if (mItem.temCustoConfirmado) {
      totalItensConfirmados += 1;
      custoProdutosConfirmadoGeral = round2(custoProdutosConfirmadoGeral + mItem.subtotalProdutos);
      custoFreteConfirmadoGeral = round2(custoFreteConfirmadoGeral + mItem.frete);
      valorImpostoConfirmadoGeral = round2(valorImpostoConfirmadoGeral + mItem.valorImpostoTotal);
      custoTotalConfirmadoGeral = round2(custoTotalConfirmadoGeral + mItem.custoTotal);
      valorEstimadoConfirmadosGeral = round2(
        valorEstimadoConfirmadosGeral + mItem.valorOrgaoTotal
      );
      precoPisoGeral = round2(precoPisoGeral + mItem.precoPisoSugerido);
      lanceLimiteGeral = round2(lanceLimiteGeral + mItem.lanceLimite);
      if (mItem.custoAcimaEstimado) {
        totalItensAcimaEstimado += 1;
      }
    }
  }

  const extrasGlobais = round2(Math.max(0, Number(cotacao.custosExtras) || 0));
  if (totalItensConfirmados > 0 && extrasGlobais > 0) {
    custoTotalConfirmadoGeral = round2(custoTotalConfirmadoGeral + extrasGlobais);
    const pGlobal = cotacao.modoImposto === "percentual" ? Math.min(94, Math.max(0, Number(cotacao.impostoPercentual) || 0)) / 100 : 0;
    const mGlobal = Math.min(94, Math.max(0, Number(cotacao.margemMinimaAlvo) || 0)) / 100;
    precoPisoGeral = round2(precoPisoGeral + (pGlobal < 0.95 ? extrasGlobais / (1 - pGlobal) : extrasGlobais));
    lanceLimiteGeral = round2(
      lanceLimiteGeral + (pGlobal + mGlobal < 0.95 ? extrasGlobais / (1 - pGlobal - mGlobal) : extrasGlobais)
    );
  }

  const totalOfertasDesatualizadas = ofertas.filter(
    (o) => avaliarIdadePreco(o.dataPesquisa, dataReferencia).desatualizado
  ).length;

  const diferencaCustoEstimadoGeralReais =
    valorEstimadoConfirmadosGeral > 0 && custoTotalConfirmadoGeral > 0
      ? round2(custoTotalConfirmadoGeral - valorEstimadoConfirmadosGeral)
      : 0;
  const diferencaCustoEstimadoGeralPercentual =
    valorEstimadoConfirmadosGeral > 0 && custoTotalConfirmadoGeral > 0
      ? round2(
          ((custoTotalConfirmadoGeral - valorEstimadoConfirmadosGeral) /
            valorEstimadoConfirmadosGeral) *
            100
        )
      : 0;
  const folgaTetoGeral =
    valorEstimadoConfirmadosGeral > 0 && lanceLimiteGeral > 0
      ? round2(valorEstimadoConfirmadosGeral - lanceLimiteGeral)
      : 0;
  const lucroNoEstimadoGeral =
    valorEstimadoConfirmadosGeral > 0 && custoTotalConfirmadoGeral > 0
      ? round2(valorEstimadoConfirmadosGeral - custoTotalConfirmadoGeral)
      : 0;
  const margemNoEstimadoGeral =
    valorEstimadoConfirmadosGeral > 0 && custoTotalConfirmadoGeral > 0
      ? round2((lucroNoEstimadoGeral / valorEstimadoConfirmadosGeral) * 100)
      : 0;

  if (!ofertaPrincipal) {
    return {
      temOferta: false,
      ofertaPrincipal: null,
      vencedorExplicitamenteMarcado: false,
      totalOfertas: 0,
      totalItens: 0,
      totalItensConfirmados: 0,
      totalItensSobConsulta: 0,
      totalItensAcimaEstimado: 0,
      totalOfertasDesatualizadas: 0,
      quantidadeGlobal,
      valorOrgaoUnitario: valorOrgaoUnitarioBase,
      receitaReferencia,
      custoProdutos: 0,
      custoFrete: 0,
      custosExtras: extrasGlobais,
      valorImpostoTotal: 0,
      valorImpostoUnitario: 0,
      aliquotaImpostoEfetiva: 0,
      custoUnitarioOperacao: 0,
      custoTotalOperacao: 0,
      lucroLiquidoUnitario: 0,
      lucroLiquido: 0,
      margemLiquidaPercentual: 0,
      precoPisoUnitario: 0,
      precoPisoSugerido: 0,
      lanceAlvoSugerido: 0,
      lanceLimiteUnitario: 0,
      lanceLimite: 0,
      lanceLimiteInviavel: false,
      lanceLimiteAcimaOrgao: false,
      folgaLanceUnitaria: 0,
      folgaLance: 0,
      statusMargem: "sem_receita",
      gruposItens: [],
      custoProdutosConfirmadoGeral: 0,
      custoFreteConfirmadoGeral: 0,
      valorImpostoConfirmadoGeral: 0,
      custoTotalConfirmadoGeral: 0,
      valorEstimadoTotalGeral: 0,
      valorEstimadoConfirmadosGeral: 0,
      diferencaCustoEstimadoGeralReais: 0,
      diferencaCustoEstimadoGeralPercentual: 0,
      precoPisoGeral: 0,
      lanceLimiteGeral: 0,
      folgaTetoGeral: 0,
      lucroNoEstimadoGeral: 0,
      margemNoEstimadoGeral: 0,
    };
  }

  const m = calcularMetricasOfertaExcel(
    ofertaPrincipal,
    cotacao,
    fallbackReceitaTotal,
    dataReferencia
  );
  return {
    temOferta: true,
    ofertaPrincipal,
    vencedorExplicitamenteMarcado,
    totalOfertas: ofertas.length,
    totalItens: gruposItens.length,
    totalItensConfirmados,
    totalItensSobConsulta,
    totalItensAcimaEstimado,
    totalOfertasDesatualizadas,
    quantidadeGlobal: m.quantidade,
    valorOrgaoUnitario: m.valorOrgaoUnitario,
    receitaReferencia: m.valorOrgaoTotal,
    custoProdutos: m.subtotalProdutos,
    custoFrete: m.frete,
    custosExtras: m.custosExtras,
    valorImpostoTotal: m.valorImpostoTotal,
    valorImpostoUnitario: m.valorImpostoUnitario,
    aliquotaImpostoEfetiva: m.aliquotaImpostoEfetiva,
    custoUnitarioOperacao: m.custoUnitario,
    custoTotalOperacao: m.custoTotal,
    lucroLiquidoUnitario: m.lucroLiquidoUnitario,
    lucroLiquido: m.lucroLiquido,
    margemLiquidaPercentual: m.margemLiquidaPercentual,
    precoPisoUnitario: m.precoPisoUnitario,
    precoPisoSugerido: m.precoPisoSugerido,
    lanceAlvoSugerido: m.lanceAlvoSugerido,
    lanceLimiteUnitario: m.lanceLimiteUnitario,
    lanceLimite: m.lanceLimite,
    lanceLimiteInviavel: m.lanceLimiteInviavel,
    lanceLimiteAcimaOrgao: m.lanceLimiteAcimaOrgao,
    folgaLanceUnitaria: m.folgaLanceUnitaria,
    folgaLance: m.folgaLance,
    statusMargem: m.statusMargem,
    gruposItens,
    custoProdutosConfirmadoGeral,
    custoFreteConfirmadoGeral,
    valorImpostoConfirmadoGeral,
    custoTotalConfirmadoGeral,
    valorEstimadoTotalGeral,
    valorEstimadoConfirmadosGeral,
    diferencaCustoEstimadoGeralReais,
    diferencaCustoEstimadoGeralPercentual,
    precoPisoGeral,
    lanceLimiteGeral,
    folgaTetoGeral,
    lucroNoEstimadoGeral,
    margemNoEstimadoGeral,
  };
}

export function gerarResumoAuditoriaCotacao(
  anterior: CotacaoManualDisputa | null,
  proxima: CotacaoManualDisputa
): { acao: EventoAuditoriaCotacao["acao"]; resumo: string; detalhes: string[] } {
  if (!anterior) {
    const qtd = proxima.ofertas.length;
    return {
      acao: "criacao",
      resumo: `Cotação criada com ${qtd} ${qtd === 1 ? "oferta" : "ofertas"}`,
      detalhes: proxima.ofertas.slice(0, 6).map(
        (o) =>
          `+ ${o.produto} (${o.fornecedor}) · ${o.quantidade}x ${
            o.custoSobConsulta ? "Sob consulta" : formatBRLCurto(o.precoUnitario)
          }`
      ),
    };
  }

  const detalhes: string[] = [];
  const antById = new Map(anterior.ofertas.map((o) => [o.id, o]));
  const proxById = new Map(proxima.ofertas.map((o) => [o.id, o]));

  for (const o of proxima.ofertas) {
    const prev = antById.get(o.id);
    if (!prev) {
      detalhes.push(
        `Adicionado: ${o.produto} (${o.fornecedor}) · ${o.quantidade}x ${
          o.custoSobConsulta ? "Sob consulta" : formatBRLCurto(o.precoUnitario)
        }`
      );
    } else {
      const mudancas: string[] = [];
      if (prev.quantidade !== o.quantidade) mudancas.push(`qtd ${prev.quantidade} → ${o.quantidade}`);
      if (prev.precoUnitario !== o.precoUnitario) {
        mudancas.push(`preço ${formatBRLCurto(prev.precoUnitario)} → ${formatBRLCurto(o.precoUnitario)}`);
      }
      if (Boolean(prev.custoSobConsulta) !== Boolean(o.custoSobConsulta)) {
        mudancas.push(o.custoSobConsulta ? "marcado sob consulta" : "custo confirmado");
      }
      if ((prev.valorOrgao || 0) !== (o.valorOrgao || 0)) {
        mudancas.push(`estimado ${formatBRLCurto(prev.valorOrgao || 0)} → ${formatBRLCurto(o.valorOrgao || 0)}`);
      }
      if ((prev.conformidade || "a_verificar") !== (o.conformidade || "a_verificar")) {
        mudancas.push(`conformidade ${prev.conformidade || "a_verificar"} → ${o.conformidade || "a_verificar"}`);
      }
      if ((prev.produto || "") !== (o.produto || "")) {
        mudancas.push(`título alterado`);
      }
      if (mudancas.length > 0) {
        detalhes.push(`Editado ${o.produto}: ${mudancas.join(", ")}`);
      }
    }
  }

  for (const prev of anterior.ofertas) {
    if (!proxById.has(prev.id)) {
      detalhes.push(`Removido: ${prev.produto} (${prev.fornecedor})`);
    }
  }

  if (anterior.ofertaSelecionadaId !== proxima.ofertaSelecionadaId) {
    const novoVenc = proxima.ofertas.find((o) => o.id === proxima.ofertaSelecionadaId);
    detalhes.push(
      novoVenc ? `Vencedor principal: ${novoVenc.produto} (${novoVenc.fornecedor})` : "Vencedor principal desmarcado"
    );
  }
  if ((anterior.empresaCnpj || "") !== (proxima.empresaCnpj || "")) {
    detalhes.push(`CNPJ atualizado: ${proxima.empresaCnpj || "em branco"}`);
  }
  if ((anterior.impostoPercentual || 0) !== (proxima.impostoPercentual || 0) || anterior.modoImposto !== proxima.modoImposto) {
    detalhes.push(`Premissa de imposto atualizada`);
  }
  if ((anterior.margemMinimaAlvo || 0) !== (proxima.margemMinimaAlvo || 0)) {
    detalhes.push(`Margem alvo padrão: ${anterior.margemMinimaAlvo || 0}% → ${proxima.margemMinimaAlvo || 0}%`);
  }
  if ((anterior.custosExtras || 0) !== (proxima.custosExtras || 0)) {
    detalhes.push(
      `Custos extras: ${formatBRLCurto(anterior.custosExtras || 0)} → ${formatBRLCurto(proxima.custosExtras || 0)}`
    );
  }

  const resumo =
    detalhes.length === 0
      ? "Cotação salva sem alterações estruturais"
      : detalhes.length === 1
        ? detalhes[0]
        : `${detalhes.length} alterações registradas`;

  return { acao: "atualizacao", resumo, detalhes: detalhes.slice(0, 12) };
}

export async function extrairDadosProdutoDoLink(url: string): Promise<{
  ok: boolean;
  parcial?: boolean;
  aviso?: string;
  error?: string;
  dados?: DadosExtraidosLinkProduto;
}> {
  const validacao = normalizarLinkSeguro(url);
  if (!validacao.valido || !validacao.url) {
    return { ok: false, error: validacao.erro || "Informe um link válido de produto." };
  }

  try {
    const resp = await fetch("/api/cotacao-manual/extrair-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: validacao.url }),
    });
    const contentType = resp.headers.get("content-type") || "";
    const json = contentType.includes("application/json")
      ? await resp.json().catch(() => null)
      : null;

    if (!resp.ok || !json?.ok || !json?.dados) {
      return {
        ok: false,
        error: json?.error || "Não foi possível coletar os dados do link informado.",
      };
    }

    const imgCheck = normalizarLinkSeguro(json.dados.imagemUrl || "");
    const linkCheck = normalizarLinkSeguro(json.dados.link || validacao.url);
    const origemColeta: OrigemColetaProduto =
      json.dados.origemColeta === "fallback_web" || json.origemColeta === "fallback_web"
        ? "fallback_web"
        : "direta";

    const tituloLimpo = String(json.dados.titulo || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const descricaoLimpa = String(json.dados.descricao || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    return {
      ok: true,
      parcial: Boolean(json.parcial),
      aviso: typeof json.aviso === "string" ? json.aviso : undefined,
      dados: {
        titulo: tituloLimpo,
        descricao: descricaoLimpa,
        imagemUrl: imgCheck.valido ? imgCheck.url : "",
        precoUnitario: round2(Math.max(0, Number(json.dados.precoUnitario) || 0)),
        fornecedor:
          String(json.dados.fornecedor || "").trim() ||
          extrairNomeFornecedorDeLink(validacao.url) ||
          "Loja online",
        link: linkCheck.valido && linkCheck.url ? linkCheck.url : validacao.url,
        freteGratis: Boolean(json.dados.freteGratis),
        avaliacao:
          typeof json.dados.avaliacao === "number" && Number.isFinite(json.dados.avaliacao)
            ? json.dados.avaliacao
            : undefined,
        totalAvaliacoes:
          typeof json.dados.totalAvaliacoes === "number" &&
          Number.isFinite(json.dados.totalAvaliacoes)
            ? json.dados.totalAvaliacoes
            : undefined,
        origemColeta,
      },
    };
  } catch {
    return {
      ok: true,
      parcial: true,
      aviso: "Sem resposta do coletor automático — adicionamos o card com o link para edição manual.",
      dados: {
        titulo: `Produto em ${extrairNomeFornecedorDeLink(validacao.url) || "Loja online"}`,
        descricao: "",
        imagemUrl: "",
        precoUnitario: 0,
        fornecedor: extrairNomeFornecedorDeLink(validacao.url) || "Loja online",
        link: validacao.url,
        freteGratis: false,
        origemColeta: "manual",
      },
    };
  }
}

function notificarAtualizacaoCotacoes(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(COTACOES_MANUAIS_EVENT));
  }
}

export function higienizarCotacaoManual(
  cot: CotacaoManualDisputa,
  disputaIdFallback?: string
): CotacaoManualDisputa {
  const ofertasSeguras = Array.isArray(cot.ofertas)
    ? cot.ofertas.map((o) => {
        const linkCheck = normalizarLinkSeguro(o?.link || "");
        const imgCheck = normalizarLinkSeguro(o?.imagemUrl || "");
        const qtd = resolverQuantidadeCotacao(cot, o);
        return {
          ...o,
          id: String(o?.id || gerarIdOfertaManual()),
          produto: String(o?.produto || "").replace(/\u00a0/g, " ").trim() || "Produto cotado",
          fornecedor: String(o?.fornecedor || "").trim() || "Fornecedor",
          link: linkCheck.valido ? linkCheck.url : "",
          imagemUrl: imgCheck.valido ? imgCheck.url : "",
          quantidade: qtd,
          precoUnitario: round2(Math.max(0, Number(o?.precoUnitario) || 0)),
          frete: round2(Math.max(0, Number(o?.frete) || 0)),
          moeda: o?.moeda === "USD" ? ("USD" as const) : ("BRL" as const),
          periodoCotado:
            o?.periodoCotado === "mensal" || o?.periodoCotado === "anual"
              ? o.periodoCotado
              : ("unico" as const),
          periodoEdital:
            o?.periodoEdital === "mensal" || o?.periodoEdital === "anual"
              ? o.periodoEdital
              : ("unico" as const),
          conformidade:
            o?.conformidade === "conforme" ||
            o?.conformidade === "parcial" ||
            o?.conformidade === "nao_conforme" ||
            o?.conformidade === "a_verificar"
              ? o.conformidade
              : ("a_verificar" as const),
        };
      })
    : [];

  return {
    ...cot,
    disputaId: String(cot.disputaId || disputaIdFallback || ""),
    ofertas: ofertasSeguras,
    historico: Array.isArray(cot.historico) ? cot.historico.slice(0, 50) : [],
    atualizadoEm: cot.atualizadoEm || new Date().toISOString(),
  };
}

function gravarCacheLocalCotacoes(mapa: Record<string, CotacaoManualDisputa>): void {
  try {
    localStorage.setItem(COTACOES_MANUAIS_STORAGE_KEY, JSON.stringify(mapa));
  } catch {
    // ignora falha de quota
  }
}

function lerMarcadoresMigracao(): Record<string, string> {
  try {
    const raw = localStorage.getItem(COTACOES_MANUAIS_MIGRADAS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function gravarMarcadoresMigracao(marcadores: Record<string, string>): void {
  try {
    localStorage.setItem(COTACOES_MANUAIS_MIGRADAS_KEY, JSON.stringify(marcadores));
  } catch {
    // ignora falha de quota
  }
}

export function carregarTodasCotacoesManuais(): Record<string, CotacaoManualDisputa> {
  try {
    const raw = localStorage.getItem(COTACOES_MANUAIS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const higienizado: Record<string, CotacaoManualDisputa> = {};
    for (const [id, cot] of Object.entries(parsed as Record<string, CotacaoManualDisputa>)) {
      if (!cot || typeof cot !== "object") continue;
      higienizado[id] = higienizarCotacaoManual(cot, id);
    }
    return higienizado;
  } catch {
    return {};
  }
}

export function carregarCotacaoManual(disputaId: string): CotacaoManualDisputa | null {
  const todas = carregarTodasCotacoesManuais();
  return todas[disputaId] || null;
}

export function salvarCotacaoManual(
  cotacao: CotacaoManualDisputa
): Record<string, CotacaoManualDisputa> {
  const todas = carregarTodasCotacoesManuais();
  const atualizada = higienizarCotacaoManual({
    ...cotacao,
    atualizadoEm: cotacao.atualizadoEm || new Date().toISOString(),
  });
  const proximo = { ...todas, [atualizada.disputaId]: atualizada };
  gravarCacheLocalCotacoes(proximo);
  notificarAtualizacaoCotacoes();
  return proximo;
}

export async function salvarCotacaoManualNoServidor(
  cotacao: CotacaoManualDisputa,
  cotacaoAnterior?: CotacaoManualDisputa | null
): Promise<{
  ok: boolean;
  cotacaoSalva?: CotacaoManualDisputa;
  todas?: Record<string, CotacaoManualDisputa>;
  tableMissing?: boolean;
  error?: string;
}> {
  const higienizada = higienizarCotacaoManual(cotacao);

  const identity =
    typeof supabaseClient.getActiveUserIdentity === "function"
      ? await supabaseClient.getActiveUserIdentity().catch(() => null)
      : null;

  const diff = gerarResumoAuditoriaCotacao(cotacaoAnterior || null, higienizada);
  const evento: EventoAuditoriaCotacao = {
    id: gerarIdEventoAuditoria(),
    quando: new Date().toISOString(),
    usuarioEmail: identity?.email || higienizada.atualizadoPorEmail || "",
    usuarioNome: identity?.name || higienizada.atualizadoPorNome || "Usuário",
    acao: diff.acao,
    resumo: diff.resumo,
    detalhes: diff.detalhes,
  };

  const comAuditoria: CotacaoManualDisputa = {
    ...higienizada,
    atualizadoEm: evento.quando,
    atualizadoPorEmail: evento.usuarioEmail,
    atualizadoPorNome: evento.usuarioNome,
    historico: [evento, ...(higienizada.historico || [])].slice(0, 50),
  };

  const resumo = calcularResumoCotacaoManual(comAuditoria, 0);
  const resp = await supabaseClient.saveCotacaoManualToSupabase(
    comAuditoria.disputaId,
    comAuditoria,
    {
      totalItens: resumo.totalItens,
      totalOfertas: resumo.totalOfertas,
      custoTotalConfirmado: resumo.custoTotalConfirmadoGeral,
      valorEstimadoTotal: resumo.valorEstimadoTotalGeral,
    }
  );

  if (!resp?.ok) {
    return {
      ok: false,
      tableMissing: Boolean(resp?.tableMissing),
      error:
        resp?.error ||
        "Não foi possível confirmar o salvamento no servidor. Seus dados foram mantidos na tela.",
    };
  }

  const confirmada: CotacaoManualDisputa = {
    ...comAuditoria,
    atualizadoEm: resp.updatedAt || comAuditoria.atualizadoEm,
    atualizadoPorEmail: resp.userEmail ?? comAuditoria.atualizadoPorEmail,
    atualizadoPorNome: resp.userName ?? comAuditoria.atualizadoPorNome,
  };

  const todas = carregarTodasCotacoesManuais();
  const proximo = { ...todas, [confirmada.disputaId]: confirmada };
  gravarCacheLocalCotacoes(proximo);
  notificarAtualizacaoCotacoes();

  return { ok: true, cotacaoSalva: confirmada, todas: proximo };
}

export async function removerCotacaoManualNoServidor(disputaId: string): Promise<{
  ok: boolean;
  todas?: Record<string, CotacaoManualDisputa>;
  tableMissing?: boolean;
  error?: string;
}> {
  const resp = await supabaseClient.deleteCotacaoManualFromSupabase(disputaId);
  if (!resp?.ok) {
    return {
      ok: false,
      tableMissing: Boolean(resp?.tableMissing),
      error: resp?.error || "Não foi possível excluir a cotação no servidor.",
    };
  }

  const todas = carregarTodasCotacoesManuais();
  const proximo = { ...todas };
  delete proximo[disputaId];
  gravarCacheLocalCotacoes(proximo);
  notificarAtualizacaoCotacoes();
  return { ok: true, todas: proximo };
}

export async function sincronizarCotacoesManuaisComServidor(): Promise<{
  ok: boolean;
  cotacoes: Record<string, CotacaoManualDisputa>;
  migradas: number;
  tableMissing?: boolean;
  error?: string;
}> {
  const locais = carregarTodasCotacoesManuais();
  const resp = await supabaseClient.fetchCotacoesManuaisFromSupabase();
  if (!resp?.ok) {
    return {
      ok: false,
      cotacoes: locais,
      migradas: 0,
      tableMissing: Boolean(resp?.tableMissing),
      error: resp?.error,
    };
  }

  const servidorMap: Record<string, CotacaoManualDisputa> = {};
  for (const row of resp.rows || []) {
    if (!row?.disputaId || !row?.dados) continue;
    servidorMap[row.disputaId] = higienizarCotacaoManual(
      {
        ...(row.dados as CotacaoManualDisputa),
        disputaId: row.disputaId,
        atualizadoEm: row.updatedAt || row.dados.atualizadoEm || new Date().toISOString(),
        atualizadoPorEmail: row.updatedByEmail || row.dados.atualizadoPorEmail || "",
        atualizadoPorNome: row.updatedByName || row.dados.atualizadoPorNome || "",
      },
      row.disputaId
    );
  }

  const userId = String(resp.userId || "anon");
  const marcadores = lerMarcadoresMigracao();
  let migradas = 0;

  for (const [disputaId, cotLocal] of Object.entries(locais)) {
    if (!cotLocal || !Array.isArray(cotLocal.ofertas) || cotLocal.ofertas.length === 0) {
      continue;
    }
    const chaveMigracao = `${userId}::${disputaId}`;
    if (servidorMap[disputaId]) {
      if (!marcadores[chaveMigracao]) {
        marcadores[chaveMigracao] = new Date().toISOString();
      }
      continue;
    }
    if (marcadores[chaveMigracao]) {
      continue;
    }

    const eventoMigracao: EventoAuditoriaCotacao = {
      id: gerarIdEventoAuditoria(),
      quando: new Date().toISOString(),
      usuarioEmail: resp.userEmail || "",
      usuarioNome: resp.userName || "Sistema",
      acao: "migracao",
      resumo: `Migração automática do navegador para o servidor (${cotLocal.ofertas.length} ${
        cotLocal.ofertas.length === 1 ? "oferta" : "ofertas"
      })`,
    };
    const paraMigrar: CotacaoManualDisputa = {
      ...cotLocal,
      historico: [eventoMigracao, ...(cotLocal.historico || [])].slice(0, 50),
    };
    const resumo = calcularResumoCotacaoManual(paraMigrar, 0);
    const saved = await supabaseClient.saveCotacaoManualToSupabase(disputaId, paraMigrar, {
      totalItens: resumo.totalItens,
      totalOfertas: resumo.totalOfertas,
      custoTotalConfirmado: resumo.custoTotalConfirmadoGeral,
      valorEstimadoTotal: resumo.valorEstimadoTotalGeral,
    });
    if (saved?.ok) {
      migradas += 1;
      marcadores[chaveMigracao] = saved.updatedAt || new Date().toISOString();
      servidorMap[disputaId] = {
        ...paraMigrar,
        atualizadoEm: saved.updatedAt || paraMigrar.atualizadoEm,
        atualizadoPorEmail: saved.userEmail || resp.userEmail || "",
        atualizadoPorNome: saved.userName || resp.userName || "",
      };
    }
  }
  gravarMarcadoresMigracao(marcadores);

  gravarCacheLocalCotacoes(servidorMap);
  notificarAtualizacaoCotacoes();

  return { ok: true, cotacoes: servidorMap, migradas };
}

export function marcarProdutoVencedorCotacao(
  disputaId: string,
  ofertaId: string
): Record<string, CotacaoManualDisputa> {
  const todas = carregarTodasCotacoesManuais();
  const existente = todas[disputaId];
  if (!existente) return todas;
  const existeOferta = existente.ofertas.some((o) => o.id === ofertaId);
  if (!existeOferta) return todas;
  const atualizada: CotacaoManualDisputa = {
    ...existente,
    ofertaSelecionadaId: ofertaId,
  };
  const next = salvarCotacaoManual(atualizada);
  void salvarCotacaoManualNoServidor(atualizada, existente);
  return next;
}

export function removerCotacaoManual(disputaId: string): Record<string, CotacaoManualDisputa> {
  const todas = carregarTodasCotacoesManuais();
  if (!todas[disputaId]) return todas;
  const proximo = { ...todas };
  delete proximo[disputaId];
  gravarCacheLocalCotacoes(proximo);
  notificarAtualizacaoCotacoes();
  return proximo;
}
