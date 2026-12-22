// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import DisputaManualQuoteModal from "./DisputaManualQuoteModal";
import type { DisputaRow } from "../types";
import type { CotacaoManualDisputa } from "../utils/cotacaoManualDisputa";

const DISPUTA_BASE: DisputaRow = {
  id: "disp-test-1",
  orgao: "Prefeitura Municipal de Campinas",
  uasgUndCompradora: "986291",
  numeroLicitacao: "PE 42/2026",
  portal: "Compras.gov.br",
  produtoItem: "Notebook Corporativo i5 16GB",
  quantidade: 2,
  unidadeMedida: "Unidade",
  valorEstimadoItem: 10000,
  nossoValorAlvo: 9000,
  valorMinimoPiso: 8200,
  dataHoraDisputa: "25/05/2026 09:00",
  status: "Agendada",
};

describe("DisputaManualQuoteModal", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("coleta dados via fallback web preservando espaços/acentos, exibe pontinho cinza, calcula lucro/lance limite e salva com confirmação do servidor", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          origemColeta: "fallback_web",
          dados: {
            titulo: "Notebook Dell Latitude 5400 Edição Corporativa",
            descricao: "16GB RAM, SSD 512GB, Tela 14 Full HD",
            imagemUrl: "https://http2.mlstatic.com/dell-5400.jpg",
            precoUnitario: 3000,
            fornecedor: "Mercado Livre",
            link: "https://www.mercadolivre.com.br/notebook-dell-5400",
            freteGratis: true,
            avaliacao: 4.8,
            totalAvaliacoes: 83,
            origemColeta: "fallback_web",
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const onSave = vi.fn(async (cot: CotacaoManualDisputa) => ({
      ok: true,
      cotacaoSalva: cot,
    }));
    const onOpenChange = vi.fn();
    const onApplyTargets = vi.fn();

    render(
      <DisputaManualQuoteModal
        open={true}
        onOpenChange={onOpenChange}
        disputa={DISPUTA_BASE}
        cotacaoInicial={null}
        onSave={onSave}
        onApplyTargetsToDisputa={onApplyTargets}
      />
    );

    expect(screen.getByText("Cotação Manual")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Link do produto para cotação/i), {
      target: { value: "https://www.mercadolivre.com.br/notebook-dell-5400" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Buscar e Adicionar/i }));

    await waitFor(() => {
      expect(
        screen.getAllByText("Notebook Dell Latitude 5400 Edição Corporativa").length
      ).toBeGreaterThan(0);
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/cotacao-manual/extrair-link",
      expect.objectContaining({ method: "POST" })
    );

    const card = screen
      .getAllByText("Notebook Dell Latitude 5400 Edição Corporativa")
      .map((el) => el.closest("article"))
      .find((el): el is HTMLElement => Boolean(el))!;
    const img = within(card).getByAltText(
      "Notebook Dell Latitude 5400 Edição Corporativa"
    ) as HTMLImageElement;
    expect(img.src).toBe("https://http2.mlstatic.com/dell-5400.jpg");
    expect(
      within(card).getByLabelText(/Dados de referência coletados via comparadores nacionais/i)
    ).toBeTruthy();

    // Ordem das colunas: "Lance limite" imediatamente após "Lucro Líquido"
    const headers = screen
      .getAllByRole("columnheader")
      .map((th) => th.textContent?.trim() || "");
    const idxLucro = headers.findIndex((h) => /Lucro Líquido/i.test(h));
    const idxLance = headers.findIndex((h) => /Lance limite/i.test(h));
    expect(idxLucro).toBeGreaterThan(-1);
    expect(idxLance).toBe(idxLucro + 1);

    const inputLucro = screen.getByLabelText(
      /Lucro desejado de Notebook Dell Latitude 5400 Edição Corporativa/i
    ) as HTMLInputElement;
    expect(inputLucro.value).toBe("");

    fireEvent.change(
      screen.getByLabelText(/Valor do órgão de Notebook Dell Latitude 5400 Edição Corporativa/i),
      { target: { value: "5000" } }
    );
    fireEvent.change(
      screen.getByLabelText(/Imposto de Notebook Dell Latitude 5400 Edição Corporativa/i),
      { target: { value: "1000" } }
    );
    fireEvent.change(
      screen.getByLabelText(/Frete de Notebook Dell Latitude 5400 Edição Corporativa/i),
      { target: { value: "200" } }
    );

    expect(screen.getByText(/÷ 2 = R\$\s*500,00\/un/i)).toBeTruthy();
    expect(screen.getByText(/÷ 2 = R\$\s*100,00\/un/i)).toBeTruthy();

    fireEvent.change(inputLucro, { target: { value: "15" } });
    expect(screen.getAllByText(/4\.235,29/).length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole("button", { name: /Aplicar Alvo e Piso/i }));
    await waitFor(() => {
      expect(onApplyTargets).toHaveBeenCalledWith("disp-test-1", {
        nossoValorAlvo: 8470.58,
        valorMinimoPiso: 7200,
      });
    });

    fireEvent.click(screen.getByRole("button", { name: /Salvar cotação/i }));
    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });

  it("permite quantidades independentes por item (1, 2 e 2) e calcula o total geral R$ 4.267,40 corretamente", async () => {
    const cotacaoMulti: CotacaoManualDisputa = {
      disputaId: "disp-test-1",
      ofertaSelecionadaId: null,
      valorVendaReferencia: 0,
      modoImposto: "valor",
      impostoValorTotal: 0,
      impostoPercentual: 0,
      custosExtras: 0,
      margemMinimaAlvo: 0,
      atualizadoEm: "2026-12-22T12:00:00.000Z",
      ofertas: [
        {
          id: "i1",
          produto: "Switch Gigabit",
          fornecedor: "KaBuM!",
          link: "",
          precoUnitario: 490,
          quantidade: 1,
          frete: 0,
          valorOrgao: 600,
        },
        {
          id: "i2",
          produto: "Monitor 27",
          fornecedor: "Amazon",
          link: "",
          precoUnitario: 1198.8,
          quantidade: 1,
          frete: 0,
          valorOrgao: 1400,
        },
        {
          id: "i3",
          produto: "Nobreak 1200VA",
          fornecedor: "Mercado Livre",
          link: "",
          precoUnitario: 689.9,
          quantidade: 1,
          frete: 0,
          valorOrgao: 850,
        },
      ],
    };

    const onSave = vi.fn(async (cot: CotacaoManualDisputa) => ({
      ok: true,
      cotacaoSalva: cot,
    }));

    render(
      <DisputaManualQuoteModal
        open={true}
        onOpenChange={vi.fn()}
        disputa={DISPUTA_BASE}
        cotacaoInicial={cotacaoMulti}
        onSave={onSave}
      />
    );

    // Altera apenas as quantidades dos itens 2 e 3 para 2, mantendo item 1 em 1
    fireEvent.change(screen.getByLabelText(/Quantidade de Monitor 27/i), {
      target: { value: "2" },
    });
    fireEvent.change(screen.getByLabelText(/Quantidade de Nobreak 1200VA/i), {
      target: { value: "2" },
    });

    expect(
      (screen.getByLabelText(/Quantidade de Switch Gigabit/i) as HTMLInputElement).value
    ).toBe("1");

    // 1x 490 + 2x 1198,80 + 2x 689,90 = 4.267,40
    expect(screen.getByTestId("kpi-custo-confirmado").textContent).toContain("4.267,40");
    expect(screen.getByTestId("tfoot-custo-confirmado").textContent).toContain("4.267,40");

    fireEvent.click(screen.getByRole("button", { name: /Salvar cotação/i }));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalled();
    });
    const payload = onSave.mock.calls[0][0];
    expect(payload.ofertas.map((o: any) => o.quantidade)).toEqual([1, 2, 2]);
  });

  it("em falha de rede ao salvar mostra erro claro sem fechar nem perder dados e avisa alterações não salvas ao fechar", async () => {
    const onSave = vi.fn(async () => ({
      ok: false,
      error: "Falha de rede ao gravar no Supabase.",
    }));
    const onOpenChange = vi.fn();

    render(
      <DisputaManualQuoteModal
        open={true}
        onOpenChange={onOpenChange}
        disputa={DISPUTA_BASE}
        cotacaoInicial={null}
        onSave={onSave}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /^Manual$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Salvar cotação/i }));

    const alerta = await screen.findByRole("alert");
    expect(alerta.textContent).toMatch(/Falha de rede ao gravar no Supabase/i);
    // Não fecha o modal e mantém o produto editado na tela
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(screen.getByText(/Planilha Comparativa/i)).toBeTruthy();

    // Tentar fechar com alterações não salvas exibe confirmação na tela (sem window.confirm)
    fireEvent.click(screen.getByRole("button", { name: /^Fechar$/i }));
    expect(screen.getByTestId("confirm-unsaved-close")).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);

    // Descartar fecha
    fireEvent.click(screen.getByRole("button", { name: /Descartar alterações/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("exibe alerta para item acima do estimado, exclui sob consulta do custo confirmado, mostra histórico e rejeita protocolo perigoso", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const cotComAlertas: CotacaoManualDisputa = {
      disputaId: "disp-test-1",
      ofertaSelecionadaId: null,
      valorVendaReferencia: 0,
      modoImposto: "valor",
      impostoValorTotal: 0,
      impostoPercentual: 0,
      custosExtras: 0,
      margemMinimaAlvo: 0,
      atualizadoEm: "2026-12-22T12:00:00.000Z",
      historico: [
        {
          id: "ev-1",
          quando: "2026-12-22T12:00:00.000Z",
          usuarioEmail: "comprador@horasis.com",
          usuarioNome: "Gabriel",
          acao: "criacao",
          resumo: "Cotação criada com 2 ofertas",
        },
      ],
      ofertas: [
        {
          id: "caro-1",
          numeroItemEdital: "1",
          produto: "Projetor 4K",
          fornecedor: "Loja A",
          link: "",
          precoUnitario: 4200,
          quantidade: 1,
          frete: 0,
          valorOrgao: 3500,
        },
        {
          id: "cons-2",
          numeroItemEdital: "2",
          produto: "Servidor Rack",
          fornecedor: "A cotar",
          link: "",
          precoUnitario: 0,
          custoSobConsulta: true,
          quantidade: 1,
          frete: 0,
          valorOrgao: 25000,
        },
      ],
    };

    render(
      <DisputaManualQuoteModal
        open={true}
        onOpenChange={vi.fn()}
        disputa={DISPUTA_BASE}
        cotacaoInicial={cotComAlertas}
        onSave={vi.fn()}
      />
    );

    expect(screen.getByTestId("alert-custo-acima-estimado")).toBeTruthy();
    expect(screen.getByTestId("alert-custo-sob-consulta")).toBeTruthy();
    expect(screen.getByTestId("kpi-custo-confirmado").textContent).toContain("4.200,00");

    // Rejeita link perigoso
    fireEvent.change(screen.getByLabelText(/Link do produto para cotação/i), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Buscar e Adicionar/i }));
    await waitFor(() => {
      expect(screen.getByText(/Link inválido/i)).toBeTruthy();
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // Aba Histórico exibe auditoria
    fireEvent.click(screen.getByRole("tab", { name: /Histórico/i }));
    const histPanel = screen.getByTestId("cotacao-historico-panel");
    expect(within(histPanel).getByText(/Cotação criada com 2 ofertas/i)).toBeTruthy();
    expect(within(histPanel).getByText(/Gabriel/i)).toBeTruthy();
  });
});
