// ═══════════════════════════════════════════════════════════════════════
// CAMADA REAL DE DADOS — ESCRITÓRIO DOS AGENTES (SUPABASE + REALTIME)
//
// - Usa exclusivamente o cliente Supabase e a sessão autenticada da Horasis.
// - Zero chaves secretas, service_role ou Personal Access Tokens no frontend.
// - Toda leitura, mutação e assinatura Realtime filtra por `user_id`.
// - Sem seletor de empresa e sem empresas fixas no código.
// - Limpeza atômica de canais Realtime e estado em memória ao sair/trocar conta.
// ═══════════════════════════════════════════════════════════════════════

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "../utils/supabaseClient";
import {
  AGENTS_CATALOG,
  AgentRuntimeStatus,
  AgentStatusKind,
  AgentTaskStatus,
  BrainConnectionState,
  DbAgentEventRow,
  DbAgentStatusRow,
  DbAgentTaskRow,
  DbBrainAuthorizationRow,
  DbDadosEmpresaRow,
  DbOfficeConfigRow,
  EditableOfficeConfigPayload,
  OFFICIAL_AGENT_KEYS,
  OfficeCompanyConfig,
  OfficialAgentKey,
} from "./types";

/** Limiar oficial da Etapa 2: se `last_seen_at` tiver mais de 2 minutos, considera sem sinal. */
export const AGENT_HEARTBEAT_STALE_MS = 2 * 60 * 1000;

const OFFICE_LEGACY_STORAGE_PREFIX = "horasis_office_cfg_v1_";
const ALLOWED_LOGO_ORIGINS = ["https://horasis.vercel.app"];

const VALID_AGENT_STATUSES = new Set<AgentStatusKind>([
  "idle",
  "queued",
  "working",
  "waiting",
  "blocked",
  "completed",
  "failed",
  "offline",
]);

const VALID_TASK_STATUSES = new Set<AgentTaskStatus>([
  "queued",
  "running",
  "completed",
  "failed",
  "cancelled",
]);

// Registro global dos canais Realtime ativos do Escritório para remoção garantida no logout/troca
const activeOfficeChannels = new Set<{ client: SupabaseClient; channel: RealtimeChannel }>();
let channelSequence = 0;

export function removeAllOfficeRealtimeChannels(): void {
  const entries = Array.from(activeOfficeChannels);
  activeOfficeChannels.clear();
  for (const { client, channel } of entries) {
    try {
      void client.removeChannel(channel);
    } catch {
      // ignore cleanup errors
    }
  }
}

export function clearAllOfficeLocalState(): void {
  removeAllOfficeRealtimeChannels();
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(OFFICE_LEGACY_STORAGE_PREFIX)) {
        toRemove.push(k);
      }
    }
    toRemove.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage errors
  }
  if (typeof window !== "undefined") {
    delete (window as any).HORASIS_OFFICE_CONTEXT;
  }
}

// ── Sanitizadores e funções puras (testáveis sem browser/DOM) ──────────

export function sanitizeHexColor(v: unknown, fallback: string): string {
  if (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v.trim())) {
    return v.trim();
  }
  return fallback;
}

export function sanitizeLogoUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const sameOrigin = typeof window !== "undefined" && parsed.origin === window.location.origin;
    if (parsed.protocol === "https:" && (ALLOWED_LOGO_ORIGINS.includes(parsed.origin) || sameOrigin)) {
      return trimmed;
    }
  } catch {
    return "";
  }
  return "";
}

function sanitizeStringList(v: unknown, fallback: string[], max: number): string[] {
  if (!Array.isArray(v)) return fallback;
  const out = v
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.trim())
    .slice(0, max);
  return out.length > 0 ? out : fallback;
}

function sanitizeStringMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === "string" && val.trim()) {
      out[k] = val.trim();
    }
  }
  return out;
}

function clampNumber(v: unknown, min: number, max: number, fallback: number): number {
  const num = Number(v);
  return Number.isFinite(num) ? Math.max(min, Math.min(max, num)) : fallback;
}

export function normalizeAgentStatus(raw: unknown): AgentStatusKind {
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (VALID_AGENT_STATUSES.has(lower as AgentStatusKind)) {
      return lower as AgentStatusKind;
    }
    // Compatibilidade com aliases ocasionais
    if (lower === "done") return "completed";
    if (lower === "error") return "failed";
  }
  return "offline";
}

export function normalizeTaskStatus(raw: unknown): AgentTaskStatus {
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (VALID_TASK_STATUSES.has(lower as AgentTaskStatus)) {
      return lower as AgentTaskStatus;
    }
  }
  return "queued";
}

/**
 * Regra oficial de autorização do cérebro:
 * Só está autorizado quando existe linha em `agent_brain_authorizations` com
 * `gabriel_authorized = true`, `account_authorized = true` e `revoked_at is null`.
 */
export function isBrainAuthorized(row: DbBrainAuthorizationRow | null | undefined): boolean {
  if (!row) return false;
  return (
    row.gabriel_authorized === true &&
    row.account_authorized === true &&
    (row.revoked_at === null || row.revoked_at === undefined || String(row.revoked_at).trim() === "")
  );
}

/**
 * Verifica se o `last_seen_at` expirou (> 2 minutos) ou está ausente.
 */
export function isLastSeenStale(
  lastSeenAt: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!lastSeenAt) return true;
  const parsed = Date.parse(lastSeenAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > AGENT_HEARTBEAT_STALE_MS;
}

/**
 * Determina o estado global de conexão do cérebro para a conta:
 * - "disabled": sem autorização válida -> "Cérebro desligado — aguardando autorização"
 * - "no_signal": autorizado, mas sem status recente (<= 2 min) -> "Sem sinal do cérebro"
 * - "connected": autorizado e com pelo menos um status recente -> "Cérebro conectado"
 */
export function computeBrainState(
  authRow: DbBrainAuthorizationRow | null | undefined,
  statusRows: DbAgentStatusRow[],
  nowMs = Date.now()
): BrainConnectionState {
  if (!isBrainAuthorized(authRow)) {
    return "disabled";
  }
  const hasRecentSignal = statusRows.some((r) => !isLastSeenStale(r.last_seen_at, nowMs));
  return hasRecentSignal ? "connected" : "no_signal";
}

/**
 * Constrói os 17 status efetivos dos cargos oficiais a partir de `public.agent_status`
 * e do estado global do cérebro. Nunca inventa trabalho nem retorna menos/mais que 17.
 */
export function buildEffectiveAgentStatuses(
  dbRows: DbAgentStatusRow[],
  brainState: BrainConnectionState,
  companyId: string,
  nowMs = Date.now()
): AgentRuntimeStatus[] {
  const rowByKey = new Map<string, DbAgentStatusRow>();
  for (const row of dbRows) {
    if (row && typeof row.agent_key === "string") {
      rowByKey.set(row.agent_key.trim().toLowerCase(), row);
    }
  }

  return AGENTS_CATALOG.map((def) => {
    const dbRow = rowByKey.get(def.agentKey);
    const dbName = dbRow?.agent_name?.trim() || def.role;
    const dbRole = dbRow?.role?.trim() || def.role;
    const dbTaskTitle = dbRow?.task_title?.trim() || "";
    const dbMessage = dbRow?.message?.trim() || "";
    const dbProgress =
      typeof dbRow?.progress === "number" && Number.isFinite(dbRow.progress)
        ? Math.max(0, Math.min(100, Math.round(dbRow.progress)))
        : null;
    const metadata =
      dbRow?.metadata && typeof dbRow.metadata === "object" && !Array.isArray(dbRow.metadata)
        ? dbRow.metadata
        : null;
    const metaBlockReason =
      typeof metadata?.block_reason === "string"
        ? metadata.block_reason.trim()
        : typeof metadata?.error === "string"
        ? metadata.error.trim()
        : null;
    const metaLastResult =
      typeof metadata?.last_result === "string"
        ? metadata.last_result.trim()
        : typeof metadata?.result === "string"
        ? metadata.result.trim()
        : null;
    const lastSeenAt = dbRow?.last_seen_at || null;
    const stale = isLastSeenStale(lastSeenAt, nowMs);

    // 1. Cérebro desligado -> toda equipe sentada, sem simulação de trabalho real
    if (brainState === "disabled") {
      return {
        agent_key: def.agentKey,
        company_id: companyId,
        agent_name: dbName,
        role_name: dbRole,
        status: "idle",
        raw_status: "idle",
        task_id: null,
        task_title: "",
        message: "",
        progress: null,
        metadata,
        last_seen_at: lastSeenAt,
        block_reason: null,
        last_result: metaLastResult,
        is_stale: false,
        has_db_record: Boolean(dbRow),
      };
    }

    // 2. Autorizado, mas sem registro ou com sinal expirado (> 2 min) -> offline ("Sem sinal")
    if (brainState === "no_signal" || !dbRow || stale) {
      return {
        agent_key: def.agentKey,
        company_id: companyId,
        agent_name: dbName,
        role_name: dbRole,
        status: "offline",
        raw_status: dbRow ? normalizeAgentStatus(dbRow.status) : "offline",
        task_id: dbRow?.task_id || null,
        task_title: dbTaskTitle,
        message: "",
        progress: null,
        metadata,
        last_seen_at: lastSeenAt,
        block_reason: null,
        last_result: metaLastResult,
        is_stale: true,
        has_db_record: Boolean(dbRow),
      };
    }

    // 3. Cérebro conectado e registro recente (<= 2 min) -> reflete o banco literalmente
    const normalized = normalizeAgentStatus(dbRow.status);
    return {
      agent_key: def.agentKey,
      company_id: companyId,
      agent_name: dbName,
      role_name: dbRole,
      status: normalized,
      raw_status: normalized,
      task_id: dbRow.task_id || null,
      task_title: dbTaskTitle,
      message: dbMessage,
      progress: dbProgress,
      metadata,
      last_seen_at: lastSeenAt,
      block_reason:
        metaBlockReason ||
        (normalized === "blocked" || normalized === "failed" ? dbMessage || null : null),
      last_result:
        metaLastResult || (normalized === "completed" ? dbMessage || null : null),
      is_stale: false,
      has_db_record: true,
    };
  });
}

/**
 * Monta a configuração da conta a partir das tabelas reais `dados_empresa`,
 * `agent_office_config` e `agent_brain_authorizations`.
 * Nunca inventa razão social nem exibe e-mail no lugar do nome da empresa.
 */
export function buildOfficeConfigFromDb(
  accountUserId: string,
  empresaRow: DbDadosEmpresaRow | null,
  configRow: DbOfficeConfigRow | null,
  authRow: DbBrainAuthorizationRow | null
): OfficeCompanyConfig {
  const rawLegal = (empresaRow?.razon_social || "").trim();
  const hasRegisteredLegalName = rawLegal.length > 0 && !rawLegal.includes("@");
  const rawCnpj = (empresaRow?.cnpj || "").trim();
  const hasRegisteredCnpj = rawCnpj.length > 0;

  const rawCfg =
    configRow?.config && typeof configRow.config === "object" && !Array.isArray(configRow.config)
      ? (configRow.config as Record<string, any>)
      : {};

  const mv = rawCfg.movement && typeof rawCfg.movement === "object" ? rawCfg.movement : {};
  const enabled = isBrainAuthorized(authRow);

  const defaultRules = [
    "Só entra no painel quem fecha a margem definida nesta conta, com produto 100% conforme.",
    "Cotação completa, com marca/modelo reais e link do produto em cada linha, antes do selo Verificado.",
    "Toda disputa com dossiê e link oficial do PNCP aberto e conferido na disputa certa.",
    "Proposta e lance no portal somente com ordem explícita do responsável pela conta.",
  ];
  const defaultScreenLines = [
    "Margem e critérios: os definidos nesta conta",
    "Dossiê + link PNCP conferido em toda disputa",
    "Cotação completa antes do selo Verificado",
    "Proposta/lance: só com ordem do responsável",
  ];

  return {
    accountUserId,
    companyId: hasRegisteredCnpj
      ? `cnpj-${rawCnpj.replace(/\D/g, "")}`
      : `conta-${accountUserId}`,
    legalName: hasRegisteredLegalName ? rawLegal : "",
    hasRegisteredLegalName,
    cnpj: rawCnpj,
    hasRegisteredCnpj,
    logoUrl: sanitizeLogoUrl(rawCfg.logoUrl),
    accent: sanitizeHexColor(rawCfg.accent, "#0e9f7a"),
    accent2: sanitizeHexColor(rawCfg.accent2, "#f5b942"),
    approverName:
      typeof rawCfg.approverName === "string" && rawCfg.approverName.trim()
        ? rawCfg.approverName.trim()
        : "responsável pela conta",
    schedule:
      typeof rawCfg.schedule === "string" && rawCfg.schedule.trim()
        ? rawCfg.schedule.trim()
        : "Horários definidos na conta conectada",
    routines: sanitizeStringList(
      rawCfg.routines,
      [
        "Rodadas de busca nos horários definidos nesta conta",
        "Alerta antes de cada sessão agendada",
      ],
      8
    ),
    categories: sanitizeStringList(rawCfg.categories, ["Categorias definidas nesta conta"], 14),
    rules: sanitizeStringList(rawCfg.rules, defaultRules, 10),
    screenLines: sanitizeStringList(rawCfg.screenLines, defaultScreenLines, 4),
    movement: {
      maxWalkers: Math.round(clampNumber(mv.maxWalkers, 1, 5, 3)),
      pace: clampNumber(mv.pace, 0.75, 1.3, 1),
      patrolIntervalSec: clampNumber(mv.patrolIntervalSec, 45, 600, 120),
    },
    brainAuthorization: {
      enabled,
      gabrielAuthorized: authRow?.gabriel_authorized === true,
      accountAuthorized: authRow?.account_authorized === true,
      scope: (authRow?.scope || "").trim(),
      authorizedAt: (authRow?.authorized_at || "").trim(),
      revokedAt: (authRow?.revoked_at || "").trim(),
    },
    agentSeats:
      rawCfg.agentSeats && typeof rawCfg.agentSeats === "object" && !Array.isArray(rawCfg.agentSeats)
        ? rawCfg.agentSeats
        : null,
    agentSectors: sanitizeStringMap(rawCfg.agentSectors),
  };
}

export function extractEditableConfig(cfg: OfficeCompanyConfig): EditableOfficeConfigPayload {
  return {
    logoUrl: sanitizeLogoUrl(cfg.logoUrl),
    accent: sanitizeHexColor(cfg.accent, "#0e9f7a"),
    accent2: sanitizeHexColor(cfg.accent2, "#f5b942"),
    approverName: cfg.approverName.trim() || "responsável pela conta",
    schedule: cfg.schedule.trim() || "Horários definidos na conta conectada",
    routines: cfg.routines.slice(0, 8),
    categories: cfg.categories.slice(0, 14),
    rules: cfg.rules.slice(0, 10),
    screenLines: cfg.screenLines.slice(0, 4),
    movement: {
      maxWalkers: Math.round(clampNumber(cfg.movement.maxWalkers, 1, 5, 3)),
      pace: clampNumber(cfg.movement.pace, 0.75, 1.3, 1),
      patrolIntervalSec: clampNumber(cfg.movement.patrolIntervalSec, 45, 600, 120),
    },
    agentSectors: sanitizeStringMap(cfg.agentSectors),
  };
}

/**
 * Redutor puro de eventos `postgres_changes` (INSERT, UPDATE, DELETE) para listas.
 */
export function applyRealtimeListChange<T>(
  current: T[],
  eventType: "INSERT" | "UPDATE" | "DELETE" | string,
  newRow: T | null | undefined,
  oldRow: Partial<T> | null | undefined,
  getKey: (item: Partial<T>) => string | null | undefined,
  options?: { prepend?: boolean; maxItems?: number }
): T[] {
  const maxItems = options?.maxItems ?? 100;
  if (eventType === "DELETE") {
    const delKey = oldRow ? getKey(oldRow) : null;
    if (!delKey) return current;
    return current.filter((item) => getKey(item) !== delKey);
  }
  if (!newRow) return current;
  const key = getKey(newRow);
  if (!key) return current;

  const idx = current.findIndex((item) => getKey(item) === key);
  let next: T[];
  if (idx >= 0) {
    next = current.slice();
    next[idx] = newRow;
  } else if (options?.prepend) {
    next = [newRow, ...current];
  } else {
    next = [...current, newRow];
  }
  return next.length > maxItems ? next.slice(0, maxItems) : next;
}

// ── Regras da Fila de Tarefas (`public.agent_tasks`) ───────────────────

export interface NewAgentTaskInput {
  title: string;
  description?: string;
  agent_key?: OfficialAgentKey | "" | null;
  priority?: number;
}

export function canCancelAgentTask(task: Pick<DbAgentTaskRow, "status">): boolean {
  return task.status === "queued";
}

export function buildSafeQueuedTaskInsert(
  sessionUserId: string,
  brainAuthorized: boolean,
  input: NewAgentTaskInput
): {
  payload?: {
    user_id: string;
    requested_by: string;
    title: string;
    description: string | null;
    agent_key: OfficialAgentKey | null;
    priority: number;
    status: "queued";
  };
  error?: string;
} {
  if (!sessionUserId) {
    return { error: "Sessão autenticada não identificada." };
  }
  if (!brainAuthorized) {
    return {
      error: "Cérebro desligado nesta conta. A autorização por conta é necessária antes de enfileirar tarefas.",
    };
  }
  const title = (input.title || "").trim();
  if (!title) {
    return { error: "Informe um título para a tarefa." };
  }
  const description = (input.description || "").trim() || null;
  const rawAgentKey = (input.agent_key || "").trim();
  let agentKey: OfficialAgentKey | null = null;
  if (rawAgentKey) {
    if (!OFFICIAL_AGENT_KEYS.includes(rawAgentKey as OfficialAgentKey)) {
      return { error: "Agente selecionado não faz parte dos 17 cargos oficiais." };
    }
    agentKey = rawAgentKey as OfficialAgentKey;
  }
  const priority = Math.round(clampNumber(input.priority, 1, 5, 3));

  return {
    payload: {
      user_id: sessionUserId,
      requested_by: sessionUserId,
      title,
      description,
      agent_key: agentKey,
      priority,
      status: "queued",
    },
  };
}

// ── Consultas e Mutações Supabase (sempre filtradas por user_id) ───────

export interface InitialOfficeDataBundle {
  empresa: DbDadosEmpresaRow | null;
  brainAuth: DbBrainAuthorizationRow | null;
  officeConfig: DbOfficeConfigRow | null;
  statuses: DbAgentStatusRow[];
  tasks: DbAgentTaskRow[];
  events: DbAgentEventRow[];
}

export async function fetchInitialOfficeData(
  client: SupabaseClient,
  userId: string
): Promise<{ data: InitialOfficeDataBundle; error: string | null }> {
  const [empRes, authRes, cfgRes, stRes, taskRes, evtRes] = await Promise.all([
    client
      .from("dados_empresa")
      .select("user_id, razon_social, cnpj, email")
      .eq("user_id", userId)
      .maybeSingle(),
    client
      .from("agent_brain_authorizations")
      .select("user_id, gabriel_authorized, account_authorized, scope, authorized_at, revoked_at")
      .eq("user_id", userId)
      .maybeSingle(),
    client
      .from("agent_office_config")
      .select("user_id, config")
      .eq("user_id", userId)
      .maybeSingle(),
    client
      .from("agent_status")
      .select("user_id, agent_key, agent_name, role, status, task_id, task_title, message, progress, metadata, last_seen_at")
      .eq("user_id", userId),
    client
      .from("agent_tasks")
      .select("id, user_id, requested_by, title, description, agent_key, priority, status, result, error, metadata, created_at, started_at, completed_at, updated_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50),
    client
      .from("agent_events")
      .select("id, user_id, agent_key, task_id, event_type, message, metadata, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(80),
  ]);

  const errors = [
    empRes.error,
    authRes.error,
    cfgRes.error,
    stRes.error,
    taskRes.error,
    evtRes.error,
  ]
    .filter(Boolean)
    .map((e) => e!.message);

  return {
    data: {
      empresa: (empRes.data as DbDadosEmpresaRow | null) ?? null,
      brainAuth: (authRes.data as DbBrainAuthorizationRow | null) ?? null,
      officeConfig: (cfgRes.data as DbOfficeConfigRow | null) ?? null,
      statuses: Array.isArray(stRes.data) ? (stRes.data as DbAgentStatusRow[]) : [],
      tasks: Array.isArray(taskRes.data)
        ? (taskRes.data as DbAgentTaskRow[]).map((t) => ({
            ...t,
            status: normalizeTaskStatus(t.status),
          }))
        : [],
      events: Array.isArray(evtRes.data) ? (evtRes.data as DbAgentEventRow[]) : [],
    },
    error: errors.length > 0 ? errors[0] : null,
  };
}

export async function createQueuedTaskInSupabase(
  client: SupabaseClient,
  userId: string,
  brainAuthorized: boolean,
  input: NewAgentTaskInput
): Promise<{ task: DbAgentTaskRow | null; error: string | null }> {
  const validated = buildSafeQueuedTaskInsert(userId, brainAuthorized, input);
  if (validated.error || !validated.payload) {
    return { task: null, error: validated.error || "Dados inválidos para a tarefa." };
  }

  const { data, error } = await client
    .from("agent_tasks")
    .insert([validated.payload])
    .select("*")
    .single();

  if (error) {
    return { task: null, error: error.message || "Erro ao criar tarefa na fila." };
  }
  return {
    task: data ? ({ ...data, status: normalizeTaskStatus((data as any).status) } as DbAgentTaskRow) : null,
    error: null,
  };
}

export async function cancelQueuedTaskInSupabase(
  client: SupabaseClient,
  userId: string,
  task: DbAgentTaskRow
): Promise<{ task: DbAgentTaskRow | null; error: string | null }> {
  if (!canCancelAgentTask(task)) {
    return {
      task: null,
      error: "Somente tarefas com status na fila (queued) podem ser canceladas pelo painel.",
    };
  }

  // Condição dupla (.eq("user_id", userId).eq("status", "queued")) garante que tarefas em execução nunca sejam canceladas
  const { data, error } = await client
    .from("agent_tasks")
    .update({ status: "cancelled" })
    .eq("id", task.id)
    .eq("user_id", userId)
    .eq("status", "queued")
    .select("*")
    .maybeSingle();

  if (error) {
    return { task: null, error: error.message || "Erro ao cancelar tarefa." };
  }
  if (!data) {
    return {
      task: null,
      error: "A tarefa já saiu da fila e não pode mais ser cancelada pelo painel.",
    };
  }
  return {
    task: { ...(data as DbAgentTaskRow), status: "cancelled" },
    error: null,
  };
}

export async function saveOfficeConfigInSupabase(
  client: SupabaseClient,
  userId: string,
  editable: EditableOfficeConfigPayload
): Promise<{ row: DbOfficeConfigRow | null; error: string | null }> {
  if (!userId) {
    return { row: null, error: "Usuário não autenticado." };
  }

  const sanitized: EditableOfficeConfigPayload = {
    logoUrl: sanitizeLogoUrl(editable.logoUrl),
    accent: sanitizeHexColor(editable.accent, "#0e9f7a"),
    accent2: sanitizeHexColor(editable.accent2, "#f5b942"),
    approverName: editable.approverName.trim() || "responsável pela conta",
    schedule: editable.schedule.trim() || "Horários definidos na conta conectada",
    routines: sanitizeStringList(editable.routines, ["Rodadas de busca nos horários definidos nesta conta"], 8),
    categories: sanitizeStringList(editable.categories, ["Categorias definidas nesta conta"], 14),
    rules: sanitizeStringList(editable.rules, ["Proposta e lance somente com ordem explícita."], 10),
    screenLines: sanitizeStringList(editable.screenLines, ["Critérios definidos nesta conta"], 4),
    movement: {
      maxWalkers: Math.round(clampNumber(editable.movement?.maxWalkers, 1, 5, 3)),
      pace: clampNumber(editable.movement?.pace, 0.75, 1.3, 1),
      patrolIntervalSec: clampNumber(editable.movement?.patrolIntervalSec, 45, 600, 120),
    },
    agentSectors: sanitizeStringMap(editable.agentSectors),
  };

  const { data, error } = await client
    .from("agent_office_config")
    .upsert([{ user_id: userId, config: sanitized }], { onConflict: "user_id" })
    .select("user_id, config")
    .maybeSingle();

  if (error) {
    return { row: null, error: error.message || "Erro ao salvar configuração no Supabase." };
  }
  return {
    row: (data as DbOfficeConfigRow | null) ?? { user_id: userId, config: sanitized as unknown as Record<string, unknown> },
    error: null,
  };
}

// ── Assinatura Realtime das 6 tabelas filtradas por user_id ────────────

export interface OfficeRealtimeHandlers {
  onDadosEmpresa: (eventType: string, newRow: DbDadosEmpresaRow | null, oldRow: Partial<DbDadosEmpresaRow> | null) => void;
  onBrainAuth: (eventType: string, newRow: DbBrainAuthorizationRow | null, oldRow: Partial<DbBrainAuthorizationRow> | null) => void;
  onOfficeConfig: (eventType: string, newRow: DbOfficeConfigRow | null, oldRow: Partial<DbOfficeConfigRow> | null) => void;
  onAgentStatus: (eventType: string, newRow: DbAgentStatusRow | null, oldRow: Partial<DbAgentStatusRow> | null) => void;
  onAgentTask: (eventType: string, newRow: DbAgentTaskRow | null, oldRow: Partial<DbAgentTaskRow> | null) => void;
  onAgentEvent: (eventType: string, newRow: DbAgentEventRow | null, oldRow: Partial<DbAgentEventRow> | null) => void;
  onChannelStatus?: (status: "connecting" | "subscribed" | "error") => void;
}

export function subscribeOfficeRealtime(
  client: SupabaseClient,
  userId: string,
  handlers: OfficeRealtimeHandlers
): () => void {
  const filter = `user_id=eq.${userId}`;
  const channelName = `horasis-office-${userId}-${++channelSequence}`;
  handlers.onChannelStatus?.("connecting");

  const belongsToUser = (payload: any): boolean => {
    const newUid = payload?.new?.user_id;
    const oldUid = payload?.old?.user_id;
    if (newUid && newUid !== userId) return false;
    if (!newUid && oldUid && oldUid !== userId) return false;
    return true;
  };

  const channel = client
    .channel(channelName)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "dados_empresa", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        handlers.onDadosEmpresa(payload.eventType, payload.new || null, payload.old || null);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "agent_brain_authorizations", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        handlers.onBrainAuth(payload.eventType, payload.new || null, payload.old || null);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "agent_office_config", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        handlers.onOfficeConfig(payload.eventType, payload.new || null, payload.old || null);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "agent_status", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        handlers.onAgentStatus(payload.eventType, payload.new || null, payload.old || null);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "agent_tasks", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        const nextRow = payload.new
          ? ({ ...payload.new, status: normalizeTaskStatus(payload.new.status) } as DbAgentTaskRow)
          : null;
        handlers.onAgentTask(payload.eventType, nextRow, payload.old || null);
      }
    )
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "agent_events", filter },
      (payload: any) => {
        if (!belongsToUser(payload)) return;
        handlers.onAgentEvent(payload.eventType, payload.new || null, payload.old || null);
      }
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") {
        handlers.onChannelStatus?.("subscribed");
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        handlers.onChannelStatus?.("error");
      }
    });

  const entry = { client, channel };
  activeOfficeChannels.add(entry);

  return () => {
    activeOfficeChannels.delete(entry);
    try {
      void client.removeChannel(channel);
    } catch {
      // ignore cleanup errors
    }
  };
}

// ── React Context Provider (Fonte única para toda a UI e cena 3D) ──────

export interface AgentStatusContextValue {
  accountUserId: string;
  loading: boolean;
  hasLoadedOnce: boolean;
  networkError: string | null;
  realtimeStatus: "connecting" | "subscribed" | "error";
  brainState: BrainConnectionState;
  brainAuthorized: boolean;
  brainAuthRow: DbBrainAuthorizationRow | null;
  empresaRow: DbDadosEmpresaRow | null;
  config: OfficeCompanyConfig;
  statuses: AgentRuntimeStatus[];
  statusByKey: Record<OfficialAgentKey, AgentRuntimeStatus>;
  tasks: DbAgentTaskRow[];
  events: DbAgentEventRow[];
  refreshNow: () => Promise<void>;
  createTask: (input: NewAgentTaskInput) => Promise<{ ok: boolean; error?: string }>;
  cancelTask: (task: DbAgentTaskRow) => Promise<{ ok: boolean; error?: string }>;
  saveOfficeConfig: (editable: EditableOfficeConfigPayload) => Promise<{ ok: boolean; error?: string }>;
  resetOfficeConfig: () => Promise<{ ok: boolean; error?: string }>;
}

const AgentStatusContext = createContext<AgentStatusContextValue | null>(null);

export interface AgentStatusProviderProps {
  accountUserId: string;
  supabaseClient?: SupabaseClient | null;
  children: React.ReactNode;
}

export function AgentStatusProvider({
  accountUserId,
  supabaseClient,
  children,
}: AgentStatusProviderProps) {
  const [loading, setLoading] = useState(true);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [networkError, setNetworkError] = useState<string | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<"connecting" | "subscribed" | "error">("connecting");

  const [empresaRow, setEmpresaRow] = useState<DbDadosEmpresaRow | null>(null);
  const [brainAuthRow, setBrainAuthRow] = useState<DbBrainAuthorizationRow | null>(null);
  const [officeConfigRow, setOfficeConfigRow] = useState<DbOfficeConfigRow | null>(null);
  const [dbStatusRows, setDbStatusRows] = useState<DbAgentStatusRow[]>([]);
  const [tasks, setTasks] = useState<DbAgentTaskRow[]>([]);
  const [events, setEvents] = useState<DbAgentEventRow[]>([]);

  // Relógio de 15s para reavaliar expiração de 2 minutos mesmo sem eventos Realtime
  const [heartbeatNow, setHeartbeatNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setHeartbeatNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const activeUserRef = useRef<string>(accountUserId);

  const getClient = useCallback((): SupabaseClient | null => {
    return supabaseClient !== undefined ? supabaseClient : getSupabaseClient();
  }, [supabaseClient]);

  const loadForUser = useCallback(
    async (userId: string) => {
      const client = getClient();
      if (!client) {
        if (activeUserRef.current === userId) {
          setNetworkError("Cliente Supabase indisponível nesta sessão.");
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      setNetworkError(null);
      try {
        const res = await fetchInitialOfficeData(client, userId);
        // Ignora respostas atrasadas caso o usuário tenha trocado de conta no meio da requisição
        if (activeUserRef.current !== userId) return;

        setEmpresaRow(res.data.empresa);
        setBrainAuthRow(res.data.brainAuth);
        setOfficeConfigRow(res.data.officeConfig);
        setDbStatusRows(res.data.statuses);
        setTasks(res.data.tasks);
        setEvents(res.data.events);
        setHeartbeatNow(Date.now());
        setHasLoadedOnce(true);
        if (res.error) {
          setNetworkError(`Falha parcial ao sincronizar dados: ${res.error}`);
        } else {
          setNetworkError(null);
        }
      } catch (err: any) {
        if (activeUserRef.current !== userId) return;
        setNetworkError(err?.message || "Erro de rede ao conectar ao Supabase.");
      } finally {
        if (activeUserRef.current === userId) {
          setLoading(false);
        }
      }
    },
    [getClient]
  );

  // Isolamento estrito por conta: limpa TUDO antes de carregar e assina Realtime
  useEffect(() => {
    activeUserRef.current = accountUserId;

    // 1. Zera imediatamente qualquer estado da conta anterior antes de buscar a nova
    setEmpresaRow(null);
    setBrainAuthRow(null);
    setOfficeConfigRow(null);
    setDbStatusRows([]);
    setTasks([]);
    setEvents([]);
    setHasLoadedOnce(false);
    setNetworkError(null);
    setRealtimeStatus("connecting");
    setLoading(true);

    if (!accountUserId) {
      setLoading(false);
      return;
    }

    // 2. Carregamento inicial paralelo das 6 tabelas
    void loadForUser(accountUserId);

    // 3. Assinatura Realtime das 6 tabelas filtradas por user_id=eq.<accountUserId>
    const client = getClient();
    if (!client) {
      setRealtimeStatus("error");
      return;
    }

    const unsubscribe = subscribeOfficeRealtime(client, accountUserId, {
      onDadosEmpresa: (eventType, newRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setEmpresaRow(eventType === "DELETE" ? null : newRow);
      },
      onBrainAuth: (eventType, newRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setBrainAuthRow(eventType === "DELETE" ? null : newRow);
        setHeartbeatNow(Date.now());
      },
      onOfficeConfig: (eventType, newRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setOfficeConfigRow(eventType === "DELETE" ? null : newRow);
      },
      onAgentStatus: (eventType, newRow, oldRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setDbStatusRows((prev) =>
          applyRealtimeListChange(
            prev,
            eventType,
            newRow,
            oldRow,
            (item) => (item?.agent_key ? String(item.agent_key).trim().toLowerCase() : null),
            { prepend: false, maxItems: 64 }
          )
        );
        setHeartbeatNow(Date.now());
      },
      onAgentTask: (eventType, newRow, oldRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setTasks((prev) =>
          applyRealtimeListChange(
            prev,
            eventType,
            newRow,
            oldRow,
            (item) => item?.id ?? null,
            { prepend: true, maxItems: 50 }
          )
        );
      },
      onAgentEvent: (eventType, newRow, oldRow) => {
        if (activeUserRef.current !== accountUserId) return;
        setEvents((prev) =>
          applyRealtimeListChange(
            prev,
            eventType,
            newRow,
            oldRow,
            (item) => item?.id ?? null,
            { prepend: true, maxItems: 80 }
          )
        );
      },
      onChannelStatus: (st) => {
        if (activeUserRef.current !== accountUserId) return;
        setRealtimeStatus(st);
      },
    });

    return () => {
      unsubscribe();
    };
  }, [accountUserId, getClient, loadForUser]);

  const refreshNow = useCallback(async () => {
    if (!accountUserId) return;
    await loadForUser(accountUserId);
  }, [accountUserId, loadForUser]);

  const brainAuthorized = useMemo(() => isBrainAuthorized(brainAuthRow), [brainAuthRow]);

  const brainState = useMemo(
    () => computeBrainState(brainAuthRow, dbStatusRows, heartbeatNow),
    [brainAuthRow, dbStatusRows, heartbeatNow]
  );

  const config = useMemo(
    () => buildOfficeConfigFromDb(accountUserId, empresaRow, officeConfigRow, brainAuthRow),
    [accountUserId, empresaRow, officeConfigRow, brainAuthRow]
  );

  const statuses = useMemo(
    () => buildEffectiveAgentStatuses(dbStatusRows, brainState, config.companyId, heartbeatNow),
    [dbStatusRows, brainState, config.companyId, heartbeatNow]
  );

  const statusByKey = useMemo(() => {
    const map = {} as Record<OfficialAgentKey, AgentRuntimeStatus>;
    for (const st of statuses) {
      map[st.agent_key] = st;
    }
    return map;
  }, [statuses]);

  const createTask = useCallback(
    async (input: NewAgentTaskInput): Promise<{ ok: boolean; error?: string }> => {
      const client = getClient();
      if (!client) return { ok: false, error: "Cliente Supabase indisponível." };
      const res = await createQueuedTaskInSupabase(client, accountUserId, brainAuthorized, input);
      if (res.error) return { ok: false, error: res.error };
      if (res.task) {
        setTasks((prev) =>
          applyRealtimeListChange(prev, "INSERT", res.task, null, (t) => t?.id ?? null, {
            prepend: true,
            maxItems: 50,
          })
        );
      }
      return { ok: true };
    },
    [accountUserId, brainAuthorized, getClient]
  );

  const cancelTask = useCallback(
    async (task: DbAgentTaskRow): Promise<{ ok: boolean; error?: string }> => {
      const client = getClient();
      if (!client) return { ok: false, error: "Cliente Supabase indisponível." };
      const res = await cancelQueuedTaskInSupabase(client, accountUserId, task);
      if (res.error) return { ok: false, error: res.error };
      if (res.task) {
        setTasks((prev) =>
          applyRealtimeListChange(prev, "UPDATE", res.task, null, (t) => t?.id ?? null, {
            prepend: false,
            maxItems: 50,
          })
        );
      }
      return { ok: true };
    },
    [accountUserId, getClient]
  );

  const saveOfficeConfig = useCallback(
    async (editable: EditableOfficeConfigPayload): Promise<{ ok: boolean; error?: string }> => {
      const client = getClient();
      if (!client) return { ok: false, error: "Cliente Supabase indisponível." };
      const res = await saveOfficeConfigInSupabase(client, accountUserId, editable);
      if (res.error) return { ok: false, error: res.error };
      if (res.row) {
        setOfficeConfigRow(res.row);
      }
      return { ok: true };
    },
    [accountUserId, getClient]
  );

  const resetOfficeConfig = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    const defaults = buildOfficeConfigFromDb(accountUserId, empresaRow, null, brainAuthRow);
    return saveOfficeConfig(extractEditableConfig(defaults));
  }, [accountUserId, empresaRow, brainAuthRow, saveOfficeConfig]);

  const value = useMemo<AgentStatusContextValue>(
    () => ({
      accountUserId,
      loading,
      hasLoadedOnce,
      networkError,
      realtimeStatus,
      brainState,
      brainAuthorized,
      brainAuthRow,
      empresaRow,
      config,
      statuses,
      statusByKey,
      tasks,
      events,
      refreshNow,
      createTask,
      cancelTask,
      saveOfficeConfig,
      resetOfficeConfig,
    }),
    [
      accountUserId,
      loading,
      hasLoadedOnce,
      networkError,
      realtimeStatus,
      brainState,
      brainAuthorized,
      brainAuthRow,
      empresaRow,
      config,
      statuses,
      statusByKey,
      tasks,
      events,
      refreshNow,
      createTask,
      cancelTask,
      saveOfficeConfig,
      resetOfficeConfig,
    ]
  );

  return React.createElement(AgentStatusContext.Provider, { value }, children);
}

export function useAgentStatus(): AgentStatusContextValue {
  const ctx = useContext(AgentStatusContext);
  if (!ctx) {
    throw new Error("useAgentStatus deve ser usado dentro de AgentStatusProvider.");
  }
  return ctx;
}
