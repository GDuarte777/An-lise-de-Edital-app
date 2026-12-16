import { describe, expect, it } from "vitest";
import {
  ALIQUOTA_ICMS_INTERNA_UF,
  calcularImpostosEMargemDisputa,
  criarConfiguracaoFiscalPadrao,
  criarConfiguracaoFiscalSimplificada,
  obterAliquotaIcmsInterestadual,
} from "./tributosEstado";

describe("Motor Tributário por Estado e Trava de Lucro Mínimo (tributosEstado)", () => {
  it("possui todas as 27 UFs brasileiras com alíquota interna de ICMS", () => {
    expect(Object.keys(ALIQUOTA_ICMS_INTERNA_UF)).toHaveLength(27);
    expect(ALIQUOTA_ICMS_INTERNA_UF.SP).toBe(18);
    expect(ALIQUOTA_ICMS_INTERNA_UF.RJ).toBe(22);
    expect(ALIQUOTA_ICMS_INTERNA_UF.BA).toBe(20.5);
  });

  it("calcula alíquota interestadual correta (7% Sul/Sudeste exceto ES -> N/NE/CO/ES; 12% demais)", () => {
    expect(obterAliquotaIcmsInterestadual("SP", "BA")).toBe(7);
    expect(obterAliquotaIcmsInterestadual("RS", "PE")).toBe(7);
    expect(obterAliquotaIcmsInterestadual("SP", "PR")).toBe(12);
    expect(obterAliquotaIcmsInterestadual("BA", "SP")).toBe(12);
    expect(obterAliquotaIcmsInterestadual("SP", "SP")).toBe(18);
  });

  it("no modo simplificado, aplica automaticamente o imposto do estado da disputa e exige margem >= lucro mínimo", () => {
    // Sem UF da empresa e sem imposto manual -> usa automaticamente BA (20,5%) + exige lucro mínimo de 15%
    const cfg = criarConfiguracaoFiscalSimplificada(15, null, "");

    // Caso 1: Receita 10.000, Custo 6.000, Imposto BA 20,5% (2.050) => Lucro = 1.950 (19,5% >= 15%) -> APROVADA
    const aprovada = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 6000,
      ufDestino: "BA",
      configFiscal: cfg,
    });
    expect(aprovada.impostoAutomatico).toBe(true);
    expect(aprovada.aliquotaTotalImpostos).toBe(20.5);
    expect(aprovada.lucroLiquidoTotal).toBe(1950);
    expect(aprovada.margemLiquidaPercentual).toBe(19.5);
    expect(aprovada.atingiuMargemMinima).toBe(true);

    // Caso 2: Receita 10.000, Custo 7.000, Imposto BA 20,5% (2.050) => Lucro = 950 (9,5% > 0 mas < 15%) -> REPROVADA!
    const abaixoMinimo = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 7000,
      ufDestino: "BA",
      configFiscal: cfg,
    });
    expect(abaixoMinimo.margemPositiva).toBe(true);
    expect(abaixoMinimo.margemLiquidaPercentual).toBe(9.5);
    expect(abaixoMinimo.atingiuMargemMinima).toBe(false);
  });

  it("permite informar 1 campo único opcional de imposto (ex.: 10% na Bahia) e calcula o piso respeitando lucro mínimo", () => {
    // Usuário informou imposto único de 10% + lucro mínimo de 20%
    const cfgManual = criarConfiguracaoFiscalSimplificada(20, 10, "");
    // Receita 10.000, Custo 7.000, Imposto 10% (1.000) => Lucro = 2.000 (20% exato >= 20%) -> APROVADA
    const res = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 7000,
      ufDestino: "BA",
      configFiscal: cfgManual,
    });

    expect(res.impostoAutomatico).toBe(false);
    expect(res.aliquotaTotalImpostos).toBe(10);
    expect(res.lucroLiquidoTotal).toBe(2000);
    expect(res.margemLiquidaPercentual).toBe(20);
    expect(res.atingiuMargemMinima).toBe(true);
    // Piso = 7.000 / (1 - (10% + 20%)) = 7.000 / 0.70 = 10.000
    expect(res.valorMinimoPisoTotal).toBe(10000);
  });

  it("quando UF da empresa é informada opcionalmente no modo simplificado, detalha ICMS interestadual + DIFAL", () => {
    const cfgComEmpresa = criarConfiguracaoFiscalSimplificada(15, null, "SP");
    const res = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 6000,
      ufDestino: "BA",
      configFiscal: cfgComEmpresa,
    });

    expect(res.operacaoInterestadual).toBe(true);
    expect(res.icmsInterestadual).toBe(7);
    expect(res.aliquotaDifal).toBe(13.5);
    expect(res.aliquotaTotalImpostos).toBe(20.5);
    expect(res.atingiuMargemMinima).toBe(true);
  });

  it("mantém compatibilidade com o modo detalhado por regime tributário", () => {
    const cfg = criarConfiguracaoFiscalPadrao("lucro_presumido", "SP");
    const res = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 6000,
      ufDestino: "RJ",
      configFiscal: cfg,
    });

    expect(res.operacaoInterestadual).toBe(true);
    expect(res.aliquotaDifal).toBe(10);
    expect(res.aliquotaTotalImpostos).toBeCloseTo(20.93, 2);
    expect(res.margemPositiva).toBe(true);
  });
});
