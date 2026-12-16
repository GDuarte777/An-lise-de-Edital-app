// @vitest-environment jsdom
import { StrictMode, useEffect, useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RadarAutopilotTab from "./RadarAutopilotTab";
import CalendarTab from "./CalendarTab";
import {
  agendarDisputaAutopilotNoCalendario,
  carregarConfigAutopilot,
} from "../utils/radarAutopilot";

describe("RadarAutopilotTab (Imposto Único por Estado, Lucro Mínimo e Status Completo) e Selo IA no Calendário", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it("exibe campo de Lucro Mínimo, apenas 1 campo único opcional de Imposto, e permite múltiplos objetos", () => {
    render(
      <RadarAutopilotTab
        allUfs={[
          { sigla: "SP", nome: "São Paulo" },
          { sigla: "BA", nome: "Bahia" },
        ]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: ["BA"],
          cidadeOrgao: "Salvador",
          modalidades: ["6"],
          fontes: ["3"],
          status: "recebendo_proposta",
          valorMin: "5000",
          valorMax: "100000",
          periodDays: 30,
        }}
      />
    );

    // Adiciona múltiplos objetos separados por vírgula
    const inputObjeto = screen.getByLabelText(/Novo produto ou objeto/i);
    fireEvent.change(inputObjeto, {
      target: { value: "Notebook i5, Impressora laser, Cadeira ergonômica" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Adicionar Objeto/i }));

    expect(screen.getByText("Notebook i5")).toBeTruthy();
    expect(screen.getByText("Impressora laser")).toBeTruthy();
    expect(screen.getByText("Cadeira ergonômica")).toBeTruthy();

    // Já entra em modo automático diário (11:00 e 18:00) ao cadastrar objetos, sem exigir clique manual
    expect(screen.getByText(/Automático diário às 11:00 e 18:00/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Pausar 11h \/ 18h/i })).toBeTruthy();

    // Não existe seletor de Regime Tributário nem campos separados de DAS/PIS/COFINS
    expect(screen.queryByLabelText(/Regime tributário/i)).toBeNull();
    expect(screen.queryByLabelText(/Alíquota DAS/i)).toBeNull();
    expect(screen.queryByLabelText(/PIS e COFINS/i)).toBeNull();

    // Existe campo Lucro Mínimo (%) e apenas 1 campo Imposto (%) opcional (em branco = automático por estado)
    const inputLucroMin = screen.getByLabelText("Lucro Mínimo (%)") as HTMLInputElement;
    expect(inputLucroMin.value).toBe("15");
    fireEvent.change(inputLucroMin, { target: { value: "20" } });
    expect(inputLucroMin.value).toBe("20");

    const inputImpostoUnico = screen.getByLabelText("Imposto (%)") as HTMLInputElement;
    expect(inputImpostoUnico.value).toBe("");
    fireEvent.change(inputImpostoUnico, { target: { value: "10" } });
    expect(inputImpostoUnico.value).toBe("10");

    // Botão rápido para voltar ao imposto automático pelo estado da disputa
    fireEvent.click(screen.getByRole("button", { name: /Voltar ao automático/i }));
    expect(inputImpostoUnico.value).toBe("");

    // Botão Copiar filtros atuais do Radar copia inclusive o status "recebendo_proposta"
    fireEvent.click(screen.getByRole("button", { name: /Copiar filtros atuais do Radar/i }));
    expect(screen.getByText(/Recebendo Propostas \(Em Aberto\)/i)).toBeTruthy();
  });

  it("sincroniza selo do componente pai via aip_autopilot_config_updated sem erro de setState durante renderização", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    function ParentRadarSimulado() {
      const [ativoBadge, setAtivoBadge] = useState(() => carregarConfigAutopilot().ativo);

      useEffect(() => {
        const syncAtivo = () => setAtivoBadge(carregarConfigAutopilot().ativo);
        window.addEventListener("aip_autopilot_config_updated", syncAtivo);
        return () => window.removeEventListener("aip_autopilot_config_updated", syncAtivo);
      }, []);

      return (
        <div>
          <span data-testid="parent-badge">{ativoBadge ? "PAI_ATIVO" : "PAI_PAUSADO"}</span>
          <RadarAutopilotTab
            allUfs={[{ sigla: "BA", nome: "Bahia" }]}
            allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
            allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
            currentRadarFilters={{
              ufs: [],
              cidadeOrgao: "",
              modalidades: [],
              fontes: [],
              status: "todos",
              valorMin: "",
              valorMax: "",
              periodDays: 30,
            }}
          />
        </div>
      );
    }

    try {
      render(
        <StrictMode>
          <ParentRadarSimulado />
        </StrictMode>
      );

      // Modo autônomo já nasce ativo por padrão
      expect(screen.getByTestId("parent-badge").textContent).toBe("PAI_ATIVO");

      // Adiciona ao menos um objeto
      const inputObjeto = screen.getByLabelText(/Novo produto ou objeto/i);
      fireEvent.change(inputObjeto, { target: { value: "Notebook" } });
      fireEvent.click(screen.getByRole("button", { name: /Adicionar Objeto/i }));

      // Pausa e reativa o Piloto Automático sem gerar erro de setState durante renderização
      fireEvent.click(screen.getByRole("button", { name: /Pausar 11h \/ 18h/i }));
      await waitFor(() => {
        expect(screen.getByTestId("parent-badge").textContent).toBe("PAI_PAUSADO");
      });

      fireEvent.click(screen.getByRole("button", { name: /Ativar Diário \(11h e 18h\)/i }));
      await waitFor(() => {
        expect(screen.getByTestId("parent-badge").textContent).toBe("PAI_ATIVO");
      });

      const inputLucroMin = screen.getByLabelText("Lucro Mínimo (%)");
      fireEvent.change(inputLucroMin, { target: { value: "18" } });

      const inputImposto = screen.getByLabelText("Imposto (%)");
      fireEvent.change(inputImposto, { target: { value: "10" } });

      await waitFor(() => {
        expect(carregarConfigAutopilot().configFiscal.aliquotaImpostoManualUnico).toBe(10);
      });

      const mensagensErro = errorSpy.mock.calls.map((args) => args.map(String).join(" "));
      expect(
        mensagensErro.some((msg) => msg.includes("Cannot update a component"))
      ).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("exibe o selo Analisado por IA no Calendário para disputas agendadas pelo Piloto Automático", () => {
    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    const dd = String(amanha.getDate()).padStart(2, "0");
    const mm = String(amanha.getMonth() + 1).padStart(2, "0");
    const yyyy = amanha.getFullYear();

    agendarDisputaAutopilotNoCalendario({
      id: "00394460000141-1-000777/2026",
      analisadoEm: new Date().toISOString(),
      objetoBuscado: "Notebook",
      orgao: "Ministério da Saúde",
      municipio: "Brasília",
      uf: "DF",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      uasg: "250001",
      numeroCompra: "PE 77/2026",
      objetoCompra: "Aquisição de Notebooks",
      dataHoraDisputa: `${dd}/${mm}/${yyyy} 10:00`,
      valorEstimadoTotal: 50000,
      quantidadeReferencia: 10,
      unidadeReferencia: "UN",
      linkPNCP: "https://pncp.gov.br/app/editais/00394460000141/2026/777",
      numeroControlePNCP: "00394460000141-1-000777/2026",
      notaCapag: "A+",
      capagStatusPagador: "Excelente Pagador",
      capagEnteNome: "União Federal",
      decisao: "aprovada_calendario",
      motivoDecisao: "Aprovada CAPAG A+ e lucro líquido acima do mínimo.",
      agendadaNoCalendario: true,
    });

    render(<CalendarTab />);

    expect(screen.getAllByText(/Ministério da Saúde/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Analisado por IA/i).length).toBeGreaterThan(0);
  });

  it("permite configurar palavras negativas, desconto atacado e cadastrar fornecedor manual no catálogo", () => {
    render(
      <RadarAutopilotTab
        allUfs={[{ sigla: "BA", nome: "Bahia" }]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: [],
          cidadeOrgao: "",
          modalidades: [],
          fontes: [],
          status: "abertas",
          valorMin: "",
          valorMax: "",
          periodDays: 15,
        }}
      />
    );

    // Adiciona palavra-chave negativa
    const inputNeg = screen.getByLabelText(/Nova palavra-chave negativa/i);
    fireEvent.change(inputNeg, { target: { value: "locação, comodato" } });
    fireEvent.click(screen.getByRole("button", { name: /Adicionar Exclusão/i }));
    expect(screen.getByText(/− locação/i)).toBeTruthy();
    expect(screen.getByText(/− comodato/i)).toBeTruthy();

    // Ajusta desconto atacado padrão (%)
    const inputAtacado = screen.getByLabelText("Desconto Atacado Padrão (%)") as HTMLInputElement;
    expect(inputAtacado.value).toBe("10");
    fireEvent.change(inputAtacado, { target: { value: "15" } });
    expect(carregarConfigAutopilot().descontoAtacadoPercentual).toBe(15);

    // Abre o popup dedicado do Catálogo de Fornecedores e cadastra fornecedor manual
    fireEvent.click(screen.getByRole("button", { name: /Fornecedores \(0\)/i }));

    fireEvent.change(screen.getByLabelText("Produto do fornecedor"), {
      target: { value: "Monitor LED 24 IPS" },
    });
    fireEvent.change(screen.getByLabelText("Custo unitário do fornecedor"), {
      target: { value: "580,00" },
    });
    fireEvent.change(screen.getByLabelText("Nome do fornecedor"), {
      target: { value: "Aldo Distribuidora" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Adicionar Fornecedor/i }));

    expect(screen.getByText("Monitor LED 24 IPS")).toBeTruthy();
    expect(screen.getByText("Aldo Distribuidora")).toBeTruthy();
    expect(carregarConfigAutopilot().catalogoFornecedores).toHaveLength(1);

    // Fecha o popup e confirma que o contador no botão do topo atualizou para (1)
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("button", { name: /Fornecedores \(1\)/i })).toBeTruthy();
  });

  it("exibe selo de alerta de risco e abre o Kit Pré-Preparado no Piloto Automático e no Calendário", async () => {
    const { salvarResultadosAutopilot } = await import("../utils/radarAutopilot");
    const { gerarKitPrePreparado } = await import("../utils/autopilotIntelligence");

    const amanha = new Date();
    amanha.setDate(amanha.getDate() + 1);
    const dd = String(amanha.getDate()).padStart(2, "0");
    const mm = String(amanha.getMonth() + 1).padStart(2, "0");
    const yyyy = amanha.getFullYear();

    const radarArmadilhas = {
      nivelRisco: "alto" as const,
      totalArmadilhas: 1,
      armadilhas: [
        {
          tipo: "amostra" as const,
          titulo: "Exigência de Amostra Física",
          severidade: "alta" as const,
          descricao: "Edital exige envio de amostra em 48h.",
        },
      ],
      resumoCurto: "Exigência de Amostra Física",
    };

    const kit = gerarKitPrePreparado({
      disputaId: "ap-kit-ui-1",
      numeroControlePNCP: "00394460000141-1-000888/2026",
      orgao: "Universidade Federal da Bahia",
      municipio: "Salvador",
      uf: "BA",
      numeroCompra: "PE 88/2026",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      dataHoraDisputa: `${dd}/${mm}/${yyyy} 10:00`,
      objetoCompra: "Aquisição de Notebooks i5",
      itensCotados: [],
      valorEstimadoTotal: 50000,
      custoProdutosTotal: 25000,
      valorImpostosTotal: 10250,
      aliquotaImpostosPct: 20.5,
      valorFreteLogisticaTotal: 750,
      custoTotalOperacao: 36000,
      lancePisoTotal: 42500,
      lanceAlvoSugeridoTotal: 48500,
      lucroNoEstimadoTotal: 14000,
      margemNoEstimadoPct: 28,
      margemMinimaExigidaPct: 15,
      resumoFiscal: "Imposto BA (20,5%)",
      resumoFrete: "Mesmo estado • Capital",
      radarArmadilhas,
    });

    const resultado = {
      id: "ap-kit-ui-1",
      analisadoEm: new Date().toISOString(),
      objetoBuscado: "Notebook",
      orgao: "Universidade Federal da Bahia",
      municipio: "Salvador",
      uf: "BA",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      uasg: "153038",
      numeroCompra: "PE 88/2026",
      objetoCompra: "Aquisição de Notebooks i5",
      dataHoraDisputa: `${dd}/${mm}/${yyyy} 10:00`,
      valorEstimadoTotal: 50000,
      quantidadeReferencia: 10,
      unidadeReferencia: "UN",
      linkPNCP: "https://pncp.gov.br/app/editais/00394460000141/2026/888",
      numeroControlePNCP: "00394460000141-1-000888/2026",
      notaCapag: "A+" as const,
      capagStatusPagador: "Excelente Pagador",
      capagEnteNome: "União Federal",
      decisao: "aprovada_calendario" as const,
      motivoDecisao: "Aprovada CAPAG A+ e lucro acima do mínimo.",
      agendadaNoCalendario: true,
      radarArmadilhas,
      kitPrePreparado: kit,
    };

    salvarResultadosAutopilot([resultado]);
    agendarDisputaAutopilotNoCalendario(resultado);

    // 1. Verifica no card do Piloto Automático IA
    const { unmount } = render(
      <RadarAutopilotTab
        allUfs={[{ sigla: "BA", nome: "Bahia" }]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: [],
          cidadeOrgao: "",
          modalidades: [],
          fontes: [],
          status: "abertas",
          valorMin: "",
          valorMax: "",
          periodDays: 15,
        }}
      />
    );

    expect(screen.getByText(/Alerta de Risco Alto/i)).toBeTruthy();
    expect(screen.getByText(/Exigência de Amostra Física/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Kit Pré-Preparado/i }));
    expect(await screen.findByText(/Kit Pré-Preparado IA/i)).toBeTruthy();
    expect(screen.getByText(/Estratégia & Piso/i)).toBeTruthy();
    expect(screen.getByText(/Rascunho de Proposta/i)).toBeTruthy();
    unmount();

    // 2. Verifica no detalhe do Calendário
    render(<CalendarTab />);
    const itemCalendario = screen.getAllByText(/Universidade Federal da Bahia/i)[0];
    fireEvent.click(itemCalendario);

    expect(await screen.findByText(/Alerta de Risco Alto/i)).toBeTruthy();
    const btnKitCal = screen.getByRole("button", { name: /Kit Pré-Preparado/i });
    fireEvent.click(btnKitCal);
    expect(await screen.findByText(/Kit Pré-Preparado IA/i)).toBeTruthy();
  });

  it("exibe card limpo com site/canal clicável da cotação, aba Sem Fonte e mantém detalhes secundários recolhidos até expandir", async () => {
    const { salvarResultadosAutopilot } = await import("../utils/radarAutopilot");

    salvarResultadosAutopilot([
      {
        id: "ap-clean-1",
        analisadoEm: new Date().toISOString(),
        objetoBuscado: "Celular",
        orgao: "Universidade Federal de Minas Gerais",
        municipio: "Belo Horizonte",
        uf: "MG",
        modalidade: "Pregão Eletrônico",
        portal: "Compras.gov.br",
        uasg: "153254",
        numeroCompra: "PE 101/2026",
        objetoCompra: "Aquisição de 10 Smartphones 128GB Dual Chip",
        dataHoraDisputa: "25/06/2026 10:00",
        valorEstimadoTotal: 25000,
        quantidadeReferencia: 10,
        unidadeReferencia: "UN",
        linkPNCP: "https://pncp.gov.br/app/editais/17217985000104/2026/101",
        numeroControlePNCP: "17217985000104-1-000101/2026",
        notaCapag: "A",
        capagStatusPagador: "Bom Pagador",
        capagEnteNome: "União Federal",
        decisao: "aprovada_calendario",
        motivoDecisao: "Aprovada CAPAG A e lucro acima do mínimo.",
        agendadaNoCalendario: true,
        cotacao: {
          produtoPesquisado: "Smartphone 128GB",
          tipoObjeto: "produto",
          fonteConfiavel: true,
          precoUnitarioMinimo: 1200,
          precoUnitarioMedio: 1250,
          fontePrincipal: "Mercado Livre",
          canalPrincipal: "Mercado Livre",
          urlCanalPrincipal: "https://www.mercadolivre.com.br/smartphone-128gb/p/MLB999",
          origemPesquisa: "busca_web_tempo_real",
          ofertas: [
            {
              fonte: "Mercado Livre",
              titulo: "Smartphone 128GB 5G Oficial",
              precoUnitario: 1250,
              url: "https://www.mercadolivre.com.br/smartphone-128gb/p/MLB999",
              confiabilidade: "alta",
            },
          ],
          fontesWeb: [
            {
              titulo: "Mercado Livre — Smartphone 128GB",
              url: "https://www.mercadolivre.com.br/smartphone-128gb/p/MLB999",
            },
          ],
          observacaoCotacao: "Oferta verificada em tempo real.",
        },
        calculoFiscal: (await import("../utils/tributosEstado")).calcularImpostosEMargemDisputa({
          receitaEstimadaTotal: 25000,
          custoProdutosTotal: 12500,
          ufDestino: "MG",
          configFiscal: (await import("../utils/tributosEstado")).criarConfiguracaoFiscalSimplificada(15, null, "SP"),
        }),
      },
      {
        id: "ap-clean-2",
        analisadoEm: new Date().toISOString(),
        objetoBuscado: "Celular",
        orgao: "Tribunal Regional do Trabalho",
        municipio: "Curitiba",
        uf: "PR",
        modalidade: "Pregão Eletrônico",
        portal: "Compras.gov.br",
        uasg: "080012",
        numeroCompra: "PE 202/2026",
        objetoCompra: "Aquisição de 5 Celulares Corporativos Especiais",
        dataHoraDisputa: "26/06/2026 14:00",
        valorEstimadoTotal: 15000,
        quantidadeReferencia: 5,
        unidadeReferencia: "UN",
        linkPNCP: "https://pncp.gov.br/app/editais/00509968000148/2026/202",
        numeroControlePNCP: "00509968000148-1-000202/2026",
        notaCapag: "A+",
        capagStatusPagador: "Excelente Pagador",
        capagEnteNome: "União Federal",
        decisao: "sem_fonte_confiavel",
        motivoDecisao: "Sem fonte real de preço encontrada na web.",
        agendadaNoCalendario: false,
      },
    ]);

    render(
      <RadarAutopilotTab
        allUfs={[{ sigla: "MG", nome: "Minas Gerais" }]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: [],
          cidadeOrgao: "",
          modalidades: [],
          fontes: [],
          status: "abertas",
          valorMin: "",
          valorMax: "",
          periodDays: 15,
        }}
      />
    );

    // Fonte da cotação visível em destaque com link real para o site
    const linkFonte = screen.getByRole("link", { name: /Mercado Livre/i }) as HTMLAnchorElement;
    expect(linkFonte.href).toContain("mercadolivre.com.br");

    // Estado Sem Fonte Real de Preço visível
    expect(screen.getByText("Sem Fonte Real de Preço")).toBeTruthy();

    // Detalhes secundários ficam recolhidos no estado padrão para eliminar sujeira visual
    expect(screen.queryByText(/Ofertas e canais verificados/i)).toBeNull();
    expect(screen.queryByRole("button", { name: /Abrir no Analisador/i })).toBeNull();

    // Ao clicar em "Ver detalhes", abre a gaveta com justificativa e ofertas verificadas
    const botoesDetalhes = screen.getAllByRole("button", { name: /Ver detalhes/i });
    fireEvent.click(botoesDetalhes[0]);

    expect(screen.getByText(/Ofertas e canais verificados/i)).toBeTruthy();
    expect(screen.getByText(/Smartphone 128GB 5G Oficial/i)).toBeTruthy();

    // Filtro "Sem Fonte" isola disputas sem fonte real de preço
    fireEvent.click(screen.getByRole("button", { name: /Sem Fonte \(1\)/i }));
    expect(screen.getByText("Tribunal Regional do Trabalho")).toBeTruthy();
    expect(screen.queryByText("Universidade Federal de Minas Gerais")).toBeNull();
  });

  it("abre painel lateral comparativo estilo Google Shopping, recalcula lucro ao trocar de produto e remove do Calendário ao descartar", async () => {
    const { salvarResultadosAutopilot } = await import("../utils/radarAutopilot");
    const { calcularImpostosEMargemDisputa, criarConfiguracaoFiscalSimplificada } = await import(
      "../utils/tributosEstado"
    );

    const resultadoMultiLoja = {
      id: "ap-multi-1",
      analisadoEm: new Date().toISOString(),
      objetoBuscado: "Tablet",
      orgao: "Instituto Federal de São Paulo",
      municipio: "São Paulo",
      uf: "SP",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      uasg: "158154",
      numeroCompra: "PE 55/2026",
      objetoCompra: "Aquisição de 10 Tablets 8GB RAM tela grande com teclado magnético e caneta",
      dataHoraDisputa: "28/07/2026 09:00",
      valorEstimadoTotal: 50000,
      quantidadeReferencia: 10,
      unidadeReferencia: "UN",
      linkPNCP: "https://pncp.gov.br/app/editais/10882594000165/2026/55",
      numeroControlePNCP: "10882594000165-1-000055/2026",
      notaCapag: "A+" as const,
      capagStatusPagador: "Excelente Pagador",
      capagEnteNome: "União Federal",
      decisao: "aprovada_calendario" as const,
      motivoDecisao: "Aprovada CAPAG A+ com menor preço verificado em vaio.com.",
      agendadaNoCalendario: true,
      revisaoUsuario: "pendente" as const,
      ofertaSelecionadaIndex: 0,
      especificacoesEdital: [
        "Tela acima de 12 polegadas, 8GB RAM, teclado magnético e caneta ativa",
      ],
      cotacao: {
        produtoPesquisado: "Tablet 8GB RAM teclado e caneta",
        tipoObjeto: "produto" as const,
        fonteConfiavel: true,
        precoUnitarioMinimo: 2699,
        precoUnitarioMedio: 2699,
        fontePrincipal: "vaio.com",
        canalPrincipal: "vaio.com",
        urlCanalPrincipal: "https://www.br.vaio.com/tablet-tl12",
        origemPesquisa: "busca_web_tempo_real" as const,
        totalCanaisUnicos: 2,
        ofertas: [
          {
            id: "of-vaio",
            fonte: "vaio.com",
            lojasExtras: "e mais",
            titulo: "Tablet Vaio TL12 8GB RAM 5G Teclado Magnético e Caneta",
            precoUnitario: 2699,
            avaliacao: 4.9,
            totalAvaliacoes: 84,
            url: "https://www.br.vaio.com/tablet-tl12",
            confiabilidade: "alta" as const,
            atendeEspecificacaoEdital: "total" as const,
            destaquesTecnicos: [
              {
                rotulo: "Kit completo de fábrica",
                texto: "Inclui capa protetora com teclado magnético e caneta ativa VAIO PEN.",
              },
              {
                rotulo: "Configuração",
                texto: "Tela AMOLED 12,6 polegadas (2.5K), 5G, 8GB RAM e 128GB.",
              },
            ],
          },
          {
            id: "of-magalu",
            fonte: "Magalu",
            lojasExtras: "e mais",
            titulo: "Tablet Lenovo Idea Tab Pro Gen 2 256GB 8GB RAM Tela 13 3.5K",
            precoUnitario: 3999,
            parcelamento: "R$ 399,90/mês 10x",
            url: "https://www.magazineluiza.com.br/tablet-lenovo-idea-tab-pro/p/9988",
            confiabilidade: "alta" as const,
            atendeEspecificacaoEdital: "total" as const,
            destaquesTecnicos: [
              {
                rotulo: "Kit completo de fábrica",
                texto: "Acompanha caneta Tab Pen Plus e capa com teclado integrado.",
              },
              {
                rotulo: "Configuração",
                texto: "Tela 13 polegadas (3.5K), 8GB RAM e 256GB UFS 4.0.",
              },
            ],
          },
        ],
        fontesWeb: [
          { titulo: "vaio.com", url: "https://www.br.vaio.com/tablet-tl12" },
          {
            titulo: "Magalu",
            url: "https://www.magazineluiza.com.br/tablet-lenovo-idea-tab-pro/p/9988",
          },
        ],
        observacaoCotacao: "Cotado em 2 marketplaces.",
      },
      calculoFiscal: calcularImpostosEMargemDisputa({
        receitaEstimadaTotal: 50000,
        custoProdutosTotal: 26990,
        ufDestino: "SP",
        configFiscal: criarConfiguracaoFiscalSimplificada(15, null, "SP"),
      }),
    };

    salvarResultadosAutopilot([resultadoMultiLoja]);
    agendarDisputaAutopilotNoCalendario(resultadoMultiLoja);

    render(
      <RadarAutopilotTab
        allUfs={[{ sigla: "SP", nome: "São Paulo" }]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: [],
          cidadeOrgao: "",
          modalidades: [],
          fontes: [],
          status: "abertas",
          valorMin: "",
          valorMax: "",
          periodDays: 15,
        }}
      />
    );

    // Card exibe resumo multi-marketplace e botão Comparar Ofertas (2)
    expect(screen.getByText(/cotado em 2 lojas \(2 opções\)/i)).toBeTruthy();
    const btnComparar = screen.getByRole("button", { name: /Comparar Ofertas \(2\)/i });
    fireEvent.click(btnComparar);

    // Painel lateral aberto com Dossiê e ambas as ofertas estilo Google Shopping
    expect(await screen.findByText(/Dossiê & Especificações do Edital/i)).toBeTruthy();
    expect(
      screen.getByRole("link", {
        name: /Tablet Vaio TL12 8GB RAM 5G Teclado Magnético e Caneta/i,
      })
    ).toBeTruthy();
    expect(
      screen.getByRole("link", {
        name: /Tablet Lenovo Idea Tab Pro Gen 2 256GB 8GB RAM Tela 13 3.5K/i,
      })
    ).toBeTruthy();

    // Captura lucro inicial com Vaio (menor preço)
    const lucroInicialTexto = screen.getByTestId("drawer-lucro-liquido").textContent || "";

    // Seleciona a 2ª opção (Lenovo na Magalu, mais cara) -> lucro recalcula imediatamente
    fireEvent.click(screen.getByRole("button", { name: /Usar este produto/i }));
    await waitFor(() => {
      const lucroAtualizadoTexto = screen.getByTestId("drawer-lucro-liquido").textContent || "";
      expect(lucroAtualizadoTexto).not.toBe(lucroInicialTexto);
    });

    // Usuário decide que "Não vale a pena — Remover do Calendário"
    fireEvent.click(
      screen.getByRole("button", { name: /Não vale a pena — Remover do Calendário/i })
    );

    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]")).toHaveLength(0);
      expect(screen.getAllByText(/Descartada por você/i).length).toBeGreaterThan(0);
    });
  });

  it("permite minimizar/expandir os blocos de busca e financeiro com persistência, abrir popup Servidor 24h e renderizar análises em cards individuais", async () => {
    const { salvarResultadosAutopilot } = await import("../utils/radarAutopilot");

    salvarResultadosAutopilot([
      {
        id: "ap-card-ind-1",
        analisadoEm: new Date().toISOString(),
        objetoBuscado: "Notebook",
        orgao: "Universidade Federal do Paraná",
        municipio: "Curitiba",
        uf: "PR",
        modalidade: "Pregão Eletrônico",
        portal: "Compras.gov.br",
        uasg: "153079",
        numeroCompra: "PE 10/2026",
        objetoCompra: "Aquisição de Notebooks Corporativos",
        dataHoraDisputa: "20/08/2026 10:00",
        valorEstimadoTotal: 60000,
        quantidadeReferencia: 10,
        unidadeReferencia: "UN",
        linkPNCP: "https://pncp.gov.br/app/editais/75095679000149/2026/10",
        numeroControlePNCP: "75095679000149-1-000010/2026",
        notaCapag: "A+",
        capagStatusPagador: "Excelente Pagador",
        capagEnteNome: "União Federal",
        decisao: "aprovada_calendario",
        motivoDecisao: "Aprovada com boa margem.",
        agendadaNoCalendario: true,
      },
      {
        id: "ap-card-ind-2",
        analisadoEm: new Date().toISOString(),
        objetoBuscado: "Impressora",
        orgao: "Instituto Federal de Santa Catarina",
        municipio: "Florianópolis",
        uf: "SC",
        modalidade: "Pregão Eletrônico",
        portal: "Compras.gov.br",
        uasg: "158125",
        numeroCompra: "PE 22/2026",
        objetoCompra: "Aquisição de Impressoras Laser",
        dataHoraDisputa: "21/08/2026 14:00",
        valorEstimadoTotal: 35000,
        quantidadeReferencia: 10,
        unidadeReferencia: "UN",
        linkPNCP: "https://pncp.gov.br/app/editais/11402887000160/2026/22",
        numeroControlePNCP: "11402887000160-1-000022/2026",
        notaCapag: "A",
        capagStatusPagador: "Bom Pagador",
        capagEnteNome: "União Federal",
        decisao: "sem_fonte_confiavel",
        motivoDecisao: "Sem fonte confiável.",
        agendadaNoCalendario: false,
      },
    ]);

    const propsBase = {
      allUfs: [{ sigla: "PR", nome: "Paraná" }],
      allModalidades: [{ id: "6", nome: "Pregão Eletrônico" }],
      allFontes: [{ id: "3", nome: "Compras.gov.br" }],
      currentRadarFilters: {
        ufs: [],
        cidadeOrgao: "",
        modalidades: [],
        fontes: [],
        status: "abertas" as const,
        valorMin: "",
        valorMax: "",
        periodDays: 15,
      },
    };

    const { unmount } = render(<RadarAutopilotTab {...propsBase} />);

    // Cards de análise renderizados separadamente (cada disputa é um card individual)
    expect(screen.getAllByTestId("autopilot-result-card")).toHaveLength(2);

    // Minimiza e expande Bloco 1 (Objetos e Filtros da Busca)
    expect(screen.getByLabelText(/Novo produto ou objeto/i)).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Minimizar Objetos e Filtros da Busca"));
    expect(screen.queryByLabelText(/Novo produto ou objeto/i)).toBeNull();
    fireEvent.click(screen.getByLabelText("Expandir Objetos e Filtros da Busca"));
    expect(screen.getByLabelText(/Novo produto ou objeto/i)).toBeTruthy();

    // Minimiza Bloco 2 (Lucro Mínimo, Imposto e Frete) e verifica persistência após remontagem
    expect(screen.getByLabelText("Lucro Mínimo (%)")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Minimizar Lucro Mínimo, Imposto e Frete"));
    expect(screen.queryByLabelText("Lucro Mínimo (%)")).toBeNull();

    // Abre o popup dedicado do Servidor 24h pelo botão do topo
    fireEvent.click(screen.getByRole("button", { name: /Servidor 24h/i }));
    expect(await screen.findByText(/Servidor 24h e Histórico de Execuções/i)).toBeTruthy();

    unmount();

    // Remonta e confirma que o Bloco 2 continua minimizado via localStorage
    render(<RadarAutopilotTab {...propsBase} />);
    expect(screen.queryByLabelText("Lucro Mínimo (%)")).toBeNull();
    expect(screen.getByLabelText("Expandir Lucro Mínimo, Imposto e Frete")).toBeTruthy();
  });

  it("permite apagar individualmente cotações: direto se não agendada e perguntando se deseja remover do Calendário quando agendada", async () => {
    const { salvarResultadosAutopilot } = await import("../utils/radarAutopilot");

    const agendada1 = {
      id: "ap-del-cal-1",
      analisadoEm: new Date().toISOString(),
      objetoBuscado: "Notebook",
      orgao: "Universidade Federal de Goiás",
      municipio: "Goiânia",
      uf: "GO",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      uasg: "153052",
      numeroCompra: "PE 301/2026",
      objetoCompra: "Aquisição de Notebooks Corporativos",
      dataHoraDisputa: "10/09/2026 10:00",
      valorEstimadoTotal: 45000,
      quantidadeReferencia: 10,
      unidadeReferencia: "UN",
      linkPNCP: "https://pncp.gov.br/app/editais/01567601000143/2026/301",
      numeroControlePNCP: "01567601000143-1-000301/2026",
      notaCapag: "A+" as const,
      capagStatusPagador: "Excelente Pagador",
      capagEnteNome: "União Federal",
      decisao: "aprovada_calendario" as const,
      motivoDecisao: "Aprovada.",
      agendadaNoCalendario: true,
    };

    const agendada2 = {
      ...agendada1,
      id: "ap-del-cal-2",
      orgao: "Universidade Federal do Ceará",
      numeroCompra: "PE 302/2026",
      linkPNCP: "https://pncp.gov.br/app/editais/07272636000131/2026/302",
      numeroControlePNCP: "07272636000131-1-000302/2026",
    };

    const naoAgendada = {
      ...agendada1,
      id: "ap-del-sem-cal-3",
      orgao: "Tribunal de Contas Estadual",
      numeroCompra: "PE 303/2026",
      linkPNCP: "https://pncp.gov.br/app/editais/12345678000199/2026/303",
      numeroControlePNCP: "12345678000199-1-000303/2026",
      decisao: "sem_fonte_confiavel" as const,
      agendadaNoCalendario: false,
    };

    salvarResultadosAutopilot([agendada1, agendada2, naoAgendada]);
    agendarDisputaAutopilotNoCalendario(agendada1);
    agendarDisputaAutopilotNoCalendario(agendada2);

    render(
      <RadarAutopilotTab
        allUfs={[{ sigla: "GO", nome: "Goiás" }]}
        allModalidades={[{ id: "6", nome: "Pregão Eletrônico" }]}
        allFontes={[{ id: "3", nome: "Compras.gov.br" }]}
        currentRadarFilters={{
          ufs: [],
          cidadeOrgao: "",
          modalidades: [],
          fontes: [],
          status: "abertas",
          valorMin: "",
          valorMax: "",
          periodDays: 15,
        }}
      />
    );

    expect(screen.getAllByTestId("autopilot-result-card")).toHaveLength(3);

    // 1. Apaga disputa NÃO agendada -> exclui imediatamente sem abrir popup do Calendário
    fireEvent.click(screen.getByLabelText("Excluir cotação Tribunal de Contas Estadual"));
    expect(screen.queryByText(/Apagar cotação agendada no Calendário/i)).toBeNull();
    expect(screen.getAllByTestId("autopilot-result-card")).toHaveLength(2);
    expect(carregarConfigAutopilot().disputasExcluidas).toContain(naoAgendada.id);

    // 2. Apaga disputa agendada 1 escolhendo "Apagar só desta lista" -> mantém no Calendário
    fireEvent.click(screen.getByLabelText("Excluir cotação Universidade Federal de Goiás"));
    expect(await screen.findByText(/Apagar cotação agendada no Calendário/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Apagar só desta lista/i }));

    await waitFor(() => {
      expect(screen.getAllByTestId("autopilot-result-card")).toHaveLength(1);
    });
    expect(JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]")).toHaveLength(2);

    // 3. Apaga disputa agendada 2 escolhendo "Apagar e remover do Calendário" -> remove de ambos
    fireEvent.click(screen.getByLabelText("Excluir cotação Universidade Federal do Ceará"));
    expect(await screen.findByText(/Apagar cotação agendada no Calendário/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Apagar e remover do Calendário/i }));

    await waitFor(() => {
      expect(screen.queryAllByTestId("autopilot-result-card")).toHaveLength(0);
    });
    expect(JSON.parse(localStorage.getItem("aip_disputas_sheet") || "[]")).toHaveLength(1);
    expect(carregarConfigAutopilot().disputasExcluidas).toContain(agendada2.id);
  });
});




