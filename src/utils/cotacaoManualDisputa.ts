import type { DisputaRow } from "../types";

export const COTACOES_MANUAIS_STORAGE_KEY = "aip_disputas_cotacoes_manuais_v1";
export const COTACOES_MANUAIS_EVENT = "aip_cotacoes_manuais_updated";

export type ModoImpostoCotacaoManual = "valor" | "percentual";
export type OrigemColetaProduto = "direta" | "fallback_web" | "manual";

export interface OfertaCotacaoManual {
  id: string;
  produto: string;
  descricao?: string;
  imagemUrl?: string;
  fornecedor: string;
  link: string;
  precoUnitario: number;
  /** Mantido para compatibilidade; no comparativo Excel usa quantidadeGlobal da disputa quando definida. */
  quantidade: number;
  frete: number;
  freteGratis?: boolean;
  /** Modo de imposto individual desta oferta ("valor" em R$ ou "percentual" em %). */
  modoImposto?: ModoImpostoCotacaoManual;
  /** Valor total do imposto (R$) individual desta oferta quando modoImposto === "valor". */
  impostoValor?: number;
  /** Alíquota de imposto (%) individual desta oferta quando modoImposto === "percentual". */
  impostoPercentual?: number;
  /** Valor unitário pago pelo órgão (R$) individual desta linha; se undefined, herda valorVendaReferencia da cotação. */
  valorOrgao?: number;
  /** Modo do lucro desejado individual desta oferta ("percentual" sobre o lance ou "valor" unitário em R$). */
  modoLucroDesejado?: ModoImpostoCotacaoManual;
  /** Lucro desejado em % sobre o lance (margem real por dentro). Inicia em 0%. */
  lucroDesejadoPercentual?: number;
  /** Lucro desejado unitário em reais (R$). */
  lucroDesejadoValor?: number;
  avaliacao?: number;
  totalAvaliacoes?: number;
  origemColeta?: OrigemColetaProduto;
  observacao?: string;
}

export interface CotacaoManualDisputa {
  disputaId: string;
  ofertas: OfertaCotacaoManual[];
  /** ID do produto marcado pelo usuário como Vencedor entre as cotações. */
  ofertaSelecionadaId: string | null;
  /** Valor unitário pago pelo órgão padrão da disputa (opcional; 0 quando não informado). */
  valorVendaReferencia: number;
  /** Quantidade compartilhada de produtos para todas as cotações desta disputa. */
  quantidadeGlobal?: number;
  modoImposto: ModoImpostoCotacaoManual;
  impostoValorTotal: number;
  impostoPercentual: number;
  ufImpostoSugestao?: string;
  custosExtras: number;
  margemMinimaAlvo: number;
  observacoesGerais?: string;
  atualizadoEm: string;
}

export interface MetricasOfertaExcel {
  quantidade: number;
  precoUnitario: number;
  subtotalProdutos: number;
  /** Frete total do pedido (R$). */
  frete: number;
  /** Frete rateado por unidade (frete / quantidade). */
  freteUnitario: number;
  /** Custos extras totais do pedido (R$). */
  custosExtras: number;
  /** Custos extras rateados por unidade (custosExtras / quantidade). */
  custosExtrasUnitario: number;
  /** Custo base total sem imposto (subtotalProdutos + frete + custosExtras). */
  custoBaseSemImposto: number;
  /** Custo base unitário sem imposto (precoUnitario + freteUnitario + custosExtrasUnitario). */
  custoBaseSemImpostoUnitario: number;
  modoImposto: ModoImpostoCotacaoManual;
  /** Imposto total do pedido (R$). */
  valorImpostoTotal: number;
  /** Imposto unitário (R$/un) — em modo R$, é rateado pela quantidade; em modo %, incide sobre o valor unitário. */
  valorImpostoUnitario: number;
  aliquotaImpostoEfetiva: number;
  /** Custo total do lote (custoUnitario * quantidade). */
  custoTotal: number;
  /** Custo unitário total (custoBaseSemImpostoUnitario + valorImpostoUnitario). */
  custoUnitario: number;
  /** Alias unitário de valorOrgaoUnitario (para a célula Valor Órgão na planilha). */
  valorOrgao: number;
  /** Valor unitário pago pelo órgão (R$/un). */
  valorOrgaoUnitario: number;
  /** Valor total pago pelo órgão no lote (valorOrgaoUnitario * quantidade). */
  valorOrgaoTotal: number;
  temValorOrgao: boolean;
  modoLucroDesejado: ModoImpostoCotacaoManual;
  lucroDesejadoPercentual: number;
  /** Lucro desejado unitário em R$ (quando modoLucroDesejado === "valor"). */
  lucroDesejadoValor: number;
  /** Lucro unitário embutido no Lance Limite unitário. */
  lucroNoLanceLimiteUnitario: number;
  /** Lucro total embutido no Lance Limite do lote. */
  lucroNoLanceLimite: number;
  temLucroCalculavel: boolean;
  /** Lucro líquido unitário (valorOrgaoUnitario - custoUnitario). */
  lucroLiquidoUnitario: number;
  /** Lucro líquido total do lote (valorOrgaoTotal - custoTotal). */
  lucroLiquido: number;
  margemLiquidaPercentual: number;
  /** Preço piso unitário (0% de lucro). */
  precoPisoUnitario: number;
  /** Preço piso total do lote (precoPisoUnitario * quantidade). */
  precoPisoSugerido: number;
  /** Lance alvo total do lote (igual a lanceLimite). */
  lanceAlvoSugerido: number;
  /** Lance limite unitário pela margem real "por dentro". */
  lanceLimiteUnitario: number;
  /** Lance limite total do lote (lanceLimiteUnitario * quantidade). */
  lanceLimite: number;
  lanceLimiteInviavel: boolean;
  lanceLimiteAcimaOrgao: boolean;
  /** Folga unitária até o teto do órgão (valorOrgaoUnitario - lanceLimiteUnitario). */
  folgaLanceUnitaria: number;
  /** Folga total do lote até o teto do órgão (valorOrgaoTotal - lanceLimite). */
  folgaLance: number;
  statusMargem: "saudavel" | "atencao" | "prejuizo" | "sem_receita";
}

export interface ResumoCotacaoManual {
  temOferta: boolean;
  ofertaPrincipal: OfertaCotacaoManual | null;
  vencedorExplicitamenteMarcado: boolean;
  totalOfertas: number;
  quantidadeGlobal: number;
  /** Valor unitário pago pelo órgão na oferta principal. */
  valorOrgaoUnitario: number;
  /** Receita total do lote (valorOrgaoUnitario * quantidade). */
  receitaReferencia: number;
  custoProdutos: number;
  custoFrete: number;
  custosExtras: number;
  valorImpostoTotal: number;
  valorImpostoUnitario: number;
  aliquotaImpostoEfetiva: number;
  /** Custo unitário total da oferta principal. */
  custoUnitarioOperacao: number;
  /** Custo total do lote da oferta principal. */
  custoTotalOperacao: number;
  /** Lucro líquido unitário da oferta principal. */
  lucroLiquidoUnitario: number;
  /** Lucro líquido total do lote da oferta principal. */
  lucroLiquido: number;
  margemLiquidaPercentual: number;
  /** Piso unitário (0% lucro). */
  precoPisoUnitario: number;
  /** Piso total do lote. */
  precoPisoSugerido: number;
  /** Lance alvo total do lote. */
  lanceAlvoSugerido: number;
  /** Lance limite unitário (margem real por dentro). */
  lanceLimiteUnitario: number;
  /** Lance limite total do lote. */
  lanceLimite: number;
  lanceLimiteInviavel: boolean;
  lanceLimiteAcimaOrgao: boolean;
  /** Folga unitária até o teto do órgão. */
  folgaLanceUnitaria: number;
  /** Folga total do lote até o teto do órgão. */
  folgaLance: number;
  statusMargem: "saudavel" | "atencao" | "prejuizo" | "sem_receita";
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

/**
 * Converte entradas digitadas pelo usuário (ex: "1.250,50", "R$ 89,90", "1250.50") em número seguro >= 0.
 */
export function parseNumeroMonetario(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw >= 0 ? raw : 0;
  }
  const limpo = String(raw || "")
    .replace(/R\$/gi, "")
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

/**
 * Valida e normaliza URLs permitindo exclusivamente protocolos seguros (http/https).
 */
export function normalizarLinkSeguro(raw: string): { valido: boolean; url: string; erro?: string } {
  const texto = String(raw || "").trim();
  if (!texto) return { valido: true, url: "" };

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
    if (host.includes("amazon.")) return "Amazon";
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

export function criarCotacaoManualInicial(
  disputa: Pick<DisputaRow, "id"> & { valorEstimadoItem?: number; quantidade?: number }
): CotacaoManualDisputa {
  return {
    disputaId: disputa.id,
    ofertas: [],
    ofertaSelecionadaId: null,
    // Valor unitário pago pelo órgão é opcional e fica restrito à planilha Excel (começa em branco)
    valorVendaReferencia: 0,
    quantidadeGlobal: Math.max(1, Math.round(Number(disputa.quantidade) || 1)),
    modoImposto: "valor",
    impostoValorTotal: 0,
    impostoPercentual: 0,
    ufImpostoSugestao: "",
    custosExtras: 0,
    // Lucro desejado inicia em 0% (só entra na conta quando o usuário digitar)
    margemMinimaAlvo: 0,
    observacoesGerais: "",
    atualizadoEm: new Date().toISOString(),
  };
}

export function resolverQuantidadeCotacao(
  cotacao: Pick<CotacaoManualDisputa, "quantidadeGlobal">,
  oferta?: Pick<OfertaCotacaoManual, "quantidade"> | null
): number {
  const qGlobal = Number(cotacao.quantidadeGlobal);
  if (Number.isFinite(qGlobal) && qGlobal >= 1) return Math.round(qGlobal);
  const qOferta = Number(oferta?.quantidade);
  if (Number.isFinite(qOferta) && qOferta >= 1) return Math.round(qOferta);
  return 1;
}

export function calcularSubtotalOferta(
  oferta: OfertaCotacaoManual,
  quantidadeOverride?: number
): number {
  const preco = Math.max(0, Number(oferta.precoUnitario) || 0);
  const qtd = Math.max(1, Math.round(Number(quantidadeOverride ?? oferta.quantidade) || 1));
  const frete = Math.max(0, Number(oferta.frete) || 0);
  return round2(preco * qtd + frete);
}

/**
 * Fórmula estilo planilha Excel para uma linha/produto individual:
 * - Base principal UNITÁRIA (Unitário, Valor Órgão, Lucro Líquido e Lance limite por unidade),
 *   exibindo o espelho do lote (x quantidade) em paralelo.
 * - Frete (R$) e Imposto em R$ são do pedido inteiro e rateados automaticamente pela quantidade.
 * - Imposto em % incide sobre o valor unitário (Valor Órgão unitário ou Preço unitário).
 * - Lucro Desejado inicia em 0% e usa margem real "por dentro" sobre o valor do lance unitário.
 */
export function calcularMetricasOfertaExcel(
  oferta: OfertaCotacaoManual,
  cotacao: CotacaoManualDisputa,
  fallbackReceitaTotal = 0
): MetricasOfertaExcel {
  const quantidade = resolverQuantidadeCotacao(cotacao, oferta);
  const precoUnitario = round2(Math.max(0, Number(oferta.precoUnitario) || 0));
  const subtotalProdutos = round2(precoUnitario * quantidade);

  // Frete e custos extras são informados para o pedido inteiro e rateados pela quantidade
  const frete = round2(Math.max(0, Number(oferta.frete) || 0));
  const freteUnExato = frete / quantidade;
  const freteUnitario = round2(freteUnExato);

  const custosExtras = round2(Math.max(0, Number(cotacao.custosExtras) || 0));
  const custosExtrasUnExato = custosExtras / quantidade;
  const custosExtrasUnitario = round2(custosExtrasUnExato);

  const margemPadraoCotacao = Math.min(94, Math.max(0, Number(cotacao.margemMinimaAlvo) || 0));

  // Valor do órgão na planilha é unitário; se vier fallbackReceitaTotal (ex.: valor estimado total do item), converte para unitário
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
    const baseUnitaria = temValorOrgao ? valorOrgaoUnitario : precoUnitario;
    valorImpostoUnExato = (baseUnitaria * aliq) / 100;
    valorImpostoUnitario = round2(valorImpostoUnExato);
    valorImpostoTotal = round2(valorImpostoUnExato * quantidade);
  } else {
    // Imposto em R$ representa o imposto do pedido inteiro -> rateado pela quantidade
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

  const custoBaseSemImpostoUnExato = precoUnitario + freteUnExato + custosExtrasUnExato;
  const custoBaseSemImpostoUnitario = round2(custoBaseSemImpostoUnExato);
  const custoBaseSemImposto = round2(subtotalProdutos + frete + custosExtras);

  const custoUnitarioExato = custoBaseSemImpostoUnExato + valorImpostoUnExato;
  const custoUnitario = round2(custoUnitarioExato);
  const custoTotal = round2(custoBaseSemImposto + valorImpostoTotal);

  const temLucroCalculavel = temValorOrgao && custoUnitario > 0;
  const lucroLiquidoUnitario = temLucroCalculavel
    ? round2(valorOrgaoUnitario - custoUnitarioExato)
    : 0;
  const lucroLiquido = temLucroCalculavel ? round2(valorOrgaoTotal - custoTotal) : 0;
  const margemLiquidaPercentual = temLucroCalculavel
    ? round2((lucroLiquidoUnitario / valorOrgaoUnitario) * 100)
    : 0;

  // Cálculo do Piso unitário (0% lucro) e do Lance Limite unitário (margem real por dentro)
  let precoPisoUnitario = 0;
  let lanceLimiteUnitario = 0;
  let lanceLimiteInviavel = false;
  let lucroNoLanceLimiteUnitario = 0;

  const temBaseParaLance =
    custoBaseSemImpostoUnExato > 0 ||
    (modoImposto === "valor" && valorImpostoUnExato > 0) ||
    (modoLucroDesejado === "valor" && lucroDesejadoValor > 0);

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
    !lanceLimiteInviavel &&
    lanceLimiteUnitario > 0 &&
    lanceLimiteUnitario > valorOrgaoUnitario;

  const folgaLanceUnitaria =
    temValorOrgao && !lanceLimiteInviavel && lanceLimiteUnitario > 0
      ? round2(valorOrgaoUnitario - lanceLimiteUnitario)
      : 0;
  const folgaLance =
    temValorOrgao && !lanceLimiteInviavel && lanceLimite > 0
      ? round2(valorOrgaoTotal - lanceLimite)
      : 0;

  let statusMargem: MetricasOfertaExcel["statusMargem"] = "sem_receita";
  if (temLucroCalculavel) {
    if (lucroLiquidoUnitario < 0) {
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
    statusMargem,
  };
}

/**
 * Calcula o resumo consolidado da disputa com base no produto Vencedor (ou no de menor custo total).
 */
export function calcularResumoCotacaoManual(
  cotacao: CotacaoManualDisputa,
  fallbackReceitaTotal = 0
): ResumoCotacaoManual {
  const ofertas = Array.isArray(cotacao.ofertas) ? cotacao.ofertas : [];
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
      ofertaPrincipal =
        [...ofertas].sort(
          (a, b) =>
            calcularMetricasOfertaExcel(a, cotacao, fallbackReceitaTotal).custoUnitario -
            calcularMetricasOfertaExcel(b, cotacao, fallbackReceitaTotal).custoUnitario
        )[0] || null;
    }
  }

  if (!ofertaPrincipal) {
    return {
      temOferta: false,
      ofertaPrincipal: null,
      vencedorExplicitamenteMarcado: false,
      totalOfertas: 0,
      quantidadeGlobal,
      valorOrgaoUnitario: valorOrgaoUnitarioBase,
      receitaReferencia,
      custoProdutos: 0,
      custoFrete: 0,
      custosExtras: round2(Math.max(0, Number(cotacao.custosExtras) || 0)),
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
    };
  }

  const m = calcularMetricasOfertaExcel(ofertaPrincipal, cotacao, fallbackReceitaTotal);
  return {
    temOferta: true,
    ofertaPrincipal,
    vencedorExplicitamenteMarcado,
    totalOfertas: ofertas.length,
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
  };
}

/**
 * Chama o servidor para extrair automaticamente imagem principal, título, preço, descrição e loja do link.
 */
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

    return {
      ok: true,
      parcial: Boolean(json.parcial),
      aviso: typeof json.aviso === "string" ? json.aviso : undefined,
      dados: {
        titulo: String(json.dados.titulo || "").trim(),
        descricao: String(json.dados.descricao || "").trim(),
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
    // Fallback local limpo se o servidor estiver offline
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

export function carregarTodasCotacoesManuais(): Record<string, CotacaoManualDisputa> {
  try {
    const raw = localStorage.getItem(COTACOES_MANUAIS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const higienizado: Record<string, CotacaoManualDisputa> = {};
    for (const [id, cot] of Object.entries(parsed as Record<string, CotacaoManualDisputa>)) {
      if (!cot || typeof cot !== "object") continue;
      const ofertasSeguras = Array.isArray(cot.ofertas)
        ? cot.ofertas.map((o) => {
            const linkCheck = normalizarLinkSeguro(o?.link || "");
            const imgCheck = normalizarLinkSeguro(o?.imagemUrl || "");
            return {
              ...o,
              link: linkCheck.valido ? linkCheck.url : "",
              imagemUrl: imgCheck.valido ? imgCheck.url : "",
            };
          })
        : [];
      higienizado[id] = { ...cot, ofertas: ofertasSeguras };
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
  const atualizada: CotacaoManualDisputa = {
    ...cotacao,
    atualizadoEm: new Date().toISOString(),
  };
  const proximo = { ...todas, [cotacao.disputaId]: atualizada };
  try {
    localStorage.setItem(COTACOES_MANUAIS_STORAGE_KEY, JSON.stringify(proximo));
  } catch {
    // ignora falha de quota
  }
  notificarAtualizacaoCotacoes();
  return proximo;
}

/**
 * Marca ou alterna diretamente qual produto é o Vencedor de uma disputa (usado no Calendário, Kanban ou Popup).
 */
export function marcarProdutoVencedorCotacao(
  disputaId: string,
  ofertaId: string
): Record<string, CotacaoManualDisputa> {
  const todas = carregarTodasCotacoesManuais();
  const existente = todas[disputaId];
  if (!existente) return todas;
  const existeOferta = existente.ofertas.some((o) => o.id === ofertaId);
  if (!existeOferta) return todas;
  return salvarCotacaoManual({
    ...existente,
    ofertaSelecionadaId: ofertaId,
  });
}

export function removerCotacaoManual(disputaId: string): Record<string, CotacaoManualDisputa> {
  const todas = carregarTodasCotacoesManuais();
  if (!todas[disputaId]) return todas;
  const proximo = { ...todas };
  delete proximo[disputaId];
  try {
    localStorage.setItem(COTACOES_MANUAIS_STORAGE_KEY, JSON.stringify(proximo));
  } catch {
    // ignora falha de quota
  }
  notificarAtualizacaoCotacoes();
  return proximo;
}
