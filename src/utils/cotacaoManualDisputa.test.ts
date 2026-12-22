// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import * as supabaseClient from "./supabaseClient";
import {
  agruparOfertasPorItem,
  avaliarIdadePreco,
  calcularMetricasOfertaExcel,
  calcularResumoCotacaoManual,
  carregarCotacaoManual,
  carregarTodasCotacoesManuais,
  criarCotacaoManualInicial,
  detectarDivergenciasComEdital,
  extrairNomeFornecedorDeLink,
  extrairUrlDeTextoColado,
  gerarResumoAuditoriaCotacao,
  marcarProdutoVencedorCotacao,
  normalizarLinkSeguro,
  normalizarPrecoOferta,
  parseNumeroMonetario,
  removerCotacaoManual,
  salvarCotacaoManual,
  salvarCotacaoManualNoServidor,
  sincronizarCotacoesManuaisComServidor,
  type CotacaoManualDisputa,
} from "./cotacaoManualDisputa";

describe("cotacaoManualDisputa", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it("interpreta corretamente formatos monetários BR e US", () => {
    expect(parseNumeroMonetario("1.250,50")).toBe(1250.5);
    expect(parseNumeroMonetario("R$ 89,90")).toBe(89.9);
    expect(parseNumeroMonetario("1250.75")).toBe(1250.75);
    expect(parseNumeroMonetario("-50")).toBe(0);
    expect(parseNumeroMonetario("")).toBe(0);
  });

  it("valida links com segurança, extrai URL de texto compartilhado no celular e bloqueia protocolos perigosos", () => {
    expect(normalizarLinkSeguro("mercadolivre.com.br/produto")).toEqual({
      valido: true,
      url: "https://mercadolivre.com.br/produto",
    });
    expect(normalizarLinkSeguro("https://www.kabum.com.br/item/1")).toEqual({
      valido: true,
      url: "https://www.kabum.com.br/item/1",
    });
    expect(
      extrairUrlDeTextoColado("Confira esta oferta no Mercado Livre: https://www.mercadolivre.com.br/notebook-i5")
    ).toBe("https://www.mercadolivre.com.br/notebook-i5");
    expect(normalizarLinkSeguro("javascript:alert(1)").valido).toBe(false);
    expect(normalizarLinkSeguro("data:text/html,<script>alert(1)</script>").valido).toBe(false);
    expect(extrairNomeFornecedorDeLink("https://www.mercadolivre.com.br/notebook")).toBe("Mercado Livre");
    expect(extrairNomeFornecedorDeLink("https://www.kabum.com.br/ssd")).toBe("KaBuM!");
  });

  it("calcula quantidades individuais por item (1x 490 + 2x 1.198,80 + 2x 689,90 = 4.267,40)", () => {
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-multi-qtd", quantidade: 1 }),
      ofertas: [
        {
          id: "it-1",
          produto: "Impressora Térmica",
          fornecedor: "KaBuM!",
          link: "https://www.kabum.com.br/p/1",
          precoUnitario: 490,
          quantidade: 1,
          frete: 0,
        },
        {
          id: "it-2",
          produto: "Monitor 27 Polegadas",
          fornecedor: "Amazon",
          link: "https://www.amazon.com.br/dp/B0002",
          precoUnitario: 1198.8,
          quantidade: 2,
          frete: 0,
        },
        {
          id: "it-3",
          produto: "Nobreak 1200VA",
          fornecedor: "Mercado Livre",
          link: "https://www.mercadolivre.com.br/p/3",
          precoUnitario: 689.9,
          quantidade: 2,
          frete: 0,
        },
      ],
    };

    const m1 = calcularMetricasOfertaExcel(cotacao.ofertas[0], cotacao);
    const m2 = calcularMetricasOfertaExcel(cotacao.ofertas[1], cotacao);
    const m3 = calcularMetricasOfertaExcel(cotacao.ofertas[2], cotacao);
    expect(m1.subtotalProdutos).toBe(490);
    expect(m2.subtotalProdutos).toBe(2397.6);
    expect(m3.subtotalProdutos).toBe(1379.8);

    const resumo = calcularResumoCotacaoManual(cotacao);
    expect(resumo.totalItens).toBe(3);
    expect(resumo.totalItensConfirmados).toBe(3);
    expect(resumo.custoProdutosConfirmadoGeral).toBe(4267.4);
    expect(resumo.custoTotalConfirmadoGeral).toBe(4267.4);
  });

  it("nunca usa valor estimado como custo confirmado quando item está 'custo sob consulta' e alerta quando custo excede estimado", () => {
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-edital-check", quantidade: 1 }),
      ofertas: [
        {
          id: "of-ok",
          numeroItemEdital: "1",
          descricaoEdital: "Monitor 24 Full HD",
          produto: "Monitor LG 24",
          fornecedor: "KaBuM!",
          link: "",
          precoUnitario: 800,
          quantidade: 2,
          frete: 0,
          valorOrgao: 700, // custo 800 > estimado 700 => alerta!
        },
        {
          id: "of-consulta",
          numeroItemEdital: "2",
          descricaoEdital: "Servidor Rack 2U",
          produto: "Servidor Dell PowerEdge",
          fornecedor: "A definir",
          link: "",
          precoUnitario: 0,
          quantidade: 1,
          frete: 0,
          valorOrgao: 45000, // estimado R$ 45.000 NÃO pode virar custo confirmado!
          custoSobConsulta: true,
        },
      ],
    };

    const mAcima = calcularMetricasOfertaExcel(cotacao.ofertas[0], cotacao);
    expect(mAcima.custoAcimaEstimado).toBe(true);
    expect(mAcima.diferencaCustoEstimadoUnitario).toBe(100);
    expect(mAcima.diferencaCustoEstimadoPercentual).toBe(14.29);

    const mConsulta = calcularMetricasOfertaExcel(cotacao.ofertas[1], cotacao);
    expect(mConsulta.custoSobConsulta).toBe(true);
    expect(mConsulta.temCustoConfirmado).toBe(false);
    expect(mConsulta.custoTotal).toBe(0);
    expect(mConsulta.statusMargem).toBe("sob_consulta");

    const resumo = calcularResumoCotacaoManual(cotacao);
    expect(resumo.totalItensConfirmados).toBe(1);
    expect(resumo.totalItensSobConsulta).toBe(1);
    expect(resumo.totalItensAcimaEstimado).toBe(1);
    expect(resumo.custoTotalConfirmadoGeral).toBe(1600); // apenas 2x 800, jamais soma 45.000!
    expect(resumo.valorEstimadoTotalGeral).toBe(46400); // 2x 700 + 45.000
    expect(resumo.valorEstimadoConfirmadosGeral).toBe(1400); // somente dos itens confirmados
  });

  it("compara múltiplos fornecedores no mesmo item destacando a oferta mais barata 100% conforme e detectando preço > 7 dias", () => {
    const refHoje = new Date(2026, 4, 20); // 2026-05-20
    const cotacao: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-fornecedores", quantidade: 1 }),
      ofertas: [
        {
          id: "f-barato-nao-conforme",
          itemEditalId: "edital:1",
          numeroItemEdital: "1",
          produto: "Notebook Linux 8GB",
          fornecedor: "Loja Barata",
          link: "",
          precoUnitario: 2100,
          quantidade: 1,
          frete: 0,
          conformidade: "nao_conforme",
          dataPesquisa: "2026-05-19",
        },
        {
          id: "f-conforme-melhor",
          itemEditalId: "edital:1",
          numeroItemEdital: "1",
          produto: "Notebook Windows Pro 16GB",
          fornecedor: "Dell Oficial",
          link: "",
          precoUnitario: 2800,
          quantidade: 1,
          frete: 0,
          conformidade: "conforme",
          dataPesquisa: "2026-05-18",
        },
        {
          id: "f-conforme-caro-velho",
          itemEditalId: "edital:1",
          numeroItemEdital: "1",
          produto: "Notebook Windows Pro 16GB",
          fornecedor: "Loja Antiga",
          link: "",
          precoUnitario: 3100,
          quantidade: 1,
          frete: 0,
          conformidade: "conforme",
          dataPesquisa: "2026-05-01", // 19 dias > 7 dias
        },
      ],
    };

    const grupos = agruparOfertasPorItem(cotacao, 0, refHoje);
    expect(grupos).toHaveLength(1);
    expect(grupos[0].ofertaMaisBarataConformeId).toBe("f-conforme-melhor");
    expect(grupos[0].ofertaSelecionada.id).toBe("f-conforme-melhor");
    expect(grupos[0].temPrecoDesatualizado).toBe(true);

    expect(avaliarIdadePreco("2026-05-01", refHoje)).toEqual({ desatualizado: true, dias: 19 });
    expect(avaliarIdadePreco("2026-05-15", refHoje)).toEqual({ desatualizado: false, dias: 5 });
  });

  it("normaliza moeda USD e período mensal -> anual exibindo a conta e preservando o preço original", () => {
    const norm = normalizarPrecoOferta({
      precoUnitario: 100,
      moeda: "USD",
      taxaCambio: 5.8,
      dataCambio: "2026-05-20",
      periodoCotado: "mensal",
      periodoEdital: "anual",
    });

    expect(norm.precoOriginal).toBe(100);
    expect(norm.precoNormalizadoBRL).toBe(6960); // 100 * 5.80 * 12
    expect(norm.foiConvertido).toBe(true);
    expect(norm.formulaTexto).toContain("US$ 100,00/mês");
    expect(norm.formulaTexto).toContain("5,80");
    expect(norm.formulaTexto).toContain("12 meses");
    expect(norm.formulaTexto).toContain("6.960,00/ano");
  });

  it("detecta divergências técnicas contra o edital sem bloquear e gera resumo de auditoria", () => {
    const divs = detectarDivergenciasComEdital(
      "Notebook Acer Core i3 8GB Linux 110V",
      "",
      "Notebook corporativo Intel Core i5 16GB RAM Windows 11 Pro 220V"
    );
    expect(divs.length).toBeGreaterThanOrEqual(3);

    const ant = criarCotacaoManualInicial({ id: "disp-aud", quantidade: 1 });
    const prox: CotacaoManualDisputa = {
      ...ant,
      empresaCnpj: "12.345.678/0001-99",
      ofertas: [
        {
          id: "of-1",
          produto: "Monitor 24",
          fornecedor: "KaBuM!",
          link: "",
          precoUnitario: 950,
          quantidade: 2,
          frete: 0,
        },
      ],
    };
    const aud = gerarResumoAuditoriaCotacao(ant, prox);
    expect(aud.acao).toBe("atualizacao");
    expect(aud.detalhes.some((d) => d.includes("Adicionado: Monitor 24"))).toBe(true);
    expect(aud.detalhes.some((d) => d.includes("12.345.678/0001-99"))).toBe(true);
  });

  it("salva no servidor, sincroniza entre aparelhos (navegador limpo) e migra localStorage legado sem duplicar", async () => {
    const servidorStore = new Map<string, any>();

    vi.spyOn(supabaseClient, "getActiveUserIdentity").mockResolvedValue({
      id: "user-123",
      email: "analista@horasis.com.br",
      name: "Ana Licitante",
    });

    const saveSpy = vi
      .spyOn(supabaseClient, "saveCotacaoManualToSupabase")
      .mockImplementation(async (disputaId, dados, meta) => {
        servidorStore.set(disputaId, {
          disputaId,
          dados,
          totalItens: meta?.totalItens || 0,
          totalOfertas: meta?.totalOfertas || 0,
          custoTotalConfirmado: meta?.custoTotalConfirmado || 0,
          valorEstimadoTotal: meta?.valorEstimadoTotal || 0,
          updatedByEmail: "analista@horasis.com.br",
          updatedByName: "Ana Licitante",
          createdAt: "2026-05-20T10:00:00.000Z",
          updatedAt: "2026-05-20T10:00:00.000Z",
        });
        return {
          ok: true,
          updatedAt: "2026-05-20T10:00:00.000Z",
          userEmail: "analista@horasis.com.br",
          userName: "Ana Licitante",
        };
      });

    vi.spyOn(supabaseClient, "fetchCotacoesManuaisFromSupabase").mockImplementation(async () => ({
      ok: true,
      rows: Array.from(servidorStore.values()),
      userId: "user-123",
      userEmail: "analista@horasis.com.br",
      userName: "Ana Licitante",
    }));

    // 1. Dispositivo A salva cotação com quantidades 1, 2 e 2 no servidor
    const cotA: CotacaoManualDisputa = {
      ...criarCotacaoManualInicial({ id: "disp-sync-1", quantidade: 1 }),
      ofertas: [
        { id: "o1", produto: "Item 1", fornecedor: "L1", link: "", precoUnitario: 490, quantidade: 1, frete: 0 },
        { id: "o2", produto: "Item 2", fornecedor: "L2", link: "", precoUnitario: 1198.8, quantidade: 2, frete: 0 },
        { id: "o3", produto: "Item 3", fornecedor: "L3", link: "", precoUnitario: 689.9, quantidade: 2, frete: 0 },
      ],
    };

    const resSave = await salvarCotacaoManualNoServidor(cotA, null);
    expect(resSave.ok).toBe(true);
    expect(resSave.cotacaoSalva?.historico?.[0]?.usuarioEmail).toBe("analista@horasis.com.br");

    // 2. Dispositivo B (localStorage completamente vazio!) sincroniza do servidor e vê exatamente os 3 itens
    localStorage.clear();
    expect(carregarCotacaoManual("disp-sync-1")).toBeNull();

    const syncB = await sincronizarCotacoesManuaisComServidor();
    expect(syncB.ok).toBe(true);
    expect(syncB.cotacoes["disp-sync-1"]?.ofertas).toHaveLength(3);
    expect(calcularResumoCotacaoManual(syncB.cotacoes["disp-sync-1"]).custoTotalConfirmadoGeral).toBe(4267.4);

    // 3. Migração automática de cotação legada que existia apenas no localStorage (sem duplicar!)
    salvarCotacaoManual({
      ...criarCotacaoManualInicial({ id: "disp-legada-local", quantidade: 1 }),
      ofertas: [
        { id: "leg-1", produto: "Item Legado", fornecedor: "ML", link: "", precoUnitario: 250, quantidade: 2, frete: 0 },
      ],
    });

    const syncMigr1 = await sincronizarCotacoesManuaisComServidor();
    expect(syncMigr1.ok).toBe(true);
    expect(syncMigr1.migradas).toBe(1);
    expect(servidorStore.has("disp-legada-local")).toBe(true);

    // Segunda sincronização NÃO migra nem duplica novamente
    const callsBefore = saveSpy.mock.calls.length;
    const syncMigr2 = await sincronizarCotacoesManuaisComServidor();
    expect(syncMigr2.ok).toBe(true);
    expect(syncMigr2.migradas).toBe(0);
    expect(saveSpy.mock.calls.length).toBe(callsBefore);
  });

  it("retorna erro explícito em falha de rede ao salvar e não finge sucesso nem sobrescreve cache", async () => {
    vi.spyOn(supabaseClient, "getActiveUserIdentity").mockResolvedValue({
      id: "user-123",
      email: "analista@horasis.com.br",
      name: "Ana",
    });
    vi.spyOn(supabaseClient, "saveCotacaoManualToSupabase").mockResolvedValue({
      ok: false,
      error: "Falha de rede: sem conexão com o servidor.",
    });

    const cot = criarCotacaoManualInicial({ id: "disp-erro", quantidade: 1 });
    cot.ofertas.push({
      id: "e1",
      produto: "Produto Teste",
      fornecedor: "Amazon",
      link: "",
      precoUnitario: 100,
      quantidade: 1,
      frete: 0,
    });

    const res = await salvarCotacaoManualNoServidor(cot, null);
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/Falha de rede/i);
    expect(res.error).not.toMatch(/Cliente de persistência no servidor indisponível/i);
    expect(carregarCotacaoManual("disp-erro")).toBeNull();
  });

  it("propaga erro claro de tabela ausente (tableMissing) e permite salvar e reler assim que a tabela existir", async () => {
    const servidorStore = new Map<string, any>();
    let tabelaCriada = false;

    vi.spyOn(supabaseClient, "getActiveUserIdentity").mockResolvedValue({
      id: "user-sql-1",
      email: "comprador@horasis.com.br",
      name: "Comprador",
    });

    vi.spyOn(supabaseClient, "saveCotacaoManualToSupabase").mockImplementation(
      async (disputaId, dados, meta) => {
        if (!tabelaCriada) {
          return {
            ok: false,
            tableMissing: true,
            error: "Tabela public.cotacoes_manuais_disputas não encontrada no Supabase.",
          };
        }
        servidorStore.set(disputaId, {
          disputaId,
          userId: "user-sql-1",
          dados,
          totalItens: meta?.totalItens || 0,
          totalOfertas: meta?.totalOfertas || 0,
          custoTotalConfirmado: meta?.custoTotalConfirmado || 0,
          valorEstimadoTotal: meta?.valorEstimadoTotal || 0,
          updatedByEmail: "comprador@horasis.com.br",
          updatedByName: "Comprador",
          createdAt: "2026-12-22T12:00:00.000Z",
          updatedAt: "2026-12-22T12:00:00.000Z",
        });
        return {
          ok: true,
          updatedAt: "2026-12-22T12:00:00.000Z",
          userId: "user-sql-1",
          userEmail: "comprador@horasis.com.br",
          userName: "Comprador",
        };
      }
    );

    vi.spyOn(supabaseClient, "fetchCotacoesManuaisFromSupabase").mockImplementation(async () => ({
      ok: true,
      rows: Array.from(servidorStore.values()),
      userId: "user-sql-1",
      userEmail: "comprador@horasis.com.br",
      userName: "Comprador",
    }));

    const cot = criarCotacaoManualInicial({ id: "disp-reteste", quantidade: 1 });
    cot.ofertas.push({
      id: "of-rt-1",
      produto: "Notebook Corporativo",
      fornecedor: "KaBuM!",
      link: "https://www.kabum.com.br/p/10",
      precoUnitario: 3200,
      quantidade: 2,
      frete: 0,
    });

    const falhaAntesSql = await salvarCotacaoManualNoServidor(cot, null);
    expect(falhaAntesSql.ok).toBe(false);
    expect(falhaAntesSql.tableMissing).toBe(true);
    expect(falhaAntesSql.error).toMatch(/cotacoes_manuais_disputas/i);

    // Após rodar o SQL no Supabase, salvar e reler em sessão limpa funciona imediatamente
    tabelaCriada = true;
    const okDepoisSql = await salvarCotacaoManualNoServidor(cot, null);
    expect(okDepoisSql.ok).toBe(true);

    localStorage.clear();
    const relida = await sincronizarCotacoesManuaisComServidor();
    expect(relida.ok).toBe(true);
    expect(relida.cotacoes["disp-reteste"]?.ofertas).toHaveLength(1);
    expect(relida.cotacoes["disp-reteste"]?.ofertas[0]?.produto).toBe("Notebook Corporativo");
  });

  it("calcula lucro unitário e total corretamente no cenário real (R$ 2.564,05 vs R$ 3.400,00 com 25 unidades) e rateia frete/imposto do pedido inteiro", () => {
    const cotacao = criarCotacaoManualInicial({ id: "disp-25", quantidade: 25 });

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
    expect(mLimpo.lanceLimiteUnitario).toBe(2564.05);
    expect(mLimpo.statusMargem).toBe("saudavel");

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
    expect(mRateado.lanceLimiteUnitario).toBe(3087.12);
    expect(mRateado.folgaLanceUnitaria).toBe(312.88);
    expect(mRateado.lanceLimiteAcimaOrgao).toBe(false);
  });

  it("persiste cache local, marca vencedor diretamente, higieniza link/imagemUrl e remove cotações", () => {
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
});
