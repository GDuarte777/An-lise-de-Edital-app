// Motor Tributário Estadual e Multi-Regime (Brasil — 27 UFs)
// Calcula ICMS interno/interestadual, DIFAL (EC 87/2015), tributos federais/municipais
// e margem líquida de licitações públicas conforme a configuração fiscal de cada empresa.

export type RegimeTributario =
  | "simples_nacional"
  | "lucro_presumido"
  | "lucro_real"
  | "mei"
  | "personalizado";

export interface ConfiguracaoFiscalEmpresa {
  /** UF opcional da empresa. Quando vazio (""), usa diretamente o estado (UF) da disputa. */
  ufOrigem: string;
  regimeTributario: RegimeTributario;
  /** Modo simplificado (padrão do Piloto Automático): imposto automático pelo estado da disputa com 1 campo único opcional + trava de lucro mínimo. */
  modoSimplificado?: boolean;
  /** Margem líquida mínima exigida pelo usuário em % (ex.: 15%). Disputas abaixo disso não são agendadas. */
  margemLucroMinimaPercentual?: number;
  /** Campo único opcional de imposto (%). Quando null/undefined, calcula automaticamente pelo estado (UF) da disputa. */
  aliquotaImpostoManualUnico?: number | null;
  /** Ativa o cálculo automático de ICMS interestadual + DIFAL conforme a UF do órgão licitante. */
  calcularIcmsDifalPorEstado: boolean;
  /** Quando true (Simples Nacional / MEI), aplica apenas o DAS sem somar DIFAL extra; quando false, soma DIFAL em vendas interestaduais. */
  isentoDifalSimples: boolean;
  /** Alíquota principal do DAS (Simples Nacional ou taxa efetiva MEI) em %. */
  aliquotaDas: number;
  /** Alíquota padrão de ICMS caso o cálculo automático por UF esteja desativado (ou ajuste manual). */
  aliquotaIcmsManual: number;
  /** Crédito médio de ICMS na compra do fornecedor (usado no Lucro Real/Presumido se desejar abater parcialmente). */
  percentualCreditoIcmsCompra: number;
  /** PIS + COFINS (ex.: 3.65% Lucro Presumido; 9.25% Lucro Real bruto ou taxa líquida efetiva). */
  aliquotaPisCofins: number;
  /** IRPJ + CSLL efetivo sobre faturamento (ex.: 2.28% comércio Lucro Presumido; 4.8% serviços). */
  aliquotaIrpjCsll: number;
  /** ISS (quando o objeto envolver prestação de serviço, ex.: 2% a 5%). */
  aliquotaIss: number;
  /** Alíquota extra opcional configurada pelo usuário (ex.: IPI, taxa de plataforma, fundo de combate à pobreza). */
  aliquotaOutrosImpostos: number;
  /** Percentual estimado de frete + logística + despesas operacionais sobre o custo/venda. */
  percentualFreteDespesas: number;
}

export interface ResultadoCalculoFiscal {
  ufOrigem: string;
  ufDestino: string;
  operacaoInterestadual: boolean;
  regimeTributario: RegimeTributario;
  regimeLabel: string;
  impostoAutomatico: boolean;
  icmsInternoDestino: number;
  icmsInterestadual: number;
  aliquotaIcmsEfetivo: number;
  aliquotaDifal: number;
  aliquotaDas: number;
  aliquotaPisCofins: number;
  aliquotaIrpjCsll: number;
  aliquotaIss: number;
  aliquotaOutrosImpostos: number;
  aliquotaTotalImpostos: number;
  valorImpostosTotal: number;
  valorFreteDespesasTotal: number;
  custoProdutosTotal: number;
  custoTotalOperacao: number;
  receitaEstimadaTotal: number;
  lucroLiquidoTotal: number;
  margemLiquidaPercentual: number;
  margemLucroMinimaExigida: number;
  atingiuMargemMinima: boolean;
  margemPositiva: boolean;
  nossoValorAlvoTotal: number;
  valorMinimoPisoTotal: number;
  resumoFiscalCurto: string;
  detalhamentoTributos: Array<{ nome: string; aliquota: number; valor: number }>;
}

/** Alíquotas modais internas de ICMS por UF (referência tributária 2025/2026). */
export const ALIQUOTA_ICMS_INTERNA_UF: Record<string, number> = {
  AC: 19.0,
  AL: 19.0,
  AM: 20.0,
  AP: 18.0,
  BA: 20.5,
  CE: 20.0,
  DF: 20.0,
  ES: 17.0,
  GO: 19.0,
  MA: 23.0,
  MG: 18.0,
  MS: 17.0,
  MT: 17.0,
  PA: 19.0,
  PB: 20.0,
  PE: 20.5,
  PI: 22.5,
  PR: 19.5,
  RJ: 22.0,
  RN: 20.0,
  RO: 19.5,
  RR: 20.0,
  RS: 17.0,
  SC: 17.0,
  SE: 19.0,
  SP: 18.0,
  TO: 20.0,
};

/** Regiões Sul e Sudeste (exceto ES) sujeitas à alíquota interestadual de 7% para N/NE/CO/ES (Res. Senado 22/1989). */
const UFS_ORIGEM_SUL_SUDESTE_7 = new Set(["SP", "RJ", "MG", "PR", "SC", "RS"]);
const UFS_DESTINO_N_NE_CO_ES = new Set([
  "AC", "AL", "AM", "AP", "BA", "CE", "DF", "ES", "GO", "MA",
  "MS", "MT", "PA", "PB", "PE", "PI", "RN", "RO", "RR", "SE", "TO",
]);

export const REGIMES_TRIBUTARIOS_INFO: Record<
  RegimeTributario,
  {
    label: string;
    descricao: string;
    defaults: Omit<ConfiguracaoFiscalEmpresa, "ufOrigem" | "regimeTributario">;
  }
> = {
  simples_nacional: {
    label: "Simples Nacional",
    descricao: "Guia única DAS (Anexos I a V). Permite optar por aplicar ou dispensar DIFAL interestadual.",
    defaults: {
      calcularIcmsDifalPorEstado: true,
      isentoDifalSimples: true,
      aliquotaDas: 6.0,
      aliquotaIcmsManual: 0,
      percentualCreditoIcmsCompra: 0,
      aliquotaPisCofins: 0,
      aliquotaIrpjCsll: 0,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: 0,
      percentualFreteDespesas: 5.0,
    },
  },
  lucro_presumido: {
    label: "Lucro Presumido",
    descricao: "ICMS estadual + DIFAL (vendas a órgãos de outra UF) + PIS/COFINS cumulativo (3,65%) + IRPJ/CSLL.",
    defaults: {
      calcularIcmsDifalPorEstado: true,
      isentoDifalSimples: false,
      aliquotaDas: 0,
      aliquotaIcmsManual: 18.0,
      percentualCreditoIcmsCompra: 7.0,
      aliquotaPisCofins: 3.65,
      aliquotaIrpjCsll: 2.28,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: 0,
      percentualFreteDespesas: 5.0,
    },
  },
  lucro_real: {
    label: "Lucro Real",
    descricao: "ICMS/DIFAL com aproveitamento de crédito na compra + PIS/COFINS não cumulativo + IRPJ/CSLL.",
    defaults: {
      calcularIcmsDifalPorEstado: true,
      isentoDifalSimples: false,
      aliquotaDas: 0,
      aliquotaIcmsManual: 18.0,
      percentualCreditoIcmsCompra: 12.0,
      aliquotaPisCofins: 4.5,
      aliquotaIrpjCsll: 3.0,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: 0,
      percentualFreteDespesas: 5.0,
    },
  },
  mei: {
    label: "MEI (Microempreendedor Individual)",
    descricao: "Tributação simplificada com DAS fixo mensal (taxa efetiva reduzida) e opção de DIFAL/outros.",
    defaults: {
      calcularIcmsDifalPorEstado: true,
      isentoDifalSimples: true,
      aliquotaDas: 1.5,
      aliquotaIcmsManual: 0,
      percentualCreditoIcmsCompra: 0,
      aliquotaPisCofins: 0,
      aliquotaIrpjCsll: 0,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: 0,
      percentualFreteDespesas: 5.0,
    },
  },
  personalizado: {
    label: "Personalizado (Livre)",
    descricao: "Defina livremente todas as alíquotas e tipos de impostos conforme sua contabilidade.",
    defaults: {
      calcularIcmsDifalPorEstado: true,
      isentoDifalSimples: false,
      aliquotaDas: 0,
      aliquotaIcmsManual: 12.0,
      percentualCreditoIcmsCompra: 0,
      aliquotaPisCofins: 3.65,
      aliquotaIrpjCsll: 2.28,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: 0,
      percentualFreteDespesas: 5.0,
    },
  },
};

export function criarConfiguracaoFiscalPadrao(
  regime: RegimeTributario = "simples_nacional",
  ufOrigem = "SP"
): ConfiguracaoFiscalEmpresa {
  const uf = normalizarUf(ufOrigem) || "SP";
  return {
    ufOrigem: uf,
    regimeTributario: regime,
    modoSimplificado: false,
    margemLucroMinimaPercentual: 0,
    aliquotaImpostoManualUnico: null,
    ...REGIMES_TRIBUTARIOS_INFO[regime].defaults,
  };
}

/**
 * Configuração enxuta para o Piloto Automático IA:
 * - Imposto automático pelo estado (UF) da disputa (com 1 campo único opcional para sobrescrever)
 * - UF da empresa opcional ("" = usa somente o estado da disputa)
 * - Lucro mínimo exigido (%) para aprovar e agendar no Calendário
 */
export function criarConfiguracaoFiscalSimplificada(
  margemLucroMinimaPercentual = 15,
  aliquotaImpostoManualUnico: number | null = null,
  ufOrigem = ""
): ConfiguracaoFiscalEmpresa {
  return {
    ufOrigem: normalizarUf(ufOrigem),
    regimeTributario: "personalizado",
    modoSimplificado: true,
    margemLucroMinimaPercentual: clampPercent(margemLucroMinimaPercentual),
    aliquotaImpostoManualUnico:
      aliquotaImpostoManualUnico === null || aliquotaImpostoManualUnico === undefined
        ? null
        : clampPercent(aliquotaImpostoManualUnico),
    calcularIcmsDifalPorEstado: true,
    isentoDifalSimples: false,
    aliquotaDas: 0,
    aliquotaIcmsManual: 0,
    percentualCreditoIcmsCompra: 0,
    aliquotaPisCofins: 0,
    aliquotaIrpjCsll: 0,
    aliquotaIss: 0,
    aliquotaOutrosImpostos: 0,
    percentualFreteDespesas: 0,
  };
}

export function normalizarUf(uf?: string | null): string {
  const clean = String(uf || "").trim().toUpperCase();
  if (clean.length === 2 && ALIQUOTA_ICMS_INTERNA_UF[clean] !== undefined) {
    return clean;
  }
  return "";
}

/** Retorna a alíquota interestadual oficial de ICMS entre UF de origem e UF de destino. */
export function obterAliquotaIcmsInterestadual(ufOrigem: string, ufDestino: string): number {
  const orig = normalizarUf(ufOrigem) || "SP";
  const dest = normalizarUf(ufDestino) || orig;
  if (orig === dest) {
    return ALIQUOTA_ICMS_INTERNA_UF[dest] ?? 18.0;
  }
  if (UFS_ORIGEM_SUL_SUDESTE_7.has(orig) && UFS_DESTINO_N_NE_CO_ES.has(dest)) {
    return 7.0;
  }
  return 12.0;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function clampPercent(n: number): number {
  if (!Number.isFinite(n) || n < 0) return 0;
  if (n > 90) return 90;
  return n;
}

export interface EntradaCalculoFinanceiro {
  receitaEstimadaTotal: number;
  custoProdutosTotal: number;
  ufDestino?: string | null;
  configFiscal: ConfiguracaoFiscalEmpresa;
  /** Percentual total de frete + custos operacionais calculado dinamicamente (sobre o custo dos produtos). */
  percentualFreteLogisticaOverride?: number;
}

/**
 * Calcula tributos incidentes (modo automático por estado da disputa com campo único opcional,
 * ou modo detalhado por regime) e verifica se a disputa atinge a margem mínima de lucro.
 */
export function calcularImpostosEMargemDisputa(
  entrada: EntradaCalculoFinanceiro
): ResultadoCalculoFiscal {
  const receita = Math.max(0, Number(entrada.receitaEstimadaTotal) || 0);
  const custoProdutos = Math.max(0, Number(entrada.custoProdutosTotal) || 0);
  const cfg = entrada.configFiscal;
  const ufOrigemInformada = normalizarUf(cfg.ufOrigem);
  const ufDestino = normalizarUf(entrada.ufDestino) || ufOrigemInformada || "SP";
  const ufOrigem = ufOrigemInformada || ufDestino;
  const operacaoInterestadual = Boolean(ufOrigemInformada && ufOrigemInformada !== ufDestino);
  const margemLucroMinimaExigida = round2(clampPercent(cfg.margemLucroMinimaPercentual ?? 0));

  const icmsInternoDestino = ALIQUOTA_ICMS_INTERNA_UF[ufDestino] ?? 18.0;
  const icmsInterestadual = obterAliquotaIcmsInterestadual(ufOrigem, ufDestino);

  // ── MODO SIMPLIFICADO (Piloto Automático IA): 1 campo opcional + automático pelo estado da disputa ──
  if (cfg.modoSimplificado) {
    const temManual =
      typeof cfg.aliquotaImpostoManualUnico === "number" &&
      Number.isFinite(cfg.aliquotaImpostoManualUnico);

    let aliquotaTotalImpostos = 0;
    let aliquotaIcmsEfetivo = 0;
    let aliquotaDifal = 0;
    const detalhamentoTributos: Array<{ nome: string; aliquota: number; valor: number }> = [];

    if (temManual) {
      aliquotaTotalImpostos = round2(clampPercent(cfg.aliquotaImpostoManualUnico!));
      if (aliquotaTotalImpostos > 0) {
        detalhamentoTributos.push({
          nome: `Imposto informado (${ufDestino})`,
          aliquota: aliquotaTotalImpostos,
          valor: round2((receita * aliquotaTotalImpostos) / 100),
        });
      }
    } else if (operacaoInterestadual) {
      aliquotaIcmsEfetivo = round2(icmsInterestadual);
      aliquotaDifal = round2(Math.max(0, icmsInternoDestino - icmsInterestadual));
      aliquotaTotalImpostos = round2(aliquotaIcmsEfetivo + aliquotaDifal);
      detalhamentoTributos.push({
        nome: `ICMS Interestadual (${ufOrigem} → ${ufDestino})`,
        aliquota: aliquotaIcmsEfetivo,
        valor: round2((receita * aliquotaIcmsEfetivo) / 100),
      });
      if (aliquotaDifal > 0) {
        detalhamentoTributos.push({
          nome: `DIFAL Destino (${ufDestino})`,
          aliquota: aliquotaDifal,
          valor: round2((receita * aliquotaDifal) / 100),
        });
      }
    } else {
      aliquotaIcmsEfetivo = round2(icmsInternoDestino);
      aliquotaDifal = 0;
      aliquotaTotalImpostos = round2(icmsInternoDestino);
      detalhamentoTributos.push({
        nome: `Imposto Estadual (${ufDestino})`,
        aliquota: aliquotaIcmsEfetivo,
        valor: round2((receita * aliquotaIcmsEfetivo) / 100),
      });
    }

    const valorImpostosTotal = round2((receita * aliquotaTotalImpostos) / 100);
    const pctFrete =
      typeof entrada.percentualFreteLogisticaOverride === "number" &&
      Number.isFinite(entrada.percentualFreteLogisticaOverride)
        ? clampPercent(entrada.percentualFreteLogisticaOverride)
        : clampPercent(cfg.percentualFreteDespesas ?? 0);
    const valorFreteDespesasTotal = round2((custoProdutos * pctFrete) / 100);
    const custoTotalOperacao = round2(custoProdutos + valorFreteDespesasTotal + valorImpostosTotal);
    const lucroLiquidoTotal = round2(receita - custoTotalOperacao);
    const margemLiquidaPercentual = receita > 0 ? round2((lucroLiquidoTotal / receita) * 100) : 0;

    // Preço piso garante exatamente: custo + frete + imposto + margem mínima de lucro exigida (nunca abaixo!)
    const divisorPiso = Math.max(0.1, 1 - (aliquotaTotalImpostos + margemLucroMinimaExigida) / 100);
    const baseCustoDireto = custoProdutos + valorFreteDespesasTotal;
    const valorMinimoPisoTotal = round2(baseCustoDireto / divisorPiso);
    const nossoValorAlvoTotal =
      receita > 0
        ? round2(
            receita >= valorMinimoPisoTotal
              ? Math.max(valorMinimoPisoTotal, Math.min(receita * 0.96, valorMinimoPisoTotal * 1.05))
              : valorMinimoPisoTotal
          )
        : valorMinimoPisoTotal;

    const margemPositiva = lucroLiquidoTotal > 0 && receita > 0 && custoProdutos > 0;
    const atingiuMargemMinima =
      margemPositiva && margemLiquidaPercentual + 1e-6 >= margemLucroMinimaExigida;

    const resumoFiscalCurto = temManual
      ? `Imposto fixo (${ufDestino}): ${aliquotaTotalImpostos.toFixed(1).replace(".", ",")}%`
      : operacaoInterestadual
      ? `Imposto automático (${ufOrigem}→${ufDestino}): ${aliquotaTotalImpostos.toFixed(1).replace(".", ",")}% (ICMS ${aliquotaIcmsEfetivo.toFixed(0)}% + DIFAL ${aliquotaDifal.toFixed(1).replace(".", ",")}%)`
      : `Imposto automático (${ufDestino}): ${aliquotaTotalImpostos.toFixed(1).replace(".", ",")}%`;

    return {
      ufOrigem,
      ufDestino,
      operacaoInterestadual,
      regimeTributario: cfg.regimeTributario,
      regimeLabel: temManual ? "Imposto fixo informado" : `Automático (${ufDestino})`,
      impostoAutomatico: !temManual,
      icmsInternoDestino,
      icmsInterestadual,
      aliquotaIcmsEfetivo,
      aliquotaDifal,
      aliquotaDas: 0,
      aliquotaPisCofins: 0,
      aliquotaIrpjCsll: 0,
      aliquotaIss: 0,
      aliquotaOutrosImpostos: temManual ? aliquotaTotalImpostos : 0,
      aliquotaTotalImpostos,
      valorImpostosTotal,
      valorFreteDespesasTotal,
      custoProdutosTotal: round2(custoProdutos),
      custoTotalOperacao,
      receitaEstimadaTotal: round2(receita),
      lucroLiquidoTotal,
      margemLiquidaPercentual,
      margemLucroMinimaExigida,
      atingiuMargemMinima,
      margemPositiva,
      nossoValorAlvoTotal,
      valorMinimoPisoTotal,
      resumoFiscalCurto,
      detalhamentoTributos,
    };
  }

  const regime = cfg.regimeTributario;
  const ehRegimeSimplificado = regime === "simples_nacional" || regime === "mei";

  let aliquotaDas = 0;
  let aliquotaIcmsEfetivo = 0;
  let aliquotaDifal = 0;
  let aliquotaPisCofins = 0;
  let aliquotaIrpjCsll = 0;
  let aliquotaIss = clampPercent(cfg.aliquotaIss);
  let aliquotaOutrosImpostos = clampPercent(cfg.aliquotaOutrosImpostos);

  if (ehRegimeSimplificado) {
    aliquotaDas = clampPercent(cfg.aliquotaDas);
    // No Simples/MEI o ICMS interno já está embutido no DAS; DIFAL só incide se o usuário desmarcar a isenção.
    if (operacaoInterestadual && cfg.calcularIcmsDifalPorEstado && !cfg.isentoDifalSimples) {
      aliquotaDifal = round2(Math.max(0, icmsInternoDestino - icmsInterestadual));
    }
    // Permite também tributos adicionais caso o usuário preencha manualmente
    aliquotaPisCofins = clampPercent(cfg.aliquotaPisCofins);
    aliquotaIrpjCsll = clampPercent(cfg.aliquotaIrpjCsll);
  } else {
    // Lucro Presumido, Lucro Real ou Personalizado
    aliquotaDas = clampPercent(cfg.aliquotaDas);
    aliquotaPisCofins = clampPercent(cfg.aliquotaPisCofins);
    aliquotaIrpjCsll = clampPercent(cfg.aliquotaIrpjCsll);

    if (cfg.calcularIcmsDifalPorEstado) {
      const creditoCompra = clampPercent(cfg.percentualCreditoIcmsCompra);
      if (operacaoInterestadual) {
        // Venda para órgão público (não contribuinte) em outra UF: ICMS interestadual + DIFAL
        aliquotaIcmsEfetivo = round2(Math.max(0, icmsInterestadual - creditoCompra));
        aliquotaDifal = round2(Math.max(0, icmsInternoDestino - icmsInterestadual));
      } else {
        // Operação interna no mesmo estado
        aliquotaIcmsEfetivo = round2(Math.max(0, icmsInternoDestino - creditoCompra));
        aliquotaDifal = 0;
      }
    } else {
      aliquotaIcmsEfetivo = clampPercent(cfg.aliquotaIcmsManual);
      aliquotaDifal = 0;
    }
  }

  const aliquotaTotalImpostos = round2(
    aliquotaDas +
      aliquotaIcmsEfetivo +
      aliquotaDifal +
      aliquotaPisCofins +
      aliquotaIrpjCsll +
      aliquotaIss +
      aliquotaOutrosImpostos
  );

  const detalhamentoTributos: Array<{ nome: string; aliquota: number; valor: number }> = [];
  const pushTrib = (nome: string, aliq: number) => {
    if (aliq > 0) {
      detalhamentoTributos.push({
        nome,
        aliquota: round2(aliq),
        valor: round2((receita * aliq) / 100),
      });
    }
  };

  if (aliquotaDas > 0) {
    pushTrib(regime === "mei" ? "DAS (MEI)" : "DAS (Simples Nacional)", aliquotaDas);
  }
  if (aliquotaIcmsEfetivo > 0) {
    pushTrib(
      operacaoInterestadual
        ? `ICMS Interestadual (${ufOrigem} → ${ufDestino})`
        : `ICMS Interno (${ufDestino})`,
      aliquotaIcmsEfetivo
    );
  }
  if (aliquotaDifal > 0) {
    pushTrib(`DIFAL Destino (${ufDestino} ${icmsInternoDestino}% - ${icmsInterestadual}%)`, aliquotaDifal);
  }
  pushTrib("PIS / COFINS", aliquotaPisCofins);
  pushTrib("IRPJ / CSLL", aliquotaIrpjCsll);
  pushTrib("ISS", aliquotaIss);
  pushTrib("Outros Impostos", aliquotaOutrosImpostos);

  const valorImpostosTotal = round2((receita * aliquotaTotalImpostos) / 100);
  const pctFrete = clampPercent(cfg.percentualFreteDespesas);
  const valorFreteDespesasTotal = round2((custoProdutos * pctFrete) / 100);
  const custoTotalOperacao = round2(custoProdutos + valorFreteDespesasTotal + valorImpostosTotal);
  const lucroLiquidoTotal = round2(receita - custoTotalOperacao);
  const margemLiquidaPercentual = receita > 0 ? round2((lucroLiquidoTotal / receita) * 100) : 0;

  // Cálculo de Preço Piso (break-even + 3% de margem de segurança) e Lance Alvo competitivo
  const divisorLiquido = Math.max(0.15, 1 - aliquotaTotalImpostos / 100 - 0.03);
  const baseCustoDireto = custoProdutos + valorFreteDespesasTotal;
  const valorMinimoPisoTotal = round2(baseCustoDireto / divisorLiquido);
  const nossoValorAlvoTotal =
    receita > 0
      ? round2(Math.min(receita * 0.94, Math.max(valorMinimoPisoTotal * 1.08, receita * 0.88)))
      : valorMinimoPisoTotal;

  const regimeLabel = REGIMES_TRIBUTARIOS_INFO[regime].label;
  const resumoFiscalCurto = `${regimeLabel} (${ufOrigem}→${ufDestino}): ${aliquotaTotalImpostos.toFixed(2).replace(".", ",")}%${
    aliquotaDifal > 0 ? ` (incl. DIFAL ${aliquotaDifal.toFixed(1).replace(".", ",")}%)` : ""
  }`;

  const margemPositiva = lucroLiquidoTotal > 0 && receita > 0 && custoProdutos > 0;
  const atingiuMargemMinima =
    margemPositiva && margemLiquidaPercentual + 1e-6 >= margemLucroMinimaExigida;

  return {
    ufOrigem,
    ufDestino,
    operacaoInterestadual,
    regimeTributario: regime,
    regimeLabel,
    impostoAutomatico: Boolean(cfg.calcularIcmsDifalPorEstado),
    icmsInternoDestino,
    icmsInterestadual,
    aliquotaIcmsEfetivo,
    aliquotaDifal,
    aliquotaDas,
    aliquotaPisCofins,
    aliquotaIrpjCsll,
    aliquotaIss,
    aliquotaOutrosImpostos,
    aliquotaTotalImpostos,
    valorImpostosTotal,
    valorFreteDespesasTotal,
    custoProdutosTotal: round2(custoProdutos),
    custoTotalOperacao,
    receitaEstimadaTotal: round2(receita),
    lucroLiquidoTotal,
    margemLiquidaPercentual,
    margemLucroMinimaExigida,
    atingiuMargemMinima,
    margemPositiva,
    nossoValorAlvoTotal,
    valorMinimoPisoTotal,
    resumoFiscalCurto,
    detalhamentoTributos,
  };
}
