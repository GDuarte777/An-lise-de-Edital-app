// Inteligência Avançada do Piloto Automático IA:
// 1. Catálogo próprio de fornecedores (CSV / Excel .xlsx + cadastro manual + busca inteligente)
// 2. Filtro de palavras-chave negativas e órgãos ignorados
// 3. Estimativa automática de frete regional (UF origem -> município/UF destino + porte do produto)
// 4. Radar de Armadilhas do Edital (regras determinísticas + síntese IA)
// 5. Avaliação de competitividade histórica do órgão
// 6. Gerador e persistência do Kit Pré-Preparado (Checklist + Lance Piso + Rascunho de Proposta PDF)

import JSZip from "jszip";
import { jsPDF } from "jspdf";
import { CompanyData, EditalAnalysis } from "../types";
import { normalizarUf } from "./tributosEstado";
import {
  fetchRadarAutopilotKitsFromSupabase,
  saveRadarAutopilotKitToSupabase,
} from "./supabaseClient";

// ═══════════════════════════════════════════════════════════════════════
// 1. CATÁLOGO PRÓPRIO DE FORNECEDORES (CSV / XLSX + MANUAL)
// ═══════════════════════════════════════════════════════════════════════

export interface ItemFornecedorCatalogo {
  id: string;
  produto: string;
  fornecedor: string;
  custoUnitario: number;
  unidade: string;
  marcaModelo?: string;
  observacao?: string;
  atualizadoEm: string;
}

export interface ResultadoMatchCatalogo {
  item: ItemFornecedorCatalogo;
  score: number;
  confianca: "alta" | "media";
}

export const SUGESTOES_PALAVRAS_NEGATIVAS = [
  "manutenção",
  "locação",
  "instalação",
  "conserto",
  "reparo",
  "peças usadas",
  "serviço de",
  "reforma",
] as const;

export function normalizarTextoBusca(valor?: string | null): string {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS_PT = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "para",
  "com",
  "sem",
  "por",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "um",
  "uma",
  "uns",
  "umas",
  "e",
  "ou",
  "a",
  "o",
  "as",
  "os",
  "tipo",
  "modelo",
  "aquisicao",
  "fornecimento",
  "compra",
  "item",
  "lote",
  "unidade",
  "peca",
  "material",
]);

function extrairTokensSignificativos(texto: string): string[] {
  return Array.from(
    new Set(
      normalizarTextoBusca(texto)
        .split(" ")
        .filter((t) => t.length >= 2 && !STOPWORDS_PT.has(t))
    )
  );
}

export function parseValorNumericoBR(raw: string | number | null | undefined): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 0 ? Math.round(raw * 100) / 100 : 0;
  }
  const limpo = String(raw || "")
    .replace(/R\$\s*/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!limpo) return 0;

  let normalizado = limpo;
  if (limpo.includes(",") && limpo.includes(".")) {
    // 1.250,50 -> 1250.50 (ou 1,250.50 -> 1250.50)
    if (limpo.lastIndexOf(",") > limpo.lastIndexOf(".")) {
      normalizado = limpo.replace(/\./g, "").replace(",", ".");
    } else {
      normalizado = limpo.replace(/,/g, "");
    }
  } else if (limpo.includes(",")) {
    normalizado = limpo.replace(",", ".");
  }

  const num = parseFloat(normalizado.replace(/[^0-9.]/g, ""));
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

function splitLinhaCsv(linha: string, delimitador: string): string[] {
  const resultado: string[] = [];
  let atual = "";
  let emAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (emAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        emAspas = !emAspas;
      }
    } else if (ch === delimitador && !emAspas) {
      resultado.push(atual.trim());
      atual = "";
    } else {
      atual += ch;
    }
  }
  resultado.push(atual.trim());
  return resultado;
}

function detectarDelimitadorCsv(primeiraLinha: string): string {
  const contPontoVirgula = (primeiraLinha.match(/;/g) || []).length;
  const contVirgula = (primeiraLinha.match(/,/g) || []).length;
  const contTab = (primeiraLinha.match(/\t/g) || []).length;
  if (contTab > contPontoVirgula && contTab > contVirgula) return "\t";
  if (contPontoVirgula >= contVirgula && contPontoVirgula > 0) return ";";
  return ",";
}

export function mapearMatrizParaCatalogoFornecedores(
  matriz: string[][]
): ItemFornecedorCatalogo[] {
  const linhasValidas = matriz
    .map((row) => row.map((c) => String(c ?? "").trim()))
    .filter((row) => row.some((c) => c.length > 0));

  if (linhasValidas.length === 0) return [];

  const headerNorm = linhasValidas[0].map((c) => normalizarTextoBusca(c));
  const temCabecalho = headerNorm.some((h) =>
    /^(produto|descricao|item|objeto|nome|mercadoria|custo|preco|valor|fornecedor|distribuidor)/.test(h)
  );

  let idxProduto = 0;
  let idxCusto = 1;
  let idxFornecedor = 2;
  let idxUnidade = 3;
  let idxMarca = 4;
  let idxObs = 5;

  if (temCabecalho) {
    const acharColuna = (regex: RegExp, fallback: number) => {
      const found = headerNorm.findIndex((h) => regex.test(h));
      return found >= 0 ? found : fallback;
    };
    idxProduto = acharColuna(/(produto|descricao|item|objeto|nome|mercadoria)/, 0);
    idxCusto = acharColuna(/(custo|preco|valor|unitario|atacado)/, 1);
    idxFornecedor = acharColuna(/(fornecedor|distribuidor|fabricante|origem|loja)/, -1);
    idxUnidade = acharColuna(/(unidade|unid|und|medida)/, -1);
    idxMarca = acharColuna(/(marca|modelo|referencia|sku|codigo)/, -1);
    idxObs = acharColuna(/(obs|observacao|nota|prazo|detalhe)/, -1);
  }

  const dados = temCabecalho ? linhasValidas.slice(1) : linhasValidas;
  const agora = new Date().toISOString();
  const itens: ItemFornecedorCatalogo[] = [];

  for (let i = 0; i < dados.length; i++) {
    const cols = dados[i];
    const produto = (cols[idxProduto] || "").trim();
    const custoRaw = cols[idxCusto] ?? "";
    const custoUnitario = parseValorNumericoBR(custoRaw);
    if (!produto || custoUnitario <= 0) continue;

    const fornecedor =
      (idxFornecedor >= 0 ? cols[idxFornecedor] : "")?.trim() || "Fornecedor Próprio";
    const unidade =
      (idxUnidade >= 0 ? cols[idxUnidade] : "")?.trim().toUpperCase() || "UN";
    const marcaModelo = (idxMarca >= 0 ? cols[idxMarca] : "")?.trim() || undefined;
    const observacao = (idxObs >= 0 ? cols[idxObs] : "")?.trim() || undefined;

    itens.push({
      id: `forn-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      produto,
      fornecedor,
      custoUnitario,
      unidade,
      marcaModelo,
      observacao,
      atualizadoEm: agora,
    });
  }

  return itens;
}

export function parsePlanilhaFornecedoresTexto(textoCsv: string): ItemFornecedorCatalogo[] {
  const limpo = String(textoCsv || "")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trim();
  if (!limpo) return [];

  const linhas = limpo.split("\n").filter((l) => l.trim().length > 0);
  if (linhas.length === 0) return [];

  const delimitador = detectarDelimitadorCsv(linhas[0]);
  const matriz = linhas.map((l) => splitLinhaCsv(l, delimitador));
  return mapearMatrizParaCatalogoFornecedores(matriz);
}

function decodificarXmlEntidades(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function colunaExcelParaIndice(refCol: string): number {
  let idx = 0;
  const letras = refCol.replace(/[^A-Z]/gi, "").toUpperCase();
  for (let i = 0; i < letras.length; i++) {
    idx = idx * 26 + (letras.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Extrai linhas de um arquivo Excel (.xlsx) diretamente via JSZip (sem dependência externa).
 */
export async function parsePlanilhaFornecedoresXlsxBuffer(
  buffer: ArrayBuffer | Uint8Array
): Promise<ItemFornecedorCatalogo[]> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Lê sharedStrings.xml (quando presente)
  const sharedStrings: string[] = [];
  const sharedFile = zip.file("xl/sharedStrings.xml");
  if (sharedFile) {
    const sharedXml = await sharedFile.async("string");
    const siMatches = sharedXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/gi) || [];
    for (const si of siMatches) {
      const tParts = Array.from(si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi)).map((m) =>
        decodificarXmlEntidades(m[1] || "")
      );
      sharedStrings.push(tParts.join(""));
    }
  }

  // 2. Localiza a primeira planilha (sheet1.xml ou primeira em xl/worksheets/)
  const sheetPath =
    zip.file("xl/worksheets/sheet1.xml")
      ? "xl/worksheets/sheet1.xml"
      : Object.keys(zip.files).find((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k));

  if (!sheetPath) return [];
  const sheetXml = await zip.file(sheetPath)!.async("string");

  const matriz: string[][] = [];
  const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/gi) || [];

  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/gi;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowXml)) !== null) {
      const attrs = m[1] || "";
      const body = m[2] || "";
      const refMatch = attrs.match(/\br="([A-Z]+\d+)"/i);
      const typeMatch = attrs.match(/\bt="([^"]+)"/i);
      const colIdx = refMatch ? colunaExcelParaIndice(refMatch[1]) : cells.length;
      const cellType = typeMatch ? typeMatch[1] : "";

      let valor = "";
      if (cellType === "s") {
        const vMatch = body.match(/<v>([\s\S]*?)<\/v>/i);
        const sIdx = vMatch ? Number(vMatch[1]) : -1;
        valor = sIdx >= 0 && sharedStrings[sIdx] !== undefined ? sharedStrings[sIdx] : "";
      } else if (cellType === "inlineStr") {
        const tParts = Array.from(body.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/gi)).map((tm) =>
          decodificarXmlEntidades(tm[1] || "")
        );
        valor = tParts.join("");
      } else {
        const vMatch = body.match(/<v>([\s\S]*?)<\/v>/i);
        valor = vMatch ? decodificarXmlEntidades(vMatch[1]) : "";
      }

      while (cells.length < colIdx) cells.push("");
      cells[colIdx] = valor.trim();
    }
    if (cells.some((c) => c.length > 0)) {
      matriz.push(cells);
    }
  }

  return mapearMatrizParaCatalogoFornecedores(matriz);
}

export async function parsePlanilhaFornecedoresArquivo(
  file: File
): Promise<ItemFornecedorCatalogo[]> {
  const nome = (file.name || "").toLowerCase();
  if (nome.endsWith(".xlsx")) {
    const buf = await file.arrayBuffer();
    return parsePlanilhaFornecedoresXlsxBuffer(buf);
  }
  const text = await file.text();
  return parsePlanilhaFornecedoresTexto(text);
}

export function gerarModeloCsvFornecedores(): string {
  return [
    "Produto;Custo Unitario;Fornecedor;Unidade;Marca/Modelo;Observacao",
    "Notebook Core i5 16GB SSD 512GB;2450,00;Distribuidora Tech Brasil;UN;Lenovo ThinkPad E14;Prazo 5 dias",
    "Ar Condicionado Split Inverter 12000 BTUs;1890,00;Clima Atacado SP;UN;Midea Xtreme Save;Frete CIF acima de 5 un",
    "Cadeira Ergonomica NR17 Presidente;420,00;Moveis Corp Ltda;UN;Flexform Uni;Estoque imediato",
    "Impressora Laser Monocromatica Duplex;1180,00;Suprimentos Direct;UN;Brother HL-L2360DW;Garantia 12 meses",
  ].join("\n");
}

/**
 * Busca o produto mais compatível na tabela própria de fornecedores da empresa.
 */
export function buscarItemNoCatalogoFornecedores(
  descricaoAlvo: string,
  catalogo: ItemFornecedorCatalogo[]
): ResultadoMatchCatalogo | null {
  if (!descricaoAlvo || !Array.isArray(catalogo) || catalogo.length === 0) return null;

  const alvoNorm = normalizarTextoBusca(descricaoAlvo);
  const tokensAlvo = extrairTokensSignificativos(descricaoAlvo);
  if (tokensAlvo.length === 0) return null;

  let melhor: ResultadoMatchCatalogo | null = null;

  for (const item of catalogo) {
    if (!(item.custoUnitario > 0)) continue;
    const itemTexto = `${item.produto} ${item.marcaModelo || ""}`.trim();
    const itemNorm = normalizarTextoBusca(itemTexto);
    const tokensItem = extrairTokensSignificativos(itemTexto);
    if (tokensItem.length === 0) continue;

    // Correspondência exata / substring direta
    let score = 0;
    if (alvoNorm.includes(itemNorm) || itemNorm.includes(alvoNorm)) {
      score = 0.92;
    } else {
      let acertosItem = 0;
      for (const tk of tokensItem) {
        if (
          tokensAlvo.includes(tk) ||
          (tk.length >= 4 && tokensAlvo.some((at) => at.startsWith(tk) || tk.startsWith(at)))
        ) {
          acertosItem += 1;
        }
      }
      const coberturaItem = acertosItem / tokensItem.length;
      const coberturaAlvo = acertosItem / Math.max(1, Math.min(tokensAlvo.length, 6));
      score = coberturaItem * 0.72 + coberturaAlvo * 0.28;
    }

    if (score >= 0.55 && (!melhor || score > melhor.score)) {
      melhor = {
        item,
        score: Math.round(score * 100) / 100,
        confianca: score >= 0.75 ? "alta" : "media",
      };
    }
  }

  return melhor;
}

// ═══════════════════════════════════════════════════════════════════════
// 2. PALAVRAS-CHAVE NEGATIVAS E ÓRGÃOS IGNORADOS
// ═══════════════════════════════════════════════════════════════════════

export function verificarExclusaoPorPalavrasNegativas(
  textoDisputa: string,
  palavrasNegativas?: string[]
): string | null {
  if (!Array.isArray(palavrasNegativas) || palavrasNegativas.length === 0) return null;
  const textoNorm = normalizarTextoBusca(textoDisputa);
  if (!textoNorm) return null;

  for (const palavra of palavrasNegativas) {
    const limpa = normalizarTextoBusca(palavra);
    if (!limpa) continue;
    // Evita falso positivo em pedaço de outra palavra usando fronteiras simples
    const escaped = limpa.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const regex = new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`, "i");
    if (regex.test(textoNorm) || (limpa.length >= 5 && textoNorm.includes(limpa))) {
      return palavra.trim();
    }
  }
  return null;
}

export function verificarOrgaoIgnorado(
  orgao: string,
  orgaosIgnorados?: string[]
): boolean {
  if (!orgao || !Array.isArray(orgaosIgnorados) || orgaosIgnorados.length === 0) return false;
  const orgaoNorm = normalizarTextoBusca(orgao);
  return orgaosIgnorados.some((ign) => {
    const ignNorm = normalizarTextoBusca(ign);
    return ignNorm.length >= 3 && (orgaoNorm === ignNorm || orgaoNorm.includes(ignNorm));
  });
}

// ═══════════════════════════════════════════════════════════════════════
// 2.5 CLASSIFICAÇÃO RIGOROSA DE PRODUTO VS. SERVIÇO E ESCOPO SOLICITADO
// ═══════════════════════════════════════════════════════════════════════

export type TipoObjetoLicitacao = "produto" | "servico";

export interface ResultadoAderenciaObjeto {
  aderente: boolean;
  score: number;
  tipoSolicitado: TipoObjetoLicitacao;
  tipoCandidato: TipoObjetoLicitacao;
  motivoDescarte?: "servico_nao_solicitado" | "produto_nao_solicitado" | "fora_do_escopo";
  detalheMotivo?: string;
}

const REGEX_LEAD_PRODUTO =
  /^(?:registro\s+de\s+precos\s+(?:para\s+)?)?(?:eventual\s+|futura\s+(?:e\s+eventual\s+)?)?(?:aquisicao|compra|fornecimento)\s+(?:de\s+|para\s+)?/;

const REGEX_SERVICO_EXPLICITO_LEAD =
  /^(?:registro\s+de\s+precos\s+(?:para\s+)?)?(?:eventual\s+|futura\s+(?:e\s+eventual\s+)?)?(?:contratacao\s+(?:de\s+)?(?:empresa\s+)?(?:especializada\s+)?(?:para\s+|em\s+|na\s+|no\s+)?|prestacao\s+de\s+)?(?:servicos?\b|manutencao\b|conservacao\b|limpeza\b|vigilancia\b|seguranca\s+patrimonial\b|locacao\b|aluguel\b|comodato\b|instalacao\b|desinstalacao\b|montagem\b|desmontagem\b|consultoria\b|assessoria\b|terceirizacao\b|obra\b|obras\b|reforma\b|construcao\b|engenharia\b|pavimentacao\b|treinamento\b|capacitacao\b|curso\b|suporte\s+tecnico\b|desenvolvimento\s+de\s+software\b|licenciamento\b|assinatura\b|hospedagem\b|dedetizacao\b|desinsetizacao\b|jardinagem\b|paisagismo\b|buffet\b|organizacao\s+de\s+eventos?\b|transporte\b|frete\b|seguro\b|calibracao\b|afericao\b|reparo\b|conserto\b|recarga\b|coleta\b|mao\s+de\s+obra\b|monitoramento\b|rastreamento\b|auditoria\b|pericia\b|publicidade\b|agenciamento\b|exames?\b|cirurgia\b|lavanderia\b|grafica\b|impressao\s+sob\s+demanda\b|outsourcing\b)/;

const REGEX_SERVICO_FORTE_NO_TEXTO =
  /\b(prestacao\s+de\s+servicos?|servicos?\s+de\s+|servico\s+tecnico|servico\s+especializado|locacao\s+de|aluguel\s+de|comodato\s+de|manutencao\s+preventiva|manutencao\s+corretiva|manutencao\s+de\s+|terceirizacao\s+de|mao\s+de\s+obra|cessao\s+de\s+mao|vigilancia\s+armada|vigilancia\s+patrimonial|limpeza\s+e\s+conservacao|obra\s+de\s+engenharia|reforma\s+predial|reforma\s+de\s+|consultoria\s+tecnica|consultoria\s+em|assessoria\s+tecnica|treinamento\s+e\s+capacitacao|outsourcing\s+de|suporte\s+tecnico\s+continuado|desenvolvimento\s+de\s+sistemas?|hospedagem\s+em\s+nuvem|dedetizacao|desinsetizacao|desratizacao|transporte\s+escolar|transporte\s+de\s+passageiros|agenciamento\s+de\s+viagens|passagens?\s+aereas?|seguro\s+veicular|seguro\s+predial|calibracao\s+de|recarga\s+de\s+extintores|coleta\s+de\s+residuos|coleta\s+de\s+lixo|servico\s+de\s+instalacao|instalacao\s+e\s+manutencao)\b/;

const REGEX_SERVICO_ISOLADO =
  /\b(servico|servicos|manutencao|locacao|aluguel|comodato|consultoria|assessoria|terceirizacao|limpeza|vigilancia|dedetizacao|jardinagem|buffet|treinamento|capacitacao|auditoria|pericia|calibracao|reforma|construcao|pavimentacao|outsourcing|hospedagem|licenciamento|rastreamento|monitoramento|seguro|transporte|frete|conserto|reparo|instalacao)\b/;

const UNIDADES_SERVICO = new Set([
  "mes",
  "meses",
  "mensal",
  "hora",
  "horas",
  "hr",
  "hrs",
  "h",
  "diaria",
  "diarias",
  "dia",
  "dias",
  "posto",
  "postos",
  "sv",
  "srv",
  "serv",
  "servico",
  "servicos",
  "km",
  "viagem",
  "viagens",
]);

const REGEX_ACESSORIO_LEAD =
  /\b(capa|capinha|pelicula|carregador|cabo\s+usb|cabo\s+de\s+dados|cabo\s+para|suporte\s+para|suporte\s+veicular|mochila\s+para|bolsa\s+para|maleta\s+para|case\s+para|estojo\s+para|fonte\s+para|bateria\s+para|peca\s+de\s+reposicao|pecas\s+de\s+reposicao|controle\s+remoto\s+para|filtro\s+para|rodizio\s+para|capa\s+protetora|protetor\s+de\s+tela|adaptador\s+para|fone\s+de\s+ouvido\s+para)\b/;

const SINONIMOS_OBJETOS: Record<string, string[]> = {
  celular: ["celular", "celulares", "smartphone", "smartphones", "telefone movel", "telefonia movel", "aparelho telefonico"],
  smartphone: ["smartphone", "smartphones", "celular", "celulares", "telefone movel"],
  notebook: ["notebook", "notebooks", "laptop", "laptops", "ultrabook", "computador portatil"],
  laptop: ["laptop", "laptops", "notebook", "notebooks", "computador portatil"],
  computador: ["computador", "computadores", "desktop", "desktops", "microcomputador", "microcomputadores", "estacao de trabalho"],
  desktop: ["desktop", "desktops", "computador", "computadores", "microcomputador"],
  impressora: ["impressora", "impressoras", "multifuncional", "multifuncionais"],
  multifuncional: ["multifuncional", "multifuncionais", "impressora", "impressoras"],
  cadeira: ["cadeira", "cadeiras", "poltrona", "poltronas"],
  monitor: ["monitor", "monitores", "display"],
  tv: ["tv", "televisor", "televisores", "televisao", "smart tv"],
  televisor: ["televisor", "televisores", "tv", "smart tv"],
  ar: ["ar", "condicionador", "climatizador", "split"],
  condicionado: ["condicionado", "condicionador", "climatizador", "split"],
  tablet: ["tablet", "tablets", "ipad"],
  toner: ["toner", "toners", "cartucho", "cartuchos"],
  papel: ["papel", "resma", "resmas", "sulfite"],
  projetor: ["projetor", "projetores", "datashow"],
  geladeira: ["geladeira", "geladeiras", "refrigerador", "refrigeradores"],
  refrigerador: ["refrigerador", "refrigeradores", "geladeira", "geladeiras"],
  veiculo: ["veiculo", "veiculos", "automovel", "automoveis", "carro", "carros", "utilitario"],
};

export function classificarTipoObjeto(
  texto: string,
  unidadeCandidato?: string
): TipoObjetoLicitacao {
  const norm = normalizarTextoBusca(texto);
  const unNorm = normalizarTextoBusca(unidadeCandidato || "");

  if (unNorm && UNIDADES_SERVICO.has(unNorm)) {
    return "servico";
  }
  if (!norm) return "produto";

  // 1. Início explícito de serviço (ex.: "Contratação de empresa para manutenção de...", "Locação de...")
  if (REGEX_SERVICO_EXPLICITO_LEAD.test(norm)) {
    return "servico";
  }

  // 2. Se começa claramente como aquisição/fornecimento de bem físico:
  //    só é serviço se o objeto adquirido for serviço/licença/passagem ou serviço forte
  if (REGEX_LEAD_PRODUTO.test(norm)) {
    const corpo = norm.replace(REGEX_LEAD_PRODUTO, "").trim();
    if (
      /^(?:servicos?\b|licenca\b|licencas\b|licenciamento\b|passagens?\b|assinatura\b|seguro\b|mao\s+de\s+obra\b)/.test(
        corpo
      ) ||
      /\b(prestacao\s+de\s+servicos?|servicos?\s+continuados|locacao\s+de|terceirizacao)\b/.test(
        corpo
      )
    ) {
      return "servico";
    }
    return "produto";
  }

  // 3. Termo forte de serviço em qualquer ponto do texto
  if (REGEX_SERVICO_FORTE_NO_TEXTO.test(norm)) {
    return "servico";
  }

  // 4. Palavra de serviço isolada (ex.: usuário digitou "Limpeza predial", "Manutenção de ar condicionado", "Consultoria TI")
  if (REGEX_SERVICO_ISOLADO.test(norm)) {
    // Exceção: "com garantia e assistência técnica" ou "com instalação inclusa" em descrição de produto
    const semClausulaSecundaria = norm
      .replace(/\bcom\s+(?:garantia|assistencia\s+tecnica|instalacao|treinamento|suporte|entrega|frete)[^,.;]*/g, "")
      .trim();
    if (REGEX_SERVICO_ISOLADO.test(semClausulaSecundaria)) {
      return "servico";
    }
  }

  return "produto";
}

function tokenCompativelComTexto(token: string, textoNorm: string, tokensTexto: string[]): boolean {
  const candidatos = SINONIMOS_OBJETOS[token] || [token];
  for (const cand of candidatos) {
    if (cand.includes(" ")) {
      if (textoNorm.includes(cand)) return true;
    } else {
      const raiz = cand.length >= 5 ? cand.replace(/(es|s)$/i, "") : cand;
      if (
        tokensTexto.some(
          (tk) =>
            tk === cand ||
            tk === raiz ||
            (raiz.length >= 4 && (tk.startsWith(raiz) || cand.startsWith(tk)))
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

export function avaliarAderenciaObjetoSolicitado(params: {
  objetoSolicitado: string;
  textoCandidato: string;
  unidadeCandidato?: string;
}): ResultadoAderenciaObjeto {
  const tipoSolicitado = classificarTipoObjeto(params.objetoSolicitado);
  const tipoCandidato = classificarTipoObjeto(params.textoCandidato, params.unidadeCandidato);

  // Regra 1: Usuário pediu PRODUTO -> descartar SERVIÇOS automaticamente
  if (tipoSolicitado === "produto" && tipoCandidato === "servico") {
    return {
      aderente: false,
      score: 0,
      tipoSolicitado,
      tipoCandidato,
      motivoDescarte: "servico_nao_solicitado",
      detalheMotivo: `Descartado: "${params.objetoSolicitado}" é um produto, mas a disputa trata de prestação de serviço/locação/manutenção.`,
    };
  }

  // Regra 2: Usuário pediu SERVIÇO -> descartar compra simples de PRODUTO físico sem serviço
  if (tipoSolicitado === "servico" && tipoCandidato === "produto") {
    return {
      aderente: false,
      score: 0,
      tipoSolicitado,
      tipoCandidato,
      motivoDescarte: "produto_nao_solicitado",
      detalheMotivo: `Descartado: "${params.objetoSolicitado}" é um serviço, mas a disputa trata de aquisição de produto físico.`,
    };
  }

  const solicitadoNorm = normalizarTextoBusca(params.objetoSolicitado);
  const candidatoNorm = normalizarTextoBusca(params.textoCandidato);
  if (!solicitadoNorm || !candidatoNorm) {
    return {
      aderente: false,
      score: 0,
      tipoSolicitado,
      tipoCandidato,
      motivoDescarte: "fora_do_escopo",
      detalheMotivo: "Descrição insuficiente para validar aderência ao objeto solicitado.",
    };
  }

  // Regra 3: Bloqueia acessórios/peças de reposição quando o usuário pediu o equipamento principal
  if (
    tipoSolicitado === "produto" &&
    !REGEX_ACESSORIO_LEAD.test(solicitadoNorm) &&
    REGEX_ACESSORIO_LEAD.test(candidatoNorm)
  ) {
    // Só descarta se o acessório estiver no núcleo do item (nos primeiros 90 caracteres)
    if (REGEX_ACESSORIO_LEAD.test(candidatoNorm.slice(0, 95))) {
      return {
        aderente: false,
        score: 0,
        tipoSolicitado,
        tipoCandidato,
        motivoDescarte: "fora_do_escopo",
        detalheMotivo: `Descartado: item trata de acessório/peça, e não do produto principal "${params.objetoSolicitado}".`,
      };
    }
  }

  const GENERICOS_LEAD = new Set([
    "servico",
    "servicos",
    "prestacao",
    "contratacao",
    "aquisicao",
    "fornecimento",
    "compra",
    "empresa",
    "especializada",
  ]);
  const tokensSolicitadosBrutos = extrairTokensSignificativos(params.objetoSolicitado);
  const tokensSolicitadosSemLead = tokensSolicitadosBrutos.filter((t) => !GENERICOS_LEAD.has(t));
  const tokensSolicitados =
    tokensSolicitadosSemLead.length > 0 ? tokensSolicitadosSemLead : tokensSolicitadosBrutos;
  const tokensCandidato = extrairTokensSignificativos(params.textoCandidato);

  if (tokensSolicitados.length === 0 || tokensCandidato.length === 0) {
    return {
      aderente: false,
      score: 0,
      tipoSolicitado,
      tipoCandidato,
      motivoDescarte: "fora_do_escopo",
      detalheMotivo: "Sem termos significativos em comum com o objeto solicitado.",
    };
  }

  // Substring exata (frase inteira)
  if (candidatoNorm.includes(solicitadoNorm)) {
    return {
      aderente: true,
      score: 1,
      tipoSolicitado,
      tipoCandidato,
    };
  }

  let acertos = 0;
  let acertouPrimeiroTermo = false;
  tokensSolicitados.forEach((tk, idx) => {
    if (tokenCompativelComTexto(tk, candidatoNorm, tokensCandidato)) {
      acertos += 1;
      if (idx === 0) acertouPrimeiroTermo = true;
    }
  });

  const cobertura = acertos / tokensSolicitados.length;
  const aderente =
    tokensSolicitados.length === 1
      ? acertos === 1
      : tokensSolicitados.length === 2
      ? acertos === 2 || (acertouPrimeiroTermo && cobertura >= 0.5 && tokensSolicitados[1].length <= 3)
      : acertouPrimeiroTermo && cobertura >= 0.6;

  if (!aderente) {
    return {
      aderente: false,
      score: Math.round(cobertura * 100) / 100,
      tipoSolicitado,
      tipoCandidato,
      motivoDescarte: "fora_do_escopo",
      detalheMotivo: `Item não corresponde ao produto/serviço solicitado ("${params.objetoSolicitado}").`,
    };
  }

  return {
    aderente: true,
    score: Math.round(cobertura * 100) / 100,
    tipoSolicitado,
    tipoCandidato,
  };
}

export function extrairNomeCanalDeUrl(url?: string | null, fallback?: string): string {
  const raw = String(url || "").trim();
  if (!raw || !/^https?:\/\//i.test(raw)) {
    return String(fallback || "").trim() || "Canal verificado";
  }
  try {
    const host = new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
    if (host.includes("mercadolivre") || host.includes("mercadolibre")) return "Mercado Livre";
    if (host.includes("amazon.com")) return "Amazon Brasil";
    if (host.includes("kabum.com")) return "KaBuM!";
    if (host.includes("magazineluiza") || host.includes("magalu")) return "Magalu";
    if (host.includes("shopee.com")) return "Shopee";
    if (host.includes("kalunga.com")) return "Kalunga";
    if (host.includes("casasbahia.com")) return "Casas Bahia";
    if (host.includes("americanas.com")) return "Americanas";
    if (host.includes("pontofrio") || host === "ponto.com.br") return "Ponto";
    if (host.includes("extra.com.br")) return "Extra";
    if (host.includes("fastshop.com")) return "Fast Shop";
    if (host.includes("carrefour.com")) return "Carrefour";
    if (host.includes("dell.com")) return "Dell Brasil";
    if (host.includes("lenovo.com")) return "Lenovo Brasil";
    if (host.includes("samsung.com")) return "Samsung Brasil";
    if (host.includes("leroymerlin")) return "Leroy Merlin";
    if (host.includes("lojadomecanico")) return "Loja do Mecânico";
    if (host.includes("pncp.gov.br")) return "PNCP (Contratos Similares)";
    if (host.includes("paineldeprecos") || host.includes("compras.gov.br")) return "Compras.gov / Painel de Preços";
    if (host.includes("caixa.gov.br")) return "SINAPI / Caixa";
    if (host.includes("vertexaisearch.cloud.google.com")) {
      return String(fallback || "").trim() || "Google Shopping / Web";
    }
    const base = host.split(".")[0] || host;
    return base.charAt(0).toUpperCase() + base.slice(1);
  } catch {
    return String(fallback || "").trim() || "Canal verificado";
  }
}

// ═══════════════════════════════════════════════════════════════════════
// 3. ESTIMATIVA AUTOMÁTICA DE FRETE & LOGÍSTICA (ORIGEM -> DESTINO)
// ═══════════════════════════════════════════════════════════════════════

type RegiaoBR = "N" | "NE" | "CO" | "SE" | "S";

const REGIAO_POR_UF: Record<string, RegiaoBR> = {
  AC: "N", AM: "N", AP: "N", PA: "N", RO: "N", RR: "N", TO: "N",
  AL: "NE", BA: "NE", CE: "NE", MA: "NE", PB: "NE", PE: "NE", PI: "NE", RN: "NE", SE: "NE",
  DF: "CO", GO: "CO", MS: "CO", MT: "CO",
  ES: "SE", MG: "SE", RJ: "SE", SP: "SE",
  PR: "S", RS: "S", SC: "S",
};

const CAPITAIS_POR_UF: Record<string, string> = {
  AC: "rio branco", AL: "maceio", AM: "manaus", AP: "macapa", BA: "salvador",
  CE: "fortaleza", DF: "brasilia", ES: "vitoria", GO: "goiania", MA: "sao luis",
  MG: "belo horizonte", MS: "campo grande", MT: "cuiaba", PA: "belem", PB: "joao pessoa",
  PE: "recife", PI: "teresina", PR: "curitiba", RJ: "rio de janeiro", RN: "natal",
  RO: "porto velho", RR: "boa vista", RS: "porto alegre", SC: "florianopolis",
  SE: "aracaju", SP: "sao paulo", TO: "palmas",
};

const DISTANCIA_REGIOES: Record<RegiaoBR, Record<RegiaoBR, "mesma_regiao" | "regiao_vizinha" | "longa_distancia">> = {
  N:  { N: "mesma_regiao", NE: "regiao_vizinha", CO: "regiao_vizinha", SE: "longa_distancia", S: "longa_distancia" },
  NE: { N: "regiao_vizinha", NE: "mesma_regiao", CO: "regiao_vizinha", SE: "regiao_vizinha", S: "longa_distancia" },
  CO: { N: "regiao_vizinha", NE: "regiao_vizinha", CO: "mesma_regiao", SE: "regiao_vizinha", S: "regiao_vizinha" },
  SE: { N: "longa_distancia", NE: "regiao_vizinha", CO: "regiao_vizinha", SE: "mesma_regiao", S: "regiao_vizinha" },
  S:  { N: "longa_distancia", NE: "longa_distancia", CO: "regiao_vizinha", SE: "regiao_vizinha", S: "mesma_regiao" },
};

export interface CalculoFreteDisputa {
  ativo: boolean;
  ufOrigem: string;
  ufDestino: string;
  municipioDestino: string;
  destinoInterior: boolean;
  faixaDistancia: "mesma_uf" | "mesma_regiao" | "regiao_vizinha" | "longa_distancia" | "padrao_sem_origem";
  porteProduto: "leve" | "medio" | "volumoso";
  percentualFrete: number;
  valorFreteTotal: number;
  percentualCustosOperacionais: number;
  valorCustosOperacionaisTotal: number;
  percentualTotalLogistica: number;
  valorTotalLogistica: number;
  resumoCurto: string;
}

function inferirPorteProduto(descricaoObjeto: string): "leve" | "medio" | "volumoso" {
  const norm = normalizarTextoBusca(descricaoObjeto);
  if (
    /\b(ar condicionado|split|geladeira|refrigerador|freezer|armario|mesa|cadeira|estante|mobiliario|sofa|gerador|nobreak|rack|servidor|maquina|lavadora|fogao|bebedouro|colchao|cama|quadro branco|lousa|pneu|veiculo)\b/.test(
      norm
    )
  ) {
    return "volumoso";
  }
  if (
    /\b(impressora|monitor|televisor|tv|projetor|computador|desktop|microcomputador|caixa de som|estabilizador|papel a4|resma|toner|ferramenta|equipamento)\b/.test(
      norm
    )
  ) {
    return "medio";
  }
  return "leve";
}

export function calcularEstimativaFreteDisputa(params: {
  ufOrigem?: string | null;
  ufDestino?: string | null;
  municipioDestino?: string | null;
  descricaoObjeto?: string | null;
  custoProdutosTotal: number;
  freteAutomaticoAtivo: boolean;
  custosOperacionaisPercentual?: number;
}): CalculoFreteDisputa {
  const ufOrig = normalizarUf(params.ufOrigem);
  const ufDest = normalizarUf(params.ufDestino) || ufOrig || "SP";
  const municipio = String(params.municipioDestino || "").trim();
  const munNorm = normalizarTextoBusca(municipio);
  const capitalDest = CAPITAIS_POR_UF[ufDest] || "";
  const destinoInterior = Boolean(munNorm && capitalDest && !munNorm.includes(capitalDest));
  const porteProduto = inferirPorteProduto(params.descricaoObjeto || "");
  const custo = Math.max(0, Number(params.custoProdutosTotal) || 0);
  const pctOp = Math.min(30, Math.max(0, Number(params.custosOperacionaisPercentual) || 0));

  let faixaDistancia: CalculoFreteDisputa["faixaDistancia"] = "padrao_sem_origem";
  let pctFreteBase = 0;

  if (params.freteAutomaticoAtivo) {
    if (!ufOrig) {
      faixaDistancia = "padrao_sem_origem";
      pctFreteBase = 3.5;
    } else if (ufOrig === ufDest) {
      faixaDistancia = "mesma_uf";
      pctFreteBase = 2.5;
    } else {
      const regOrig = REGIAO_POR_UF[ufOrig] || "SE";
      const regDest = REGIAO_POR_UF[ufDest] || "SE";
      faixaDistancia = DISTANCIA_REGIOES[regOrig][regDest];
      pctFreteBase =
        faixaDistancia === "mesma_regiao"
          ? 4.0
          : faixaDistancia === "regiao_vizinha"
          ? 5.5
          : 7.5;
    }

    // Adicional de interior (transporte fracionado / redespacho)
    if (destinoInterior) {
      pctFreteBase += 1.5;
    }

    // Fator de porte/cubagem do produto
    if (porteProduto === "volumoso") {
      pctFreteBase += 2.5;
    } else if (porteProduto === "medio") {
      pctFreteBase += 1.0;
    }

    // Regiões Norte (exceto TO) têm adicional logístico típico
    if ((ufDest === "AM" || ufDest === "RR" || ufDest === "AC" || ufDest === "AP") && ufOrig !== ufDest) {
      pctFreteBase += 2.0;
    }
  }

  const percentualFrete = Math.round(pctFreteBase * 100) / 100;
  const percentualCustosOperacionais = Math.round(pctOp * 100) / 100;
  const percentualTotalLogistica = Math.round((percentualFrete + percentualCustosOperacionais) * 100) / 100;
  const valorFreteTotal = Math.round(((custo * percentualFrete) / 100) * 100) / 100;
  const valorCustosOperacionaisTotal = Math.round(((custo * percentualCustosOperacionais) / 100) * 100) / 100;
  const valorTotalLogistica = Math.round((valorFreteTotal + valorCustosOperacionaisTotal) * 100) / 100;

  const labelPorte =
    porteProduto === "volumoso" ? "volumoso" : porteProduto === "medio" ? "médio porte" : "leve";
  const rota = ufOrig ? `${ufOrig}→${ufDest}` : ufDest;
  const resumoCurto = params.freteAutomaticoAtivo
    ? `Frete est. (${rota}${destinoInterior ? " interior" : ""}, ${labelPorte}): ${percentualFrete
        .toFixed(1)
        .replace(".", ",")}%${
        percentualCustosOperacionais > 0
          ? ` + Op. ${percentualCustosOperacionais.toFixed(1).replace(".", ",")}%`
          : ""
      }`
    : percentualCustosOperacionais > 0
    ? `Custos operacionais: ${percentualCustosOperacionais.toFixed(1).replace(".", ",")}%`
    : "Frete automático desativado";

  return {
    ativo: params.freteAutomaticoAtivo,
    ufOrigem: ufOrig,
    ufDestino: ufDest,
    municipioDestino: municipio,
    destinoInterior,
    faixaDistancia,
    porteProduto,
    percentualFrete,
    valorFreteTotal,
    percentualCustosOperacionais,
    valorCustosOperacionaisTotal,
    percentualTotalLogistica,
    valorTotalLogistica,
    resumoCurto,
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 4. RADAR DE ARMADILHAS DO EDITAL (DETERMINÍSTICO + SÍNTESE IA)
// ═══════════════════════════════════════════════════════════════════════

export interface ArmadilhaEdital {
  tipo:
    | "amostra"
    | "prazo_curto"
    | "certificacao_regulatoria"
    | "assistencia_local"
    | "garantia_estendida"
    | "carta_solidariedade"
    | "atestado_restritivo"
    | "visita_tecnica"
    | "outro";
  titulo: string;
  severidade: "alta" | "media";
  descricao: string;
}

export interface RadarArmadilhasResultado {
  nivelRisco: "baixo" | "medio" | "alto";
  totalArmadilhas: number;
  armadilhas: ArmadilhaEdital[];
  resumoCurto: string;
}

export function detectarArmadilhasEdital(params: {
  textoBruto?: string;
  prazoEntrega?: string;
  pontosAlerta?: string[];
  analysis?: EditalAnalysis | null;
  armadilhasExtrasIa?: ArmadilhaEdital[];
}): RadarArmadilhasResultado {
  const blocos: string[] = [
    params.textoBruto || "",
    params.prazoEntrega || "",
    ...(params.pontosAlerta || []),
    params.analysis?.burocraciaBarreiras?.exigeAmostra || "",
    params.analysis?.burocraciaBarreiras?.exigeCartaSolidariedade || "",
    params.analysis?.burocraciaBarreiras?.exigenciaGarantia || "",
    params.analysis?.prazoEntrega || "",
    params.analysis?.logisticaCronograma?.prazoEntregaReal || "",
    params.analysis?.logisticaCronograma?.prazoGarantia || "",
    ...(params.analysis?.especificacoesTecnicas?.exigenciasFisicas || []),
    ...(params.analysis?.especificacoesTecnicas?.pegadinhasOcultas || []),
    ...(params.analysis?.pontosAlerta || []),
    ...(params.analysis?.documentosExigidos || []),
    params.analysis?.reportMarkdown || "",
  ];

  const textoCompleto = blocos.filter(Boolean).join("\n");
  const norm = normalizarTextoBusca(textoCompleto);
  const encontradas = new Map<string, ArmadilhaEdital>();

  const adicionar = (a: ArmadilhaEdital) => {
    const chave = `${a.tipo}:${normalizarTextoBusca(a.titulo)}`;
    if (!encontradas.has(chave)) {
      encontradas.set(chave, a);
    }
  };

  // 1. Exigência de amostra obrigatória
  if (
    /\b(apresentacao de amostra|exigencia de amostra|envio de amostra|amostra obrigatoria|fornecimento de amostra|prototipo obrigatorio|devera apresentar amostra)\b/.test(
      norm
    ) &&
    !/\b(nao sera exigida amostra|dispensada a apresentacao de amostra|nao ha exigencia de amostra|sem exigencia de amostra)\b/.test(
      norm
    )
  ) {
    adicionar({
      tipo: "amostra",
      titulo: "Amostra Obrigatória",
      severidade: "alta",
      descricao: "Edital exige envio de amostra/protótipo para aprovação técnica, gerando custo e risco de desclassificação por prazo.",
    });
  }

  // 2. Prazo de entrega muito curto (<= 10 dias)
  const prazoTexto = normalizarTextoBusca(
    [params.prazoEntrega, params.analysis?.logisticaCronograma?.prazoEntregaReal, params.analysis?.prazoEntrega, textoCompleto.slice(0, 6000)]
      .filter(Boolean)
      .join(" ")
  );
  const matchPrazo = prazoTexto.match(
    /(?:prazo\s+de\s+entrega|entrega\s+em\s+ate|entregar\s+em\s+ate|no\s+prazo\s+maximo\s+de|ate)\s+(\d{1,2})\s*(?:\([^)]+\)\s*)?(dias?\s+uteis|dias?\s+corridos|dias?|horas?)/
  );
  if (matchPrazo) {
    const qtd = Number(matchPrazo[1]);
    const unidade = matchPrazo[2] || "dias";
    if (unidade.startsWith("hora") || (qtd > 0 && qtd <= 5)) {
      adicionar({
        tipo: "prazo_curto",
        titulo: `Prazo de Entrega Crítico (${qtd} ${unidade})`,
        severidade: "alta",
        descricao: `Prazo extremamente apertado (${qtd} ${unidade}). Só participe se houver estoque imediato e logística garantida.`,
      });
    } else if (qtd > 5 && qtd <= 10) {
      adicionar({
        tipo: "prazo_curto",
        titulo: `Prazo de Entrega Curto (${qtd} ${unidade})`,
        severidade: "media",
        descricao: `Prazo reduzido (${qtd} ${unidade}); confirme disponibilidade com o fornecedor antes do pregão.`,
      });
    }
  }

  // 3. Certificação regulatória obrigatória (ANVISA / INMETRO / MAPA / ANATEL)
  const certs: string[] = [];
  if (/\b(registro na anvisa|registro anvisa|autorizacao de funcionamento anvisa|afe anvisa|certificado anvisa)\b/.test(norm)) {
    certs.push("ANVISA");
  }
  if (/\b(selo inmetro|certificacao inmetro|registro inmetro|certificado pelo inmetro)\b/.test(norm)) {
    certs.push("INMETRO");
  }
  if (/\b(homologacao anatel|certificado anatel)\b/.test(norm)) {
    certs.push("ANATEL");
  }
  if (/\b(registro no mapa|registro mapa|sif)\b/.test(norm)) {
    certs.push("MAPA");
  }
  if (certs.length > 0) {
    adicionar({
      tipo: "certificacao_regulatoria",
      titulo: `Certificação Obrigatória (${certs.join(" / ")})`,
      severidade: "alta",
      descricao: `Exige documentação regulatória específica (${certs.join(", ")}) do produto ou fabricante na proposta/habilitação.`,
    });
  }

  // 4. Assistência técnica local / sede ou filial na região
  if (
    /\b(assistencia tecnica local|assistencia tecnica autorizada no municipio|assistencia tecnica na cidade|assistencia tecnica no estado|manter filial|sede ou filial no municipio|distancia maxima de \d+ km)\b/.test(
      norm
    )
  ) {
    adicionar({
      tipo: "assistencia_local",
      titulo: "Assistência Técnica ou Estrutura Local",
      severidade: "alta",
      descricao: "Edital exige assistência técnica autorizada local ou estrutura física próxima ao órgão.",
    });
  }

  // 5. Garantia estendida (>= 24 meses ou >= 2 anos)
  const matchGarantiaMeses = norm.match(/garantia\s+(?:minima\s+)?(?:de\s+)?(\d{2})\s*meses/);
  const matchGarantiaAnos = norm.match(/garantia\s+(?:minima\s+)?(?:de\s+)?([2-9])\s*anos?/);
  if ((matchGarantiaMeses && Number(matchGarantiaMeses[1]) >= 24) || matchGarantiaAnos) {
    const tempo = matchGarantiaAnos
      ? `${matchGarantiaAnos[1]} anos`
      : `${matchGarantiaMeses![1]} meses`;
    adicionar({
      tipo: "garantia_estendida",
      titulo: `Garantia Estendida (${tempo})`,
      severidade: "media",
      descricao: `Exigência de garantia de ${tempo} acima do padrão comercial de 12 meses — verifique cobertura do fabricante.`,
    });
  }

  // 6. Carta de solidariedade / declaração do fabricante
  if (/\b(carta de solidariedade|declaracao do fabricante|credenciamento pelo fabricante|revenda autorizada)\b/.test(norm)) {
    adicionar({
      tipo: "carta_solidariedade",
      titulo: "Carta de Solidariedade / Fabricante",
      severidade: "alta",
      descricao: "Cláusula exige vínculo formal ou carta de solidariedade do fabricante (frequentemente passível de impugnação).",
    });
  }

  // 7. Atestado de capacidade técnica com quantitativo alto (>= 30%)
  const matchAtestadoPct = norm.match(/atestado[\s\S]{0,120}?(\d{2})\s*%/);
  if (matchAtestadoPct && Number(matchAtestadoPct[1]) >= 30) {
    adicionar({
      tipo: "atestado_restritivo",
      titulo: `Atestado com Quantitativo (${matchAtestadoPct[1]}%)`,
      severidade: Number(matchAtestadoPct[1]) >= 50 ? "alta" : "media",
      descricao: `Exige comprovação prévia de fornecimento de pelo menos ${matchAtestadoPct[1]}% do quantitativo licitado.`,
    });
  }

  // 8. Visita técnica obrigatória
  if (
    /\b(visita tecnica obrigatoria|vistoria obrigatoria|atestado de visita tecnica obrigatorio)\b/.test(norm) &&
    !/\b(visita tecnica facultativa|vistoria facultativa|dispensada a visita)\b/.test(norm)
  ) {
    adicionar({
      tipo: "visita_tecnica",
      titulo: "Visita Técnica Obrigatória",
      severidade: "media",
      descricao: "Edital menciona visita/vistoria técnica no local antes da abertura da sessão.",
    });
  }

  // 9. Incorpora armadilhas extras identificadas pela IA (se houver)
  if (Array.isArray(params.armadilhasExtrasIa)) {
    for (const extra of params.armadilhasExtrasIa) {
      if (extra?.titulo) adicionar(extra);
    }
  }

  const lista = Array.from(encontradas.values());
  const temAlta = lista.some((a) => a.severidade === "alta");
  const nivelRisco: RadarArmadilhasResultado["nivelRisco"] = temAlta
    ? "alto"
    : lista.length > 0
    ? "medio"
    : "baixo";

  const resumoCurto =
    lista.length === 0
      ? "Nenhuma armadilha crítica detectada no edital."
      : `${lista.length} ponto${lista.length > 1 ? "s" : ""} de risco: ${lista
          .slice(0, 3)
          .map((a) => a.titulo)
          .join(" · ")}`;

  return {
    nivelRisco,
    totalArmadilhas: lista.length,
    armadilhas: lista,
    resumoCurto,
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 5. COMPETITIVIDADE HISTÓRICA DO ÓRGÃO
// ═══════════════════════════════════════════════════════════════════════

export interface AnaliseCompetitividadeOrgao {
  amostraAnalisada: number;
  descontoMedioHistoricoPct: number;
  descontoMinPct: number;
  descontoMaxPct: number;
  classificacao: "saudavel" | "moderada" | "agressiva" | "sem_historico";
  margemProjetadaComDescontoPct: number | null;
  riscoAbaixoDoPiso: boolean;
  resumo: string;
  fonteConsulta: "pncp_orgao" | "pncp_objeto" | "sem_dados";
}

export function avaliarImpactoCompetitividade(params: {
  amostraAnalisada: number;
  descontoMedioHistoricoPct: number;
  descontoMinPct?: number;
  descontoMaxPct?: number;
  fonteConsulta?: AnaliseCompetitividadeOrgao["fonteConsulta"];
  receitaEstimadaTotal: number;
  valorMinimoPisoTotal: number;
  custoDiretoComFreteTotal: number;
  aliquotaTotalImpostos: number;
}): AnaliseCompetitividadeOrgao {
  const amostra = Math.max(0, Math.floor(Number(params.amostraAnalisada) || 0));
  if (amostra === 0) {
    return {
      amostraAnalisada: 0,
      descontoMedioHistoricoPct: 0,
      descontoMinPct: 0,
      descontoMaxPct: 0,
      classificacao: "sem_historico",
      margemProjetadaComDescontoPct: null,
      riscoAbaixoDoPiso: false,
      resumo: "Sem histórico suficiente de homologações no PNCP para estimar o desconto típico deste órgão.",
      fonteConsulta: "sem_dados",
    };
  }

  const descMedio = Math.min(75, Math.max(0, Math.round(params.descontoMedioHistoricoPct * 10) / 10));
  const descMin = Math.max(0, Math.round((params.descontoMinPct ?? descMedio) * 10) / 10);
  const descMax = Math.min(80, Math.max(descMedio, Math.round((params.descontoMaxPct ?? descMedio) * 10) / 10));

  const receitaProjetada = params.receitaEstimadaTotal * (1 - descMedio / 100);
  const impostoProjetado = (receitaProjetada * params.aliquotaTotalImpostos) / 100;
  const lucroProjetado = receitaProjetada - params.custoDiretoComFreteTotal - impostoProjetado;
  const margemProjetada =
    receitaProjetada > 0 ? Math.round((lucroProjetado / receitaProjetada) * 1000) / 10 : 0;

  const riscoAbaixoDoPiso =
    params.valorMinimoPisoTotal > 0 && receitaProjetada < params.valorMinimoPisoTotal;

  let classificacao: AnaliseCompetitividadeOrgao["classificacao"] = "saudavel";
  if (descMedio >= 30 || riscoAbaixoDoPiso) {
    classificacao = "agressiva";
  } else if (descMedio >= 18) {
    classificacao = "moderada";
  }

  const descFmt = descMedio.toFixed(1).replace(".", ",");
  const margemFmt = margemProjetada.toFixed(1).replace(".", ",");
  const resumo = riscoAbaixoDoPiso
    ? `Pregão historicamente agressivo (${descFmt}% de desconto médio em ${amostra} certames): preço vencedor típico tende a ficar abaixo do seu lance piso.`
    : classificacao === "moderada"
    ? `Concorrência moderada (${descFmt}% de desconto médio em ${amostra} certames); margem estimada de ${margemFmt}% no preço histórico.`
    : `Pregão saudável (${descFmt}% de desconto médio em ${amostra} certames); margem estimada de ${margemFmt}% mesmo com disputa.`;

  return {
    amostraAnalisada: amostra,
    descontoMedioHistoricoPct: descMedio,
    descontoMinPct: descMin,
    descontoMaxPct: descMax,
    classificacao,
    margemProjetadaComDescontoPct: margemProjetada,
    riscoAbaixoDoPiso,
    resumo,
    fonteConsulta: params.fonteConsulta || "pncp_orgao",
  };
}

// ═══════════════════════════════════════════════════════════════════════
// 6. KIT PRÉ-PREPARADO (CHECKLIST + LANCE PISO + PROPOSTA PDF)
// ═══════════════════════════════════════════════════════════════════════

export interface ItemAnalisadoAutopilot {
  numeroItem?: number;
  descricao: string;
  quantidade: number;
  unidade: string;
  valorUnitarioEstimado: number;
  valorTotalEstimado: number;
  custoUnitario: number;
  custoTotal: number;
  origemCusto: "tabela_propria" | "cotacao_atacado" | "cotacao_web";
  fornecedorReferencia: string;
  descontoAtacadoAplicadoPct: number;
  margemBrutaPct: number;
}

export interface ChecklistHabilitacaoItem {
  id: string;
  titulo: string;
  categoria: "juridica" | "fiscal" | "tecnica" | "economica" | "edital";
  obrigatorio: boolean;
  origem: "padrao" | "edital";
  concluido: boolean;
}

export interface KitPrePreparadoDisputa {
  disputaId: string;
  numeroControlePNCP?: string;
  linkPNCP?: string;
  geradoEm: string;
  orgao: string;
  municipioUf: string;
  numeroCompra: string;
  modalidade: string;
  portal: string;
  dataHoraDisputa: string;
  objetoResumo: string;
  checklistHabilitacao: ChecklistHabilitacaoItem[];
  estrategiaLances: {
    valorEstimadoTotal: number;
    custoProdutosTotal: number;
    valorImpostosTotal: number;
    aliquotaImpostosPct: number;
    valorFreteLogisticaTotal: number;
    custoTotalOperacao: number;
    lancePisoTotal: number;
    lanceAlvoSugeridoTotal: number;
    lucroNoEstimadoTotal: number;
    margemNoEstimadoPct: number;
    margemMinimaExigidaPct: number;
    resumoFiscal: string;
    resumoFrete: string;
    alertaCompetitividade?: string;
  };
  itensCotados: ItemAnalisadoAutopilot[];
  armadilhas: ArmadilhaEdital[];
  nivelRiscoArmadilhas: "baixo" | "medio" | "alto";
  rascunhoPropostaTexto: string;
}

export const AUTOPILOT_KITS_STORAGE_KEY = "aip_autopilot_kits_v1";

function lerDadosEmpresaLocal(): Partial<CompanyData> {
  try {
    const raw = localStorage.getItem("aip_company_data");
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function fmtBRL(valor: number): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

export function gerarKitPrePreparado(params: {
  disputaId: string;
  numeroControlePNCP?: string;
  linkPNCP?: string;
  orgao: string;
  municipio?: string;
  uf?: string;
  numeroCompra: string;
  modalidade: string;
  portal: string;
  dataHoraDisputa: string;
  objetoCompra: string;
  prazoEntrega?: string;
  prazoPagamento?: string;
  itensCotados: ItemAnalisadoAutopilot[];
  valorEstimadoTotal: number;
  custoProdutosTotal: number;
  valorImpostosTotal: number;
  aliquotaImpostosPct: number;
  valorFreteLogisticaTotal: number;
  custoTotalOperacao: number;
  lancePisoTotal: number;
  lanceAlvoSugeridoTotal: number;
  lucroNoEstimadoTotal: number;
  margemNoEstimadoPct: number;
  margemMinimaExigidaPct: number;
  resumoFiscal: string;
  resumoFrete: string;
  radarArmadilhas?: RadarArmadilhasResultado;
  competitividade?: AnaliseCompetitividadeOrgao;
  analysis?: EditalAnalysis | null;
  companyDataOverride?: Partial<CompanyData>;
}): KitPrePreparadoDisputa {
  const empresa = params.companyDataOverride || lerDadosEmpresaLocal();

  // Checklist padrão Lei 14.133/2021 + exigências específicas do edital
  const checklist: ChecklistHabilitacaoItem[] = [
    {
      id: "chk-contrato-social",
      titulo: "Contrato Social / Requerimento de Empresário consolidado + Documento do Sócio",
      categoria: "juridica",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-cnpj",
      titulo: "Cartão CNPJ atualizado com CNAE compatível com o objeto",
      categoria: "juridica",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-cnd-federal",
      titulo: "CND Federal (Receita Federal + Dívida Ativa / INSS)",
      categoria: "fiscal",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-cnd-estadual-municipal",
      titulo: "Certidões de Regularidade Fiscal Estadual e Municipal",
      categoria: "fiscal",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-fgts-cndt",
      titulo: "CRF do FGTS + CNDT (Certidão Negativa de Débitos Trabalhistas)",
      categoria: "fiscal",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-falencia",
      titulo: "Certidão Negativa de Falência e Concordata / Recuperação Judicial",
      categoria: "economica",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
    {
      id: "chk-declaracoes",
      titulo: "Declarações Unificadas (Lei 14.133, Menor, ME/EPP, Inexistência de Fato Impeditivo)",
      categoria: "juridica",
      obrigatorio: true,
      origem: "padrao",
      concluido: false,
    },
  ];

  // Exigências extraídas do edital/análise
  const extrasEdital: string[] = [
    ...(params.analysis?.documentosExigidos || []),
    ...(params.analysis?.especificacoesTecnicas?.exigenciasFisicas || []),
    ...(params.analysis?.dossieExecutivo?.checklistCategorizado?.map(
      (c) => `${c.categoria}: ${c.descricao}`
    ) || []),
  ]
    .map((s) => String(s || "").trim())
    .filter((s) => s.length >= 6);

  const adicionadosNorm = new Set(checklist.map((c) => normalizarTextoBusca(c.titulo)));
  extrasEdital.slice(0, 6).forEach((doc, idx) => {
    const n = normalizarTextoBusca(doc);
    if (adicionadosNorm.has(n)) return;
    adicionadosNorm.add(n);
    checklist.push({
      id: `chk-edital-${idx + 1}`,
      titulo: doc,
      categoria: /atestado|tecnic|anvisa|inmetro|crea|cra/i.test(doc) ? "tecnica" : "edital",
      obrigatorio: true,
      origem: "edital",
      concluido: false,
    });
  });

  // Se houver armadilhas críticas específicas, adiciona item de verificação no checklist
  const armadilhas = params.radarArmadilhas?.armadilhas || [];
  armadilhas.forEach((arm, idx) => {
    if (
      arm.tipo === "amostra" ||
      arm.tipo === "certificacao_regulatoria" ||
      arm.tipo === "carta_solidariedade" ||
      arm.tipo === "visita_tecnica"
    ) {
      checklist.push({
        id: `chk-armadilha-${idx + 1}`,
        titulo: `Verificar exigência crítica: ${arm.titulo}`,
        categoria: "tecnica",
        obrigatorio: true,
        origem: "edital",
        concluido: false,
      });
    }
  });

  const razaoSocial = empresa.razonSocial || "[RAZÃO SOCIAL DA SUA EMPRESA]";
  const cnpjEmpresa = empresa.cnpj || "[00.000.000/0001-00]";
  const enderecoEmpresa = empresa.address || "[ENDEREÇO COMPLETO DA EMPRESA]";
  const emailEmpresa = empresa.email || "[EMAIL@EMPRESA.COM.BR]";
  const telefoneEmpresa = empresa.phone || "[(00) 00000-0000]";
  const representante = empresa.representativeName || "[NOME DO REPRESENTANTE LEGAL]";
  const cpfRep = empresa.representativeCpf || "[000.000.000-00]";
  const banco = empresa.bankDetails || "[BANCO / AGÊNCIA / CONTA / PIX]";

  const municipioUf = [params.municipio, params.uf].filter(Boolean).join("/") || "Brasil";
  const dataHoje = new Date().toLocaleDateString("pt-BR");

  const linhasItens =
    params.itensCotados.length > 0
      ? params.itensCotados
          .map((it, idx) => {
            const unitSugerido =
              it.valorTotalEstimado > 0 && params.valorEstimadoTotal > 0
                ? Math.max(
                    it.custoUnitario * 1.15,
                    (it.valorUnitarioEstimado || it.valorTotalEstimado / Math.max(1, it.quantidade)) * 0.96
                  )
                : it.valorUnitarioEstimado || it.custoUnitario * 1.25;
            const totalSugerido = unitSugerido * Math.max(1, it.quantidade);
            return `Item ${it.numeroItem ?? idx + 1}: ${it.descricao}\n  Qtd: ${it.quantidade} ${it.unidade} | Valor Unit. Inicial: ${fmtBRL(unitSugerido)} | Total: ${fmtBRL(totalSugerido)}`;
          })
          .join("\n\n")
      : `Item 1: ${params.objetoCompra}\n  Valor Total Proposto Inicial: ${fmtBRL(params.lanceAlvoSugeridoTotal)}`;

  const rascunhoPropostaTexto = [
    "PROPOSTA COMERCIAL INICIAL (RASCUNHO PRÉ-PREPARADO)",
    "================================================================",
    `AO: ${params.orgao} (${municipioUf})`,
    `CERTAME: ${params.modalidade} — ${params.numeroCompra || "Conforme Edital"}`,
    `PORTAL: ${params.portal}${params.dataHoraDisputa ? ` | SESSÃO: ${params.dataHoraDisputa}` : ""}`,
    "",
    "DADOS DA PROPONENTE:",
    `Razão Social: ${razaoSocial}`,
    `CNPJ: ${cnpjEmpresa}`,
    `Endereço: ${enderecoEmpresa}`,
    `Contato: ${telefoneEmpresa} | ${emailEmpresa}`,
    `Dados Bancários: ${banco}`,
    "",
    "OBJETO E PLANILHA DE PREÇOS INICIAL:",
    linhasItens,
    "",
    `VALOR GLOBAL DA PROPOSTA INICIAL: ${fmtBRL(params.lanceAlvoSugeridoTotal)}`,
    `[USO INTERNO — NÃO ENVIAR AO ÓRGÃO] Lance Piso Inegociável: ${fmtBRL(params.lancePisoTotal)} (garante ${params.margemMinimaExigidaPct.toFixed(1).replace(".", ",")}% de lucro líquido após impostos e frete)`,
    "",
    "CONDIÇÕES COMERCIAIS:",
    `- Validade da Proposta: 60 (sessenta) dias a contar da data da sessão.`,
    `- Prazo de Entrega: ${params.prazoEntrega || "Conforme estabelecido no Termo de Referência / Edital."}`,
    `- Condições de Pagamento: ${params.prazoPagamento || "Conforme previsto no Edital."}`,
    `- Declaramos que nos preços propostos estão inclusos todos os tributos (${params.resumoFiscal}), frete/entrega no endereço do órgão (${params.resumoFrete}), seguros e demais encargos diretos e indiretos.`,
    `- Declaramos plena concordância com todas as cláusulas do Edital e seus anexos.`,
    "",
    `${municipioUf}, ${dataHoje}.`,
    "",
    "________________________________________________",
    `${representante} — CPF: ${cpfRep}`,
    `${razaoSocial} — CNPJ: ${cnpjEmpresa}`,
  ].join("\n");

  return {
    disputaId: params.disputaId,
    numeroControlePNCP: params.numeroControlePNCP,
    linkPNCP: params.linkPNCP,
    geradoEm: new Date().toISOString(),
    orgao: params.orgao,
    municipioUf,
    numeroCompra: params.numeroCompra,
    modalidade: params.modalidade,
    portal: params.portal,
    dataHoraDisputa: params.dataHoraDisputa,
    objetoResumo: params.objetoCompra,
    checklistHabilitacao: checklist,
    estrategiaLances: {
      valorEstimadoTotal: params.valorEstimadoTotal,
      custoProdutosTotal: params.custoProdutosTotal,
      valorImpostosTotal: params.valorImpostosTotal,
      aliquotaImpostosPct: params.aliquotaImpostosPct,
      valorFreteLogisticaTotal: params.valorFreteLogisticaTotal,
      custoTotalOperacao: params.custoTotalOperacao,
      lancePisoTotal: params.lancePisoTotal,
      lanceAlvoSugeridoTotal: params.lanceAlvoSugeridoTotal,
      lucroNoEstimadoTotal: params.lucroNoEstimadoTotal,
      margemNoEstimadoPct: params.margemNoEstimadoPct,
      margemMinimaExigidaPct: params.margemMinimaExigidaPct,
      resumoFiscal: params.resumoFiscal,
      resumoFrete: params.resumoFrete,
      alertaCompetitividade: params.competitividade?.resumo,
    },
    itensCotados: params.itensCotados,
    armadilhas,
    nivelRiscoArmadilhas: params.radarArmadilhas?.nivelRisco || "baixo",
    rascunhoPropostaTexto,
  };
}

export function carregarKitsPrePreparados(): Record<string, KitPrePreparadoDisputa> {
  try {
    const raw = localStorage.getItem(AUTOPILOT_KITS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

const AUTOPILOT_KITS_MIGRADOS_KEY = "aip_autopilot_kits_migrados_v1";

export async function sincronizarKitsAutopilotComSupabase(): Promise<{
  ok: boolean;
  kits: Record<string, KitPrePreparadoDisputa>;
  migrados: number;
  error?: string;
}> {
  const locais = carregarKitsPrePreparados();
  const resp = await fetchRadarAutopilotKitsFromSupabase();
  if (!resp.ok) {
    return { ok: false, kits: locais, migrados: 0, error: resp.error };
  }

  const userId = String(resp.userId || "anon");
  const servidorMap: Record<string, KitPrePreparadoDisputa> = {};
  for (const [id, rawKit] of Object.entries(resp.kits || {})) {
    if (rawKit && typeof rawKit === "object") {
      servidorMap[id] = rawKit as KitPrePreparadoDisputa;
    }
  }

  let marcadores: Record<string, string> = {};
  try {
    const raw = localStorage.getItem(AUTOPILOT_KITS_MIGRADOS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") marcadores = parsed;
  } catch {
    marcadores = {};
  }

  // Migra kits legados do navegador 1x por usuário+disputa sem duplicar
  let migrados = 0;
  const idsProcessados = new Set<string>();
  for (const kitLocal of Object.values(locais)) {
    const canonicalId = String(kitLocal?.disputaId || "").trim();
    if (!canonicalId || idsProcessados.has(canonicalId)) continue;
    idsProcessados.add(canonicalId);

    const chave = `${userId}::${canonicalId}`;
    if (servidorMap[canonicalId]) {
      if (!marcadores[chave]) marcadores[chave] = new Date().toISOString();
      continue;
    }
    if (marcadores[chave]) continue;

    const saved = await saveRadarAutopilotKitToSupabase(
      canonicalId,
      kitLocal as unknown as Record<string, any>
    );
    if (saved.ok) {
      migrados += 1;
      marcadores[chave] = new Date().toISOString();
      servidorMap[canonicalId] = kitLocal;
    }
  }

  try {
    localStorage.setItem(AUTOPILOT_KITS_MIGRADOS_KEY, JSON.stringify(marcadores));
    localStorage.setItem(AUTOPILOT_KITS_STORAGE_KEY, JSON.stringify(servidorMap));
  } catch {
    // ignore quota errors
  }
  if (typeof window !== "undefined") {
    queueMicrotask(() => window.dispatchEvent(new Event("aip_autopilot_kits_updated")));
  }
  return { ok: true, kits: servidorMap, migrados };
}

export function salvarKitPrePreparado(
  kit: KitPrePreparadoDisputa,
  chavesExtras: string[] = []
): void {
  try {
    const atual = carregarKitsPrePreparados();
    atual[kit.disputaId] = kit;
    for (const ch of chavesExtras) {
      const k = String(ch || "").trim();
      if (k) atual[k] = kit;
    }
    // Mantém os últimos 80 kits para não estourar cota de localStorage
    const keys = Object.keys(atual);
    if (keys.length > 100) {
      for (const oldKey of keys.slice(0, keys.length - 100)) {
        delete atual[oldKey];
      }
    }
    localStorage.setItem(AUTOPILOT_KITS_STORAGE_KEY, JSON.stringify(atual));
    if (typeof window !== "undefined") {
      queueMicrotask(() => window.dispatchEvent(new Event("aip_autopilot_kits_updated")));
    }
    void saveRadarAutopilotKitToSupabase(
      kit.disputaId,
      kit as unknown as Record<string, any>
    )
      .then((res) => {
        if (!res.ok && typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("aip_autopilot_sync_error", {
              detail: { error: res.error || "Falha ao salvar kit pré-preparado no Supabase." },
            })
          );
        }
      })
      .catch(() => {});
  } catch {
    // ignore storage errors
  }
}

export function buscarKitPrePreparado(chaves: Array<string | undefined | null>): KitPrePreparadoDisputa | null {
  const mapa = carregarKitsPrePreparados();
  for (const ch of chaves) {
    const k = String(ch || "").trim();
    if (k && mapa[k]) return mapa[k];
  }
  // Fallback por linkPNCP normalizado
  const linksNorm = chaves
    .map((c) => String(c || "").trim().toLowerCase())
    .filter((c) => c.startsWith("http"));
  if (linksNorm.length > 0) {
    for (const kit of Object.values(mapa)) {
      if (kit.linkPNCP && linksNorm.includes(kit.linkPNCP.trim().toLowerCase())) {
        return kit;
      }
    }
  }
  return null;
}

export function atualizarItemChecklistKit(
  disputaId: string,
  itemId: string,
  concluido: boolean
): KitPrePreparadoDisputa | null {
  const mapa = carregarKitsPrePreparados();
  const kit = mapa[disputaId];
  if (!kit) return null;

  const atualizado: KitPrePreparadoDisputa = {
    ...kit,
    checklistHabilitacao: kit.checklistHabilitacao.map((it) =>
      it.id === itemId ? { ...it, concluido } : it
    ),
  };

  // Atualiza todas as chaves que apontam para o mesmo disputaId
  for (const [key, val] of Object.entries(mapa)) {
    if (val.disputaId === kit.disputaId) {
      mapa[key] = atualizado;
    }
  }
  try {
    localStorage.setItem(AUTOPILOT_KITS_STORAGE_KEY, JSON.stringify(mapa));
    if (typeof window !== "undefined") {
      queueMicrotask(() => window.dispatchEvent(new Event("aip_autopilot_kits_updated")));
    }
    void saveRadarAutopilotKitToSupabase(
      atualizado.disputaId,
      atualizado as unknown as Record<string, any>
    )
      .then((res) => {
        if (!res.ok && typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("aip_autopilot_sync_error", {
              detail: { error: res.error || "Falha ao atualizar checklist do kit no Supabase." },
            })
          );
        }
      })
      .catch(() => {});
  } catch {
    // ignore
  }
  return atualizado;
}

export function exportarPropostaKitPdf(kit: KitPrePreparadoDisputa): void {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margemX = 16;
  const larguraUtil = 178;
  let y = 18;

  // Remove a linha de uso interno antes de gerar o PDF comercial
  const textoLimpo = kit.rascunhoPropostaTexto
    .split("\n")
    .filter((linha) => !linha.includes("[USO INTERNO"))
    .join("\n");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text("PROPOSTA COMERCIAL — RASCUNHO PRÉ-PREPARADO", margemX, y);
  y += 8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);

  const linhas = doc.splitTextToSize(textoLimpo, larguraUtil);
  for (const linha of linhas) {
    if (y > 278) {
      doc.addPage();
      y = 18;
    }
    doc.text(String(linha), margemX, y);
    y += 5;
  }

  const slug = normalizarTextoBusca(`${kit.orgao}-${kit.numeroCompra}`)
    .replace(/\s+/g, "-")
    .slice(0, 45);
  doc.save(`proposta-rascunho-${slug || "disputa"}.pdf`);
}
