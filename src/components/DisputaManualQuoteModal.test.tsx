// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor, within } from "@testing-library/react";
import DisputaManualQuoteModal from "./DisputaManualQuoteModal";
import type { DisputaRow } from "../types";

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

  it("coleta dados via fallback web, exibe pontinho cinza sem mostrar valor do órgão no card e calcula lucro apenas na planilha Excel", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          origemColeta: "fallback_web",
          dados: {
            titulo: "Notebook Dell Latitude 5400 Core i5",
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

    const onSave = vi.fn();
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
      expect(screen.getByText("Notebook Dell Latitude 5400 Core i5")).toBeTruthy();
    });

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/cotacao-manual/extrair-link",
      expect.objectContaining({ method: "POST" })
    );

    // Card do produto exibe foto, título, preço, loja, descrição, pontinho cinza de fallback e NÃO exibe valor do órgão/custo
    const card = screen.getByText("Notebook Dell Latitude 5400 Core i5").closest("article")!;
    const img = within(card).getByAltText("Notebook Dell Latitude 5400 Core i5") as HTMLImageElement;
    expect(img.src).toBe("https://http2.mlstatic.com/dell-5400.jpg");
    expect(within(card).getByText(/16GB RAM, SSD 512GB/i)).toBeTruthy();
    expect(
      within(card).getByLabelText(/Dados de referência coletados via comparadores nacionais/i)
    ).toBeTruthy();
    expect(within(card).queryByText(/Custo/i)).toBeNull();
    expect(within(card).queryByText(/10\.000,00/)).toBeNull();

    // Verifica ordem das colunas: "Lance limite" imediatamente após "Lucro Líquido"
    const headers = screen
      .getAllByRole("columnheader")
      .map((th) => th.textContent?.trim() || "");
    const idxLucro = headers.findIndex((h) => /Lucro Líquido/i.test(h));
    const idxLance = headers.findIndex((h) => /Lance limite/i.test(h));
    expect(idxLucro).toBeGreaterThan(-1);
    expect(idxLance).toBe(idxLucro + 1);

    // Lucro desejado inicia vazio (0%) com placeholder "0" — nunca "15" enganoso
    const inputLucro = screen.getByLabelText(
      /Lucro desejado de Notebook Dell Latitude 5400 Core i5/i
    ) as HTMLInputElement;
    expect(inputLucro.value).toBe("");
    expect(inputLucro.placeholder).toBe("0");

    // Na Planilha Comparativa (quantidade = 2), informa Valor unitário do órgão (R$ 5.000/un -> 2x = R$ 10.000),
    // imposto do pedido inteiro (R$ 1.000 -> ÷ 2 = R$ 500/un) e frete do pedido inteiro (R$ 200 -> ÷ 2 = R$ 100/un)
    fireEvent.change(
      screen.getByLabelText(/Valor do órgão de Notebook Dell Latitude 5400 Core i5/i),
      { target: { value: "5000" } }
    );
    fireEvent.change(
      screen.getByLabelText(/Imposto de Notebook Dell Latitude 5400 Core i5/i),
      { target: { value: "1000" } }
    );
    fireEvent.change(
      screen.getByLabelText(/Frete de Notebook Dell Latitude 5400 Core i5/i),
      { target: { value: "200" } }
    );

    // Rateio exibido nas células de Imposto e Frete
    expect(screen.getByText(/÷ 2 = R\$\s*500,00\/un/i)).toBeTruthy();
    expect(screen.getByText(/÷ 2 = R\$\s*100,00\/un/i)).toBeTruthy();

    // Custo unitário = 3.000 + 500 + 100 = R$ 3.600,00; Lucro líquido unitário = 5.000 - 3.600 = R$ 1.400,00 (2x = R$ 2.800,00)
    // Com lucro desejado 0%, Lance limite unitário = R$ 3.600,00 (Folga R$ 1.400,00)
    expect(screen.getAllByText(/1\.400,00/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/2\.800,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Folga R\$\s*1\.400,00/i)).toBeTruthy();

    // Informa 15% de Lucro Desejado -> Lance limite unitário = 3600 / 0.85 = R$ 4.235,29 (2x = R$ 8.470,58; Folga R$ 764,71)
    fireEvent.change(inputLucro, { target: { value: "15" } });
    expect(screen.getAllByText(/4\.235,29/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/8\.470,58/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Folga R\$\s*764,71/i)).toBeTruthy();

    // Mesmo depois de informar valor do órgão na planilha, o card continua limpo sem exibir lucro nem lance limite
    expect(within(card).queryByText(/1\.400,00/)).toBeNull();
    expect(within(card).queryByText(/4\.235,29/)).toBeNull();

    // Alterna Lucro desejado para R$/un e define lucro R$ 1.750/un => Lance limite unitário = 5.350 > Valor órgão 5.000 (alerta!)
    fireEvent.click(
      screen.getByLabelText(/Lucro em reais para Notebook Dell Latitude 5400 Core i5/i)
    );
    fireEvent.change(
      screen.getByLabelText(/Lucro desejado de Notebook Dell Latitude 5400 Core i5/i),
      { target: { value: "1750" } }
    );
    expect(screen.getAllByText(/5\.350,00/).length).toBeGreaterThan(0);
    expect(screen.getByText(/Acima do órgão \(\+R\$\s*350,00\)/i)).toBeTruthy();

    // Volta para % (15%) para testar aplicação de Alvo e Piso
    fireEvent.click(
      screen.getByLabelText(/Lucro em percentual para Notebook Dell Latitude 5400 Core i5/i)
    );

    // Marca como vencedor no card
    fireEvent.click(within(card).getByRole("button", { name: /Marcar como Vencedor/i }));
    expect(within(card).getByRole("button", { name: /Produto Vencedor/i })).toBeTruthy();

    // Aplica Alvo e Piso (totais do lote sincronizados com valorEstimadoItem = 10.000)
    fireEvent.click(screen.getByRole("button", { name: /Aplicar Alvo e Piso/i }));
    expect(onApplyTargets).toHaveBeenCalledWith("disp-test-1", {
      nossoValorAlvo: 8470.58,
      valorMinimoPiso: 7200,
    });

    // Salva a cotação
    fireEvent.click(screen.getByRole("button", { name: /Salvar cotação/i }));
    expect(onSave).toHaveBeenCalled();
    const saved = onSave.mock.calls[onSave.mock.calls.length - 1][0];
    expect(saved.ofertas).toHaveLength(1);
    expect(saved.ofertas[0].origemColeta).toBe("fallback_web");
    expect(saved.ofertas[0].valorOrgao).toBe(5000);
    expect(saved.ofertaSelecionadaId).toBe(saved.ofertas[0].id);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("rejeita links com protocolo perigoso e inicia cotação manual sem valor do órgão pré-preenchido", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    render(
      <DisputaManualQuoteModal
        open={true}
        onOpenChange={vi.fn()}
        disputa={DISPUTA_BASE}
        cotacaoInicial={null}
        onSave={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Link do produto para cotação/i), {
      target: { value: "javascript:alert(1)" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Buscar e Adicionar/i }));

    await waitFor(() => {
      expect(screen.getByText(/Link inválido/i)).toBeTruthy();
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /^Manual$/i }));

    expect(screen.getByText(/Planilha Comparativa/i)).toBeTruthy();
    const inputOrgao = screen.getByLabelText(/Valor do órgão de/i) as HTMLInputElement;
    expect(inputOrgao.value).toBe("");
  });
});
