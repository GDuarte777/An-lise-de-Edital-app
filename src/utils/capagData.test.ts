import { describe, expect, it } from "vitest";
import {
  extrairLocalidadeDeTexto,
  registrarDadosOficiaisStnMunicipios,
  resolverCapagPorOrgaoOuLocal,
} from "./capagData";
import { construirDossieExecutivo } from "./dossieExecutivo";
import type { EditalAnalysis } from "../types";

describe("CAPAG Municipal — Prioridade de Cidades nas Disputas", () => {
  it("prioriza CAPAG do município mesmo quando o Estado tem nota diferente (Uberlândia/MG vs Estado MG)", () => {
    const ente = resolverCapagPorOrgaoOuLocal({
      uf: "MG",
      municipio: "Uberlândia",
      orgao: "PREFEITURA MUNICIPAL DE UBERLÂNDIA - ESTADO DE MINAS GERAIS",
      priorizarMunicipio: true,
    });

    expect(ente.esfera).toBe("Município");
    expect(ente.nome).toBe("Uberlândia");
    expect(ente.uf).toBe("MG");
    expect(ente.notaCapag).toBe("A");
  });

  it("não confunde Município de União da Vitória com União Federal", () => {
    const ente = resolverCapagPorOrgaoOuLocal({
      uf: "PR",
      municipio: "União da Vitória",
      orgao: "MUNICÍPIO DE UNIÃO DA VITÓRIA",
      priorizarMunicipio: true,
    });

    expect(ente.esfera).toBe("Município");
    expect(ente.nome).toBe("União da Vitória");
    expect(ente.uf).toBe("PR");
  });

  it("extrai o município diretamente do nome do órgão quando municipio/uf não vêm preenchidos", () => {
    const enteCampinas = resolverCapagPorOrgaoOuLocal({
      orgao: "Prefeitura Municipal de Campinas - SP",
      priorizarMunicipio: true,
    });
    expect(enteCampinas.esfera).toBe("Município");
    expect(enteCampinas.nome).toBe("Campinas");
    expect(enteCampinas.uf).toBe("SP");
    expect(enteCampinas.notaCapag).toBe("A");

    const enteMaua = resolverCapagPorOrgaoOuLocal({
      orgao: "Fundo Municipal de Saúde de Mauá",
      uf: "SP",
      priorizarMunicipio: true,
    });
    expect(enteMaua.esfera).toBe("Município");
    expect(enteMaua.nome).toBe("Mauá");
    expect(enteMaua.notaCapag).toBe("C");
  });

  it("preserva nomes de cidades com hífen ao extrair localidade (ex.: Ji-Paraná/RO)", () => {
    const loc = extrairLocalidadeDeTexto("Prefeitura Municipal de Ji-Paraná - RO");
    expect(loc.municipio).toBe("Ji-Paraná");
    expect(loc.uf).toBe("RO");

    const ente = resolverCapagPorOrgaoOuLocal({
      orgao: "Prefeitura Municipal de Ji-Paraná - RO",
      priorizarMunicipio: true,
    });
    expect(ente.esfera).toBe("Município");
    expect(ente.nome).toBe("Ji-Paraná");
    expect(ente.uf).toBe("RO");
  });

  it("ignora menções a Lei Federal ou Estado no texto completo do PDF quando a disputa é municipal", () => {
    const ente = resolverCapagPorOrgaoOuLocal({
      uf: "MG",
      municipio: "Uberlândia",
      orgao: "Prefeitura Municipal de Uberlândia",
      textoApoio:
        "PREGÃO ELETRÔNICO regido pela Lei Federal nº 14.133/2021. Certidão Conjunta da Receita Federal e Procuradoria da União. Estado de Minas Gerais.",
      priorizarMunicipio: true,
    });

    expect(ente.esfera).toBe("Município");
    expect(ente.nome).toBe("Uberlândia");
    expect(ente.notaCapag).toBe("A");
  });

  it("retorna CAPAG do Estado apenas quando o órgão é genuinamente estadual (mesmo com sede na capital)", () => {
    const enteMg = resolverCapagPorOrgaoOuLocal({
      uf: "MG",
      municipio: "Belo Horizonte",
      orgao: "Secretaria de Estado de Saúde de Minas Gerais",
      esferaId: "E",
      priorizarMunicipio: true,
    });

    expect(enteMg.esfera).toBe("Estado");
    expect(enteMg.uf).toBe("MG");
    expect(enteMg.notaCapag).toBe("D");

    const enteRj = resolverCapagPorOrgaoOuLocal({
      uf: "RJ",
      municipio: "Rio de Janeiro",
      orgao: "Secretaria de Estado de Administração do Rio de Janeiro",
      priorizarMunicipio: true,
    });

    expect(enteRj.esfera).toBe("Estado");
    expect(enteRj.uf).toBe("RJ");
    expect(enteRj.notaCapag).toBe("D");
  });

  it("retorna esfera Municipal para cidade do interior que não está na lista curada", () => {
    const ente = resolverCapagPorOrgaoOuLocal({
      uf: "MG",
      municipio: "Patos de Minas",
      orgao: "Município de Patos de Minas",
      codigoIbge: "3148004",
      esferaId: "M",
      priorizarMunicipio: true,
    });

    expect(ente.esfera).toBe("Município");
    expect(ente.nome).toBe("Patos de Minas");
    expect(ente.uf).toBe("MG");
    expect(ente.codigoIbge).toBe("3148004");
  });

  it("sobrescreve a nota municipal quando chegam dados oficiais da STN/Tesouro Transparente", () => {
    const qtd = registrarDadosOficiaisStnMunicipios([
      {
        codigoIbge: "3148004",
        nome: "Patos de Minas",
        uf: "MG",
        notaCapag: "A+",
        endividamento: 19.4,
        poupancaCorrente: 81.2,
        liquidez: 25.0,
        anoReferencia: 2025,
        fonteOficial: "Tesouro Transparente / STN Oficial (CAPAG Municípios)",
      },
    ]);

    expect(qtd).toBe(1);

    const ente = resolverCapagPorOrgaoOuLocal({
      uf: "MG",
      municipio: "Patos de Minas",
      codigoIbge: "3148004",
      orgao: "Prefeitura Municipal de Patos de Minas",
      priorizarMunicipio: true,
    });

    expect(ente.esfera).toBe("Município");
    expect(ente.notaCapag).toBe("A+");
    expect(ente.fonteOficial).toContain("Tesouro Transparente");
  });

  it("construirDossieExecutivo cita o CAPAG do Município e não cai para o Estado pelo rawText", () => {
    const editalMock = {
      identificacaoCertame: {
        modalidade: "Pregão Eletrônico",
        numeroEdital: "045/2026",
        orgaoComprador: "Prefeitura Municipal de Uberlândia",
        dataHoraSessao: "20/05/2026 09:00",
      },
      dadosOficiaisPNCP: {
        uf: "MG",
        municipio: "Uberlândia",
        orgao: "Prefeitura Municipal de Uberlândia",
        esferaId: "M",
      },
      viabilidadeFinanceira: {
        valorEstimado: "R$ 150.000,00",
        prazoPagamento: "30 dias",
      },
      logisticaCronograma: {
        enderecoEntrega: "Av. Anselmo Alves dos Santos, 600 - Uberlândia/MG",
      },
      rawText:
        "Edital nos termos da Lei Federal 14.133/2021. Regularidade fiscal perante a União e Estado de Minas Gerais.",
      itensEdital: [
        { numero: 1, descricao: "Notebook corporativo", quantidade: 10, unidade: "UN", valorEstimado: "R$ 5.000,00" },
      ],
    } as unknown as EditalAnalysis;

    const dossie = construirDossieExecutivo(editalMock, []);
    const campoCapag = dossie.dadosOficiais.find((d) =>
      d.parametro.toLowerCase().includes("capag")
    );

    expect(campoCapag?.regra).toContain("Município de Uberlândia/MG");
    expect(campoCapag?.regra).toContain("CAPAG A");
    expect(dossie.sinteseTexto).toContain("Município de Uberlândia/MG");
  });
});
