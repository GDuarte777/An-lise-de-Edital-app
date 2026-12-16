// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import CreateDocTab from "./CreateDocTab";
import { CompanyData, EditalAnalysis } from "../types";

vi.mock("canvas-confetti", () => ({
  default: vi.fn()
}));

vi.mock("../utils/supabaseClient", () => ({
  syncDocumentToSupabase: vi.fn().mockResolvedValue({ success: true }),
  fetchDocumentosFromSupabase: vi.fn().mockResolvedValue([]),
  fetchEditaisFromSupabase: vi.fn().mockResolvedValue([]),
  saveEditalToSupabase: vi.fn().mockResolvedValue({ success: true }),
  deleteEditalFromSupabase: vi.fn().mockResolvedValue({ success: true }),
  clearAllEditaisFromSupabase: vi.fn().mockResolvedValue({ success: true }),
  generateUUID: () => `uuid-${Math.random().toString(36).slice(2, 9)}`,
  subscribeToSupabaseTable: vi.fn().mockReturnValue(() => {})
}));

const mockApiFetch = vi.fn();
vi.mock("../utils/aiClientHelper", async () => {
  const actual = await vi.importActual<typeof import("../utils/aiClientHelper")>("../utils/aiClientHelper");
  return {
    ...actual,
    apiFetch: (...args: any[]) => mockApiFetch(...args),
    prepareAttachmentsForServer: vi.fn().mockResolvedValue([])
  };
});

const SAMPLE_COMPANY: CompanyData = {
  razonSocial: "ALFA ENGENHARIA E SUPRIMENTOS LTDA",
  cnpj: "12.345.678/0001-90",
  address: "Av. Paulista, 1500, Bela Vista, São Paulo - SP",
  phone: "(11) 98888-7777",
  email: "licitacoes@alfaengenharia.com.br",
  representativeName: "Carlos Eduardo Mendes",
  representativeCpf: "111.222.333-44",
  bankDetails: "Banco do Brasil | Ag: 1234-5 | CC: 98765-0"
};

const OLD_EDITAL: EditalAnalysis = {
  pontosPositivos: [],
  pontosAlerta: [],
  prazoEntrega: "15 dias",
  prazoPagamento: "30 dias",
  descricaoProduto: "Edital antigo de teste",
  documentosExigidos: [],
  identificacaoCertame: {
    orgaoComprador: "ÓRGÃO ANTIGO DE TESTE",
    modalidade: "Pregão Eletrônico",
    identificacaoNumerica: "001/2025",
    dataHoraSessao: "10/01/2025"
  }
};

describe("CreateDocTab - Preenchimento do Atestado de Capacidade Técnica e Upload de Edital", () => {
  beforeEach(() => {
    localStorage.clear();
    mockApiFetch.mockReset();
  });

  it("preenche o Atestado de Capacidade Técnica com órgão, CNPJ do órgão, itens da disputa e dados da empresa ao fazer upload do edital", async () => {
    const uploadedEditalAnalysis: EditalAnalysis = {
      pontosPositivos: [],
      pontosAlerta: [],
      prazoEntrega: "10 dias úteis",
      prazoPagamento: "30 dias",
      // Simula retorno onde descricaoProduto veio como placeholder, mas itensEdital e dossieExecutivo têm os dados reais
      descricaoProduto: "Não identificado no edital",
      documentosExigidos: [],
      idContratacaoPNCP: "46395000000139-1-000145/2026",
      identificacaoCertame: {
        orgaoComprador: "PREFEITURA MUNICIPAL DE CAMPINAS",
        modalidade: "Pregão Eletrônico",
        identificacaoNumerica: "90045/2026",
        dataHoraSessao: "25/05/2026 09:00"
      },
      itensEdital: [
        {
          numero: 1,
          descricao: "Notebook Corporativo Ultra Pro 16GB RAM SSD 512GB",
          quantidade: 50,
          unidade: "Unid.",
          valorEstimado: "R$ 4.500,00"
        },
        {
          numero: 2,
          descricao: "Monitor LED 27 Polegadas IPS Full HD",
          quantidade: 100,
          unidade: "Unid.",
          valorEstimado: "R$ 1.100,00"
        }
      ]
    };

    mockApiFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ analysis: uploadedEditalAnalysis }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      })
    );

    const onSelectEditalMock = vi.fn();

    render(
      <CreateDocTab
        companyData={SAMPLE_COMPANY}
        activeEdital={OLD_EDITAL}
        onSelectEdital={onSelectEditalMock}
        initialTemplateId="atested_capacidade"
      />
    );

    // Abre o modal clicando no card "Minuta de Atestado de Capacidade Técnica"
    const atestadoCards = screen.getAllByText("Minuta de Atestado de Capacidade Técnica");
    fireEvent.click(atestadoCards[0]);

    // Alterna para a aba de Upload do Edital no modal
    const uploadTabBtn = await screen.findByText(/Fazer Upload do Edital/i);
    fireEvent.click(uploadTabBtn);

    // Cola o resumo do edital ou anexa arquivo
    const textarea = screen.getByPlaceholderText(/Ex: Pregão Eletrônico/i);
    fireEvent.change(textarea, {
      target: {
        value: "Pregão Eletrônico nº 90045/2026 - Prefeitura Municipal de Campinas - Aquisição de Notebooks e Monitores"
      }
    });

    // Clica em "Analisar Edital e Emitir Documento"
    const emitBtn = screen.getByRole("button", { name: /Analisar Edital e Emitir Documento/i });
    fireEvent.click(emitBtn);

    await waitFor(() => {
      expect(mockApiFetch).toHaveBeenCalledWith(
        "/api/analyze-edital",
        expect.objectContaining({ method: "POST" })
      );
    });

    // Verifica se o documento A4 foi preenchido com TODOS os dados do novo edital e da empresa (sem ser sobrescrito pelo OLD_EDITAL)
    await waitFor(() => {
      const paper = document.querySelector(".official-a4-paper");
      expect(paper).toBeTruthy();
      const text = paper?.textContent || "";

      // Dados da empresa
      expect(text).toContain("ALFA ENGENHARIA E SUPRIMENTOS LTDA");
      expect(text).toContain("12.345.678/0001-90");
      expect(text).toContain("Av. Paulista, 1500, Bela Vista, São Paulo - SP");
      expect(text).toContain("Carlos Eduardo Mendes");
      expect(text).toContain("111.222.333-44");
      expect(text).toContain("São Paulo - SP");

      // Dados do órgão e CNPJ extraído do idContratacaoPNCP (46.395.000/0001-39)
      expect(text).toContain("PREFEITURA MUNICIPAL DE CAMPINAS");
      expect(text).toContain("46.395.000/0001-39");

      // Dados do certame / processo
      expect(text).toContain("90045/2026");

      // Objeto e tabela de itens executados (extraídos de itensEdital mesmo quando descricaoProduto veio "Não identificado no edital")
      expect(text).not.toContain("Não identificado no edital");
      expect(text).toContain("Notebook Corporativo Ultra Pro 16GB RAM SSD 512GB");
      expect(text).toContain("Monitor LED 27 Polegadas IPS Full HD");
      expect(text).toContain("RELAÇÃO DE ITENS E QUANTITATIVOS EXECUTADOS");
    });

    expect(onSelectEditalMock).toHaveBeenCalled();
  });

  it("recupera os dados da empresa salvos no localStorage caso a prop companyData esteja vazia inicialmente", async () => {
    localStorage.setItem("aip_company_data", JSON.stringify(SAMPLE_COMPANY));

    const emptyCompany: CompanyData = {
      razonSocial: "",
      cnpj: "",
      address: "",
      phone: "",
      email: "",
      representativeName: "",
      representativeCpf: "",
      bankDetails: ""
    };

    render(
      <CreateDocTab
        companyData={emptyCompany}
        activeEdital={OLD_EDITAL}
        initialTemplateId="atested_capacidade"
      />
    );

    await waitFor(() => {
      const paper = document.querySelector(".official-a4-paper");
      const text = paper?.textContent || "";
      expect(text).toContain("ALFA ENGENHARIA E SUPRIMENTOS LTDA");
      expect(text).toContain("12.345.678/0001-90");
      expect(text).toContain("Carlos Eduardo Mendes");
      expect(text).not.toContain("[RAZÃO SOCIAL DA EMPRESA]");
    });
  });
});
