// ═══════════════════════════════════════════════════════════════════════
// REGRAS DA API DE CONSULTA E BUSCA DO PNCP
//
// Este módulo concentra o que a API exige e o que ela devolve. Fica separado
// do server.ts por um motivo prático: era exatamente aqui que estava o defeito
// que zerava o Radar, e regra que decide se o usuário vê ou não uma licitação
// precisa ser testável sem subir servidor nem depender do portal estar no ar.
//
// Documentação oficial: Manual das APIs de Consultas do PNCP
// (https://www.gov.br/pncp/pt-br/central-de-conteudo/manuais) e o Swagger em
// https://pncp.gov.br/api/consulta/swagger-ui/index.html
// ═══════════════════════════════════════════════════════════════════════

/**
 * Teto de registros por página nos endpoints de CONTRATAÇÕES.
 *
 * ⚠️ O código anterior usava 500. O manual v1.0 realmente cita 500, mas esse
 * valor vale para atas, contratos e PCA — nas contratações o teto é 50, e a API
 * responde 400 "Tamanho de página inválido" para qualquer valor acima disso.
 *
 * O efeito era total: toda consulta do Radar voltava 400, o cliente traduzia o
 * erro para `null`, a paginação interpretava `null` como "acabaram as páginas"
 * e a rota concluía que o PNCP estava fora do ar. A busca não trazia "poucas"
 * licitações — não trazia nenhuma.
 */
export const PNCP_TAMANHO_PAGINA_CONTRATACOES = 50;

/** O menor tamanho de página aceito pela API, em qualquer endpoint. */
export const PNCP_TAMANHO_PAGINA_MINIMO = 10;

// ───────────────────────── prazos ─────────────────────────
//
// Medição do workflow pncp-contract.yml em 19/09/2026, contra o portal real:
//
//   Pregão Eletrônico (mod. 6)   34,2 s   HTTP 200
//   Inexigibilidade   (mod. 9)   33,3 s   HTTP 200
//   horizonte 365d (o do Radar)  53,0 s   HTTP 500
//   modalidades 8, 7, 1          55,0 s   sem resposta
//
// Nenhuma consulta bem-sucedida respondeu em menos de 33 segundos. Os prazos
// vivem aqui, e não só no server, porque a relação entre eles é o que decide
// se a busca funciona — e isso precisa ser verificável sem subir servidor.

/** A resposta 200 mais lenta que já medimos. Base de calibração do timeout. */
export const PNCP_LATENCIA_OK_MEDIDA_MS = 34_200;

/**
 * Teto por consulta. Precisa ficar ACIMA da latência medida — com 22 s, valor
 * anterior, toda consulta era abortada antes de o portal responder e o Radar
 * não trazia nada — e abaixo dos 55 s em que o portal claramente travou.
 */
export const PNCP_TIMEOUT_PADRAO_MS = 45_000;

/** Orçamento da varredura inteira. Precisa caber na duração da função. */
export const PNCP_ORCAMENTO_PADRAO_MS = 50_000;

/** Teto de duração da função serverless (60 s é o limite do plano Hobby). */
export const PNCP_MAX_DURACAO_PADRAO_S = 60;

/** Tabela de domínio "Modalidade de Contratação" do PNCP. */
export const PNCP_MODALIDADES: Record<string, string> = {
  "1": "Leilão - Eletrônico",
  "2": "Diálogo Competitivo",
  "3": "Concurso",
  "4": "Concorrência - Eletrônica",
  "5": "Concorrência - Presencial",
  "6": "Pregão - Eletrônico",
  "7": "Pregão - Presencial",
  "8": "Dispensa de Licitação",
  "9": "Inexigibilidade",
  "10": "Manifestação de Interesse",
  "11": "Pré-qualificação",
  "12": "Credenciamento",
  "13": "Leilão - Presencial",
};

/**
 * `codigoModalidadeContratacao` é obrigatório nos dois endpoints de
 * contratação — não existe "buscar todas de uma vez". Cobrir o PNCP inteiro
 * significa, necessariamente, uma varredura por modalidade.
 *
 * A ordem não é alfabética nem numérica: é por volume de oportunidade real.
 * Quando o orçamento de tempo acaba no meio da varredura, o que já foi
 * carregado é o que mais interessa ao usuário, e não o que veio primeiro no
 * código de domínio.
 */
export const PNCP_MODALIDADES_POR_RELEVANCIA = ["6", "8", "4", "9", "12", "7", "5", "11", "13", "1", "3", "2", "10"];

export function nomeModalidade(codigo: string | number | null | undefined): string {
  return PNCP_MODALIDADES[String(codigo ?? "")] || "";
}

/** "AAAAMMDD", o formato de data exigido pela API. */
export function formatarDataPncp(date: Date): string {
  const ano = date.getFullYear();
  const mes = String(date.getMonth() + 1).padStart(2, "0");
  const dia = String(date.getDate()).padStart(2, "0");
  return `${ano}${mes}${dia}`;
}

export type EndpointContratacao = "publicacao" | "proposta";

export type StatusBuscaPncp = "abertas" | "todos" | "recebendo_proposta" | "propostas_encerradas" | "encerradas";

/** Normaliza texto para comparação sem diferenciar acentos ou maiúsculas. */
export function normalizarTextoBuscaPncp(valor: string | null | undefined): string {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Verifica se uma contratação do PNCP continua aberta (não encerrada, não
 * cancelada/revogada/anulada/suspensa/homologada e sem prazo de propostas expirado).
 */
export function ehContratacaoAbertaPncp(item: any, agoraMs = Date.now()): boolean {
  if (!item || typeof item !== "object") return false;
  if (item.cancelado === true) return false;

  const situacao = normalizarTextoBuscaPncp(
    item.situacaoCompraNome || item.situacao_nome || item.situacao || ""
  );
  if (
    situacao &&
    /\b(encerrad[ao]s?|cancelad[ao]s?|revogad[ao]s?|anulad[ao]s?|suspens[ao]s?|homologad[ao]s?|concluid[ao]s?|fracassad[ao]s?|desert[ao]s?)\b/.test(
      situacao
    )
  ) {
    return false;
  }

  const homologado = Number(
    item.valorTotalHomologado ?? item.valor_total_homologado ?? item.valorHomologadoRaw ?? 0
  );
  if (Number.isFinite(homologado) && homologado > 0) {
    return false;
  }

  const rawFim =
    item.dataEncerramentoProposta ||
    item.data_encerramento_proposta ||
    item.data_fim_recebimento_propostas ||
    item.data_fim_vigencia ||
    "";
  if (rawFim) {
    const fimMs = Date.parse(String(rawFim));
    if (Number.isFinite(fimMs) && fimMs < agoraMs) {
      return false;
    }
  }

  return true;
}

export interface ParametrosConsulta {
  endpoint: EndpointContratacao;
  modalidade: string;
  pagina: number;
  dataFinal: string;
  /** Só existe no endpoint de publicação; a API rejeita no de proposta. */
  dataInicial?: string;
  uf?: string;
  municipio?: string;
  tamanhoPagina?: number;
}

/**
 * Monta a query string de uma consulta de contratações.
 *
 * `dataInicial` é deliberadamente descartada no endpoint de proposta: lá o
 * recorte é o prazo de recebimento ainda aberto, e mandar um parâmetro que o
 * endpoint não conhece é uma forma conhecida de tomar 400.
 */
export function montarQueryContratacoes(p: ParametrosConsulta): string {
  const tamanho = Math.min(
    PNCP_TAMANHO_PAGINA_CONTRATACOES,
    Math.max(PNCP_TAMANHO_PAGINA_MINIMO, p.tamanhoPagina ?? PNCP_TAMANHO_PAGINA_CONTRATACOES),
  );

  const query = new URLSearchParams({
    dataFinal: p.dataFinal,
    codigoModalidadeContratacao: p.modalidade,
    pagina: String(p.pagina),
    tamanhoPagina: String(tamanho),
  });

  if (p.endpoint === "publicacao" && p.dataInicial) query.set("dataInicial", p.dataInicial);
  if (p.uf) query.set("uf", p.uf);
  if (p.municipio) query.set("codigoMunicipioIbge", p.municipio);

  return query.toString();
}

export interface FiltrosAvancadosPncp {
  tiposInstrumento?: string[];
  anos?: string[];
  orgaos?: string[];
  unidades?: string[];
  municipios?: string[];
  esferas?: string[];
  poderes?: string[];
  emendaParlamentar?: "" | "true" | "false";
  normativos?: string[];
  amparosLegais?: string[];
  modosDisputa?: string[];
  criteriosJulgamento?: string[];
  fornecedores?: string[];
  itemSigiloso?: "" | "true" | "false";
  notaFiscalEletronica?: "" | "true" | "false";
}

export interface ParametrosBuscaIndexadaPncp extends FiltrosAvancadosPncp {
  q?: string;
  municipio?: string;
  ufs?: string[];
  modalidades?: string[];
  fontes?: string[];
  status?: StatusBuscaPncp;
  pagina?: number;
  tamanhoPagina?: number;
}

/**
 * Monta a query string para a API indexada de busca do Portal PNCP (`/api/search/`).
 *
 * Ao contrário do endpoint `/api/consulta/v1/contratacoes`, que exige varrer
 * uma modalidade por vez e não filtra palavras-chave no servidor, o `/api/search/`
 * é o mesmo motor usado pela interface web oficial `pncp.gov.br/app/editais`:
 * pesquisa em todas as modalidades simultaneamente, suporta `status=todos`
 * (abertas e encerradas), `recebendo_proposta` ou `encerradas`, aceita todos os
 * 18 filtros oficiais separados por `|` e responde em menos de 1 segundo.
 */
export function montarQueryBuscaIndexadaPncp(p: ParametrosBuscaIndexadaPncp): string {
  const pagina = Math.max(1, p.pagina ?? 1);
  const tamPagina = Math.min(100, Math.max(10, p.tamanhoPagina ?? 20));
  const statusApi =
    p.status === "abertas" || p.status === "recebendo_proposta"
      ? "recebendo_proposta"
      : p.status === "propostas_encerradas" || p.status === "encerradas"
      ? p.status
      : "todos";

  const query = new URLSearchParams({
    tipos_documento: "edital",
    ordenacao: "-data",
    pagina: String(pagina),
    tam_pagina: String(tamPagina),
    status: statusApi,
  });

  const termos = [p.q?.trim(), p.municipio && !/^\d+$/.test(p.municipio.trim()) ? p.municipio.trim() : ""]
    .filter(Boolean)
    .join(" ")
    .trim();
  if (termos) {
    query.set("q", termos);
  }

  const anexarLista = (chave: string, valores?: string[], transform?: (v: string) => string) => {
    if (!Array.isArray(valores) || valores.length === 0) return;
    const limpos = Array.from(
      new Set(
        valores
          .map((v) => (transform ? transform(String(v)) : String(v).trim()))
          .filter(Boolean)
      )
    );
    if (limpos.length > 0) {
      query.set(chave, limpos.join("|"));
    }
  };

  // O motor /api/search/ do PNCP exige parâmetros no plural separados por `|`.
  anexarLista("ufs", p.ufs, (u) => u.trim().toUpperCase());
  anexarLista("modalidades", p.modalidades);
  anexarLista("fontes", p.fontes);
  anexarLista("tipos_instrumento_convocatorio", p.tiposInstrumento);
  anexarLista("anos", p.anos, (a) => a.replace(/\D/g, ""));
  anexarLista("orgaos", p.orgaos, (o) => {
    const digitos = o.replace(/\D/g, "");
    return digitos.length === 14 ? digitos : o.trim();
  });
  anexarLista("unidades", p.unidades);

  const municipiosCombinados = [
    ...(Array.isArray(p.municipios) ? p.municipios : []),
    ...(p.municipio && /^\d+$/.test(p.municipio.trim()) ? [p.municipio.trim()] : []),
  ];
  anexarLista("municipios", municipiosCombinados);

  anexarLista("esferas", p.esferas, (e) => e.trim().toUpperCase());
  anexarLista("poderes", p.poderes, (pod) => pod.trim().toUpperCase());
  anexarLista("normativos", p.normativos);
  anexarLista("amparos_legais", p.amparosLegais);
  anexarLista("modos_disputa", p.modosDisputa);
  anexarLista("criterios_julgamento", p.criteriosJulgamento);
  anexarLista("fornecedores", p.fornecedores, (f) => {
    const digitos = f.replace(/\D/g, "");
    return digitos.length === 11 || digitos.length === 14 ? digitos : f.trim();
  });

  if (p.emendaParlamentar === "true" || p.emendaParlamentar === "false") {
    query.set("emenda_parlamentar", p.emendaParlamentar);
  }
  if (p.itemSigiloso === "true" || p.itemSigiloso === "false") {
    query.set("item_sigiloso", p.itemSigiloso);
  }
  if (p.notaFiscalEletronica === "true" || p.notaFiscalEletronica === "false") {
    query.set("nota_fiscal_eletronica", p.notaFiscalEletronica);
  }

  return query.toString();
}

/**
 * Aplica refinamento seguro sobre uma lista de contratações normalizadas
 * usando os 14 filtros avançados do PNCP (útil tanto para reforçar a resposta
 * do `/api/search/` quanto para manter consistência no fallback `/api/consulta/v1`).
 */
export function filtrarItensPorFiltrosAvancadosPncp<T extends Record<string, any>>(
  itens: T[],
  filtros: FiltrosAvancadosPncp,
  opcoes: { strictQuandoAusente?: boolean } = {}
): T[] {
  const strict = Boolean(opcoes.strictQuandoAusente);
  const temLista = (arr?: string[]) => Array.isArray(arr) && arr.length > 0;

  return itens.filter((item) => {
    if (temLista(filtros.anos)) {
      const anoItem = String(item.anoCompra ?? item.ano ?? "").trim();
      if (anoItem && !filtros.anos!.includes(anoItem)) return false;
      if (!anoItem && strict) return false;
    }

    if (temLista(filtros.tiposInstrumento)) {
      const tipoId = String(item.tipoInstrumentoConvocatorioId ?? "").trim();
      if (tipoId && !filtros.tiposInstrumento!.includes(tipoId)) return false;
      if (!tipoId && strict) return false;
    }

    if (temLista(filtros.orgaos)) {
      const cnpjItem = String(item.cnpjOrgao || item.orgaoEntidade?.cnpj || "").replace(/\D/g, "");
      const nomeItem = normalizarTextoBuscaPncp(item.orgaoEntidade?.razaoSocial || "");
      const bate = filtros.orgaos!.some((sel) => {
        const selDigits = sel.replace(/\D/g, "");
        if (selDigits.length === 14 && cnpjItem) return cnpjItem === selDigits;
        const selNorm = normalizarTextoBuscaPncp(sel);
        return selNorm.length >= 2 && (nomeItem.includes(selNorm) || cnpjItem === selDigits);
      });
      if ((cnpjItem || nomeItem) && !bate) return false;
    }

    if (temLista(filtros.unidades)) {
      const codUnid = String(item.unidadeOrgao?.codigoUnidade || item.unidade_codigo || "").trim();
      const nomeUnid = normalizarTextoBuscaPncp(item.unidadeOrgao?.nomeUnidade || "");
      const bate = filtros.unidades!.some((sel) => {
        const clean = sel.trim();
        if (codUnid && clean === codUnid) return true;
        const selNorm = normalizarTextoBuscaPncp(clean);
        return selNorm.length >= 2 && nomeUnid.includes(selNorm);
      });
      if (codUnid && !bate) return false;
      if (!codUnid && strict) return false;
    }

    if (temLista(filtros.municipios)) {
      const ibgeItem = String(item.codigoIbge || item.unidadeOrgao?.codigoIbge || "").replace(/\D/g, "");
      const nomeMun = normalizarTextoBuscaPncp(item.unidadeOrgao?.municipioNome || "");
      const bate = filtros.municipios!.some((sel) => {
        const dig = sel.replace(/\D/g, "");
        if (dig && ibgeItem) return ibgeItem === dig;
        const selNorm = normalizarTextoBuscaPncp(sel);
        return selNorm.length >= 2 && nomeMun.includes(selNorm);
      });
      if ((ibgeItem || nomeMun) && !bate) return false;
    }

    if (temLista(filtros.esferas)) {
      const esferaItem = String(item.esferaId || item.orgaoEntidade?.esferaId || "").trim().toUpperCase();
      if (esferaItem && !filtros.esferas!.map((e) => e.toUpperCase()).includes(esferaItem)) return false;
      if (!esferaItem && strict) return false;
    }

    if (temLista(filtros.poderes)) {
      const poderItem = String(item.poderId || item.orgaoEntidade?.poderId || "").trim().toUpperCase();
      if (poderItem && !filtros.poderes!.map((p) => p.toUpperCase()).includes(poderItem)) return false;
      if (!poderItem && strict) return false;
    }

    if (temLista(filtros.modosDisputa)) {
      const modoId = String(item.modoDisputaId ?? "").trim();
      if (modoId && !filtros.modosDisputa!.includes(modoId)) return false;
      if (!modoId && strict) return false;
    }

    if (temLista(filtros.criteriosJulgamento)) {
      const critId = String(item.criterioJulgamentoId ?? "").trim();
      if (critId && !filtros.criteriosJulgamento!.includes(critId)) return false;
      if (!critId && strict) return false;
    }

    if (temLista(filtros.amparosLegais)) {
      const amparoId = String(item.amparoLegalId ?? "").trim();
      if (amparoId && !filtros.amparosLegais!.includes(amparoId)) return false;
      if (!amparoId && strict) return false;
    }

    if (temLista(filtros.normativos)) {
      const normId = String(item.normativoBaseId ?? "").trim();
      if (normId && !filtros.normativos!.includes(normId)) return false;
      if (!normId && strict) return false;
    }

    if (filtros.emendaParlamentar === "true" || filtros.emendaParlamentar === "false") {
      if (typeof item.emendaParlamentar === "boolean") {
        const esperado = filtros.emendaParlamentar === "true";
        if (item.emendaParlamentar !== esperado) return false;
      } else if (strict) {
        return false;
      }
    }

    if (filtros.itemSigiloso === "true" || filtros.itemSigiloso === "false") {
      if (typeof item.orcamentoSigiloso === "boolean") {
        const esperado = filtros.itemSigiloso === "true";
        if (item.orcamentoSigiloso !== esperado) return false;
      }
    }

    if (filtros.notaFiscalEletronica === "true" || filtros.notaFiscalEletronica === "false") {
      if (typeof item.notaFiscalEletronica === "boolean") {
        const esperado = filtros.notaFiscalEletronica === "true";
        if (item.notaFiscalEletronica !== esperado) return false;
      } else if (strict) {
        return false;
      }
    }

    if (temLista(filtros.fornecedores)) {
      const listaItem: string[] = [];
      if (item.niFornecedor) listaItem.push(String(item.niFornecedor));
      if (item.nomeRazaoSocialFornecedor) listaItem.push(String(item.nomeRazaoSocialFornecedor));
      if (Array.isArray(item.fornecedores)) {
        for (const f of item.fornecedores) {
          if (typeof f === "string") listaItem.push(f);
          else if (f && typeof f === "object") {
            if (f.niFornecedor || f.cnpj || f.id) listaItem.push(String(f.niFornecedor || f.cnpj || f.id));
            if (f.nomeRazaoSocialFornecedor || f.nome) listaItem.push(String(f.nomeRazaoSocialFornecedor || f.nome));
          }
        }
      }
      if (listaItem.length > 0) {
        const textoForn = normalizarTextoBuscaPncp(listaItem.join(" "));
        const digitosForn = listaItem.map((x) => x.replace(/\D/g, "")).filter(Boolean);
        const bate = filtros.fornecedores!.some((sel) => {
          const d = sel.replace(/\D/g, "");
          if (d.length >= 11 && digitosForn.includes(d)) return true;
          const n = normalizarTextoBuscaPncp(sel);
          return n.length >= 2 && textoForn.includes(n);
        });
        if (!bate) return false;
      } else if (strict) {
        return false;
      }
    }

    return true;
  });
}

/**
 * Converte um registro retornado pelo `/api/search/` do PNCP para o mesmo
 * formato estruturado usado pelo restante da plataforma.
 */
export function normalizarItemBuscaIndexadaPncp(raw: any): any {
  const cnpj = String(raw?.orgao_cnpj || raw?.cnpjOrgao || raw?.orgaoEntidade?.cnpj || "").replace(/\D/g, "");
  const ano = raw?.ano || raw?.anoCompra || new Date().getFullYear();
  const sequencialRaw = raw?.numero_sequencial ?? raw?.sequencialCompra ?? 1;
  const sequencial = Number(sequencialRaw) || 1;
  const numeroControle =
    raw?.numero_controle_pncp ||
    raw?.numeroControlePNCP ||
    (cnpj ? `${cnpj}-1-${String(sequencial).padStart(6, "0")}/${ano}` : "");

  const modalidadeId =
    raw?.modalidade_licitacao_id != null
      ? String(raw.modalidade_licitacao_id)
      : raw?.modalidadeId != null
      ? String(raw.modalidadeId)
      : "";

  const modalidadeNome =
    raw?.modalidade_licitacao_nome ||
    raw?.modalidadeNome ||
    PNCP_MODALIDADES[modalidadeId] ||
    "Licitação Pública";

  const orgaoNome =
    raw?.orgao_nome ||
    raw?.orgaoEntidade?.razaoSocial ||
    "Órgão Público";

  const ufSigla =
    raw?.uf ||
    raw?.unidadeOrgao?.ufSigla ||
    "BR";

  const municipioNome =
    raw?.municipio_nome ||
    raw?.unidadeOrgao?.municipioNome ||
    "";

  const codigoUnidade =
    raw?.unidade_codigo ||
    raw?.unidadeOrgao?.codigoUnidade ||
    "";

  const nomeUnidade =
    raw?.unidade_nome ||
    raw?.unidadeOrgao?.nomeUnidade ||
    "";

  const valorEstimadoRaw =
    typeof raw?.valor_total_estimado === "number" && raw.valor_total_estimado > 0
      ? raw.valor_total_estimado
      : typeof raw?.valor_global === "number" && raw.valor_global > 0
      ? raw.valor_global
      : typeof raw?.valorTotalEstimado === "number" && raw.valorTotalEstimado > 0
      ? raw.valorTotalEstimado
      : Number(raw?.valor_total_estimado ?? raw?.valor_global ?? raw?.valorTotalEstimado) || 0;

  const valorHomologadoRaw =
    typeof raw?.valor_total_homologado === "number" && raw.valor_total_homologado > 0
      ? raw.valor_total_homologado
      : typeof raw?.valorTotalHomologado === "number" && raw.valorTotalHomologado > 0
      ? raw.valorTotalHomologado
      : Number(raw?.valor_total_homologado ?? raw?.valorTotalHomologado) || 0;

  const orcamentoSigiloso = Boolean(raw?.indicador_orcamento_sigiloso ?? raw?.orcamentoSigiloso);

  const fonteId = raw?.usuario_id != null ? String(raw.usuario_id) : "";
  const fonteNome = String(raw?.usuario_nome || raw?.usuarioNome || "").trim();
  const tituloDocumento = String(raw?.title || "").trim();
  const objetoCompra = String(raw?.description || raw?.objetoCompra || raw?.objeto || raw?.title || "").trim();

  const codigoIbge = String(
    raw?.municipio_id ||
      raw?.codigo_ibge ||
      raw?.unidadeOrgao?.codigoIbge ||
      raw?.codigoIbge ||
      ""
  ).replace(/\D/g, "");

  const esferaId = String(
    raw?.esfera_id ||
      raw?.orgaoEntidade?.esferaId ||
      raw?.esferaId ||
      ""
  )
    .trim()
    .toUpperCase();

  const poderId = String(
    raw?.poder_id ||
      raw?.orgaoEntidade?.poderId ||
      raw?.poderId ||
      ""
  )
    .trim()
    .toUpperCase();

  const tipoInstrumentoId =
    raw?.tipo_instrumento_convocatorio_id ??
    raw?.tipoInstrumentoConvocatorioCodigo ??
    raw?.tipoInstrumentoConvocatorioId;
  const tipoInstrumentoNome = String(
    raw?.tipo_instrumento_convocatorio_nome ||
      raw?.tipoInstrumentoConvocatorioNome ||
      ""
  ).trim();

  const modoDisputaId = raw?.modo_disputa_id ?? raw?.modoDisputaId;
  const modoDisputaNome = String(raw?.modo_disputa_nome || raw?.modoDisputaNome || "").trim();

  const criterioJulgamentoId = raw?.criterio_julgamento_id ?? raw?.criterioJulgamentoId;
  const criterioJulgamentoNome = String(
    raw?.criterio_julgamento_nome || raw?.criterioJulgamentoNome || ""
  ).trim();

  const amparoLegalId = raw?.amparo_legal_id ?? raw?.amparoLegal?.codigo ?? raw?.amparoLegalId;
  const amparoLegalNome = String(
    raw?.amparo_legal_nome || raw?.amparoLegal?.nome || raw?.amparoLegalNome || ""
  ).trim();

  const normativoBaseId = raw?.normativo_base_id ?? raw?.amparoLegal?.normativoBase?.id ?? raw?.normativoBaseId;
  const normativoBaseNome = String(
    raw?.normativo_base_nome || raw?.amparoLegal?.normativoBase?.nome || raw?.normativoBaseNome || ""
  ).trim();

  const emendaRaw = raw?.emenda_parlamentar ?? raw?.possuiEmendaParlamentar ?? raw?.emendaParlamentar;
  const emendaParlamentar = typeof emendaRaw === "boolean" ? emendaRaw : undefined;

  const nfeRaw = raw?.nota_fiscal_eletronica ?? raw?.possuiNotaFiscalEletronica ?? raw?.notaFiscalEletronica;
  const notaFiscalEletronica = typeof nfeRaw === "boolean" ? nfeRaw : undefined;

  return {
    numeroControlePNCP: numeroControle,
    idContratacaoPNCP: numeroControle,
    cnpjOrgao: cnpj,
    anoCompra: Number(ano) || new Date().getFullYear(),
    sequencialCompra: sequencial,
    numeroCompra: raw?.numero_compra || raw?.numero || raw?.numeroCompra || String(sequencial),
    tituloDocumento,
    processo: raw?.numero_processo || raw?.processo || raw?.title || "",
    objetoCompra,
    modalidadeId: modalidadeId ? Number(modalidadeId) || modalidadeId : undefined,
    modalidadeNome,
    tipoInstrumentoConvocatorioId: tipoInstrumentoId != null ? String(tipoInstrumentoId) : undefined,
    tipoInstrumentoConvocatorioNome: tipoInstrumentoNome || undefined,
    modoDisputaId: modoDisputaId != null ? String(modoDisputaId) : undefined,
    modoDisputaNome: modoDisputaNome || undefined,
    criterioJulgamentoId: criterioJulgamentoId != null ? String(criterioJulgamentoId) : undefined,
    criterioJulgamentoNome: criterioJulgamentoNome || undefined,
    amparoLegalId: amparoLegalId != null ? String(amparoLegalId) : undefined,
    amparoLegalNome: amparoLegalNome || undefined,
    normativoBaseId: normativoBaseId != null ? String(normativoBaseId) : undefined,
    normativoBaseNome: normativoBaseNome || undefined,
    emendaParlamentar,
    notaFiscalEletronica,
    situacaoCompraNome: raw?.situacao_nome || raw?.situacaoCompraNome || (raw?.cancelado ? "Cancelada" : "Divulgada no PNCP"),
    dataPublicacaoPncp: raw?.data_publicacao_pncp || raw?.createdAt || raw?.dataPublicacaoPncp || "",
    dataAtualizacaoPncp: raw?.data_atualizacao_pncp || raw?.dataAtualizacao || raw?.data_publicacao_pncp || "",
    dataEncerramentoProposta:
      raw?.data_fim_recebimento_propostas ||
      raw?.dataEncerramentoProposta ||
      raw?.data_encerramento_proposta ||
      raw?.data_fim_vigencia ||
      "",
    dataAberturaProposta:
      raw?.dataAberturaProposta ||
      raw?.data_abertura_proposta ||
      raw?.data_inicio_recebimento_propostas ||
      raw?.data_inicio_vigencia ||
      "",
    valorTotalEstimado: valorEstimadoRaw,
    valorTotalHomologado: valorHomologadoRaw,
    orcamentoSigiloso,
    fonteId,
    fonteNome,
    esferaId: esferaId || undefined,
    poderId: poderId || undefined,
    codigoIbge: codigoIbge || undefined,
    fornecedores: Array.isArray(raw?.fornecedores) ? raw.fornecedores : undefined,
    niFornecedor: raw?.niFornecedor || raw?.fornecedor_cnpj || undefined,
    nomeRazaoSocialFornecedor: raw?.nomeRazaoSocialFornecedor || raw?.fornecedor_nome || undefined,
    linkSistemaOrigem: raw?.link_sistema_origem || raw?.linkSistemaOrigem || "",
    orgaoEntidade: {
      cnpj,
      razaoSocial: orgaoNome,
      ...(esferaId ? { esferaId } : {}),
      ...(poderId ? { poderId } : {}),
    },
    unidadeOrgao: {
      ufSigla,
      municipioNome,
      codigoUnidade,
      nomeUnidade,
      ...(codigoIbge ? { codigoIbge } : {}),
    },
    uasg: codigoUnidade
      ? `UASG ${codigoUnidade}${nomeUnidade ? ` - ${nomeUnidade}` : ""}`
      : "",
    linkPNCP: cnpj ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${String(sequencial).padStart(6, "0")}` : "",
    fontePNCP: true,
  };
}

/** Envelope padronizado que os endpoints de listagem devolvem. */
export interface RespostaPaginada {
  data?: any[];
  totalRegistros?: number;
  totalPaginas?: number;
  numeroPagina?: number;
  paginasRestantes?: number;
  empty?: boolean;
}

/**
 * Decide se vale pedir a próxima página.
 *
 * `paginasRestantes` é a fonte preferida porque é o que a API afirma; os
 * outros campos entram só quando ela vem ausente. Página vazia encerra em
 * qualquer caso — sem isso, um envelope malformado viraria laço infinito.
 */
export function temProximaPagina(resposta: RespostaPaginada, paginaAtual: number): boolean {
  const itens = Array.isArray(resposta?.data) ? resposta.data.length : 0;
  if (itens === 0) return false;

  const restantes = Number(resposta?.paginasRestantes);
  if (Number.isFinite(restantes)) return restantes > 0;

  const totalPaginas = Number(resposta?.totalPaginas);
  if (Number.isFinite(totalPaginas) && totalPaginas > 0) return paginaAtual < totalPaginas;

  return false;
}

/** Chave estável de uma contratação, para deduplicar entre modalidades e UFs. */
export function chaveContratacao(item: any): string {
  return (
    item?.numeroControlePNCP ||
    `${item?.orgaoEntidade?.cnpj || item?.cnpjOrgao || ""}-${item?.anoCompra || ""}-${item?.sequencialCompra || ""}`
  );
}

/**
 * Decompõe o número de controle PNCP ("79151312000156-1-000501/2026") ou uma
 * URL direta do PNCP ("https://pncp.gov.br/app/editais/79151312000156/2026/000501")
 * nas partes usadas pelas consultas de detalhe, itens e arquivos.
 */
export function parseNumeroControlePNCP(
  numeroOuUrl: string,
): { cnpj: string; ano: string; sequencial: string } | null {
  const textoBruto = String(numeroOuUrl || "").trim();
  if (!textoBruto) return null;

  // Normaliza eventuais CNPJs formatados (00.394.460/0001-41 -> 00394460000141)
  // preservando as barras que separam CNPJ/ANO/SEQUENCIAL na URL ou no ID.
  let texto = textoBruto;
  try {
    texto = decodeURIComponent(texto);
  } catch {
    // mantém texto original caso contenha '%' literal
  }
  texto = texto.replace(/(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})-(\d{2})/g, "$1$2$3$4$5");

  // 1. Formato Número de Controle PNCP: 79151312000156-1-000501/2026 ou 79151312000156-1-000501-2026
  const mControle = texto.match(/(\d{14})-\d+-(\d+)[/-](\d{4})/);
  if (mControle) {
    return { cnpj: mControle[1], sequencial: String(parseInt(mControle[2], 10)), ano: mControle[3] };
  }

  // 2. URL do Portal PNCP (/app/editais/CNPJ/ANO/SEQ, /compras/CNPJ/ANO/SEQ ou /orgaos/CNPJ/compras/ANO/SEQ)
  const mUrl =
    texto.match(/pncp\.gov\.br\/(?:app\/)?(?:editais|compras)\/(\d{14})\/(\d{4})\/(\d{1,8})/i) ||
    texto.match(/orgaos\/(\d{14})\/compras\/(\d{4})\/(\d{1,8})/i);
  if (mUrl) {
    return { cnpj: mUrl[1], ano: mUrl[2], sequencial: String(parseInt(mUrl[3], 10)) };
  }

  // 3. Formato direto CNPJ/ANO/SEQ (ex.: 79151312000156/2026/000501)
  const mBarra = texto.match(/\b(\d{14})\/(\d{4})\/(\d{1,8})\b/);
  if (mBarra) {
    return { cnpj: mBarra[1], ano: mBarra[2], sequencial: String(parseInt(mBarra[3], 10)) };
  }

  return null;
}

const EXTENSOES_NAO_SUPORTADAS_IA = new Set([
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".xls",
  ".xlsx",
  ".xlsm",
  ".xlsb",
  ".ods",
  ".doc",
  ".docx",
  ".odt",
  ".rtf",
  ".ppt",
  ".pptx",
  ".odp",
  ".dwg",
  ".dxf",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".bmp",
  ".webp",
  ".tif",
  ".tiff",
  ".svg",
  ".p7s",
  ".p7m",
  ".xml",
]);

export interface ClassificacaoFormatoDocumentoPncp {
  suportado: boolean;
  ehPdf: boolean;
  extensao?: string;
  motivoNaoSuportado?: string;
}

/**
 * Classifica previamente o formato de um anexo do PNCP a partir do título/URI
 * antes de iniciar o download, permitindo alertar o usuário sobre arquivos
 * que não são PDF/TXT (como ZIP, planilhas Excel, Word ou imagens).
 */
export function classificarFormatoDocumentoPncp(arq: {
  titulo?: string;
  tipo?: string;
  uri?: string;
}): ClassificacaoFormatoDocumentoPncp {
  const titulo = String(arq?.titulo || "").trim();
  const uriPath = String(arq?.uri || "").split("?")[0].trim();

  const extrairExt = (valor: string): string | undefined => {
    const m = valor.match(/(\.[a-z0-9]{2,5})$/i);
    return m ? m[1].toLowerCase() : undefined;
  };

  const ext = extrairExt(titulo) || extrairExt(uriPath);

  if (ext === ".pdf") {
    return { suportado: true, ehPdf: true, extensao: ".pdf" };
  }
  if (ext === ".txt" || ext === ".md" || ext === ".csv") {
    return { suportado: true, ehPdf: false, extensao: ext };
  }
  if (ext && EXTENSOES_NAO_SUPORTADAS_IA.has(ext)) {
    const rotulo = ext.replace(".", "").toUpperCase();
    return {
      suportado: false,
      ehPdf: false,
      extensao: ext,
      motivoNaoSuportado: `Arquivo ${rotulo} (não é PDF)`,
    };
  }

  // No PNCP é comum o título não incluir a extensão (.pdf) mesmo quando o arquivo é um PDF válido.
  // Esses casos passam para a verificação real por cabeçalho/assinatura binária no download.
  return { suportado: true, ehPdf: true };
}


/**
 * Pontua um arquivo publicado no PNCP para identificar Edital e Termo de Referência.
 */
function pontuarArquivoPncp(arq: { titulo?: string; tipo?: string; uri?: string }): {
  pontos: number;
  categoria: "edital" | "tr" | "anexo" | "descartar";
} {
  const texto = `${arq?.titulo || ""} ${arq?.tipo || ""}`.toLowerCase();
  let pontos = 0;
  let categoria: "edital" | "tr" | "anexo" | "descartar" = "anexo";

  if (/\bedital\b|aviso de (?:contrata|dispensa|licita)/.test(texto)) {
    pontos += 100;
    categoria = "edital";
  } else if (/termo de refer[eê]n|\btr\b|projeto b[aá]sico|estudo t[eé]cnico/.test(texto)) {
    pontos += 70;
    categoria = "tr";
  } else if (/anexo/.test(texto)) {
    pontos += 20;
    categoria = "anexo";
  }

  // Retificação e errata alteram o edital, mas sozinhas não o substituem:
  // analisar só a errata daria uma leitura incompleta do certame.
  if (/retifica|errata|adendo|esclarecimento|impugna/.test(texto)) {
    pontos -= 50;
  }
  // Ata e resultado são posteriores à disputa, não servem para decidir se vale participar.
  if (/ata\b|resultado|homologa|adjudica/.test(texto)) {
    pontos -= 60;
    categoria = "descartar";
  }

  if (/\.pdf\b|pdf/.test(texto)) pontos += 10;
  if (/\.zip\b|\.rar\b/.test(texto)) pontos -= 30;
  if (/\.xls|\.xlsx|planilha/.test(texto)) pontos -= 20;
  if (/\.jpg|\.jpeg|\.png/.test(texto)) pontos -= 40;

  return { pontos, categoria };
}

/**
 * Escolhe, entre os arquivos publicados, qual é o edital principal.
 *
 * O PNCP não marca "este é o edital": devolve uma lista com edital, termo de
 * referência, planilhas, minuta de contrato e anexos, em ordem qualquer. Mandar
 * o arquivo errado para a IA custa uma análise inteira, então a escolha segue o
 * que o título e o tipo dizem, com o edital à frente do termo de referência, e
 * um PDF à frente de planilha ou imagem.
 */
export function escolherArquivoEdital<T extends { titulo?: string; tipo?: string; uri?: string }>(
  arquivos: T[],
): T | null {
  if (!Array.isArray(arquivos) || arquivos.length === 0) return null;

  let melhor: T | null = null;
  let melhorPontuacao = -Infinity;
  for (const arq of arquivos) {
    if (!arq?.uri) continue;
    const { pontos } = pontuarArquivoPncp(arq);
    if (pontos > melhorPontuacao) {
      melhorPontuacao = pontos;
      melhor = arq;
    }
  }

  return melhorPontuacao > 0 ? melhor : null;
}

/**
 * Seleciona os documentos principais da contratação no PNCP para leitura conjunta
 * pela IA: o **Edital** principal + o **Termo de Referência / Projeto Básico**
 * (quando publicado em arquivo separado).
 *
 * Em muitas licitações o Edital traz apenas as regras jurídicas e de habilitação,
 * enquanto as especificações técnicas e quantitativos dos itens ficam no Termo
 * de Referência. Ler os dois automaticamente no servidor garante análise completa.
 */
export function escolherArquivosPrincipaisEdital<T extends { titulo?: string; tipo?: string; uri?: string }>(
  arquivos: T[],
  limite = 2,
): T[] {
  if (!Array.isArray(arquivos) || arquivos.length === 0) return [];

  const avaliados = arquivos
    .filter(arq => Boolean(arq?.uri))
    .map(arq => ({ arq, ...pontuarArquivoPncp(arq) }))
    .filter(item => item.pontos > 0 && item.categoria !== "descartar")
    .sort((a, b) => b.pontos - a.pontos);

  if (avaliados.length === 0) return [];

  const selecionados: T[] = [];
  const urisVistas = new Set<string>();

  // 1. Garante o melhor Edital (ou o documento de maior pontuação geral)
  const principal = avaliados[0];
  selecionados.push(principal.arq);
  if (principal.arq.uri) urisVistas.add(principal.arq.uri);

  // 2. Se o principal é um Edital e há um Termo de Referência separado, inclui o TR também
  if (selecionados.length < limite) {
    const melhorTr = avaliados.find(
      item => item.categoria === "tr" && item.arq.uri && !urisVistas.has(item.arq.uri),
    );
    if (melhorTr) {
      selecionados.push(melhorTr.arq);
      if (melhorTr.arq.uri) urisVistas.add(melhorTr.arq.uri);
    }
  }

  // 3. Caso ainda haja espaço e outro documento relevante (ex: Anexo I de especificações), adiciona
  for (const item of avaliados) {
    if (selecionados.length >= limite) break;
    if (item.arq.uri && !urisVistas.has(item.arq.uri) && item.pontos >= 25) {
      selecionados.push(item.arq);
      urisVistas.add(item.arq.uri);
    }
  }

  return selecionados;
}

/**
 * Como tratar o status que o PNCP devolveu, para o teste de contrato.
 *
 * "contrato" significa: o portal recusou uma consulta que consideramos VÁLIDA,
 * e portanto a premissa da plataforma mudou. É o único caso que deve soar
 * alarme.
 */
export function classificarStatusPncp(status: number): "ok" | "portal" | "contrato" {
  if (status === 429 || status === 408 || status === 425) return "portal";
  if (status >= 500) return "portal";
  if (status >= 400) return "contrato";
  return "ok";
}
