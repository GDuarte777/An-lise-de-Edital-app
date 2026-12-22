import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type OrigemColetaMarketplace = "direta" | "fallback_web";

export interface DadosExtraidosMarketplace {
  titulo: string;
  descricao: string;
  imagemUrl: string;
  precoUnitario: number;
  fornecedor: string;
  link: string;
  freteGratis: boolean;
  avaliacao?: number;
  totalAvaliacoes?: number;
  origemColeta: OrigemColetaMarketplace;
}

export interface ResultadoExtracaoLink {
  ok: true;
  parcial: boolean;
  origemColeta: OrigemColetaMarketplace;
  aviso?: string;
  dados: DadosExtraidosMarketplace;
}

const LINK_EXTRACT_TIMEOUT_MS = 8_000;
const LINK_EXTRACT_MAX_BODY_BYTES = 1_600_000;
const LINK_EXTRACT_MAX_REDIRECTS = 6;

const DESKTOP_CHROME_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MOBILE_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const WHATSAPP_PREVIEW_UA = "WhatsApp/2.23.20.0";

const TRACKING_QUERY_KEYS = new Set([
  "gclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "gad_source",
  "gad_campaignid",
  "gads_t_sig",
  "mcid",
  "srsltid",
  "ref",
  "ref_",
  "dib",
  "dib_tag",
  "qid",
  "sr",
  "sp_csd",
  "psc",
  "ufe",
  "keywords",
  "adgrpid",
  "hydadcr",
  "from",
  "sid",
  "wid",
  "position",
  "search_layout",
  "tracking_id",
  "sp_atk",
  "xptdk",
  "publishdt",
  "source",
  "aff_id",
]);

const TRACKING_QUERY_PREFIXES = [
  "utm_",
  "matt_",
  "cq_",
  "gad_",
  "hv",
  "reco_",
  "pf_rd_",
  "pd_rd_",
];

const ACESSORIOS_PREFIXOS = [
  "bateria",
  "memoria",
  "cooler",
  "fonte",
  "carregador",
  "teclado",
  "tela",
  "display",
  "cabo",
  "capa",
  "case",
  "pelicula",
  "bolsa",
  "mochila",
  "suporte",
  "dobradica",
  "carcaca",
  "placa mae",
  "adaptador",
  "adesivo",
  "base cooler",
  "base refrigerada",
  "conector",
  "dc jack",
  "flat",
  "moldura",
  "tampa",
  "ventoinha",
];

const STOPWORDS_BUSCA = new Set([
  "de",
  "da",
  "do",
  "das",
  "dos",
  "com",
  "sem",
  "para",
  "por",
  "em",
  "na",
  "no",
  "cor",
  "preto",
  "preta",
  "prata",
  "cinza",
  "silver",
  "carbono",
  "excelente",
  "recondicionado",
  "seminovo",
  "usado",
  "novo",
  "original",
  "tela",
  "quot",
  "polegadas",
  "full",
  "fhd",
  "hd",
  "windows",
  "win",
  "linux",
  "keepos",
  "ram",
  "ssd",
  "nvme",
  "intel",
  "core",
  "amd",
  "uhd",
  "graphics",
]);

export function ehIpPrivadoOuReservado(ip: string): boolean {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (clean.startsWith("::ffff:")) {
    return ehIpPrivadoOuReservado(clean.slice(7));
  }
  const version = isIP(clean);
  if (version === 4) {
    const parts = clean.split(".").map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    if (clean === "::" || clean === "::1") return true;
    if (clean.startsWith("fc") || clean.startsWith("fd")) return true;
    if (/^fe[89ab]/.test(clean)) return true;
    return false;
  }
  return true;
}

export async function validarUrlPublicaMarketplace(rawUrl: string): Promise<URL> {
  const bruto = String(rawUrl || "").trim();
  const matchUrlEmbutida = bruto.match(/https?:\/\/[^\s<>"']+/i);
  const texto = matchUrlEmbutida ? matchUrlEmbutida[0].replace(/[),.;!?]+$/, "") : bruto;
  if (!texto || texto.length > 2048) {
    throw new Error("Informe um link válido de produto.");
  }
  const comProtocolo = /^https?:\/\//i.test(texto) ? texto : `https://${texto}`;
  let parsed: URL;
  try {
    parsed = new URL(comProtocolo);
  } catch {
    throw new Error("Link inválido. Verifique o endereço copiado.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Apenas links http:// ou https:// são permitidos.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Links com credenciais embutidas não são permitidos.");
  }
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    throw new Error("Porta não permitida no link informado.");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal" ||
    !host.includes(".") ||
    isIP(host) !== 0
  ) {
    throw new Error("Endereço não permitido para coleta externa.");
  }

  let enderecos: Array<{ address: string }>;
  try {
    enderecos = await dnsLookup(host, { all: true });
  } catch {
    throw new Error("Não foi possível localizar o domínio informado.");
  }
  if (!Array.isArray(enderecos) || enderecos.length === 0) {
    throw new Error("Domínio sem endereço público válido.");
  }
  for (const addr of enderecos) {
    if (ehIpPrivadoOuReservado(addr.address)) {
      throw new Error("Endereço não permitido para coleta externa.");
    }
  }
  return parsed;
}

const HTML_NAMED_ENTITIES_PT: Record<string, string> = {
  nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">",
  ndash: "–", mdash: "—", ordm: "º", ordf: "ª", deg: "°",
  aacute: "á", Aacute: "Á", agrave: "à", Agrave: "À", acirc: "â", Acirc: "Â",
  atilde: "ã", Atilde: "Ã", eacute: "é", Eacute: "É", ecirc: "ê", Ecirc: "Ê",
  iacute: "í", Iacute: "Í", oacute: "ó", Oacute: "Ó", ocirc: "ô", Ocirc: "Ô",
  otilde: "õ", Otilde: "Õ", uacute: "ú", Uacute: "Ú", uuml: "ü", Uuml: "Ü",
  ccedil: "ç", Ccedil: "Ç",
};

export function decodificarEntidadesHtml(str: string): string {
  return String(str || "")
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0x20 ? String.fromCharCode(code) : " ";
    })
    .replace(/&([a-zA-Z]+);/g, (full, name) => {
      if (Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES_PT, name)) {
        return HTML_NAMED_ENTITIES_PT[name];
      }
      const lower = name.toLowerCase();
      if (Object.prototype.hasOwnProperty.call(HTML_NAMED_ENTITIES_PT, lower)) {
        return HTML_NAMED_ENTITIES_PT[lower];
      }
      return full;
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      if (code === 160) return " ";
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      if (code === 0xa0) return " ";
      return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : "";
    })
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/g, " ")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function limparHtmlParaTexto(raw: string, maxLen = 260): string {
  const semTags = String(raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodificarEntidadesHtml(semTags).slice(0, maxLen).trim();
}

export function normalizarTextoSimples(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function inferirFornecedorDeHost(hostname: string): string {
  const host = String(hostname || "").replace(/^www\./i, "").toLowerCase();
  if (host.includes("mercadolivre") || host.includes("mercadolibre")) return "Mercado Livre";
  if (host.includes("amazon.")) return "Amazon";
  if (host.includes("shopee.")) return "Shopee";
  if (host.includes("magazineluiza") || host.includes("magalu")) return "Magalu";
  if (host.includes("kabum.")) return "KaBuM!";
  if (host.includes("kalunga.")) return "Kalunga";
  if (host.includes("americanas.")) return "Americanas";
  if (host.includes("casasbahia.")) return "Casas Bahia";
  if (host.includes("extra.com")) return "Extra";
  if (host.includes("pontofrio") || host.includes("ponto.com")) return "Ponto";
  if (host.includes("leroymerlin.")) return "Leroy Merlin";
  if (host.includes("pichau.")) return "Pichau";
  if (host.includes("terabyteshop.")) return "Terabyte";
  if (host.includes("fastshop.")) return "Fast Shop";
  if (host.includes("dell.")) return "Dell";
  if (host.includes("lenovo.")) return "Lenovo";
  if (host.includes("asus.")) return "ASUS";
  if (host.includes("acer.")) return "Acer";
  if (host.includes("samsung.")) return "Samsung";
  const base = host.split(".")[0] || host;
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : "Loja online";
}

export function ehTituloBloqueioOuGenerico(rawTitulo: string, fornecedor = ""): boolean {
  const norm = normalizarTextoSimples(rawTitulo);
  if (!norm || norm.length < 4) return true;
  const fornNorm = normalizarTextoSimples(fornecedor);
  if (
    fornNorm &&
    (norm === fornNorm || norm === `${fornNorm} brasil` || norm === `${fornNorm}.com.br`)
  ) {
    return true;
  }
  const genericosExatos = new Set([
    "mercado libre",
    "mercado livre",
    "mercadolibre",
    "mercadolivre",
    "amazon",
    "amazon.com",
    "amazon.com.br",
    "shopee",
    "shopee brasil",
    "magalu",
    "magazine luiza",
    "kabum",
    "kabum!",
    "americanas",
    "casas bahia",
    "ponto",
    "extra",
    "kalunga",
    "leroy merlin",
    "just a moment...",
    "just a moment",
    "access denied",
    "attention required!",
    "robot check",
    "verificacao de seguranca",
    "verificacao",
    "entrar",
    "login",
  ]);
  if (genericosExatos.has(norm)) return true;
  if (
    /\b(account verification|access denied|just a moment|attention required|robot check|verify you are human|captcha|cloudflare|akamai|faca login|entrar na sua conta|pagina nao encontrada|404 not found|403 forbidden|algo deu errado|nao e possivel acessar a pagina|oops)\b/i.test(
      norm
    )
  ) {
    return true;
  }
  return false;
}

export function ehUrlBloqueioRedirect(url: URL): boolean {
  const path = url.pathname.toLowerCase();
  return (
    path.includes("/account-verification") ||
    path.includes("/gz/account") ||
    path.includes("/errors/validatecaptcha") ||
    path.includes("/ap/signin") ||
    path.includes("/captcha") ||
    path.includes("/login")
  );
}

export function ehImagemGenericaOuLogo(imgUrl: string): boolean {
  const lower = String(imgUrl || "").toLowerCase();
  if (!lower) return true;
  return (
    /(?:^|\/|_|-)(?:logo|favicon|sprite|placeholder|default[-_]?image|apple-touch-icon|og[-_]?default|brand[-_]?logo)(?:\.|\/|_|-|$)/i.test(
      lower
    ) ||
    lower.endsWith(".svg") ||
    lower.endsWith(".ico")
  );
}

export function ehLinkAnuncioRedirecionador(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (
    (host === "www.google.com" ||
      host === "google.com" ||
      host === "www.google.com.br" ||
      host === "google.com.br" ||
      host.endsWith(".googleadservices.com") ||
      host === "googleadservices.com") &&
    (path.startsWith("/aclk") || path.startsWith("/pagead/aclk") || path === "/url")
  ) {
    return true;
  }
  if (host.includes("amazon.") && path.includes("/sspa/click")) {
    return true;
  }
  return false;
}

export function extrairAsinAmazon(url: URL): string {
  const matchPath = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\b/i);
  if (matchPath?.[1]) return matchPath[1].toUpperCase();
  const innerUrl = url.searchParams.get("url");
  if (innerUrl) {
    const matchInner = innerUrl.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\b/i);
    if (matchInner?.[1]) return matchInner[1].toUpperCase();
  }
  return "";
}

export function limparUrlMarketplace(url: URL): URL {
  const host = url.hostname.toLowerCase();

  // Amazon: reduz para link canônico limpo /dp/{ASIN}
  if (host.includes("amazon.")) {
    const asin = extrairAsinAmazon(url);
    if (asin) {
      return new URL(`https://${url.hostname}/dp/${asin}`);
    }
  }

  const limpa = new URL(url.toString());
  limpa.hash = "";

  // Remove parâmetros de rastreamento mantendo parâmetros essenciais do anúncio
  const chaves = Array.from(limpa.searchParams.keys());
  for (const chave of chaves) {
    const lower = chave.toLowerCase();
    if (
      TRACKING_QUERY_KEYS.has(lower) ||
      TRACKING_QUERY_PREFIXES.some((prefix) => lower.startsWith(prefix))
    ) {
      limpa.searchParams.delete(chave);
    }
  }

  // Em páginas de produto do KaBuM, Casas Bahia, Magalu e Shopee, a query inteira é rastreamento
  if (
    host.includes("kabum.") ||
    host.includes("casasbahia.") ||
    host.includes("magazineluiza.") ||
    host.includes("magalu.") ||
    host.includes("shopee.")
  ) {
    limpa.search = "";
  }

  return limpa;
}

export function inferirTituloDoSlugUrl(url: URL): string {
  const segmentos = url.pathname
    .split("/")
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .filter(
      (s) =>
        s.length >= 6 &&
        !/^(p|dp|gp|product|produto|item|oferta|s|up|in|note|MLB-?\d+|\d{6,})$/i.test(s)
    );

  const melhor = segmentos
    .map((s) =>
      s
        .replace(/^MLB-?\d+-/i, "")
        .replace(/-i\.\d+\.\d+$/i, "")
        .replace(/-_JM$/i, "")
        .replace(/\.html?$/i, "")
        .replace(/\bquot\b/gi, '"')
        .replace(/[-_+]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
    )
    .filter((s) => s.length >= 6 && /[a-zA-ZÀ-ÿ]{3,}/.test(s))
    .sort((a, b) => b.length - a.length)[0];

  if (!melhor) return "";
  return melhor.charAt(0).toUpperCase() + melhor.slice(1, 150);
}

export function parsePrecoExtraido(raw: unknown): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : 0;
  }
  const s = String(raw || "")
    .replace(/R\$/gi, "")
    .replace(/\s+/g, "")
    .trim();
  if (!s) return 0;
  let norm = s;
  if (s.includes(",") && s.includes(".")) {
    norm =
      s.lastIndexOf(",") > s.lastIndexOf(".")
        ? s.replace(/\./g, "").replace(",", ".")
        : s.replace(/,/g, "");
  } else if (s.includes(",")) {
    norm = s.replace(",", ".");
  }
  const n = Number(norm);
  return Number.isFinite(n) && n > 0 && n < 100_000_000 ? Math.round(n * 100) / 100 : 0;
}

function resolverImagemSegura(rawImg: unknown, baseUrl: URL): string {
  const candidato =
    typeof rawImg === "string"
      ? rawImg.trim()
      : Array.isArray(rawImg)
        ? String(rawImg.find((x) => typeof x === "string" && x.trim()) || "").trim()
        : rawImg && typeof rawImg === "object" && typeof (rawImg as any).url === "string"
          ? String((rawImg as any).url).trim()
          : "";
  if (!candidato) return "";
  try {
    const resolved = new URL(candidato, baseUrl);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return "";
    return resolved.toString();
  } catch {
    return "";
  }
}

function coletarMetaTag(html: string, chaves: string[]): string {
  const metaRegex = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const tag = match[0];
    const propMatch = tag.match(/\b(?:property|name|itemprop)\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (!propMatch) continue;
    const chave = (propMatch[1] || propMatch[2] || "").trim().toLowerCase();
    if (!chaves.includes(chave)) continue;
    const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawVal = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? "") : "";
    if (rawVal.trim()) {
      return decodificarEntidadesHtml(rawVal);
    }
  }
  return "";
}

function extrairProdutosJsonLd(html: string): any[] {
  const encontrados: any[] = [];
  const regex = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const visitar = (node: any) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      node.forEach(visitar);
      return;
    }
    const tipo = node["@type"];
    const ehProduto =
      typeof tipo === "string"
        ? tipo.toLowerCase().includes("product")
        : Array.isArray(tipo) && tipo.some((t) => String(t).toLowerCase().includes("product"));
    if (ehProduto) encontrados.push(node);
    if (Array.isArray(node["@graph"])) node["@graph"].forEach(visitar);
    if (node.mainEntity) visitar(node.mainEntity);
  };

  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const raw = (match[1] || "").trim();
    if (!raw || raw.length > 300_000) continue;
    try {
      visitar(JSON.parse(raw));
    } catch {
      // ignora JSON-LD malformado
    }
  }
  return encontrados;
}

async function lerTextoComLimite(resp: Response, maxBytes: number): Promise<string> {
  const reader = resp.body?.getReader();
  if (!reader) {
    const txt = await resp.text();
    return txt.slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (total < maxBytes) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    const restante = maxBytes - total;
    chunks.push(value.byteLength > restante ? value.subarray(0, restante) : value);
    total += value.byteLength;
  }
  try {
    await reader.cancel();
  } catch {
    // ignore cancel
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf-8");
}

async function buscarHtmlComLimiteSeguro(
  urlInicial: URL,
  options?: { userAgent?: string; maxBytes?: number; timeoutMs?: number }
): Promise<{ html: string; finalUrl: URL; status: number }> {
  let atual = urlInicial;
  const ua = options?.userAgent || DESKTOP_CHROME_UA;
  const maxBytes = options?.maxBytes || LINK_EXTRACT_MAX_BODY_BYTES;
  const timeoutMs = options?.timeoutMs || LINK_EXTRACT_TIMEOUT_MS;

  for (let hop = 0; hop <= LINK_EXTRACT_MAX_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(atual.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": ua,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8",
        },
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get("location");
        if (!location || hop === LINK_EXTRACT_MAX_REDIRECTS) {
          throw new Error("Redirecionamento excessivo ao acessar o link.");
        }
        const proximo = new URL(location, atual).toString();
        const validado = await validarUrlPublicaMarketplace(proximo);
        if (ehUrlBloqueioRedirect(validado)) {
          return { html: "", finalUrl: validado, status: resp.status };
        }
        atual = validado;
        continue;
      }

      if (!resp.ok) {
        return { html: "", finalUrl: atual, status: resp.status };
      }

      const contentLength = Number(resp.headers.get("content-length") || 0);
      if (contentLength > maxBytes * 3) {
        throw new Error("Página muito grande para extração automática.");
      }

      const html = await lerTextoComLimite(resp, maxBytes);
      return { html, finalUrl: atual, status: resp.status };
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error("Não foi possível concluir a leitura do link.");
}

/**
 * Desembrulha links de anúncios (Google Shopping `/aclk`, Amazon `/sspa/click`) com validação
 * rigorosa em cada salto e retorna o endereço limpo da loja final.
 */
export async function desembrulharELimparUrlMarketplace(urlInicial: URL): Promise<URL> {
  let atual = urlInicial;

  // 1. Amazon Sponsored Click (/sspa/click?url=...)
  if (atual.hostname.toLowerCase().includes("amazon.") && atual.pathname.toLowerCase().includes("/sspa/click")) {
    const inner = atual.searchParams.get("url");
    if (inner) {
      const destino = new URL(inner, `https://${atual.hostname}`).toString();
      atual = await validarUrlPublicaMarketplace(destino);
      return limparUrlMarketplace(atual);
    }
  }

  // 2. Google Ads / Google Shopping (/aclk, /pagead/aclk, /url)
  if (ehLinkAnuncioRedirecionador(atual)) {
    const directParam =
      atual.searchParams.get("adurl") ||
      atual.searchParams.get("url") ||
      atual.searchParams.get("q");
    if (directParam && /^https?:\/\//i.test(directParam.trim())) {
      const destino = await validarUrlPublicaMarketplace(directParam.trim());
      if (!ehUrlBloqueioRedirect(destino)) {
        return limparUrlMarketplace(destino);
      }
    }

    // Segue redirecionamentos HTTP de forma controlada até sair do domínio de anúncios
    let cursor = atual;
    for (let hop = 0; hop < LINK_EXTRACT_MAX_REDIRECTS; hop++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      try {
        const resp = await fetch(cursor.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent": DESKTOP_CHROME_UA,
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
            "Accept-Language": "pt-BR,pt;q=0.9",
          },
        });
        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get("location");
          if (!loc) break;
          const nextUrl = await validarUrlPublicaMarketplace(new URL(loc, cursor).toString());
          if (ehUrlBloqueioRedirect(nextUrl)) break;
          cursor = nextUrl;
          // Paramos assim que chegamos à loja real (não mais google/doubleclick/anúncio)
          const h = cursor.hostname.toLowerCase();
          if (
            !ehLinkAnuncioRedirecionador(cursor) &&
            !h.includes("googleadservices.") &&
            !h.includes("doubleclick.") &&
            !h.endsWith(".google.com") &&
            h !== "google.com" &&
            !h.endsWith(".google.com.br")
          ) {
            break;
          }
          continue;
        }
        break;
      } catch {
        break;
      } finally {
        clearTimeout(timer);
      }
    }
    atual = cursor;
  }

  // Re-verifica Amazon /sspa/click caso Google tenha redirecionado para um patrocinado Amazon
  if (atual.hostname.toLowerCase().includes("amazon.") && atual.pathname.toLowerCase().includes("/sspa/click")) {
    const inner = atual.searchParams.get("url");
    if (inner) {
      const destino = new URL(inner, `https://${atual.hostname}`).toString();
      atual = await validarUrlPublicaMarketplace(destino);
    }
  }

  return limparUrlMarketplace(atual);
}

interface DadosParciaisExtracao {
  titulo?: string;
  descricao?: string;
  imagemUrl?: string;
  precoUnitario?: number;
  freteGratis?: boolean;
  avaliacao?: number;
  totalAvaliacoes?: number;
  canonicalUrl?: URL;
}

/**
 * Adaptador 1: KaBuM! — API pública de catálogo oficial (JSON completo sem IA).
 */
async function extrairViaKabumCatalogo(url: URL): Promise<DadosParciaisExtracao | null> {
  if (!url.hostname.toLowerCase().includes("kabum.")) return null;
  const match = url.pathname.match(/\/produto\/(\d{4,10})\b/i);
  if (!match?.[1]) return null;

  const endpoint = `https://servicespub.prod.api.aws.grupokabum.com.br/catalog/v2/products/${match[1]}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6_000);
  try {
    const resp = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "User-Agent": DESKTOP_CHROME_UA,
      },
    });
    if (!resp.ok) return null;
    const json = (await resp.json().catch(() => null)) as any;
    const attrs = json?.data?.attributes || json?.attributes;
    if (!attrs || typeof attrs !== "object") return null;

    const titulo = typeof attrs.title === "string" ? decodificarEntidadesHtml(attrs.title) : "";
    const precoUnitario =
      parsePrecoExtraido(attrs.offer?.price_with_discount) ||
      parsePrecoExtraido(attrs.offer?.price) ||
      parsePrecoExtraido(attrs.price_with_discount) ||
      parsePrecoExtraido(attrs.price);

    const photoList = [
      ...(Array.isArray(attrs.photos?.g) ? attrs.photos.g : []),
      ...(Array.isArray(attrs.photos?.m) ? attrs.photos.m : []),
      ...(Array.isArray(attrs.photos?.p) ? attrs.photos.p : []),
    ];
    const imagemBruta = photoList.find((p) => typeof p === "string" && /^https?:\/\//i.test(p)) || "";
    const descricao = limparHtmlParaTexto(attrs.short_description || attrs.description || "", 260);
    const score = Number(attrs.score_of_ratings);
    const totalAv = Number(attrs.number_of_ratings);

    return {
      titulo: titulo || undefined,
      descricao: descricao || undefined,
      imagemUrl: imagemBruta || undefined,
      precoUnitario,
      freteGratis: Boolean(attrs.has_free_shipping || attrs.free_shipping),
      avaliacao: Number.isFinite(score) && score > 0 && score <= 5 ? Math.round(score * 10) / 10 : undefined,
      totalAvaliacoes: Number.isFinite(totalAv) && totalAv > 0 ? Math.round(totalAv) : undefined,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Adaptador 2: Amazon Brasil — Página móvel (/gp/aw/d/{ASIN}) sem bloqueio 503.
 */
async function extrairViaAmazonMovel(url: URL): Promise<DadosParciaisExtracao | null> {
  if (!url.hostname.toLowerCase().includes("amazon.")) return null;
  const asin = extrairAsinAmazon(url);
  if (!asin) return null;

  const mobileUrl = new URL(`https://${url.hostname}/gp/aw/d/${asin}`);
  try {
    const { html, status } = await buscarHtmlComLimiteSeguro(mobileUrl, {
      userAgent: MOBILE_CHROME_UA,
      maxBytes: 1_600_000,
      timeoutMs: 8_000,
    });
    if (status >= 400 || !html || html.length < 3000) return null;

    let titulo = "";
    const titleSpan =
      html.match(/id=["'](?:title|productTitle)["'][^>]*>([\s\S]*?)<\/span>/i) ||
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleSpan?.[1]) {
      const limpo = limparHtmlParaTexto(titleSpan[1], 220)
        .replace(/\s*[:|\-–—]\s*Amazon\.com(?:\.br)?.*$/i, "")
        .trim();
      if (!ehTituloBloqueioOuGenerico(limpo, "Amazon")) titulo = limpo;
    }

    let precoUnitario = 0;
    const priceToPay = html.match(
      /priceToPay[\s\S]{0,450}?a-price-whole[^>]*>([\d.]+)[\s\S]{0,140}?a-price-fraction[^>]*>(\d{2})/i
    );
    if (priceToPay?.[1]) {
      precoUnitario = parsePrecoExtraido(`${priceToPay[1]},${priceToPay[2] || "00"}`);
    }
    if (!precoUnitario) {
      const coreOff = html.match(
        /(?:corePriceDisplay|corePrice_feature_div|priceToPay)[\s\S]{0,600}?a-offscreen[^>]*>(R\$\s*[\d.,]+)</i
      );
      if (coreOff?.[1]) precoUnitario = parsePrecoExtraido(coreOff[1]);
    }
    if (!precoUnitario) {
      const jsonPrice = html.match(/"priceAmount"\s*:\s*(\d+(?:\.\d{1,2})?)/i);
      if (jsonPrice?.[1]) precoUnitario = parsePrecoExtraido(jsonPrice[1]);
    }

    let imagemUrl = "";
    const hiRes =
      html.match(/"hiRes"\s*:\s*"(https:\/\/m\.media-amazon\.com\/images\/I\/[^"]+)"/i) ||
      html.match(/"large"\s*:\s*"(https:\/\/m\.media-amazon\.com\/images\/I\/[^"]+)"/i) ||
      html.match(/data-old-hires=["'](https:\/\/m\.media-amazon\.com\/images\/I\/[^"']+)["']/i) ||
      html.match(/src=["'](https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9+_-]+\._AC_[^"']+\.jpg)["']/i);
    if (hiRes?.[1]) {
      // Melhora miniatura 350px da versão móvel para 600px nítida quando possível
      imagemUrl = hiRes[1].replace(/\._AC_UF350,350_QL50_\./i, "._AC_SL1000_.");
    }

    let descricao = "";
    const bulletsMatch = html.match(/id=["']feature-bullets["'][\s\S]{0,2500}?<\/ul>/i);
    if (bulletsMatch?.[0]) {
      const itens = Array.from(bulletsMatch[0].matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi))
        .map((m) => limparHtmlParaTexto(m[1], 120))
        .filter((t) => t.length > 8 && !/^ver mais/i.test(t))
        .slice(0, 3);
      if (itens.length > 0) descricao = itens.join(" • ").slice(0, 260);
    }
    if (!descricao) {
      const metaDesc = coletarMetaTag(html, ["description", "og:description"]);
      if (metaDesc && !ehTituloBloqueioOuGenerico(metaDesc, "Amazon")) {
        descricao = metaDesc.slice(0, 260);
      }
    }

    let avaliacao: number | undefined;
    let totalAvaliacoes: number | undefined;
    const ratingMatch = html.match(/(\d[,.]\d)\s+de\s+5\s+estrelas/i);
    if (ratingMatch?.[1]) {
      const rv = Number(ratingMatch[1].replace(",", "."));
      if (Number.isFinite(rv) && rv > 0 && rv <= 5) avaliacao = Math.round(rv * 10) / 10;
    }
    const countMatch = html.match(/([\d.]+)\s+avalia[çc][õo]es/i);
    if (countMatch?.[1]) {
      const rc = Number(countMatch[1].replace(/\./g, ""));
      if (Number.isFinite(rc) && rc > 0) totalAvaliacoes = Math.round(rc);
    }

    if (!titulo && precoUnitario <= 0 && !imagemUrl) return null;
    return {
      titulo: titulo || undefined,
      descricao: descricao || undefined,
      imagemUrl: imagemUrl || undefined,
      precoUnitario,
      freteGratis: /frete\s+gr[aá]tis/i.test(html),
      avaliacao,
      totalAvaliacoes,
    };
  } catch {
    return null;
  }
}

/**
 * Adaptador 3: Shopee Brasil — Metadados OpenGraph oficiais com foto real e ficha técnica.
 */
async function extrairViaShopeeMetadados(url: URL): Promise<DadosParciaisExtracao | null> {
  if (!url.hostname.toLowerCase().includes("shopee.")) return null;
  try {
    const { html, status } = await buscarHtmlComLimiteSeguro(url, {
      userAgent: WHATSAPP_PREVIEW_UA,
      maxBytes: 250_000,
      timeoutMs: 6_000,
    });
    if (status >= 400 || !html) return null;

    const ogTitleRaw = coletarMetaTag(html, ["og:title", "twitter:title"]);
    const tituloLimpo = ogTitleRaw
      .replace(/\s*[|\-–—]\s*Shopee(?:\s+Brasil)?\s*$/i, "")
      .trim();
    const titulo = !ehTituloBloqueioOuGenerico(tituloLimpo, "Shopee") ? tituloLimpo : "";

    const ogImg = coletarMetaTag(html, ["og:image:secure_url", "og:image", "twitter:image"]);
    const imagemUrl = resolverImagemSegura(ogImg, url);

    const ogDescRaw = coletarMetaTag(html, ["og:description", "description"]);
    const descricao = ogDescRaw
      .replace(/^Compre\s+.+?\s+na\s+Shopee(?:\s+Brasil)?!\s*/i, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 260);

    let canonicalUrl: URL | undefined;
    const ogUrl = coletarMetaTag(html, ["og:url"]);
    if (ogUrl && /^https:\/\/(?:www\.)?shopee\.com\.br\//i.test(ogUrl)) {
      try {
        canonicalUrl = limparUrlMarketplace(await validarUrlPublicaMarketplace(ogUrl));
      } catch {
        canonicalUrl = undefined;
      }
    }

    const metaPrice = coletarMetaTag(html, ["product:price:amount", "og:price:amount"]);
    const precoUnitario = parsePrecoExtraido(metaPrice);

    if (!titulo && !imagemUrl && !descricao) return null;
    return {
      titulo: titulo || undefined,
      descricao: descricao || undefined,
      imagemUrl: imagemUrl && !ehImagemGenericaOuLogo(imagemUrl) ? imagemUrl : undefined,
      precoUnitario,
      canonicalUrl,
    };
  } catch {
    return null;
  }
}

/**
 * Adaptador 4: Leitura HTML estruturada (JSON-LD + OpenGraph + heurísticas BR) para lojas abertas.
 */
async function extrairViaHtmlGenerico(
  url: URL,
  fornecedor: string
): Promise<DadosParciaisExtracao | null> {
  try {
    const { html, finalUrl, status } = await buscarHtmlComLimiteSeguro(url, {
      userAgent: DESKTOP_CHROME_UA,
      maxBytes: 900_000,
      timeoutMs: 7_000,
    });
    if (status >= 400 || !html || ehUrlBloqueioRedirect(finalUrl)) return null;

    let titulo = "";
    let descricao = "";
    let imagemUrl = "";
    let precoUnitario = 0;
    let freteGratis = false;
    let avaliacao: number | undefined;
    let totalAvaliacoes: number | undefined;

    const produtosLd = extrairProdutosJsonLd(html);
    for (const prod of produtosLd) {
      if (!titulo && typeof prod.name === "string") {
        const cand = decodificarEntidadesHtml(prod.name);
        if (!ehTituloBloqueioOuGenerico(cand, fornecedor)) titulo = cand;
      }
      if (!descricao && typeof prod.description === "string") {
        descricao = limparHtmlParaTexto(prod.description, 260);
      }
      if (!imagemUrl && prod.image) {
        const img = resolverImagemSegura(prod.image, finalUrl);
        if (img && !ehImagemGenericaOuLogo(img)) imagemUrl = img;
      }
      const offers = Array.isArray(prod.offers) ? prod.offers[0] : prod.offers;
      if (offers && typeof offers === "object") {
        if (!precoUnitario) {
          precoUnitario =
            parsePrecoExtraido(offers.price) ||
            parsePrecoExtraido(offers.lowPrice) ||
            parsePrecoExtraido(offers?.priceSpecification?.price);
        }
        const shipVal = offers?.shippingDetails?.shippingRate?.value;
        if (shipVal === 0 || shipVal === "0" || shipVal === "0.00") {
          freteGratis = true;
        }
      }
      if (prod.aggregateRating && typeof prod.aggregateRating === "object") {
        const rv = Number(prod.aggregateRating.ratingValue);
        const rc = Number(prod.aggregateRating.reviewCount || prod.aggregateRating.ratingCount);
        if (Number.isFinite(rv) && rv > 0 && rv <= 5) avaliacao = Math.round(rv * 10) / 10;
        if (Number.isFinite(rc) && rc > 0) totalAvaliacoes = Math.round(rc);
      }
    }

    if (!titulo) {
      const ogTitle = coletarMetaTag(html, ["og:title", "twitter:title"]);
      if (!ehTituloBloqueioOuGenerico(ogTitle, fornecedor)) titulo = ogTitle;
    }
    if (!titulo) {
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (titleMatch?.[1]) {
        const cleaned = decodificarEntidadesHtml(titleMatch[1])
          .replace(
            /\s*[|\-–—]\s*(Mercado Livre|Mercado Libre|Amazon\.com\.br|KaBuM!?|Magalu|Magazine Luiza|Shopee Brasil|Casas Bahia|Americanas).*$/i,
            ""
          )
          .trim();
        if (!ehTituloBloqueioOuGenerico(cleaned, fornecedor)) titulo = cleaned;
      }
    }
    if (!descricao) {
      const metaDesc = coletarMetaTag(html, ["og:description", "description", "twitter:description"]);
      if (metaDesc && !ehTituloBloqueioOuGenerico(metaDesc, fornecedor)) {
        descricao = metaDesc.slice(0, 260);
      }
    }
    if (!imagemUrl) {
      const ogImg = coletarMetaTag(html, [
        "og:image:secure_url",
        "og:image",
        "twitter:image",
        "twitter:image:src",
      ]);
      const resolvedImg = resolverImagemSegura(ogImg, finalUrl);
      if (resolvedImg && !ehImagemGenericaOuLogo(resolvedImg)) imagemUrl = resolvedImg;
    }
    if (!precoUnitario) {
      const metaPrice = coletarMetaTag(html, [
        "product:price:amount",
        "og:price:amount",
        "price",
        "twitter:data1",
      ]);
      precoUnitario = parsePrecoExtraido(metaPrice);
    }
    if (!precoUnitario) {
      const mlFrac = html.match(
        /andes-money-amount__fraction[^>]*>([\d.]+)<[\s\S]{0,180}?(?:andes-money-amount__cents[^>]*>(\d{2})<)?/i
      );
      if (mlFrac?.[1]) {
        const rawMl = mlFrac[2] ? `${mlFrac[1]},${mlFrac[2]}` : mlFrac[1];
        precoUnitario = parsePrecoExtraido(rawMl);
      }
    }
    if (!precoUnitario) {
      const jsonPrice = html.match(
        /"(?:salePrice|sellingPrice|spotPrice|price)"\s*:\s*"?(\d+(?:\.\d{1,2})?)"?/i
      );
      if (jsonPrice?.[1]) precoUnitario = parsePrecoExtraido(jsonPrice[1]);
    }
    if (!freteGratis && /frete\s+gr[aá]tis|chegar[aá]\s+gr[aá]tis|envio\s+gr[aá]tis/i.test(html)) {
      freteGratis = true;
    }

    if (!titulo && precoUnitario <= 0 && !imagemUrl) return null;
    return {
      titulo: titulo || undefined,
      descricao: descricao || undefined,
      imagemUrl: imagemUrl || undefined,
      precoUnitario,
      freteGratis,
      avaliacao,
      totalAvaliacoes,
    };
  } catch {
    return null;
  }
}

export interface CandidatoComparador {
  titulo: string;
  precoUnitario: number;
  imagemUrl: string;
  avaliacao?: number;
  totalAvaliacoes?: number;
}

/**
 * Monta consultas progressivas focadas em código do modelo + marca + linha principal
 * para localizar o produto exato em comparadores brasileiros (Buscapé e Zoom).
 */
export function montarConsultasComparador(referenciaTexto: string): string[] {
  const limpo = normalizarTextoSimples(referenciaTexto)
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!limpo) return [];

  const tokens = limpo.split(" ").filter((t) => t.length >= 2);
  // Identifica códigos alfanuméricos de modelo (ex.: e1504ta, bq243ws, e1504ga, nj447, ag15, 5400)
  const codigosModelo = tokens.filter(
    (t) =>
      (/^(?=.*[a-z])(?=.*\d)[a-z0-9-]{4,}$/i.test(t) || /^\d{4}$/.test(t)) &&
      !/^(?:128|256|512|1024|2048|1080|1366|1920)g?b?$/i.test(t) &&
      !/^\d+gb$/i.test(t) &&
      !/^20[12]\d$/.test(t)
  );

  const palavrasCore = tokens.filter((t) => !STOPWORDS_BUSCA.has(t));
  const consultas: string[] = [];

  // 1. Consulta mais precisa: primeiras palavras principais + códigos de modelo
  if (codigosModelo.length > 0) {
    const baseComModelo = Array.from(new Set([...palavrasCore.slice(0, 5), ...codigosModelo.slice(0, 3)])).join(" ");
    if (baseComModelo.length >= 6) consultas.push(baseComModelo.slice(0, 80));
  }

  // 2. Consulta compacta: marca + categoria + linha (primeiras 5 palavras úteis)
  const compacta = palavrasCore.slice(0, 5).join(" ");
  if (compacta.length >= 6 && !consultas.includes(compacta)) {
    consultas.push(compacta.slice(0, 80));
  }

  // 3. Consulta curta (primeiras 4 palavras brutas) como garantia
  const curta = tokens.slice(0, 4).join(" ");
  if (curta.length >= 5 && !consultas.includes(curta)) {
    consultas.push(curta.slice(0, 60));
  }

  return consultas.slice(0, 2);
}

/**
 * Pontua um candidato retornado pelo Buscapé/Zoom contra o produto pesquisado,
 * filtrando acessórios incompatíveis (bateria, memória, cooler, capa) quando o alvo é o aparelho principal.
 */
export function pontuarCandidatoComparador(
  referenciaTexto: string,
  candidato: CandidatoComparador
): { score: number; matchExatoModelo: boolean } {
  const refNorm = normalizarTextoSimples(referenciaTexto);
  const candNorm = normalizarTextoSimples(candidato.titulo);
  if (!refNorm || !candNorm) return { score: -100, matchExatoModelo: false };

  // Rejeita acessórios quando o produto buscado NÃO é um acessório
  const refEhAcessorio = ACESSORIOS_PREFIXOS.some(
    (p) => refNorm.startsWith(p) || refNorm.includes(` ${p} `)
  );
  if (!refEhAcessorio) {
    const candEhAcessorio = ACESSORIOS_PREFIXOS.some(
      (p) => candNorm.startsWith(p) || candNorm.startsWith(`kit ${p}`)
    );
    if (candEhAcessorio) {
      return { score: -100, matchExatoModelo: false };
    }
  }

  const refTokens = Array.from(
    new Set(
      refNorm
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length >= 2 && !STOPWORDS_BUSCA.has(t))
    )
  );
  const candTokens = new Set(
    candNorm
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 2)
  );

  let score = 0;
  let codigosEncontrados = 0;
  let totalCodigosRef = 0;

  for (const tok of refTokens) {
    const ehCodigoModelo =
      (/^(?=.*[a-z])(?=.*\d)[a-z0-9]{4,}$/.test(tok) || /^\d{4}$/.test(tok)) &&
      !/^\d+gb$/i.test(tok);

    if (ehCodigoModelo) {
      totalCodigosRef++;
      if (candTokens.has(tok) || candNorm.includes(tok)) {
        score += 22;
        codigosEncontrados++;
      }
    } else if (candTokens.has(tok)) {
      score += 6;
    }
  }

  // Bônus se a categoria principal (primeira palavra do produto, ex: notebook) estiver no candidato
  const primeiraPalavra = refNorm.split(/\s+/)[0];
  if (primeiraPalavra && primeiraPalavra.length >= 4) {
    if (candTokens.has(primeiraPalavra)) {
      score += 12;
    } else {
      score -= 10;
    }
  }

  if (candidato.imagemUrl) score += 2;
  if (candidato.precoUnitario > 0) score += 2;

  const matchExatoModelo =
    totalCodigosRef > 0 && codigosEncontrados >= Math.min(2, totalCodigosRef);

  return { score, matchExatoModelo };
}

export function parseCardsComparadorHtml(html: string): CandidatoComparador[] {
  const partes = html.split(/data-testid=["']product-card::card["']/i).slice(1, 25);
  const resultados: CandidatoComparador[] = [];

  for (const chunk of partes) {
    const trecho = chunk.slice(0, 6500);
    const nameMatch = trecho.match(
      /data-testid=["']product-card::name["'][^>]*>([\s\S]*?)<\/[^>]+>/i
    );
    const priceMatch = trecho.match(
      /data-testid=["']product-card::price["'][^>]*>([\s\S]*?)<\/[^>]+>/i
    );
    const imgMatch =
      trecho.match(/src=["'](https:\/\/(?:image|i)\.zst\.com\.br\/[^"']+)["']/i) ||
      trecho.match(/https:\/\/(?:image|i)\.zst\.com\.br\/[^\s"'<>]+/i);

    const titulo = nameMatch?.[1] ? limparHtmlParaTexto(nameMatch[1], 180) : "";
    const precoUnitario = priceMatch?.[1] ? parsePrecoExtraido(limparHtmlParaTexto(priceMatch[1], 40)) : 0;
    const imagemUrl = imgMatch?.[1] || imgMatch?.[0] || "";

    if (!titulo || precoUnitario <= 0) continue;

    let avaliacao: number | undefined;
    let totalAvaliacoes: number | undefined;
    const ratingMatch = trecho.match(
      /data-testid=["']product-card::rating["'][^>]*>([\s\S]*?)<\/[^>]+>/i
    );
    if (ratingMatch?.[1]) {
      const rTxt = limparHtmlParaTexto(ratingMatch[1], 40);
      const rNum = rTxt.match(/(\d[,.]\d)/);
      const cNum = rTxt.match(/\((\d+)\)/);
      if (rNum?.[1]) {
        const rv = Number(rNum[1].replace(",", "."));
        if (Number.isFinite(rv) && rv > 0 && rv <= 5) avaliacao = Math.round(rv * 10) / 10;
      }
      if (cNum?.[1]) {
        const rc = Number(cNum[1]);
        if (Number.isFinite(rc) && rc > 0) totalAvaliacoes = Math.round(rc);
      }
    }

    resultados.push({
      titulo,
      precoUnitario,
      imagemUrl: ehImagemGenericaOuLogo(imagemUrl) ? "" : imagemUrl,
      avaliacao,
      totalAvaliacoes,
    });
  }

  return resultados;
}

/**
 * Camada 2 (100% sem IA): Consulta comparadores brasileiros (Buscapé e Zoom)
 * para recuperar foto, preço de referência e título padronizado quando o marketplace
 * bloqueia leitura direta.
 */
async function tentarFallbackComparadoresBR(referenciaTexto: string): Promise<{
  candidato: CandidatoComparador;
  matchExatoModelo: boolean;
  imagensAlternativas: string[];
} | null> {
  const consultas = montarConsultasComparador(referenciaTexto);
  if (consultas.length === 0) return null;

  const hosts = ["www.buscape.com.br", "www.zoom.com.br"];
  let melhor: { candidato: CandidatoComparador; score: number; matchExatoModelo: boolean } | null = null;
  const ranqueados: Array<{ candidato: CandidatoComparador; score: number }> = [];

  for (const consulta of consultas) {
    const resultadosHost = await Promise.all(
      hosts.map(async (host) => {
        const searchUrl = new URL(`https://${host}/search?q=${encodeURIComponent(consulta)}`);
        try {
          const { html, status } = await buscarHtmlComLimiteSeguro(searchUrl, {
            userAgent: DESKTOP_CHROME_UA,
            maxBytes: 750_000,
            timeoutMs: 6_500,
          });
          if (status >= 400 || !html) return [];
          return parseCardsComparadorHtml(html);
        } catch {
          return [];
        }
      })
    );

    const todos = resultadosHost.flat();
    for (const cand of todos) {
      const { score, matchExatoModelo } = pontuarCandidatoComparador(referenciaTexto, cand);
      if (score < 14) continue;
      ranqueados.push({ candidato: cand, score });
      if (!melhor || score > melhor.score) {
        melhor = { candidato: cand, score, matchExatoModelo };
      }
    }

    if (melhor && (melhor.matchExatoModelo || melhor.score >= 30)) {
      break;
    }
  }

  if (!melhor) return null;
  const imagensAlternativas = Array.from(
    new Set(
      ranqueados
        .sort((a, b) => b.score - a.score)
        .map((r) => r.candidato.imagemUrl)
        .filter((u) => Boolean(u) && u !== melhor!.candidato.imagemUrl)
    )
  ).slice(0, 4);

  return {
    candidato: melhor.candidato,
    matchExatoModelo: melhor.matchExatoModelo,
    imagensAlternativas,
  };
}

export async function verificarImagemPublicaAcessivel(rawImgUrl: string): Promise<string> {
  const trimmed = String(rawImgUrl || "").trim();
  if (!trimmed || ehImagemGenericaOuLogo(trimmed)) return "";
  let atual: URL;
  try {
    atual = await validarUrlPublicaMarketplace(trimmed);
  } catch {
    return "";
  }

  for (let hop = 0; hop <= 2; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3_000);
    try {
      const resp = await fetch(atual.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Range: "bytes=0-1024",
          Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
          "User-Agent": DESKTOP_CHROME_UA,
        },
      });
      if (resp.status >= 300 && resp.status < 400) {
        const loc = resp.headers.get("location");
        if (!loc || hop === 2) return "";
        const nextUrl = await validarUrlPublicaMarketplace(new URL(loc, atual).toString());
        if (
          ehImagemGenericaOuLogo(nextUrl.toString()) ||
          nextUrl.hostname.toLowerCase().endsWith(".elb.amazonaws.com")
        ) {
          return "";
        }
        atual = nextUrl;
        continue;
      }
      if (!resp.ok && resp.status !== 206) return "";
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      if (ct.startsWith("image/") || ct.includes("octet-stream")) {
        return atual.toString();
      }
      return "";
    } catch {
      return "";
    } finally {
      clearTimeout(timer);
    }
  }
  return "";
}

/**
 * Orquestrador principal de extração de produto por link (100% determinístico, sem IA).
 */
export async function extrairProdutoMarketplacePorLink(
  rawUrl: string
): Promise<ResultadoExtracaoLink> {
  const urlValidadaInicial = await validarUrlPublicaMarketplace(rawUrl);
  const urlLimpa = await desembrulharELimparUrlMarketplace(urlValidadaInicial);

  let finalUrl = urlLimpa;
  let fornecedorFinal = inferirFornecedorDeHost(finalUrl.hostname);
  const tituloSlug = inferirTituloDoSlugUrl(finalUrl);

  let titulo = "";
  let descricao = "";
  let imagemUrl = "";
  let precoUnitario = 0;
  let freteGratis = false;
  let avaliacao: number | undefined;
  let totalAvaliacoes: number | undefined;
  let usouFallbackComparador = false;

  const aplicarParciais = (dados: DadosParciaisExtracao | null) => {
    if (!dados) return;
    if (!titulo && dados.titulo && !ehTituloBloqueioOuGenerico(dados.titulo, fornecedorFinal)) {
      titulo = dados.titulo;
    }
    if (!descricao && dados.descricao && !ehTituloBloqueioOuGenerico(dados.descricao, fornecedorFinal)) {
      descricao = dados.descricao;
    }
    if (!imagemUrl && dados.imagemUrl && !ehImagemGenericaOuLogo(dados.imagemUrl)) {
      imagemUrl = dados.imagemUrl;
    }
    if (precoUnitario <= 0 && dados.precoUnitario && dados.precoUnitario > 0) {
      precoUnitario = dados.precoUnitario;
    }
    if (!freteGratis && dados.freteGratis) freteGratis = true;
    if (!avaliacao && dados.avaliacao) avaliacao = dados.avaliacao;
    if (!totalAvaliacoes && dados.totalAvaliacoes) totalAvaliacoes = dados.totalAvaliacoes;
    if (dados.canonicalUrl && !ehUrlBloqueioRedirect(dados.canonicalUrl)) {
      finalUrl = dados.canonicalUrl;
      fornecedorFinal = inferirFornecedorDeHost(finalUrl.hostname) || fornecedorFinal;
    }
  };

  // Camada 1: Adaptadores diretos dedicados por marketplace
  const hostLower = finalUrl.hostname.toLowerCase();
  if (hostLower.includes("kabum.")) {
    aplicarParciais(await extrairViaKabumCatalogo(finalUrl));
  } else if (hostLower.includes("amazon.")) {
    aplicarParciais(await extrairViaAmazonMovel(finalUrl));
  } else if (hostLower.includes("shopee.")) {
    aplicarParciais(await extrairViaShopeeMetadados(finalUrl));
  }

  // Se ainda faltou algum dado essencial e não é loja já lida com erro de bloqueio conhecido, tenta HTML estruturado
  if (!titulo || precoUnitario <= 0 || !imagemUrl) {
    if (!hostLower.includes("shopee.")) {
      aplicarParciais(await extrairViaHtmlGenerico(finalUrl, fornecedorFinal));
    }
  }

  // Camada 2: Fallback determinístico em comparadores nacionais (Buscapé & Zoom — 100% sem IA)
  if (!titulo || precoUnitario <= 0 || !imagemUrl) {
    const referenciaBusca = titulo || tituloSlug;
    if (referenciaBusca && referenciaBusca.length >= 6) {
      const comp = await tentarFallbackComparadoresBR(referenciaBusca).catch(() => null);
      if (comp?.candidato) {
        let preencheuAlgo = false;
        const c = comp.candidato;

        // Se a loja bloqueou e não temos título direto, usa o título do comparador quando o modelo bate exatamente,
        // ou preserva o título limpo do slug da loja quando o comparador trouxe uma variação próxima.
        if (!titulo) {
          titulo = comp.matchExatoModelo ? c.titulo : tituloSlug || c.titulo;
          preencheuAlgo = true;
        }
        if (precoUnitario <= 0 && c.precoUnitario > 0) {
          precoUnitario = c.precoUnitario;
          preencheuAlgo = true;
        }
        if (!imagemUrl) {
          const candidatasImg = [c.imagemUrl, ...comp.imagensAlternativas].filter(Boolean);
          for (const imgCand of candidatasImg) {
            const verified = await verificarImagemPublicaAcessivel(imgCand);
            if (verified) {
              imagemUrl = verified;
              preencheuAlgo = true;
              break;
            }
          }
        }
        if (!descricao && c.titulo) {
          descricao = `${c.titulo} — referência de mercado em comparadores nacionais.`;
        }
        if (!avaliacao && c.avaliacao) avaliacao = c.avaliacao;
        if (!totalAvaliacoes && c.totalAvaliacoes) totalAvaliacoes = c.totalAvaliacoes;

        if (preencheuAlgo) {
          usouFallbackComparador = true;
        }
      }
    }
  }

  let coletaParcial = false;
  let aviso = "";
  if (!titulo) {
    titulo = tituloSlug || `Produto em ${fornecedorFinal}`;
    coletaParcial = true;
  }
  if (precoUnitario <= 0) {
    coletaParcial = true;
    aviso =
      "A loja limitou parte da leitura automática — confira ou preencha o preço diretamente na planilha abaixo.";
  }

  const origemColeta: OrigemColetaMarketplace = usouFallbackComparador ? "fallback_web" : "direta";

  return {
    ok: true,
    parcial: coletaParcial,
    origemColeta,
    aviso: aviso || undefined,
    dados: {
      titulo,
      descricao,
      imagemUrl,
      precoUnitario,
      fornecedor: fornecedorFinal,
      link: finalUrl.toString(),
      freteGratis,
      avaliacao,
      totalAvaliacoes,
      origemColeta,
    },
  };
}
