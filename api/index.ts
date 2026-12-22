import express from "express";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import { GoogleGenAI } from "@google/genai";

const SUPABASE_URL_DEFAULT =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "https://cghlfhndoqohmrrvppjj.supabase.co";
const SUPABASE_ANON_KEY_DEFAULT =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_FWDd-D9L6tGwasm1-qyT1Q_c7T9m_6o";

const ROTULOS_UASG =
  "UASG|U\\.?A\\.?S\\.?G\\.?|Unidade\\s+Gestora|Unidade\\s+Compradora|Und\\.?\\s*Compradora|C[óo]digo\\s+(?:da\\s+)?Unidade|C[óo]d\\.?\\s*Unidade";

function ehCodigoUasgPlausivel(valor: string | null | undefined): boolean {
  const bruto = String(valor ?? "").trim();
  if (!bruto || bruto.includes("/")) return false;
  const somenteDigitos = bruto
    .replace(new RegExp(`^\\s*(?:${ROTULOS_UASG})\\s*[:\\-]?\\s*`, "i"), "")
    .replace(/[.\s]/g, "");
  return /^\d{4,6}$/.test(somenteDigitos);
}

function normalizarCodigoUasg(valor: string | null | undefined): string {
  if (!ehCodigoUasgPlausivel(valor)) return "";
  return String(valor)
    .trim()
    .replace(new RegExp(`^\\s*(?:${ROTULOS_UASG})\\s*[:\\-]?\\s*`, "i"), "")
    .replace(/[.\s]/g, "");
}

function extrairCodigoUasg(texto: string | null | undefined): string {
  const conteudo = String(texto ?? "");
  if (!conteudo) return "";
  const comRotulo = conteudo.match(
    new RegExp(`(?:${ROTULOS_UASG})\\s*(?:n[ºo°.]?\\s*)?[:\\-]?\\s*(\\d{4,6})(?!\\s*[/\\d])`, "i")
  );
  return comRotulo ? comRotulo[1] : "";
}

const PREFIXO_CIFRADO = "enc:v1:";
const ALGORITMO_CIFRA = "aes-256-gcm";
const CAMPOS_SECRETOS = ["gemini_key", "openai_key", "anthropic_key", "deepseek_key"] as const;

function derivarChaveMestra(segredo: string | undefined | null): Buffer | null {
  const bruto = String(segredo || "").trim();
  if (!bruto) return null;
  if (/^[0-9a-fA-F]{64}$/.test(bruto)) return Buffer.from(bruto, "hex");
  return createHash("sha256").update(bruto, "utf-8").digest();
}

function estaCriptografado(valor: string | undefined | null): boolean {
  return typeof valor === "string" && valor.startsWith(PREFIXO_CIFRADO);
}

function criptografarSegredo(valor: string, chaveMestra: Buffer | null): string {
  if (!chaveMestra || !valor || estaCriptografado(valor)) return valor;
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITMO_CIFRA, chaveMestra, iv);
  const cifrado = Buffer.concat([cipher.update(valor, "utf-8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIXO_CIFRADO}${iv.toString("base64")}:${tag.toString("base64")}:${cifrado.toString("base64")}`;
}

function descriptografarSegredo(valor: string, chaveMestra: Buffer | null): string {
  if (!valor || !estaCriptografado(valor)) return valor || "";
  if (!chaveMestra) return "";
  try {
    const partes = valor.slice(PREFIXO_CIFRADO.length).split(":");
    if (partes.length !== 3) return "";
    const [ivB64, tagB64, cifradoB64] = partes;
    const decipher = createDecipheriv(ALGORITMO_CIFRA, chaveMestra, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(cifradoB64, "base64")), decipher.final()]).toString("utf-8");
  } catch {
    return "";
  }
}

function mascararSegredo(valor: string | undefined | null): string {
  const bruto = String(valor || "");
  if (!bruto) return "";
  if (bruto.length <= 4) return "••••";
  return `${"•".repeat(Math.min(12, bruto.length - 4))}${bruto.slice(-4)}`;
}

function criptografarConfiguracao<T extends Record<string, any>>(config: T, chaveMestra: Buffer | null): T {
  if (!chaveMestra) return config;
  const saida: Record<string, any> = { ...config };
  for (const campo of CAMPOS_SECRETOS) {
    if (typeof saida[campo] === "string" && saida[campo]) {
      saida[campo] = criptografarSegredo(saida[campo], chaveMestra);
    }
  }
  return saida as T;
}

function descriptografarConfiguracao<T extends Record<string, any>>(config: T, chaveMestra: Buffer | null): T {
  const saida: Record<string, any> = { ...config };
  for (const campo of CAMPOS_SECRETOS) {
    if (typeof saida[campo] === "string" && saida[campo]) {
      saida[campo] = descriptografarSegredo(saida[campo], chaveMestra);
    }
  }
  return saida as T;
}

interface ServerAiConfig {
  provider: string;
  apiKey: string;
  candidateKeys?: string[];
  model: string;
}

interface CachedModels {
  models: string[];
  timestamp: number;
}

const modelDiscoveryCache = new Map<string, CachedModels>();
const MODEL_CACHE_TTL_MS = 10 * 60_000;

const userConfigCache = new Map<string, Record<string, string>>();
const lastVerifiedProviderKey = new Map<string, string>();

interface UploadSession {
  name: string;
  type: string;
  chunks: Map<number, string>;
  totalChunks: number;
  createdAt: number;
}
const chunkUploads = new Map<string, UploadSession>();
const CHUNK_UPLOAD_TTL_MS = 30 * 60_000;

function pruneExpiredChunkUploads(): void {
  const now = Date.now();
  for (const [id, session] of chunkUploads.entries()) {
    if (now - session.createdAt > CHUNK_UPLOAD_TTL_MS) {
      chunkUploads.delete(id);
    }
  }
}

const DEFAULT_DOCUMENT_CHAR_BUDGET = Number(process.env.MAX_DOCUMENT_CHARS || 220_000);
const PROGRESSIVE_COMPACTION_TIERS = [110_000, 55_000, 28_000] as const;
const MAX_INLINE_BINARY_BYTES = 15 * 1024 * 1024;
const FILES_API_THRESHOLD_BYTES = 4 * 1024 * 1024;

type NodePdfExtractor = (buffer: Buffer) => Promise<{ text: string; numpages: number }>;
let nodePdfExtractorPromise: Promise<NodePdfExtractor | null> | null = null;

async function loadNodePdfExtractor(): Promise<NodePdfExtractor | null> {
  if (!nodePdfExtractorPromise) {
    nodePdfExtractorPromise = import("unpdf")
      .then((mod: any) => {
        const { extractText, getDocumentProxy } = mod;
        if (typeof extractText !== "function" || typeof getDocumentProxy !== "function") {
          throw new Error("unpdf não expõe extractText/getDocumentProxy");
        }
        const extractor: NodePdfExtractor = async (buffer: Buffer) => {
          const doc = await getDocumentProxy(new Uint8Array(buffer));
          try {
            const { text, totalPages } = await extractText(doc, { mergePages: true });
            return {
              text: String(text || "").trim(),
              numpages: Number(totalPages) || 0,
            };
          } finally {
            try {
              if (typeof doc?.destroy === "function") await doc.destroy();
            } catch {
              // ignore cleanup failure
            }
          }
        };
        return extractor;
      })
      .catch((err: any) => {
        console.warn("[unpdf] Falha ao carregar extrator de PDF no servidor:", err?.message || err);
        return null;
      });
  }
  return nodePdfExtractorPromise;
}

async function extractPdfTextFromBuffer(buffer: Buffer): Promise<{ text: string; numpages: number } | null> {
  const extractor = await loadNodePdfExtractor();
  if (!extractor) return null;
  try {
    return await extractor(buffer);
  } catch (err: any) {
    console.warn("[unpdf] Falha ao extrair texto de PDF:", err?.message || err);
    return null;
  }
}

const SINAIS_RELEVANCIA_EDITAL = [
  /\bitem\s*n?[ºo°]?\s*\d+/gi,
  /\blote\s*n?[ºo°]?\s*\d+/gi,
  /\bquantidade\b/gi,
  /\bunidade(?:\s+de\s+medida)?\b/gi,
  /\bvalor\s+(?:unit[áa]rio|total|estimado|m[áa]ximo|global|mensal|di[áa]ri[oa])\b/gi,
  /\bplanilha(?:\s+de\s+custos|\s+or[çc]ament[áa]ria)?\b/gi,
  /r\$\s*\d/gi,
  /termo\s+de\s+refer[êe]ncia/gi,
  /\bestudo\s+t[ée]cnico\s+preliminar\b|\betp\b/gi,
  /\bminuta\s+(?:de|do)\s+contrato\b/gi,
  /\banexo\s+[ivx\d]+\b/gi,
  /\bespecifica[çc][õo]es?\s+t[ée]cnicas?\b/gi,
  /\bdescri[çc][ãa]o\s+do\s+objeto\b/gi,
  /\bhabilita[çc][ãa]o\b/gi,
  /\bqualifica[çc][ãa]o\s+(?:t[ée]cnica|econ[ôo]mic)/gi,
  /\batestado\b/gi,
  /\bprazo\s+de\s+(?:entrega|execu[çc][ãa]o|pagamento|substitui[çc][ãa]o|atendimento)\b/gi,
  /\bamostra\b|\bprova\s+de\s+conceito\b|\bpoc\b/gi,
  /\bgarantia\b/gi,
  /\bcarta\s+de\s+solidariedade\b/gi,
  /\buasg\b/gi,
  /\b(?:km|quilometragem|quil[ôo]metro(?:s)?\s+rodado|km\s+excedente|km\s+livre)\b/gi,
  /\bfranquia\b/gi,
  /\bdi[áa]ria(?:s)?\b/gi,
  /\bcombust[íi]vel\b|\babastecimento\b/gi,
  /\bmotorista\b|\bcondutor\b/gi,
  /\bseguro\b|\bsinistro\b|\bped[áa]gio\b|\bipva\b|\blicenciamento\b/gi,
  /\bmanuten[çc][ãa]o\s+(?:preventiva|corretiva)?\b|\brevis[ãa]o\b|\brastreamento\b|\btelemetria\b/gi,
  /\bsubstitui[çc][ãa]o\s+(?:do\s+ve[íi]culo|imediata|em\s+caso)\b|\bano\s+de\s+fabrica[çc][ãa]o\b/gi,
  /\bimr\b|\binstrumento\s+de\s+medi[çc][ãa]o\b|\bans\b|\bsla\b|\bn[íi]vel\s+de\s+servi[çc]o\b/gi,
  /\bglosa(?:s)?\b|\bdesconto\s+na\s+fatura\b/gi,
  /\bbdi\b|\bencargos\s+sociais\b|\bcct\b|\bconven[çc][ãa]o\s+coletiva\b/gi,
  /\bposto(?:s)?\s+de\s+trabalho\b|\bescala\b|\bjornada\b|\buniforme\b|\binsumo(?:s)?\b/gi,
  /\bsinapi\b|\bsicro\b|\bcronograma\s+f[íi]sico\b|\bmedi[çc][ãa]o\b|\bart\b|\brrt\b|\bacervo\s+t[ée]cnico\b/gi,
  /\buptime\b|\bdisponibilidade\b|\bchamado\b|\bsuporte\b|\blicen[çc]a\b|\blgpd\b|\bimplanta[çc][ãa]o\b/gi,
  /\bvig[êe]ncia\b|\bprorroga[çc][ãa]o\b|\breajuste\b|\brepactua[çc][ãa]o\b|\bipca\b|\bigp-?m\b|\binpc\b/gi,
  /\bmulta(?:s)?\b|\bpenalidade(?:s)?\b|\bsan[çc][õo]es?\b/gi,
  /\bsubcontrata[çc][ãa]o\b|\bcons[óo]rcio\b|\bata\s+de\s+registro\b|\bades[ãa]o\b|\bcarona\b/gi,
  /\bobriga[çc][õo]es\s+da\s+contratada\b|\bobriga[çc][õo]es\s+do\s+contratante\b/gi,
  /\bpagamento\b|\bfaturamento\b|\bcrit[ée]rio\s+de\s+julgamento\b|\bmodo\s+de\s+disputa\b/gi,
  /\bvistoria\b|\bvisita\s+t[ée]cnica\b|\bvalidade\s+m[íi]nima\b|\bpedido\s+m[íi]nimo\b|\banvisa\b|\binmetro\b/gi,
];

function cleanExtractedDocumentText(rawText: string): string {
  const normalized = String(rawText || "")
    .replace(/\u0000/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\f/g, "\n");

  const rawLines = normalized.split("\n").map((line) =>
    line
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\.{5,}/g, " ... ")
      .replace(/_{6,}/g, " ___ ")
      .replace(/-{8,}/g, " --- ")
      .trim()
  );

  const lineFreq = new Map<string, number>();
  for (const line of rawLines) {
    if (line.length >= 10 && line.length <= 140) {
      lineFreq.set(line, (lineFreq.get(line) || 0) + 1);
    }
  }

  const seenRepeated = new Set<string>();
  const keptLines: string[] = [];

  for (const line of rawLines) {
    if (!line) {
      if (keptLines.length > 0 && keptLines[keptLines.length - 1] !== "") {
        keptLines.push("");
      }
      continue;
    }

    if (/^(?:p[áa]gina|p[áa]g\.?|fls?\.?)\s*\d+(?:\s*(?:de|\/)\s*\d+)?$/i.test(line)) {
      continue;
    }

    const freq = lineFreq.get(line) || 0;
    const looksLikeItemRow = /^(?:item|lote|\d{1,4}[\s.)\-–])/i.test(line);
    if (freq >= 5 && !looksLikeItemRow) {
      if (seenRepeated.has(line)) continue;
      seenRepeated.add(line);
    }

    keptLines.push(line);
  }

  return keptLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function scoreEditalChunk(chunk: string): number {
  let score = 0;
  for (const pattern of SINAIS_RELEVANCIA_EDITAL) {
    const matches = chunk.match(pattern);
    if (matches) score += matches.length;
  }
  return score;
}

function compactTextForTokenBudget(
  text: string,
  maxChars: number,
  label = "Documento"
): { text: string; compacted: boolean; originalChars: number; finalChars: number } {
  const originalChars = String(text || "").length;
  const cleaned = cleanExtractedDocumentText(text);
  const safeMax = Math.max(4_000, Math.floor(maxChars));

  if (cleaned.length <= safeMax) {
    return {
      text: cleaned,
      compacted: cleaned.length < originalChars,
      originalChars,
      finalChars: cleaned.length,
    };
  }

  const chunkSize = Math.min(6_000, Math.max(1_500, Math.floor(safeMax / 12)));
  const chunks: string[] = [];
  for (let i = 0; i < cleaned.length; i += chunkSize) {
    chunks.push(cleaned.slice(i, i + chunkSize));
  }

  const budgetChunks = Math.max(3, Math.floor(safeMax / chunkSize));
  const headCount = Math.min(chunks.length, Math.max(1, Math.floor(budgetChunks * 0.35)));
  const tailCount = Math.min(chunks.length - headCount, Math.max(1, Math.floor(budgetChunks * 0.15)));

  const selected = new Set<number>();
  for (let i = 0; i < headCount; i++) selected.add(i);
  for (let i = chunks.length - tailCount; i < chunks.length; i++) selected.add(i);

  const candidates = chunks
    .map((chunk, idx) => ({ idx, score: scoreEditalChunk(chunk) }))
    .filter((c) => !selected.has(c.idx))
    .sort((a, b) => b.score - a.score || a.idx - b.idx);

  for (const cand of candidates) {
    if (selected.size >= budgetChunks) break;
    if (cand.score > 0) selected.add(cand.idx);
  }

  if (selected.size < budgetChunks) {
    const remaining = candidates.filter((c) => !selected.has(c.idx)).sort((a, b) => a.idx - b.idx);
    const needed = budgetChunks - selected.size;
    if (remaining.length > 0 && needed > 0) {
      const step = Math.max(1, Math.floor(remaining.length / needed));
      for (let i = 0; i < remaining.length && selected.size < budgetChunks; i += step) {
        selected.add(remaining[i].idx);
      }
    }
  }

  const ordered = Array.from(selected).sort((a, b) => a - b);
  let output = "";
  let prev = -1;
  for (const idx of ordered) {
    if (prev >= 0 && idx > prev + 1) {
      output += "\n\n[... trecho intermediário omitido para respeitar o limite de tokens ...]\n\n";
    }
    output += chunks[idx];
    prev = idx;
  }

  if (output.length > safeMax + 600) {
    output =
      output.slice(0, Math.floor(safeMax * 0.8)) +
      "\n\n[... conteúdo resumido para respeitar o limite de tokens ...]\n\n" +
      output.slice(-Math.floor(safeMax * 0.18));
  }

  console.log(
    `[Token Budget] ${label}: ${originalChars} -> ${output.length} chars (teto ${safeMax}, ${ordered.length}/${chunks.length} blocos).`
  );

  return {
    text: output,
    compacted: true,
    originalChars,
    finalChars: output.length,
  };
}

function isTokenLimitError(err: any): boolean {
  const msg = String(err?.message || err || "").toLowerCase();
  if (!msg) return false;
  if (msg.includes("limit: 0") || msg.includes("limit '0'") || msg.includes('limit: "0"')) {
    return false;
  }
  return (
    msg.includes("input token") ||
    msg.includes("token count") ||
    msg.includes("tokens per minute") ||
    msg.includes("inputtokenspermodelperminute") ||
    msg.includes("inputtokensperminute") ||
    msg.includes("tokensperminute") ||
    msg.includes("generatecontentinputtokens") ||
    msg.includes("exceeds the maximum number of tokens") ||
    msg.includes("maximum context length") ||
    msg.includes("context_length_exceeded") ||
    msg.includes("request payload size exceeds") ||
    msg.includes("payload size exceeds") ||
    msg.includes("prompt is too long") ||
    msg.includes("too many tokens") ||
    msg.includes("token limit") ||
    msg.includes("max_tokens")
  );
}

function compactGeminiContentsForBudget(
  formattedContents: Array<{ role: string; parts: any[] }>,
  targetTotalChars: number
): { contents: Array<{ role: string; parts: any[] }>; didCompact: boolean; totalCharsAfter: number } {
  const textEntries: Array<{ msgIdx: number; partIdx: number; len: number; isPromptTail: boolean }> = [];
  let totalChars = 0;

  formattedContents.forEach((msg, msgIdx) => {
    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    parts.forEach((p, partIdx) => {
      if (typeof p?.text === "string" && p.text.length > 0) {
        totalChars += p.text.length;
        const isLastShortPrompt =
          msgIdx === formattedContents.length - 1 && partIdx === parts.length - 1 && p.text.length < 12_000;
        textEntries.push({ msgIdx, partIdx, len: p.text.length, isPromptTail: isLastShortPrompt });
      }
    });
  });

  if (totalChars <= targetTotalChars) {
    return { contents: formattedContents, didCompact: false, totalCharsAfter: totalChars };
  }

  const fixedChars = textEntries.filter((e) => e.isPromptTail).reduce((acc, e) => acc + e.len, 0);
  const compactable = textEntries.filter((e) => !e.isPromptTail);
  const compactableTotal = compactable.reduce((acc, e) => acc + e.len, 0);

  if (compactable.length === 0 || compactableTotal <= 6_000) {
    const fallbackBudget = Math.max(8_000, Math.floor(targetTotalChars / Math.max(1, textEntries.length)));
    let didCompact = false;
    let totalAfter = 0;
    const cloned = formattedContents.map((msg) => ({
      ...msg,
      parts: (msg.parts || []).map((p) => {
        if (typeof p?.text === "string" && p.text.length > fallbackBudget) {
          const res = compactTextForTokenBudget(p.text, fallbackBudget, "Prompt/Conteúdo");
          didCompact = didCompact || res.finalChars < p.text.length;
          totalAfter += res.text.length;
          return { ...p, text: res.text };
        }
        if (typeof p?.text === "string") totalAfter += p.text.length;
        return p;
      }),
    }));
    return { contents: cloned, didCompact, totalCharsAfter: totalAfter };
  }

  const availableForCompactable = Math.max(8_000, targetTotalChars - fixedChars);
  let didCompact = false;
  let totalAfter = 0;

  const cloned = formattedContents.map((msg, msgIdx) => ({
    ...msg,
    parts: (msg.parts || []).map((p, partIdx) => {
      if (typeof p?.text !== "string") return p;
      const entry = textEntries.find((e) => e.msgIdx === msgIdx && e.partIdx === partIdx);
      if (!entry || entry.isPromptTail) {
        totalAfter += p.text.length;
        return p;
      }
      const share = Math.max(
        4_000,
        Math.floor((entry.len / Math.max(1, compactableTotal)) * availableForCompactable)
      );
      if (p.text.length <= share) {
        totalAfter += p.text.length;
        return p;
      }
      const res = compactTextForTokenBudget(p.text, share, `Parte ${partIdx + 1}`);
      if (res.text.length < p.text.length) didCompact = true;
      totalAfter += res.text.length;
      return { ...p, text: res.text };
    }),
  }));

  return { contents: cloned, didCompact, totalCharsAfter: totalAfter };
}

function getUserIdFromJwt(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const json = Buffer.from(payload.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf-8");
    const sub = JSON.parse(json)?.sub;
    return typeof sub === "string" && sub.length > 0 ? sub : null;
  } catch {
    return null;
  }
}

function normalizeServerGeminiModel(model?: string | null): string {
  const clean = (model || "").trim().toLowerCase();
  if (
    !clean ||
    clean.startsWith("gemini-1.") ||
    clean.startsWith("gemini-2.0") ||
    clean.startsWith("gemini-2.5") ||
    clean === "gemini-flash-latest" ||
    clean === "gemini-flash-lite-latest" ||
    clean === "gemini-pro" ||
    clean === "gemini-pro-latest"
  ) {
    return "gemini-3.5-flash-lite";
  }
  return clean;
}

function normalizeModelForRemoteEdge(provider: string, model?: string | null): string {
  if (provider !== "gemini") return model || "";
  const clean = (model || "").trim().toLowerCase();
  if (clean.includes("pro")) return "gemini-3.1-pro-preview";
  return "gemini-3.1-flash-lite";
}

function scoreGeminiModel(name: string): number {
  const n = name.toLowerCase();
  if (
    n.includes("embedding") ||
    n.includes("aqa") ||
    n.includes("imagen") ||
    n.includes("veo") ||
    n.includes("tts") ||
    n.includes("image") ||
    n.includes("audio") ||
    n.includes("robotics") ||
    n.includes("computer-use") ||
    n.includes("gemma") ||
    n.startsWith("gemini-1.") ||
    n === "gemini-2.5-flash-lite" ||
    n.startsWith("gemini-2.5-flash-lite-") ||
    n === "gemini-flash-latest" ||
    n === "gemini-flash-lite-latest" ||
    n === "gemini-pro-latest" ||
    n.includes("-001") ||
    n.includes("exp") ||
    n.includes("thinking")
  ) {
    return -1;
  }
  if (n === "gemini-3.5-flash-lite") return 200;
  if (n === "gemini-3.5-flash") return 195;
  if (n === "gemini-3.1-flash-lite") return 192;
  if (n === "gemini-3.1-flash-lite-preview") return 190;
  if (n === "gemini-3-flash-preview" || n === "gemini-3-flash") return 188;
  if (n === "gemini-3.8-flash-lite") return 186;
  if (n === "gemini-3.8-flash") return 185;
  if (n === "gemini-4-hydrogen") return 182;
  if (n.startsWith("gemini-3") && n.includes("flash-lite")) return 178;
  if (n.startsWith("gemini-3") && n.includes("flash")) return 175;
  if (n === "gemini-2.5-flash") return 140;
  if (n === "gemini-2.0-flash") return 130;
  if (n === "gemini-2.0-flash-lite") return 125;
  if (n.includes("flash-lite")) return 120;
  if (n.includes("flash")) return 115;
  if (n === "gemini-3.5-pro" || n === "gemini-3.1-pro-preview" || n === "gemini-4-neon") return 105;
  if (n.includes("pro")) return 95;
  return 10;
}

async function discoverServerGeminiModels(apiKey: string): Promise<string[] | null> {
  const cleanKey = (apiKey || "").trim();
  if (!cleanKey || estaCriptografado(cleanKey)) return null;

  const cached = modelDiscoveryCache.get(cleanKey);
  if (cached && Date.now() - cached.timestamp < MODEL_CACHE_TTL_MS) {
    return cached.models;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7_000);
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=200`,
      { signal: controller.signal }
    );
    clearTimeout(timer);
    if (!resp.ok) return null;

    const data = await resp.json();
    const rawModels: string[] = (data?.models || [])
      .filter(
        (m: any) =>
          Array.isArray(m?.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent")
      )
      .map((m: any) => String(m?.name || "").replace(/^models\//, ""))
      .filter((m: string) => Boolean(m) && scoreGeminiModel(m) > 0)
      .sort((a: string, b: string) => scoreGeminiModel(b) - scoreGeminiModel(a) || b.localeCompare(a));

    if (rawModels.length === 0) return null;
    modelDiscoveryCache.set(cleanKey, { models: rawModels, timestamp: Date.now() });
    return rawModels;
  } catch {
    return null;
  }
}

function chooseServerGeminiChain(preferredModel: string, discovered: string[] | null): string[] {
  const normPreferred = normalizeServerGeminiModel(preferredModel);
  const defaults = [
    normPreferred,
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-3-flash-preview",
    "gemini-3.8-flash",
    "gemini-4-hydrogen",
  ];

  if (!discovered || discovered.length === 0) {
    return Array.from(new Set(defaults)).slice(0, 8);
  }

  const chain: string[] = [];
  if (normPreferred && discovered.includes(normPreferred)) {
    chain.push(normPreferred);
  }
  for (const m of discovered) {
    if (chain.length >= 8) break;
    if (!chain.includes(m)) chain.push(m);
  }
  if (!chain.includes("gemini-3.5-flash-lite")) {
    chain.unshift("gemini-3.5-flash-lite");
  }
  for (const d of defaults) {
    if (chain.length >= 8) break;
    if (!chain.includes(d)) chain.push(d);
  }
  return chain.slice(0, 8);
}

function cleanAndParseJsonServer(text: string): any {
  if (!text) return {};
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```[a-zA-Z]*\n?/, "").replace(/\n?```$/, "").trim();

  const firstBrace = cleaned.search(/[\{\[]/);
  const lastBrace = Math.max(cleaned.lastIndexOf("}"), cleaned.lastIndexOf("]"));
  if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
    cleaned = cleaned.substring(firstBrace, lastBrace + 1);
  }

  try {
    return JSON.parse(cleaned);
  } catch {
    try {
      const fixedJson = cleaned
        .replace(/,\s*([\}\]])/g, "$1")
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, (match) => {
          if (match === "\n") return "\\n";
          if (match === "\r") return "\\r";
          if (match === "\t") return "\\t";
          return "";
        });
      return JSON.parse(fixedJson);
    } catch {
      return {};
    }
  }
}

function sanitizeServerAiText(text: string): string {
  if (!text) return "";
  return text
    .replace(/\$\$(.*?)\$\$/gs, (_, f) => f)
    .replace(/\$(.*?)\$/g, (_, f) => f)
    .replace(/\\text\{([^}]*)\}/g, "$1")
    .replace(/\\times/g, "x")
    .replace(/\\cdot/g, "x")
    .replace(/\\rightarrow/g, "→")
    .replace(/\\leftarrow/g, "←")
    .replace(/\\Rightarrow/g, "=>")
    .replace(/\\approx/g, "≈")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\\neq/g, "≠");
}

function resolveUploadAttachment(file: any): any {
  if (!file || typeof file !== "object") return file;
  if (file.uploadId && chunkUploads.has(file.uploadId)) {
    const session = chunkUploads.get(file.uploadId)!;
    const ordered: string[] = [];
    for (let i = 0; i < session.totalChunks; i++) {
      ordered.push(session.chunks.get(i) || "");
    }
    return {
      ...file,
      name: file.name || session.name,
      type: file.type || session.type,
      base64: ordered.join(""),
    };
  }
  return file;
}

interface PreparedAttachmentPart {
  part: any;
  binaryBuffer?: Buffer;
  mimeType?: string;
  fileName?: string;
  isScannedBinary?: boolean;
}

const UNSUPPORTED_BINARY_EXTS = [
  ".zip", ".rar", ".7z", ".tar", ".gz", ".dwg", ".dxf", ".exe", ".bin",
  ".xls", ".xlsx", ".xlsm", ".ods", ".doc", ".docx", ".odt", ".ppt", ".pptx", ".p7s",
];

function detectarFormatoBinarioBuffer(
  buffer: Buffer
): "pdf" | "zip_office" | "rar" | "7z" | "ole_office" | "html" | "image_png" | "image_jpeg" | "image_webp" | "unknown" {
  if (!buffer || buffer.length < 4) return "unknown";
  const head = buffer.subarray(0, Math.min(buffer.length, 512));
  const ascii = head.toString("latin1");
  const trimmedLower = ascii.trimStart().toLowerCase();

  if (ascii.includes("%PDF-")) return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07)) {
    return "zip_office";
  }
  if (head[0] === 0x52 && head[1] === 0x61 && head[2] === 0x72 && head[3] === 0x21) return "rar";
  if (head[0] === 0x37 && head[1] === 0x7a && head[2] === 0xbc && head[3] === 0xaf) return "7z";
  if (head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0) return "ole_office";
  if (trimmedLower.startsWith("<!doctype html") || trimmedLower.startsWith("<html")) return "html";
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) return "image_png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image_jpeg";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image_webp";
  return "unknown";
}

function parseNumeroControlePncpServer(
  numeroOuUrl: string
): { cnpj: string; ano: string; sequencial: string } | null {
  const bruto = String(numeroOuUrl || "").trim();
  if (!bruto) return null;
  let texto = bruto;
  try {
    texto = decodeURIComponent(texto);
  } catch {
    // mantém original
  }
  texto = texto.replace(/(\d{2})\.(\d{3})\.(\d{3})\/(\d{4})-(\d{2})/g, "$1$2$3$4$5");
  const mControle = texto.match(/(\d{14})-\d+-(\d+)[/-](\d{4})/);
  if (mControle) {
    return { cnpj: mControle[1], sequencial: String(parseInt(mControle[2], 10)), ano: mControle[3] };
  }
  const mUrl =
    texto.match(/pncp\.gov\.br\/(?:app\/)?(?:editais|compras)\/(\d{14})\/(\d{4})\/(\d{1,8})/i) ||
    texto.match(/orgaos\/(\d{14})\/compras\/(\d{4})\/(\d{1,8})/i);
  if (mUrl) {
    return { cnpj: mUrl[1], ano: mUrl[2], sequencial: String(parseInt(mUrl[3], 10)) };
  }
  const mBarra = texto.match(/\b(\d{14})\/(\d{4})\/(\d{1,8})\b/);
  if (mBarra) {
    return { cnpj: mBarra[1], ano: mBarra[2], sequencial: String(parseInt(mBarra[3], 10)) };
  }
  return null;
}

async function fetchPncpJsonServer(url: string, timeoutMs = 12_000): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "Horasis-PNCP-Server/1.0" },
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

async function buscarPacotePncpNoServidor(
  alvo: { cnpj: string; ano: string; sequencial: string },
  options: { baixarArquivos: boolean }
): Promise<{
  numeroControle: string;
  linkPNCP: string;
  detalhe: any | null;
  itens: any[];
  textoOficial: string;
  arquivosBaixados: Array<{ name: string; type: string; base64: string }>;
}> {
  const seqNum = Number(alvo.sequencial);
  const seqPadded = String(seqNum).padStart(6, "0");
  const numeroControle = `${alvo.cnpj}-1-${seqPadded}/${alvo.ano}`;
  const linkPNCP = `https://pncp.gov.br/app/editais/${alvo.cnpj}/${alvo.ano}/${seqPadded}`;
  const baseUrl = `https://pncp.gov.br/api/pncp/v1/orgaos/${alvo.cnpj}/compras/${alvo.ano}/${seqNum}`;

  const [detalhe, itensRaw, arquivosRaw] = await Promise.all([
    fetchPncpJsonServer(baseUrl, 12_000),
    fetchPncpJsonServer(`${baseUrl}/itens?pagina=1&tamanhoPagina=500`, 14_000),
    options.baixarArquivos ? fetchPncpJsonServer(`${baseUrl}/arquivos`, 12_000) : Promise.resolve(null),
  ]);

  const itens = Array.isArray(itensRaw) ? itensRaw : Array.isArray(itensRaw?.data) ? itensRaw.data : [];
  const linhas: string[] = [
    `DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP (${numeroControle}):`,
    `Link Oficial PNCP: ${linkPNCP}`,
  ];

  if (detalhe) {
    const orgao = detalhe.orgaoEntidade?.razaoSocial || detalhe.orgaoEntidade?.nomeRazaoSocial;
    if (orgao) linhas.push(`Órgão Comprador: ${orgao} (CNPJ: ${alvo.cnpj})`);
    if (detalhe.unidadeOrgao?.codigoUnidade) {
      linhas.push(`Unidade Compradora / UASG: ${detalhe.unidadeOrgao.codigoUnidade} - ${detalhe.unidadeOrgao.nomeUnidade || ""}`);
    }
    if (detalhe.modalidadeNome) linhas.push(`Modalidade: ${detalhe.modalidadeNome}`);
    if (detalhe.numeroCompra || detalhe.processo) {
      linhas.push(`Número / Processo: ${detalhe.numeroCompra || detalhe.processo}/${detalhe.anoCompra || alvo.ano}`);
    }
    if (detalhe.objetoCompra) linhas.push(`Objeto Oficial: ${detalhe.objetoCompra}`);
    if (typeof detalhe.valorTotalEstimado === "number" && detalhe.valorTotalEstimado > 0) {
      linhas.push(
        `Valor Total Estimado Oficial: R$ ${detalhe.valorTotalEstimado.toLocaleString("pt-BR", {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })}`
      );
    }
    if (detalhe.dataEncerramentoProposta) {
      linhas.push(
        `Data de Encerramento das Propostas / Início da Disputa (PNCP): ${new Date(detalhe.dataEncerramentoProposta).toLocaleString("pt-BR")}`
      );
    }
    if (detalhe.dataAberturaProposta) {
      linhas.push(
        `Data de Abertura do Recebimento de Propostas (PNCP): ${new Date(detalhe.dataAberturaProposta).toLocaleString("pt-BR")}`
      );
    }
  }

  if (itens.length > 0) {
    linhas.push("");
    linhas.push(`RELAÇÃO OFICIAL DE ITENS PUBLICADOS NO PNCP (${itens.length} itens):`);
    for (let i = 0; i < Math.min(itens.length, 250); i++) {
      const it = itens[i];
      const num = it.numeroItem ?? i + 1;
      const desc = it.descricao || it.materialOuServicoNome || "Item da contratação";
      const qtd = it.quantidade ?? 1;
      const und = it.unidadeMedida || "Unidade";
      const vUnit =
        typeof it.valorUnitarioEstimado === "number"
          ? `R$ ${it.valorUnitarioEstimado.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
          : "Não informado no PNCP";
      linhas.push(`- Item ${num}: ${desc} | Quantidade: ${qtd} ${und} | Valor Unitário Estimado: ${vUnit}`);
    }
  }

  const arquivosBaixados: Array<{ name: string; type: string; base64: string }> = [];
  if (options.baixarArquivos) {
    const lista = Array.isArray(arquivosRaw) ? arquivosRaw : Array.isArray(arquivosRaw?.data) ? arquivosRaw.data : [];
    const candidatos = lista
      .map((doc: any, idx: number) => {
        const seqDoc = Number(doc?.sequencialDocumento) || idx + 1;
        const titulo = String(doc?.titulo || doc?.nomeArquivo || `Documento_${seqDoc}`).trim();
        const tipo = String(doc?.tipoDocumentoNome || doc?.tipoDocumentoDescricao || "").trim();
        const uri = doc?.uri || doc?.url || `${baseUrl}/arquivos/${seqDoc}`;
        const lower = `${titulo} ${tipo}`.toLowerCase();
        let score = 0;
        if (/\bedital\b|aviso de (?:contrata|dispensa|licita)/.test(lower)) score += 100;
        else if (/termo de refer[eê]n|\btr\b|projeto b[aá]sico|estudo t[eé]cnico/.test(lower)) score += 70;
        else if (/anexo/.test(lower)) score += 20;
        if (/\.pdf\b/.test(lower)) score += 10;
        if (/\.(zip|rar|7z|xls|xlsx|doc|docx|odt|ods|png|jpg|jpeg)\b/.test(lower)) score -= 200;
        if (/ata\b|resultado|homologa|adjudica/.test(lower)) score -= 100;
        return { titulo, uri, score };
      })
      .filter((c: any) => c.score > 0 && /^https:\/\/pncp\.gov\.br\//.test(c.uri))
      .sort((a: any, b: any) => b.score - a.score)
      .slice(0, 2);

    await Promise.all(
      candidatos.map(async (arq: any) => {
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20_000);
          const upstream = await fetch(arq.uri, {
            headers: { "User-Agent": "Horasis-PNCP-Server/1.0" },
            signal: controller.signal,
          });
          clearTimeout(timer);
          if (!upstream.ok) return;
          const buf = Buffer.from(await upstream.arrayBuffer());
          if (buf.length === 0 || buf.length > 25 * 1024 * 1024) return;
          const formato = detectarFormatoBinarioBuffer(buf);
          if (formato === "zip_office" || formato === "rar" || formato === "7z" || formato === "ole_office" || formato === "html") {
            console.warn(`[PNCP Server] Ignorando anexo não-PDF (${formato}): ${arq.titulo}`);
            return;
          }
          const ct = (upstream.headers.get("content-type") || "").toLowerCase();
          const nome = /\.\w{2,5}$/.test(arq.titulo) ? arq.titulo : `${arq.titulo}.pdf`;
          arquivosBaixados.push({
            name: nome,
            type: formato === "pdf" ? "application/pdf" : ct.includes("text") ? "text/plain" : "application/pdf",
            base64: buf.toString("base64"),
          });
        } catch {
          // ignora falha individual de download
        }
      })
    );
  }

  return {
    numeroControle,
    linkPNCP,
    detalhe,
    itens,
    textoOficial: detalhe || itens.length > 0 ? linhas.join("\n") : "",
    arquivosBaixados,
  };
}

async function fileAttachmentToPartAsync(
  rawFile: any,
  maxCharsPerDoc = DEFAULT_DOCUMENT_CHAR_BUDGET
): Promise<PreparedAttachmentPart | null> {
  pruneExpiredChunkUploads();
  const file = resolveUploadAttachment(rawFile);
  if (!file) return null;
  const rawB64 = file.base64 || file.fileBase64 || file.data || "";
  if (!rawB64 || typeof rawB64 !== "string") return null;

  const cleanB64 = rawB64.replace(/^data:[^;]+;base64,/, "").trim();
  if (!cleanB64) return null;

  const originalName = String(file.name || file.fileName || "Documento");
  const fname = originalName.toLowerCase();

  if (UNSUPPORTED_BINARY_EXTS.some((ext) => fname.endsWith(ext))) {
    return {
      part: {
        text: `\n[Anexo "${originalName}" ignorado automaticamente por ser arquivo compactado/binário não legível diretamente.]\n`,
      },
      fileName: originalName,
    };
  }

  let mtype = String(file.type || file.fileType || file.mimeType || "").trim();
  if (!mtype || mtype === "application/octet-stream" || mtype === "binary/octet-stream") {
    if (fname.endsWith(".pdf")) mtype = "application/pdf";
    else if (fname.endsWith(".txt") || fname.endsWith(".md") || fname.endsWith(".csv")) mtype = "text/plain";
    else if (fname.endsWith(".json")) mtype = "application/json";
    else if (fname.endsWith(".xml")) mtype = "application/xml";
    else if (fname.endsWith(".png")) mtype = "image/png";
    else if (fname.endsWith(".jpg") || fname.endsWith(".jpeg")) mtype = "image/jpeg";
    else if (fname.endsWith(".webp")) mtype = "image/webp";
    else mtype = "application/pdf";
  }

  if (
    mtype.startsWith("text/") ||
    mtype === "application/json" ||
    mtype === "application/xml" ||
    fname.endsWith(".txt") ||
    fname.endsWith(".md") ||
    fname.endsWith(".csv")
  ) {
    try {
      const decoded = Buffer.from(cleanB64, "base64").toString("utf-8");
      if (decoded.trim()) {
        const compacted = compactTextForTokenBudget(decoded, maxCharsPerDoc, originalName);
        return {
          part: {
            text: `\n\n--- INÍCIO DO ANEXO (${originalName}) ---\n${compacted.text}\n--- FIM DO ANEXO (${originalName}) ---\n\n`,
          },
          fileName: originalName,
        };
      }
    } catch {
      // fall through to inlineData
    }
  }

  if (mtype === "application/pdf" || fname.endsWith(".pdf")) {
    try {
      const buffer = Buffer.from(cleanB64, "base64");
      const formatoBinario = detectarFormatoBinarioBuffer(buffer);
      if (
        formatoBinario === "zip_office" ||
        formatoBinario === "rar" ||
        formatoBinario === "7z" ||
        formatoBinario === "ole_office" ||
        formatoBinario === "html"
      ) {
        console.warn(
          `[Attachment Guard] Ignorando "${originalName}" pois o conteúdo real é "${formatoBinario}" (não é um PDF válido).`
        );
        return null;
      }
      if (formatoBinario === "image_png" || formatoBinario === "image_jpeg" || formatoBinario === "image_webp") {
        const realMime =
          formatoBinario === "image_png"
            ? "image/png"
            : formatoBinario === "image_jpeg"
              ? "image/jpeg"
              : "image/webp";
        return {
          part: {
            inlineData: {
              mimeType: realMime,
              data: cleanB64,
            },
          },
          binaryBuffer: buffer,
          mimeType: realMime,
          fileName: originalName,
          isScannedBinary: true,
        };
      }

      const extracted = await extractPdfTextFromBuffer(buffer);
      const cleanedText = extracted ? cleanExtractedDocumentText(extracted.text) : "";
      const minReadableChars = extracted && extracted.numpages <= 1 ? 25 : 80;

      if (extracted && cleanedText.length >= minReadableChars) {
        const compacted = compactTextForTokenBudget(cleanedText, maxCharsPerDoc, originalName);
        console.log(
          `[PDF Extractor] ${originalName} (${extracted.numpages || "?"} págs): extraídos ${extracted.text.length} chars -> enviados ${compacted.finalChars} chars como texto.`
        );
        return {
          part: {
            text: `\n\n--- INÍCIO DO DOCUMENTO: ${originalName} (${extracted.numpages || "?"} páginas) ---\n${compacted.text}\n--- FIM DO DOCUMENTO: ${originalName} ---\n\n`,
          },
          fileName: originalName,
        };
      }

      if (formatoBinario !== "pdf") {
        console.warn(
          `[Attachment Guard] "${originalName}" não possui assinatura %PDF- nem texto legível; ignorando para evitar falha na IA.`
        );
        return null;
      }

      console.log(
        `[PDF Extractor] ${originalName} sem camada de texto legível (${cleanedText.length} chars); enviando como PDF visual (${(buffer.length / (1024 * 1024)).toFixed(1)} MB).`
      );
      return {
        part: {
          inlineData: {
            mimeType: "application/pdf",
            data: cleanB64,
          },
        },
        binaryBuffer: buffer,
        mimeType: "application/pdf",
        fileName: originalName,
        isScannedBinary: true,
      };
    } catch (pdfErr: any) {
      console.warn(`[PDF Extractor] Falha ao processar ${originalName}, usando fallback visual:`, pdfErr?.message || pdfErr);
    }
  }

  return {
    part: {
      inlineData: {
        mimeType: mtype,
        data: cleanB64,
      },
    },
    mimeType: mtype,
    fileName: originalName,
    isScannedBinary: mtype === "application/pdf" || mtype.startsWith("image/"),
  };
}

async function prepareAttachmentParts(
  rawFiles: any[],
  totalBudgetChars = DEFAULT_DOCUMENT_CHAR_BUDGET
): Promise<PreparedAttachmentPart[]> {
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) return [];
  const validFiles = rawFiles.filter(Boolean);
  const perDocBudget = Math.max(
    6_000,
    Math.floor(totalBudgetChars / Math.max(1, validFiles.length))
  );

  const prepared: PreparedAttachmentPart[] = [];
  for (const f of validFiles) {
    const item = await fileAttachmentToPartAsync(f, perDocBudget);
    if (item) prepared.push(item);
  }
  return prepared;
}

function createServerGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

async function resolveServerAiConfig(rawAiConfig?: any, authHeader?: string): Promise<ServerAiConfig | null> {
  const provider = rawAiConfig?.provider || "gemini";
  let rawKey = String(rawAiConfig?.apiKey || "").trim();
  const masterSecret = derivarChaveMestra(process.env.AI_KEYS_ENCRYPTION_KEY || "");

  if (estaCriptografado(rawKey)) {
    rawKey = masterSecret ? descriptografarSegredo(rawKey, masterSecret).trim() : "";
  }

  const token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  const userId = token ? getUserIdFromJwt(token) : null;

  const candidateKeys: string[] = [];
  const addCandidateKey = (k?: string | null) => {
    const clean = String(k || "").trim();
    if (clean && clean.length > 10 && !estaCriptografado(clean) && !candidateKeys.includes(clean)) {
      candidateKeys.push(clean);
    }
  };

  if (rawKey && rawKey.length > 10 && !estaCriptografado(rawKey)) {
    addCandidateKey(rawKey);
    if (userId) {
      const existing = userConfigCache.get(userId) || {};
      existing[provider] = rawKey;
      userConfigCache.set(userId, existing);
    }
  }

  if (userId && userConfigCache.has(userId)) {
    const cachedUserKeys = userConfigCache.get(userId)!;
    addCandidateKey(cachedUserKeys[provider]);
  }

  let dbModel = "";
  if (token && userId) {
    try {
      const resp = await fetch(
        `${SUPABASE_URL_DEFAULT.replace(/\/+$/, "")}/rest/v1/configuracoes_usuario?select=*&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
        {
          headers: {
            apikey: SUPABASE_ANON_KEY_DEFAULT,
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
        }
      );
      if (resp.ok) {
        const rows: any[] = await resp.json();
        if (rows && rows.length > 0) {
          const row = descriptografarConfiguracao(rows[0], masterSecret);
          const keyMap: Record<string, string> = {
            gemini: String(row.gemini_key || "").trim(),
            openai: String(row.openai_key || "").trim(),
            anthropic: String(row.anthropic_key || "").trim(),
            deepseek: String(row.deepseek_key || "").trim(),
          };
          addCandidateKey(keyMap[provider]);
          dbModel = String(row[`${provider}_model`] || "");
        }
      }
    } catch {
      // ignore DB lookup failure
    }
  }

  if (provider === "gemini") {
    addCandidateKey(process.env.GEMINI_API_KEY);
    addCandidateKey(process.env.VITE_GEMINI_API_KEY);
  } else if (provider === "openai") {
    addCandidateKey(process.env.OPENAI_API_KEY);
  } else if (provider === "deepseek") {
    addCandidateKey(process.env.DEEPSEEK_API_KEY);
  }

  addCandidateKey(lastVerifiedProviderKey.get(provider));

  if (candidateKeys.length === 0) {
    return null;
  }

  const chosenModel =
    provider === "gemini"
      ? normalizeServerGeminiModel(rawAiConfig?.model || dbModel)
      : String(rawAiConfig?.model || dbModel || "");

  return {
    provider,
    apiKey: candidateKeys[0],
    candidateKeys,
    model: chosenModel,
  };
}

async function runServerLLMCall(params: {
  aiConfig: ServerAiConfig;
  contents: any[];
  systemInstruction?: string;
  jsonMode?: boolean;
  responseSchema?: any;
  preparedAttachments?: PreparedAttachmentPart[];
}): Promise<string> {
  const { aiConfig, contents, systemInstruction, jsonMode, responseSchema, preparedAttachments } = params;
  const provider = aiConfig.provider || "gemini";
  const keysToTry =
    Array.isArray(aiConfig.candidateKeys) && aiConfig.candidateKeys.length > 0
      ? aiConfig.candidateKeys
      : [aiConfig.apiKey].filter(Boolean);

  if (provider === "openai" || provider === "deepseek") {
    const apiKey = (keysToTry[0] || "").trim();
    const endpoint =
      provider === "openai"
        ? "https://api.openai.com/v1/chat/completions"
        : "https://api.deepseek.com/v1/chat/completions";
    const defaultModel = provider === "openai" ? "gpt-4o" : "deepseek-chat";

    const rawTextPrompt = contents
      .map((c: any) => {
        if (typeof c === "string") return c;
        if (c?.text) return c.text;
        if (Array.isArray(c?.parts)) {
          return c.parts.map((p: any) => p?.text || "").filter(Boolean).join("\n");
        }
        return "";
      })
      .filter(Boolean)
      .join("\n\n");

    let currentTextPrompt = rawTextPrompt;
    const budgets = [null, ...PROGRESSIVE_COMPACTION_TIERS];

    for (const budget of budgets) {
      if (budget !== null) {
        const compacted = compactTextForTokenBudget(currentTextPrompt, budget, "Prompt");
        if (compacted.finalChars >= currentTextPrompt.length) break;
        currentTextPrompt = compacted.text;
      }

      const resp = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: aiConfig.model || defaultModel,
          messages: [
            ...(systemInstruction ? [{ role: "system", content: systemInstruction }] : []),
            { role: "user", content: currentTextPrompt },
          ],
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      });

      if (resp.ok) {
        const data = await resp.json();
        lastVerifiedProviderKey.set(provider, apiKey);
        return sanitizeServerAiText(data?.choices?.[0]?.message?.content || "");
      }

      const errText = await resp.text();
      const errObj = new Error(`${provider.toUpperCase()} API Error (${resp.status}): ${errText.slice(0, 260)}`);
      if (!isTokenLimitError(errObj)) {
        throw errObj;
      }
      console.warn(`[${provider.toUpperCase()}] Limite de tokens detectado; compactando automaticamente...`);
    }

    throw new Error(
      `⚠️ O conteúdo do documento excedeu o limite de tokens do modelo ${provider.toUpperCase()} mesmo após compactação automática.`
    );
  }

  const isRoleBased = contents.every((c) => c && typeof c === "object" && Array.isArray(c.parts));
  const baseFormattedContents = isRoleBased
    ? contents.map((c) => ({
        role: c.role === "assistant" || c.role === "model" ? "model" : "user",
        parts: [...c.parts],
      }))
    : [
        {
          role: "user",
          parts: contents.map((c) => (typeof c === "string" ? { text: c } : c)),
        },
      ];

  const hasScannedBinary =
    Boolean(preparedAttachments?.some((a) => a.isScannedBinary)) ||
    baseFormattedContents.some((m) =>
      (m.parts || []).some((p: any) => Boolean(p?.inlineData?.data) || Boolean(p?.fileData?.fileUri))
    );

  let lastError: any = null;
  let tokenLimitExhausted = false;

  for (const keyToUse of keysToTry) {
    const cleanKey = (keyToUse || "").trim();
    if (!cleanKey || cleanKey.length < 10) continue;

    const ai = createServerGeminiClient(cleanKey);
    const uploadedGeminiFiles: string[] = [];

    let activeContents = baseFormattedContents.map((m) => ({
      ...m,
      parts: [...m.parts],
    }));

    try {
      if (preparedAttachments && preparedAttachments.length > 0 && typeof ai.files?.upload === "function") {
        for (const att of preparedAttachments) {
          if (att.isScannedBinary && att.binaryBuffer && att.binaryBuffer.length > FILES_API_THRESHOLD_BYTES) {
            try {
              const mime = att.mimeType || "application/pdf";
              const blob = new Blob([new Uint8Array(att.binaryBuffer)], { type: mime });
              const uploaded: any = await ai.files.upload({
                file: blob,
                config: { mimeType: mime, displayName: att.fileName || "edital.pdf" },
              });
              if (uploaded?.uri) {
                if (uploaded.name) uploadedGeminiFiles.push(uploaded.name);
                const replacementPart = {
                  fileData: {
                    fileUri: uploaded.uri,
                    mimeType: uploaded.mimeType || mime,
                  },
                };
                activeContents = activeContents.map((m) => ({
                  ...m,
                  parts: m.parts.map((p: any) => (p === att.part ? replacementPart : p)),
                }));
                console.log(`[Gemini Files API] PDF escaneado "${att.fileName}" enviado via Files API (${uploaded.name}).`);
              }
            } catch (uploadErr: any) {
              console.warn("[Gemini Files API] Falha no upload, seguindo com inlineData:", uploadErr?.message || uploadErr);
              if (att.binaryBuffer.length > MAX_INLINE_BINARY_BYTES) {
                throw new Error(
                  `⚠️ O PDF escaneado "${att.fileName || "documento"}" (${(att.binaryBuffer.length / (1024 * 1024)).toFixed(1)} MB) não possui texto selecionável e excede o limite de envio direto. Comprima o PDF ou envie as páginas principais.`
                );
              }
            }
          }
        }
      }

      const discovered = await discoverServerGeminiModels(cleanKey);
      const modelsToTry = chooseServerGeminiChain(aiConfig.model, discovered);

      const tried = new Set<string>();
      const queue = [...modelsToTry];
      let compactionTierIndex = 0;
      let nonTokenQuotaFailures = 0;
      const MAX_QUOTA_ROTATIONS = 3;

      while (queue.length > 0) {
        const modelName = queue.shift()!;
        if (!modelName || tried.has(modelName)) continue;
        tried.add(modelName);

        try {
          const config: any = {};
          if (systemInstruction) config.systemInstruction = systemInstruction;
          if (jsonMode) config.responseMimeType = "application/json";
          if (responseSchema) config.responseSchema = responseSchema;

          const response = await ai.models.generateContent({
            model: modelName,
            contents: activeContents,
            ...(Object.keys(config).length > 0 ? { config } : {}),
          });

          if (response?.text) {
            lastVerifiedProviderKey.set("gemini", cleanKey);
            return sanitizeServerAiText(response.text);
          }
        } catch (err: any) {
          lastError = err;
          const errMsg = String(err?.message || "");
          const errLower = errMsg.toLowerCase();

          if (
            err?.status === 401 ||
            err?.status === 403 ||
            errMsg.includes("API_KEY_INVALID") ||
            errMsg.includes("API key not valid")
          ) {
            break;
          }

          if (isTokenLimitError(err)) {
            let compactedAndQueued = false;
            while (compactionTierIndex < PROGRESSIVE_COMPACTION_TIERS.length) {
              const nextBudget = PROGRESSIVE_COMPACTION_TIERS[compactionTierIndex++];
              const res = compactGeminiContentsForBudget(activeContents, nextBudget);
              if (res.didCompact) {
                console.warn(
                  `[Gemini Token Guard] Modelo ${modelName} atingiu limite de tokens; compactando automaticamente para ~${res.totalCharsAfter} chars (teto ${nextBudget}) e reenviando...`
                );
                activeContents = res.contents;
                tried.delete(modelName);
                queue.unshift(modelName);
                compactedAndQueued = true;
                break;
              }
            }
            if (compactedAndQueued) {
              continue;
            }
            tokenLimitExhausted = true;
            break;
          }

          if (errLower.includes("limit: 0") || errLower.includes("limit '0'") || errLower.includes('limit: "0"')) {
            break;
          }

          if (
            err?.status === 429 ||
            errMsg.includes("429") ||
            errLower.includes("resource_exhausted") ||
            errLower.includes("quota")
          ) {
            nonTokenQuotaFailures++;
            if (nonTokenQuotaFailures >= MAX_QUOTA_ROTATIONS) {
              break;
            }
            continue;
          }

          const suggestedMatch = errMsg.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
          if (suggestedMatch && suggestedMatch[1]) {
            const suggestedModel = suggestedMatch[1].trim();
            if (!tried.has(suggestedModel)) {
              queue.unshift(suggestedModel);
            }
          }

          if (responseSchema && (err?.status === 400 || errMsg.includes("400"))) {
            try {
              const fallbackConfig: any = {};
              if (systemInstruction) fallbackConfig.systemInstruction = systemInstruction;
              if (jsonMode) fallbackConfig.responseMimeType = "application/json";
              const responseNoSchema = await ai.models.generateContent({
                model: modelName,
                contents: activeContents,
                config: fallbackConfig,
              });
              if (responseNoSchema?.text) {
                lastVerifiedProviderKey.set("gemini", cleanKey);
                return sanitizeServerAiText(responseNoSchema.text);
              }
            } catch (retryErr: any) {
              lastError = retryErr;
            }
          }
        }
      }
    } finally {
      if (uploadedGeminiFiles.length > 0 && typeof ai.files?.delete === "function") {
        for (const fileName of uploadedGeminiFiles) {
          ai.files.delete({ name: fileName }).catch(() => {});
        }
      }
    }

    if (tokenLimitExhausted) {
      break;
    }
  }

  if (tokenLimitExhausted) {
    if (hasScannedBinary) {
      throw new Error(
        "⚠️ Este PDF parece ser escaneado (imagem sem texto selecionável) e ultrapassou o limite de tokens por requisição da sua conta Gemini. Comprima o arquivo, reduza a resolução ou envie apenas as páginas principais (Edital e Termo de Referência)."
      );
    }
    throw new Error(
      "⚠️ O conteúdo do edital excedeu o limite de tokens por minuto/requisição do modelo Gemini mesmo após compactação automática. Aguarde ~1 minuto e tente novamente, ou selecione outro modelo em 'IA & Modelos'."
    );
  }

  const finalMsg = String(lastError?.message || "");
  if (finalMsg.includes("limit: 0") || finalMsg.includes("limit '0'") || finalMsg.includes('limit: "0"')) {
    throw new Error(
      "O projeto do Google AI Studio onde esta chave foi criada está com cota gratuita zero (limit: 0). Use a mesma chave de API que funcionou na sua conta principal ou crie a chave em um projeto com nível gratuito/faturamento ativo no Google AI Studio."
    );
  }

  throw lastError || new Error("Falha ao comunicar com a API do Gemini no servidor.");
}

function normalizeEditalAnalysisObject(parsedData: any, rawTextInput = ""): any {
  const NAO_IDENTIFICADO = "Não identificado no edital";
  const textoOuNulo = (valor: any): string => {
    const t = String(valor ?? "").trim();
    if (!t) return "";
    const baixo = t.toLowerCase();
    if (baixo === "null" || baixo === "undefined" || baixo === "n/a" || baixo === "na") return "";
    return t;
  };
  const ehPlaceholder = (valor: string): boolean =>
    /^n[ãa]o\s+(especificad|identificad|informad|localizad|consta|h[áa]\b)/i.test(valor.trim());
  const listaDeTextos = (valor: any): string[] =>
    Array.isArray(valor) ? valor.map(textoOuNulo).filter((t) => Boolean(t) && !ehPlaceholder(t)) : [];

  const result: any = { ...(parsedData || {}) };
  result.pontosPositivos = listaDeTextos(result.pontosPositivos);
  result.pontosAlerta = listaDeTextos(result.pontosAlerta);
  result.documentosExigidos = listaDeTextos(result.documentosExigidos);

  if (!Array.isArray(result.itensEdital)) {
    result.itensEdital = [];
  } else {
    const vistos = new Set<string>();
    result.itensEdital = result.itensEdital
      .filter((it: any) => it && typeof it === "object")
      .map((it: any, idx: number) => {
        const descricao = textoOuNulo(it.descricao ?? it.descrição) || NAO_IDENTIFICADO;
        const quantidadeBruta = Number(it.quantidade);
        return {
          numero: Number.isFinite(Number(it.numero)) ? Number(it.numero) : idx + 1,
          descricao,
          quantidade: Number.isFinite(quantidadeBruta) && quantidadeBruta >= 0 ? quantidadeBruta : 0,
          unidade: textoOuNulo(it.unidade) || "Unidade",
          valorEstimado: textoOuNulo(it.valorEstimado) || "Não especificado no edital",
        };
      })
      .filter((it: any) => {
        const chave = `${it.numero}|${it.descricao}|${it.quantidade}|${it.unidade}`;
        if (vistos.has(chave)) return false;
        vistos.add(chave);
        return true;
      });
  }

  const objetoOuNulo = (valor: any) => (valor && typeof valor === "object" ? valor : {});
  const ic = objetoOuNulo(result.identificacaoCertame);
  result.identificacaoCertame = {
    ...ic,
    orgaoComprador: textoOuNulo(ic.orgaoComprador) || NAO_IDENTIFICADO,
    modalidade: textoOuNulo(ic.modalidade) || NAO_IDENTIFICADO,
    identificacaoNumerica: textoOuNulo(ic.identificacaoNumerica) || NAO_IDENTIFICADO,
    codigoUASG: normalizarCodigoUasg(textoOuNulo(ic.codigoUASG)),
    numeroEdital: textoOuNulo(ic.numeroEdital) || "",
    dataHoraSessao: textoOuNulo(ic.dataHoraSessao) || NAO_IDENTIFICADO,
  };

  if (!result.identificacaoCertame.codigoUASG) {
    result.identificacaoCertame.codigoUASG = extrairCodigoUasg(
      [result.identificacaoCertame.orgaoComprador, rawTextInput, result.reportMarkdown].filter(Boolean).join(" ")
    );
  }

  const et = objetoOuNulo(result.especificacoesTecnicas);
  result.especificacoesTecnicas = {
    exigenciasFisicas: listaDeTextos(et.exigenciasFisicas),
    pegadinhasOcultas: listaDeTextos(et.pegadinhasOcultas),
  };

  const bb = objetoOuNulo(result.burocraciaBarreiras);
  result.burocraciaBarreiras = {
    exigeAmostra: textoOuNulo(bb.exigeAmostra) || NAO_IDENTIFICADO,
    exigeCartaSolidariedade: textoOuNulo(bb.exigeCartaSolidariedade) || NAO_IDENTIFICADO,
    exigenciaGarantia: textoOuNulo(bb.exigenciaGarantia) || NAO_IDENTIFICADO,
    consorcioSubcontratacao: textoOuNulo(bb.consorcioSubcontratacao) || NAO_IDENTIFICADO,
  };

  const lc = objetoOuNulo(result.logisticaCronograma);
  result.logisticaCronograma = {
    prazoEntregaReal: textoOuNulo(lc.prazoEntregaReal) || textoOuNulo(result.prazoEntrega) || NAO_IDENTIFICADO,
    classificacaoPrazo: textoOuNulo(lc.classificacaoPrazo) || NAO_IDENTIFICADO,
    enderecoEntrega: textoOuNulo(lc.enderecoEntrega) || NAO_IDENTIFICADO,
    prazoGarantia: textoOuNulo(lc.prazoGarantia) || NAO_IDENTIFICADO,
  };

  const vf = objetoOuNulo(result.viabilidadeFinanceira);
  result.viabilidadeFinanceira = {
    valorEstimado: textoOuNulo(vf.valorEstimado) || NAO_IDENTIFICADO,
    distorcoesPreco: textoOuNulo(vf.distorcoesPreco) || NAO_IDENTIFICADO,
    prazoPagamento: textoOuNulo(vf.prazoPagamento) || textoOuNulo(result.prazoPagamento) || NAO_IDENTIFICADO,
  };

  const pf = objetoOuNulo(result.parecerFinal);
  result.parecerFinal = {
    veredito: textoOuNulo(pf.veredito) || "Analisar viabilidade técnica e comercial",
    grauRisco: textoOuNulo(pf.grauRisco) || "Médio",
    estrategiaLances: textoOuNulo(pf.estrategiaLances) || NAO_IDENTIFICADO,
  };

  result.prazoEntrega = textoOuNulo(result.prazoEntrega) || result.logisticaCronograma.prazoEntregaReal;
  result.prazoPagamento = textoOuNulo(result.prazoPagamento) || result.viabilidadeFinanceira.prazoPagamento;
  result.descricaoProduto = textoOuNulo(result.descricaoProduto) || NAO_IDENTIFICADO;

  if (result.dossieExecutivo && typeof result.dossieExecutivo === "object") {
    const deNorm: any = { ...result.dossieExecutivo };
    const naturezaLimpa = textoOuNulo(deNorm.naturezaObjeto);
    if (naturezaLimpa && !ehPlaceholder(naturezaLimpa)) {
      deNorm.naturezaObjeto = naturezaLimpa;
    } else {
      delete deNorm.naturezaObjeto;
    }
    if (Array.isArray(deNorm.dadosOficiais)) {
      deNorm.dadosOficiais = deNorm.dadosOficiais
        .filter((d: any) => d && typeof d === "object" && textoOuNulo(d.parametro) && textoOuNulo(d.regra))
        .map((d: any) => {
          const ref = textoOuNulo(d.referencia || d.clausula);
          return {
            parametro: textoOuNulo(d.parametro),
            regra: textoOuNulo(d.regra),
            ...(ref ? { referencia: ref } : {}),
          };
        });
    }
    if (Array.isArray(deNorm.pontosAtencao)) {
      deNorm.pontosAtencao = deNorm.pontosAtencao
        .filter((p: any) => p && typeof p === "object" && (textoOuNulo(p.titulo) || textoOuNulo(p.descricao)))
        .map((p: any, idx: number) => {
          const ref = textoOuNulo(p.referencia || p.clausula);
          return {
            prefixo: textoOuNulo(p.prefixo) || `PONTO DE ATENÇÃO ${idx + 1}`,
            titulo: textoOuNulo(p.titulo),
            descricao: textoOuNulo(p.descricao),
            ...(ref ? { referencia: ref } : {}),
          };
        });
    }
    if (Array.isArray(deNorm.checklistCategorizado)) {
      deNorm.checklistCategorizado = deNorm.checklistCategorizado
        .filter((c: any) => c && typeof c === "object" && textoOuNulo(c.categoria) && textoOuNulo(c.descricao))
        .map((c: any) => {
          const ref = textoOuNulo(c.referencia || c.clausula);
          return {
            categoria: textoOuNulo(c.categoria),
            descricao: textoOuNulo(c.descricao),
            ...(ref ? { referencia: ref } : {}),
          };
        });
    }
    deNorm.secoesPersonalizadas = normalizeSecoesPersonalizadasEdge(deNorm.secoesPersonalizadas);
    result.dossieExecutivo = deNorm;
  }

  const naoLocalizado = (valor: string) => !valor || valor === NAO_IDENTIFICADO || ehPlaceholder(valor);
  result.camposNaoIdentificados = [
    ...(result.itensEdital.length === 0 ? ["itens do edital"] : []),
    ...(result.documentosExigidos.length === 0 ? ["documentos exigidos"] : []),
    ...(naoLocalizado(result.viabilidadeFinanceira.valorEstimado) ? ["valor estimado"] : []),
    ...(naoLocalizado(result.identificacaoCertame.orgaoComprador) ? ["órgão comprador"] : []),
    ...(naoLocalizado(result.identificacaoCertame.modalidade) ? ["modalidade"] : []),
    ...(naoLocalizado(result.identificacaoCertame.dataHoraSessao) ? ["data da sessão"] : []),
  ];

  return result;
}

function textoLimpoEdge(valor: any): string {
  const t = String(valor ?? "").trim();
  if (!t) return "";
  const baixo = t.toLowerCase();
  if (baixo === "null" || baixo === "undefined" || baixo === "n/a" || baixo === "na") return "";
  return t;
}

function ehPlaceholderGenericoEdge(valor: string): boolean {
  return /^n[ãa]o\s+(especificad|identificad|informad|localizad|consta|h[áa]\b|aplic[áa]vel)/i.test(valor.trim());
}

function normalizeSecoesPersonalizadasEdge(raw: any): any[] {
  if (!Array.isArray(raw)) return [];
  const resultado: any[] = [];
  const titulosVistos = new Set<string>();
  for (let idx = 0; idx < raw.length; idx++) {
    const sec = raw[idx];
    if (!sec || typeof sec !== "object") continue;
    const tituloBruto = textoLimpoEdge(sec.titulo);
    if (!tituloBruto || ehPlaceholderGenericoEdge(tituloBruto)) continue;
    const tituloSemNumero = tituloBruto.replace(/^\d+[\.\)\-–]\s*/, "").trim();
    const chaveTitulo = tituloSemNumero.toLowerCase().slice(0, 60);
    if (titulosVistos.has(chaveTitulo)) continue;

    const subtitulo = textoLimpoEdge(sec.subtitulo) || undefined;
    const referenciaClausulas = textoLimpoEdge(sec.referenciaClausulas || sec.referencia) || undefined;
    const tipoBruto = String(sec.tipo || "").toLowerCase().trim();
    let tipo = "tabela_parametros";
    if (tipoBruto === "tabela_comparativa" || (Array.isArray(sec.colunas) && Array.isArray(sec.linhas))) {
      tipo = "tabela_comparativa";
    } else if (tipoBruto === "lista_regras" || (Array.isArray(sec.topicos) && sec.topicos.length > 0)) {
      tipo = "lista_regras";
    }
    const id = textoLimpoEdge(sec.id) || `sec-adaptativa-${idx + 1}`;

    if (tipo === "tabela_parametros") {
      const itens = (Array.isArray(sec.itens) ? sec.itens : [])
        .filter((it: any) => it && typeof it === "object")
        .map((it: any) => ({
          rotulo: textoLimpoEdge(it.rotulo || it.parametro || it.campo || it.nome),
          valor: textoLimpoEdge(it.valor || it.regra || it.descricao || it.detalhe),
          referencia: textoLimpoEdge(it.referencia || it.clausula || it.item) || undefined,
        }))
        .filter((it: any) => Boolean(it.rotulo) && Boolean(it.valor));
      if (itens.length === 0) continue;
      titulosVistos.add(chaveTitulo);
      resultado.push({ id, titulo: tituloSemNumero, subtitulo, tipo, referenciaClausulas, itens });
    } else if (tipo === "tabela_comparativa") {
      const colunas = (Array.isArray(sec.colunas) ? sec.colunas : []).map(textoLimpoEdge).filter(Boolean);
      const linhas = (Array.isArray(sec.linhas) ? sec.linhas : [])
        .filter((l: any) => Array.isArray(l))
        .map((l: any[]) => l.map((cell) => textoLimpoEdge(cell) || "—"))
        .filter((l: string[]) => l.some((c) => c !== "—"));
      if (colunas.length < 2 || linhas.length === 0) continue;
      const linhasNorm = linhas.map((l: string[]) =>
        l.length === colunas.length ? l : l.length > colunas.length ? l.slice(0, colunas.length) : [...l, ...Array(colunas.length - l.length).fill("—")]
      );
      titulosVistos.add(chaveTitulo);
      resultado.push({ id, titulo: tituloSemNumero, subtitulo, tipo, referenciaClausulas, colunas, linhas: linhasNorm });
    } else {
      const topicos = (Array.isArray(sec.topicos) ? sec.topicos : [])
        .filter((tp: any) => tp && typeof tp === "object")
        .map((tp: any) => ({
          titulo: textoLimpoEdge(tp.titulo || tp.rotulo || tp.regra),
          detalhe: textoLimpoEdge(tp.detalhe || tp.descricao || tp.valor),
          referencia: textoLimpoEdge(tp.referencia || tp.clausula || tp.item) || undefined,
        }))
        .filter((tp: any) => Boolean(tp.titulo) && Boolean(tp.detalhe));
      if (topicos.length === 0) continue;
      titulosVistos.add(chaveTitulo);
      resultado.push({ id, titulo: tituloSemNumero, subtitulo, tipo, referenciaClausulas, topicos });
    }
  }
  return resultado;
}

function buildEditalAnalysisPrompt(textInput: string, selectedItems?: any[]): string {
  const focusStr =
    Array.isArray(selectedItems) && selectedItems.length > 0
      ? `\nFOCO NOS ITENS SELECIONADOS:\n${selectedItems
          .map((it) => `- Item ${it.numero}: ${it.descricao} (Qtd: ${it.quantidade} ${it.unidade || ""})`)
          .join("\n")}\n`
      : "";

  return `Você é um Analista Sênior e Auditor Forense de Licitações Públicas (Lei Federal nº 14.133/2021).
Analise em profundidade o Edital, Termo de Referência (TR), ETP e Minuta de Contrato anexados e retorne EXCLUSIVAMENTE um objeto JSON válido com a estrutura completa abaixo (sem markdown \`\`\` fora do JSON).

REGRAS CRÍTICAS DE EXCELÊNCIA E FIDELIDADE:
1. FIDELIDADE ABSOLUTA AO DOCUMENTO: Extraia exclusivamente fatos reais do edital e seus anexos. Nunca invente valores, prazos ou exigências. Onde uma informação realmente não constar no documento, escreva "Não especificado no edital".
2. NATUREZA DO OBJETO ("dossieExecutivo.naturezaObjeto"): Classifique com precisão o tipo real de contratação (ex.: "Locação de Veículos com Franquia de KM", "Prestação de Serviços Contínuos com Dedicação Exclusiva", "Obra/Reforma de Engenharia", "Licenciamento de Software SaaS", "Fornecimento de Bens via SRP").
3. ITENS E LOTES ("itensEdital"): Liste TODOS os itens/lotes do edital com numero, descricao técnica fiel, quantidade (número), unidade EXATA (ex.: KM, Diária, Mês, Hora, Posto, Unid, Par, Kg) e valorEstimado (valor unitário máximo em R$).
4. VALORES: Em "viabilidadeFinanceira.valorEstimado", informe o valor global total estimado da licitação (ou informe explicitamente se for Orçamento Sigiloso).
5. CITAÇÃO DE CLÁUSULAS: Sempre que possível, cite a cláusula/item de origem no campo "referencia" ou entre parênteses.
6. DADOS OFICIAIS COMPLETOS ("dossieExecutivo.dadosOficiais"): Extraia todos os parâmetros oficiais existentes (Órgão/Plataforma, Modalidade/Critério/Modo de Disputa, Cronograma, Valor Global, Vigência/Prorrogação, Reajuste/Índice, Prazo e Local, Pagamento/Medição, Garantia, Consórcio/Subcontratação, SRP/Adesão).
7. ANÁLISE ADAPTATIVA INICIAL ("dossieExecutivo.secoesPersonalizadas"): Crie seções dinâmicas que capturem as regras ESPECÍFICAS deste objeto (ex.: para locação de veículos: preço por km rodado, franquia mensal, km excedente, combustível, motorista, seguro, manutenção, substituição; para serviços contínuos: postos, CCT, IMR/glosas; para obras: BDI, SINAPI, medição; para TI: SLA, uptime, PoC; para fornecimento: validade mínima, registros/laudos, pedido mínimo).
8. DOCUMENTOS EXIGIDOS ("documentosExigidos"): Liste TODOS os documentos, certidões, declarações, registros e atestados exigidos para habilitação.
${focusStr}
ESTRUTURA JSON OBRIGATÓRIA:
{
  "pontosPositivos": ["..."],
  "pontosAlerta": ["..."],
  "prazoEntrega": "...",
  "prazoPagamento": "...",
  "descricaoProduto": "...",
  "documentosExigidos": ["..."],
  "itensEdital": [
    { "numero": 1, "descricao": "...", "quantidade": 1, "unidade": "Unid", "valorEstimado": "R$ 0,00" }
  ],
  "identificacaoCertame": {
    "orgaoComprador": "...",
    "modalidade": "...",
    "identificacaoNumerica": "...",
    "codigoUASG": "",
    "numeroEdital": "",
    "dataHoraSessao": "...",
    "idContratacaoPNCP": "",
    "linkPNCP": ""
  },
  "especificacoesTecnicas": {
    "exigenciasFisicas": ["..."],
    "pegadinhasOcultas": ["..."]
  },
  "burocraciaBarreiras": {
    "exigeAmostra": "...",
    "exigeCartaSolidariedade": "...",
    "exigenciaGarantia": "...",
    "consorcioSubcontratacao": "..."
  },
  "logisticaCronograma": {
    "prazoEntregaReal": "...",
    "classificacaoPrazo": "Confortável | Aceitável | Crítico",
    "enderecoEntrega": "...",
    "prazoGarantia": "..."
  },
  "viabilidadeFinanceira": {
    "valorEstimado": "...",
    "distorcoesPreco": "...",
    "prazoPagamento": "..."
  },
  "parecerFinal": {
    "veredito": "...",
    "grauRisco": "Baixo | Médio | Alto",
    "estrategiaLances": "..."
  },
  "dossieExecutivo": {
    "kicker": "INTELIGÊNCIA LICITATÓRIA • LEI Nº 14.133/2021",
    "titulo": "Dossiê Executivo: ...",
    "subtituloOrgao": "Órgão: ... • Processo: ... • Objeto: ...",
    "naturezaObjeto": "...",
    "sinteseTitulo": "SÍNTESE ESTRATÉGICA DA OPORTUNIDADE",
    "sinteseTexto": "...",
    "secao1Titulo": "1. Dados Oficiais, Governança Contratual, Valores e Prazos",
    "colunaRegraTitulo": "Regra Oficial do Edital e Termo de Referência",
    "dadosOficiais": [
      { "parametro": "Órgão Demandante e Plataforma", "regra": "...", "referencia": "Preâmbulo" }
    ],
    "secao2Titulo": "2. Planilha de Itens, Quantitativos e Valores Máximos",
    "especificacaoComum": "...",
    "secoesPersonalizadas": [
      {
        "id": "sec-modelo-operacional",
        "titulo": "Título específico adaptado ao edital",
        "subtitulo": "Contexto resumido",
        "tipo": "tabela_parametros",
        "referenciaClausulas": "Itens X a Y do TR",
        "itens": [
          { "rotulo": "Parâmetro específico", "valor": "Valor/Regra completa com **destaques**", "referencia": "Item X.Y" }
        ]
      }
    ],
    "secao3Titulo": "Pontos de Atenção (\"Pegadinhas\") e Riscos Críticos do Edital",
    "pontosAtencao": [
      { "prefixo": "PONTO DE ATENÇÃO 1", "titulo": "...", "descricao": "...", "referencia": "Item X.Y" }
    ],
    "secao4Titulo": "Checklist Completo de Habilitação e Proposta",
    "checklistCategorizado": [
      { "categoria": "Proposta Comercial e Planilhas", "descricao": "...", "referencia": "Item X" },
      { "categoria": "Habilitação Jurídica, Fiscal e Trabalhista", "descricao": "...", "referencia": "Item Y" },
      { "categoria": "Qualificação Econômico-Financeira", "descricao": "...", "referencia": "Item Z" },
      { "categoria": "Qualificação Técnica e Operacional", "descricao": "...", "referencia": "Item W" }
    ],
    "rodapeTexto": "Dossiê Executivo • Análise Forense Oficial"
  },
  "reportMarkdown": "### Veredito da Análise\\n..."
}
${textInput ? `\nCONTEÚDO / TEXTO DO EDITAL:\n${textInput}` : ""}`;
}

function buildDossieForensicAuditPromptEdge(textInput: string, baseAnalysis: any, selectedItems?: any[]): string {
  const ic = baseAnalysis?.identificacaoCertame || {};
  const natureza = baseAnalysis?.dossieExecutivo?.naturezaObjeto || baseAnalysis?.descricaoProduto || "Contratação Pública";
  const itensCount = Array.isArray(baseAnalysis?.itensEdital) ? baseAnalysis.itensEdital.length : 0;
  const amostraItens = (Array.isArray(baseAnalysis?.itensEdital) ? baseAnalysis.itensEdital : [])
    .slice(0, 8)
    .map((it: any) => `- Item ${it.numero}: ${String(it.descricao || "").slice(0, 140)} (${it.quantidade} ${it.unidade || "un"} | Unit: ${it.valorEstimado || "—"})`)
    .join("\n");
  const focusStr =
    Array.isArray(selectedItems) && selectedItems.length > 0
      ? `\nITENS EM FOCO PRIORITÁRIO:\n${selectedItems
          .map((it) => `- Item ${it.numero}: ${it.descricao} (${it.quantidade} ${it.unidade || ""})`)
          .join("\n")}\n`
      : "";

  return `Você é um Auditor Forense Sênior de Licitações Públicas (Lei nº 14.133/2021) especialista em orçamentação, gestão de contratos e identificação de custos ocultos.

CONTEXTO JÁ EXTRAÍDO NA ETAPA 1 (NÃO repita a planilha de itens):
- Órgão: ${ic.orgaoComprador || "Não informado"}
- Certame: ${ic.modalidade || ""} ${ic.identificacaoNumerica || ""}
- Objeto / Natureza Preliminar: ${natureza}
- Valor Global Estimado: ${baseAnalysis?.viabilidadeFinanceira?.valorEstimado || "Não informado"}
- Total de Itens Mapeados: ${itensCount}
${amostraItens ? `- Amostra de Itens:\n${amostraItens}` : ""}
${focusStr}
MISSÃO EXCLUSIVA (AUDITORIA FORENSE ADAPTATIVA):
Leia em profundidade TODO o Edital, Termo de Referência (TR), ETP e Minuta de Contrato e extraia todas as regras financeiras, métricas de remuneração/medição, custos acessórios, SLAs, IMR/glosas, obrigações da Contratada, reajuste, vigência e penalidades específicas DESTE objeto (ex.: em locação de veículos, traga preço por km rodado, franquia mensal, km excedente, combustível, motorista, seguro, manutenção, idade máxima e prazo de substituição; em serviços contínuos, postos, escalas, CCT, insumos, IMR/glosas; em obras, SINAPI/BDI/medição; em TI, licenciamento/SLA/uptime/PoC; em fornecimento, validade mínima/registros/pedido mínimo; ou qualquer métrica específica de outro serviço).
Se uma regra crítica estiver OMISSA ou AMBÍGUA, NÃO invente — registre em "pontosAtencaoForenses" recomendando Pedido de Esclarecimento. Cite sempre a cláusula/item exato em "referencia".
Crie de 2 a 6 seções em "secoesPersonalizadas" escolhendo entre "tabela_parametros", "tabela_comparativa" e "lista_regras".
Retorne EXCLUSIVAMENTE JSON válido:
{
  "naturezaObjeto": "...",
  "sinteseTextoAprofundada": "...",
  "dadosOficiaisExtras": [{ "parametro": "...", "regra": "...", "referencia": "..." }],
  "secoesPersonalizadas": [
    { "id": "sec-1", "titulo": "...", "subtitulo": "...", "tipo": "tabela_parametros", "referenciaClausulas": "...", "itens": [{ "rotulo": "...", "valor": "...", "referencia": "..." }] },
    { "id": "sec-2", "titulo": "...", "subtitulo": "...", "tipo": "tabela_comparativa", "referenciaClausulas": "...", "colunas": ["..."], "linhas": [["..."]] },
    { "id": "sec-3", "titulo": "...", "subtitulo": "...", "tipo": "lista_regras", "referenciaClausulas": "...", "topicos": [{ "titulo": "...", "detalhe": "...", "referencia": "..." }] }
  ],
  "pontosAtencaoForenses": [{ "prefixo": "PONTO DE ATENÇÃO 1", "titulo": "...", "descricao": "...", "referencia": "..." }],
  "checklistForense": [{ "categoria": "...", "descricao": "...", "referencia": "..." }]
}
${textInput ? `\nCONTEÚDO / TEXTO DO EDITAL E ANEXOS:\n${textInput}` : ""}`;
}

function mergeForensicAuditEdge(baseAnalysis: any, forensicRaw: any): any {
  if (!baseAnalysis || typeof baseAnalysis !== "object" || !forensicRaw || typeof forensicRaw !== "object") return baseAnalysis;
  const merged = { ...baseAnalysis };
  const dossieBase = merged.dossieExecutivo && typeof merged.dossieExecutivo === "object" ? { ...merged.dossieExecutivo } : {};

  const nat = textoLimpoEdge(forensicRaw.naturezaObjeto);
  if (nat && !ehPlaceholderGenericoEdge(nat)) dossieBase.naturezaObjeto = nat;

  const sint = textoLimpoEdge(forensicRaw.sinteseTextoAprofundada || forensicRaw.sinteseTexto);
  if (sint && sint.length >= 80 && !ehPlaceholderGenericoEdge(sint)) dossieBase.sinteseTexto = sint;

  const s2 = normalizeSecoesPersonalizadasEdge(forensicRaw.secoesPersonalizadas);
  const s1 = normalizeSecoesPersonalizadasEdge(dossieBase.secoesPersonalizadas);
  if (s2.length > 0) {
    const titulos2 = new Set(s2.map((s) => s.titulo.toLowerCase().slice(0, 45)));
    dossieBase.secoesPersonalizadas = [...s2, ...s1.filter((s) => !titulos2.has(s.titulo.toLowerCase().slice(0, 45)))];
  } else if (s1.length > 0) {
    dossieBase.secoesPersonalizadas = s1;
  }

  const dadosAtuais: any[] = Array.isArray(dossieBase.dadosOficiais) ? [...dossieBase.dadosOficiais] : [];
  const chavesDados = new Set(dadosAtuais.map((d) => String(d.parametro || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").slice(0, 26)));
  for (const item of Array.isArray(forensicRaw.dadosOficiaisExtras) ? forensicRaw.dadosOficiaisExtras : []) {
    const parametro = textoLimpoEdge(item?.parametro);
    const regra = textoLimpoEdge(item?.regra);
    const referencia = textoLimpoEdge(item?.referencia || item?.clausula) || undefined;
    if (!parametro || !regra || ehPlaceholderGenericoEdge(regra)) continue;
    const ch = parametro.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").slice(0, 26);
    if (!chavesDados.has(ch)) {
      chavesDados.add(ch);
      dadosAtuais.push({ parametro, regra, ...(referencia ? { referencia } : {}) });
    }
  }
  if (dadosAtuais.length > 0) dossieBase.dadosOficiais = dadosAtuais;

  const pontosAtuais: any[] = Array.isArray(dossieBase.pontosAtencao) ? [...dossieBase.pontosAtencao] : [];
  const normPonto = (t: string, d: string) => `${t} ${d}`.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "").slice(0, 40);
  const chavesPontos = new Set(pontosAtuais.map((p) => normPonto(p.titulo || "", p.descricao || "")));
  const novosPontos: any[] = [];
  for (const pf of Array.isArray(forensicRaw.pontosAtencaoForenses) ? forensicRaw.pontosAtencaoForenses : []) {
    const titulo = textoLimpoEdge(pf?.titulo);
    const descricao = textoLimpoEdge(pf?.descricao);
    const referencia = textoLimpoEdge(pf?.referencia || pf?.clausula) || undefined;
    if (!titulo || !descricao || ehPlaceholderGenericoEdge(descricao)) continue;
    const ch = normPonto(titulo, descricao);
    if (!chavesPontos.has(ch)) {
      chavesPontos.add(ch);
      novosPontos.push({ prefixo: textoLimpoEdge(pf?.prefixo) || "PONTO DE ATENÇÃO", titulo, descricao, ...(referencia ? { referencia } : {}) });
    }
  }
  const pontosComb = [...novosPontos, ...pontosAtuais].slice(0, 12).map((p, idx) => ({ ...p, prefixo: `PONTO DE ATENÇÃO ${idx + 1}` }));
  if (pontosComb.length > 0) dossieBase.pontosAtencao = pontosComb;

  const chkForense = (Array.isArray(forensicRaw.checklistForense) ? forensicRaw.checklistForense : [])
    .filter((c: any) => c && typeof c === "object")
    .map((c: any) => ({
      categoria: textoLimpoEdge(c.categoria),
      descricao: textoLimpoEdge(c.descricao),
      referencia: textoLimpoEdge(c.referencia || c.clausula) || undefined,
    }))
    .filter((c: any) => Boolean(c.categoria) && Boolean(c.descricao) && !ehPlaceholderGenericoEdge(c.descricao));
  if (chkForense.length >= 2) dossieBase.checklistCategorizado = chkForense;

  dossieBase.auditoriaAprofundada = true;
  merged.dossieExecutivo = dossieBase;
  return merged;
}

async function forwardToSupabaseEdge(req: express.Request, res: express.Response) {
  try {
    const targetUrl = `${SUPABASE_URL_DEFAULT.replace(/\/+$/, "")}/functions/v1${req.originalUrl}`;
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      apikey: req.headers["apikey"] ? String(req.headers["apikey"]) : SUPABASE_ANON_KEY_DEFAULT,
    };
    if (req.headers.authorization) {
      headers["Authorization"] = String(req.headers.authorization);
    }

    const bodyObj = req.body && typeof req.body === "object" ? { ...req.body } : {};
    if (bodyObj.aiConfig) {
      bodyObj.aiConfig = {
        ...bodyObj.aiConfig,
        model: normalizeModelForRemoteEdge(bodyObj.aiConfig.provider || "gemini", bodyObj.aiConfig.model),
      };
    }

    const fetchOpts: RequestInit = {
      method: req.method,
      headers,
    };
    if (req.method !== "GET" && req.method !== "HEAD") {
      fetchOpts.body = JSON.stringify(bodyObj);
    }

    const edgeResp = await fetch(targetUrl, fetchOpts);
    const contentType = edgeResp.headers.get("content-type") || "application/json";
    res.status(edgeResp.status).setHeader("Content-Type", contentType);
    const buffer = Buffer.from(await edgeResp.arrayBuffer());
    return res.send(buffer);
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || "Erro ao encaminhar requisição para a Edge Function." });
  }
}

const app = express();

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    runtime: "vercel-serverless-node",
    chavesIaCriptografadas: Boolean(process.env.AI_KEYS_ENCRYPTION_KEY),
  });
});

app.post("/api/user-config", async (req, res) => {
  try {
    const authHeader = String(req.headers.authorization || "");
    if (!authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "Faça login para salvar suas configurações de IA." });
    }

    const token = authHeader.slice(7);
    const userId = getUserIdFromJwt(token);
    if (!userId) {
      return res.status(401).json({ error: "Sessão inválida. Entre novamente." });
    }

    const corpo = req.body || {};
    const permitidos = [
      "active_provider",
      "gemini_key",
      "gemini_model",
      "openai_key",
      "openai_model",
      "anthropic_key",
      "anthropic_model",
      "deepseek_key",
      "deepseek_model",
    ];

    const linha: Record<string, any> = { user_id: userId, updated_at: new Date().toISOString() };
    for (const campo of permitidos) {
      if (corpo[campo] !== undefined) linha[campo] = corpo[campo];
    }

    const userCached = userConfigCache.get(userId) || {};
    const providerKeyMap: Array<[string, string]> = [
      ["gemini", String(linha.gemini_key || "").trim()],
      ["openai", String(linha.openai_key || "").trim()],
      ["anthropic", String(linha.anthropic_key || "").trim()],
      ["deepseek", String(linha.deepseek_key || "").trim()],
    ];
    for (const [prov, k] of providerKeyMap) {
      if (k && k.length > 10 && !estaCriptografado(k)) {
        userCached[prov] = k;
        lastVerifiedProviderKey.set(prov, k);
      }
    }
    userConfigCache.set(userId, userCached);

    const chaveMestra = derivarChaveMestra(process.env.AI_KEYS_ENCRYPTION_KEY || "");
    const cifrada = criptografarConfiguracao(linha, chaveMestra);

    const resp = await fetch(`${SUPABASE_URL_DEFAULT.replace(/\/+$/, "")}/rest/v1/configuracoes_usuario`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY_DEFAULT,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        Prefer: "resolution=merge-duplicates,return=minimal",
      },
      body: JSON.stringify(cifrada),
    });

    if (!resp.ok) {
      const detalhe = await resp.text().catch(() => "");
      console.error("[vercel/user-config] Supabase recusou a gravação:", resp.status, detalhe.slice(0, 300));
      return res.status(502).json({ error: `Não foi possível salvar no banco (HTTP ${resp.status}).` });
    }

    const mascaradas: Record<string, string> = {};
    for (const campo of CAMPOS_SECRETOS) {
      if (typeof linha[campo] === "string") mascaradas[campo] = mascararSegredo(linha[campo]);
    }

    return res.json({ success: true, criptografado: Boolean(chaveMestra), chaves: mascaradas });
  } catch (error: any) {
    return res.status(500).json({ error: `Erro ao salvar configuração: ${error?.message || "desconhecido"}` });
  }
});

app.post("/api/upload-chunk/init", (req, res) => {
  pruneExpiredChunkUploads();
  const uploadId = `up_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  chunkUploads.set(uploadId, {
    name: String(req.body?.name || "arquivo.pdf"),
    type: String(req.body?.type || "application/pdf"),
    chunks: new Map(),
    totalChunks: 0,
    createdAt: Date.now(),
  });
  res.json({ uploadId });
});

app.post("/api/upload-chunk", (req, res) => {
  const { uploadId, chunkIndex, totalChunks, chunkBase64 } = req.body || {};
  const session = chunkUploads.get(String(uploadId || ""));
  if (!session) {
    return res.status(404).json({ error: "Sessão de upload não encontrada." });
  }
  session.chunks.set(Number(chunkIndex), String(chunkBase64 || ""));
  session.totalChunks = Math.max(session.totalChunks, Number(totalChunks) || 0);
  return res.json({ received: true, chunkIndex });
});

const handleAiStatus = async (req: express.Request, res: express.Response) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.json({
      configured: false,
      message: "Nenhuma chave de API configurada. Acesse 'IA & Modelos' e salve sua chave.",
    });
  }

  if (serverAi.provider === "gemini") {
    const disponiveis = await discoverServerGeminiModels(serverAi.apiKey);
    const normModel = normalizeServerGeminiModel(serverAi.model);
    const cadeia = chooseServerGeminiChain(normModel, disponiveis);
    const servido = disponiveis ? disponiveis.includes(normModel) : null;
    return res.json({
      configured: true,
      provider: "gemini",
      model: normModel,
      modeloServidoPelaChave: servido,
      modelosDisponiveis: disponiveis,
      cadeiaQueSeraUsada: cadeia,
    });
  }

  return res.json({
    configured: true,
    provider: serverAi.provider,
    model: serverAi.model,
    modeloServidoPelaChave: true,
    modelosDisponiveis: [serverAi.model],
    cadeiaQueSeraUsada: [serverAi.model],
  });
};
app.get("/api/ai-status", handleAiStatus);
app.post("/api/ai-status", handleAiStatus);

app.post("/api/chat/title", (req, res) => {
  const msg = String(req.body?.message || "").trim();
  const clean = msg.replace(/\s+/g, " ").slice(0, 38);
  res.json({ title: clean || "Nova Conversa" });
});

app.post("/api/chat", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const messages = Array.isArray(req.body?.messages) ? req.body.messages : [];
    const companyData = req.body?.companyData;
    const activeEdital = req.body?.activeEditalAnalysis;

    const preparedChatAttachments: PreparedAttachmentPart[] = [];
    const formattedHistory = [];
    for (const m of messages) {
      const parts: any[] = [];
      if (m.attachment && (m.attachment.data || m.attachment.uploadId)) {
        const prepared = await fileAttachmentToPartAsync(
          {
            name: m.attachment.name,
            type: m.attachment.type,
            base64: m.attachment.data,
            uploadId: m.attachment.uploadId,
          },
          100_000
        );
        if (prepared) {
          preparedChatAttachments.push(prepared);
          parts.push(prepared.part);
        }
      }
      parts.push({ text: m.content || "Analise o documento anexado." });
      formattedHistory.push({
        role: m.role === "assistant" ? "model" : "user",
        parts,
      });
    }

    const editalCompacto = activeEdital
      ? (() => {
          const { rawText, ...resto } = activeEdital;
          return resto;
        })()
      : null;

    const systemInstruction = `Você é a HORASIS AI, Assessora e Consultora Inteligente de Licitações e Pregões Eletrônicos (Lei Federal nº 14.133/2021).
Responda de forma clara, direta, prática e bem estruturada em português do Brasil. Não use fórmulas em LaTeX ($$ ou \\text).
${
  companyData
    ? `\nDados da Empresa do Usuário:\n- Razão Social: ${companyData.razonSocial || ""}\n- CNPJ: ${companyData.cnpj || ""}\n- Representante: ${companyData.representativeName || ""}`
    : ""
}
${editalCompacto ? `\nEdital Selecionado nesta Conversa:\n${JSON.stringify(editalCompacto, null, 2)}` : ""}`;

    const reply = await runServerLLMCall({
      aiConfig: serverAi,
      contents: formattedHistory,
      systemInstruction,
      preparedAttachments: preparedChatAttachments,
    });

    return res.json({ reply });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao processar o chat na IA." });
  }
});

app.post("/api/analyze-cert", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const bodyObj = req.body || {};
    const fileBase64 = bodyObj.fileBase64 || bodyObj.base64 || bodyObj.data;
    const fileName = bodyObj.fileName || bodyObj.name || "documento.pdf";
    const fileType = bodyObj.fileType || bodyObj.type || "application/pdf";
    const docName = bodyObj.docName || bodyObj.name || fileName;

    const parts: any[] = [];
    const preparedFile = await fileAttachmentToPartAsync(
      {
        base64: fileBase64,
        name: fileName,
        type: fileType,
        uploadId: bodyObj.uploadId,
      },
      80_000
    );
    if (preparedFile) parts.push(preparedFile.part);

    parts.push({
      text: `Analise esta certidão/documento empresarial ("${docName}", arquivo "${fileName}") e retorne EXCLUSIVAMENTE um JSON válido com os campos:
{
  "documentName": "Nome oficial padronizado da certidão/documento identificado no conteúdo",
  "emissionDate": "YYYY-MM-DD ou vazio se não constar",
  "expirationDate": "YYYY-MM-DD (se constar prazo como 'válida por 90 dias' ou '180 dias', some os dias à data de emissão e retorne YYYY-MM-DD; se for permanente como CNPJ ou Contrato Social, retorne \"\")",
  "suggestedNotes": "Resumo curto de 1 a 2 frases do que comprova em licitações",
  "documentMatchesRow": true,
  "validationFeedback": "Frase confirmando a validade e compatibilidade do documento",
  "extractedCompanyData": {
    "razonSocial": "",
    "cnpj": "",
    "address": "",
    "phone": "",
    "email": "",
    "representativeName": "",
    "representativeCpf": ""
  }
}`,
    });

    const rawText = await runServerLLMCall({
      aiConfig: serverAi,
      contents: parts,
      jsonMode: true,
      preparedAttachments: preparedFile ? [preparedFile] : [],
    });

    const parsed = cleanAndParseJsonServer(rawText);
    return res.json({ result: parsed });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao analisar certidão na IA." });
  }
});

app.post("/api/generate-cert-description", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const name = String(req.body?.name || "Certidão").trim();
    const reply = await runServerLLMCall({
      aiConfig: serverAi,
      contents: [
        {
          text: `Explique em 1 frase curta (máximo 140 caracteres), direta e técnica para que serve o documento/certidão "${name}" em licitações públicas no Brasil.`,
        },
      ],
    });
    return res.json({ description: reply.trim() });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao gerar descrição da certidão." });
  }
});

app.post("/api/generate-document", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const { docType, analysisData, companyData, extraInstructions, uploadedTemplateText, proposalDetails } =
      req.body || {};
    let prompt = "";
    if (docType === "proposal") {
      const details = proposalDetails || {};
      const items = details.proposalItems || [];
      const itemsListText = items
        .map(
          (it: any, idx: number) =>
            `| ${idx + 1} | ${it.description} | ${it.quantity} | ${it.brandModel} | R$ ${it.unitValue} | R$ ${it.totalValue} |`
        )
        .join("\n");
      prompt = `Gere uma PROPOSTA COMERCIAL formal para licitação pública em Markdown profissional, cabendo em 1 folha A4:
- Empresa: ${companyData?.razonSocial || "[RAZÃO SOCIAL DA EMPRESA]"} | CNPJ: ${companyData?.cnpj || "[CNPJ DA EMPRESA]"}
- Endereço: ${companyData?.address || "[ENDEREÇO]"} | Tel: ${companyData?.phone || "[TELEFONE]"} | E-mail: ${companyData?.email || "[E-MAIL]"}
- Representante Legal: ${companyData?.representativeName || "[REPRESENTANTE LEGAL]"} | CPF: ${companyData?.representativeCpf || "[CPF]"}
- Dados Bancários: ${companyData?.bankDetails || "[DADOS BANCÁRIOS]"}
- Certame: ${details.proposalDispensa || ""} | Processo: ${details.proposalProcesso || ""} | Órgão: ${details.proposalOrgao || ""}
- Objeto: ${details.proposalObject || analysisData?.descricaoProduto || ""}
- Itens:\n${itemsListText}
- Valor Total Global: R$ ${details.totalValueGlobal || "0,00"} (${details.totalValueExtenso || ""})
- Validade: ${details.valPrazo || "60 dias"} | Pagamento: ${details.valPgto || "30 dias"} | Entrega: ${details.valEntrega || "Conforme edital"} | Local: ${details.valLocal || "Conforme edital"}
- Instruções adicionais: ${extraInstructions || "Nenhuma"}
Finalize com o bloco de assinatura centralizado de 3 linhas (Linha, Nome em negrito, Representante Legal / Titular, CPF | CNPJ). Retorne apenas o Markdown do documento.`;
    } else {
      prompt = `Redija o documento licitatório "${
        docType === "joint_declaration"
          ? "DECLARAÇÃO CONJUNTA DE HABILITAÇÃO (LEI 14.133/2021)"
          : uploadedTemplateText || "DECLARAÇÃO DE REGULARIDADE"
      }" em Markdown formal para 1 página A4.
Empresa: ${companyData?.razonSocial || "[RAZÃO SOCIAL DA EMPRESA]"}, CNPJ ${companyData?.cnpj || "[CNPJ DA EMPRESA]"}, Representante ${companyData?.representativeName || "[REPRESENTANTE LEGAL]"}, CPF ${companyData?.representativeCpf || "[CPF]"}.
Instruções extras: ${extraInstructions || "Nenhuma"}.
Finalize com assinatura formal de 3 linhas. Retorne apenas o documento em Markdown.`;
    }

    const markdown = await runServerLLMCall({
      aiConfig: serverAi,
      contents: [{ text: prompt }],
    });

    return res.json({
      markdown: markdown.replace(/^```markdown\s*/i, "").replace(/^```\s*/i, "").replace(/```$/i, "").trim(),
      title: docType === "proposal" ? proposalDetails?.proposalFileTitle || "Proposta Comercial.md" : undefined,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao gerar documento na IA." });
  }
});

app.post("/api/compare-products", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const { requiredSpecs, candidateProducts } = req.body || {};
    const list = Array.isArray(candidateProducts) ? candidateProducts : [];
    const results = await Promise.all(
      list.map(async (productModel: string) => {
        const prompt = `Compare rigorosamente o produto candidato "${productModel}" com as especificações exigidas no edital:
"${requiredSpecs}"
Retorne EXCLUSIVAMENTE um JSON válido no formato:
{
  "productName": "${productModel}",
  "matchStatus": "ATENDE" | "ATENDE_PARCIALMENTE" | "NAO_ATENDE",
  "suitabilityScore": 85,
  "specsAnalysis": [
    { "requirement": "...", "foundSpecText": "...", "status": "ATENDE" | "DIVERGENTE" | "NAO_ENCONTRADO", "comment": "..." }
  ],
  "pros": ["..."],
  "cons": ["..."],
  "conclusion": "..."
}`;
        const raw = await runServerLLMCall({
          aiConfig: serverAi,
          contents: [{ text: prompt }],
          jsonMode: true,
        });
        return {
          originalName: productModel,
          success: true,
          data: cleanAndParseJsonServer(raw),
          sources: [],
        };
      })
    );
    return res.json({ results });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao comparar produtos na IA." });
  }
});

app.post("/api/analyze-competitor", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const { competitorName, competitorDocumentText, fileBase64, fileType, files, editalText, focusItems } =
      req.body || {};
    const rawFiles = [
      ...(Array.isArray(files) ? files : []),
      ...(fileBase64 ? [{ base64: fileBase64, type: fileType }] : []),
    ];
    const preparedFiles = await prepareAttachmentParts(rawFiles, DEFAULT_DOCUMENT_CHAR_BUDGET);
    const parts: any[] = preparedFiles.map((p) => p.part);
    const safeCompetitorText = competitorDocumentText
      ? compactTextForTokenBudget(String(competitorDocumentText), 60_000, "Proposta do Concorrente").text
      : "";
    parts.push({
      text: `Você é um Advogado Especialista em Licitações Públicas (Lei 14.133/2021). Audite a proposta/documentação do concorrente "${competitorName || "Concorrente"}" contra o Edital (${editalText || "regras gerais da Lei 14.133/2021"}). Foco: ${focusItems || "Análise Completa"}.
${safeCompetitorText ? `\nTexto do Concorrente:\n${safeCompetitorText}` : ""}
Retorne EXCLUSIVAMENTE um JSON válido com:
{
  "competitorName": "...",
  "isCompliant": false,
  "irregularidadesEncontradas": [
    { "campoExigido": "...", "propostaConcorrente": "...", "gravidade": "ALTA | MÉDIA | BAIXA", "baseLegal": "...", "impacto": "..." }
  ],
  "pontosFortesConcorrente": ["..."],
  "modeloRecurso": "Peça completa de Recurso Administrativo em Markdown...",
  "analiseEstiloMarkdown": "Relatório completo da auditoria em Markdown..."
}`,
    });

    const raw = await runServerLLMCall({
      aiConfig: serverAi,
      contents: parts,
      jsonMode: true,
      preparedAttachments: preparedFiles,
    });
    return res.json({ analysis: cleanAndParseJsonServer(raw) });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao analisar concorrente na IA." });
  }
});

app.get("/api/pncp/contratacao", async (req, res) => {
  try {
    const numeroControle = String(req.query.numeroControle || "");
    const cnpj = String(req.query.cnpj || "").replace(/\D/g, "");
    const ano = String(req.query.ano || "");
    const sequencial = String(req.query.sequencial || "");
    const alvo =
      parseNumeroControlePncpServer(numeroControle) ||
      (cnpj.length === 14 && ano && sequencial ? { cnpj, ano, sequencial } : null);

    if (!alvo) {
      return res.status(400).json({ error: "Informe um link ou número de controle PNCP válido." });
    }

    const pacote = await buscarPacotePncpNoServidor(alvo, { baixarArquivos: false });
    if (!pacote.detalhe && pacote.itens.length === 0) {
      return res.status(404).json({ error: "Contratação não encontrada no PNCP." });
    }
    return res.json({ contratacao: pacote.detalhe, itens: pacote.itens, alvo });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || "Erro ao consultar contratação no PNCP." });
  }
});

app.post("/api/analyze-edital", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const {
      textInput,
      fileBase64,
      fileName,
      fileType,
      attachments,
      attachedFiles,
      files,
      selectedItems,
      numeroControlePNCP,
      explicitSelection,
    } = req.body || {};

    const allFiles: any[] = [
      ...(Array.isArray(attachments) ? attachments : []),
      ...(Array.isArray(attachedFiles) ? attachedFiles : []),
      ...(Array.isArray(files) ? files : []),
      ...(fileBase64 ? [{ base64: fileBase64, name: fileName, type: fileType }] : []),
    ];

    let rawTextInput = String(textInput || "");
    const pncpAlvo = parseNumeroControlePncpServer(`${numeroControlePNCP || ""}\n${rawTextInput}`);
    const selecaoExplicita = Boolean(explicitSelection);

    let pacoteServidorPncp: Awaited<ReturnType<typeof buscarPacotePncpNoServidor>> | null = null;
    if (pncpAlvo) {
      const precisaBaixarArquivos = allFiles.length === 0 && !selecaoExplicita;
      const precisaDadosOficiais = !rawTextInput.includes("DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP");
      if (precisaBaixarArquivos || precisaDadosOficiais) {
        const pacote = await buscarPacotePncpNoServidor(pncpAlvo, {
          baixarArquivos: precisaBaixarArquivos,
        }).catch(() => null);
        if (pacote) {
          pacoteServidorPncp = pacote;
          if (precisaBaixarArquivos && pacote.arquivosBaixados.length > 0) {
            allFiles.push(...pacote.arquivosBaixados);
          }
          if (precisaDadosOficiais && pacote.textoOficial) {
            rawTextInput = [rawTextInput.trim(), pacote.textoOficial].filter(Boolean).join("\n\n");
          }
        }
      }
    }

    const textInputBudget =
      allFiles.length > 0
        ? Math.min(40_000, Math.floor(DEFAULT_DOCUMENT_CHAR_BUDGET * 0.25))
        : DEFAULT_DOCUMENT_CHAR_BUDGET;
    const safeTextInput = rawTextInput.trim()
      ? compactTextForTokenBudget(rawTextInput, textInputBudget, "Texto do Edital").text
      : "";
    const attachmentsBudget = Math.max(40_000, DEFAULT_DOCUMENT_CHAR_BUDGET - safeTextInput.length);

    const preparedFiles = await prepareAttachmentParts(allFiles, attachmentsBudget);
    if (preparedFiles.length === 0 && !safeTextInput.trim()) {
      return res.status(400).json({
        error:
          "Nenhum documento PDF ou texto legível foi encontrado para análise. Verifique se os arquivos marcados estão em formato PDF ou TXT.",
      });
    }

    const parts: any[] = preparedFiles.map((p) => p.part);

    parts.push({
      text: buildEditalAnalysisPrompt(safeTextInput, selectedItems),
    });

    const rawJson = await runServerLLMCall({
      aiConfig: serverAi,
      contents: parts,
      jsonMode: true,
      preparedAttachments: preparedFiles,
    });

    const parsed = cleanAndParseJsonServer(rawJson);
    let normalized = normalizeEditalAnalysisObject(parsed, rawTextInput);

    try {
      const forensicParts: any[] = preparedFiles.map((p) => p.part);
      forensicParts.push({
        text: buildDossieForensicAuditPromptEdge(safeTextInput, normalized, selectedItems),
      });
      const rawForensicJson = await runServerLLMCall({
        aiConfig: serverAi,
        contents: forensicParts,
        jsonMode: true,
        preparedAttachments: preparedFiles,
      });
      const parsedForensic = cleanAndParseJsonServer(rawForensicJson);
      normalized = mergeForensicAuditEdge(normalized, parsedForensic);
    } catch (forensicErr: any) {
      console.warn("[api/analyze-edital] Passada 2 falhou, mantendo Passada 1:", forensicErr?.message || forensicErr);
      if (normalized.dossieExecutivo && typeof normalized.dossieExecutivo === "object") {
        normalized.dossieExecutivo.auditoriaAprofundada = false;
      }
    }

    if (pacoteServidorPncp?.detalhe) {
      const ident = normalized.identificacaoCertame || (normalized.identificacaoCertame = {});
      const atual = String(ident.dataHoraSessao || "");
      const temDataReconhecivel = /\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/.test(atual);
      if (!temDataReconhecivel) {
        const rawPncpDate =
          pacoteServidorPncp.detalhe.dataEncerramentoProposta ||
          pacoteServidorPncp.detalhe.dataAberturaProposta;
        if (rawPncpDate) {
          const dt = new Date(rawPncpDate);
          if (!isNaN(dt.getTime())) {
            const dd = String(dt.getDate()).padStart(2, "0");
            const mo = String(dt.getMonth() + 1).padStart(2, "0");
            const yyyy = dt.getFullYear();
            const hh = String(dt.getHours()).padStart(2, "0");
            const mi = String(dt.getMinutes()).padStart(2, "0");
            ident.dataHoraSessao = `${dd}/${mo}/${yyyy} ${hh}:${mi}`;
          }
        }
      }
      if (pacoteServidorPncp.numeroControle) {
        ident.idContratacaoPNCP = ident.idContratacaoPNCP || pacoteServidorPncp.numeroControle;
        normalized.idContratacaoPNCP = normalized.idContratacaoPNCP || pacoteServidorPncp.numeroControle;
      }
      if (pacoteServidorPncp.linkPNCP) {
        ident.linkPNCP = ident.linkPNCP || pacoteServidorPncp.linkPNCP;
        normalized.linkPNCP = normalized.linkPNCP || pacoteServidorPncp.linkPNCP;
      }
    }
    return res.json({ analysis: normalized });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao analisar o edital na IA." });
  }
});

app.post("/api/deepen-dossie", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }
  try {
    const { analysis, textInput, attachments, attachedFiles, files, selectedItems, numeroControlePNCP } = req.body || {};
    if (!analysis || typeof analysis !== "object") {
      return res.status(400).json({ error: "Análise base do dossiê não enviada." });
    }
    const allFiles: any[] = [
      ...(Array.isArray(attachments) ? attachments : []),
      ...(Array.isArray(attachedFiles) ? attachedFiles : []),
      ...(Array.isArray(files) ? files : []),
    ];
    let rawTextInput = String(textInput || "");
    const pncpId = numeroControlePNCP || analysis?.identificacaoCertame?.idContratacaoPNCP || analysis?.idContratacaoPNCP || "";
    const pncpAlvo = parseNumeroControlePncpServer(`${pncpId}\n${rawTextInput}`);
    if (pncpAlvo && allFiles.length === 0 && rawTextInput.trim().length < 2500) {
      const pacote = await buscarPacotePncpNoServidor(pncpAlvo, { baixarArquivos: true }).catch(() => null);
      if (pacote) {
        if (pacote.arquivosBaixados.length > 0) allFiles.push(...pacote.arquivosBaixados);
        if (pacote.textoOficial && !rawTextInput.includes("DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP")) {
          rawTextInput = [rawTextInput.trim(), pacote.textoOficial].filter(Boolean).join("\n\n");
        }
      }
    }
    const textInputBudget = allFiles.length > 0 ? Math.min(55_000, Math.floor(DEFAULT_DOCUMENT_CHAR_BUDGET * 0.28)) : DEFAULT_DOCUMENT_CHAR_BUDGET;
    const safeTextInput = rawTextInput.trim() ? compactTextForTokenBudget(rawTextInput, textInputBudget, "Texto do Edital").text : "";
    const attachmentsBudget = Math.max(50_000, DEFAULT_DOCUMENT_CHAR_BUDGET - safeTextInput.length);
    const preparedFiles = await prepareAttachmentParts(allFiles, attachmentsBudget);
    if (preparedFiles.length === 0 && safeTextInput.trim().length < 150) {
      return res.status(400).json({
        error: "Para aprofundar este dossiê, anexe novamente o PDF do edital/TR ou informe o texto completo.",
      });
    }
    const forensicParts: any[] = preparedFiles.map((p) => p.part);
    forensicParts.push({ text: buildDossieForensicAuditPromptEdge(safeTextInput, analysis, selectedItems) });
    const rawForensicJson = await runServerLLMCall({
      aiConfig: serverAi,
      contents: forensicParts,
      jsonMode: true,
      preparedAttachments: preparedFiles,
    });
    const parsedForensic = cleanAndParseJsonServer(rawForensicJson);
    const enriched = mergeForensicAuditEdge(analysis, parsedForensic);
    return res.json({ analysis: enriched });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao aprofundar o dossiê forense na IA." });
  }
});

// ─── Portão temporário de acesso (Piloto Automático IA em produção) ─────────
const AUTOPILOT_GATE_SALT = "aip-autopilot-temp-gate-v1";
const AUTOPILOT_GATE_DEFAULT_HASH = "7f5c732ec2e90f3a96ee1cdb7d024f2dde2f9d6dbd597e6cd8dbc5857e3c4af0";
const AUTOPILOT_GATE_MAX_ATTEMPTS = 8;
const AUTOPILOT_GATE_WINDOW_MS = 5 * 60_000;
const AUTOPILOT_GATE_SESSION_TTL_MS = 12 * 60 * 60_000;

const autopilotGateFailedAttempts = new Map<string, { count: number; resetAt: number }>();
const autopilotGateSessions = new Map<string, number>();

function obterIpRequisicaoAutopilot(req: express.Request): string {
  const xff = req.headers["x-forwarded-for"];
  const raw = Array.isArray(xff) ? xff[0] : typeof xff === "string" ? xff.split(",")[0] : "";
  return (raw || req.socket?.remoteAddress || "local").trim();
}

function limparSessoesETentativasAutopilotExpiradas(agora: number): void {
  if (autopilotGateFailedAttempts.size > 200) {
    for (const [ip, info] of autopilotGateFailedAttempts.entries()) {
      if (info.resetAt <= agora) autopilotGateFailedAttempts.delete(ip);
    }
  }
  if (autopilotGateSessions.size > 200) {
    for (const [tok, exp] of autopilotGateSessions.entries()) {
      if (exp <= agora) autopilotGateSessions.delete(tok);
    }
  }
}

function verificarSenhaAutopilotServidor(candidata: string): boolean {
  const limpa = String(candidata || "").trim();
  if (!limpa || limpa.length > 64) return false;

  const overrideEnv = String(process.env.AUTOPILOT_ACCESS_PASSCODE || "").trim();
  if (overrideEnv) {
    const a = createHash("sha256").update(limpa, "utf-8").digest();
    const b = createHash("sha256").update(overrideEnv, "utf-8").digest();
    return timingSafeEqual(a, b);
  }

  const derivado = scryptSync(limpa, AUTOPILOT_GATE_SALT, 32);
  const esperado = Buffer.from(AUTOPILOT_GATE_DEFAULT_HASH, "hex");
  return derivado.length === esperado.length && timingSafeEqual(derivado, esperado);
}

app.post("/api/autopilot/access/verify", (req, res) => {
  const agora = Date.now();
  limparSessoesETentativasAutopilotExpiradas(agora);
  const ip = obterIpRequisicaoAutopilot(req);
  const registro = autopilotGateFailedAttempts.get(ip);

  if (registro && registro.resetAt > agora && registro.count >= AUTOPILOT_GATE_MAX_ATTEMPTS) {
    const segundosRestantes = Math.max(1, Math.ceil((registro.resetAt - agora) / 1000));
    return res.status(429).json({
      ok: false,
      error: `Muitas tentativas incorretas. Aguarde ${Math.ceil(segundosRestantes / 60)} min e tente novamente.`,
      retryAfterSeconds: segundosRestantes,
    });
  }

  const senha = typeof req.body?.senha === "string" ? req.body.senha : "";
  if (!senha.trim()) {
    return res.status(400).json({ ok: false, error: "Informe a senha de acesso." });
  }

  if (!verificarSenhaAutopilotServidor(senha)) {
    const proximoCount = registro && registro.resetAt > agora ? registro.count + 1 : 1;
    const proximoResetAt = registro && registro.resetAt > agora ? registro.resetAt : agora + AUTOPILOT_GATE_WINDOW_MS;
    autopilotGateFailedAttempts.set(ip, { count: proximoCount, resetAt: proximoResetAt });

    if (proximoCount >= AUTOPILOT_GATE_MAX_ATTEMPTS) {
      const segundosRestantes = Math.max(1, Math.ceil((proximoResetAt - agora) / 1000));
      return res.status(429).json({
        ok: false,
        error: `Muitas tentativas incorretas. Aguarde ${Math.ceil(segundosRestantes / 60)} min e tente novamente.`,
        retryAfterSeconds: segundosRestantes,
      });
    }

    return res.status(401).json({ ok: false, error: "Senha incorreta. Tente novamente." });
  }

  autopilotGateFailedAttempts.delete(ip);
  const token = randomBytes(32).toString("hex");
  autopilotGateSessions.set(token, agora + AUTOPILOT_GATE_SESSION_TTL_MS);
  return res.json({ ok: true, token });
});

app.post("/api/autopilot/access/logout", (req, res) => {
  const auth = String(req.headers.authorization || "");
  const headerToken = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const bodyToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
  const token = headerToken || bodyToken;
  if (token) {
    autopilotGateSessions.delete(token);
  }
  return res.json({ ok: true });
});

// ─── Extrator seguro de metadados de produtos (Cotação Manual estilo Google Shopping) ─
const LINK_EXTRACT_RATE_LIMIT_MAX = 30;
const LINK_EXTRACT_RATE_WINDOW_MS = 60_000;
const linkExtractRateMap = new Map<string, { count: number; resetAt: number }>();

type OrigemColetaMarketplace = "direta" | "fallback_web";

interface DadosExtraidosMarketplace {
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

interface ResultadoExtracaoLink {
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

function ehIpPrivadoOuReservado(ip: string): boolean {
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

async function validarUrlPublicaMarketplace(rawUrl: string): Promise<URL> {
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

function decodificarEntidadesHtml(str: string): string {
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

function limparHtmlParaTexto(raw: string, maxLen = 260): string {
  const semTags = String(raw || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
  return decodificarEntidadesHtml(semTags).slice(0, maxLen).trim();
}

function normalizarTextoSimples(raw: string): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function inferirFornecedorDeHost(hostname: string): string {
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

function ehTituloBloqueioOuGenerico(rawTitulo: string, fornecedor = ""): boolean {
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

function ehUrlBloqueioRedirect(url: URL): boolean {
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

function ehImagemGenericaOuLogo(imgUrl: string): boolean {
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

function ehLinkAnuncioRedirecionador(url: URL): boolean {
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

function extrairAsinAmazon(url: URL): string {
  const matchPath = url.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\b/i);
  if (matchPath?.[1]) return matchPath[1].toUpperCase();
  const innerUrl = url.searchParams.get("url");
  if (innerUrl) {
    const matchInner = innerUrl.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})\b/i);
    if (matchInner?.[1]) return matchInner[1].toUpperCase();
  }
  return "";
}

function limparUrlMarketplace(url: URL): URL {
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

function inferirTituloDoSlugUrl(url: URL): string {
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

function parsePrecoExtraido(raw: unknown): number {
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
async function desembrulharELimparUrlMarketplace(urlInicial: URL): Promise<URL> {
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

interface CandidatoComparador {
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
function montarConsultasComparador(referenciaTexto: string): string[] {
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
function pontuarCandidatoComparador(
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

function parseCardsComparadorHtml(html: string): CandidatoComparador[] {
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

async function verificarImagemPublicaAcessivel(rawImgUrl: string): Promise<string> {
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
async function extrairProdutoMarketplacePorLink(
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

app.post("/api/cotacao-manual/extrair-link", async (req, res) => {
  const agora = Date.now();
  const ip = obterIpRequisicaoAutopilot(req);
  const reg = linkExtractRateMap.get(ip);
  if (reg && reg.resetAt > agora && reg.count >= LINK_EXTRACT_RATE_LIMIT_MAX) {
    return res.status(429).json({
      ok: false,
      error: "Muitas coletas de links em sequência. Aguarde alguns segundos e tente novamente.",
    });
  }
  linkExtractRateMap.set(ip, {
    count: reg && reg.resetAt > agora ? reg.count + 1 : 1,
    resetAt: reg && reg.resetAt > agora ? reg.resetAt : agora + LINK_EXTRACT_RATE_WINDOW_MS,
  });

  const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
  try {
    const resultado = await extrairProdutoMarketplacePorLink(rawUrl);
    return res.json(resultado);
  } catch (err: any) {
    return res.status(400).json({
      ok: false,
      error: err?.message || "Link inválido.",
    });
  }
});

app.all("/api/*splat", (req, res) => {
  return forwardToSupabaseEdge(req, res);
});

export default app;
