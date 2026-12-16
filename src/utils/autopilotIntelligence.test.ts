// @vitest-environment jsdom
import JSZip from "jszip";
import { beforeEach, describe, expect, it } from "vitest";
import {
  atualizarItemChecklistKit,
  avaliarAderenciaObjetoSolicitado,
  avaliarImpactoCompetitividade,
  buscarItemNoCatalogoFornecedores,
  buscarKitPrePreparado,
  calcularEstimativaFreteDisputa,
  classificarTipoObjeto,
  detectarArmadilhasEdital,
  extrairNomeCanalDeUrl,
  gerarKitPrePreparado,
  gerarModeloCsvFornecedores,
  parsePlanilhaFornecedoresTexto,
  parsePlanilhaFornecedoresXlsxBuffer,
  salvarKitPrePreparado,
  verificarExclusaoPorPalavrasNegativas,
  verificarOrgaoIgnorado,
} from "./autopilotIntelligence";

async function criarXlsxFake(linhas: Array<Array<string | number>>): Promise<ArrayBuffer> {
  const zip = new JSZip();
  const sharedStrings: string[] = [];
  const rowsXml = linhas
    .map((cols, rIdx) => {
      const cells = cols
        .map((val, cIdx) => {
          const colLetter = String.fromCharCode(65 + cIdx);
          const ref = `${colLetter}${rIdx + 1}`;
          if (typeof val === "number") {
            return `<c r="${ref}"><v>${val}</v></c>`;
          }
          const sIdx = sharedStrings.length;
          sharedStrings.push(String(val));
          return `<c r="${ref}" t="s"><v>${sIdx}</v></c>`;
        })
        .join("");
      return `<row r="${rIdx + 1}">${cells}</row>`;
    })
    .join("");

  const sstXml = `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${sharedStrings
    .map((s) => `<si><t>${s}</t></si>`)
    .join("")}</sst>`;
  const sheetXml = `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;

  zip.file("xl/sharedStrings.xml", sstXml);
  zip.file("xl/worksheets/sheet1.xml", sheetXml);
  return zip.generateAsync({ type: "arraybuffer" });
}

describe("autopilotIntelligence — Catálogo, Negativas, Frete, Armadilhas, Competitividade e Kit", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("importa catálogo de fornecedores em CSV e faz correspondência por relevância", () => {
    const csv = gerarModeloCsvFornecedores();
    const itens = parsePlanilhaFornecedoresTexto(csv);

    expect(itens.length).toBeGreaterThanOrEqual(4);

    const match = buscarItemNoCatalogoFornecedores(
      "Aquisição de Notebook Core i5 16GB RAM SSD 512GB tela 15",
      itens
    );
    expect(match).not.toBeNull();
    expect(match!.item.produto.toLowerCase()).toContain("notebook");
    expect(match!.item.custoUnitario).toBeGreaterThan(2000);
  });

  it("importa planilha Excel (.xlsx) real via JSZip", async () => {
    const buffer = await criarXlsxFake([
      ["Produto", "Custo Unitário (R$)", "Fornecedor", "Unidade"],
      ["Impressora Laser Mono Wi-Fi", 1250.5, "Distribuidora Tech", "UN"],
      ["Cadeira Ergonômica NR17", 480, "Móveis Sul", "UN"],
    ]);

    const itens = await parsePlanilhaFornecedoresXlsxBuffer(buffer);
    expect(itens.length).toBe(2);
    expect(itens[0].produto).toContain("Impressora Laser");
    expect(itens[0].custoUnitario).toBeCloseTo(1250.5, 2);
    expect(itens[1].fornecedor).toBe("Móveis Sul");
  });

  it("filtra palavras-chave negativas e órgãos ignorados sem sensibilidade a acentos", () => {
    expect(
      verificarExclusaoPorPalavrasNegativas(
        "Contratação de serviço de LOCAÇÃO de notebooks",
        ["locacao", "manutencao"]
      )
    ).toBe("locacao");

    expect(
      verificarExclusaoPorPalavrasNegativas(
        "Aquisição de notebooks corporativos novos",
        ["locacao", "manutencao"]
      )
    ).toBeNull();

    expect(
      verificarOrgaoIgnorado("Prefeitura Municipal de Exemplo", ["prefeitura municipal de exemplo"])
    ).toBe(true);
  });

  it("estima frete regional maior para entrega interestadual no interior e produto volumoso", () => {
    const localLeve = calcularEstimativaFreteDisputa({
      ufOrigem: "SP",
      ufDestino: "SP",
      municipioDestino: "São Paulo",
      descricaoObjeto: "Notebook corporativo 14 polegadas",
      custoProdutosTotal: 10000,
      freteAutomaticoAtivo: true,
      custosOperacionaisPercentual: 0,
    });

    const distanteVolumoso = calcularEstimativaFreteDisputa({
      ufOrigem: "SP",
      ufDestino: "AM",
      municipioDestino: "Parintins",
      descricaoObjeto: "Ar condicionado split 24000 BTUs + armário de aço",
      custoProdutosTotal: 10000,
      freteAutomaticoAtivo: true,
      custosOperacionaisPercentual: 2,
    });

    expect(localLeve.faixaDistancia).toBe("mesma_uf");
    expect(localLeve.destinoInterior).toBe(false);
    expect(distanteVolumoso.faixaDistancia).toBe("longa_distancia");
    expect(distanteVolumoso.destinoInterior).toBe(true);
    expect(distanteVolumoso.porteProduto).toBe("volumoso");
    expect(distanteVolumoso.percentualTotalLogistica).toBeGreaterThan(
      localLeve.percentualTotalLogistica
    );
  });

  it("detecta armadilhas críticas no edital (amostra, prazo curto, ANVISA, assistência local e carta de solidariedade)", () => {
    const radar = detectarArmadilhasEdital({
      prazoEntrega: "Entrega em até 5 dias corridos",
      textoBruto:
        "Será obrigatória apresentação de amostra em 48h. Exige registro na ANVISA, assistência técnica local e carta de solidariedade do fabricante.",
    });

    expect(radar.nivelRisco).toBe("alto");
    expect(radar.totalArmadilhas).toBeGreaterThanOrEqual(4);
    const tipos = radar.armadilhas.map((a) => a.tipo);
    expect(tipos).toContain("amostra");
    expect(tipos).toContain("prazo_curto");
    expect(tipos).toContain("certificacao_regulatoria");
    expect(tipos).toContain("assistencia_local");
    expect(tipos).toContain("carta_solidariedade");
  });

  it("avalia competitividade agressiva quando preço vencedor histórico cai abaixo do lance piso", () => {
    const comp = avaliarImpactoCompetitividade({
      descontoMedioHistoricoPct: 32,
      amostraAnalisada: 9,
      receitaEstimadaTotal: 100000,
      valorMinimoPisoTotal: 80000,
      custoDiretoComFreteTotal: 59000,
      aliquotaTotalImpostos: 18,
    });

    expect(comp.classificacao).toBe("agressiva");
    expect(comp.riscoAbaixoDoPiso).toBe(true);
    expect(comp.resumo).toContain("abaixo do seu lance piso");
  });

  it("gera Kit Pré-Preparado completo com dados da empresa, persiste no localStorage e atualiza checklist", () => {
    localStorage.setItem(
      "aip_company_data",
      JSON.stringify({
        razonSocial: "LicitPro Comércio Ltda",
        cnpj: "12.345.678/0001-99",
        cidade: "Salvador",
        uf: "BA",
        responsavel: "Maria Oliveira",
      })
    );

    const kit = gerarKitPrePreparado({
      disputaId: "disp-kit-1",
      numeroControlePNCP: "00394460000141-1-000111/2026",
      orgao: "Ministério da Saúde",
      municipio: "Brasília",
      uf: "DF",
      numeroCompra: "PE 111/2026",
      modalidade: "Pregão Eletrônico",
      portal: "Compras.gov.br",
      dataHoraDisputa: "25/05/2026 10:00",
      objetoCompra: "Aquisição de Notebooks i5",
      itensCotados: [
        {
          numeroItem: 1,
          descricao: "Notebook Core i5 16GB",
          quantidade: 10,
          unidade: "UN",
          valorUnitarioEstimado: 5000,
          valorTotalEstimado: 50000,
          custoUnitario: 2700,
          custoTotal: 27000,
          origemCusto: "tabela_propria",
          fornecedorReferencia: "Ingram Micro",
          descontoAtacadoAplicadoPct: 0,
          margemBrutaPct: 46,
        },
      ],
      valorEstimadoTotal: 50000,
      custoProdutosTotal: 27000,
      valorImpostosTotal: 10000,
      aliquotaImpostosPct: 20,
      valorFreteLogisticaTotal: 1350,
      custoTotalOperacao: 38350,
      lancePisoTotal: 43615,
      lanceAlvoSugeridoTotal: 48500,
      lucroNoEstimadoTotal: 11650,
      margemNoEstimadoPct: 23.3,
      margemMinimaExigidaPct: 15,
      resumoFiscal: "Imposto DF (20%)",
      resumoFrete: "Frete BA -> DF (5%)",
    });

    expect(kit.rascunhoPropostaTexto).toContain("LicitPro Comércio Ltda");
    expect(kit.rascunhoPropostaTexto).toContain("12.345.678/0001-99");
    expect(kit.checklistHabilitacao.length).toBeGreaterThanOrEqual(7);

    salvarKitPrePreparado(kit, ["cal-row-999", kit.numeroControlePNCP!]);
    const encontradoPorCalendario = buscarKitPrePreparado(["cal-row-999"]);
    expect(encontradoPorCalendario).not.toBeNull();
    expect(encontradoPorCalendario!.orgao).toBe("Ministério da Saúde");

    const primeiroId = kit.checklistHabilitacao[0].id;
    const atualizado = atualizarItemChecklistKit("disp-kit-1", primeiroId, true);
    expect(atualizado?.checklistHabilitacao[0].concluido).toBe(true);

    const recarregado = buscarKitPrePreparado(["cal-row-999"]);
    expect(recarregado?.checklistHabilitacao[0].concluido).toBe(true);
  });

  it("classifica corretamente produto vs serviço e bloqueia serviços, acessórios e itens fora do escopo solicitado", () => {
    expect(classificarTipoObjeto("Celular 128GB")).toBe("produto");
    expect(classificarTipoObjeto("Notebook Core i5")).toBe("produto");
    expect(classificarTipoObjeto("Serviço de manutenção preventiva de ar condicionado")).toBe("servico");
    expect(classificarTipoObjeto("Locação de notebooks corporativos")).toBe("servico");
    expect(classificarTipoObjeto("Suporte técnico especializado", "MES")).toBe("servico");

    // Sinônimo válido: celular <-> smartphone
    const matchSinonimo = avaliarAderenciaObjetoSolicitado({
      objetoSolicitado: "Celular",
      textoCandidato: "Aquisição de Smartphone 128GB 5G Dual Chip",
      unidadeCandidato: "UN",
    });
    expect(matchSinonimo.aderente).toBe(true);
    expect(matchSinonimo.tipoSolicitado).toBe("produto");
    expect(matchSinonimo.tipoCandidato).toBe("produto");

    // Produto solicitado DEVE rejeitar serviço sobre o mesmo item
    const rejeitaServico = avaliarAderenciaObjetoSolicitado({
      objetoSolicitado: "Celular",
      textoCandidato: "Contratação de serviço de manutenção e reparo de celular corporativo",
      unidadeCandidato: "SERV",
    });
    expect(rejeitaServico.aderente).toBe(false);
    expect(rejeitaServico.tipoCandidato).toBe("servico");

    // Produto solicitado DEVE rejeitar acessórios (capa, película, carregador)
    const rejeitaAcessorio = avaliarAderenciaObjetoSolicitado({
      objetoSolicitado: "Celular",
      textoCandidato: "Capa protetora de silicone anti-impacto para celular",
      unidadeCandidato: "UN",
    });
    expect(rejeitaAcessorio.aderente).toBe(false);

    // Produto solicitado DEVE rejeitar produto completamente diferente
    const rejeitaOutroProduto = avaliarAderenciaObjetoSolicitado({
      objetoSolicitado: "Celular",
      textoCandidato: "Aquisição de Papel Sulfite A4 75g caixa com 10 resmas",
      unidadeCandidato: "CX",
    });
    expect(rejeitaOutroProduto.aderente).toBe(false);

    // Serviço solicitado DEVE aceitar serviço compatível
    const matchServico = avaliarAderenciaObjetoSolicitado({
      objetoSolicitado: "Serviço de manutenção de ar condicionado",
      textoCandidato: "Contratação de empresa para manutenção preventiva de ar condicionado split",
      unidadeCandidato: "MES",
    });
    expect(matchServico.aderente).toBe(true);
    expect(matchServico.tipoSolicitado).toBe("servico");
    expect(matchServico.tipoCandidato).toBe("servico");
  });

  it("extrai nomes limpos de sites e canais reais a partir da URL da cotação", () => {
    expect(extrairNomeCanalDeUrl("https://www.mercadolivre.com.br/smartphone-samsung/p/MLB123")).toBe(
      "Mercado Livre"
    );
    expect(extrairNomeCanalDeUrl("https://www.amazon.com.br/dp/B0XXXX")).toBe("Amazon Brasil");
    expect(extrairNomeCanalDeUrl("https://www.kabum.com.br/produto/12345")).toBe("KaBuM!");
    expect(extrairNomeCanalDeUrl("https://pncp.gov.br/app/editais/123")).toBe(
      "PNCP (Contratos Similares)"
    );
  });
});

