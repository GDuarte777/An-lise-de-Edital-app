import { describe, it, expect } from "vitest";
import {
  construirDossieExecutivo,
  parseValorMonetario,
  formatarMoedaBR,
  gerarPdfDossieExecutivo,
  formatarTituloSecaoNumerada,
} from "./dossieExecutivo";
import {
  normalizeSecoesPersonalizadas,
  mergeForensicAuditIntoAnalysis,
} from "./dossieForenseServer";
import { EditalAnalysis } from "../types";

describe("dossieExecutivo", () => {
  const mockEdital: EditalAnalysis = {
    pontosPositivos: ["Exclusivo para ME/EPP", "Pagamento em 30 dias"],
    pontosAlerta: [
      "PONTO DE ATENÇÃO 1 — Indicação de C.A. Específico (Itens 01 a 09): O Termo de Referência cita diretamente o número do Certificado de Aprovação C.A. 44694.",
      "Proibição de Copiar o Texto do Edital na Proposta (Itens 10.5 e 10.7): O Item 10.5 determina que a proposta deve detalhar marca e modelo.",
    ],
    prazoEntrega: "Até 10 (dez) dias úteis",
    prazoPagamento: "Em até 30 dias corridos após recebimento definitivo",
    descricaoProduto:
      "Calçado ocupacional de uso profissional (EPI — NR-06), tipo tênis esportivo, fechamento em atacador.",
    documentosExigidos: [
      "Proposta Comercial em R$ com marca e modelo",
      "Contrato Social consolidado e Cartão CNPJ",
      "CND Federal, Estadual, Municipal, FGTS e CNDT",
      "Certidão Negativa de Falência e CEIS/CNEP",
      "Atestado de Capacidade Técnica de fornecimento de EPIs",
    ],
    identificacaoCertame: {
      orgaoComprador: "Prefeitura Municipal de São Leopoldo/RS",
      modalidade: "Dispensa de Licitação",
      identificacaoNumerica: "TR nº 07/2026",
      dataHoraSessao: "27/11/2026 às 08h30min",
    },
    viabilidadeFinanceira: {
      valorEstimado: "R$ 15.920,08",
      distorcoesPreco: "Média de cotações dentro do mercado",
      prazoPagamento: "Até 30 dias corridos após o recebimento definitivo",
    },
    logisticaCronograma: {
      prazoEntregaReal: "Até 10 (dez) dias úteis contados da Ordem de Compra",
      classificacaoPrazo: "Aceitável",
      enderecoEntrega: "Rua Flores da Cunha, nº 274, Bairro Centro, São Leopoldo/RS",
      prazoGarantia: "Garantia do fabricante + CDC",
    },
    burocraciaBarreiras: {
      exigeAmostra: "Exige folheto técnico ou link oficial do fabricante",
      exigeCartaSolidariedade: "Não exigida",
      exigenciaGarantia: "Não exigida",
      consorcioSubcontratacao: "Vedada subcontratação sem prévia anuência",
    },
    parecerFinal: {
      veredito: "Vale a Pena Participar",
      grauRisco: "Baixo",
      estrategiaLances: "Menor Preço por Lote Único",
    },
    itensEdital: [
      {
        numero: 1,
        descricao: "Tênis Ocupacional Hidrofugado (C.A. 44694) — Tam. 34",
        quantidade: 3,
        unidade: "Par",
        valorEstimado: "R$ 180,91",
      },
      {
        numero: 2,
        descricao: "Tênis Ocupacional Hidrofugado (C.A. 44694) — Tam. 35",
        quantidade: 8,
        unidade: "Par",
        valorEstimado: "R$ 180,91",
      },
    ],
  };

  it("converte valores monetários em formato brasileiro corretamente", () => {
    expect(parseValorMonetario("R$ 1.334.139,00")).toBe(1334139);
    expect(parseValorMonetario("R$ 180,91")).toBe(180.91);
    expect(formatarMoedaBR(15920.08)).toContain("15.920,08");
  });

  it("constrói a estrutura completa do Dossiê Executivo a partir de qualquer EditalAnalysis", () => {
    const dossie = construirDossieExecutivo(mockEdital);
    expect(dossie.kicker).toContain("INTELIGÊNCIA LICITATÓRIA");
    expect(dossie.kicker).toContain("EPI");
    expect(dossie.titulo).toContain("Dossiê Executivo: Dispensa de Licitação");
    expect(dossie.subtituloOrgao).toContain("São Leopoldo/RS");
    expect(dossie.sinteseTexto).toContain("São Leopoldo/RS");
    expect(dossie.dadosOficiais.length).toBeGreaterThanOrEqual(6);
    expect(dossie.pontosAtencao.length).toBe(2);
    expect(dossie.pontosAtencao[0].titulo).toContain("Indicação de C.A. Específico");
    expect(dossie.checklistCategorizado.length).toBe(4);
  });

  it("preserva edições customizadas do usuário no dossieExecutivo", () => {
    const customEdital: EditalAnalysis = {
      ...mockEdital,
      dossieExecutivo: {
        ...construirDossieExecutivo(mockEdital),
        titulo: "Dossiê Executivo Customizado pelo Usuário",
        temaCor: "terracotta",
      },
    };
    const dossie = construirDossieExecutivo(customEdital);
    expect(dossie.titulo).toBe("Dossiê Executivo Customizado pelo Usuário");
    expect(dossie.temaCor).toBe("terracotta");
  });

  it("gera o arquivo PDF A4 paginado sem erros", () => {
    const dossie = construirDossieExecutivo(mockEdital);
    const pdfDoc = gerarPdfDossieExecutivo(dossie, mockEdital.itensEdital || [], {
      veredito: "Vale a Pena Participar",
      grauRisco: "Baixo",
      capagLabel: "Nota B (Bom Pagador)",
      valorGlobalFormatado: "R$ 1.990,01",
      salvarArquivo: false,
    });

    expect(pdfDoc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it("renumera títulos de seções dinamicamente sem duplicar numeração", () => {
    expect(
      formatarTituloSecaoNumerada(6, "3. Pontos de Atenção e Riscos", "Pontos de Atenção")
    ).toBe("6. Pontos de Atenção e Riscos");
    expect(
      formatarTituloSecaoNumerada(7, "Checklist Completo de Habilitação", "Checklist")
    ).toBe("7. Checklist Completo de Habilitação");
  });

  it("normaliza e mescla seções adaptativas forenses de um edital de locação de veículos sem perder itens da Passada 1", () => {
    const baseLocacao: EditalAnalysis = {
      ...mockEdital,
      descricaoProduto: "Locação de veículos tipo sedan e picape 4x4 com franquia mensal de quilometragem",
      itensEdital: [
        {
          numero: 1,
          descricao: "Locação mensal de veículo Sedan 1.6 sem motorista (franquia 3.000 km/mês)",
          quantidade: 12,
          unidade: "Mês",
          valorEstimado: "R$ 3.850,00",
        },
        {
          numero: 2,
          descricao: "Quilômetro excedente rodado acima da franquia mensal",
          quantidade: 15000,
          unidade: "KM",
          valorEstimado: "R$ 1,45",
        },
      ],
      dossieExecutivo: {
        ...construirDossieExecutivo(mockEdital),
        dadosOficiais: [
          { parametro: "Órgão Demandante", regra: "Secretaria de Transportes", referencia: "Preâmbulo" },
        ],
      },
    };

    const rawSecoes = normalizeSecoesPersonalizadas([
      {
        id: "sec-km",
        titulo: "3. Remuneração por Quilometragem, Franquia e Combustível",
        subtitulo: "Estrutura de faturamento mensal e tarifas de KM",
        tipo: "tabela_parametros",
        referenciaClausulas: "Itens 5.1 a 5.6 do TR",
        itens: [
          { rotulo: "Valor por KM Excedente", valor: "**R$ 1,45/km** acima da franquia de 3.000 km/mês", referencia: "Item 5.2 do TR" },
          { rotulo: "Combustível", valor: "Por conta do **Órgão Contratante** via cartão próprio", referencia: "Item 5.4 do TR" },
        ],
      },
      {
        id: "sec-imr",
        titulo: "Faixas de Glosa do IMR",
        tipo: "tabela_comparativa",
        referenciaClausulas: "Anexo IV",
        colunas: ["Pontuação IMR", "Percentual de Pagamento", "Glosa Aplicada"],
        linhas: [
          ["90 a 100 pontos", "100%", "0%"],
          ["75 a 89 pontos", "95%"],
        ],
      },
      {
        id: "sec-frota",
        titulo: "Obrigações de Frota, Seguro e Substituição",
        tipo: "lista_regras",
        referenciaClausulas: "Cláusula 8ª da Minuta",
        topicos: [
          {
            titulo: "Substituição em Pane ou Sinistro",
            detalhe: "Veículo reserva equivalente em até **4 horas** na capital e **8 horas** no interior.",
            referencia: "Item 7.3 do TR",
          },
        ],
      },
    ]);

    expect(rawSecoes).toHaveLength(3);
    expect(rawSecoes[0].titulo).toBe("Remuneração por Quilometragem, Franquia e Combustível");
    expect(rawSecoes[1].linhas?.[1]).toEqual(["75 a 89 pontos", "95%", "—"]);

    const merged = mergeForensicAuditIntoAnalysis(baseLocacao, {
      naturezaObjeto: "Locação de Veículos com Franquia de KM",
      sinteseTextoAprofundada:
        "Locação de veículos sem motorista com franquia mensal de **3.000 km**, remuneração de **R$ 1,45/km excedente**, combustível a cargo do órgão e substituição obrigatória em até **4 horas**.",
      dadosOficiaisExtras: [
        { parametro: "Órgão Demandante", regra: "Duplicado deve ser ignorado" },
        { parametro: "Vigência e Reajuste", regra: "12 meses prorrogáveis até 60 meses, reajuste pelo **IPCA**.", referencia: "Cláusula 6ª" },
      ],
      secoesPersonalizadas: rawSecoes,
      pontosAtencaoForenses: [
        {
          titulo: "Multa por atraso na substituição de veículo",
          descricao: "Atraso superior a 4h gera multa de **2% sobre a mensalidade** por ocorrência.",
          referencia: "Cláusula 11.2",
        },
      ],
      checklistForense: [
        { categoria: "Qualificação Técnica de Frota", descricao: "Atestado mínimo de 50% do quantitativo de veículos locados.", referencia: "Item 10.4" },
        { categoria: "Habilitação Jurídica e Fiscal", descricao: "CNDs federais, estaduais, municipais, FGTS e CNDT.", referencia: "Item 10.1" },
      ],
    });

    expect(merged.itensEdital).toHaveLength(2);
    expect(merged.dossieExecutivo.auditoriaAprofundada).toBe(true);
    expect(merged.dossieExecutivo.naturezaObjeto).toBe("Locação de Veículos com Franquia de KM");
    expect(merged.dossieExecutivo.secoesPersonalizadas).toHaveLength(3);
    expect(merged.dossieExecutivo.dadosOficiais).toHaveLength(2);

    const dossieFinal = construirDossieExecutivo(merged);
    expect(dossieFinal.secoesPersonalizadas).toHaveLength(3);

    const pdfDoc = gerarPdfDossieExecutivo(dossieFinal, merged.itensEdital, {
      veredito: "Participar com Precificação de KM Excedente",
      grauRisco: "Médio",
      capagLabel: "Nota A (Ótimo Pagador)",
      valorGlobalFormatado: "R$ 67.950,00",
      salvarArquivo: false,
    });
    expect(pdfDoc.getNumberOfPages()).toBeGreaterThanOrEqual(2);
  });
});

