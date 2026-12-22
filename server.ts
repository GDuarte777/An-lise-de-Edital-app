import express from "express";
import fs from "node:fs";
import path from "path";
import { fileURLToPath } from "url";
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { GoogleGenAI } from "@google/genai";
import { extrairProdutoMarketplacePorLink } from "./src/server/marketplaceLinkExtractor";
import {
  SINAIS_RELEVANCIA_EDITAL_EXTENDED,
  normalizeSecoesPersonalizadas,
  buildEditalAnalysisPromptV2,
  buildDossieForensicAuditPrompt,
  mergeForensicAuditIntoAnalysis,
} from "./src/utils/dossieForenseServer";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SUPABASE_URL_DEFAULT =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "https://cghlfhndoqohmrrvppjj.supabase.co";
const SUPABASE_ANON_KEY_DEFAULT =
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  "sb_publishable_FWDd-D9L6tGwasm1-qyT1Q_c7T9m_6o";

// ═══════════════════════════════════════════════════════════════════════
// INLINED HELPERS (Zero relative local imports for Vercel Node ESM compatibility)
// ═══════════════════════════════════════════════════════════════════════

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

// ═══════════════════════════════════════════════════════════════════════
// SERVER AI ROUTER & MULTI-ACCOUNT CONFIGURATION
// ═══════════════════════════════════════════════════════════════════════

export interface ServerAiConfig {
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
const lastWorkingModelByKey = new Map<string, string>();
const modelCooldownMap = new Map<string, number>();
const MODEL_COOLDOWN_MS = 2 * 60_000;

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

export const DEFAULT_DOCUMENT_CHAR_BUDGET = Number(process.env.MAX_DOCUMENT_CHARS || 220_000);
export const PROGRESSIVE_COMPACTION_TIERS = [110_000, 55_000, 28_000] as const;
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

export async function extractPdfTextFromBuffer(buffer: Buffer): Promise<{ text: string; numpages: number } | null> {
  const extractor = await loadNodePdfExtractor();
  if (!extractor) return null;
  try {
    return await extractor(buffer);
  } catch (err: any) {
    console.warn("[unpdf] Falha ao extrair texto de PDF:", err?.message || err);
    return null;
  }
}

const SINAIS_RELEVANCIA_EDITAL = SINAIS_RELEVANCIA_EDITAL_EXTENDED;

export function cleanExtractedDocumentText(rawText: string): string {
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

  // Count repeated short lines (typical page headers/footers repeated on every page)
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

export function compactTextForTokenBudget(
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

  // If budget still has room, evenly sample remaining chunks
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

export function isTokenLimitError(err: any): boolean {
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

export function compactGeminiContentsForBudget(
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
    // Fallback: compact every long text part if no separate attachment parts exist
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

export function normalizeServerGeminiModel(model?: string | null): string {
  const clean = (model || "").trim().toLowerCase();
  if (
    !clean ||
    clean.startsWith("gemini-1.") ||
    clean.startsWith("gemini-2.0") ||
    clean.startsWith("gemini-3.5") ||
    clean.startsWith("gemini-3.8") ||
    clean === "gemini-flash-latest" ||
    clean === "gemini-flash-lite-latest" ||
    clean === "gemini-pro" ||
    clean === "gemini-pro-latest"
  ) {
    return "gemini-3.1-flash-lite";
  }
  return clean;
}

export function normalizeModelForRemoteEdge(provider: string, model?: string | null): string {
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
    n.startsWith("gemini-2.0") ||
    n.startsWith("gemini-3.5") ||
    n.startsWith("gemini-3.8") ||
    n === "gemini-flash-latest" ||
    n === "gemini-flash-lite-latest" ||
    n === "gemini-pro-latest" ||
    n.includes("-001") ||
    n.includes("exp") ||
    n.includes("thinking")
  ) {
    return -1;
  }
  if (n === "gemini-2.5-flash") return 215;
  if (n === "gemini-2.5-flash-lite") return 210;
  if (n === "gemini-3.1-flash-lite") return 205;
  if (n === "gemini-4-hydrogen") return 200;
  if (n === "gemini-3-flash") return 195;
  if (n === "gemini-3.1-flash-lite-preview") return 190;
  if (n === "gemini-3-flash-preview") return 185;
  if (n.startsWith("gemini-2.5-flash")) return 180;
  if (n.startsWith("gemini-3") && n.includes("flash-lite")) return 178;
  if (n.startsWith("gemini-3") && n.includes("flash")) return 175;
  if (n.includes("flash-lite")) return 165;
  if (n.includes("flash")) return 160;
  if (n === "gemini-2.5-pro") return 155;
  if (n === "gemini-3.1-pro-preview" || n === "gemini-4-neon") return 150;
  if (n.includes("pro")) return 120;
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

function isModelInCooldown(apiKey: string, modelName: string): boolean {
  const key = `${apiKey}:${modelName}`;
  const until = modelCooldownMap.get(key);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownMap.delete(key);
    return false;
  }
  return true;
}

function chooseServerGeminiChain(
  preferredModel: string,
  discovered: string[] | null,
  apiKey = ""
): string[] {
  const normPreferred = normalizeServerGeminiModel(preferredModel);
  const lastWorking = apiKey ? lastWorkingModelByKey.get(apiKey) : undefined;
  const defaults = [
    ...(lastWorking ? [lastWorking] : []),
    normPreferred,
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-3-flash-preview",
    "gemini-4-hydrogen",
    "gemini-2.5-pro",
    "gemini-3.1-pro-preview",
  ].filter(Boolean);

  if (!discovered || discovered.length === 0) {
    const uniqueDefaults = Array.from(new Set(defaults));
    if (!apiKey) return uniqueDefaults.slice(0, 8);
    const ready = uniqueDefaults.filter((m) => !isModelInCooldown(apiKey, m));
    const cooling = uniqueDefaults.filter((m) => isModelInCooldown(apiKey, m));
    return [...ready, ...cooling].slice(0, 8);
  }

  const chain: string[] = [];
  if (lastWorking && discovered.includes(lastWorking)) {
    chain.push(lastWorking);
  }
  if (normPreferred && discovered.includes(normPreferred) && !chain.includes(normPreferred)) {
    chain.push(normPreferred);
  }
  for (const m of discovered) {
    if (chain.length >= 10) break;
    if (!chain.includes(m)) chain.push(m);
  }

  if (!apiKey) {
    return chain.slice(0, 8);
  }
  const ready = chain.filter((m) => !isModelInCooldown(apiKey, m));
  const cooling = chain.filter((m) => isModelInCooldown(apiKey, m));
  return [...ready, ...cooling].slice(0, 8);
}

export function isOverloadOr503Error(err: any): boolean {
  const status = Number(err?.status || 0);
  if (status === 503 || status === 500 || status === 502 || status === 504) return true;
  const msg = String(err?.message || err || "").toLowerCase();
  return (
    msg.includes("503") ||
    msg.includes("unavailable") ||
    msg.includes("overloaded") ||
    msg.includes("high demand") ||
    msg.includes("internal error") ||
    msg.includes("backend error") ||
    msg.includes("deadline_exceeded") ||
    msg.includes("service temporarily")
  );
}

export function cleanAndParseJsonServer(text: string): any {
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
  pruneExpiredChunkUploads();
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

function formatarDataPncpServidorBrasilia(value?: string | null): string {
  if (!value) return "";
  const trimmed = String(value).trim();
  if (!trimmed) return "";

  // ISO com fuso explícito (Z ou ±HH:MM) -> converte para America/Sao_Paulo
  const isoTz = trimmed.match(
    /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})/i
  );
  if (isoTz) {
    const dt = new Date(isoTz[0]);
    if (!isNaN(dt.getTime())) {
      try {
        const parts = new Intl.DateTimeFormat("pt-BR", {
          timeZone: "America/Sao_Paulo",
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).formatToParts(dt);
        const get = (type: string) => parts.find((p) => p.type === type)?.value || "";
        const dd = get("day");
        const mo = get("month");
        const yyyy = get("year");
        const hh = get("hour") === "24" ? "00" : get("hour");
        const mi = get("minute");
        if (dd && mo && yyyy && hh && mi) {
          return `${dd}/${mo}/${yyyy} ${hh}:${mi}`;
        }
      } catch {
        // fallback abaixo
      }
    }
  }

  // ISO sem fuso (padrão PNCP já em horário local de Brasília) -> preserva hora exata
  const isoLocal = trimmed.match(/(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (isoLocal) {
    const [, yyyy, mo, dd, hh, mi] = isoLocal;
    if (hh !== undefined && mi !== undefined) {
      return `${dd}/${mo}/${yyyy} ${String(hh).padStart(2, "0")}:${mi}`;
    }
    return `${dd}/${mo}/${yyyy}`;
  }

  // Já está no formato DD/MM/AAAA (com ou sem hora)
  const br = trimmed.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[\s,]+(?:às\s+)?(\d{1,2})[:hH](\d{2}))?/i);
  if (br) {
    const dd = String(br[1]).padStart(2, "0");
    const mo = String(br[2]).padStart(2, "0");
    const yyyy = br[3];
    if (br[4] !== undefined && br[5] !== undefined) {
      return `${dd}/${mo}/${yyyy} ${String(br[4]).padStart(2, "0")}:${br[5]}`;
    }
    return `${dd}/${mo}/${yyyy}`;
  }

  return "";
}

function extrairDatasPncpObjeto(raw: any): {
  dataEncerramentoProposta?: string;
  dataAberturaProposta?: string;
} {
  if (!raw || typeof raw !== "object") return {};
  const enc =
    raw.dataEncerramentoProposta ||
    raw.data_encerramento_proposta ||
    raw.dataFimRecebimentoProposta ||
    raw.data_fim_recebimento_propostas ||
    raw.dataLimiteRecebimentoProposta ||
    raw.data_limite_recebimento_propostas ||
    raw.dataFimVigencia ||
    raw.data_fim_vigencia ||
    undefined;
  const ab =
    raw.dataAberturaProposta ||
    raw.data_abertura_proposta ||
    raw.dataInicioRecebimentoProposta ||
    raw.data_inicio_recebimento_propostas ||
    raw.dataInicioVigencia ||
    raw.data_inicio_vigencia ||
    undefined;
  return {
    dataEncerramentoProposta: enc ? String(enc) : undefined,
    dataAberturaProposta: ab ? String(ab) : undefined,
  };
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
  const consultaUrl = `https://pncp.gov.br/api/consulta/v1/orgaos/${alvo.cnpj}/compras/${alvo.ano}/${seqNum}`;

  const [detalheIntegracao, itensRaw, arquivosRaw] = await Promise.all([
    fetchPncpJsonServer(baseUrl, 12_000),
    fetchPncpJsonServer(`${baseUrl}/itens?pagina=1&tamanhoPagina=500`, 14_000),
    options.baixarArquivos ? fetchPncpJsonServer(`${baseUrl}/arquivos`, 12_000) : Promise.resolve(null),
  ]);

  let detalhe: any | null = detalheIntegracao;
  let datas = extrairDatasPncpObjeto(detalhe);

  // Fallback 1: endpoint /api/consulta/v1/orgaos/{cnpj}/compras/{ano}/{seq}
  if (!detalhe || !datas.dataEncerramentoProposta) {
    const detalheConsulta = await fetchPncpJsonServer(consultaUrl, 10_000);
    if (detalheConsulta && typeof detalheConsulta === "object") {
      const datasConsulta = extrairDatasPncpObjeto(detalheConsulta);
      detalhe = detalhe
        ? {
            ...detalheConsulta,
            ...detalhe,
            dataEncerramentoProposta:
              datas.dataEncerramentoProposta || datasConsulta.dataEncerramentoProposta,
            dataAberturaProposta:
              datas.dataAberturaProposta || datasConsulta.dataAberturaProposta,
          }
        : detalheConsulta;
      datas = extrairDatasPncpObjeto(detalhe);
    }
  }

  // Fallback 2: índice de busca /api/search/ pelo número de controle exato
  if (!datas.dataEncerramentoProposta) {
    const searchJson = await fetchPncpJsonServer(
      `https://pncp.gov.br/api/search/?q=${encodeURIComponent(numeroControle)}&tipos_documento=edital&pagina=1&tam_pagina=5`,
      10_000
    );
    const itemsSearch = Array.isArray(searchJson?.items) ? searchJson.items : [];
    const matchSearch =
      itemsSearch.find(
        (it: any) =>
          String(it?.numero_controle_pncp || "").trim().toLowerCase() === numeroControle.toLowerCase()
      ) || itemsSearch[0];
    if (matchSearch) {
      const datasSearch = extrairDatasPncpObjeto(matchSearch);
      if (datasSearch.dataEncerramentoProposta || datasSearch.dataAberturaProposta) {
        detalhe = {
          ...(detalhe || {}),
          dataEncerramentoProposta:
            datas.dataEncerramentoProposta || datasSearch.dataEncerramentoProposta,
          dataAberturaProposta:
            datas.dataAberturaProposta || datasSearch.dataAberturaProposta,
        };
        datas = extrairDatasPncpObjeto(detalhe);
      }
    }
  }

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
    if (datas.dataEncerramentoProposta) {
      linhas.push(
        `Data de Encerramento das Propostas / Data Limite de Recebimento (PNCP): ${formatarDataPncpServidorBrasilia(datas.dataEncerramentoProposta) || datas.dataEncerramentoProposta}`
      );
    }
    if (datas.dataAberturaProposta) {
      linhas.push(
        `Data de Abertura do Recebimento de Propostas (PNCP): ${formatarDataPncpServidorBrasilia(datas.dataAberturaProposta) || datas.dataAberturaProposta}`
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

  // PDF files: extract textual content first so large PDFs stay well inside Gemini's TPM / token budget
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

      // Só envia como PDF visual se o buffer realmente começar com assinatura %PDF-
      if (formatoBinario !== "pdf") {
        console.warn(
          `[Attachment Guard] "${originalName}" não possui assinatura %PDF- nem texto legível; ignorando para evitar falha na IA.`
        );
        return null;
      }

      // Scanned / image-only PDF fallback (no selectable text layer)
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

  // 1. Client plaintext key: when the user explicitly sends a valid key from the client,
  // update server caches immediately and use ONLY this key so stale/exhausted keys never interfere.
  const hasExplicitClientKey = Boolean(rawKey && rawKey.length > 10 && !estaCriptografado(rawKey));
  if (hasExplicitClientKey) {
    addCandidateKey(rawKey);
    lastVerifiedProviderKey.set(provider, rawKey);
    if (userId) {
      const existing = userConfigCache.get(userId) || {};
      existing[provider] = rawKey;
      userConfigCache.set(userId, existing);
    }
  } else {
    // 2. Server in-memory cache for this authenticated user
    if (userId && userConfigCache.has(userId)) {
      const cachedUserKeys = userConfigCache.get(userId)!;
      addCandidateKey(cachedUserKeys[provider]);
    }

    // 3. Query Supabase configuracoes_usuario for this authenticated user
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
          }
        }
      } catch {
        // ignore DB lookup failure
      }
    }

    // 4. Last verified working key for this provider on this server instance
    addCandidateKey(lastVerifiedProviderKey.get(provider));

    // 5. Environment variables on the server
    if (provider === "gemini") {
      addCandidateKey(process.env.GEMINI_API_KEY);
      addCandidateKey(process.env.VITE_GEMINI_API_KEY);
    } else if (provider === "openai") {
      addCandidateKey(process.env.OPENAI_API_KEY);
    } else if (provider === "deepseek") {
      addCandidateKey(process.env.DEEPSEEK_API_KEY);
    }
  }

  if (candidateKeys.length === 0) {
    return null;
  }

  const chosenModel =
    provider === "gemini"
      ? normalizeServerGeminiModel(rawAiConfig?.model)
      : String(rawAiConfig?.model || "");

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

    // Prepare contents for this API key (using Gemini Files API for large scanned/binary PDFs > 4MB)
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
      const modelsToTry = chooseServerGeminiChain(aiConfig.model, discovered, cleanKey);

      const tried = new Set<string>();
      const queue = [...modelsToTry];
      let compactionTierIndex = 0;
      let nonTokenQuotaFailures = 0;
      let overloadFailures = 0;
      const MAX_QUOTA_ROTATIONS = 4;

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
            lastWorkingModelByKey.set(cleanKey, modelName);
            modelCooldownMap.delete(`${cleanKey}:${modelName}`);
            return sanitizeServerAiText(response.text);
          }
        } catch (err: any) {
          lastError = err;
          const errMsg = String(err?.message || "");
          const errLower = errMsg.toLowerCase();

          // If the API key itself is invalid (401/403 API_KEY_INVALID), move immediately to the next candidate key
          if (
            err?.status === 401 ||
            err?.status === 403 ||
            errMsg.includes("API_KEY_INVALID") ||
            errMsg.includes("API key not valid")
          ) {
            break;
          }

          // Token / TPM / Payload size overflow: automatically compact text and retry the SAME model & key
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
            // No more text left to compact — stop immediately instead of rotating models/keys with the same oversized payload
            tokenLimitExhausted = true;
            break;
          }

          // Zero-quota project key (limit: 0) — move to next candidate key if any
          if (errLower.includes("limit: 0") || errLower.includes("limit '0'") || errLower.includes('limit: "0"')) {
            break;
          }

          // Self-heal if Google's 404 error recommends a replacement model ("Please update your code to use models/<name>")
          const suggestedMatch = errMsg.match(/use\s+models\/([a-zA-Z0-9._-]+)/i);
          if (suggestedMatch && suggestedMatch[1]) {
            const suggestedModel = suggestedMatch[1].trim();
            if (!tried.has(suggestedModel)) {
              queue.unshift(suggestedModel);
            }
          }

          // 503 / Overloaded / 500 Backend error handling:
          // 1. Place the congested model in temporary cooldown so subsequent calls skip it
          // 2. If jsonMode was active, immediately try the same model in plain text mode (since strict JSON mode on large prompts often causes 503/500 on preview models while text mode works just like /api/chat)
          // 3. Compact the payload slightly for the next model in the chain
          if (isOverloadOr503Error(err)) {
            overloadFailures++;
            modelCooldownMap.set(`${cleanKey}:${modelName}`, Date.now() + MODEL_COOLDOWN_MS);

            if (jsonMode) {
              try {
                const plainConfig: any = {};
                if (systemInstruction) plainConfig.systemInstruction = systemInstruction;
                const plainResp = await ai.models.generateContent({
                  model: modelName,
                  contents: activeContents,
                  ...(Object.keys(plainConfig).length > 0 ? { config: plainConfig } : {}),
                });
                if (plainResp?.text) {
                  lastVerifiedProviderKey.set("gemini", cleanKey);
                  lastWorkingModelByKey.set(cleanKey, modelName);
                  modelCooldownMap.delete(`${cleanKey}:${modelName}`);
                  return sanitizeServerAiText(plainResp.text);
                }
              } catch (plainErr: any) {
                lastError = plainErr;
              }
            }

            if (compactionTierIndex < PROGRESSIVE_COMPACTION_TIERS.length) {
              const nextBudget = PROGRESSIVE_COMPACTION_TIERS[compactionTierIndex++];
              const res = compactGeminiContentsForBudget(activeContents, nextBudget);
              if (res.didCompact) {
                console.warn(
                  `[Gemini 503 Auto-Recovery] Modelo ${modelName} sobrecarregado; compactando payload para ~${res.totalCharsAfter} chars antes de tentar próximo modelo...`
                );
                activeContents = res.contents;
              }
            }
            continue;
          }

          // General rate-limit / RPM 429: rotate across up to MAX_QUOTA_ROTATIONS distinct models
          if (
            err?.status === 429 ||
            errMsg.includes("429") ||
            errLower.includes("resource_exhausted") ||
            errLower.includes("quota")
          ) {
            nonTokenQuotaFailures++;
            modelCooldownMap.set(`${cleanKey}:${modelName}`, Date.now() + 60_000);
            if (nonTokenQuotaFailures >= MAX_QUOTA_ROTATIONS) {
              break;
            }
            continue;
          }

          if ((responseSchema || jsonMode) && (err?.status === 400 || errMsg.includes("400"))) {
            try {
              const fallbackConfig: any = {};
              if (systemInstruction) fallbackConfig.systemInstruction = systemInstruction;
              const responseNoSchema = await ai.models.generateContent({
                model: modelName,
                contents: activeContents,
                ...(Object.keys(fallbackConfig).length > 0 ? { config: fallbackConfig } : {}),
              });
              if (responseNoSchema?.text) {
                lastVerifiedProviderKey.set("gemini", cleanKey);
                lastWorkingModelByKey.set(cleanKey, modelName);
                return sanitizeServerAiText(responseNoSchema.text);
              }
            } catch (retryErr: any) {
              lastError = retryErr;
            }
          }
        }
      }

      // Final 503 recovery pass: if every model in the first pass returned 503/overload,
      // wait briefly (1s), ensure content is compacted to 45k chars, and try the top 2 models in plain text mode (identical to /api/chat).
      if (overloadFailures > 0 && !tokenLimitExhausted) {
        await new Promise((r) => setTimeout(r, 1000));
        const compactedRes = compactGeminiContentsForBudget(activeContents, 45_000);
        if (compactedRes.didCompact) {
          activeContents = compactedRes.contents;
        }
        const recoveryModels = Array.from(
          new Set([
            lastWorkingModelByKey.get(cleanKey),
            ...(discovered || []),
            ...modelsToTry,
          ].filter((m): m is string => Boolean(m)))
        ).slice(0, 3);

        for (const recModel of recoveryModels) {
          try {
            const plainConfig: any = {};
            if (systemInstruction) plainConfig.systemInstruction = systemInstruction;
            const recResp = await ai.models.generateContent({
              model: recModel,
              contents: activeContents,
              ...(Object.keys(plainConfig).length > 0 ? { config: plainConfig } : {}),
            });
            if (recResp?.text) {
              lastVerifiedProviderKey.set("gemini", cleanKey);
              lastWorkingModelByKey.set(cleanKey, recModel);
              modelCooldownMap.delete(`${cleanKey}:${recModel}`);
              return sanitizeServerAiText(recResp.text);
            }
          } catch (recErr: any) {
            lastError = recErr;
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

    // Do NOT jump to stale fallback keys when the user's own key is valid and hit a token limit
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

export function normalizeEditalAnalysisObject(parsedData: any, rawTextInput = ""): any {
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
  const de = objetoOuNulo(result.dossieExecutivo);
  const subtituloOrgao = textoOuNulo(de.subtituloOrgao);

  const extrairDeSubtitulo = (rotulo: string): string => {
    if (!subtituloOrgao) return "";
    const regex = new RegExp(`${rotulo}\\s*:\\s*([^•|\\n]+)`, "i");
    const m = subtituloOrgao.match(regex);
    return m && m[1] ? textoOuNulo(m[1]) : "";
  };

  const formatarCnpj14 = (digitos: string): string => {
    const d = digitos.replace(/\D/g, "");
    if (d.length !== 14) return "";
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12, 14)}`;
  };

  let cnpjOrgaoExtraido = textoOuNulo(ic.cnpjOrgao || ic.cnpj);
  if (!cnpjOrgaoExtraido && ic.idContratacaoPNCP) {
    const mPncp = String(ic.idContratacaoPNCP).match(/^(\d{14})/);
    if (mPncp) cnpjOrgaoExtraido = formatarCnpj14(mPncp[1]);
  }
  if (!cnpjOrgaoExtraido && rawTextInput) {
    const mCnpj = rawTextInput.match(/\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b/);
    if (mCnpj) cnpjOrgaoExtraido = mCnpj[0];
  }

  const orgaoBruto = textoOuNulo(ic.orgaoComprador);
  const orgaoFinal =
    (orgaoBruto && !ehPlaceholder(orgaoBruto) ? orgaoBruto : "") ||
    extrairDeSubtitulo("[ÓO]rg[ãa]o") ||
    NAO_IDENTIFICADO;

  const numBruto = textoOuNulo(ic.identificacaoNumerica);
  const numEditalBruto = textoOuNulo(ic.numeroEdital);
  const numFinal =
    (numBruto && !ehPlaceholder(numBruto) ? numBruto : "") ||
    (numEditalBruto && !ehPlaceholder(numEditalBruto) ? numEditalBruto : "") ||
    extrairDeSubtitulo("Processo|Edital|Preg[ãa]o|Certame") ||
    NAO_IDENTIFICADO;

  result.identificacaoCertame = {
    ...ic,
    orgaoComprador: orgaoFinal,
    cnpjOrgao: cnpjOrgaoExtraido || "",
    modalidade: textoOuNulo(ic.modalidade) || NAO_IDENTIFICADO,
    identificacaoNumerica: numFinal,
    codigoUASG: normalizarCodigoUasg(textoOuNulo(ic.codigoUASG)),
    numeroEdital: numEditalBruto || (numFinal !== NAO_IDENTIFICADO ? numFinal : ""),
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

  const descBruta = textoOuNulo(result.descricaoProduto || result.objeto || ic.objeto);
  const resumoItens = result.itensEdital
    .map((it: any) => textoOuNulo(it.descricao))
    .filter((d: string) => Boolean(d) && !ehPlaceholder(d))
    .slice(0, 4)
    .join("; ");
  result.descricaoProduto =
    (descBruta && !ehPlaceholder(descBruta) ? descBruta : "") ||
    extrairDeSubtitulo("Objeto") ||
    resumoItens ||
    (textoOuNulo(de.sinteseTexto) && !ehPlaceholder(textoOuNulo(de.sinteseTexto)) ? textoOuNulo(de.sinteseTexto) : "") ||
    NAO_IDENTIFICADO;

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
    deNorm.secoesPersonalizadas = normalizeSecoesPersonalizadas(deNorm.secoesPersonalizadas);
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

export function buildEditalAnalysisPrompt(textInput: string, selectedItems?: any[]): string {
  return buildEditalAnalysisPromptV2(textInput, selectedItems);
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

export const app = express();

app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

// 0. Health & Chunked Upload endpoints
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    runtime: process.env.VERCEL ? "vercel-serverless-node" : "node-express",
    chavesIaCriptografadas: Boolean(process.env.AI_KEYS_ENCRYPTION_KEY),
  });
});

// 0b. /api/user-config — Saves user AI configuration and caches plaintext keys in server memory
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
    // Reset discovery and cooldown caches whenever user saves/updates keys so new keys take effect immediately
    modelDiscoveryCache.clear();
    modelCooldownMap.clear();
    lastWorkingModelByKey.clear();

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
      console.error("[server/user-config] Supabase recusou a gravação:", resp.status, detalhe.slice(0, 300));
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

// 1. /api/ai-status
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
    const cadeia = chooseServerGeminiChain(normModel, disponiveis, serverAi.apiKey);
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

// 2. /api/chat/title
app.post("/api/chat/title", (req, res) => {
  const msg = String(req.body?.message || "").trim();
  const clean = msg.replace(/\s+/g, " ").slice(0, 38);
  res.json({ title: clean || "Nova Conversa" });
});

// 3. /api/chat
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

// 4. /api/analyze-cert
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

// 5. /api/generate-cert-description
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

// 6. /api/generate-document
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

// 7. /api/compare-products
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

// 8. /api/analyze-competitor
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

// 8b. /api/pncp/contratacao (Fallback no servidor para busca por link direto/ID do PNCP)
app.get("/api/pncp/contratacao", async (req, res) => {
  try {
    const numeroControle = String(req.query.numeroControle || req.query.id || "");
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
    const datasOficiais = {
      ...extrairDatasPncpObjeto(pacote.detalhe),
      linkPNCP: pacote.linkPNCP,
      numeroControlePNCP: pacote.numeroControle,
    };
    return res.json({ contratacao: pacote.detalhe, itens: pacote.itens, alvo, datasOficiais });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || "Erro ao consultar contratação no PNCP." });
  }
});

// 8c. /api/pncp/buscar-data (Busca automática da Data limite de recebimento no PNCP por metadados de PDFs avulsos)
app.get("/api/pncp/buscar-data", async (req, res) => {
  try {
    const numeroControle = String(req.query.numeroControle || req.query.id || "").trim();
    const alvoDireto = parseNumeroControlePncpServer(numeroControle);
    if (alvoDireto) {
      const pacote = await buscarPacotePncpNoServidor(alvoDireto, { baixarArquivos: false });
      const datas = extrairDatasPncpObjeto(pacote.detalhe);
      return res.json({
        numeroControlePNCP: pacote.numeroControle,
        linkPNCP: pacote.linkPNCP,
        datasOficiais: {
          ...datas,
          linkPNCP: pacote.linkPNCP,
          numeroControlePNCP: pacote.numeroControle,
        },
      });
    }

    const orgao = String(req.query.orgao || "").trim();
    const cnpj = String(req.query.cnpj || "").replace(/\D/g, "");
    const numero = String(req.query.numero || "").replace(/\D/g, "");
    const ano = String(req.query.ano || "").replace(/\D/g, "");
    const uasg = String(req.query.uasg || "").replace(/\D/g, "");

    if (!orgao && cnpj.length !== 14 && !(numero && ano)) {
      return res.status(400).json({ error: "Metadados insuficientes para localizar a licitação no PNCP." });
    }

    const normTxt = (v: string) =>
      String(v || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();

    const stopOrgao = new Set([
      "de", "da", "do", "das", "dos", "para", "com", "em", "no", "na", "e",
      "prefeitura", "municipal", "secretaria", "estado", "governo", "ministerio",
      "municipio", "fundo", "instituto", "camara", "autarquia",
    ]);
    const tokensOrgaoAlvo = new Set(
      normTxt(orgao)
        .split(" ")
        .filter((t) => t.length >= 3 && !stopOrgao.has(t))
    );

    const consultas: string[] = [];
    if (cnpj.length === 14 && numero && ano) consultas.push(`${cnpj} ${numero}/${ano}`);
    if (orgao && numero && ano) consultas.push(`${orgao.split(/\s+/).slice(0, 5).join(" ")} ${numero}/${ano}`);
    if (cnpj.length === 14 && consultas.length === 0) consultas.push(cnpj);
    if (orgao && consultas.length === 0) consultas.push(orgao.split(/\s+/).slice(0, 6).join(" "));

    const extrairNumAno = (t: string): { num: string; ano: string } | null => {
      const m = String(t || "").match(/(\d{1,6})\s*\/\s*(20\d{2})/);
      return m ? { num: String(parseInt(m[1], 10)), ano: m[2] } : null;
    };

    const numAlvoClean = numero ? String(parseInt(numero, 10)) : "";

    let melhorCandidato: any = null;
    let melhorScore = 0;

    for (const termo of consultas) {
      const json = await fetchPncpJsonServer(
        `https://pncp.gov.br/api/search/?q=${encodeURIComponent(termo)}&tipos_documento=edital&pagina=1&tam_pagina=15`,
        10_000
      );
      const items = Array.isArray(json?.items) ? json.items : [];
      for (const it of items) {
        const itCnpj = String(it?.orgao_cnpj || it?.cnpj || "").replace(/\D/g, "");
        const itUasg = String(it?.unidade_codigo || it?.codigo_unidade || "").replace(/\D/g, "");
        const itNumAno =
          extrairNumAno(`${it?.numero_compra || it?.numero || ""}/${it?.ano || ""}`) ||
          extrairNumAno(it?.title || "") ||
          extrairNumAno(it?.numero_processo || "");
        const itOrgaoTokens = new Set(
          normTxt(it?.orgao_nome || "")
            .split(" ")
            .filter((t) => t.length >= 3 && !stopOrgao.has(t))
        );

        let comunsOrgao = 0;
        for (const t of tokensOrgaoAlvo) {
          if (itOrgaoTokens.has(t)) comunsOrgao++;
        }
        const orgaoCompat =
          comunsOrgao >= 2 || (tokensOrgaoAlvo.size === 1 && comunsOrgao === 1);
        const mesmoCnpj = cnpj.length === 14 && itCnpj === cnpj;
        const mesmaUasg = Boolean(uasg && itUasg && uasg === itUasg);
        const mesmoNumAno = Boolean(
          numAlvoClean && ano && itNumAno && itNumAno.num === numAlvoClean && itNumAno.ano === ano
        );

        let score = 0;
        if (mesmoCnpj && mesmoNumAno) score = 100;
        else if (mesmaUasg && mesmoNumAno) score = 95;
        else if (orgaoCompat && mesmoNumAno) score = 85;

        if (score > melhorScore) {
          melhorScore = score;
          melhorCandidato = it;
        }
      }
      if (melhorScore >= 95) break;
    }

    if (!melhorCandidato || melhorScore < 85) {
      return res.json({ datasOficiais: null });
    }

    const ctrlCand = String(melhorCandidato?.numero_controle_pncp || "").trim();
    const alvoCand =
      parseNumeroControlePncpServer(ctrlCand) ||
      (melhorCandidato?.orgao_cnpj && melhorCandidato?.ano && melhorCandidato?.numero_sequencial
        ? {
            cnpj: String(melhorCandidato.orgao_cnpj).replace(/\D/g, ""),
            ano: String(melhorCandidato.ano),
            sequencial: String(parseInt(String(melhorCandidato.numero_sequencial), 10)),
          }
        : null);

    if (alvoCand) {
      const pacote = await buscarPacotePncpNoServidor(alvoCand, { baixarArquivos: false });
      const datasPacote = extrairDatasPncpObjeto(pacote.detalhe);
      const datasIndice = extrairDatasPncpObjeto(melhorCandidato);
      const datasFinais = {
        dataEncerramentoProposta:
          datasPacote.dataEncerramentoProposta || datasIndice.dataEncerramentoProposta,
        dataAberturaProposta:
          datasPacote.dataAberturaProposta || datasIndice.dataAberturaProposta,
        linkPNCP: pacote.linkPNCP,
        numeroControlePNCP: pacote.numeroControle,
      };
      return res.json({
        numeroControlePNCP: pacote.numeroControle,
        linkPNCP: pacote.linkPNCP,
        datasOficiais:
          datasFinais.dataEncerramentoProposta || datasFinais.dataAberturaProposta
            ? datasFinais
            : null,
      });
    }

    const datasIndice = extrairDatasPncpObjeto(melhorCandidato);
    return res.json({
      datasOficiais:
        datasIndice.dataEncerramentoProposta || datasIndice.dataAberturaProposta
          ? datasIndice
          : null,
    });
  } catch (err: any) {
    return res.status(502).json({ error: err?.message || "Erro ao pesquisar data no PNCP." });
  }
});

// 9. /api/analyze-edital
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
      const jaTemDataEncerramentoNoTexto = /Data de Encerramento das Propostas|Data Limite de Recebimento/i.test(rawTextInput);
      const precisaDadosOficiais =
        !rawTextInput.includes("DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP") || !jaTemDataEncerramentoNoTexto;
      if (precisaBaixarArquivos || precisaDadosOficiais) {
        const pacote = await buscarPacotePncpNoServidor(pncpAlvo, {
          baixarArquivos: precisaBaixarArquivos,
        }).catch(() => null);
        if (pacote) {
          pacoteServidorPncp = pacote;
          if (precisaBaixarArquivos && pacote.arquivosBaixados.length > 0) {
            allFiles.push(...pacote.arquivosBaixados);
          }
          if (!rawTextInput.includes("DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP") && pacote.textoOficial) {
            rawTextInput = [rawTextInput.trim(), pacote.textoOficial].filter(Boolean).join("\n\n");
          } else if (!jaTemDataEncerramentoNoTexto && pacote.detalhe) {
            const datasSrv = extrairDatasPncpObjeto(pacote.detalhe);
            const extras: string[] = [];
            if (datasSrv.dataEncerramentoProposta) {
              extras.push(
                `Data de Encerramento das Propostas / Data Limite de Recebimento (PNCP): ${formatarDataPncpServidorBrasilia(datasSrv.dataEncerramentoProposta) || datasSrv.dataEncerramentoProposta}`
              );
            }
            if (datasSrv.dataAberturaProposta) {
              extras.push(
                `Data de Abertura do Recebimento de Propostas (PNCP): ${formatarDataPncpServidorBrasilia(datasSrv.dataAberturaProposta) || datasSrv.dataAberturaProposta}`
              );
            }
            if (extras.length > 0) {
              rawTextInput = [rawTextInput.trim(), ...extras].filter(Boolean).join("\n");
            }
          }
        }
      }
    }

    const effectiveEditalCharBudget = Math.min(DEFAULT_DOCUMENT_CHAR_BUDGET, 200_000);
    const textInputBudget =
      allFiles.length > 0
        ? Math.min(55_000, Math.floor(effectiveEditalCharBudget * 0.28))
        : effectiveEditalCharBudget;
    const safeTextInput = rawTextInput.trim()
      ? compactTextForTokenBudget(rawTextInput, textInputBudget, "Texto do Edital").text
      : "";
    const attachmentsBudget = Math.max(50_000, effectiveEditalCharBudget - safeTextInput.length);

    const preparedFiles = await prepareAttachmentParts(allFiles, attachmentsBudget);
    if (preparedFiles.length === 0 && !safeTextInput.trim()) {
      return res.status(400).json({
        error:
          "Nenhum documento PDF ou texto legível foi encontrado para análise. Verifique se os arquivos marcados estão em formato PDF ou TXT.",
      });
    }

    // PASSADA 1: Extração estrutural completa (identificação, itens, habilitação e base do dossiê)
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

    // PASSADA 2: Auditoria Forense Adaptativa do TR, ETP e Minuta de Contrato (fallback gracioso se falhar)
    try {
      const forensicParts: any[] = preparedFiles.map((p) => p.part);
      forensicParts.push({
        text: buildDossieForensicAuditPrompt(safeTextInput, normalized, selectedItems),
      });
      const rawForensicJson = await runServerLLMCall({
        aiConfig: serverAi,
        contents: forensicParts,
        jsonMode: true,
        preparedAttachments: preparedFiles,
      });
      const parsedForensic = cleanAndParseJsonServer(rawForensicJson);
      normalized = mergeForensicAuditIntoAnalysis(normalized, parsedForensic);
    } catch (forensicErr: any) {
      console.warn(
        "[analyze-edital] Passada 2 (Auditoria Forense) falhou, mantendo resultado da Passada 1:",
        forensicErr?.message || forensicErr
      );
      if (normalized.dossieExecutivo && typeof normalized.dossieExecutivo === "object") {
        normalized.dossieExecutivo.auditoriaAprofundada = false;
      }
    }

    if (pacoteServidorPncp?.detalhe) {
      const ident = normalized.identificacaoCertame || (normalized.identificacaoCertame = {});
      const datasSrv = extrairDatasPncpObjeto(pacoteServidorPncp.detalhe);
      const encerramentoFmt = formatarDataPncpServidorBrasilia(datasSrv.dataEncerramentoProposta);
      const aberturaFmt = formatarDataPncpServidorBrasilia(datasSrv.dataAberturaProposta);

      // Prioridade absoluta: Data limite de recebimento (encerramento) do PNCP
      if (encerramentoFmt) {
        ident.dataHoraSessao = encerramentoFmt;
      } else {
        const atual = String(ident.dataHoraSessao || "");
        const temDataReconhecivel = /\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2}/.test(atual);
        if (!temDataReconhecivel && aberturaFmt) {
          ident.dataHoraSessao = aberturaFmt;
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
      (normalized as any).dadosOficiaisPNCP = {
        ...((normalized as any).dadosOficiaisPNCP || {}),
        numeroControlePNCP: pacoteServidorPncp.numeroControle,
        dataEncerramentoProposta: datasSrv.dataEncerramentoProposta || undefined,
        dataAberturaProposta: datasSrv.dataAberturaProposta || undefined,
      };
    }
    return res.json({ analysis: normalized });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao analisar o edital na IA." });
  }
});

// 9b. /api/deepen-dossie — Executa apenas a Passada 2 (Auditoria Forense Adaptativa) em um dossiê já salvo
app.post("/api/deepen-dossie", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const {
      analysis,
      textInput,
      attachments,
      attachedFiles,
      files,
      selectedItems,
      numeroControlePNCP,
    } = req.body || {};

    if (!analysis || typeof analysis !== "object") {
      return res.status(400).json({ error: "Análise base do dossiê não enviada." });
    }

    const allFiles: any[] = [
      ...(Array.isArray(attachments) ? attachments : []),
      ...(Array.isArray(attachedFiles) ? attachedFiles : []),
      ...(Array.isArray(files) ? files : []),
    ];

    let rawTextInput = String(textInput || "");
    const pncpId =
      numeroControlePNCP ||
      analysis?.identificacaoCertame?.idContratacaoPNCP ||
      analysis?.idContratacaoPNCP ||
      "";
    const pncpAlvo = parseNumeroControlePncpServer(`${pncpId}\n${rawTextInput}`);

    if (pncpAlvo && allFiles.length === 0 && rawTextInput.trim().length < 2500) {
      const pacote = await buscarPacotePncpNoServidor(pncpAlvo, { baixarArquivos: true }).catch(() => null);
      if (pacote) {
        if (pacote.arquivosBaixados.length > 0) {
          allFiles.push(...pacote.arquivosBaixados);
        }
        if (pacote.textoOficial && !rawTextInput.includes("DADOS OFICIAIS DA CONTRATAÇÃO NO PNCP")) {
          rawTextInput = [rawTextInput.trim(), pacote.textoOficial].filter(Boolean).join("\n\n");
        }
      }
    }

    const effectiveEditalCharBudget = Math.min(DEFAULT_DOCUMENT_CHAR_BUDGET, 200_000);
    const textInputBudget =
      allFiles.length > 0
        ? Math.min(55_000, Math.floor(effectiveEditalCharBudget * 0.28))
        : effectiveEditalCharBudget;
    const safeTextInput = rawTextInput.trim()
      ? compactTextForTokenBudget(rawTextInput, textInputBudget, "Texto do Edital").text
      : "";
    const attachmentsBudget = Math.max(50_000, effectiveEditalCharBudget - safeTextInput.length);
    const preparedFiles = await prepareAttachmentParts(allFiles, attachmentsBudget);

    if (preparedFiles.length === 0 && safeTextInput.trim().length < 150) {
      return res.status(400).json({
        error:
          "Para aprofundar este dossiê, anexe novamente o PDF do edital/TR ou informe o texto completo (o edital salvo não possui o documento integral em anexo).",
      });
    }

    const forensicParts: any[] = preparedFiles.map((p) => p.part);
    forensicParts.push({
      text: buildDossieForensicAuditPrompt(safeTextInput, analysis, selectedItems),
    });

    const rawForensicJson = await runServerLLMCall({
      aiConfig: serverAi,
      contents: forensicParts,
      jsonMode: true,
      preparedAttachments: preparedFiles,
    });

    const parsedForensic = cleanAndParseJsonServer(rawForensicJson);
    const enriched = mergeForensicAuditIntoAnalysis(analysis, parsedForensic);
    return res.json({ analysis: enriched });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao aprofundar o dossiê forense na IA." });
  }
});

// 9.1 Motor Unificado e Calibrado de Cotação Real (Produtos vs. Serviços + Fontes Verificáveis)
type TipoObjetoServidor = "produto" | "servico";

function normalizarBuscaServidor(valor?: string | null): string {
  return String(valor || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS_SRV = new Set([
  "de", "da", "do", "das", "dos", "para", "com", "sem", "por", "em", "no", "na",
  "nos", "nas", "um", "uma", "uns", "umas", "e", "ou", "a", "o", "as", "os",
  "tipo", "modelo", "aquisicao", "fornecimento", "compra", "item", "lote",
  "unidade", "peca", "material",
]);

const REGEX_LEAD_PRODUTO_SRV =
  /^(?:registro\s+de\s+precos\s+(?:para\s+)?)?(?:eventual\s+|futura\s+(?:e\s+eventual\s+)?)?(?:aquisicao|compra|fornecimento)\s+(?:de\s+|para\s+)?/;

const REGEX_SERVICO_EXPLICITO_LEAD_SRV =
  /^(?:registro\s+de\s+precos\s+(?:para\s+)?)?(?:eventual\s+|futura\s+(?:e\s+eventual\s+)?)?(?:contratacao\s+(?:de\s+)?(?:empresa\s+)?(?:especializada\s+)?(?:para\s+|em\s+|na\s+|no\s+)?|prestacao\s+de\s+)?(?:servicos?\b|manutencao\b|conservacao\b|limpeza\b|vigilancia\b|seguranca\s+patrimonial\b|locacao\b|aluguel\b|comodato\b|instalacao\b|desinstalacao\b|montagem\b|desmontagem\b|consultoria\b|assessoria\b|terceirizacao\b|obra\b|obras\b|reforma\b|construcao\b|engenharia\b|pavimentacao\b|treinamento\b|capacitacao\b|curso\b|suporte\s+tecnico\b|desenvolvimento\s+de\s+software\b|licenciamento\b|assinatura\b|hospedagem\b|dedetizacao\b|desinsetizacao\b|jardinagem\b|paisagismo\b|buffet\b|organizacao\s+de\s+eventos?\b|transporte\b|frete\b|seguro\b|calibracao\b|afericao\b|reparo\b|conserto\b|recarga\b|coleta\b|mao\s+de\s+obra\b|monitoramento\b|rastreamento\b|auditoria\b|pericia\b|publicidade\b|agenciamento\b|exames?\b|cirurgia\b|lavanderia\b|grafica\b|impressao\s+sob\s+demanda\b|outsourcing\b)/;

const REGEX_SERVICO_FORTE_SRV =
  /\b(prestacao\s+de\s+servicos?|servicos?\s+de\s+|servico\s+tecnico|servico\s+especializado|locacao\s+de|aluguel\s+de|comodato\s+de|manutencao\s+preventiva|manutencao\s+corretiva|manutencao\s+de\s+|terceirizacao\s+de|mao\s+de\s+obra|cessao\s+de\s+mao|vigilancia\s+armada|vigilancia\s+patrimonial|limpeza\s+e\s+conservacao|obra\s+de\s+engenharia|reforma\s+predial|reforma\s+de\s+|consultoria\s+tecnica|consultoria\s+em|assessoria\s+tecnica|treinamento\s+e\s+capacitacao|outsourcing\s+de|suporte\s+tecnico\s+continuado|desenvolvimento\s+de\s+sistemas?|hospedagem\s+em\s+nuvem|dedetizacao|desinsetizacao|desratizacao|transporte\s+escolar|transporte\s+de\s+passageiros|agenciamento\s+de\s+viagens|passagens?\s+aereas?|seguro\s+veicular|seguro\s+predial|calibracao\s+de|recarga\s+de\s+extintores|coleta\s+de\s+residuos|coleta\s+de\s+lixo|servico\s+de\s+instalacao|instalacao\s+e\s+manutencao)\b/;

const REGEX_SERVICO_ISOLADO_SRV =
  /\b(servico|servicos|manutencao|locacao|aluguel|comodato|consultoria|assessoria|terceirizacao|limpeza|vigilancia|dedetizacao|jardinagem|buffet|treinamento|capacitacao|auditoria|pericia|calibracao|reforma|construcao|pavimentacao|outsourcing|hospedagem|licenciamento|rastreamento|monitoramento|seguro|transporte|frete|conserto|reparo|instalacao)\b/;

const UNIDADES_SERVICO_SRV = new Set([
  "mes", "meses", "mensal", "hora", "horas", "hr", "hrs", "h",
  "diaria", "diarias", "dia", "dias", "posto", "postos",
  "sv", "srv", "serv", "servico", "servicos", "km", "viagem", "viagens",
]);

const REGEX_ACESSORIO_LEAD_SRV =
  /\b(capa|capinha|pelicula|carregador|cabo\s+usb|cabo\s+de\s+dados|cabo\s+para|suporte\s+para|suporte\s+veicular|mochila\s+para|bolsa\s+para|maleta\s+para|case\s+para|estojo\s+para|fonte\s+para|bateria\s+para|peca\s+de\s+reposicao|pecas\s+de\s+reposicao|controle\s+remoto\s+para|filtro\s+para|rodizio\s+para|capa\s+protetora|protetor\s+de\s+tela|adaptador\s+para|fone\s+de\s+ouvido\s+para)\b/;

const SINONIMOS_OBJETOS_SRV: Record<string, string[]> = {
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

function classificarTipoObjetoServidor(texto: string, unidadeCandidato?: string): TipoObjetoServidor {
  const norm = normalizarBuscaServidor(texto);
  const unNorm = normalizarBuscaServidor(unidadeCandidato || "");
  if (unNorm && UNIDADES_SERVICO_SRV.has(unNorm)) return "servico";
  if (!norm) return "produto";
  if (REGEX_SERVICO_EXPLICITO_LEAD_SRV.test(norm)) return "servico";
  if (REGEX_LEAD_PRODUTO_SRV.test(norm)) {
    const corpo = norm.replace(REGEX_LEAD_PRODUTO_SRV, "").trim();
    if (
      /^(?:servicos?\b|licenca\b|licencas\b|licenciamento\b|passagens?\b|assinatura\b|seguro\b|mao\s+de\s+obra\b)/.test(corpo) ||
      /\b(prestacao\s+de\s+servicos?|servicos?\s+continuados|locacao\s+de|terceirizacao)\b/.test(corpo)
    ) {
      return "servico";
    }
    return "produto";
  }
  if (REGEX_SERVICO_FORTE_SRV.test(norm)) return "servico";
  if (REGEX_SERVICO_ISOLADO_SRV.test(norm)) {
    const semSecundario = norm
      .replace(/\bcom\s+(?:garantia|assistencia\s+tecnica|instalacao|treinamento|suporte|entrega|frete)[^,.;]*/g, "")
      .trim();
    if (REGEX_SERVICO_ISOLADO_SRV.test(semSecundario)) return "servico";
  }
  return "produto";
}

function extrairTokensSigServidor(texto: string): string[] {
  return Array.from(
    new Set(
      normalizarBuscaServidor(texto)
        .split(" ")
        .filter((t) => t.length >= 2 && !STOPWORDS_SRV.has(t))
    )
  );
}

function avaliarAderenciaObjetoServidor(params: {
  objetoSolicitado: string;
  textoCandidato: string;
  unidadeCandidato?: string;
}): { aderente: boolean; score: number; tipoSolicitado: TipoObjetoServidor; tipoCandidato: TipoObjetoServidor; motivoDescarte?: string } {
  const tipoSolicitado = classificarTipoObjetoServidor(params.objetoSolicitado);
  const tipoCandidato = classificarTipoObjetoServidor(params.textoCandidato, params.unidadeCandidato);

  if (tipoSolicitado === "produto" && tipoCandidato === "servico") {
    return { aderente: false, score: 0, tipoSolicitado, tipoCandidato, motivoDescarte: "servico_nao_solicitado" };
  }
  if (tipoSolicitado === "servico" && tipoCandidato === "produto") {
    return { aderente: false, score: 0, tipoSolicitado, tipoCandidato, motivoDescarte: "produto_nao_solicitado" };
  }

  const solNorm = normalizarBuscaServidor(params.objetoSolicitado);
  const candNorm = normalizarBuscaServidor(params.textoCandidato);
  if (!solNorm || !candNorm) {
    return { aderente: false, score: 0, tipoSolicitado, tipoCandidato, motivoDescarte: "fora_do_escopo" };
  }

  if (
    tipoSolicitado === "produto" &&
    !REGEX_ACESSORIO_LEAD_SRV.test(solNorm) &&
    REGEX_ACESSORIO_LEAD_SRV.test(candNorm.slice(0, 95))
  ) {
    return { aderente: false, score: 0, tipoSolicitado, tipoCandidato, motivoDescarte: "fora_do_escopo" };
  }

  const GENERICOS_LEAD_SRV = new Set([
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
  const tokensSolBrutos = extrairTokensSigServidor(params.objetoSolicitado);
  const tokensSolSemLead = tokensSolBrutos.filter((t) => !GENERICOS_LEAD_SRV.has(t));
  const tokensSol = tokensSolSemLead.length > 0 ? tokensSolSemLead : tokensSolBrutos;
  const tokensCand = extrairTokensSigServidor(params.textoCandidato);
  if (tokensSol.length === 0 || tokensCand.length === 0) {
    return { aderente: false, score: 0, tipoSolicitado, tipoCandidato, motivoDescarte: "fora_do_escopo" };
  }

  if (candNorm.includes(solNorm)) {
    return { aderente: true, score: 1, tipoSolicitado, tipoCandidato };
  }

  let acertos = 0;
  let acertouPrimeiro = false;
  tokensSol.forEach((tk, idx) => {
    const cands = SINONIMOS_OBJETOS_SRV[tk] || [tk];
    const match = cands.some((c) => {
      if (c.includes(" ")) return candNorm.includes(c);
      const raiz = c.length >= 5 ? c.replace(/(es|s)$/i, "") : c;
      return tokensCand.some(
        (tc) => tc === c || tc === raiz || (raiz.length >= 4 && (tc.startsWith(raiz) || c.startsWith(tc)))
      );
    });
    if (match) {
      acertos += 1;
      if (idx === 0) acertouPrimeiro = true;
    }
  });

  const cobertura = acertos / tokensSol.length;
  const aderente =
    tokensSol.length === 1
      ? acertos === 1
      : tokensSol.length === 2
      ? acertos === 2 || (acertouPrimeiro && cobertura >= 0.5 && tokensSol[1].length <= 3)
      : acertouPrimeiro && cobertura >= 0.6;

  return aderente
    ? { aderente: true, score: Math.round(cobertura * 100) / 100, tipoSolicitado, tipoCandidato }
    : { aderente: false, score: Math.round(cobertura * 100) / 100, tipoSolicitado, tipoCandidato, motivoDescarte: "fora_do_escopo" };
}

function extrairNomeCanalDeUrlServidor(url?: string | null, tituloHint?: string): string {
  const hint = String(tituloHint || "").trim();
  const testarTexto = (txt: string): string => {
    const l = txt.toLowerCase();
    if (l.includes("mercadolivre") || l.includes("mercado livre") || l.includes("mercadolibre")) return "Mercado Livre";
    if (l.includes("amazon")) return "Amazon Brasil";
    if (l.includes("kabum")) return "KaBuM!";
    if (l.includes("magazineluiza") || l.includes("magalu") || l.includes("magazine luiza")) return "Magalu";
    if (l.includes("shopee")) return "Shopee";
    if (l.includes("kalunga")) return "Kalunga";
    if (l.includes("casasbahia") || l.includes("casas bahia")) return "Casas Bahia";
    if (l.includes("americanas")) return "Americanas";
    if (l.includes("pontofrio") || l.includes("ponto.com.br")) return "Ponto";
    if (l.includes("extra.com.br")) return "Extra";
    if (l.includes("fastshop") || l.includes("fast shop")) return "Fast Shop";
    if (l.includes("carrefour")) return "Carrefour";
    if (l.includes("dell.com") || l.includes("dell brasil")) return "Dell Brasil";
    if (l.includes("lenovo")) return "Lenovo Brasil";
    if (l.includes("samsung")) return "Samsung Brasil";
    if (l.includes("leroymerlin") || l.includes("leroy merlin")) return "Leroy Merlin";
    if (l.includes("lojadomecanico") || l.includes("loja do mecanico")) return "Loja do Mecânico";
    if (l.includes("pncp.gov.br")) return "PNCP (Contratos Similares)";
    if (l.includes("paineldeprecos") || l.includes("compras.gov.br")) return "Compras.gov / Painel de Preços";
    if (l.includes("sinapi") || l.includes("caixa.gov.br")) return "SINAPI / Caixa";
    return "";
  };

  const raw = String(url || "").trim();
  if (raw && /^https?:\/\//i.test(raw)) {
    try {
      const host = new URL(raw).hostname.replace(/^www\./i, "").toLowerCase();
      if (!host.includes("vertexaisearch.cloud.google.com")) {
        const fromHost = testarTexto(host);
        if (fromHost) return fromHost;
        const base = host.split(".")[0] || host;
        return base.charAt(0).toUpperCase() + base.slice(1);
      }
    } catch {
      // fallback para hint
    }
  }
  const fromHint = testarTexto(hint);
  if (fromHint) return fromHint;
  if (hint && hint.length <= 42) return hint;
  return "Canal Web Verificado";
}

function extrairNumeroPrecoServidor(val: any): number {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) return Math.round(val * 100) / 100;
  const str = String(val || "").replace(/R\$\s*/gi, "").trim();
  if (!str) return 0;
  const normalized =
    str.includes(",") && str.includes(".")
      ? str.replace(/\./g, "").replace(",", ".")
      : str.includes(",")
      ? str.replace(",", ".")
      : str;
  const num = parseFloat(normalized.replace(/[^0-9.]/g, ""));
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : 0;
}

async function consultarReferenciaServicosPncpServidor(params: {
  termo: string;
  valorUnitarioEstimado: number;
}): Promise<Array<{ fonte: string; titulo: string; precoUnitario: number; url: string; confiabilidade: "alta" | "media" }>> {
  try {
    const qs = new URLSearchParams({
      q: params.termo.slice(0, 80),
      tipos_documento: "edital",
      status: "encerradas",
      pagina: "1",
      tam_pagina: "10",
    });
    const resp = await fetch(`https://pncp.gov.br/api/search/?${qs.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) return [];
    const json: any = await resp.json().catch(() => null);
    const items = Array.isArray(json?.items) ? json.items : [];
    const ofertas: Array<{ fonte: string; titulo: string; precoUnitario: number; url: string; confiabilidade: "alta" | "media" }> = [];

    for (const it of items) {
      const desc = String(it?.description || it?.title || "").trim();
      const valHomologado = Number(it?.valor_homologado ?? it?.valor_global ?? 0);
      if (!(valHomologado > 0)) continue;
      // Garante coerência de ordem de grandeza quando há valor estimado
      if (
        params.valorUnitarioEstimado > 0 &&
        (valHomologado < params.valorUnitarioEstimado * 0.15 || valHomologado > params.valorUnitarioEstimado * 3.0)
      ) {
        continue;
      }
      const cnpj = String(it?.orgao_cnpj || "").replace(/\D/g, "");
      const ano = String(it?.ano || "");
      const seq = String(it?.numero_sequencial || "");
      const url =
        cnpj.length === 14 && ano && seq
          ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${Number(seq)}`
          : "";
      if (!url) continue;

      ofertas.push({
        fonte: "PNCP (Contratos Similares)",
        titulo: `${String(it?.orgao_nome || "Órgão Público").slice(0, 55)} — ${desc.slice(0, 75)}`,
        precoUnitario: Math.round(valHomologado * 100) / 100,
        url,
        confiabilidade: "alta",
      });
      if (ofertas.length >= 3) break;
    }
    return ofertas;
  } catch {
    return [];
  }
}

interface OfertaCotacaoServidor {
  id: string;
  fonte: string;
  lojasExtras?: string;
  titulo: string;
  precoUnitario: number;
  parcelamento?: string;
  avaliacao?: number;
  totalAvaliacoes?: number;
  url: string;
  confiabilidade: "alta" | "media";
  atendeEspecificacaoEdital: "total" | "parcial";
  destaquesTecnicos: Array<{ rotulo: string; texto: string }>;
}

interface CotacaoRobustaResultadoServidor {
  produtoPesquisado: string;
  tipoObjeto: TipoObjetoServidor;
  fonteConfiavel: boolean;
  precoUnitarioMinimo: number;
  precoUnitarioMedio: number;
  fontePrincipal: string;
  canalPrincipal: string;
  urlCanalPrincipal: string;
  origemPesquisa: "busca_web_tempo_real" | "pncp_servicos" | "sem_fonte";
  ofertas: OfertaCotacaoServidor[];
  fontesWeb: Array<{ titulo: string; url: string }>;
  observacaoCotacao: string;
  motivoIndisponibilidadeFonte?: string;
  totalCanaisUnicos?: number;
}

const CANAIS_VAREJO_BR = [
  "Mercado Livre",
  "Shopee",
  "Amazon Brasil",
  "Magalu",
  "KaBuM!",
  "Pichau",
  "Terabyte",
  "Casas Bahia",
  "Kalunga",
  "Zoom",
  "Buscapé",
  "Distribuidores e Atacarejos BR",
];

const REGEX_USADO_RECONDICIONADO_SRV =
  /\b(usado|usada|seminovo|seminova|recondicionado|recondicionada|refurbished|reembalado|vitrine|open\s*box|mostruario|com\s+defeito|para\s+retirada\s+de\s+pecas|sucata|carcaca|peca\s+de\s+reposicao)\b/i;

function normalizarDestaquesTecnicosServidor(
  rawDestaques: any,
  titulo: string,
  fonte: string,
  tipoObjeto: TipoObjetoServidor,
  unidade: string
): Array<{ rotulo: string; texto: string }> {
  const lista: Array<{ rotulo: string; texto: string }> = [];
  if (Array.isArray(rawDestaques)) {
    for (const item of rawDestaques) {
      if (typeof item === "string" && item.trim().length >= 6) {
        const partes = item.split(":");
        if (partes.length >= 2 && partes[0].length <= 32) {
          lista.push({
            rotulo: partes[0].trim(),
            texto: partes.slice(1).join(":").trim().slice(0, 220),
          });
        } else {
          lista.push({
            rotulo: lista.length === 0 ? "Configuração" : "Aderência ao Edital",
            texto: item.trim().slice(0, 220),
          });
        }
      } else if (item && typeof item === "object") {
        const rotulo = String(item.rotulo || item.label || item.titulo || "").trim();
        const texto = String(item.texto || item.descricao || item.valor || "").trim();
        if (texto.length >= 5) {
          lista.push({
            rotulo: rotulo || (lista.length === 0 ? "Configuração" : "Aderência ao Edital"),
            texto: texto.slice(0, 220),
          });
        }
      }
      if (lista.length >= 3) break;
    }
  }
  if (lista.length === 0) {
    lista.push({
      rotulo: tipoObjeto === "servico" ? "Referência" : "Configuração",
      texto:
        tipoObjeto === "servico"
          ? `Referência de mercado verificada em ${fonte} na unidade ${unidade}.`
          : `${titulo.slice(0, 140)} disponível em ${fonte}.`,
    });
  }
  return lista;
}

function vincularUrlRealPorCanalServidor(params: {
  urlDireta: string;
  fonteHint: string;
  tituloHint: string;
  fontesWeb: Array<{ titulo: string; url: string }>;
  urlsJaUsadas: Set<string>;
}): string {
  if (/^https?:\/\//i.test(params.urlDireta)) {
    return params.urlDireta;
  }
  if (params.fontesWeb.length === 0) return "";

  const canalDesejado = normalizarBuscaServidor(params.fonteHint);
  const tokensTitulo = extrairTokensSigServidor(params.tituloHint);

  let melhorUrl = "";
  let melhorScore = -1;

  for (const fw of params.fontesWeb) {
    let score = 0;
    const canalFw = normalizarBuscaServidor(extrairNomeCanalDeUrlServidor(fw.url, fw.titulo));
    const urlLower = fw.url.toLowerCase();
    const titFwNorm = normalizarBuscaServidor(fw.titulo);

    if (canalDesejado && canalFw && (canalFw.includes(canalDesejado) || canalDesejado.includes(canalFw))) {
      score += 10;
    }
    if (canalDesejado && canalDesejado.length >= 4 && urlLower.includes(canalDesejado.replace(/\s+/g, ""))) {
      score += 8;
    }
    for (const tk of tokensTitulo.slice(0, 6)) {
      if (tk.length >= 3 && (titFwNorm.includes(tk) || urlLower.includes(tk))) {
        score += 2;
      }
    }
    if (!params.urlsJaUsadas.has(fw.url)) {
      score += 3;
    }

    if (score > melhorScore) {
      melhorScore = score;
      melhorUrl = fw.url;
    }
  }

  return melhorUrl || params.fontesWeb[0]?.url || "";
}

async function executarCotacaoRobustaServidor(params: {
  serverAi: ServerAiConfig | null;
  produto: string;
  especificacao?: string;
  quantidade?: number;
  unidade?: string;
  valorUnitarioEstimado?: number;
  ufDestino?: string;
  tipoObjeto?: TipoObjetoServidor;
  canaisJaListados?: string[];
}): Promise<CotacaoRobustaResultadoServidor> {
  const produto = String(params.produto || "").trim();
  const especificacao = String(params.especificacao || "").trim().slice(0, 1500);
  const quantidade = Math.max(1, Number(params.quantidade) || 1);
  const unidade = String(params.unidade || "UN").trim() || "UN";
  const valorUnitarioEstimado = Math.max(0, Number(params.valorUnitarioEstimado) || 0);
  const ufDestino = String(params.ufDestino || "").trim().toUpperCase();
  const canaisJaListados = Array.isArray(params.canaisJaListados)
    ? params.canaisJaListados.map((c) => String(c || "").trim()).filter(Boolean)
    : [];
  const tipoObjeto: TipoObjetoServidor =
    params.tipoObjeto === "servico" || params.tipoObjeto === "produto"
      ? params.tipoObjeto
      : classificarTipoObjetoServidor(`${produto} ${especificacao}`, unidade);

  const termoBuscaLimpo = produto
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 9)
    .join(" ");

  const montarPromptProduto = (
    canaisPrioritarios: string[],
    canaisExcluir: string[],
    opcoes?: { modoCacaMenorPreco?: boolean; menorPrecoAteAgora?: number }
  ) => {
    const blocoExcluir =
      canaisExcluir.length > 0
        ? `\nCANAIS QUE VOCÊ JÁ PESQUISOU (BUSQUE EM OUTRAS LOJAS/MARKETPLACES DIFERENTES): ${canaisExcluir.join(", ")}`
        : "";
    const blocoCacaPreco = opcoes?.modoCacaMenorPreco
      ? `\nRODADA DE CAÇA AO MENOR PREÇO: Até agora o menor preço 100% compatível encontrado foi R$ ${(
          opcoes.menorPrecoAteAgora || 0
        ).toFixed(
          2
        )}. Pesquise modelos ECONÔMICOS, marcas custo-benefício, linhas corporativas de entrada, atacadistas e comparadores (Zoom, Buscapé, Mercado Livre, Shopee, KaBuM!, Pichau, Terabyte, Magalu, Amazon) buscando um produto MAIS BARATO que esse valor e que AINDA ATENDA 100% DE TODAS AS ESPECIFICAÇÕES DO EDITAL!`
      : "";
    const tetoAlvoLucro =
      valorUnitarioEstimado > 0
        ? `R$ ${(valorUnitarioEstimado * 0.65).toFixed(2)} ou menos (estimado do órgão: R$ ${valorUnitarioEstimado.toFixed(2)})`
        : "o menor preço real à vista possível no mercado brasileiro";

    return `Você é um comprador especialista em licitações públicas no Brasil focado em MAXIMIZAR LUCRO sem risco de desclassificação técnica.
Use o Google Search para pesquisar em MÚLTIPLOS MARKETPLACES, LOJAS E COMPARADORES BRASILEIROS (${canaisPrioritarios.join(", ")}) os produtos REAIS, NOVOS com nota fiscal e MAIS BARATOS POSSÍVEIS (em R$) que ATENDAM 100% DE TODAS AS ESPECIFICAÇÕES TÉCNICAS DO EDITAL abaixo.${blocoExcluir}${blocoCacaPreco}

PRODUTO SOLICITADO: ${produto}
ESPECIFICAÇÃO TÉCNICA COMPLETA DO EDITAL: ${especificacao || "Conforme descrição padrão de mercado"}
QUANTIDADE LICITADA: ${quantidade} ${unidade}
META DE CUSTO PARA GERAR LUCRO: ${tetoAlvoLucro}
VALOR UNITÁRIO ESTIMADO PELO ÓRGÃO (teto de referência): ${
      valorUnitarioEstimado > 0 ? `R$ ${valorUnitarioEstimado.toFixed(2)}` : "Não informado"
    }
UF DE ENTREGA: ${ufDestino || "Brasil"}

REGRAS RIGOROSAS DE TREINAMENTO (OBRIGATÓRIO SEGUIR À RISCA):
1. FOCO ABSOLUTO EM MENOR PREÇO DENTRO DOS 100%: O objetivo do licitante é LUCRAR com o produto certo. Pesquise ativamente os modelos MAIS BARATOS POSSÍVEIS (linhas de entrada, marcas custo-benefício, marcas nacionais/OEM homologadas, ofertas promocionais à vista/PIX em Mercado Livre, Shopee, Amazon Brasil, Magalu, KaBuM!, Pichau, Terabyte, Kalunga, Casas Bahia, Zoom, Buscapé e distribuidores).
2. PROIBIDO COTAR MODELOS DE LUXO OU PREMIUM DESNECESSÁRIOS: NÃO sugira produtos caros, topo de linha ou grifes caras quando houver modelos econômicos que cumprem exatamente 100% dos requisitos técnicos mínimos do edital (por exemplo: não cote um equipamento de R$ 15.000 se um modelo de R$ 2.500 atende 100% do edital).
3. FILTRO ESTRITO DE 100% DE ESPECIFICAÇÃO (ZERO PARCIAIS): Faça a conferência item a item de TODOS os requisitos mínimos obrigatórios do edital (processador/geração, RAM, SSD/armazenamento, tamanho/resolução de tela, voltagem, potência, capacidade, dimensões, conectividade, garantia, acessórios inclusos como teclado/caneta/suporte quando exigidos).
   - Se o produto NÃO cumprir 100% de TODOS os requisitos obrigatórios (faltar até mesmo 1 requisito mínimo), NÃO inclua na cotação principal — ou marque "atendeEspecificacaoEdital": "parcial" (ofertas parciais serão automaticamente descartadas pelo sistema).
   - Somente marque "atendeEspecificacaoEdital": "total" quando tiver certeza pela ficha técnica real de que o modelo cumpre 100% das especificações mínimas.
4. DIVERSIDADE DE FONTES: Pesquise em 3 a 6 lojas/marketplaces distintos para entregar uma lista comparativa real ordenada do MENOR preço 100% compatível para o maior. NÃO retorne apenas 1 fonte!
5. PROIBIDO cotar acessórios isolados (capa, película, carregador, cabo), peças de reposição, itens usados, seminovos, recondicionados/refurbished, saldo de vitrine ou kits sem dividir pela unidade "${unidade}".
6. Para CADA oferta 100% compatível encontrada, informe:
   - nome exato da loja/marketplace ("fonte"),
   - título exato do produto/modelo encontrado ("titulo"),
   - preço unitário real à vista em R$ ("precoUnitario"),
   - parcelamento se exibido ("parcelamento", ex: "10x de R$ 269,90"),
   - avaliação se exibida ("avaliacao" ex: 4.8 e "totalAvaliacoes" ex: 120),
   - URL real encontrada na busca ("url"),
   - "atendeEspecificacaoEdital": "total" (somente 100% compatíveis) ou "parcial" (será descartado),
   - "destaquesTecnicos": array com 2 tópicos objetivos no formato { "rotulo": "...", "texto": "..." }:
     * Tópico 1 ("Configuração"): ficha técnica objetiva do modelo barato encontrado.
     * Tópico 2 ("100% Edital"): confirmação objetiva de que cumpre todos os requisitos mínimos do edital + por que oferece melhor custo-benefício.
7. NUNCA invente preço nem invente URL. Se a busca NÃO encontrar nenhum anúncio real 100% compatível, retorne "ofertas": [] e "precoUnitarioMedio": 0.
8. Responda EXCLUSIVAMENTE com JSON válido (sem markdown fora do JSON):
{
  "produtoPesquisado": "nome resumido do produto pesquisado",
  "precoUnitarioMinimo": 0,
  "precoUnitarioMedio": 0,
  "fontePrincipal": "nome do canal com o menor preço 100% compatível",
  "ofertas": [
    {
      "fonte": "Mercado Livre | Shopee | Amazon Brasil | Magalu | KaBuM! | Pichau | Kalunga | Casas Bahia",
      "lojasExtras": "opcional, ex: Mercado Livre e mais",
      "titulo": "título exato do produto/modelo no anúncio",
      "precoUnitario": 0,
      "parcelamento": "opcional, ex: 10x de R$ 269,90",
      "avaliacao": 4.8,
      "totalAvaliacoes": 84,
      "url": "https://... somente se encontrada na busca",
      "confiabilidade": "alta | media",
      "atendeEspecificacaoEdital": "total",
      "destaquesTecnicos": [
        { "rotulo": "Configuração", "texto": "specs reais do modelo econômico encontrado" },
        { "rotulo": "100% Edital", "texto": "cumpre 100% dos requisitos mínimos com o menor custo encontrado" }
      ]
    }
  ],
  "observacaoCotacao": "resumo em 1 frase citando quantas lojas foram pesquisadas e qual modelo 100% compatível teve o menor preço"
}`;
  };

  const montarPromptServico = () => `Você é um orçamentista sênior de licitações públicas de SERVIÇOS no Brasil (Lei 14.133/2021).
Pesquise preços REAIS de referência em MÚLTIPLAS fontes oficiais e de mercado brasileiras (SINAPI, Painel de Preços / Compras.gov, PNCP contratos similares, tabelas estaduais, convenções coletivas CCT e empresas prestadoras) para o serviço abaixo.

SERVIÇO SOLICITADO: ${produto}
ESCOPO / ESPECIFICAÇÃO: ${especificacao || "Conforme descrição do edital"}
QUANTIDADE / UNIDADE: ${quantidade} ${unidade}
VALOR UNITÁRIO ESTIMADO PELO ÓRGÃO (referência): ${
    valorUnitarioEstimado > 0 ? `R$ ${valorUnitarioEstimado.toFixed(2)}` : "Não informado"
  }
UF DE EXECUÇÃO: ${ufDestino || "Brasil"}

REGRAS RIGOROSAS:
1. Retorne de 3 a 5 referências/fontes REAIS distintas na EXATA unidade "${unidade}" (ex.: se for MÊS, custo mensal; se for HORA, custo por hora; se for M², custo por m²).
2. Inclua "destaquesTecnicos" em cada referência explicando composição/escopo e aderência ao edital.
3. NUNCA chute nem invente preços ou URLs. Se a busca na web NÃO retornar nenhuma referência real verificável, retorne "ofertas": [] e "precoUnitarioMedio": 0.
4. Responda EXCLUSIVAMENTE com JSON válido (sem markdown fora do JSON):
{
  "produtoPesquisado": "nome resumido do serviço",
  "precoUnitarioMinimo": 0,
  "precoUnitarioMedio": 0,
  "fontePrincipal": "ex: Painel de Preços Gov.br | SINAPI | PNCP",
  "ofertas": [
    {
      "fonte": "nome do site/canal real",
      "titulo": "título da referência ou tabela encontrada",
      "precoUnitario": 0,
      "url": "https://... somente se encontrada na busca",
      "confiabilidade": "alta | media",
      "atendeEspecificacaoEdital": "total | parcial",
      "destaquesTecnicos": [
        { "rotulo": "Escopo e Unidade", "texto": "detalhamento na unidade licitada" },
        { "rotulo": "Aderência ao Edital", "texto": "compatibilidade com o serviço exigido" }
      ]
    }
  ],
  "observacaoCotacao": "resumo objetivo em 1 frase citando as fontes reais utilizadas"
}`;

  let buscaWebRealExecutada = false;
  const fontesWeb: Array<{ titulo: string; url: string }> = [];

  const adicionarFonteWeb = (url: string, titulo?: string) => {
    const u = String(url || "").trim();
    if (!u || !/^https?:\/\//i.test(u)) return;
    if (fontesWeb.some((f) => f.url === u)) return;
    const canal = extrairNomeCanalDeUrlServidor(u, titulo);
    const label = String(titulo || "").trim();
    fontesWeb.push({
      titulo: label && !/^https?:\/\//i.test(label) ? label.slice(0, 110) : canal,
      url: u,
    });
  };

  const executarRodadaBuscaGemini = async (
    promptRodada: string
  ): Promise<{ parsed: any; encontrouFontes: boolean }> => {
    if (!params.serverAi || params.serverAi.provider !== "gemini") {
      return { parsed: {}, encontrouFontes: false };
    }
    const candidateKeys =
      params.serverAi.candidateKeys && params.serverAi.candidateKeys.length > 0
        ? params.serverAi.candidateKeys
        : [params.serverAi.apiKey];

    const antesCount = fontesWeb.length;
    let rawText = "";

    outerLoop: for (const candidateKey of candidateKeys) {
      const cleanKey = String(candidateKey || "").trim();
      if (!cleanKey) continue;
      const ai = createServerGeminiClient(cleanKey);

      // 1. Interactions API (gemini-4-hydrogen + google_search com url_citation)
      try {
        const interactionsApi = (ai as any).interactions;
        if (interactionsApi && typeof interactionsApi.create === "function") {
          const interaction = await interactionsApi.create({
            model: "gemini-4-hydrogen",
            input: promptRodada,
            tools: [{ type: "google_search" }],
            store: false,
          });

          const textParts: string[] = [];
          const collectAnnotations = (blocks: any[]) => {
            if (!Array.isArray(blocks)) return;
            for (const block of blocks) {
              if (block?.type === "text" && typeof block.text === "string") {
                textParts.push(block.text);
              }
              if (Array.isArray(block?.annotations)) {
                for (const ann of block.annotations) {
                  if (ann?.type === "url_citation" && ann?.url) {
                    adicionarFonteWeb(ann.url, ann.title);
                  }
                }
              }
            }
          };

          if (Array.isArray(interaction?.steps)) {
            for (const step of interaction.steps) {
              if (step?.type === "model_output") {
                collectAnnotations(step.content);
              }
            }
          }
          if (Array.isArray(interaction?.outputs)) {
            collectAnnotations(interaction.outputs);
          }

          const textoFinal = sanitizeServerAiText(
            interaction?.output_text || textParts.join("\n")
          );
          if (textoFinal) {
            rawText = textoFinal;
            break outerLoop;
          }
        }
      } catch (interErr: any) {
        const msg = String(interErr?.message || "");
        if (interErr?.status === 401 || interErr?.status === 403 || msg.includes("API_KEY_INVALID")) {
          continue;
        }
      }

      // 2. Fallback para models.generateContent com googleSearch grounding
      const discovered = await discoverServerGeminiModels(cleanKey);
      const baseChain = chooseServerGeminiChain(params.serverAi.model, discovered, cleanKey);
      const searchModels = Array.from(new Set(["gemini-4-hydrogen", ...baseChain])).slice(0, 3);

      for (const modelName of searchModels) {
        try {
          const response = await ai.models.generateContent({
            model: modelName,
            contents: promptRodada,
            config: {
              tools: [{ googleSearch: {} }],
            },
          });

          if (response?.text) {
            rawText = sanitizeServerAiText(response.text);
            const chunks = (response as any)?.candidates?.[0]?.groundingMetadata?.groundingChunks;
            if (Array.isArray(chunks)) {
              for (const ch of chunks) {
                const uri = String(ch?.web?.uri || "").trim();
                const title = String(ch?.web?.title || "").trim();
                if (uri) adicionarFonteWeb(uri, title);
              }
            }
            break outerLoop;
          }
        } catch (groundErr: any) {
          const msg = String(groundErr?.message || "");
          if (groundErr?.status === 401 || groundErr?.status === 403 || msg.includes("API_KEY_INVALID")) {
            break;
          }
        }
      }
    }

    let parsed: any = {};
    if (rawText) {
      try {
        parsed = cleanAndParseJsonServer(rawText) || {};
      } catch {
        parsed = {};
      }
    }
    const encontrouFontes = fontesWeb.length > antesCount;
    if (encontrouFontes) buscaWebRealExecutada = true;
    return { parsed, encontrouFontes };
  };

  const normalizarOfertasBrutas = (
    ofertasBrutas: any[],
    urlsJaUsadas: Set<string>,
    rodadaTag: string
  ): OfertaCotacaoServidor[] => {
    if (!Array.isArray(ofertasBrutas)) return [];
    return ofertasBrutas
      .map((o: any, idx: number): OfertaCotacaoServidor => {
        const urlDireta = /^https?:\/\//i.test(String(o?.url || "").trim())
          ? String(o.url).trim()
          : "";
        const fonteHint = String(o?.fonte || "").trim();
        const tituloLimpo = String(o?.titulo || produto).trim().slice(0, 150);
        const urlVinculada = vincularUrlRealPorCanalServidor({
          urlDireta,
          fonteHint,
          tituloHint: tituloLimpo,
          fontesWeb,
          urlsJaUsadas,
        });
        if (urlVinculada) urlsJaUsadas.add(urlVinculada);

        const fonteLimpa =
          fonteHint || extrairNomeCanalDeUrlServidor(urlVinculada, tituloLimpo);
        const preco = extrairNumeroPrecoServidor(o?.precoUnitario);
        const avalNum = Number(o?.avaliacao);
        const totalAvalNum = Number(o?.totalAvaliacoes);
        const parcelamentoLimpo = String(o?.parcelamento || "").trim().slice(0, 60);
        const lojasExtrasLimpo = String(o?.lojasExtras || "").trim().slice(0, 60);

        return {
          id: `of-${rodadaTag}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          fonte: extrairNomeCanalDeUrlServidor(urlVinculada, fonteLimpa),
          ...(lojasExtrasLimpo ? { lojasExtras: lojasExtrasLimpo } : {}),
          titulo: tituloLimpo,
          precoUnitario: preco,
          ...(parcelamentoLimpo ? { parcelamento: parcelamentoLimpo } : {}),
          ...(Number.isFinite(avalNum) && avalNum > 0 && avalNum <= 5
            ? { avaliacao: Math.round(avalNum * 10) / 10 }
            : {}),
          ...(Number.isFinite(totalAvalNum) && totalAvalNum > 0
            ? { totalAvaliacoes: Math.round(totalAvalNum) }
            : {}),
          url: urlVinculada,
          confiabilidade: o?.confiabilidade === "alta" ? "alta" : "media",
          atendeEspecificacaoEdital:
            o?.atendeEspecificacaoEdital === "parcial" ? "parcial" : "total",
          destaquesTecnicos: normalizarDestaquesTecnicosServidor(
            o?.destaquesTecnicos,
            tituloLimpo,
            fonteLimpa,
            tipoObjeto,
            unidade
          ),
        };
      })
      .filter((o) => o.precoUnitario > 0);
  };

  // Rodada 1: Busca principal multi-marketplaces com aderência às especificações do edital
  const canaisIniciais = CANAIS_VAREJO_BR.filter(
    (c) => !canaisJaListados.some((ex) => normalizarBuscaServidor(ex) === normalizarBuscaServidor(c))
  );
  const promptRodada1 =
    tipoObjeto === "servico"
      ? montarPromptServico()
      : montarPromptProduto(
          canaisIniciais.length >= 3 ? canaisIniciais.slice(0, 7) : CANAIS_VAREJO_BR.slice(0, 7),
          canaisJaListados
        );

  const rodada1 = await executarRodadaBuscaGemini(promptRodada1);
  const urlsUsadas = new Set<string>();
  let ofertasWebNormalizadas = normalizarOfertasBrutas(
    rodada1.parsed?.ofertas,
    urlsUsadas,
    "r1"
  );

  // Rodada 2 complementar automática:
  // Dispara se a Rodada 1 retornou < 3 lojas distintas 100% compatíveis OU se o menor preço encontrado
  // ainda ficou caro (> 68% do estimado do órgão), caçando ativamente modelos econômicos 100% compatíveis!
  const ofertasR1TotalComUrl = ofertasWebNormalizadas.filter(
    (o) =>
      o.atendeEspecificacaoEdital === "total" &&
      /^https?:\/\//i.test(o.url) &&
      !REGEX_USADO_RECONDICIONADO_SRV.test(normalizarBuscaServidor(o.titulo))
  );
  const canaisEncontradosR1 = Array.from(new Set(ofertasR1TotalComUrl.map((o) => o.fonte)));
  const menorPrecoR1 =
    ofertasR1TotalComUrl.length > 0
      ? Math.min(...ofertasR1TotalComUrl.map((o) => o.precoUnitario))
      : 0;
  const precoAindaAltoR1 =
    valorUnitarioEstimado > 0 &&
    (menorPrecoR1 <= 0 || menorPrecoR1 > valorUnitarioEstimado * 0.68);

  if (
    tipoObjeto === "produto" &&
    params.serverAi &&
    (canaisEncontradosR1.length < 3 || precoAindaAltoR1)
  ) {
    const excluirR2 = Array.from(new Set([...canaisJaListados, ...canaisEncontradosR1]));
    const canaisRestantes = CANAIS_VAREJO_BR.filter(
      (c) => !excluirR2.some((ex) => normalizarBuscaServidor(ex) === normalizarBuscaServidor(c))
    );
    const promptRodada2 = montarPromptProduto(
      canaisRestantes.length >= 2 ? canaisRestantes.slice(0, 7) : CANAIS_VAREJO_BR.slice(0, 8),
      precoAindaAltoR1 ? canaisJaListados : excluirR2,
      {
        modoCacaMenorPreco: precoAindaAltoR1 && menorPrecoR1 > 0,
        menorPrecoAteAgora: menorPrecoR1,
      }
    );
    const rodada2 = await executarRodadaBuscaGemini(promptRodada2);
    const ofertasR2 = normalizarOfertasBrutas(rodada2.parsed?.ofertas, urlsUsadas, "r2");
    ofertasWebNormalizadas = [...ofertasWebNormalizadas, ...ofertasR2];
  }

  // Coleta ofertas de serviços homologados reais no PNCP quando o objeto é SERVIÇO
  const ofertasPncpServicosRaw =
    tipoObjeto === "servico"
      ? await consultarReferenciaServicosPncpServidor({
          termo: termoBuscaLimpo || produto,
          valorUnitarioEstimado,
        })
      : [];

  const ofertasPncpServicos: OfertaCotacaoServidor[] = ofertasPncpServicosRaw.map((op, i) => {
    adicionarFonteWeb(op.url, op.titulo);
    return {
      id: `of-pncp-${i}`,
      fonte: op.fonte,
      titulo: op.titulo,
      precoUnitario: op.precoUnitario,
      url: op.url,
      confiabilidade: op.confiabilidade,
      atendeEspecificacaoEdital: "total",
      destaquesTecnicos: [
        { rotulo: "Base Oficial", texto: `Contrato público homologado no PNCP (${unidade}).` },
        { rotulo: "100% Edital", texto: "Serviço de escopo compatível encontrado em contratação pública real." },
      ],
    };
  });

  // Mescla e deduplica por (canal + título normalizado + preço)
  const dedupMap = new Map<string, OfertaCotacaoServidor>();
  for (const ofItem of [...ofertasWebNormalizadas, ...ofertasPncpServicos]) {
    const chave = `${normalizarBuscaServidor(ofItem.fonte)}::${normalizarBuscaServidor(ofItem.titulo).slice(0, 48)}::${Math.round(ofItem.precoUnitario)}`;
    const existente = dedupMap.get(chave);
    if (!existente || ofItem.destaquesTecnicos.length > existente.destaquesTecnicos.length) {
      dedupMap.set(chave, ofItem);
    }
  }
  let ofertasCombinadas = Array.from(dedupMap.values());
  const totalParciaisDescartadas = ofertasCombinadas.filter(
    (o) => o.atendeEspecificacaoEdital !== "total"
  ).length;

  // REGRA ESTRITA DE 100% DE ESPECIFICAÇÃO:
  // Descarta integralmente qualquer oferta marcada como "parcial" (zero risco de cotar item inferior)
  ofertasCombinadas = ofertasCombinadas.filter((o) => o.atendeEspecificacaoEdital === "total");

  // Filtro anti-acessório e anti-usado/recondicionado para produtos novos com NF-e
  if (tipoObjeto === "produto") {
    const prodNorm = normalizarBuscaServidor(produto);
    const pediuUsado = REGEX_USADO_RECONDICIONADO_SRV.test(prodNorm);
    ofertasCombinadas = ofertasCombinadas.filter((o) => {
      const titNorm = normalizarBuscaServidor(o.titulo);
      if (!REGEX_ACESSORIO_LEAD_SRV.test(prodNorm) && REGEX_ACESSORIO_LEAD_SRV.test(titNorm.slice(0, 85))) {
        return false;
      }
      if (!pediuUsado && REGEX_USADO_RECONDICIONADO_SRV.test(titNorm)) {
        return false;
      }
      return true;
    });
  }

  // Coerência de ordem de grandeza frente ao valor estimado (protegendo ofertas econômicas legítimas)
  if (valorUnitarioEstimado > 0 && ofertasCombinadas.length > 0) {
    const coerentes = ofertasCombinadas.filter(
      (o) =>
        o.precoUnitario >= valorUnitarioEstimado * 0.12 &&
        o.precoUnitario <= valorUnitarioEstimado * 2.5
    );
    if (coerentes.length > 0) {
      ofertasCombinadas = coerentes;
    } else if (ofertasCombinadas.every((o) => o.precoUnitario < valorUnitarioEstimado * 0.08)) {
      ofertasCombinadas = [];
    }
  }

  // Exige URL real verificável e ordena ESTRITAMENTE do MENOR preço 100% compatível para o maior
  let ofertasComUrlReal = ofertasCombinadas
    .filter((o) => /^https?:\/\//i.test(o.url))
    .sort((a, b) => a.precoUnitario - b.precoUnitario);

  // Remove ofertas superfaturadas/de luxo (> 2.4x do menor preço 100% compatível) sem nunca eliminar as mais baratas!
  if (ofertasComUrlReal.length >= 3) {
    const menorValido = ofertasComUrlReal[0].precoUnitario;
    const faixaEconomica = ofertasComUrlReal.filter(
      (o) => o.precoUnitario <= menorValido * 2.4
    );
    if (faixaEconomica.length >= 1) {
      ofertasComUrlReal = faixaEconomica;
    }
  }

  // Garante diversidade de canais mantendo os menores preços 100% compatíveis no topo (até 8 ofertas)
  const ofertasFinais: OfertaCotacaoServidor[] = [];
  const contagemPorCanal = new Map<string, number>();
  for (const o of ofertasComUrlReal) {
    const cKey = normalizarBuscaServidor(o.fonte);
    const count = contagemPorCanal.get(cKey) || 0;
    if (count < 2) {
      ofertasFinais.push(o);
      contagemPorCanal.set(cKey, count + 1);
    }
    if (ofertasFinais.length >= 8) break;
  }

  const parsed = rodada1.parsed || {};

  let precoUnitarioMinimo = 0;
  let precoUnitarioMedio = 0;

  if (ofertasFinais.length > 0) {
    // Reafirma ordenação estrita pelo menor preço 100% compatível na posição 0
    ofertasFinais.sort((a, b) => a.precoUnitario - b.precoUnitario);
    const precos = ofertasFinais.map((o) => o.precoUnitario);
    precoUnitarioMinimo = precos[0];
    const mid = Math.floor(precos.length / 2);
    precoUnitarioMedio =
      precos.length % 2 === 1
        ? precos[mid]
        : Math.round(((precos[mid - 1] + precos[mid]) / 2) * 100) / 100;
  }

  const fonteConfiavel =
    precoUnitarioMinimo > 0 &&
    ofertasFinais.length > 0 &&
    ofertasFinais.every((o) => o.atendeEspecificacaoEdital === "total") &&
    /^https?:\/\//i.test(ofertasFinais[0].url) &&
    (buscaWebRealExecutada || ofertasPncpServicos.length > 0);

  if (!fonteConfiavel) {
    const motivo = !params.serverAi
      ? "Chave de API Gemini não configurada no servidor para realizar pesquisa real de preços."
      : totalParciaisDescartadas > 0
      ? "Nenhuma oferta 100% compatível com todas as especificações técnicas do edital foi encontrada em lojas confiáveis (anúncios parciais ou inferiores foram descartados)."
      : tipoObjeto === "servico"
      ? "Não foram encontradas referências verificáveis (PNCP / SINAPI / Painel de Preços) para este serviço na unidade licitada."
      : "Não foi possível localizar produtos novos 100% compatíveis com as especificações do edital em marketplaces brasileiros.";

    return {
      produtoPesquisado: String(parsed?.produtoPesquisado || termoBuscaLimpo || produto).trim(),
      tipoObjeto,
      fonteConfiavel: false,
      precoUnitarioMinimo: 0,
      precoUnitarioMedio: 0,
      fontePrincipal: "Sem fonte 100% compatível",
      canalPrincipal: "",
      urlCanalPrincipal: "",
      origemPesquisa: "sem_fonte",
      ofertas: [],
      fontesWeb: [],
      observacaoCotacao: motivo,
      motivoIndisponibilidadeFonte: motivo,
      totalCanaisUnicos: 0,
    };
  }

  const ofertaPrincipal = ofertasFinais[0];
  const urlCanalPrincipal = ofertaPrincipal.url;
  const canalPrincipal = extrairNomeCanalDeUrlServidor(
    urlCanalPrincipal,
    ofertaPrincipal.fonte || parsed?.fontePrincipal
  );
  const canaisUnicos = new Set(ofertasFinais.map((o) => normalizarBuscaServidor(o.fonte)));
  const origemPesquisa: "busca_web_tempo_real" | "pncp_servicos" =
    !buscaWebRealExecutada && ofertasPncpServicos.length > 0
      ? "pncp_servicos"
      : "busca_web_tempo_real";

  return {
    produtoPesquisado: String(parsed?.produtoPesquisado || termoBuscaLimpo || produto).trim(),
    tipoObjeto,
    fonteConfiavel: true,
    precoUnitarioMinimo,
    precoUnitarioMedio,
    fontePrincipal: canalPrincipal,
    canalPrincipal,
    urlCanalPrincipal,
    origemPesquisa,
    ofertas: ofertasFinais.map((o) => ({
      ...o,
      fonte: extrairNomeCanalDeUrlServidor(o.url, o.fonte),
    })),
    fontesWeb: fontesWeb.slice(0, 8),
    totalCanaisUnicos: canaisUnicos.size,
    observacaoCotacao:
      String(parsed?.observacaoCotacao || "").trim() ||
      `Pesquisa em ${canaisUnicos.size} loja${canaisUnicos.size > 1 ? "s" : ""} (${ofertasFinais.length} oferta${ofertasFinais.length > 1 ? "s" : ""}) — menor preço em ${canalPrincipal}.`,
  };
}

// 9.1 /api/autopilot/quote-price — Cotação multi-marketplaces (Google Search + aderência ao edital)
app.post("/api/autopilot/quote-price", async (req, res) => {
  const serverAi = await resolveServerAiConfig(req.body?.aiConfig, req.headers.authorization);
  if (!serverAi) {
    return res.status(400).json({
      error: "Chave de API não configurada. Insira sua chave em 'IA & Modelos' e clique em 'Salvar Configurações'.",
    });
  }

  try {
    const produto = String(req.body?.produto || "").trim();
    const especificacao = String(req.body?.especificacao || "").trim().slice(0, 1500);
    const quantidade = Math.max(1, Number(req.body?.quantidade) || 1);
    const unidade = String(req.body?.unidade || "UN").trim();
    const valorUnitarioEstimado = Math.max(0, Number(req.body?.valorUnitarioEstimado) || 0);
    const ufDestino = String(req.body?.ufDestino || "").trim().toUpperCase();
    const tipoObjetoReq =
      req.body?.tipoObjeto === "servico" || req.body?.tipoObjeto === "produto"
        ? (req.body.tipoObjeto as TipoObjetoServidor)
        : undefined;
    const canaisJaListados = Array.isArray(req.body?.canaisJaListados)
      ? req.body.canaisJaListados.map((c: any) => String(c || "").trim()).filter(Boolean)
      : [];

    if (!produto) {
      return res.status(400).json({ error: "Informe o nome/objeto do produto para cotação." });
    }

    const quote = await executarCotacaoRobustaServidor({
      serverAi,
      produto,
      especificacao,
      quantidade,
      unidade,
      valorUnitarioEstimado,
      ufDestino,
      tipoObjeto: tipoObjetoReq,
      canaisJaListados,
    });

    return res.json({ quote });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao cotar preço de mercado na IA." });
  }
});

// 9.2 /api/autopilot/competitiveness — Histórico real de descontos praticados no PNCP pelo órgão/objeto
async function consultarCompetitividadePncpServidor(params: {
  cnpjOrgao?: string;
  orgao?: string;
  objeto?: string;
}): Promise<{
  amostraAnalisada: number;
  descontoMedioHistoricoPct: number;
  descontoMinPct: number;
  descontoMaxPct: number;
  fonteConsulta: "pncp_orgao" | "pncp_objeto" | "sem_dados";
}> {
  const cnpjLimpo = String(params.cnpjOrgao || "").replace(/\D/g, "");
  const objetoLimpo = String(params.objeto || "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 5)
    .join(" ");

  const extrairDescontosDeLista = async (
    items: any[],
    limiteDetalhes = 5
  ): Promise<number[]> => {
    const descontos: number[] = [];
    const candidatosDetalhe: Array<{ cnpj: string; ano: string; seq: string }> = [];

    for (const it of items) {
      const est = Number(it?.valor_global ?? it?.valorTotalEstimado ?? it?.valor_estimado ?? 0);
      const hom = Number(it?.valor_homologado ?? it?.valorTotalHomologado ?? 0);
      if (est > 0 && hom > 0 && hom <= est * 1.05) {
        const pct = Math.max(0, Math.min(80, ((est - hom) / est) * 100));
        descontos.push(Math.round(pct * 10) / 10);
        continue;
      }
      const ctrl = String(it?.numero_controle_pncp || it?.numeroControlePNCP || "").trim();
      const m = ctrl.match(/^(\d{14})-\d+-(\d+)\/(\d{4})$/);
      if (m && candidatosDetalhe.length < limiteDetalhes) {
        candidatosDetalhe.push({ cnpj: m[1], seq: String(Number(m[2])), ano: m[3] });
      }
    }

    if (descontos.length < 3 && candidatosDetalhe.length > 0) {
      await Promise.all(
        candidatosDetalhe.map(async (c) => {
          try {
            const ctrlAbort = new AbortController();
            const t = setTimeout(() => ctrlAbort.abort(), 5000);
            const r = await fetch(
              `https://pncp.gov.br/api/consulta/v1/orgaos/${c.cnpj}/compras/${c.ano}/${c.seq}`,
              { signal: ctrlAbort.signal, headers: { Accept: "application/json" } }
            );
            clearTimeout(t);
            if (!r.ok) return;
            const det: any = await r.json().catch(() => null);
            const est = Number(det?.valorTotalEstimado ?? 0);
            const hom = Number(det?.valorTotalHomologado ?? 0);
            if (est > 0 && hom > 0 && hom <= est * 1.05) {
              const pct = Math.max(0, Math.min(80, ((est - hom) / est) * 100));
              descontos.push(Math.round(pct * 10) / 10);
            }
          } catch {
            // ignore individual timeout
          }
        })
      );
    }

    return descontos;
  };

  const buscarPncpEncerradas = async (query: string): Promise<any[]> => {
    if (!query) return [];
    try {
      const ctrlAbort = new AbortController();
      const t = setTimeout(() => ctrlAbort.abort(), 6500);
      const url = `https://pncp.gov.br/api/search/?q=${encodeURIComponent(
        query
      )}&tipos_documento=edital&status=encerradas&pagina=1&tam_pagina=12`;
      const resp = await fetch(url, {
        signal: ctrlAbort.signal,
        headers: { Accept: "application/json" },
      });
      clearTimeout(t);
      if (!resp.ok) return [];
      const json: any = await resp.json().catch(() => null);
      return Array.isArray(json?.items) ? json.items : [];
    } catch {
      return [];
    }
  };

  let descontos: number[] = [];
  let fonteConsulta: "pncp_orgao" | "pncp_objeto" | "sem_dados" = "sem_dados";

  if (cnpjLimpo.length === 14) {
    const itensOrgao = await buscarPncpEncerradas(cnpjLimpo);
    descontos = await extrairDescontosDeLista(itensOrgao, 5);
    if (descontos.length > 0) fonteConsulta = "pncp_orgao";
  }

  if (descontos.length < 2 && objetoLimpo.length >= 3) {
    const itensObj = await buscarPncpEncerradas(objetoLimpo);
    const descObj = await extrairDescontosDeLista(itensObj, 4);
    if (descObj.length > 0) {
      descontos = [...descontos, ...descObj];
      if (fonteConsulta === "sem_dados") fonteConsulta = "pncp_objeto";
    }
  }

  if (descontos.length === 0) {
    return {
      amostraAnalisada: 0,
      descontoMedioHistoricoPct: 0,
      descontoMinPct: 0,
      descontoMaxPct: 0,
      fonteConsulta: "sem_dados",
    };
  }

  const soma = descontos.reduce((a, b) => a + b, 0);
  const media = Math.round((soma / descontos.length) * 10) / 10;
  return {
    amostraAnalisada: descontos.length,
    descontoMedioHistoricoPct: media,
    descontoMinPct: Math.min(...descontos),
    descontoMaxPct: Math.max(...descontos),
    fonteConsulta,
  };
}

app.post("/api/autopilot/competitiveness", async (req, res) => {
  try {
    const cnpjOrgao = String(req.body?.cnpjOrgao || "").trim();
    const orgao = String(req.body?.orgao || "").trim();
    const objeto = String(req.body?.objeto || "").trim();
    const stats = await consultarCompetitividadePncpServidor({ cnpjOrgao, orgao, objeto });
    return res.json({ competitiveness: stats });
  } catch (err: any) {
    return res.status(500).json({
      error: err?.message || "Erro ao consultar histórico de competitividade no PNCP.",
    });
  }
});

// 9.3 Agendador 24h em Segundo Plano no Servidor (11:00 e 18:00 BRT) + Histórico & Notificações ao Abrir o App
interface ServerAutopilotHistoryEntry {
  id: string;
  executadoEm: string;
  origem: "servidor_agendado" | "servidor_manual" | "navegador_manual";
  janelaKey?: string;
  totalEncontrado: number;
  processadas: number;
  aprovadas: number;
  descartadasNegativas: number;
  descartadasForaEscopo?: number;
  semFonteConfiavel?: number;
  reprovadasCapag: number;
  reprovadasMargem: number;
  erros: number;
  resumo: string;
}

interface ServerAutopilotState {
  config: any | null;
  ultimaSincronizacaoEm: string | null;
  ultimaExecucaoServidorEm: string | null;
  janelasExecutadasServidor: Record<string, string>;
  historicoExecucoes: ServerAutopilotHistoryEntry[];
  notificacoesNaoLidas: Array<{
    id: string;
    criadoEm: string;
    titulo: string;
    mensagem: string;
    aprovadas: number;
    totalProcessadas: number;
  }>;
  resultadosServidor: any[];
}

const AUTOPILOT_STORE_DIR = path.join(__dirname, ".autopilot-store");
const AUTOPILOT_STORE_FILE = path.join(AUTOPILOT_STORE_DIR, "state.json");

const DEFAULT_SERVER_AUTOPILOT_STATE: ServerAutopilotState = {
  config: null,
  ultimaSincronizacaoEm: null,
  ultimaExecucaoServidorEm: null,
  janelasExecutadasServidor: {},
  historicoExecucoes: [],
  notificacoesNaoLidas: [],
  resultadosServidor: [],
};

let serverAutopilotState: ServerAutopilotState = (() => {
  try {
    if (fs.existsSync(AUTOPILOT_STORE_FILE)) {
      const raw = fs.readFileSync(AUTOPILOT_STORE_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          ...DEFAULT_SERVER_AUTOPILOT_STATE,
          ...parsed,
          janelasExecutadasServidor: parsed.janelasExecutadasServidor || {},
          historicoExecucoes: Array.isArray(parsed.historicoExecucoes) ? parsed.historicoExecucoes : [],
          notificacoesNaoLidas: Array.isArray(parsed.notificacoesNaoLidas) ? parsed.notificacoesNaoLidas : [],
          resultadosServidor: Array.isArray(parsed.resultadosServidor) ? parsed.resultadosServidor : [],
        };
      }
    }
  } catch {
    // ignore read failure in read-only environments
  }
  return { ...DEFAULT_SERVER_AUTOPILOT_STATE };
})();

let serverAutopilotRunning = false;

function persistServerAutopilotState(): void {
  try {
    if (!fs.existsSync(AUTOPILOT_STORE_DIR)) {
      fs.mkdirSync(AUTOPILOT_STORE_DIR, { recursive: true });
    }
    fs.writeFileSync(AUTOPILOT_STORE_FILE, JSON.stringify(serverAutopilotState, null, 2), "utf-8");
  } catch {
    // fallback in-memory when disk is read-only
  }
}

function obterDataHoraBrasilia(date: Date = new Date()): {
  dataKey: string;
  hora: number;
  minuto: number;
} {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Sao_Paulo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value || "00";
    return {
      dataKey: `${get("year")}-${get("month")}-${get("day")}`,
      hora: Number(get("hour")) % 24,
      minuto: Number(get("minute")),
    };
  } catch {
    const yyyy = date.getFullYear();
    const mm = String(date.getMonth() + 1).padStart(2, "0");
    const dd = String(date.getDate()).padStart(2, "0");
    return { dataKey: `${yyyy}-${mm}-${dd}`, hora: date.getHours(), minuto: date.getMinutes() };
  }
}

const ICMS_UF_SERVER: Record<string, number> = {
  AC: 19, AL: 19, AM: 20, AP: 18, BA: 20.5, CE: 20, DF: 20, ES: 17, GO: 19,
  MA: 23, MG: 18, MS: 17, MT: 17, PA: 19, PB: 20, PE: 20.5, PI: 22.5, PR: 19.5,
  RJ: 22, RN: 20, RO: 19.5, RR: 20, RS: 17, SC: 17, SE: 19, SP: 18, TO: 20,
};

const CAPAG_ESTADOS_BONS_SERVER = new Set([
  "ES", "PR", "SC", "SP", "PB", "CE", "BA", "MT", "MS", "RO", "TO", "DF", "SE", "AL", "MA", "PA", "AM", "AP", "AC", "RR", "PE", "PI",
]);

const CAPAG_MUNICIPIOS_CURADOS_SERVER: Record<string, "A+" | "A" | "B" | "C" | "D"> = {
  "sao paulo|SP": "A",
  "campinas|SP": "A",
  "sao jose dos campos|SP": "A+",
  "sorocaba|SP": "A",
  "ribeirao preto|SP": "A",
  "santos|SP": "A",
  "barueri|SP": "A+",
  "osasco|SP": "A",
  "guarulhos|SP": "B",
  "santo andre|SP": "B",
  "sao bernardo do campo|SP": "B",
  "maua|SP": "C",
  "curitiba|PR": "A+",
  "londrina|PR": "A",
  "maringa|PR": "A+",
  "cascavel|PR": "A",
  "joinville|SC": "A+",
  "florianopolis|SC": "A",
  "blumenau|SC": "A",
  "itajai|SC": "A+",
  "porto alegre|RS": "A",
  "caxias do sul|RS": "A",
  "canoas|RS": "B",
  "belo horizonte|MG": "A",
  "uberlandia|MG": "A",
  "contagem|MG": "B",
  "juiz de fora|MG": "B",
  "rio de janeiro|RJ": "B",
  "niteroi|RJ": "A",
  "duque de caxias|RJ": "C",
  "nova iguacu|RJ": "C",
  "campos dos goytacazes|RJ": "C",
  "vitoria|ES": "A+",
  "vila velha|ES": "A",
  "serra|ES": "A",
  "salvador|BA": "A",
  "feira de santana|BA": "B",
  "fortaleza|CE": "B",
  "recife|PE": "B",
  "jaboatao dos guararapes|PE": "B",
  "joao pessoa|PB": "A",
  "natal|RN": "C",
  "maceio|AL": "B",
  "aracaju|SE": "B",
  "sao luis|MA": "B",
  "teresina|PI": "C",
  "goiania|GO": "B",
  "aparecida de goiania|GO": "B",
  "cuiaba|MT": "C",
  "campo grande|MS": "B",
  "manaus|AM": "B",
  "belem|PA": "C",
  "palmas|TO": "B",
  "porto velho|RO": "B",
  "rio branco|AC": "B",
  "macapa|AP": "B",
  "boa vista|RR": "A",
};

interface RegistroCapagStnServidor {
  codigoIbge?: string;
  nome: string;
  uf: string;
  notaCapag: "A+" | "A" | "B" | "C" | "D";
  endividamento?: number;
  poupancaCorrente?: number;
  liquidez?: number;
  anoReferencia?: number;
  fonteOficial?: string;
}

const CAPAG_STN_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CAPAG_STN_FAIL_TTL_MS = 30 * 60 * 1000;

let capagStnMunicipiosCache: {
  fetchedAt: number;
  ok: boolean;
  source: "tesouro_transparente_ckan" | "fallback_local";
  resourceName: string;
  updatedAt: string;
  municipios: RegistroCapagStnServidor[];
  byIbge: Map<string, RegistroCapagStnServidor>;
  byChave: Map<string, RegistroCapagStnServidor>;
} = {
  fetchedAt: 0,
  ok: false,
  source: "fallback_local",
  resourceName: "",
  updatedAt: "",
  municipios: [],
  byIbge: new Map(),
  byChave: new Map(),
};

let capagStnInFlight: Promise<typeof capagStnMunicipiosCache> | null = null;

function normalizarTextoServer(v?: string | null): string {
  return String(v || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizarNotaCapagServer(raw?: string | null): "A+" | "A" | "B" | "C" | "D" | null {
  const v = String(raw || "").trim().toUpperCase().replace(/\s+/g, "");
  if (v === "A+" || v === "A" || v === "B" || v === "C" || v === "D") return v;
  return null;
}

function parseNumeroCapagServer(raw?: string | null): number | undefined {
  const cleaned = String(raw || "")
    .trim()
    .replace(/%/g, "")
    .replace(/\.(?=\d{3}(?:[,\s]|$))/g, "")
    .replace(",", ".");
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : undefined;
}

function splitCsvLineServer(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseCsvCapagMunicipiosServer(csvText: string): RegistroCapagStnServidor[] {
  const cleanText = csvText.replace(/^\uFEFF/, "");
  const lines = cleanText.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const semiCount = (headerLine.match(/;/g) || []).length;
  const commaCount = (headerLine.match(/,/g) || []).length;
  const delimiter = semiCount >= commaCount ? ";" : ",";

  const headers = splitCsvLineServer(headerLine, delimiter).map((h) => normalizarTextoServer(h));
  const findCol = (patterns: RegExp[]): number =>
    headers.findIndex((h) => patterns.some((rx) => rx.test(h)));

  const idxIbge = findCol([/^(cod|codigo).*(ibge|mun)/, /^ibge$/, /^cod mun/]);
  const idxNome = findCol([/^(nome.*mun|municipio|ente|instituicao|nome)$/]);
  const idxUf = findCol([/^(uf|sigla uf|estado)$/]);
  const idxCapag = findCol([
    /^capag$/,
    /nota.*capag/,
    /capag.*final/,
    /classificacao.*capag/,
    /^classificacao$/,
    /^nota$/,
  ]);
  const idxEndivVal = findCol([/endividamento.*valor/, /indicador.*1.*valor/, /^ind.*1$/, /^dc.*rcl/]);
  const idxPoupVal = findCol([/poupanca.*valor/, /indicador.*2.*valor/, /^ind.*2$/]);
  const idxLiqVal = findCol([/liquidez.*valor/, /indicador.*3.*valor/, /^ind.*3$/]);
  const idxAno = findCol([/^(ano|exercicio|ano base|periodo)$/]);

  if (idxNome < 0 || idxUf < 0 || idxCapag < 0) return [];

  const registros: RegistroCapagStnServidor[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitCsvLineServer(lines[i], delimiter);
    const uf = String(cols[idxUf] || "").trim().toUpperCase();
    if (uf.length !== 2 || !/^[A-Z]{2}$/.test(uf)) continue;

    const nome = String(cols[idxNome] || "").trim();
    if (!nome) continue;

    const notaCapag = normalizarNotaCapagServer(cols[idxCapag]);
    if (!notaCapag) continue;

    const codigoIbgeRaw = idxIbge >= 0 ? String(cols[idxIbge] || "").replace(/\D/g, "") : "";
    const codigoIbge = codigoIbgeRaw.length >= 6 ? codigoIbgeRaw : undefined;
    const anoNum = idxAno >= 0 ? Number(String(cols[idxAno] || "").replace(/\D/g, "").slice(0, 4)) : NaN;

    registros.push({
      codigoIbge,
      nome,
      uf,
      notaCapag,
      endividamento: idxEndivVal >= 0 ? parseNumeroCapagServer(cols[idxEndivVal]) : undefined,
      poupancaCorrente: idxPoupVal >= 0 ? parseNumeroCapagServer(cols[idxPoupVal]) : undefined,
      liquidez: idxLiqVal >= 0 ? parseNumeroCapagServer(cols[idxLiqVal]) : undefined,
      anoReferencia: Number.isFinite(anoNum) && anoNum >= 2018 ? anoNum : undefined,
      fonteOficial: "Tesouro Transparente / STN Oficial (CAPAG Municípios)",
    });
  }

  return registros;
}

async function obterCapagOficialMunicipiosServidor(forceRefresh = false): Promise<typeof capagStnMunicipiosCache> {
  const agora = Date.now();
  const ttl = capagStnMunicipiosCache.ok ? CAPAG_STN_CACHE_TTL_MS : CAPAG_STN_FAIL_TTL_MS;
  if (!forceRefresh && capagStnMunicipiosCache.fetchedAt > 0 && agora - capagStnMunicipiosCache.fetchedAt < ttl) {
    return capagStnMunicipiosCache;
  }

  if (capagStnInFlight) return capagStnInFlight;

  capagStnInFlight = (async () => {
    try {
      const pkgResp = await fetch(
        "https://www.tesourotransparente.gov.br/ckan/api/3/action/package_show?id=capag-municipios",
        {
          headers: { Accept: "application/json", "User-Agent": "LicitacoesInteligente/1.0" },
          signal: AbortSignal.timeout(9000),
        }
      );

      if (!pkgResp.ok) {
        throw new Error(`CKAN Tesouro Transparente HTTP ${pkgResp.status}`);
      }

      const pkgJson: any = await pkgResp.json();
      const resources: any[] = Array.isArray(pkgJson?.result?.resources) ? pkgJson.result.resources : [];

      const csvResources = resources
        .filter((r) => {
          const fmt = String(r?.format || "").toLowerCase();
          const url = String(r?.url || "").toLowerCase();
          return fmt.includes("csv") || url.endsWith(".csv");
        })
        .sort((a, b) => {
          const da = Date.parse(String(a?.last_modified || a?.created || "")) || 0;
          const db = Date.parse(String(b?.last_modified || b?.created || "")) || 0;
          return db - da;
        });

      for (const resItem of csvResources.slice(0, 3)) {
        const csvUrl = String(resItem?.url || "").trim();
        if (!csvUrl) continue;
        try {
          const csvResp = await fetch(csvUrl, {
            headers: { "User-Agent": "LicitacoesInteligente/1.0" },
            signal: AbortSignal.timeout(12000),
          });
          if (!csvResp.ok) continue;
          const buf = await csvResp.arrayBuffer();
          let texto = new TextDecoder("utf-8").decode(buf);
          if (texto.includes("\uFFFD")) {
            try {
              texto = new TextDecoder("latin1").decode(buf);
            } catch {
              // mantém utf-8
            }
          }
          const registros = parseCsvCapagMunicipiosServer(texto);
          if (registros.length >= 100) {
            const byIbge = new Map<string, RegistroCapagStnServidor>();
            const byChave = new Map<string, RegistroCapagStnServidor>();
            for (const reg of registros) {
              if (reg.codigoIbge) byIbge.set(reg.codigoIbge, reg);
              byChave.set(`${normalizarTextoServer(reg.nome)}|${reg.uf}`, reg);
            }
            capagStnMunicipiosCache = {
              fetchedAt: Date.now(),
              ok: true,
              source: "tesouro_transparente_ckan",
              resourceName: String(resItem?.name || resItem?.description || "CAPAG Municípios STN"),
              updatedAt: String(resItem?.last_modified || resItem?.created || new Date().toISOString()),
              municipios: registros,
              byIbge,
              byChave,
            };
            return capagStnMunicipiosCache;
          }
        } catch {
          // tenta próximo recurso CSV
        }
      }

      capagStnMunicipiosCache = {
        ...capagStnMunicipiosCache,
        fetchedAt: Date.now(),
        ok: false,
        source: "fallback_local",
      };
      return capagStnMunicipiosCache;
    } catch {
      capagStnMunicipiosCache = {
        ...capagStnMunicipiosCache,
        fetchedAt: Date.now(),
        ok: false,
        source: "fallback_local",
      };
      return capagStnMunicipiosCache;
    } finally {
      capagStnInFlight = null;
    }
  })();

  return capagStnInFlight;
}

function extrairMunicipioDeOrgaoServer(orgao?: string | null): string {
  const txt = String(orgao || "").trim();
  if (!txt) return "";
  const padroes = [
    /(?:prefeitura\s+municipal|prefeitura|munic[ií]pio|c[aâ]mara\s+municipal|fundo\s+municipal(?:\s+de\s+[a-zA-ZÀ-ÿ\s]{2,28})?|autarquia\s+municipal(?:\s+de\s+[a-zA-ZÀ-ÿ\s]{2,28})?|secretaria\s+municipal(?:\s+de\s+[a-zA-ZÀ-ÿ\s]{2,28})?)\s+(?:de|da|do|das|dos)\s+([A-ZÀ-ÿa-zà-ÿ][A-ZÀ-ÿa-zà-ÿ\s'-]{1,45})/i,
  ];
  for (const rx of padroes) {
    const m = txt.match(rx);
    if (m?.[1]) {
      const limpo = m[1]
        .replace(/\s*[-–/]\s*(?:estado\s+d[eao]\s+.*|[A-Z]{2})\b.*$/i, "")
        .replace(/\s*\(.*$/, "")
        .trim();
      if (limpo.length >= 2) return limpo;
    }
  }
  return "";
}

function avaliarCapagRapidaServidor(
  orgao: string,
  uf: string,
  municipio?: string,
  codigoIbge?: string,
  esferaId?: string
): { nota: "A+" | "A" | "B" | "C" | "D"; elegivel: boolean; status: string; enteNome: string; esfera: "Município" | "Estado" | "União" } {
  const n = normalizarTextoServer(orgao);
  const ufUp = String(uf || "").trim().toUpperCase();
  const esferaNorm = String(esferaId || "").trim().toUpperCase();
  const munLimpo = String(municipio || "").trim() || extrairMunicipioDeOrgaoServer(orgao);
  const ehOrgaoMunicipal =
    esferaNorm === "M" ||
    /\b(prefeitura|municipio|camara municipal|fundo municipal|secretaria municipal|autarquia municipal|saae|previdencia municipal)\b/.test(n);
  const ehOrgaoFederal =
    !ehOrgaoMunicipal &&
    (esferaNorm === "F" ||
      /\b(ministerio d|exercito brasileiro|comando do exercito|marinha do brasil|comando da aeronautica|universidade federal|instituto federal|justica federal|tribunal regional|policia federal|ibge|inss|dnit|fiocruz|embrapa|ebserh|governo federal)\b/.test(n));
  const ehOrgaoEstadual =
    !ehOrgaoMunicipal &&
    !ehOrgaoFederal &&
    (esferaNorm === "E" ||
      /\b(governo do estado|secretaria de estado|secretaria estadual|policia militar do estado|corpo de bombeiros militar|tribunal de justica do estado|assembleia legislativa|defensoria publica do estado|ministerio publico do estado)\b/.test(n));

  if (ehOrgaoFederal) {
    return {
      nota: "A+",
      elegivel: true,
      status: "Excelente Pagador (União)",
      enteNome: "União Federal",
      esfera: "União",
    };
  }

  // Prioriza o CAPAG do Município sempre que houver cidade identificada ou órgão municipal
  if (munLimpo && !ehOrgaoEstadual) {
    const ibgeLimpo = String(codigoIbge || "").replace(/\D/g, "");
    const chaveMun = `${normalizarTextoServer(munLimpo)}|${ufUp}`;

    // 1. Base oficial STN (quando sincronizada em cache)
    const regStn =
      (ibgeLimpo ? capagStnMunicipiosCache.byIbge.get(ibgeLimpo) : undefined) ||
      capagStnMunicipiosCache.byChave.get(chaveMun);

    if (regStn) {
      const nota = regStn.notaCapag;
      const elegivel = nota === "A+" || nota === "A" || nota === "B";
      const status =
        nota === "A+" || nota === "A"
          ? `Excelente Pagador (Município CAPAG ${nota})`
          : nota === "B"
          ? "Bom Pagador (Município CAPAG B)"
          : `Risco Fiscal Municipal (CAPAG ${nota})`;
      return {
        nota,
        elegivel,
        status,
        enteNome: `${regStn.nome}/${regStn.uf} (Município)`,
        esfera: "Município",
      };
    }

    // 2. Base curada municipal
    const notaCurada = CAPAG_MUNICIPIOS_CURADOS_SERVER[chaveMun];
    if (notaCurada) {
      const elegivel = notaCurada === "A+" || notaCurada === "A" || notaCurada === "B";
      const status =
        notaCurada === "A+" || notaCurada === "A"
          ? `Excelente Pagador (Município CAPAG ${notaCurada})`
          : notaCurada === "B"
          ? "Bom Pagador (Município CAPAG B)"
          : `Risco Fiscal Municipal (CAPAG ${notaCurada})`;
      return {
        nota: notaCurada,
        elegivel,
        status,
        enteNome: `${munLimpo}/${ufUp || "BR"} (Município)`,
        esfera: "Município",
      };
    }

    // 3. Município do interior ainda sem registro STN em cache -> mantém esfera Municipal (nunca rebaixa para nota do Estado)
    return {
      nota: "B",
      elegivel: true,
      status: "Bom Pagador (Município CAPAG B)",
      enteNome: `${munLimpo}/${ufUp || "BR"} (Município)`,
      esfera: "Município",
    };
  }

  // Fallback para Estado apenas quando realmente for órgão estadual ou sem município identificável
  if (ufUp === "RJ" || ufUp === "MG" || ufUp === "RS" || ufUp === "GO" || ufUp === "RN") {
    return {
      nota: ufUp === "MG" || ufUp === "RJ" ? "D" : "C",
      elegivel: false,
      status: `Risco Fiscal Estadual (${ufUp})`,
      enteNome: `Estado de ${ufUp}`,
      esfera: "Estado",
    };
  }
  if (CAPAG_ESTADOS_BONS_SERVER.has(ufUp) || !ufUp) {
    return {
      nota: "B",
      elegivel: true,
      status: `Bom Pagador (Estado ${ufUp || "BR"} CAPAG B)`,
      enteNome: ufUp ? `Estado de ${ufUp}` : "Órgão Público",
      esfera: "Estado",
    };
  }
  return {
    nota: "B",
    elegivel: true,
    status: "Bom Pagador (CAPAG B)",
    enteNome: ufUp ? `Estado de ${ufUp}` : "Órgão Público",
    esfera: "Estado",
  };
}

function detectarArmadilhasRapidoServidor(texto: string): { nivelRisco: "baixo" | "medio" | "alto"; totalArmadilhas: number; armadilhas: Array<{ tipo: string; titulo: string; severidade: "alta" | "media"; descricao: string }>; resumoCurto: string } {
  const norm = normalizarTextoServer(texto);
  const armadilhas: Array<{ tipo: string; titulo: string; severidade: "alta" | "media"; descricao: string }> = [];
  if (/\b(amostra obrigatoria|apresentacao de amostra|envio de amostra)\b/.test(norm)) {
    armadilhas.push({ tipo: "amostra", titulo: "Amostra Obrigatória", severidade: "alta", descricao: "Edital menciona exigência de amostra." });
  }
  if (/\b(anvisa|inmetro|anatel)\b/.test(norm)) {
    armadilhas.push({ tipo: "certificacao_regulatoria", titulo: "Certificação Regulatória (ANVISA/INMETRO)", severidade: "alta", descricao: "Objeto menciona certificação regulatória obrigatória." });
  }
  if (/\b(assistencia tecnica local|carta de solidariedade)\b/.test(norm)) {
    armadilhas.push({ tipo: "assistencia_local", titulo: "Exigência Local / Fabricante", severidade: "alta", descricao: "Objeto menciona assistência local ou carta de solidariedade." });
  }
  const temAlta = armadilhas.some((a) => a.severidade === "alta");
  return {
    nivelRisco: temAlta ? "alto" : armadilhas.length > 0 ? "medio" : "baixo",
    totalArmadilhas: armadilhas.length,
    armadilhas,
    resumoCurto: armadilhas.length > 0 ? armadilhas.map((a) => a.titulo).join(" · ") : "Nenhuma armadilha crítica detectada.",
  };
}

async function buscarItensCompraPncpServidor(cnpj: string, ano: string, seq: string): Promise<Array<{ numeroItem?: number; descricao: string; quantidade: number; unidadeMedida: string; valorUnitarioEstimado: number; valorTotal: number }>> {
  if (cnpj.length !== 14 || !ano || !seq) return [];
  try {
    const resp = await fetch(
      `https://pncp.gov.br/api/pncp/v1/orgaos/${cnpj}/compras/${ano}/${Number(seq)}/itens?pagina=1&tamanhoPagina=30`,
      { headers: { Accept: "application/json" } }
    );
    if (!resp.ok) return [];
    const data: any = await resp.json().catch(() => []);
    const lista = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    return lista
      .map((it: any) => ({
        numeroItem: Number(it?.numeroItem) || undefined,
        descricao: String(it?.descricao || "").trim(),
        quantidade: Math.max(1, Number(it?.quantidade) || 1),
        unidadeMedida: String(it?.unidadeMedida || "UN").trim() || "UN",
        valorUnitarioEstimado: Math.max(0, Number(it?.valorUnitarioEstimado) || 0),
        valorTotal: Math.max(0, Number(it?.valorTotal) || 0),
      }))
      .filter((it: any) => it.descricao.length > 0);
  } catch {
    return [];
  }
}

async function executarVarreduraAutopilotNoServidor(
  origem: "servidor_agendado" | "servidor_manual",
  janelaKey?: string
): Promise<ServerAutopilotHistoryEntry> {
  if (serverAutopilotRunning) {
    throw new Error("Uma varredura do Piloto Automático já está em execução no servidor.");
  }
  const cfg = serverAutopilotState.config;
  if (!cfg || !Array.isArray(cfg.objetos) || cfg.objetos.length === 0) {
    throw new Error("Nenhum objeto configurado no Piloto Automático para varredura no servidor.");
  }

  serverAutopilotRunning = true;
  if (janelaKey) {
    serverAutopilotState.janelasExecutadasServidor[janelaKey] = new Date().toISOString();
    persistServerAutopilotState();
  }

  const resultadosNovos: any[] = [];
  let totalEncontrado = 0;
  let processadas = 0;
  let aprovadas = 0;
  let descartadasNegativas = 0;
  let descartadasForaEscopo = 0;
  let semFonteConfiavel = 0;
  let reprovadasCapag = 0;
  let reprovadasMargem = 0;
  let erros = 0;

  try {
    const limite = Math.min(15, Math.max(1, Number(cfg.limitePorExecucao) || 8));
    const palavrasNegativas: string[] = Array.isArray(cfg.palavrasNegativas) ? cfg.palavrasNegativas : [];
    const orgaosIgnorados: string[] = Array.isArray(cfg.orgaosIgnorados) ? cfg.orgaosIgnorados : [];
    const disputasExcluidasSet = new Set<string>(
      (Array.isArray(cfg.disputasExcluidas) ? cfg.disputasExcluidas : [])
        .map((k: any) => String(k || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const catalogo: any[] = Array.isArray(cfg.catalogoFornecedores) ? cfg.catalogoFornecedores : [];
    const descontoAtacadoPct = Math.min(50, Math.max(0, Number(cfg.descontoAtacadoPercentual) || 0));
    const freteAtivo = cfg.freteAutomaticoAtivo !== false;
    const custosOpPct = Math.min(30, Math.max(0, Number(cfg.custosOperacionaisPercentual) || 0));
    const ufsFiltro: string[] = Array.isArray(cfg.filtros?.ufs) ? cfg.filtros.ufs : [];
    const statusFiltro = String(cfg.filtros?.status || "abertas");
    const statusPncp =
      statusFiltro === "todos" || statusFiltro === "todas"
        ? ""
        : statusFiltro === "encerradas" || statusFiltro === "propostas_encerradas"
        ? "encerradas"
        : "recebendo_proposta";

    const candidatos = new Map<string, { item: any; objetoBuscado: string; tipoSolicitado: TipoObjetoServidor }>();

    for (const objeto of cfg.objetos.slice(0, 8)) {
      const q = String(objeto || "").trim();
      if (!q) continue;
      const tipoSolicitado = classificarTipoObjetoServidor(q);
      try {
        const qs = new URLSearchParams({
          q,
          tipos_documento: "edital",
          pagina: "1",
          tam_pagina: String(Math.max(12, limite * 2)),
        });
        if (statusPncp) qs.set("status", statusPncp);
        if (ufsFiltro.length === 1) qs.set("ufs", ufsFiltro[0]);

        const resp = await fetch(`https://pncp.gov.br/api/search/?${qs.toString()}`, {
          headers: { Accept: "application/json" },
        });
        if (!resp.ok) continue;
        const json: any = await resp.json().catch(() => null);
        const items = Array.isArray(json?.items) ? json.items : [];

        for (const it of items) {
          const ufItem = String(it?.uf || "").trim().toUpperCase();
          if (ufsFiltro.length > 0 && ufItem && !ufsFiltro.includes(ufItem)) continue;

          const orgaoItem = String(it?.orgao_nome || it?.orgaoEntidade?.razaoSocial || "Órgão Público").trim();
          const descItem = String(it?.description || it?.objetoCompra || it?.title || "").trim();
          if (!descItem) continue;

          // Bloqueio definitivo: nunca reanalisar disputas que o usuário apagou manualmente
          const ctrlRaw = String(it?.numero_controle_pncp || "").trim();
          const idRaw = String(it?.id || "").trim();
          const cnpjItem = String(it?.orgao_cnpj || "").replace(/\D/g, "");
          const anoItem = String(it?.ano || "");
          const seqItem = String(it?.numero_sequencial || "");
          const linkItem =
            cnpjItem.length === 14 && anoItem && seqItem
              ? `https://pncp.gov.br/app/editais/${cnpjItem}/${anoItem}/${Number(seqItem)}`
              : "";
          const titleItem = String(it?.title || ctrlRaw || "").trim();
          const chavesItem = [
            ctrlRaw,
            idRaw,
            linkItem,
            orgaoItem && titleItem ? `${orgaoItem}::${titleItem}` : "",
          ]
            .map((c) => c.trim().toLowerCase())
            .filter(Boolean);
          if (chavesItem.some((c) => disputasExcluidasSet.has(c))) {
            continue;
          }

          const textoCheck = normalizarTextoServer(`${orgaoItem} ${descItem}`);

          if (
            orgaosIgnorados.some((ign) => {
              const ni = normalizarTextoServer(ign);
              return ni.length >= 3 && normalizarTextoServer(orgaoItem).includes(ni);
            })
          ) {
            descartadasNegativas += 1;
            continue;
          }

          if (
            palavrasNegativas.some((neg) => {
              const nn = normalizarTextoServer(neg);
              return nn.length >= 2 && textoCheck.includes(nn);
            })
          ) {
            descartadasNegativas += 1;
            continue;
          }

          // Filtro rigoroso: NUNCA cotar serviços não solicitados nem produtos não solicitados
          const aderencia = avaliarAderenciaObjetoServidor({
            objetoSolicitado: q,
            textoCandidato: descItem,
          });
          if (!aderencia.aderente) {
            descartadasForaEscopo += 1;
            continue;
          }

          const ctrl = String(it?.numero_controle_pncp || it?.id || "").trim();
          const key = ctrl || `${orgaoItem}-${descItem.slice(0, 40)}`;
          if (!candidatos.has(key)) {
            candidatos.set(key, { item: it, objetoBuscado: q, tipoSolicitado });
          }
        }
      } catch {
        // ignore object search error
      }
    }

    const fila = Array.from(candidatos.values()).slice(0, limite);
    totalEncontrado = fila.length;

    // Sincroniza CAPAG oficial municipal (STN/Tesouro Transparente) antes de avaliar as disputas
    await obterCapagOficialMunicipiosServidor().catch(() => null);
    const serverAi = await resolveServerAiConfig({ provider: "gemini" });

    const margemMinima = Math.max(0, Number(cfg.configFiscal?.margemLucroMinimaPercentual ?? 15));
    const impostoManual =
      typeof cfg.configFiscal?.aliquotaImpostoManualUnico === "number" &&
      Number.isFinite(cfg.configFiscal.aliquotaImpostoManualUnico)
        ? cfg.configFiscal.aliquotaImpostoManualUnico
        : null;
    const ufOrigCfg = String(cfg.configFiscal?.ufOrigem || "").trim().toUpperCase();

    for (let i = 0; i < fila.length; i++) {
      const { item, objetoBuscado, tipoSolicitado } = fila[i];
      try {
        const ctrl = String(item?.numero_controle_pncp || "").trim();
        const orgao = String(item?.orgao_nome || "Órgão Público").trim();
        const municipio = String(item?.municipio_nome || "").trim();
        const codigoIbge = String(item?.municipio_id || "").trim();
        const esferaId = String(item?.esfera_id || "").trim().toUpperCase();
        const uf = String(item?.uf || "").trim().toUpperCase() || "SP";
        const cnpj = String(item?.orgao_cnpj || "").replace(/\D/g, "");
        const ano = String(item?.ano || "");
        const seq = String(item?.numero_sequencial || "");
        const linkPNCP =
          cnpj.length === 14 && ano && seq
            ? `https://pncp.gov.br/app/editais/${cnpj}/${ano}/${Number(seq)}`
            : "";
        const objetoCompra = String(item?.description || item?.title || objetoBuscado).trim();
        const valorEstimadoGlobal = Math.max(0, Number(item?.valor_global ?? 0));
        const capag = avaliarCapagRapidaServidor(orgao, uf, municipio, codigoIbge, esferaId);

        if (!capag.elegivel) {
          reprovadasCapag += 1;
          processadas += 1;
          continue;
        }

        // Busca os itens reais da compra no PNCP e seleciona SOMENTE os aderentes ao objeto solicitado
        const itensCompra = await buscarItensCompraPncpServidor(cnpj, ano, seq);
        const itensAderentes = itensCompra
          .filter((it) =>
            avaliarAderenciaObjetoServidor({
              objetoSolicitado: objetoBuscado,
              textoCandidato: it.descricao,
              unidadeCandidato: it.unidadeMedida,
            }).aderente
          )
          .slice(0, 2);

        if (itensCompra.length > 0 && itensAderentes.length === 0) {
          descartadasForaEscopo += 1;
          continue;
        }

        const itemAlvo = itensAderentes[0] || {
          numeroItem: 1,
          descricao: objetoCompra,
          quantidade: 1,
          unidadeMedida: tipoSolicitado === "servico" ? "SV" : "UN",
          valorUnitarioEstimado: valorEstimadoGlobal,
          valorTotal: valorEstimadoGlobal,
        };

        const quantidadeRef = Math.max(1, Number(itemAlvo.quantidade) || 1);
        const unidadeRef = itemAlvo.unidadeMedida || "UN";
        const valorUnitEst =
          itemAlvo.valorUnitarioEstimado > 0
            ? itemAlvo.valorUnitarioEstimado
            : itemAlvo.valorTotal > 0
            ? Math.round((itemAlvo.valorTotal / quantidadeRef) * 100) / 100
            : valorEstimadoGlobal;
        const receitaBase =
          itemAlvo.valorTotal > 0
            ? itemAlvo.valorTotal
            : valorUnitEst > 0
            ? Math.round(valorUnitEst * quantidadeRef * 100) / 100
            : valorEstimadoGlobal;

        // 1º: Tenta match no catálogo próprio de fornecedores do usuário
        const tokensObj = extrairTokensSigServidor(itemAlvo.descricao);
        const matchFornecedor = catalogo.find((cat: any) => {
          const tCat = extrairTokensSigServidor(cat?.produto || "");
          if (tCat.length === 0 || !(Number(cat?.custoUnitario) > 0)) return false;
          const hits = tCat.filter((tk) => tokensObj.includes(tk)).length;
          return hits / tCat.length >= 0.65;
        });

        let custoUnitario = 0;
        let custoProdutos = 0;
        let origemCusto: "tabela_propria" | "cotacao_atacado" | "cotacao_web" = "cotacao_web";
        let cotacaoPayload: any = null;
        let fonteConfiavel = false;

        if (matchFornecedor) {
          custoUnitario = Number(matchFornecedor.custoUnitario);
          custoProdutos = Math.round(custoUnitario * quantidadeRef * 100) / 100;
          origemCusto = "tabela_propria";
          fonteConfiavel = true;
          const fornLabel = matchFornecedor.fornecedor || "Fornecedor Próprio";
          cotacaoPayload = {
            produtoPesquisado: matchFornecedor.produto,
            tipoObjeto: tipoSolicitado,
            fonteConfiavel: true,
            precoUnitarioMinimo: custoUnitario,
            precoUnitarioMedio: custoUnitario,
            fontePrincipal: `Tabela Própria (${fornLabel})`,
            canalPrincipal: `Tabela Própria (${fornLabel})`,
            urlCanalPrincipal: "",
            origemPesquisa: "tabela_propria",
            ofertas: [
              {
                fonte: fornLabel,
                titulo: matchFornecedor.produto,
                precoUnitario: custoUnitario,
                url: "",
                confiabilidade: "alta",
              },
            ],
            fontesWeb: [],
            observacaoCotacao: `Custo real encontrado na sua Tabela Própria (${fornLabel}).`,
          };
        } else {
          // 2º: Cotação real na web (Gemini + google_search / PNCP serviços) — ZERO estimativas falsas
          const quoteSrv = await executarCotacaoRobustaServidor({
            serverAi,
            produto: itemAlvo.descricao,
            especificacao: objetoCompra,
            quantidade: quantidadeRef,
            unidade: unidadeRef,
            valorUnitarioEstimado: valorUnitEst,
            ufDestino: uf,
            tipoObjeto: tipoSolicitado,
          });

          fonteConfiavel = quoteSrv.fonteConfiavel;
          if (fonteConfiavel) {
            const fatorAtacado =
              tipoSolicitado === "produto" && descontoAtacadoPct > 0
                ? 1 - descontoAtacadoPct / 100
                : 1;
            const precoBaseMinimo =
              quoteSrv.precoUnitarioMinimo > 0
                ? quoteSrv.precoUnitarioMinimo
                : quoteSrv.precoUnitarioMedio;
            custoUnitario = Math.round(precoBaseMinimo * fatorAtacado * 100) / 100;
            custoProdutos = Math.round(custoUnitario * quantidadeRef * 100) / 100;
            origemCusto =
              tipoSolicitado === "produto" && descontoAtacadoPct > 0
                ? "cotacao_atacado"
                : "cotacao_web";
            cotacaoPayload = {
              ...quoteSrv,
              precoUnitarioMinimo: custoUnitario,
              precoUnitarioMedio: Math.round(quoteSrv.precoUnitarioMedio * fatorAtacado * 100) / 100,
            };
          } else {
            cotacaoPayload = quoteSrv;
          }
        }

        const radarArmadilhas = detectarArmadilhasRapidoServidor(objetoCompra);

        // Regra confirmada: se NÃO houver fonte real de preço verificável, NÃO agendar e sinalizar claramente
        if (!fonteConfiavel) {
          semFonteConfiavel += 1;
          resultadosNovos.push({
            id: ctrl || `srv-${Date.now()}-${i}`,
            analisadoEm: new Date().toISOString(),
            executadoEmSegundoPlano: true,
            objetoBuscado,
            orgao,
            cnpjOrgao: cnpj,
            municipio,
            uf,
            modalidade: String(item?.modalidade_licitacao_nome || "Licitação"),
            portal: String(item?.fonte || "PNCP"),
            uasg: String(item?.unidade_codigo || ""),
            numeroCompra: String(item?.title || ctrl || objetoBuscado),
            objetoCompra: itemAlvo.descricao || objetoCompra,
            dataHoraDisputa: String(item?.data_fim_vigencia || item?.data_publicacao_pncp || "").slice(0, 10),
            valorEstimadoTotal: receitaBase,
            quantidadeReferencia: quantidadeRef,
            unidadeReferencia: unidadeRef,
            linkPNCP,
            numeroControlePNCP: ctrl,
            notaCapag: capag.nota,
            capagStatusPagador: capag.status,
            capagEnteNome: capag.enteNome || orgao,
            decisao: "sem_fonte_confiavel",
            motivoDecisao:
              cotacaoPayload?.motivoIndisponibilidadeFonte ||
              "Não agendada: nenhum site ou canal real com preço verificável foi localizado para este item.",
            agendadaNoCalendario: false,
            cotacao: cotacaoPayload,
            radarArmadilhas,
          });
          processadas += 1;
          continue;
        }

        const receitaCalculo = receitaBase > 0 ? receitaBase : Math.round(custoProdutos * 1.25 * 100) / 100;
        const aliqImposto = impostoManual !== null ? impostoManual : (ICMS_UF_SERVER[uf] ?? 18);
        const pctFrete = tipoSolicitado === "servico" ? 0 : freteAtivo ? (ufOrigCfg && ufOrigCfg === uf ? 3.5 : 5.5) : 0;
        const pctLogTotal = pctFrete + custosOpPct;
        const valorImpostos = Math.round(((receitaCalculo * aliqImposto) / 100) * 100) / 100;
        const valorFrete = Math.round(((custoProdutos * pctLogTotal) / 100) * 100) / 100;
        const custoTotalOp = Math.round((custoProdutos + valorFrete + valorImpostos) * 100) / 100;
        const lucroLiquido = Math.round((receitaCalculo - custoTotalOp) * 100) / 100;
        const margemPct = receitaCalculo > 0 ? Math.round((lucroLiquido / receitaCalculo) * 10000) / 100 : 0;
        const divisorPiso = Math.max(0.1, 1 - (aliqImposto + margemMinima) / 100);
        const valorPiso = Math.round(((custoProdutos + valorFrete) / divisorPiso) * 100) / 100;
        const valorAlvo = Math.round(Math.max(valorPiso, Math.min(receitaCalculo * 0.96, valorPiso * 1.05)) * 100) / 100;

        const compStats = await consultarCompetitividadePncpServidor({
          cnpjOrgao: cnpj,
          orgao,
          objeto: objetoBuscado,
        });

        const atingiuMargem = lucroLiquido > 0 && margemPct >= margemMinima;
        if (atingiuMargem) {
          aprovadas += 1;
        } else {
          reprovadasMargem += 1;
        }

        resultadosNovos.push({
          id: ctrl || `srv-${Date.now()}-${i}`,
          analisadoEm: new Date().toISOString(),
          executadoEmSegundoPlano: true,
          objetoBuscado,
          orgao,
          cnpjOrgao: cnpj,
          municipio,
          uf,
          modalidade: String(item?.modalidade_licitacao_nome || "Licitação"),
          portal: String(item?.fonte || "PNCP"),
          uasg: String(item?.unidade_codigo || ""),
          numeroCompra: String(item?.title || ctrl || objetoBuscado),
          objetoCompra: itemAlvo.descricao || objetoCompra,
          dataHoraDisputa: String(item?.data_fim_vigencia || item?.data_publicacao_pncp || "").slice(0, 10),
          valorEstimadoTotal: receitaCalculo,
          quantidadeReferencia: quantidadeRef,
          unidadeReferencia: unidadeRef,
          linkPNCP,
          numeroControlePNCP: ctrl,
          notaCapag: capag.nota,
          capagStatusPagador: capag.status,
          capagEnteNome: capag.enteNome || orgao,
          decisao: atingiuMargem ? "aprovada_calendario" : "reprovada_margem",
          motivoDecisao: atingiuMargem
            ? `Aprovada automaticamente (${cotacaoPayload.canalPrincipal}): CAPAG ${capag.nota} + margem líquida de ${margemPct.toFixed(1).replace(".", ",")}% após imposto (${aliqImposto}%) e logística (${pctLogTotal.toFixed(1)}%).`
            : `Não agendada (${cotacaoPayload.canalPrincipal}): margem de ${margemPct.toFixed(1).replace(".", ",")}% ficou abaixo do mínimo de ${margemMinima}%.`,
          agendadaNoCalendario: false,
          origemCustoPrincipal: origemCusto,
          cotacao: cotacaoPayload,
          calculoFrete: {
            ativo: freteAtivo && tipoSolicitado === "produto",
            ufOrigem: ufOrigCfg,
            ufDestino: uf,
            municipioDestino: municipio,
            destinoInterior: false,
            faixaDistancia: ufOrigCfg && ufOrigCfg === uf ? "mesma_uf" : "regiao_vizinha",
            porteProduto: "medio",
            percentualFrete: pctFrete,
            valorFreteTotal: Math.round(((custoProdutos * pctFrete) / 100) * 100) / 100,
            percentualCustosOperacionais: custosOpPct,
            valorCustosOperacionaisTotal: Math.round(((custoProdutos * custosOpPct) / 100) * 100) / 100,
            percentualTotalLogistica: pctLogTotal,
            valorTotalLogistica: valorFrete,
            resumoCurto:
              tipoSolicitado === "servico"
                ? "Serviço (sem frete físico)"
                : `Frete est. (${uf}): ${pctFrete.toFixed(1).replace(".", ",")}%${custosOpPct > 0 ? ` + Op. ${custosOpPct}%` : ""}`,
          },
          calculoFiscal: {
            ufOrigem: ufOrigCfg || uf,
            ufDestino: uf,
            operacaoInterestadual: Boolean(ufOrigCfg && ufOrigCfg !== uf),
            regimeTributario: "personalizado",
            regimeLabel: impostoManual !== null ? "Imposto fixo informado" : `Automático (${uf})`,
            impostoAutomatico: impostoManual === null,
            icmsInternoDestino: ICMS_UF_SERVER[uf] ?? 18,
            icmsInterestadual: 12,
            aliquotaIcmsEfetivo: aliqImposto,
            aliquotaDifal: 0,
            aliquotaDas: 0,
            aliquotaPisCofins: 0,
            aliquotaIrpjCsll: 0,
            aliquotaIss: 0,
            aliquotaOutrosImpostos: 0,
            aliquotaTotalImpostos: aliqImposto,
            valorImpostosTotal: valorImpostos,
            valorFreteDespesasTotal: valorFrete,
            custoProdutosTotal: custoProdutos,
            custoTotalOperacao: custoTotalOp,
            receitaEstimadaTotal: receitaCalculo,
            lucroLiquidoTotal: lucroLiquido,
            margemLiquidaPercentual: margemPct,
            margemLucroMinimaExigida: margemMinima,
            atingiuMargemMinima: atingiuMargem,
            margemPositiva: lucroLiquido > 0,
            nossoValorAlvoTotal: valorAlvo,
            valorMinimoPisoTotal: valorPiso,
            resumoFiscalCurto: `Imposto (${uf}): ${aliqImposto.toFixed(1).replace(".", ",")}%`,
            detalhamentoTributos: [{ nome: `Imposto (${uf})`, aliquota: aliqImposto, valor: valorImpostos }],
          },
          radarArmadilhas,
          competitividade: {
            ...compStats,
            classificacao:
              compStats.amostraAnalisada === 0
                ? "sem_historico"
                : compStats.descontoMedioHistoricoPct >= 30
                ? "agressiva"
                : compStats.descontoMedioHistoricoPct >= 18
                ? "moderada"
                : "saudavel",
            margemProjetadaComDescontoPct: null,
            riscoAbaixoDoPiso: false,
            resumo:
              compStats.amostraAnalisada > 0
                ? `Desconto médio histórico de ${compStats.descontoMedioHistoricoPct.toFixed(1).replace(".", ",")}% em ${compStats.amostraAnalisada} certames no PNCP.`
                : "Sem histórico suficiente de homologações no PNCP.",
          },
        });
        processadas += 1;
      } catch {
        erros += 1;
        processadas += 1;
      }
    }

    const agoraIso = new Date().toISOString();
    const extrasResumo = [
      descartadasForaEscopo > 0 ? `${descartadasForaEscopo} fora do escopo/serviços` : "",
      semFonteConfiavel > 0 ? `${semFonteConfiavel} sem fonte real de preço` : "",
      descartadasNegativas > 0 ? `${descartadasNegativas} por palavras negativas` : "",
    ]
      .filter(Boolean)
      .join(", ");

    const entry: ServerAutopilotHistoryEntry = {
      id: `run-${Date.now()}`,
      executadoEm: agoraIso,
      origem,
      janelaKey,
      totalEncontrado,
      processadas,
      aprovadas,
      descartadasNegativas,
      descartadasForaEscopo,
      semFonteConfiavel,
      reprovadasCapag,
      reprovadasMargem,
      erros,
      resumo:
        aprovadas > 0
          ? `${aprovadas} disputa(s) aprovada(s) de ${processadas} analisada(s)${extrasResumo ? ` (${extrasResumo})` : ""}.`
          : `Nenhuma disputa aprovada entre ${processadas} analisada(s)${extrasResumo ? ` (${extrasResumo})` : ""}.`,
    };

    serverAutopilotState.ultimaExecucaoServidorEm = agoraIso;
    serverAutopilotState.historicoExecucoes = [entry, ...serverAutopilotState.historicoExecucoes].slice(0, 25);

    const novosIds = new Set(resultadosNovos.map((r) => r.id));
    serverAutopilotState.resultadosServidor = [
      ...resultadosNovos,
      ...serverAutopilotState.resultadosServidor.filter((r) => !novosIds.has(r.id)),
    ].slice(0, 60);

    serverAutopilotState.notificacoesNaoLidas = [
      {
        id: entry.id,
        criadoEm: agoraIso,
        titulo:
          origem === "servidor_agendado"
            ? `Varredura automática das ${janelaKey?.split("@")[1] || "11:00/18:00"} concluída`
            : "Varredura em segundo plano concluída",
        mensagem: entry.resumo,
        aprovadas,
        totalProcessadas: processadas,
      },
      ...serverAutopilotState.notificacoesNaoLidas,
    ].slice(0, 15);

    persistServerAutopilotState();
    return entry;
  } finally {
    serverAutopilotRunning = false;
  }
}

function verificarAgendamentoServidor(): boolean {
  if (serverAutopilotRunning) return false;
  const cfg = serverAutopilotState.config;
  // Funciona automaticamente todos os dias às 11:00 e 18:00 BRT assim que há objetos cadastrados,
  // sem depender de ação humana (só para se o usuário clicar explicitamente em pausar).
  if (!cfg || cfg.pausadoManualmente === true || cfg.ativo === false) return false;
  if (!Array.isArray(cfg.objetos) || cfg.objetos.length === 0) return false;

  const { dataKey, hora, minuto } = obterDataHoraBrasilia(new Date());
  const minutosAgora = hora * 60 + minuto;
  const slots: string[] =
    Array.isArray(cfg.horariosAgendados) && cfg.horariosAgendados.length > 0
      ? cfg.horariosAgendados
      : ["11:00", "18:00"];

  const slotsOrdenados = slots
    .map((slot) => {
      const m = String(slot || "").trim().match(/^(\d{1,2}):(\d{2})$/);
      return m ? { slot, min: Number(m[1]) * 60 + Number(m[2]) } : null;
    })
    .filter((x): x is { slot: string; min: number } => x !== null)
    .sort((a, b) => a.min - b.min);

  // Catch-up: verifica a janela mais recente já vencida hoje (ex.: 11:00 entre 11:00-17:59; 18:00 entre 18:00-23:59)
  let slotVencido: { slot: string; min: number } | null = null;
  for (const s of slotsOrdenados) {
    if (minutosAgora >= s.min) {
      slotVencido = s;
    }
  }

  if (!slotVencido) return false;
  const janelaKey = `${dataKey}@${slotVencido.slot}`;
  if (serverAutopilotState.janelasExecutadasServidor[janelaKey]) return false;

  executarVarreduraAutopilotNoServidor("servidor_agendado", janelaKey).catch((err) => {
    console.warn("[Autopilot Servidor] Erro na varredura agendada:", err?.message || err);
  });
  return true;
}

app.post("/api/autopilot/server-sync", (req, res) => {
  try {
    const { config, historyEntry } = req.body || {};
    if (config && typeof config === "object") {
      serverAutopilotState.config = config;
      serverAutopilotState.ultimaSincronizacaoEm = new Date().toISOString();
    }
    if (historyEntry && typeof historyEntry === "object") {
      const entry: ServerAutopilotHistoryEntry = {
        id: String(historyEntry.id || `run-${Date.now()}`),
        executadoEm: String(historyEntry.executadoEm || new Date().toISOString()),
        origem: historyEntry.origem || "navegador_manual",
        janelaKey: historyEntry.janelaKey,
        totalEncontrado: Number(historyEntry.totalEncontrado) || 0,
        processadas: Number(historyEntry.processadas) || 0,
        aprovadas: Number(historyEntry.aprovadas) || 0,
        descartadasNegativas: Number(historyEntry.descartadasNegativas) || 0,
        descartadasForaEscopo: Number(historyEntry.descartadasForaEscopo) || 0,
        semFonteConfiavel: Number(historyEntry.semFonteConfiavel) || 0,
        reprovadasCapag: Number(historyEntry.reprovadasCapag) || 0,
        reprovadasMargem: Number(historyEntry.reprovadasMargem) || 0,
        erros: Number(historyEntry.erros) || 0,
        resumo: String(historyEntry.resumo || ""),
      };
      serverAutopilotState.historicoExecucoes = [
        entry,
        ...serverAutopilotState.historicoExecucoes.filter((h) => h.id !== entry.id),
      ].slice(0, 25);
    }
    persistServerAutopilotState();
    // Verifica imediatamente se alguma janela das 11:00 ou 18:00 BRT está pendente hoje
    verificarAgendamentoServidor();
    return res.json({
      ok: true,
      ultimaSincronizacaoEm: serverAutopilotState.ultimaSincronizacaoEm,
      ativoNoServidor: Boolean(
        serverAutopilotState.config?.ativo !== false &&
          serverAutopilotState.config?.pausadoManualmente !== true &&
          Array.isArray(serverAutopilotState.config?.objetos) &&
          serverAutopilotState.config.objetos.length > 0
      ),
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao sincronizar Piloto Automático com o servidor." });
  }
});

app.get("/api/autopilot/server-status", (_req, res) => {
  // Aciona verificação de catch-up das 11:00 / 18:00 também quando o cliente consulta o status
  verificarAgendamentoServidor();
  const cfg = serverAutopilotState.config;
  return res.json({
    ativoNoServidor: Boolean(
      cfg && cfg.ativo !== false && cfg.pausadoManualmente !== true && Array.isArray(cfg.objetos) && cfg.objetos.length > 0
    ),
    executando: serverAutopilotRunning,
    horariosAgendados: cfg?.horariosAgendados || ["11:00", "18:00"],
    ultimaSincronizacaoEm: serverAutopilotState.ultimaSincronizacaoEm,
    ultimaExecucaoServidorEm: serverAutopilotState.ultimaExecucaoServidorEm,
    historicoExecucoes: serverAutopilotState.historicoExecucoes,
    notificacoesNaoLidas: serverAutopilotState.notificacoesNaoLidas,
    resultadosServidor: serverAutopilotState.resultadosServidor,
  });
});

app.post("/api/autopilot/cron", (_req, res) => {
  const disparado = verificarAgendamentoServidor();
  return res.json({
    ok: true,
    disparado,
    executando: serverAutopilotRunning,
    horarioBrasilia: obterDataHoraBrasilia(new Date()),
  });
});

app.post("/api/autopilot/server-run", async (req, res) => {
  try {
    if (req.body?.config && typeof req.body.config === "object") {
      serverAutopilotState.config = req.body.config;
      serverAutopilotState.ultimaSincronizacaoEm = new Date().toISOString();
      persistServerAutopilotState();
    }
    const entry = await executarVarreduraAutopilotNoServidor("servidor_manual");
    return res.json({
      ok: true,
      entry,
      notificacoesNaoLidas: serverAutopilotState.notificacoesNaoLidas,
      resultadosServidor: serverAutopilotState.resultadosServidor,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || "Não foi possível executar a varredura no servidor." });
  }
});

app.post("/api/autopilot/server-ack", (req, res) => {
  const limparResultados = Boolean(req.body?.limparResultados);
  serverAutopilotState.notificacoesNaoLidas = [];
  if (limparResultados) {
    serverAutopilotState.resultadosServidor = [];
  }
  persistServerAutopilotState();
  return res.json({ ok: true });
});

app.post("/api/autopilot/server-delete", (req, res) => {
  try {
    const chavesRaw: unknown[] = Array.isArray(req.body?.chaves) ? req.body.chaves : [];
    const chavesLimpa = Array.from(
      new Set(
        chavesRaw
          .map((c) => String(c || "").trim().toLowerCase())
          .filter(Boolean)
      )
    );
    if (chavesLimpa.length > 0) {
      const bloqueioSet = new Set(chavesLimpa);
      serverAutopilotState.resultadosServidor = serverAutopilotState.resultadosServidor.filter(
        (r: any) => {
          const chavesItem = [
            String(r?.id || ""),
            String(r?.numeroControlePNCP || ""),
            String(r?.linkPNCP || ""),
            r?.orgao && r?.numeroCompra ? `${r.orgao}::${r.numeroCompra}` : "",
          ]
            .map((v) => v.trim().toLowerCase())
            .filter(Boolean);
          return !chavesItem.some((v) => bloqueioSet.has(v));
        }
      );

      if (serverAutopilotState.config && typeof serverAutopilotState.config === "object") {
        const existentes: string[] = Array.isArray(serverAutopilotState.config.disputasExcluidas)
          ? serverAutopilotState.config.disputasExcluidas
          : [];
        serverAutopilotState.config.disputasExcluidas = Array.from(
          new Set([...existentes, ...chavesLimpa])
        ).slice(-500);
      }
      persistServerAutopilotState();
    }
    return res.json({ ok: true, removidas: chavesLimpa.length });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Erro ao registrar exclusão no servidor." });
  }
});

app.get("/api/capag/municipios", async (req, res) => {
  try {
    const ufParam = String(req.query?.uf || "").trim().toUpperCase();
    const forceRefresh = String(req.query?.refresh || "") === "1";
    const cache = await obterCapagOficialMunicipiosServidor(forceRefresh);
    const lista =
      ufParam && ufParam.length === 2
        ? cache.municipios.filter((m) => m.uf === ufParam)
        : cache.municipios;
    return res.json({
      ok: true,
      source: cache.source,
      resourceName: cache.resourceName,
      updatedAt: cache.updatedAt,
      total: lista.length,
      municipios: lista,
    });
  } catch (err: any) {
    return res.json({
      ok: false,
      source: "fallback_local",
      total: 0,
      municipios: [],
      error: err?.message || "Falha ao consultar base CAPAG municipal.",
    });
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

// 10. Forward any remaining /api/* routes (e.g., /api/pncp/*, /api/robos/*) to Supabase Edge Function
app.all("/api/*splat", (req, res) => {
  return forwardToSupabaseEdge(req, res);
});

async function startServer() {
  const PORT = Number(process.env.PORT) || 3000;

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, "dist");
    app.use(express.static(distPath));
    app.get("*all", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
    // Verificação inicial imediata após subir o servidor + agendador 24h (11:00 e 18:00 BRT)
    setTimeout(() => {
      verificarAgendamentoServidor();
    }, 8_000);
    setInterval(() => {
      verificarAgendamentoServidor();
    }, 60_000);
  });
}

if (!process.env.VERCEL && !process.env.VITEST) {
  startServer();
}

export default app;
