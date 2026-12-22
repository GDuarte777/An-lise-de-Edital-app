// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  calcularMetricasOfertaExcel,
  calcularResumoCotacaoManual,
  carregarCotacaoManual,
  carregarTodasCotacoesManuais,
  criarCotacaoManualInicial,
  extrairNomeFornecedorDeLink,
  marcarProdutoVencedorCotacao,
  normalizarLinkSeguro,
  parseNumeroMonetario,
  removerCotacaoManual,
  salvarCotacaoManual,
  type CotacaoManualDisputa,
} from "./cotacaoManualDisputa";

describe("cotacaoManualDisputa", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("interpreta corretamente formatos monetários BR e US", () => {
    expect(parseNumeroMonetario("1.250,50")).toBe(1250.5);
    expect(parseNumeroMonetario("R$ 89,90")).toBe(89.9);
    expect(parseNumeroMonetario("1250.75")).toBe(1250.75);
    expect(parseNumeroMonetario("-50")).toBe(0);
    expect(parseNumeroMonetario("")).toBe(0);
  });

  it("valida links com segurança e bloqueia protocolos perigosos", () => {
    expect(normalizarLinkSeguro("mercadolivre.com.br/produto")).toEqual({
      valido: true,
      url: "https://mercadolivre.com.br/produto",
    });
    expect(normalizarLinkSeguro("https://www.kabum.com.br/item/1")).toEqual({
      valido: true,
      url: "https://www.kabum.com.br/item/1",
    });
    expect(normalizarLinkSeguro("javascript:alert(1)").valido).toBe(false);
    expect(normalizarLinkSeguro("data:text/html,<script>alert(1)</script>").valido).toBe(false);
    expect(extrairNomeFornecedorDeLink("https://www.mercadolivre.com.br/notebook")).toBe("Mercado Livre");
    expect(extrairNomeFornecedorDeLink("https://www.kabum.com.br/ssd")).toBe("KaBuM!");
  });

  it("inicia nova cotação com valor do órgão e lucro desejado em 0 e não gera lucro artificial quando preço está zerado", () => {
    const inicial = criarCotacaoManualInicial({
      id: "disp-init",
      valorEstimadoItem: 1137911.8,
      quantidade: 1,
    });
    expect(inicial.valorVendaReferencia).toBe(0);
    expect(inicial.margemMinimaAlvo).toBe(0);

    const comOrgaoSemPreco: CotacaoManualDisputa = {
      ...inicial,
      valorVendaReferencia: 1137911.8,
      ofertas: [
        {
          id: "of-zero",
          produto: "Notebook sem preço",
          fornecedor: "Mercado Livre",
          link: "https://www.mercadolivre.com.br/item",
          precoUnitario: 0,
          quantidade: 1,
          frete: 0,
        },
      ],
    };

    const m = calcularMetricasOfertaExcel(comOrgaoSemPreco.ofertas[0], comOrgaoSemPreco);
    expect(m.temLucroCalculavel).toBe(false);
    expect(m.lucroLiquidoUnitario).toBe(0);
    expect(m.lucroLiquido).toBe(0);
    expect(m.statusMargem).toBe("sem_receita");
  });

  it("calcula lucro unitário e total corretamente no cenário real (R$ 2.564,05 vs R$ 3.400,00 com 25 unidades) e rateia frete/imposto do pedido inteiro", () => {
    const cotacao = criarCotacaoManualInicial({ id: "disp-25", quantidade: 25 });

    // Cenário sem imposto e sem frete: lucro unitário = 3400 - 2564,05 = R$ 835,95 (25x = R$ 20.898,75)
    const mLimpo = calcularMetricasOfertaExcel(
      {
        id: "of-real",
        produto: "Notebook Acer Aspire",
        fornecedor: "KaBuM!",
        link: "https://www.kabum.com.br/produto/1",
        precoUnitario: 2564.05,
        quantidade: 25,
        frete: 0,
        valorOrgao: 3400,
        modoImposto: "valor",
        impostoValor: 0,
      },
      cotacao
    );

    expect(mLimpo.valorOrgaoUnitario).toBe(3400);
    expect(mLimpo.valorOrgaoTotal).toBe(85000);
    expect(mLimpo.custoUnitario).toBe(2564.05);
    expect(mLimpo.custoTotal).toBe(64101.25);
    expect(mLimpo.lucroLiquidoUnitario).toBe(835.95);
    expect(mLimpo.lucroLiquido).toBe(20898.75);
    expect(mLimpo.margemLiquidaPercentual).toBe(24.59);
    expect(mLimpo.lucroDesejadoPercentual).toBe(0);
    expect(mLimpo.lanceLimiteUnitario).toBe(2564.05);
    expect(mLimpo.lanceLimite).toBe(64101.25);
    expect(mLimpo.folgaLanceUnitaria).toBe(835.95);
    expect(mLimpo.lanceLimiteAcimaOrgao).toBe(false);
    expect(mLimpo.statusMargem).toBe("saudavel");

    // Com frete do pedido R$ 250 (R$ 10/un), imposto do pedido R$ 1.250 (R$ 50/un) e lucro desejado 15%
    const mRateado = calcularMetricasOfertaExcel(
      {
        id: "of-rateado",
        produto: "Notebook Acer Aspire",
        fornecedor: "KaBuM!",
        link: "https://www.kabum.com.br/produto/1",
        precoUnitario: 2564.05,
        quantidade: 25,
        frete: 250,
        valorOrgao: 3400,
        modoImposto: "valor",
        impostoValor: 1250,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: 15,
      },
      cotacao
    );

    expect(mRateado.freteUnitario).toBe(10);
    expect(mRateado.valorImpostoUnitario).toBe(50);
    expect(mRateado.custoUnitario).toBe(2624.05);
    expect(mRateado.custoTotal).toBe(65601.25);
    expect(mRateado.lucroLiquidoUnitario).toBe(775.95);
    expect(mRateado.lucroLiquido).toBe(19398.75);
    expect(mRateado.lanceLimiteUnitario).toBe(3087.12); // 2624.05 / 0.85
    expect(mRateado.folgaLanceUnitaria).toBe(312.88);
    expect(mRateado.lanceLimiteAcimaOrgao).toBe(false);
  });

  it("calcula fórmulas estilo Excel com valor unitário do órgão, quantidade compartilhada e rateio de imposto/frete por produto", () => {
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-1", quantidade: 2 }),
      valorVendaReferencia: 5000, // R$ 5.000/un (2x = R$ 10.000 total)
      margemMinimaAlvo: 20,
      ofertaSelecionadaId: "of-2",
      ofertas: [
        {
          id: "of-1",
          produto: "Notebook Dell Latitude 5400",
          fornecedor: "Mercado Livre",
          link: "https://www.mercadolivre.com.br/nb-dell",
          precoUnitario: 3200,
          quantidade: 2,
          frete: 150, // pedido inteiro -> R$ 75/un
          modoImposto: "valor",
          impostoValor: 900, // pedido inteiro -> R$ 450/un
        },
        {
          id: "of-2",
          produto: "Notebook Lenovo ThinkPad L14",
          fornecedor: "KaBuM!",
          link: "https://www.kabum.com.br/nb-lenovo",
          precoUnitario: 3000,
          quantidade: 2,
          frete: 200, // pedido inteiro -> R$ 100/un
          modoImposto: "valor",
          impostoValor: 1200, // pedido inteiro -> R$ 600/un
        },
      ],
    };

    const m1 = calcularMetricasOfertaExcel(cotacao.ofertas[0], cotacao);
    expect(m1.subtotalProdutos).toBe(6400);
    expect(m1.custoUnitario).toBe(3725);
    expect(m1.custoTotal).toBe(7450);
    expect(m1.temLucroCalculavel).toBe(true);
    expect(m1.lucroLiquidoUnitario).toBe(1275);
    expect(m1.lucroLiquido).toBe(2550);
    expect(m1.margemLiquidaPercentual).toBe(25.5);

    const resumo = calcularResumoCotacaoManual(cotacao);
    expect(resumo.vencedorExplicitamenteMarcado).toBe(true);
    expect(resumo.ofertaPrincipal?.id).toBe("of-2");
    expect(resumo.valorOrgaoUnitario).toBe(5000);
    expect(resumo.receitaReferencia).toBe(10000);
    expect(resumo.custoProdutos).toBe(6000);
    expect(resumo.custoFrete).toBe(200);
    expect(resumo.valorImpostoTotal).toBe(1200);
    expect(resumo.custoUnitarioOperacao).toBe(3700);
    expect(resumo.custoTotalOperacao).toBe(7400);
    expect(resumo.lucroLiquidoUnitario).toBe(1300);
    expect(resumo.lucroLiquido).toBe(2600);
    expect(resumo.margemLiquidaPercentual).toBe(26);
    expect(resumo.statusMargem).toBe("saudavel");
    expect(resumo.precoPisoUnitario).toBe(3700);
    expect(resumo.precoPisoSugerido).toBe(7400);
    expect(resumo.lanceLimiteUnitario).toBe(4625);
    expect(resumo.lanceAlvoSugerido).toBe(9250);
  });

  it("trata valor pago pelo órgão como opcional (0) e calcula imposto em % por unidade", () => {
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-2", quantidade: 3 }),
      valorVendaReferencia: 0,
      ofertas: [
        {
          id: "of-1",
          produto: "Monitor 24",
          fornecedor: "Amazon",
          link: "https://www.amazon.com.br/dp/1",
          precoUnitario: 1000,
          quantidade: 3,
          frete: 100,
          modoImposto: "percentual",
          impostoPercentual: 10,
        },
      ],
    };

    const m = calcularMetricasOfertaExcel(cotacao.ofertas[0], cotacao);
    expect(m.temValorOrgao).toBe(false);
    expect(m.temLucroCalculavel).toBe(false);
    expect(m.subtotalProdutos).toBe(3000);
    expect(m.valorImpostoUnitario).toBe(100);
    expect(m.valorImpostoTotal).toBe(300);
    expect(m.custoTotal).toBe(3400);
    expect(m.lucroLiquidoUnitario).toBe(0);
    expect(m.lucroLiquido).toBe(0);
    expect(m.statusMargem).toBe("sem_receita");
  });

  it("identifica prejuízo quando custo unitário excede valor unitário do órgão", () => {
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-3", quantidade: 1 }),
      valorVendaReferencia: 1000,
      ofertaSelecionadaId: "of-2",
      ofertas: [
        {
          id: "of-2",
          produto: "Cadeira Ergonômica",
          fornecedor: "Loja X",
          link: "",
          precoUnitario: 850,
          quantidade: 1,
          frete: 50,
          modoImposto: "percentual",
          impostoPercentual: 18,
        },
      ],
    };

    const resumo = calcularResumoCotacaoManual(cotacao);
    expect(resumo.valorImpostoTotal).toBe(180);
    expect(resumo.custoTotalOperacao).toBe(1080);
    expect(resumo.lucroLiquidoUnitario).toBe(-80);
    expect(resumo.lucroLiquido).toBe(-80);
    expect(resumo.statusMargem).toBe("prejuizo");
  });

  it("persiste, marca vencedor diretamente, higieniza link/imagemUrl e remove cotações", () => {
    const cot = criarCotacaoManualInicial({ id: "disp-4", quantidade: 2 });
    cot.valorVendaReferencia = 5000;
    cot.ofertas.push(
      {
        id: "of-a",
        produto: "Notebook A",
        fornecedor: "Amazon",
        link: "https://www.amazon.com.br/dp/123",
        imagemUrl: "https://m.media-amazon.com/images/a.jpg",
        precoUnitario: 1200,
        quantidade: 2,
        frete: 0,
        origemColeta: "fallback_web",
      },
      {
        id: "of-b",
        produto: "Notebook B",
        fornecedor: "KaBuM!",
        link: "https://www.kabum.com.br/produto/999",
        imagemUrl: "https://images.kabum.com.br/b.jpg",
        precoUnitario: 1150,
        quantidade: 2,
        frete: 40,
        origemColeta: "direta",
      }
    );

    salvarCotacaoManual(cot);
    expect(carregarCotacaoManual("disp-4")?.ofertaSelecionadaId).toBeNull();
    expect(carregarCotacaoManual("disp-4")?.ofertas[0].origemColeta).toBe("fallback_web");

    marcarProdutoVencedorCotacao("disp-4", "of-b");
    expect(carregarCotacaoManual("disp-4")?.ofertaSelecionadaId).toBe("of-b");

    const raw = JSON.parse(localStorage.getItem("aip_disputas_cotacoes_manuais_v1") || "{}");
    raw["disp-4"].ofertas[0].link = "javascript:alert(1)";
    raw["disp-4"].ofertas[0].imagemUrl = "data:text/html,<script>alert(1)</script>";
    localStorage.setItem("aip_disputas_cotacoes_manuais_v1", JSON.stringify(raw));

    const carregadas = carregarTodasCotacoesManuais();
    expect(carregadas["disp-4"].ofertas[0].link).toBe("");
    expect(carregadas["disp-4"].ofertas[0].imagemUrl).toBe("");

    removerCotacaoManual("disp-4");
    expect(carregarCotacaoManual("disp-4")).toBeNull();
  });

  it("calcula Lance limite por dentro para todas as combinações de imposto e lucro (% ou R$) e sinaliza quando excede o órgão", () => {
    const base = criarCotacaoManualInicial({ id: "disp-lance", quantidade: 1 });

    // Caso 1: Imposto 10% + Lucro 15% sobre custo base R$ 3.000 => L = 3000 / 0.75 = R$ 4.000
    const m1 = calcularMetricasOfertaExcel(
      {
        id: "o1",
        produto: "Notebook 1",
        fornecedor: "KaBuM!",
        link: "",
        precoUnitario: 2900,
        quantidade: 1,
        frete: 100,
        valorOrgao: 4500,
        modoImposto: "percentual",
        impostoPercentual: 10,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: 15,
      },
      base
    );
    expect(m1.lanceLimite).toBe(4000);
    expect(m1.lucroNoLanceLimite).toBe(600);
    expect(m1.lanceLimiteAcimaOrgao).toBe(false);
    expect(m1.folgaLance).toBe(500);
    expect(m1.lucroLiquido).toBe(1050); // 4500 - (3000 + 450)

    // Caso 2: Imposto 10% + Lucro R$ 600 => L = (3000 + 600) / 0.90 = R$ 4.000
    const m2 = calcularMetricasOfertaExcel(
      {
        id: "o2",
        produto: "Notebook 2",
        fornecedor: "Amazon",
        link: "",
        precoUnitario: 3000,
        quantidade: 1,
        frete: 0,
        valorOrgao: 3800,
        modoImposto: "percentual",
        impostoPercentual: 10,
        modoLucroDesejado: "valor",
        lucroDesejadoValor: 600,
      },
      base
    );
    expect(m2.lanceLimite).toBe(4000);
    expect(m2.lanceLimiteAcimaOrgao).toBe(true);
    expect(m2.folgaLance).toBe(-200);
    expect(m2.statusMargem).toBe("atencao");

    // Caso 3: Imposto R$ 400 + Lucro 15% => L = 3400 / 0.85 = R$ 4.000
    const m3 = calcularMetricasOfertaExcel(
      {
        id: "o3",
        produto: "Notebook 3",
        fornecedor: "Shopee",
        link: "",
        precoUnitario: 3000,
        quantidade: 1,
        frete: 0,
        valorOrgao: 4000,
        modoImposto: "valor",
        impostoValor: 400,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: 15,
      },
      base
    );
    expect(m3.lanceLimite).toBe(4000);
    expect(m3.lanceLimiteAcimaOrgao).toBe(false);
    expect(m3.folgaLance).toBe(0);

    // Caso 4: Imposto R$ 400 + Lucro R$ 600 => L = R$ 4.000
    const m4 = calcularMetricasOfertaExcel(
      {
        id: "o4",
        produto: "Notebook 4",
        fornecedor: "Magalu",
        link: "",
        precoUnitario: 3000,
        quantidade: 1,
        frete: 0,
        valorOrgao: 4200,
        modoImposto: "valor",
        impostoValor: 400,
        modoLucroDesejado: "valor",
        lucroDesejadoValor: 600,
      },
      base
    );
    expect(m4.lanceLimite).toBe(4000);
    expect(m4.folgaLance).toBe(200);

    // Combinação inviável: Imposto 50% + Lucro 50% >= 95%
    const mInv = calcularMetricasOfertaExcel(
      {
        id: "o5",
        produto: "Notebook 5",
        fornecedor: "Loja",
        link: "",
        precoUnitario: 3000,
        quantidade: 1,
        frete: 0,
        modoImposto: "percentual",
        impostoPercentual: 50,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: 50,
      },
      base
    );
    expect(mInv.lanceLimiteInviavel).toBe(true);
    expect(mInv.lanceLimite).toBe(0);
  });
});
