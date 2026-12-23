// ═══════════════════════════════════════════════════════════════════════
// CATÁLOGOS OFICIAIS DE DOMÍNIO DO PNCP + MUNICÍPIOS IBGE
//
// Centraliza as tabelas oficiais dos 18 filtros do Portal Nacional de
// Contratações Públicas (PNCP), com hidratação ao vivo das APIs públicas
// (/api/pncp/v1/... e IBGE) e fallback completo embutido para que nenhum
// dropdown abra vazio mesmo em caso de instabilidade externa.
// ═══════════════════════════════════════════════════════════════════════

export interface OpcaoFiltroPncp {
  id: string;
  nome: string;
  codigo?: string;
  subtitulo?: string;
  uf?: string;
  normativoId?: string;
  cnpjOrgao?: string;
}

export type FiltroBooleanoPncp = "" | "true" | "false";

export const PNCP_TIPOS_INSTRUMENTO_PADRAO: OpcaoFiltroPncp[] = [
  { id: "1", codigo: "1", nome: "Edital", subtitulo: "Licitações (Pregão, Concorrência, Leilão, Concurso, Diálogo)" },
  { id: "2", codigo: "2", nome: "Aviso de Contratação Direta", subtitulo: "Dispensa com disputa eletrônica" },
  { id: "3", codigo: "3", nome: "Ato que autoriza a Contratação Direta", subtitulo: "Dispensa sem disputa ou Inexigibilidade" },
  { id: "4", codigo: "4", nome: "Edital de Chamamento Público", subtitulo: "Credenciamento e chamamentos" },
];

export const PNCP_MODALIDADES_PADRAO: OpcaoFiltroPncp[] = [
  { id: "6", codigo: "6", nome: "Pregão - Eletrônico" },
  { id: "8", codigo: "8", nome: "Dispensa de Licitação" },
  { id: "4", codigo: "4", nome: "Concorrência - Eletrônica" },
  { id: "9", codigo: "9", nome: "Inexigibilidade" },
  { id: "12", codigo: "12", nome: "Credenciamento" },
  { id: "7", codigo: "7", nome: "Pregão - Presencial" },
  { id: "5", codigo: "5", nome: "Concorrência - Presencial" },
  { id: "1", codigo: "1", nome: "Leilão - Eletrônico" },
  { id: "13", codigo: "13", nome: "Leilão - Presencial" },
  { id: "3", codigo: "3", nome: "Concurso" },
  { id: "2", codigo: "2", nome: "Diálogo Competitivo" },
  { id: "11", codigo: "11", nome: "Pré-qualificação" },
  { id: "10", codigo: "10", nome: "Manifestação de Interesse" },
];

export const PNCP_ESFERAS_PADRAO: OpcaoFiltroPncp[] = [
  { id: "F", codigo: "F", nome: "Federal", subtitulo: "Órgãos e entidades da União" },
  { id: "E", codigo: "E", nome: "Estadual", subtitulo: "Governos e autarquias estaduais" },
  { id: "M", codigo: "M", nome: "Municipal", subtitulo: "Prefeituras e câmaras municipais" },
  { id: "D", codigo: "D", nome: "Distrital", subtitulo: "Governo do Distrito Federal" },
];

export const PNCP_PODERES_PADRAO: OpcaoFiltroPncp[] = [
  { id: "E", codigo: "E", nome: "Executivo" },
  { id: "L", codigo: "L", nome: "Legislativo" },
  { id: "J", codigo: "J", nome: "Judiciário" },
  { id: "N", codigo: "N", nome: "Não se aplica" },
];

export const PNCP_MODOS_DISPUTA_PADRAO: OpcaoFiltroPncp[] = [
  { id: "1", codigo: "1", nome: "Aberto" },
  { id: "2", codigo: "2", nome: "Fechado" },
  { id: "3", codigo: "3", nome: "Aberto-Fechado" },
  { id: "4", codigo: "4", nome: "Dispensa Com Disputa" },
  { id: "5", codigo: "5", nome: "Não se aplica" },
  { id: "6", codigo: "6", nome: "Fechado-Aberto" },
];

export const PNCP_CRITERIOS_JULGAMENTO_PADRAO: OpcaoFiltroPncp[] = [
  { id: "1", codigo: "1", nome: "Menor preço" },
  { id: "2", codigo: "2", nome: "Maior desconto" },
  { id: "4", codigo: "4", nome: "Técnica e preço" },
  { id: "5", codigo: "5", nome: "Maior lance" },
  { id: "6", codigo: "6", nome: "Maior retorno econômico" },
  { id: "7", codigo: "7", nome: "Não se aplica" },
  { id: "8", codigo: "8", nome: "Melhor técnica" },
  { id: "9", codigo: "9", nome: "Conteúdo artístico" },
  { id: "21", codigo: "21", nome: "Menor valor da tarifa" },
  { id: "22", codigo: "22", nome: "Maior oferta pela outorga" },
  { id: "23", codigo: "23", nome: "Combinação dos critérios (Lei nº 8.987/1995)" },
  { id: "24", codigo: "24", nome: "Melhor proposta técnica, com preço fixado no edital" },
  { id: "25", codigo: "25", nome: "Menor tarifa combinada com melhor técnica" },
  { id: "26", codigo: "26", nome: "Maior oferta pela outorga combinada com melhor técnica" },
  { id: "27", codigo: "27", nome: "Melhor oferta de pagamento pela outorga após qualificação técnica" },
];

export const PNCP_NORMATIVOS_BASE_PADRAO: OpcaoFiltroPncp[] = [
  { id: "1", codigo: "1", nome: "Lei 14.133/2021", subtitulo: "Nova Lei de Licitações e Contratos Administrativos" },
  { id: "4", codigo: "4", nome: "Lei 13.303/2016", subtitulo: "Estatuto Jurídico das Estatais" },
  { id: "2", codigo: "2", nome: "Lei 14.284/2021", subtitulo: "Programa Alimenta Brasil / Auxílio Brasil" },
  { id: "3", codigo: "3", nome: "Lei 9.636/1998", subtitulo: "Alienação e administração de bens imóveis da União" },
  { id: "5", codigo: "5", nome: "Lei 12.232/2010", subtitulo: "Contratação de serviços de publicidade" },
  { id: "6", codigo: "6", nome: "Lei 11.947/2009", subtitulo: "Alimentação Escolar (PNAE / Agricultura Familiar)" },
  { id: "7", codigo: "7", nome: "Lei 8.987/1995", subtitulo: "Regime de concessão e permissão de serviços públicos" },
  { id: "8", codigo: "8", nome: "Lei 14.124/2021", subtitulo: "Medidas excepcionais de aquisição em saúde" },
  { id: "9", codigo: "9", nome: "Lei 14.065/2020", subtitulo: "Pagamentos antecipados e regime diferenciado" },
];

export const PNCP_AMPAROS_LEGAIS_PADRAO: OpcaoFiltroPncp[] = [
  { id: "1", codigo: "1", nome: "Lei 14.133/2021, Art. 28, I", subtitulo: "Pregão: bens e serviços comuns", normativoId: "1" },
  { id: "2", codigo: "2", nome: "Lei 14.133/2021, Art. 28, II", subtitulo: "Concorrência: bens/serviços especiais e obras", normativoId: "1" },
  { id: "3", codigo: "3", nome: "Lei 14.133/2021, Art. 28, III", subtitulo: "Concurso: trabalho técnico, científico ou artístico", normativoId: "1" },
  { id: "4", codigo: "4", nome: "Lei 14.133/2021, Art. 28, IV", subtitulo: "Leilão: alienação de bens imóveis ou móveis", normativoId: "1" },
  { id: "5", codigo: "5", nome: "Lei 14.133/2021, Art. 28, V", subtitulo: "Diálogo competitivo", normativoId: "1" },
  { id: "6", codigo: "6", nome: "Lei 14.133/2021, Art. 74, I", subtitulo: "Inexigibilidade: fornecedor exclusivo", normativoId: "1" },
  { id: "7", codigo: "7", nome: "Lei 14.133/2021, Art. 74, II", subtitulo: "Inexigibilidade: profissional do setor artístico", normativoId: "1" },
  { id: "8", codigo: "8", nome: "Lei 14.133/2021, Art. 74, III, a", subtitulo: "Inexigibilidade: estudos técnicos e projetos", normativoId: "1" },
  { id: "16", codigo: "16", nome: "Lei 14.133/2021, Art. 74, IV", subtitulo: "Inexigibilidade: credenciamento", normativoId: "1" },
  { id: "17", codigo: "17", nome: "Lei 14.133/2021, Art. 74, V", subtitulo: "Inexigibilidade: aquisição ou locação de imóvel", normativoId: "1" },
  { id: "18", codigo: "18", nome: "Lei 14.133/2021, Art. 75, I", subtitulo: "Dispensa em razão do valor (obras/engenharia)", normativoId: "1" },
  { id: "19", codigo: "19", nome: "Lei 14.133/2021, Art. 75, II", subtitulo: "Dispensa em razão do valor (outros serviços e compras)", normativoId: "1" },
  { id: "20", codigo: "20", nome: "Lei 14.133/2021, Art. 75, III, a", subtitulo: "Dispensa: licitação deserta", normativoId: "1" },
  { id: "21", codigo: "21", nome: "Lei 14.133/2021, Art. 75, III, b", subtitulo: "Dispensa: propostas inválidas ou acima do mercado", normativoId: "1" },
  { id: "38", codigo: "38", nome: "Lei 14.133/2021, Art. 75, VIII", subtitulo: "Dispensa: emergência ou calamidade pública", normativoId: "1" },
  { id: "39", codigo: "39", nome: "Lei 14.133/2021, Art. 75, IX", subtitulo: "Dispensa: contratação por pessoa jurídica de direito público interno", normativoId: "1" },
  { id: "47", codigo: "47", nome: "Lei 14.133/2021, Art. 78, I", subtitulo: "Procedimento auxiliar: credenciamento", normativoId: "1" },
  { id: "48", codigo: "48", nome: "Lei 14.133/2021, Art. 78, II", subtitulo: "Procedimento auxiliar: pré-qualificação", normativoId: "1" },
  { id: "49", codigo: "49", nome: "Lei 14.133/2021, Art. 78, III", subtitulo: "Procedimento auxiliar: PMI", normativoId: "1" },
  { id: "50", codigo: "50", nome: "Lei 14.133/2021, Art. 74, caput", subtitulo: "Inexigibilidade por inviabilidade de competição", normativoId: "1" },
];

export const PNCP_MUNICIPIOS_FALLBACK: OpcaoFiltroPncp[] = [
  { id: "3550308", codigo: "3550308", nome: "São Paulo", uf: "SP", subtitulo: "SP" },
  { id: "3304557", codigo: "3304557", nome: "Rio de Janeiro", uf: "RJ", subtitulo: "RJ" },
  { id: "5300108", codigo: "5300108", nome: "Brasília", uf: "DF", subtitulo: "DF" },
  { id: "2927408", codigo: "2927408", nome: "Salvador", uf: "BA", subtitulo: "BA" },
  { id: "2304400", codigo: "2304400", nome: "Fortaleza", uf: "CE", subtitulo: "CE" },
  { id: "3106200", codigo: "3106200", nome: "Belo Horizonte", uf: "MG", subtitulo: "MG" },
  { id: "1302603", codigo: "1302603", nome: "Manaus", uf: "AM", subtitulo: "AM" },
  { id: "4106902", codigo: "4106902", nome: "Curitiba", uf: "PR", subtitulo: "PR" },
  { id: "2611606", codigo: "2611606", nome: "Recife", uf: "PE", subtitulo: "PE" },
  { id: "5208707", codigo: "5208707", nome: "Goiânia", uf: "GO", subtitulo: "GO" },
  { id: "1501402", codigo: "1501402", nome: "Belém", uf: "PA", subtitulo: "PA" },
  { id: "4314902", codigo: "4314902", nome: "Porto Alegre", uf: "RS", subtitulo: "RS" },
  { id: "3518800", codigo: "3518800", nome: "Guarulhos", uf: "SP", subtitulo: "SP" },
  { id: "3509502", codigo: "3509502", nome: "Campinas", uf: "SP", subtitulo: "SP" },
  { id: "2111300", codigo: "2111300", nome: "São Luís", uf: "MA", subtitulo: "MA" },
  { id: "2704302", codigo: "2704302", nome: "Maceió", uf: "AL", subtitulo: "AL" },
  { id: "5002704", codigo: "5002704", nome: "Campo Grande", uf: "MS", subtitulo: "MS" },
  { id: "2211001", codigo: "2211001", nome: "Teresina", uf: "PI", subtitulo: "PI" },
  { id: "2507507", codigo: "2507507", nome: "João Pessoa", uf: "PB", subtitulo: "PB" },
  { id: "2408102", codigo: "2408102", nome: "Natal", uf: "RN", subtitulo: "RN" },
  { id: "5103403", codigo: "5103403", nome: "Cuiabá", uf: "MT", subtitulo: "MT" },
  { id: "2800308", codigo: "2800308", nome: "Aracaju", uf: "SE", subtitulo: "SE" },
  { id: "4205407", codigo: "4205407", nome: "Florianópolis", uf: "SC", subtitulo: "SC" },
  { id: "3205309", codigo: "3205309", nome: "Vitória", uf: "ES", subtitulo: "ES" },
  { id: "1100205", codigo: "1100205", nome: "Porto Velho", uf: "RO", subtitulo: "RO" },
  { id: "1600303", codigo: "1600303", nome: "Macapá", uf: "AP", subtitulo: "AP" },
  { id: "1200401", codigo: "1200401", nome: "Rio Branco", uf: "AC", subtitulo: "AC" },
  { id: "1400100", codigo: "1400100", nome: "Boa Vista", uf: "RR", subtitulo: "RR" },
  { id: "1721000", codigo: "1721000", nome: "Palmas", uf: "TO", subtitulo: "TO" },
];

export const PNCP_ORGAOS_DESTAQUE_PADRAO: OpcaoFiltroPncp[] = [
  { id: "00394460000141", codigo: "00.394.460/0001-41", nome: "Ministério da Fazenda" },
  { id: "00394544000185", codigo: "00.394.544/0001-85", nome: "Ministério da Saúde" },
  { id: "00394445000101", codigo: "00.394.445/0001-01", nome: "Ministério da Educação" },
  { id: "00394502000144", codigo: "00.394.502/0001-44", nome: "Comando da Marinha" },
  { id: "00394452000103", codigo: "00.394.452/0001-03", nome: "Comando do Exército" },
  { id: "00394429000100", codigo: "00.394.429/0001-00", nome: "Comando da Aeronáutica" },
  { id: "00394494000136", codigo: "00.394.494/0001-36", nome: "Ministério da Justiça e Segurança Pública" },
  { id: "00038166000105", codigo: "00.038.166/0001-05", nome: "Banco Central do Brasil" },
  { id: "34028316000103", codigo: "34.028.316/0001-03", nome: "Empresa Brasileira de Correios e Telégrafos" },
  { id: "15126437000143", codigo: "15.126.437/0001-43", nome: "Empresa Brasileira de Serviços Hospitalares (EBSERH)" },
  { id: "29979036000140", codigo: "29.979.036/0001-40", nome: "Instituto Nacional do Seguro Social (INSS)" },
  { id: "46395000000139", codigo: "46.395.000/0001-39", nome: "Prefeitura do Município de São Paulo" },
  { id: "42498733000148", codigo: "42.498.733/0001-48", nome: "Prefeitura da Cidade do Rio de Janeiro" },
  { id: "18715383000140", codigo: "18.715.383/0001-40", nome: "Prefeitura Municipal de Belo Horizonte" },
  { id: "76417005000186", codigo: "76.417.005/0001-86", nome: "Prefeitura Municipal de Curitiba" },
];

export const PNCP_ANOS_CONTRATACAO: OpcaoFiltroPncp[] = (() => {
  const anoAtual = Math.max(2026, new Date().getFullYear());
  const anos: OpcaoFiltroPncp[] = [];
  for (let a = anoAtual; a >= 2021; a--) {
    anos.push({ id: String(a), codigo: String(a), nome: String(a) });
  }
  return anos;
})();

export const PNCP_OPCOES_EMENDA_PARLAMENTAR: OpcaoFiltroPncp[] = [
  { id: "true", nome: "Sim — Com Emenda Parlamentar" },
  { id: "false", nome: "Não — Sem Emenda Parlamentar" },
];

export const PNCP_OPCOES_ITEM_SIGILOSO: OpcaoFiltroPncp[] = [
  { id: "true", nome: "Sim — Possui Item/Orçamento Sigiloso" },
  { id: "false", nome: "Não — Apenas Itens Públicos" },
];

export const PNCP_OPCOES_NOTA_FISCAL: OpcaoFiltroPncp[] = [
  { id: "true", nome: "Sim — Com Nota Fiscal Eletrônica" },
  { id: "false", nome: "Não — Sem Nota Fiscal Eletrônica" },
];

export interface CatalogosDominioPncp {
  tiposInstrumento: OpcaoFiltroPncp[];
  modalidades: OpcaoFiltroPncp[];
  modosDisputa: OpcaoFiltroPncp[];
  criteriosJulgamento: OpcaoFiltroPncp[];
  amparosLegais: OpcaoFiltroPncp[];
  normativosBase: OpcaoFiltroPncp[];
  carregadoDoServidor: boolean;
}

const PNCP_DOMINIO_BASE = "https://pncp.gov.br/api/pncp/v1";
const IBGE_MUNICIPIOS_URL = "https://servicodados.ibge.gov.br/api/v1/localidades/municipios?orderBy=nome";

let dominiosCache: CatalogosDominioPncp | null = null;
let dominiosPromise: Promise<CatalogosDominioPncp> | null = null;
let municipiosCache: OpcaoFiltroPncp[] | null = null;
let municipiosPromise: Promise<OpcaoFiltroPncp[]> | null = null;

async function fetchJsonSeguro(url: string, timeoutMs = 8_000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    return await resp.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function getCatalogosDominioPncpIniciais(): CatalogosDominioPncp {
  return (
    dominiosCache || {
      tiposInstrumento: PNCP_TIPOS_INSTRUMENTO_PADRAO,
      modalidades: PNCP_MODALIDADES_PADRAO,
      modosDisputa: PNCP_MODOS_DISPUTA_PADRAO,
      criteriosJulgamento: PNCP_CRITERIOS_JULGAMENTO_PADRAO,
      amparosLegais: PNCP_AMPAROS_LEGAIS_PADRAO,
      normativosBase: PNCP_NORMATIVOS_BASE_PADRAO,
      carregadoDoServidor: false,
    }
  );
}

/**
 * Hidrata as tabelas de domínio oficiais direto da API pública v1 do PNCP
 * com cache em memória por sessão e fallback imediato.
 */
export async function carregarCatalogosDominioPncp(): Promise<CatalogosDominioPncp> {
  if (dominiosCache) return dominiosCache;
  if (dominiosPromise) return dominiosPromise;

  dominiosPromise = (async () => {
    const [rawTipos, rawModalidades, rawModos, rawCriterios, rawAmparos] = await Promise.all([
      fetchJsonSeguro(`${PNCP_DOMINIO_BASE}/tipos-instrumentos-convocatorios?statusAtivo=true`),
      fetchJsonSeguro(`${PNCP_DOMINIO_BASE}/modalidades?statusAtivo=true`),
      fetchJsonSeguro(`${PNCP_DOMINIO_BASE}/modos-disputas?statusAtivo=true`),
      fetchJsonSeguro(`${PNCP_DOMINIO_BASE}/criterios-julgamentos?statusAtivo=true`),
      fetchJsonSeguro(`${PNCP_DOMINIO_BASE}/amparos-legais?statusAtivo=true`),
    ]);

    const mapBasico = (arr: any, fallback: OpcaoFiltroPncp[]): OpcaoFiltroPncp[] => {
      if (!Array.isArray(arr) || arr.length === 0) return fallback;
      const mapped = arr
        .filter((x: any) => x && x.id != null && x.nome)
        .map((x: any) => ({
          id: String(x.id),
          codigo: String(x.id),
          nome: String(x.nome).trim(),
          subtitulo: x.descricao ? String(x.descricao).trim().slice(0, 120) : undefined,
        }));
      return mapped.length > 0 ? mapped : fallback;
    };

    const tiposInstrumento = mapBasico(rawTipos, PNCP_TIPOS_INSTRUMENTO_PADRAO);
    const modalidades = mapBasico(rawModalidades, PNCP_MODALIDADES_PADRAO);
    const modosDisputa = mapBasico(rawModos, PNCP_MODOS_DISPUTA_PADRAO);
    const criteriosJulgamento = mapBasico(rawCriterios, PNCP_CRITERIOS_JULGAMENTO_PADRAO);

    let amparosLegais = PNCP_AMPAROS_LEGAIS_PADRAO;
    let normativosBase = PNCP_NORMATIVOS_BASE_PADRAO;

    if (Array.isArray(rawAmparos) && rawAmparos.length > 0) {
      const normMap = new Map<string, OpcaoFiltroPncp>();
      const parsedAmparos: OpcaoFiltroPncp[] = [];

      for (const item of rawAmparos) {
        if (!item || item.id == null || !item.nome) continue;
        const norm = item.normativoBase;
        let normId: string | undefined;
        if (norm && norm.id != null && norm.nome) {
          normId = String(norm.id);
          if (!normMap.has(normId)) {
            normMap.set(normId, {
              id: normId,
              codigo: normId,
              nome: String(norm.nome).trim(),
              subtitulo: norm.descricao ? String(norm.descricao).trim().slice(0, 120) : undefined,
            });
          }
        }
        parsedAmparos.push({
          id: String(item.id),
          codigo: String(item.id),
          nome: String(item.nome).trim(),
          subtitulo: item.descricao ? String(item.descricao).trim().slice(0, 120) : undefined,
          normativoId: normId,
        });
      }

      if (parsedAmparos.length > 0) amparosLegais = parsedAmparos;
      if (normMap.size > 0) {
        normativosBase = Array.from(normMap.values()).sort((a, b) => Number(a.id) - Number(b.id));
      }
    }

    const carregadoDoServidor = Boolean(rawTipos || rawModalidades || rawModos || rawCriterios || rawAmparos);
    const resultado: CatalogosDominioPncp = {
      tiposInstrumento,
      modalidades,
      modosDisputa,
      criteriosJulgamento,
      amparosLegais,
      normativosBase,
      carregadoDoServidor,
    };
    if (carregadoDoServidor) {
      dominiosCache = resultado;
    }
    dominiosPromise = null;
    return resultado;
  })();

  return dominiosPromise;
}

/**
 * Carrega a tabela oficial completa dos 5.570 municípios brasileiros do IBGE
 * com código IBGE de 7 dígitos e sigla da UF (com cache por sessão).
 */
export async function carregarMunicipiosIbgePncp(): Promise<OpcaoFiltroPncp[]> {
  if (municipiosCache) return municipiosCache;
  if (municipiosPromise) return municipiosPromise;

  municipiosPromise = (async () => {
    const raw = await fetchJsonSeguro(IBGE_MUNICIPIOS_URL, 10_000);
    if (Array.isArray(raw) && raw.length > 0) {
      const lista: OpcaoFiltroPncp[] = [];
      for (const m of raw) {
        const id = m?.id != null ? String(m.id) : "";
        const nome = String(m?.nome || "").trim();
        const uf = String(
          m?.microrregiao?.mesorregiao?.UF?.sigla ||
            m?.["regiao-imediata"]?.["regiao-intermediaria"]?.UF?.sigla ||
            ""
        )
          .trim()
          .toUpperCase();
        if (!id || !nome) continue;
        lista.push({
          id,
          codigo: id,
          nome,
          uf: uf || undefined,
          subtitulo: uf ? `${uf} • IBGE ${id}` : `IBGE ${id}`,
        });
      }
      if (lista.length > 0) {
        municipiosCache = lista;
        municipiosPromise = null;
        return lista;
      }
    }
    municipiosPromise = null;
    return PNCP_MUNICIPIOS_FALLBACK;
  })();

  return municipiosPromise;
}

export function formatarCnpjCurto(cnpjRaw: string): string {
  const d = String(cnpjRaw || "").replace(/\D/g, "");
  if (d.length !== 14) return d || cnpjRaw;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}

export interface FacetasDinamicasPncp {
  orgaos: OpcaoFiltroPncp[];
  unidades: OpcaoFiltroPncp[];
  fornecedores: OpcaoFiltroPncp[];
}

/**
 * Mescla opções dinâmicas de Órgãos, Unidades e Fornecedores/Arrematantes
 * extraídas das respostas reais e facetas do PNCP sem duplicar.
 */
export function mesclarFacetasDinamicasPncp(
  atual: FacetasDinamicasPncp,
  itens: any[],
  facetasBrutas?: Record<string, any> | null
): FacetasDinamicasPncp {
  const orgaosMap = new Map<string, OpcaoFiltroPncp>(atual.orgaos.map((o) => [o.id, o]));
  const unidadesMap = new Map<string, OpcaoFiltroPncp>(atual.unidades.map((u) => [u.id, u]));
  const fornecedoresMap = new Map<string, OpcaoFiltroPncp>(atual.fornecedores.map((f) => [f.id, f]));

  const registrarOrgao = (idRaw: any, nomeRaw: any, cnpjRaw?: any) => {
    const cnpj = String(cnpjRaw || idRaw || "").replace(/\D/g, "");
    const id = cnpj.length === 14 ? cnpj : String(idRaw || "").trim();
    const nome = String(nomeRaw || "").trim();
    if (!id || !nome) return;
    if (!orgaosMap.has(id)) {
      orgaosMap.set(id, {
        id,
        codigo: cnpj.length === 14 ? formatarCnpjCurto(cnpj) : id,
        nome,
      });
    }
  };

  const registrarUnidade = (idRaw: any, nomeRaw: any, orgaoNome?: any, cnpjOrgao?: any, uf?: any) => {
    const id = String(idRaw || "").trim();
    const nome = String(nomeRaw || "").trim();
    if (!id || (!nome && !orgaoNome)) return;
    if (!unidadesMap.has(id)) {
      const subPartes = [orgaoNome ? String(orgaoNome).trim() : "", uf ? String(uf).toUpperCase() : ""].filter(Boolean);
      unidadesMap.set(id, {
        id,
        codigo: id,
        nome: nome || `Unidade ${id}`,
        subtitulo: subPartes.join(" • ") || undefined,
        cnpjOrgao: cnpjOrgao ? String(cnpjOrgao).replace(/\D/g, "") : undefined,
        uf: uf ? String(uf).toUpperCase() : undefined,
      });
    }
  };

  const registrarFornecedor = (idRaw: any, nomeRaw: any) => {
    const doc = String(idRaw || "").replace(/\D/g, "");
    const id = doc || String(idRaw || nomeRaw || "").trim();
    const nome = String(nomeRaw || idRaw || "").trim();
    if (!id || !nome) return;
    if (!fornecedoresMap.has(id)) {
      fornecedoresMap.set(id, {
        id,
        codigo: doc.length === 14 ? formatarCnpjCurto(doc) : doc || undefined,
        nome,
      });
    }
  };

  // 1. Extrai das facetas oficiais caso `/api/search/` devolva `filters`
  if (facetasBrutas && typeof facetasBrutas === "object") {
    const listaOrgaos = facetasBrutas.orgaos || facetasBrutas.orgao;
    if (Array.isArray(listaOrgaos)) {
      for (const o of listaOrgaos) {
        registrarOrgao(o?.id ?? o?.cnpj ?? o?.codigo, o?.nome ?? o?.razaoSocial ?? o?.label, o?.cnpj);
      }
    }
    const listaUnidades = facetasBrutas.unidades || facetasBrutas.unidade;
    if (Array.isArray(listaUnidades)) {
      for (const u of listaUnidades) {
        registrarUnidade(
          u?.id ?? u?.codigo ?? u?.codigoUnidade,
          u?.nome ?? u?.nomeUnidade ?? u?.label,
          u?.orgaoNome,
          u?.orgaoCnpj,
          u?.uf
        );
      }
    }
    const listaFornecedores = facetasBrutas.fornecedores || facetasBrutas.arrematantes;
    if (Array.isArray(listaFornecedores)) {
      for (const f of listaFornecedores) {
        registrarFornecedor(f?.id ?? f?.cnpj ?? f?.cpf ?? f?.niFornecedor, f?.nome ?? f?.razaoSocial ?? f?.label);
      }
    }
  }

  // 2. Extrai dos itens normalizados/brutos retornados pela consulta PNCP
  for (const item of itens || []) {
    if (!item || typeof item !== "object") continue;
    const cnpj = String(item.cnpjOrgao || item.orgaoEntidade?.cnpj || item.orgao_cnpj || "").replace(/\D/g, "");
    const orgaoNome = item.orgaoEntidade?.razaoSocial || item.orgao_nome || item.orgao || "";
    if (cnpj && orgaoNome) {
      registrarOrgao(cnpj, orgaoNome, cnpj);
    }

    const codUnidade = item.unidadeOrgao?.codigoUnidade || item.unidade_codigo || item.unidade_id || "";
    const nomeUnidade = item.unidadeOrgao?.nomeUnidade || item.unidade_nome || item.unidade || "";
    const ufUnidade = item.unidadeOrgao?.ufSigla || item.uf || "";
    if (codUnidade) {
      registrarUnidade(codUnidade, nomeUnidade || `Unidade ${codUnidade}`, orgaoNome, cnpj, ufUnidade);
    }

    const fornId = item.niFornecedor || item.fornecedor_cnpj || item.fornecedorCnpj || "";
    const fornNome = item.nomeRazaoSocialFornecedor || item.fornecedor_nome || item.fornecedorNome || "";
    if (fornId || fornNome) {
      registrarFornecedor(fornId || fornNome, fornNome || fornId);
    }
    if (Array.isArray(item.fornecedores)) {
      for (const f of item.fornecedores) {
        if (typeof f === "string") registrarFornecedor(f, f);
        else if (f && typeof f === "object") {
          registrarFornecedor(f.niFornecedor || f.cnpj || f.id, f.nomeRazaoSocialFornecedor || f.nome);
        }
      }
    }
  }

  return {
    orgaos: Array.from(orgaosMap.values()).slice(0, 400),
    unidades: Array.from(unidadesMap.values()).slice(0, 400),
    fornecedores: Array.from(fornecedoresMap.values()).slice(0, 400),
  };
}
