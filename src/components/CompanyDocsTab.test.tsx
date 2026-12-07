// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import { CompanyData } from "../types";

// A aba conversa com Supabase, IA e confetti. Nada disso existe em teste, e
// nada disso é o que está sob verificação: o alvo aqui é a tela — o botão de
// baixar aparecer para TODA certidão enviada, e a criação/edição abrir em
// popup.
// A aba trata o Supabase como fonte da verdade e sobrescreve o cache local
// com o que vier do banco. Por isso as duas fontes precisam contar a mesma
// história no teste, senão o efeito de sincronização apaga o que semeamos.
const estadoBanco = vi.hoisted(() => ({ linhas: [] as any[] }));

vi.mock("../utils/supabaseClient", () => ({
  fetchCertificatesFromSupabase: vi.fn(async () => estadoBanco.linhas),
  saveCertificateToSupabase: vi.fn(async () => ({ success: true, message: "ok" })),
  deleteCertificateFromSupabase: vi.fn(async () => true),
  subscribeToSupabaseTable: vi.fn(() => () => {}),
}));

vi.mock("../utils/aiClientHelper", () => ({
  getActiveAiConfig: vi.fn(() => ({})),
  apiFetch: vi.fn(async () => ({ ok: false, json: async () => ({}) })),
  prepareAttachmentForServer: vi.fn(async (a: any) => a),
  formatAiError: vi.fn((e: any) => String(e)),
  readJsonResponse: vi.fn(async () => ({})),
}));

vi.mock("canvas-confetti", () => ({ default: vi.fn() }));

import CompanyDocsTab from "./CompanyDocsTab";

const EMPRESA: CompanyData = {
  razonSocial: "Empresa Teste",
  cnpj: "12.345.678/0001-90",
  address: "",
  phone: "",
  email: "",
  representativeName: "",
  representativeCpf: "",
  bankDetails: "",
};

function renderizar() {
  return render(<CompanyDocsTab companyData={EMPRESA} setCompanyData={vi.fn()} activeEdital={null} />);
}

beforeEach(() => {
  localStorage.clear();
  estadoBanco.linhas = [];
  // Radix usa estas APIs, que o jsdom não implementa.
  (window as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  if (!window.matchMedia) {
    (window as any).matchMedia = () => ({
      matches: false,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  }
  (Element.prototype as any).scrollIntoView = () => {};
  (window as any).HTMLElement.prototype.hasPointerCapture = () => false;
});

afterEach(() => {
  cleanup();
});

/** Semeia as duas fontes que a aba consulta: cache local e banco. */
function semearCertidoes(certs: any[]) {
  localStorage.setItem("aip_certificates", JSON.stringify(certs));
  estadoBanco.linhas = certs;
}

describe("CompanyDocsTab — arquivo das certidões", () => {
  it("oferece baixar quando o conteúdo do arquivo está guardado", async () => {
    semearCertidoes([
      {
        id: "cnd-receita-federal",
        name: "CND Receita Federal e INSS",
        emissionDate: "",
        expirationDate: "2099-01-01",
        status: "valid",
        fileUploaded: true,
        fileName: "cnd.pdf",
        fileBase64: "QUJD",
        fileMimeType: "application/pdf",
      },
    ]);

    renderizar();

    // A aba desenha a mesma certidão em duas visões (cartões e tabela). Ambas
    // precisam oferecer a ação — a regra agora vive num componente só, e este
    // teste é o que garante que elas não voltem a divergir.
    const acoes = await screen.findAllByTitle(/Baixar cnd\.pdf/i);
    expect(acoes.length).toBe(2);
  });

  it("oferece reenviar — e não some — quando o conteúdo não está guardado", async () => {
    // Este é o defeito relatado: a certidão constava enviada, mas a tela não
    // mostrava ação nenhuma e o usuário não tinha como saber por quê.
    semearCertidoes([
      {
        id: "nd-estadual",
        name: "CND Estadual",
        emissionDate: "",
        expirationDate: "2099-01-01",
        status: "valid",
        fileUploaded: true,
        fileName: "estadual.pdf",
        // sem fileBase64 — anexada antes de a plataforma guardar o arquivo
      },
    ]);

    renderizar();

    const acoes = await screen.findAllByTitle(/conteúdo não está guardado/i);
    expect(acoes.length).toBe(2);
    expect(acoes[0].getAttribute("title")).toContain("estadual.pdf");
    expect(acoes[0].getAttribute("title")).toContain("Reenvie");
  });

  it("não oferece ação de arquivo para certidão sem nada enviado", async () => {
    semearCertidoes([
      { id: "cnd-municipal", name: "CND Municipal", emissionDate: "", expirationDate: "", status: "expired", fileUploaded: false },
    ]);

    renderizar();

    await screen.findAllByText(/CND Municipal/i);
    expect(screen.queryByTitle(/Baixar/i)).toBeNull();
    expect(screen.queryByTitle(/conteúdo não está guardado/i)).toBeNull();
  });
});

describe("CompanyDocsTab — popup de criação e edição", () => {
  it("abre um popup ao criar, em vez do formulário embutido", async () => {
    semearCertidoes([]);
    renderizar();

    // Sem clique, nenhum diálogo aberto.
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(await screen.findByRole("button", { name: /Nova Certidão/i }));

    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Nova certidão")).toBeDefined();
    // A criação já permite anexar o arquivo, sem precisar salvar e voltar.
    expect(within(dialogo).getByText(/Anexar arquivo/i)).toBeDefined();
  });

  it("abre o popup em modo de edição com os dados preenchidos", async () => {
    semearCertidoes([
      {
        id: "cnd-trabalhista",
        name: "CND Trabalhista",
        emissionDate: "2026-01-10",
        expirationDate: "2099-01-01",
        status: "valid",
        fileUploaded: true,
        fileBase64: "QUJD",
        fileName: "cndt.pdf",
      },
    ]);

    renderizar();
    fireEvent.click((await screen.findAllByTitle(/Editar/i))[0]);

    const dialogo = await screen.findByRole("dialog");
    expect(within(dialogo).getByText("Editar certidão")).toBeDefined();
    expect(within(dialogo).getByDisplayValue("CND Trabalhista")).toBeDefined();
    // O arquivo é gerenciado de dentro do próprio popup.
    expect(within(dialogo).getByTitle(/Baixar cndt\.pdf/i)).toBeDefined();
  });

  it("acusa vencimento anterior à emissão em vez de salvar", async () => {
    semearCertidoes([]);
    renderizar();

    fireEvent.click(await screen.findByRole("button", { name: /Nova Certidão/i }));
    const dialogo = await screen.findByRole("dialog");

    fireEvent.change(within(dialogo).getByPlaceholderText(/Certidão Negativa de Tributos/i), {
      target: { value: "CND Teste" },
    });

    const datas = within(dialogo).getAllByDisplayValue("");
    // Os dois campos de data são os únicos inputs type=date do popup.
    const campos = datas.filter((el) => el.getAttribute("type") === "date");
    fireEvent.change(campos[0], { target: { value: "2026-09-10" } });
    fireEvent.change(campos[1], { target: { value: "2026-09-01" } });

    fireEvent.click(within(dialogo).getByRole("button", { name: /Adicionar certidão/i }));

    expect(await within(dialogo).findByText(/anterior à emissão/i)).toBeDefined();
    // O popup continua aberto: nada foi salvo.
    expect(screen.getByRole("dialog")).toBeDefined();
  });
});

describe("CompanyDocsTab — recuperação de Nova Certidão e proteção contra tela preta", () => {
  it("preserva e exibe documentos criados no botão Nova Certidão (id cert-<timestamp>) ao recarregar a tela", async () => {
    const docPersonalizado1 = {
      id: "cert-1733512345678",
      name: "Atestado Técnico Prefeitura de Salvador",
      emissionDate: "2026-02-10",
      expirationDate: "2027-02-10",
      status: "valid",
      notes: "Extraído pela IA",
      fileUploaded: true,
      fileName: "atestado_salvador.pdf",
      fileBase64: "QUJDREVG",
      fileMimeType: "application/pdf",
    };
    const docPersonalizado2 = {
      id: "cert-1733519999999",
      name: "Certidão Ambiental IBAMA",
      emissionDate: "2026-03-01",
      expirationDate: "2026-12-31",
      status: "valid",
      notes: "Regularidade ambiental",
      fileUploaded: true,
      fileName: "ibama.pdf",
      fileBase64: "MTIzNDU2",
      fileMimeType: "application/pdf",
    };

    semearCertidoes([docPersonalizado1, docPersonalizado2]);
    renderizar();

    expect((await screen.findAllByText(/Atestado Técnico Prefeitura de Salvador/i)).length).toBeGreaterThan(0);
    expect((await screen.findAllByText(/Certidão Ambiental IBAMA/i)).length).toBeGreaterThan(0);
    expect((await screen.findAllByTitle(/Baixar atestado_salvador\.pdf/i)).length).toBe(2);
    expect((await screen.findAllByTitle(/Baixar ibama\.pdf/i)).length).toBe(2);
  });

  it("recupera documentos do Supabase mesmo quando o cache local estava vazio e nunca trava com tela preta se o localStorage estourar a cota de 5 MB", async () => {
    // Simula localStorage vazio (ou limpo) mas banco com documentos pesados em Base64
    const base64Pesado = "A".repeat(200_000);
    estadoBanco.linhas = [
      {
        id: "cert-1733520000111",
        name: "Balanço Patrimonial Auditado 2026",
        emissionDate: "2026-01-01",
        expirationDate: "2027-04-30",
        status: "valid",
        notes: "Balanço completo registrado na Junta Comercial",
        fileUploaded: true,
        fileName: "balanco_2026.pdf",
        fileBase64: base64Pesado,
        fileMimeType: "application/pdf",
      },
    ];

    // Simula QuotaExceededError no localStorage quando o payload contém Base64 grande
    const originalSetItem = Storage.prototype.setItem;
    const spySetItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
      this: Storage,
      key: string,
      value: string
    ) {
      if (key === "aip_certificates" && value.length > 150_000) {
        const err = new DOMException("QuotaExceededError", "QuotaExceededError");
        throw err;
      }
      return originalSetItem.call(this, key, value);
    });

    try {
      renderizar();

      // A tela NÃO pode ficar preta: o documento vindo do banco deve aparecer com opção de download
      expect((await screen.findAllByText(/Balanço Patrimonial Auditado 2026/i)).length).toBeGreaterThan(0);
      expect((await screen.findAllByTitle(/Baixar balanco_2026\.pdf/i)).length).toBe(2);

      // E os metadados leves foram salvos no localStorage sem estourar a cota
      const salvo = JSON.parse(localStorage.getItem("aip_certificates") || "[]");
      expect(salvo.some((c: any) => c.id === "cert-1733520000111")).toBe(true);
    } finally {
      spySetItem.mockRestore();
    }
  });

  it("permite excluir definitivamente os documentos de exemplo padrão da plataforma (mesmo pendentes) e não os recria ao recarregar", async () => {
    semearCertidoes([]);
    const { unmount } = renderizar();

    // O primeiro documento padrão ("CND Estadual") aparece inicialmente
    expect((await screen.findAllByText(/CND Estadual/i)).length).toBeGreaterThan(0);

    // Clica no botão de excluir do primeiro documento padrão pendente ("CND Estadual")
    const botoesExcluir = await screen.findAllByTitle(/Excluir este documento da lista|Excluir documento da lista/i);
    expect(botoesExcluir.length).toBeGreaterThan(0);
    fireEvent.click(botoesExcluir[0]);

    // Confirma no modal de exclusão
    const dialogo = await screen.findByRole("dialog");
    fireEvent.click(within(dialogo).getByRole("button", { name: /Confirmar/i }));

    // O documento padrão "CND Estadual" foi removido da tela
    expect(screen.queryAllByText(/CND Estadual/i)).toHaveLength(0);

    // E ao desmontar e recarregar a tela, ele continua excluído definitivamente
    unmount();
    renderizar();
    await screen.findAllByText(/CND Receita Federal e INSS/i);
    expect(screen.queryAllByText(/CND Estadual/i)).toHaveLength(0);
  });
});


