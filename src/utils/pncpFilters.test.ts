import { describe, expect, it } from "vitest";
import {
  montarQueryBuscaIndexadaPncp,
  normalizarItemBuscaIndexadaPncp,
  filtrarItensPorFiltrosAvancadosPncp,
} from "./pncpQuery";
import {
  PNCP_MODALIDADES_PADRAO,
  PNCP_TIPOS_INSTRUMENTO_PADRAO,
  PNCP_ESFERAS_PADRAO,
  PNCP_PODERES_PADRAO,
  PNCP_MODOS_DISPUTA_PADRAO,
  PNCP_CRITERIOS_JULGAMENTO_PADRAO,
  PNCP_NORMATIVOS_BASE_PADRAO,
  PNCP_AMPAROS_LEGAIS_PADRAO,
  mesclarFacetasDinamicasPncp,
  formatarCnpjCurto,
} from "./pncpCatalogs";

describe("Filtros oficiais do PNCP — query, normalização, refinamento e catálogos", () => {
  it("serializa todos os 18 filtros oficiais na query do /api/search/ com separador '|'", () => {
    const qs = montarQueryBuscaIndexadaPncp({
      q: "ambulancia",
      status: "recebendo_proposta",
      ufs: ["sp", "RJ", "SP"],
      modalidades: ["6", "8"],
      fontes: ["3", "5"],
      tiposInstrumento: ["1", "2"],
      anos: ["2026", "2025"],
      orgaos: ["00.394.460/0001-41", "00394544000185"],
      unidades: ["170010", "250005"],
      municipios: ["3550308", "3304557"],
      municipio: "5300108",
      esferas: ["f", "e"],
      poderes: ["e", "l"],
      emendaParlamentar: "true",
      normativos: ["1", "4"],
      amparosLegais: ["1", "19"],
      modosDisputa: ["1", "3"],
      criteriosJulgamento: ["1", "2"],
      fornecedores: ["12.345.678/0001-90", "123.456.789-01"],
      itemSigiloso: "false",
      notaFiscalEletronica: "true",
      pagina: 2,
      tamanhoPagina: 40,
    });

    const params = new URLSearchParams(qs);
    expect(params.get("q")).toBe("ambulancia");
    expect(params.get("status")).toBe("recebendo_proposta");
    expect(params.get("ufs")).toBe("SP|RJ");
    expect(params.get("modalidades")).toBe("6|8");
    expect(params.get("fontes")).toBe("3|5");
    expect(params.get("tipos_instrumento_convocatorio")).toBe("1|2");
    expect(params.get("anos")).toBe("2026|2025");
    expect(params.get("orgaos")).toBe("00394460000141|00394544000185");
    expect(params.get("unidades")).toBe("170010|250005");
    expect(params.get("municipios")).toBe("3550308|3304557|5300108");
    expect(params.get("esferas")).toBe("F|E");
    expect(params.get("poderes")).toBe("E|L");
    expect(params.get("emenda_parlamentar")).toBe("true");
    expect(params.get("normativos")).toBe("1|4");
    expect(params.get("amparos_legais")).toBe("1|19");
    expect(params.get("modos_disputa")).toBe("1|3");
    expect(params.get("criterios_julgamento")).toBe("1|2");
    expect(params.get("fornecedores")).toBe("12345678000190|12345678901");
    expect(params.get("item_sigiloso")).toBe("false");
    expect(params.get("nota_fiscal_eletronica")).toBe("true");
    expect(params.get("pagina")).toBe("2");
    expect(params.get("tam_pagina")).toBe("40");
  });

  it("omite parâmetros booleanos ou listas vazias quando não selecionados", () => {
    const qs = montarQueryBuscaIndexadaPncp({
      q: "software",
      emendaParlamentar: "",
      itemSigiloso: "",
      notaFiscalEletronica: "",
      anos: [],
      orgaos: [],
    });
    const params = new URLSearchParams(qs);
    expect(params.has("emenda_parlamentar")).toBe(false);
    expect(params.has("item_sigiloso")).toBe(false);
    expect(params.has("nota_fiscal_eletronica")).toBe(false);
    expect(params.has("anos")).toBe(false);
    expect(params.has("orgaos")).toBe(false);
  });

  it("preserva todos os metadados dos novos filtros ao normalizar um item do /api/search/", () => {
    const normalizado = normalizarItemBuscaIndexadaPncp({
      orgao_cnpj: "00.394.544/0001-85",
      orgao_nome: "Ministério da Saúde",
      ano: 2025,
      numero_sequencial: 42,
      modalidade_licitacao_id: 6,
      modalidade_licitacao_nome: "Pregão - Eletrônico",
      tipo_instrumento_convocatorio_id: 1,
      tipo_instrumento_convocatorio_nome: "Edital",
      modo_disputa_id: 3,
      modo_disputa_nome: "Aberto-Fechado",
      criterio_julgamento_id: 1,
      criterio_julgamento_nome: "Menor preço",
      amparo_legal_id: 1,
      amparo_legal_nome: "Lei 14.133/2021, Art. 28, I",
      normativo_base_id: 1,
      normativo_base_nome: "Lei 14.133/2021",
      esfera_id: "f",
      poder_id: "e",
      municipio_id: "5300108",
      municipio_nome: "Brasília",
      uf: "DF",
      unidade_codigo: "250005",
      unidade_nome: "DLOG/MS",
      emenda_parlamentar: true,
      indicador_orcamento_sigiloso: true,
      nota_fiscal_eletronica: false,
      fornecedor_cnpj: "11222333000181",
      fornecedor_nome: "MedSupply Ltda",
      description: "Aquisição de insumos hospitalares",
    });

    expect(normalizado.cnpjOrgao).toBe("00394544000185");
    expect(normalizado.anoCompra).toBe(2025);
    expect(normalizado.tipoInstrumentoConvocatorioId).toBe("1");
    expect(normalizado.tipoInstrumentoConvocatorioNome).toBe("Edital");
    expect(normalizado.modoDisputaId).toBe("3");
    expect(normalizado.criterioJulgamentoId).toBe("1");
    expect(normalizado.amparoLegalId).toBe("1");
    expect(normalizado.normativoBaseId).toBe("1");
    expect(normalizado.esferaId).toBe("F");
    expect(normalizado.poderId).toBe("E");
    expect(normalizado.codigoIbge).toBe("5300108");
    expect(normalizado.emendaParlamentar).toBe(true);
    expect(normalizado.orcamentoSigiloso).toBe(true);
    expect(normalizado.notaFiscalEletronica).toBe(false);
    expect(normalizado.niFornecedor).toBe("11222333000181");
    expect(normalizado.nomeRazaoSocialFornecedor).toBe("MedSupply Ltda");
  });

  it("refina corretamente itens pelos 15 filtros avançados (incluindo strictQuandoAusente)", () => {
    const itemA = normalizarItemBuscaIndexadaPncp({
      orgao_cnpj: "00394544000185",
      orgao_nome: "Ministério da Saúde",
      ano: 2026,
      numero_sequencial: 1,
      tipo_instrumento_convocatorio_id: 1,
      modo_disputa_id: 1,
      criterio_julgamento_id: 1,
      amparo_legal_id: 1,
      normativo_base_id: 1,
      esfera_id: "F",
      poder_id: "E",
      municipio_id: "5300108",
      municipio_nome: "Brasília",
      unidade_codigo: "250005",
      unidade_nome: "DLOG",
      emenda_parlamentar: true,
      indicador_orcamento_sigiloso: true,
      nota_fiscal_eletronica: true,
      fornecedor_cnpj: "11222333000181",
      fornecedor_nome: "Alpha Saúde",
    });

    const itemB = normalizarItemBuscaIndexadaPncp({
      orgao_cnpj: "46395000000139",
      orgao_nome: "Prefeitura do Município de São Paulo",
      ano: 2024,
      numero_sequencial: 2,
      tipo_instrumento_convocatorio_id: 2,
      modo_disputa_id: 4,
      criterio_julgamento_id: 2,
      amparo_legal_id: 19,
      normativo_base_id: 4,
      esfera_id: "M",
      poder_id: "L",
      municipio_id: "3550308",
      municipio_nome: "São Paulo",
      unidade_codigo: "925000",
      unidade_nome: "SMS SP",
      emenda_parlamentar: false,
      indicador_orcamento_sigiloso: false,
      nota_fiscal_eletronica: false,
      fornecedor_cnpj: "99888777000166",
      fornecedor_nome: "Beta Logística",
    });

    const itemSemMetadados = normalizarItemBuscaIndexadaPncp({
      orgao_cnpj: "00394544000185",
      orgao_nome: "Ministério da Saúde",
      ano: 2026,
      numero_sequencial: 3,
    });

    const resultado = filtrarItensPorFiltrosAvancadosPncp([itemA, itemB], {
      anos: ["2026"],
      tiposInstrumento: ["1"],
      orgaos: ["00.394.544/0001-85"],
      unidades: ["250005"],
      municipios: ["5300108"],
      esferas: ["F"],
      poderes: ["E"],
      modosDisputa: ["1"],
      criteriosJulgamento: ["1"],
      amparosLegais: ["1"],
      normativos: ["1"],
      emendaParlamentar: "true",
      itemSigiloso: "true",
      notaFiscalEletronica: "true",
      fornecedores: ["11222333000181"],
    });
    expect(resultado).toHaveLength(1);
    expect(resultado[0].sequencialCompra).toBe(1);

    // Em modo não-estrito, item sem esferaId passa (confia no filtro server-side do /api/search/)
    expect(
      filtrarItensPorFiltrosAvancadosPncp([itemA, itemSemMetadados], { esferas: ["F"] }, { strictQuandoAusente: false })
    ).toHaveLength(2);

    // Em modo estrito, item sem esferaId é descartado
    expect(
      filtrarItensPorFiltrosAvancadosPncp([itemA, itemSemMetadados], { esferas: ["F"] }, { strictQuandoAusente: true })
    ).toHaveLength(1);
  });

  it("mescla facetas dinâmicas de Órgãos, Unidades e Fornecedores sem duplicar", () => {
    const base = {
      orgaos: [{ id: "00394460000141", codigo: formatarCnpjCurto("00394460000141"), nome: "Ministério da Fazenda" }],
      unidades: [],
      fornecedores: [],
    };

    const mesclado = mesclarFacetasDinamicasPncp(
      base,
      [
        {
          cnpjOrgao: "00394460000141",
          orgaoEntidade: { cnpj: "00394460000141", razaoSocial: "Ministério da Fazenda" },
          unidadeOrgao: { codigoUnidade: "170010", nomeUnidade: "SPOA/MF", ufSigla: "DF" },
          niFornecedor: "11.222.333/0001-81",
          nomeRazaoSocialFornecedor: "TechGov S/A",
        },
        {
          cnpjOrgao: "00394544000185",
          orgaoEntidade: { cnpj: "00394544000185", razaoSocial: "Ministério da Saúde" },
          unidadeOrgao: { codigoUnidade: "250005", nomeUnidade: "DLOG/MS", ufSigla: "DF" },
        },
      ],
      {
        orgaos: [{ id: "00394544000185", nome: "Ministério da Saúde" }],
        unidades: [{ id: "170010", nome: "SPOA/MF", uf: "DF" }],
        fornecedores: [{ cnpj: "99888777000166", nome: "Nova Fornecedora Ltda" }],
      }
    );

    expect(mesclado.orgaos.map((o) => o.id)).toEqual(["00394460000141", "00394544000185"]);
    expect(mesclado.unidades.map((u) => u.id)).toEqual(["170010", "250005"]);
    expect(mesclado.fornecedores.map((f) => f.id)).toEqual(["99888777000166", "11222333000181"]);
  });

  it("mantém catálogos fallback oficiais completos para todos os domínios do PNCP", () => {
    expect(PNCP_MODALIDADES_PADRAO).toHaveLength(13);
    expect(PNCP_TIPOS_INSTRUMENTO_PADRAO).toHaveLength(4);
    expect(PNCP_ESFERAS_PADRAO).toHaveLength(4);
    expect(PNCP_PODERES_PADRAO).toHaveLength(4);
    expect(PNCP_MODOS_DISPUTA_PADRAO).toHaveLength(6);
    expect(PNCP_CRITERIOS_JULGAMENTO_PADRAO).toHaveLength(15);
    expect(PNCP_NORMATIVOS_BASE_PADRAO.length).toBeGreaterThanOrEqual(9);
    expect(PNCP_AMPAROS_LEGAIS_PADRAO.length).toBeGreaterThanOrEqual(20);
  });
});
