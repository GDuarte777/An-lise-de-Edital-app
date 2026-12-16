// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ehDisputaAnalisadaPorIA } from "./disputaSync";
import {
  AUTOPILOT_CONFIG_STORAGE_KEY,
  aplicarRevisaoUsuarioDisputa,
  carregarConfigAutopilot,
  carregarResultadosAutopilot,
  criarConfigAutopilotPadrao,
  ehCapagElegivelAutopilot,
  ehDisputaExcluida,
  excluirResultadoAutopilot,
  executarVarreduraAutopilot,
  marcarJanelaExecutada,
  obterProximaExecucaoAgendada,
  pesquisarMaisOfertasDisputa,
  recalcularDisputaPorOferta,
  salvarResultadosAutopilot,
  verificarJanelaAgendadaPendente,
} from "./radarAutopilot";
import { criarConfiguracaoFiscalSimplificada } from "./tributosEstado";

vi.mock("./pncpClient", () => ({
  buscarContratacoesPncp: vi.fn(),
  listarItensCompraPncp: vi.fn(),
}));

vi.mock("./aiClientHelper", () => ({
  apiFetch: vi.fn(),
}));

vi.mock("./editalHistory", () => ({
  addEditalToHistory: vi.fn().mockResolvedValue({ id: "hist-1" }),
}));

vi.mock("./supabaseClient", () => ({
  saveDisputaToSupabase: vi.fn().mockResolvedValue({ success: true, message: "ok" }),
}));

import { apiFetch } from "./aiClientHelper";
import { buscarContratacoesPncp, listarItensCompraPncp } from "./pncpClient";

describe("Piloto Automático IA — Agendador (11:00 e 18:00), Imposto Automático por Estado e Trava de Lucro Mínimo", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  it("identifica elegibilidade CAPAG corretamente (somente A+, A ou B)", () => {
    expect(ehCapagElegivelAutopilot("A+")).toBe(true);
    expect(ehCapagElegivelAutopilot("A")).toBe(true);
    expect(ehCapagElegivelAutopilot("B")).toBe(true);
    expect(ehCapagElegivelAutopilot("C")).toBe(false);
    expect(ehCapagElegivelAutopilot("D")).toBe(false);
  });

  it("migra status legado 'todas' para 'todos' e inicializa modo fiscal simplificado", () => {
    localStorage.setItem(
      AUTOPILOT_CONFIG_STORAGE_KEY,
      JSON.stringify({
        ativo: true,
        objetos: ["Notebook"],
        filtros: { status: "todas" },
        configFiscal: { regimeTributario: "simples_nacional", ufOrigem: "SP" },
      })
    );
    const loaded = carregarConfigAutopilot();
    expect(loaded.filtros.status).toBe("todos");
    expect(loaded.configFiscal.modoSimplificado).toBe(true);
    expect(loaded.configFiscal.margemLucroMinimaPercentual).toBe(15);
    expect(loaded.configFiscal.aliquotaImpostoManualUnico).toBeNull();
  });

  it("agenda corretamente para 11:00 e 18:00 todos os dias sem duplicar janelas executadas", () => {
    const cfg = {
      ...criarConfigAutopilotPadrao(),
      ativo: true,
      objetos: ["Notebook"],
    };

    const manha = new Date(2026, 4, 15, 9, 30, 0);
    expect(obterProximaExecucaoAgendada(cfg, manha).label).toBe("Hoje às 11:00");
    expect(verificarJanelaAgendadaPendente(cfg, manha)).toBeNull();

    const onzeEUm = new Date(2026, 4, 15, 11, 1, 0);
    expect(obterProximaExecucaoAgendada(cfg, onzeEUm).label).toBe("Hoje às 18:00");
    const janela11 = verificarJanelaAgendadaPendente(cfg, onzeEUm);
    expect(janela11).toBe("2026-05-15@11:00");

    const cfgApos11 = marcarJanelaExecutada(cfg, janela11!, onzeEUm);
    expect(verificarJanelaAgendadaPendente(cfgApos11, new Date(2026, 4, 15, 11, 30, 0))).toBeNull();

    const dezoitoECinco = new Date(2026, 4, 15, 18, 5, 0);
    expect(obterProximaExecucaoAgendada(cfgApos11, dezoitoECinco).label).toBe("Amanhã às 11:00");
    expect(verificarJanelaAgendadaPendente(cfgApos11, dezoitoECinco)).toBe("2026-05-15@18:00");
  });

  it("só agenda no Calendário com selo Analisado por IA se CAPAG for A/B E lucro atingir o mínimo exigido (reprovando lucro positivo abaixo do mínimo)", async () => {
    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockImplementation(async (params) => {
      if (params.q === "Notebook") {
        return {
          data: [
            // 1. Órgão Federal DF (CAPAG A+, ICMS DF 20%): custo 30.000 vs 50.000 => lucro 10.000 = 20% (>= 15%) -> APROVADA!
            {
              numeroControlePNCP: "00394460000141-1-000123/2026",
              orgaoEntidade: { razaoSocial: "Ministério da Educação" },
              unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "150001" },
              modalidadeNome: "Pregão Eletrônico",
              numeroCompra: "45",
              anoCompra: 2026,
              objetoCompra: "Aquisição de 10 Notebooks corporativos i5 16GB RAM",
              valorTotalEstimado: 50000,
              dataEncerramentoProposta: "2026-06-20T09:00:00",
            },
            // 2. Estado do Rio de Janeiro (CAPAG D / RRF) -> REPROVADA POR CAPAG
            {
              numeroControlePNCP: "42498600000171-1-000999/2026",
              orgaoEntidade: { razaoSocial: "Secretaria de Estado de Administração do Rio de Janeiro" },
              unidadeOrgao: { municipioNome: "Rio de Janeiro", ufSigla: "RJ", codigoUnidade: "920001" },
              modalidadeNome: "Pregão Eletrônico",
              numeroCompra: "88",
              anoCompra: 2026,
              objetoCompra: "Aquisição de Notebooks",
              valorTotalEstimado: 40000,
              dataEncerramentoProposta: "2026-06-21T10:00:00",
            },
          ],
          totalRegistros: 2,
          totalPaginas: 1,
          numeroPagina: 1,
          resultadoParcial: false,
          avisosPNCP: [],
          source: "pncp_api_real",
        };
      }
      // 3. Órgão Federal SP (CAPAG A+, ICMS SP 18%): custo 7.500 vs 10.000 => imposto 1.800 => lucro 700 = 7% (positivo, porém < 15% mínimo!) -> REPROVADA!
      return {
        data: [
          {
            numeroControlePNCP: "00394460000141-1-000555/2026",
            orgaoEntidade: { razaoSocial: "Universidade Federal de São Paulo" },
            unidadeOrgao: { municipioNome: "São Paulo", ufSigla: "SP", codigoUnidade: "153031" },
            modalidadeNome: "Pregão Eletrônico",
            numeroCompra: "12",
            anoCompra: 2026,
            objetoCompra: "Aquisição de 10 Cadeiras ergonômicas NR17",
            valorTotalEstimado: 10000,
            dataEncerramentoProposta: "2026-06-22T14:00:00",
          },
        ],
        totalRegistros: 1,
        totalPaginas: 1,
        numeroPagina: 1,
        resultadoParcial: false,
        avisosPNCP: [],
        source: "pncp_api_real",
      };
    });

    mockItens.mockImplementation(async (ctrl) => {
      if (ctrl.includes("000123")) {
        return [
          {
            numeroItem: 1,
            descricao: "Notebook corporativo i5 16GB RAM SSD 512GB",
            quantidade: 10,
            unidadeMedida: "UN",
            valorUnitarioEstimado: 5000,
            valorTotal: 50000,
          },
        ];
      }
      return [
        {
          numeroItem: 1,
          descricao: "Cadeira ergonômica NR17 presidente",
          quantidade: 10,
          unidadeMedida: "UN",
          valorUnitarioEstimado: 1000,
          valorTotal: 10000,
        },
      ];
    });

    mockApiFetch.mockImplementation(async (url, init) => {
      const body: Record<string, any> =
        typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body || {});
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              descricaoProduto: body.numeroControlePNCP?.includes("000123")
                ? "Notebook corporativo i5 16GB"
                : "Cadeira ergonômica NR17",
              prazoEntrega: "15 dias úteis",
              prazoPagamento: "30 dias",
              pontosPositivos: ["Especificação padrão de mercado"],
              pontosAlerta: [],
              documentosExigidos: ["CND Federal", "FGTS"],
              identificacaoCertame: {
                orgaoComprador: body.numeroControlePNCP?.includes("000123")
                  ? "Ministério da Educação"
                  : "Universidade Federal de São Paulo",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: body.numeroControlePNCP?.includes("000123")
                  ? "PE 45/2026"
                  : "PE 12/2026",
                dataHoraSessao: body.numeroControlePNCP?.includes("000123")
                  ? "20/06/2026 09:00"
                  : "22/06/2026 14:00",
              },
            },
          }),
        } as any;
      }

      if (String(url).includes("/api/autopilot/competitiveness")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            competitiveness: {
              amostraAnalisada: 5,
              descontoMedioHistoricoPct: 12,
              descontoMinPct: 8,
              descontoMaxPct: 18,
              fonteConsulta: "pncp_orgao",
            },
          }),
        } as any;
      }

      if (String(url).includes("/api/autopilot/server-sync")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true }),
        } as any;
      }

      const ehNotebook = String(body.produto || "").toLowerCase().includes("notebook");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          quote: ehNotebook
            ? {
                produtoPesquisado: "Notebook i5 16GB",
                precoUnitarioMinimo: 2900,
                precoUnitarioMedio: 3000, // 10 x 3.000 = 30.000; DF 20% = 10.000 => Lucro >= 15%
                fontePrincipal: "Mercado Livre",
                origemPesquisa: "busca_web_tempo_real",
                ofertas: [
                  {
                    fonte: "Mercado Livre",
                    titulo: "Notebook i5 16GB SSD 512GB",
                    precoUnitario: 3000,
                    url: "https://lista.mercadolivre.com.br/notebook-i5-16gb",
                    confiabilidade: "alta",
                  },
                ],
                fontesWeb: [
                  {
                    titulo: "Mercado Livre — Notebook i5 16GB",
                    url: "https://lista.mercadolivre.com.br/notebook-i5-16gb",
                  },
                ],
                observacaoCotacao: "Oferta ativa com envio imediato.",
              }
            : {
                produtoPesquisado: "Cadeira ergonômica NR17",
                precoUnitarioMinimo: 720,
                precoUnitarioMedio: 750, // Lucro < 15% mínimo
                fontePrincipal: "Shopee",
                origemPesquisa: "busca_web_tempo_real",
                ofertas: [
                  {
                    fonte: "Shopee",
                    titulo: "Cadeira NR17",
                    precoUnitario: 750,
                    url: "https://shopee.com.br/search?keyword=cadeira+nr17",
                    confiabilidade: "alta",
                  },
                ],
                fontesWeb: [
                  {
                    titulo: "Shopee — Cadeira NR17",
                    url: "https://shopee.com.br/search?keyword=cadeira+nr17",
                  },
                ],
                observacaoCotacao: "Lucro positivo mas abaixo do piso de 15%.",
              },
        }),
      } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Notebook", "Cadeira ergonômica"],
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, ""),
    };

    const summary = await executarVarreduraAutopilot(config);

    expect(summary.totalEncontrado).toBe(3);
    expect(summary.aprovadas).toBe(1);
    expect(summary.reprovadasCapag).toBe(1);
    expect(summary.reprovadasMargem).toBe(1);
    expect(summary.erros).toBe(0);

    const calendarioSalvo = JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]");
    expect(calendarioSalvo).toHaveLength(1);
    expect(calendarioSalvo[0].orgao).toBe("Ministério da Educação");
    expect(calendarioSalvo[0].noCalendario).toBe(true);
    expect(calendarioSalvo[0].analisadoPorIA).toBe(true);
    expect(ehDisputaAnalisadaPorIA(calendarioSalvo[0])).toBe(true);
    expect(calendarioSalvo[0].observacoes).toContain("[Analisado por IA");
  });

  it("descarta palavras negativas antes de chamar a IA, prioriza catálogo próprio, agenda com selo de risco de armadilha e salva Kit Pré-Preparado", async () => {
    const { buscarKitPrePreparado } = await import("./autopilotIntelligence");
    const { obterRiscoArmadilhasDisputa } = await import("./disputaSync");

    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockResolvedValue({
      data: [
        // Deve ser descartada pela palavra negativa "locação" antes de chamar a IA
        {
          numeroControlePNCP: "00394460000141-1-000801/2026",
          orgaoEntidade: { razaoSocial: "Ministério da Fazenda" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "170001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "801",
          anoCompra: 2026,
          objetoCompra: "Serviço de locação de notebooks corporativos",
          valorTotalEstimado: 80000,
          dataEncerramentoProposta: "2026-06-25T10:00:00",
        },
        // Deve ser analisada, cotada pela Tabela Própria e agendada com Selo de Risco Alto (amostra)
        {
          numeroControlePNCP: "00394460000141-1-000802/2026",
          orgaoEntidade: { razaoSocial: "Ministério da Saúde" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "250001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "802",
          anoCompra: 2026,
          objetoCompra: "Aquisição de 10 Notebooks Core i5 16GB com entrega imediata",
          valorTotalEstimado: 55000,
          dataEncerramentoProposta: "2026-06-26T10:00:00",
        },
      ],
      totalRegistros: 2,
      totalPaginas: 1,
      numeroPagina: 1,
      resultadoParcial: false,
      avisosPNCP: [],
      source: "pncp_api_real",
    });

    mockItens.mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Notebook Core i5 16GB SSD 512GB",
        quantidade: 10,
        unidadeMedida: "UN",
        valorUnitarioEstimado: 5500,
        valorTotal: 55000,
      },
    ]);

    let chamouQuoteWeb = false;
    mockApiFetch.mockImplementation(async (url) => {
      if (String(url).includes("/api/autopilot/quote-price")) {
        chamouQuoteWeb = true;
      }
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              descricaoProduto: "Notebook Core i5 16GB",
              prazoEntrega: "5 dias corridos",
              prazoPagamento: "30 dias",
              pontosPositivos: [],
              pontosAlerta: ["Obrigatória apresentação de amostra em 48 horas"],
              documentosNecessarios: ["Atestado de capacidade técnica"],
              identificacaoCertame: {
                orgaoComprador: "Ministério da Saúde",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: "PE 802/2026",
                dataHoraSessao: "26/06/2026 10:00",
              },
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/competitiveness")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            competitiveness: {
              amostraAnalisada: 6,
              descontoMedioHistoricoPct: 14,
              descontoMinPct: 6,
              descontoMaxPct: 22,
              fonteConsulta: "pncp_orgao",
            },
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Notebook"],
      palavrasNegativas: ["locação"],
      catalogoFornecedores: [
        {
          id: "forn-1",
          produto: "Notebook Core i5 16GB SSD 512GB",
          custoUnitario: 2600,
          fornecedor: "Distribuidora Alfa",
          unidade: "UN",
          atualizadoEm: new Date().toISOString(),
        },
      ],
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "BA"),
    };

    const summary = await executarVarreduraAutopilot(config);

    expect(summary.descartadasNegativas).toBe(1);
    expect(summary.totalEncontrado).toBe(1);
    expect(summary.aprovadas).toBe(1);
    expect(chamouQuoteWeb).toBe(false);

    const res = summary.resultados[0];
    expect(res.origemCustoPrincipal).toBe("tabela_propria");
    expect(res.radarArmadilhas?.nivelRisco).toBe("alto");
    expect(res.calculoFrete?.valorTotalLogistica).toBeGreaterThan(0);
    expect(res.competitividade?.amostraAnalisada).toBe(6);
    expect(res.kitPrePreparado).toBeDefined();

    // Deve ter agendado no Calendário COM selo de alerta de risco visível e Kit salvo pelo ID do Calendário
    const calendarioSalvo = JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]");
    expect(calendarioSalvo).toHaveLength(1);
    const riscoCalendario = obterRiscoArmadilhasDisputa(calendarioSalvo[0]);
    expect(riscoCalendario?.nivelRiscoArmadilhas).toBe("alto");

    const kitNoCalendario = buscarKitPrePreparado([calendarioSalvo[0].id]);
    expect(kitNoCalendario).not.toBeNull();
    expect(kitNoCalendario?.armadilhas.length).toBeGreaterThan(0);
  });

  it("vem ativado automaticamente por padrão às 11:00 e 18:00 assim que o usuário adiciona objetos", () => {
    const padrao = criarConfigAutopilotPadrao();
    expect(padrao.ativo).toBe(true);
    expect(padrao.pausadoManualmente).toBe(false);
    expect(padrao.horariosAgendados).toEqual(["11:00", "18:00"]);

    // Sem objetos ainda não dispara janela
    expect(verificarJanelaAgendadaPendente(padrao, new Date(2026, 4, 15, 11, 5, 0))).toBeNull();

    // Com objeto cadastrado dispara automaticamente sem precisar clicar em "Ativar"
    const comObjeto = { ...padrao, objetos: ["Celular"] };
    expect(verificarJanelaAgendadaPendente(comObjeto, new Date(2026, 4, 15, 11, 5, 0))).toBe(
      "2026-05-15@11:00"
    );
  });

  it("NUNCA cota produtos não solicitados e descarta serviços quando o usuário pediu apenas um produto", async () => {
    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockResolvedValue({
      data: [
        // Serviço sobre celular -> deve ser descartado pois o usuário pediu produto "Celular" (sem precisar de palavra negativa)
        {
          numeroControlePNCP: "00394460000141-1-000901/2026",
          orgaoEntidade: { razaoSocial: "Ministério da Justiça" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "200001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "901",
          anoCompra: 2026,
          objetoCompra: "Contratação de serviço de manutenção e locação de celular",
          valorTotalEstimado: 40000,
          dataEncerramentoProposta: "2026-06-28T10:00:00",
        },
        // Edital genérico cujos itens do TR são apenas Papel A4 e Cadeira -> fora do escopo, NÃO pode cotar!
        {
          numeroControlePNCP: "00394460000141-1-000902/2026",
          orgaoEntidade: { razaoSocial: "Ministério da Educação" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "150001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "902",
          anoCompra: 2026,
          objetoCompra: "Aquisição de celular e equipamentos administrativos diversos",
          valorTotalEstimado: 25000,
          dataEncerramentoProposta: "2026-06-29T10:00:00",
        },
      ],
      totalRegistros: 2,
      totalPaginas: 1,
      numeroPagina: 1,
      resultadoParcial: false,
      avisosPNCP: [],
      source: "pncp_api_real",
    });

    mockItens.mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Papel Sulfite A4 75g branco",
        quantidade: 100,
        unidadeMedida: "RESMA",
        valorUnitarioEstimado: 30,
        valorTotal: 3000,
      },
      {
        numeroItem: 2,
        descricao: "Cadeira giratória de escritório",
        quantidade: 20,
        unidadeMedida: "UN",
        valorUnitarioEstimado: 1100,
        valorTotal: 22000,
      },
    ]);

    let chamouQuotePrice = false;
    mockApiFetch.mockImplementation(async (url) => {
      if (String(url).includes("/api/autopilot/quote-price")) {
        chamouQuotePrice = true;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Celular"],
      palavrasNegativas: [],
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
    };

    const summary = await executarVarreduraAutopilot(config);

    expect(summary.descartadasForaEscopo).toBe(2);
    expect(summary.aprovadas).toBe(0);
    expect(summary.resultados).toHaveLength(0);
    expect(chamouQuotePrice).toBe(false);
  });

  it("não agenda no Calendário e sinaliza sem_fonte_confiavel quando a IA não encontra site/canal real de preço", async () => {
    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockResolvedValue({
      data: [
        {
          numeroControlePNCP: "00394460000141-1-000950/2026",
          orgaoEntidade: { razaoSocial: "Ministério das Comunicações" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "410001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "950",
          anoCompra: 2026,
          objetoCompra: "Aquisição de 10 Smartphones corporativos 256GB",
          valorTotalEstimado: 25000,
          dataEncerramentoProposta: "2026-06-30T10:00:00",
        },
      ],
      totalRegistros: 1,
      totalPaginas: 1,
      numeroPagina: 1,
      resultadoParcial: false,
      avisosPNCP: [],
      source: "pncp_api_real",
    });

    mockItens.mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Smartphone corporativo 256GB 5G",
        quantidade: 10,
        unidadeMedida: "UN",
        valorUnitarioEstimado: 2500,
        valorTotal: 25000,
      },
    ]);

    mockApiFetch.mockImplementation(async (url) => {
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              descricaoProduto: "Smartphone corporativo 256GB",
              prazoEntrega: "15 dias",
              prazoPagamento: "30 dias",
              pontosPositivos: [],
              pontosAlerta: [],
              documentosExigidos: ["CND Federal"],
              identificacaoCertame: {
                orgaoComprador: "Ministério das Comunicações",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: "PE 950/2026",
                dataHoraSessao: "30/06/2026 10:00",
              },
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/quote-price")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quote: {
              produtoPesquisado: "Smartphone corporativo 256GB",
              tipoObjeto: "produto",
              fonteConfiavel: false,
              precoUnitarioMinimo: null,
              precoUnitarioMedio: null,
              fontePrincipal: "Nenhuma fonte real encontrada",
              canalPrincipal: "Nenhuma fonte real encontrada",
              urlCanalPrincipal: null,
              origemPesquisa: "sem_fonte",
              motivoIndisponibilidadeFonte:
                "Nenhum anúncio verificado com preço real compatível encontrado.",
              ofertas: [],
              fontesWeb: [],
              observacaoCotacao: "Faltou fonte real de preço.",
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/competitiveness")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            competitiveness: {
              amostraAnalisada: 0,
              descontoMedioHistoricoPct: null,
              descontoMinPct: null,
              descontoMaxPct: null,
              fonteConsulta: "indisponivel",
            },
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Celular"],
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
    };

    const summary = await executarVarreduraAutopilot(config);

    expect(summary.aprovadas).toBe(0);
    expect(summary.semFonteConfiavel).toBe(1);
    expect(summary.resultados).toHaveLength(1);
    expect(summary.resultados[0].decisao).toBe("sem_fonte_confiavel");
    expect(summary.resultados[0].agendadaNoCalendario).toBe(false);
    expect(summary.resultados[0].motivoDecisao).toMatch(/nenhum an[uú]ncio|sem fonte/i);

    const calendarioSalvo = JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]");
    expect(calendarioSalvo).toHaveLength(0);
  });

  it("cota disputas de serviço com tipoObjeto='servico' e frete físico zerado quando o usuário solicita serviço", async () => {
    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockResolvedValue({
      data: [
        {
          numeroControlePNCP: "00394460000141-1-000977/2026",
          orgaoEntidade: { razaoSocial: "Ministério do Planejamento" },
          unidadeOrgao: { municipioNome: "Brasília", ufSigla: "DF", codigoUnidade: "201001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "977",
          anoCompra: 2026,
          objetoCompra: "Serviço de manutenção preventiva de ar condicionado split",
          valorTotalEstimado: 60000,
          dataEncerramentoProposta: "2026-07-02T10:00:00",
        },
      ],
      totalRegistros: 1,
      totalPaginas: 1,
      numeroPagina: 1,
      resultadoParcial: false,
      avisosPNCP: [],
      source: "pncp_api_real",
    });

    mockItens.mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Serviço de manutenção preventiva mensal de ar condicionado",
        quantidade: 12,
        unidadeMedida: "MES",
        valorUnitarioEstimado: 5000,
        valorTotal: 60000,
      },
    ]);

    let tipoEnviadoAoQuote: string | undefined;
    mockApiFetch.mockImplementation(async (url, init) => {
      const body: Record<string, any> =
        typeof init?.body === "string" ? JSON.parse(init.body) : (init?.body || {});
      if (String(url).includes("/api/autopilot/quote-price")) {
        tipoEnviadoAoQuote = body.tipoObjeto;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quote: {
              produtoPesquisado: "Serviço de manutenção preventiva de ar condicionado",
              tipoObjeto: "servico",
              fonteConfiavel: true,
              precoUnitarioMinimo: 2700,
              precoUnitarioMedio: 2900,
              fontePrincipal: "PNCP (Contratos Similares)",
              canalPrincipal: "PNCP (Contratos Similares)",
              urlCanalPrincipal: "https://pncp.gov.br/app/editais/00394460000141/2025/44",
              origemPesquisa: "pncp_servicos",
              ofertas: [
                {
                  fonte: "PNCP (Contratos Similares)",
                  titulo: "Manutenção de ar condicionado homologada",
                  precoUnitario: 2900,
                  url: "https://pncp.gov.br/app/editais/00394460000141/2025/44",
                  confiabilidade: "alta",
                },
              ],
              fontesWeb: [
                {
                  titulo: "PNCP — Contrato similar",
                  url: "https://pncp.gov.br/app/editais/00394460000141/2025/44",
                },
              ],
              observacaoCotacao: "Baseado em contratos públicos homologados no PNCP.",
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              descricaoProduto: "Serviço de manutenção preventiva de ar condicionado",
              prazoEntrega: "Início em 15 dias",
              prazoPagamento: "30 dias",
              pontosPositivos: [],
              pontosAlerta: [],
              documentosExigidos: ["CND Federal"],
              identificacaoCertame: {
                orgaoComprador: "Ministério do Planejamento",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: "PE 977/2026",
                dataHoraSessao: "02/07/2026 10:00",
              },
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/competitiveness")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            competitiveness: {
              amostraAnalisada: 3,
              descontoMedioHistoricoPct: 10,
              descontoMinPct: 5,
              descontoMaxPct: 15,
              fonteConsulta: "pncp_orgao",
            },
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Serviço de manutenção de ar condicionado"],
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
    };

    const summary = await executarVarreduraAutopilot(config);

    expect(tipoEnviadoAoQuote).toBe("servico");
    expect(summary.aprovadas).toBe(1);
    expect(summary.resultados[0].cotacao?.tipoObjeto).toBe("servico");
    expect(summary.resultados[0].calculoFrete?.valorFreteTotal).toBe(0);
    expect(summary.resultados[0].cotacao?.canalPrincipal).toBe("PNCP (Contratos Similares)");
  });

  it("ordena ofertas multi-marketplace por menor preco, recalcula lucro ao trocar produto, remove do Calendario ao descartar e pesquisa mais lojas sem duplicar", async () => {
    const mockBuscar = vi.mocked(buscarContratacoesPncp);
    const mockItens = vi.mocked(listarItensCompraPncp);
    const mockApiFetch = vi.mocked(apiFetch);

    mockBuscar.mockResolvedValue({
      data: [
        {
          numeroControlePNCP: "00394460000141-1-000991/2026",
          orgaoEntidade: { razaoSocial: "Universidade Federal do Paraná" },
          unidadeOrgao: { municipioNome: "Curitiba", ufSigla: "PR", codigoUnidade: "153079" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "991",
          anoCompra: 2026,
          objetoCompra: "Aquisição de 10 Notebooks corporativos Core i5 16GB RAM SSD 512GB",
          valorTotalEstimado: 52000,
          dataEncerramentoProposta: "2026-07-10T10:00:00",
        },
      ],
      totalRegistros: 1,
      totalPaginas: 1,
      numeroPagina: 1,
      resultadoParcial: false,
      avisosPNCP: [],
      source: "pncp_api_real",
    });

    mockItens.mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Notebook corporativo Core i5 16GB RAM SSD 512GB tela 15.6 Full HD",
        quantidade: 10,
        unidadeMedida: "UN",
        valorUnitarioEstimado: 5200,
        valorTotal: 52000,
      },
    ]);

    let canaisEnviadosNaSegundaBusca: string[] | undefined;
    let chamadasQuote = 0;

    mockApiFetch.mockImplementation(async (url, init) => {
      const body: Record<string, any> =
        typeof init?.body === "string" ? JSON.parse(init.body) : init?.body || {};
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              descricaoProduto: "Notebook i5 16GB RAM SSD 512GB tela 15.6",
              especificacoesTecnicas: [
                "Processador Intel Core i5 13ª geração ou superior",
                "16GB RAM DDR4 e SSD 512GB NVMe",
              ],
              prazoEntrega: "20 dias úteis",
              prazoPagamento: "30 dias",
              pontosPositivos: ["Especificação padrão de mercado"],
              pontosAlerta: [],
              documentosExigidos: ["CND Federal"],
              identificacaoCertame: {
                orgaoComprador: "Universidade Federal do Paraná",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: "PE 991/2026",
                dataHoraSessao: "10/07/2026 10:00",
              },
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/quote-price")) {
        chamadasQuote += 1;
        if (chamadasQuote === 1) {
          // Propositalmente fora de ordem para validar ordenação crescente e seleção do menor preço
          return {
            ok: true,
            status: 200,
            json: async () => ({
              quote: {
                produtoPesquisado: "Notebook i5 16GB RAM SSD 512GB",
                tipoObjeto: "produto",
                fonteConfiavel: true,
                precoUnitarioMinimo: 2799,
                precoUnitarioMedio: 3200,
                fontePrincipal: "Kabum",
                canalPrincipal: "Kabum",
                urlCanalPrincipal: "https://www.kabum.com.br/produto/nb-i5-16gb",
                origemPesquisa: "busca_web_tempo_real",
                totalCanaisUnicos: 3,
                ofertas: [
                  {
                    fonte: "Amazon Brasil",
                    titulo: "Notebook Dell Latitude i5 16GB SSD 512GB",
                    precoUnitario: 3499,
                    url: "https://www.amazon.com.br/dp/B0DELL512",
                    confiabilidade: "alta",
                    atendeEspecificacaoEdital: "total",
                    destaquesTecnicos: [
                      { rotulo: "Configuração", texto: "i5 13ª gen, 16GB RAM, SSD 512GB" },
                    ],
                  },
                  {
                    fonte: "Kabum",
                    titulo: "Notebook Lenovo IdeaPad Slim i5 16GB 512GB",
                    precoUnitario: 2799,
                    parcelamento: "R$ 279,90/mês 10x",
                    avaliacao: 4.8,
                    totalAvaliacoes: "120",
                    url: "https://www.kabum.com.br/produto/nb-i5-16gb",
                    confiabilidade: "alta",
                    atendeEspecificacaoEdital: "total",
                    destaquesTecnicos: [
                      { rotulo: "Configuração", texto: "Core i5, 16GB RAM, SSD 512GB NVMe" },
                    ],
                  },
                  {
                    fonte: "Magalu",
                    titulo: "Notebook Acer Aspire 5 i5 16GB 512GB",
                    precoUnitario: 3150,
                    url: "https://www.magazineluiza.com.br/notebook-acer-i5/p/12345",
                    confiabilidade: "alta",
                    atendeEspecificacaoEdital: "total",
                    destaquesTecnicos: [
                      { rotulo: "Configuração", texto: "Tela 15.6 Full HD, 16GB RAM" },
                    ],
                  },
                ],
                fontesWeb: [
                  { titulo: "Kabum", url: "https://www.kabum.com.br/produto/nb-i5-16gb" },
                  { titulo: "Magalu", url: "https://www.magazineluiza.com.br/notebook-acer-i5/p/12345" },
                  { titulo: "Amazon", url: "https://www.amazon.com.br/dp/B0DELL512" },
                ],
                observacaoCotacao: "Cotação em 3 lojas reais.",
              },
            }),
          } as any;
        }
        // Segunda chamada: pesquisarMaisOfertasDisputa
        canaisEnviadosNaSegundaBusca = body.canaisJaListados;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quote: {
              produtoPesquisado: "Notebook i5 16GB RAM SSD 512GB",
              tipoObjeto: "produto",
              fonteConfiavel: true,
              precoUnitarioMinimo: 2650,
              precoUnitarioMedio: 2650,
              fontePrincipal: "Fast Shop",
              canalPrincipal: "Fast Shop",
              urlCanalPrincipal: "https://www.fastshop.com.br/notebook-vaio-fe15",
              origemPesquisa: "busca_web_tempo_real",
              ofertas: [
                {
                  fonte: "Fast Shop",
                  titulo: "Notebook Vaio FE15 Core i5 16GB SSD 512GB",
                  precoUnitario: 2650,
                  url: "https://www.fastshop.com.br/notebook-vaio-fe15",
                  confiabilidade: "alta",
                  atendeEspecificacaoEdital: "total",
                },
                // Duplicata de URL que deve ser ignorada no merge
                {
                  fonte: "Kabum",
                  titulo: "Notebook Lenovo IdeaPad Slim i5 16GB 512GB",
                  precoUnitario: 2799,
                  url: "https://www.kabum.com.br/produto/nb-i5-16gb",
                  confiabilidade: "alta",
                },
              ],
              fontesWeb: [
                { titulo: "Fast Shop", url: "https://www.fastshop.com.br/notebook-vaio-fe15" },
              ],
              observacaoCotacao: "Nova loja encontrada.",
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/competitiveness")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            competitiveness: {
              amostraAnalisada: 4,
              descontoMedioHistoricoPct: 10,
              descontoMinPct: 5,
              descontoMaxPct: 15,
              fonteConsulta: "pncp_orgao",
            },
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Notebook"],
      descontoAtacadoPercentual: 0,
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
    };

    const summary = await executarVarreduraAutopilot(config);
    expect(summary.aprovadas).toBe(1);

    const disputa = summary.resultados[0];
    // 1. Ofertas ordenadas crescente e padrão no menor preço (KaBuM! R$ 2.799)
    expect(disputa.ofertaSelecionadaIndex).toBe(0);
    expect(disputa.revisaoUsuario).toBe("pendente");
    expect(disputa.cotacao?.ofertas.map((o) => o.precoUnitario)).toEqual([2799, 3150, 3499]);
    expect(disputa.cotacao?.canalPrincipal).toBe("KaBuM!");
    expect(disputa.especificacoesEdital?.length).toBeGreaterThan(0);

    const lucroMenorPreco = disputa.calculoFiscal!.lucroLiquidoTotal;

    // 2. Usuário seleciona a 3ª oferta (Amazon Brasil R$ 3.499) -> lucro deve cair imediatamente
    salvarResultadosAutopilot([disputa]);
    const recalculado = recalcularDisputaPorOferta(disputa, 2, config);
    expect(recalculado.ofertaSelecionadaIndex).toBe(2);
    expect(recalculado.cotacao?.canalPrincipal).toBe("Amazon Brasil");
    expect(recalculado.cotacao?.urlCanalPrincipal).toBe("https://www.amazon.com.br/dp/B0DELL512");
    expect(recalculado.calculoFiscal!.lucroLiquidoTotal).toBeLessThan(lucroMenorPreco);

    // 3. Pesquisar mais lojas envia canais já listados e mescla Fast Shop sem duplicar KaBuM!
    const maisLojas = await pesquisarMaisOfertasDisputa(recalculado, config);
    expect(maisLojas.novasOfertasCount).toBe(1);
    expect(canaisEnviadosNaSegundaBusca?.length).toBe(3);
    expect(maisLojas.atualizado.cotacao?.ofertas.map((o) => o.precoUnitario)).toEqual([
      2650, 2799, 3150, 3499,
    ]);
    // Mantém selecionada a oferta Amazon Brasil (agora índice 3)
    expect(maisLojas.atualizado.ofertaSelecionadaIndex).toBe(3);

    // 4. Usuário decide que "Não vale a pena" -> remove do Calendário
    const descartada = aplicarRevisaoUsuarioDisputa(maisLojas.atualizado, "descartada", config);
    expect(descartada.revisaoUsuario).toBe("descartada");
    expect(descartada.agendadaNoCalendario).toBe(false);
    expect(JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]")).toHaveLength(0);

    // 5. Usuário muda de ideia e confirma -> volta ao Calendário com status confirmada
    const confirmada = aplicarRevisaoUsuarioDisputa(descartada, "confirmada", config);
    expect(confirmada.revisaoUsuario).toBe("confirmada");
    expect(confirmada.agendadaNoCalendario).toBe(true);
    expect(JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]")).toHaveLength(1);
  });

  it("descarta ofertas parciais mesmo mais baratas e escolhe o menor preço estritamente 100% compatível", async () => {
    const pncpMod = await import("./pncpClient");
    const aiMod = await import("./aiClientHelper");

    vi.mocked(pncpMod.buscarContratacoesPncp).mockResolvedValue({
      data: [
        {
          numeroControlePNCP: "00394460000141-1-009100/2026",
          orgaoEntidade: { razaoSocial: "Ministério da Educação", cnpj: "00394460000141" },
          unidadeOrgao: { ufSigla: "DF", municipioNome: "Brasília", codigoUnidade: "150001" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "100",
          anoCompra: 2026,
          objetoCompra: "Aquisição de 10 Notebooks Core i5 16GB RAM SSD 512GB",
          valorTotalEstimado: 50000,
          dataEncerramentoProposta: "2026-09-10T10:00:00",
        },
      ],
      totalRegistros: 1,
      totalPaginas: 1,
      paginaAtual: 1,
    } as any);

    vi.mocked(pncpMod.listarItensCompraPncp).mockResolvedValue([
      {
        numeroItem: 1,
        descricao: "Notebook Core i5 16GB RAM SSD 512GB Full HD",
        quantidade: 10,
        unidadeMedida: "UN",
        valorUnitarioEstimado: 5000,
        valorTotal: 50000,
      },
    ]);

    vi.mocked(aiMod.apiFetch).mockImplementation(async (url: string) => {
      if (String(url).includes("/api/analyze-edital")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            analysis: {
              resumoObjeto: "Notebooks Core i5 16GB",
              descricaoProduto: "Notebook Core i5 16GB RAM SSD 512GB Full HD",
              viabilidadeFinanceira: { valorEstimado: "R$ 50.000,00" },
              identificacaoCertame: {
                orgaoComprador: "Ministério da Educação",
                modalidade: "Pregão Eletrônico",
                identificacaoNumerica: "PE 100/2026",
              },
            },
          }),
        } as any;
      }
      if (String(url).includes("/api/autopilot/quote-price")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            quote: {
              produtoPesquisado: "Notebook Core i5 16GB RAM SSD 512GB",
              tipoObjeto: "produto",
              fonteConfiavel: true,
              precoUnitarioMinimo: 1900,
              precoUnitarioMedio: 2500,
              fontePrincipal: "Shopee",
              canalPrincipal: "Shopee",
              urlCanalPrincipal: "https://shopee.com.br/nb-parcial-8gb",
              origemPesquisa: "busca_web_tempo_real",
              ofertas: [
                {
                  // Mais barato, porém PARCIAL (só 8GB RAM) -> DEVE SER DESCARTADO!
                  fonte: "Shopee",
                  titulo: "Notebook Core i5 8GB RAM SSD 256GB (Parcial)",
                  precoUnitario: 1900,
                  url: "https://shopee.com.br/nb-parcial-8gb",
                  confiabilidade: "media",
                  atendeEspecificacaoEdital: "parcial",
                },
                {
                  // 100% compatível caro
                  fonte: "Amazon Brasil",
                  titulo: "Notebook Premium Core i5 16GB SSD 512GB",
                  precoUnitario: 3400,
                  url: "https://www.amazon.com.br/dp/NB16GB-CARO",
                  confiabilidade: "alta",
                  atendeEspecificacaoEdital: "total",
                },
                {
                  // 100% compatível MAIS BARATO -> DEVE SER ESCOLHIDO!
                  fonte: "Mercado Livre",
                  titulo: "Notebook Econômico Core i5 16GB SSD 512GB Full HD",
                  precoUnitario: 2390,
                  url: "https://www.mercadolivre.com.br/nb-economico-16gb/p/MLB123",
                  confiabilidade: "alta",
                  atendeEspecificacaoEdital: "total",
                },
              ],
              fontesWeb: [
                { titulo: "Mercado Livre", url: "https://www.mercadolivre.com.br/nb-economico-16gb/p/MLB123" },
              ],
              observacaoCotacao: "Pesquisa multi-lojas.",
            },
          }),
        } as any;
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as any;
    });

    const config = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["Notebook"],
      descontoAtacadoPercentual: 0,
      configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
    };

    const summary = await executarVarreduraAutopilot(config);
    expect(summary.aprovadas).toBe(1);
    const disputa = summary.resultados[0];

    // Oferta parcial (R$ 1.900) foi eliminada; sobraram só as 100% compatíveis ordenadas por menor preço
    expect(disputa.cotacao?.ofertas).toHaveLength(2);
    expect(disputa.cotacao?.ofertas.map((o) => o.precoUnitario)).toEqual([2390, 3400]);
    expect(disputa.cotacao?.canalPrincipal).toBe("Mercado Livre");
    expect(disputa.cotacao?.precoUnitarioMinimo).toBe(2390);
  });

  it("apaga individualmente uma cotação, bloqueia retorno nas buscas seguintes e respeita opção do Calendário", async () => {
    const pncpMod = await import("./pncpClient");
    const aiMod = await import("./aiClientHelper");

    const disputaBase = {
      id: "00394460000141-1-009200/2026",
      analisadoEm: new Date().toISOString(),
      objetoBuscado: "Notebook",
      orgao: "Ministério da Ciência",
      municipio: "Brasília",
      uf: "DF",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      uasg: "240001",
      numeroCompra: "PE 200/2026",
      objetoCompra: "Aquisição de 5 Notebooks",
      dataHoraDisputa: "15/09/2026 10:00",
      valorEstimadoTotal: 25000,
      quantidadeReferencia: 5,
      unidadeReferencia: "UN",
      linkPNCP: "https://pncp.gov.br/app/editais/00394460000141/2026/9200",
      numeroControlePNCP: "00394460000141-1-009200/2026",
      notaCapag: "A+" as const,
      capagStatusPagador: "Excelente Pagador",
      capagEnteNome: "União Federal",
      decisao: "aprovada_calendario" as const,
      motivoDecisao: "Aprovada.",
      agendadaNoCalendario: true,
    };

    const disputaOutra = {
      ...disputaBase,
      id: "00394460000141-1-009201/2026",
      numeroControlePNCP: "00394460000141-1-009201/2026",
      numeroCompra: "PE 201/2026",
      linkPNCP: "https://pncp.gov.br/app/editais/00394460000141/2026/9201",
    };

    salvarResultadosAutopilot([disputaBase, disputaOutra]);

    const { resultadosAtualizados, configAtualizada } = excluirResultadoAutopilot(disputaBase, {
      removerDoCalendario: false,
    });

    expect(resultadosAtualizados).toHaveLength(1);
    expect(resultadosAtualizados[0].id).toBe(disputaOutra.id);
    expect(carregarResultadosAutopilot()).toHaveLength(1);
    expect(ehDisputaExcluida(disputaBase, configAtualizada.disputasExcluidas)).toBe(true);

    // Nova varredura recebendo a disputa apagada do PNCP deve ignorá-la sem chamar a IA
    vi.mocked(pncpMod.buscarContratacoesPncp).mockResolvedValue({
      data: [
        {
          numeroControlePNCP: disputaBase.numeroControlePNCP,
          orgaoEntidade: { razaoSocial: disputaBase.orgao, cnpj: "00394460000141" },
          unidadeOrgao: { ufSigla: "DF", municipioNome: "Brasília" },
          modalidadeNome: "Pregão Eletrônico",
          numeroCompra: "200",
          anoCompra: 2026,
          objetoCompra: disputaBase.objetoCompra,
          valorTotalEstimado: 25000,
        },
      ],
      totalRegistros: 1,
      totalPaginas: 1,
      paginaAtual: 1,
    } as any);

    vi.mocked(aiMod.apiFetch).mockClear();
    const novaVarredura = await executarVarreduraAutopilot({
      ...configAtualizada,
      objetos: ["Notebook"],
    });
    expect(novaVarredura.totalEncontrado).toBe(0);
    expect(novaVarredura.resultados).toHaveLength(0);
  });
});



