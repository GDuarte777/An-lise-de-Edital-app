// ═══════════════════════════════════════════════════════════════════════
// CAMADA DE DADOS, CONFIGURAÇÃO ISOLADA POR CONTA E AGENT STATUS PROVIDER
//
// - Isolamento total por conta autenticada (chaveada por `accountUserId`).
// - Nenhum seletor de empresa e nenhuma empresa fixa no código.
// - Razão social exibida vem SEMPRE do cadastro de CNPJ da conta (nunca
//   apelido, nome pessoal ou e-mail do usuário).
// - Proteção anti-alternação: ignora reenvios idênticos, impede que um
//   contexto vazio/demo substitua conta real já aplicada e coalesça trocas.
// - Ponto de integração da Etapa 2 isolado em `AgentStatusDataSource`.
// ═══════════════════════════════════════════════════════════════════════

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CompanyData } from "../types";
import {
  AGENTS_CATALOG,
  AgentRuntimeStatus,
  AgentStatusDataSource,
  AgentStatusKind,
  OfficeCompanyConfig,
} from "./types";

const OFFICE_STORAGE_PREFIX = "horasis_office_cfg_v1_";
const HEARTBEAT_STALE_MS = 10 * 60 * 1000; // 10 min sem sinal => offline ("Sem sinal")
const ALLOWED_LOGO_ORIGINS = ["https://horasis.vercel.app"];

export const STAGE1_DEMO_BADGE = "Demonstração — aguardando conexão ao vivo";
export const UNREGISTERED_LEGAL_NAME_LABEL = "Empresa da conta (cadastre a razão social no CNPJ)";

export function createDefaultOfficeConfig(params?: {
  accountUserId?: string;
  companyId?: string;
  legalName?: string;
  cnpj?: string;
  isDemo?: boolean;
  stage1VisualPreview?: boolean;
}): OfficeCompanyConfig {
  const cleanLegal = (params?.legalName || "").trim();
  const hasRegisteredLegalName = cleanLegal.length > 0 && !cleanLegal.includes("@");
  const cleanCnpj = (params?.cnpj || "").trim();
  const accountUserId = (params?.accountUserId || "demo").trim();
  const companyId = (params?.companyId || (accountUserId !== "demo" ? `conta-${accountUserId}` : "demo")).trim();

  return {
    isDemo: params?.isDemo ?? true,
    stage1VisualPreview: params?.stage1VisualPreview ?? true,
    accountUserId,
    companyId,
    legalName: hasRegisteredLegalName ? cleanLegal : UNREGISTERED_LEGAL_NAME_LABEL,
    hasRegisteredLegalName,
    cnpj: cleanCnpj,
    logoUrl: "",
    accent: "#0e9f7a",
    accent2: "#f5b942",
    approverName: "responsável pela conta",
    schedule: "Horários definidos na conta conectada",
    routines: [
      "Rodadas de busca nos horários definidos nesta conta",
      "Alerta antes de cada sessão agendada",
    ],
    categories: ["Categorias definidas nesta conta"],
    rules: [
      "Só entra no painel quem fecha a margem definida nesta conta, com produto 100% conforme.",
      "Cotação completa, com marca/modelo reais e link do produto em cada linha, antes do selo Verificado.",
      "Toda disputa com dossiê e link oficial do PNCP aberto e conferido na disputa certa.",
      "Proposta e lance no portal somente com ordem explícita do responsável pela conta.",
    ],
    screenLines: [
      "Margem e critérios: os definidos nesta conta",
      "Dossiê + link PNCP conferido em toda disputa",
      "Cotação completa antes do selo Verificado",
      "Proposta/lance: só com ordem do responsável",
    ],
    tasks: {},
    statuses: {},
    speeches: {},
    runtimeOverrides: {},
    meetingParticipants: null,
    patrolStops: null,
    workflow: null,
    movement: {
      maxWalkers: 3,
      pace: 1,
      patrolIntervalSec: 120,
    },
    brainAuthorization: {
      enabled: false,
      authorizedBy: "",
      scope: "",
      authorizedAt: "",
    },
    agentSeats: null,
    agentSectors: {},
  };
}

export function sanitizeHexColor(v: unknown, fallback: string): string {
  if (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v.trim())) {
    return v.trim();
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    return "#" + ("000000" + Math.max(0, Math.floor(v)).toString(16)).slice(-6);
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

/**
 * Normaliza qualquer contexto vindo da conta Horasis, da configuração editável
 * da conta ou de `window.HORASIS_OFFICE_CONTEXT`, garantindo razão social
 * oficial (nunca e-mail), cores seguras, limites numéricos e autorização do
 * cérebro desligada por padrão.
 */
export function normalizeOfficeConfig(
  raw: Record<string, any> | null | undefined,
  account: { userId: string; companyData?: CompanyData | null }
): OfficeCompanyConfig {
  const accountLegal = (account.companyData?.razonSocial || "").trim();
  const accountCnpj = (account.companyData?.cnpj || "").trim();

  const base = createDefaultOfficeConfig({
    accountUserId: account.userId,
    companyId: accountCnpj ? `cnpj-${accountCnpj.replace(/\D/g, "")}` : `conta-${account.userId}`,
    legalName: accountLegal,
    cnpj: accountCnpj,
    isDemo: true, // Etapa 1 sempre demonstração local até conectar Supabase Realtime na Etapa 2
    stage1VisualPreview: true,
  });

  if (!raw || typeof raw !== "object") {
    return base;
  }

  // Razão social: prioriza o que foi cadastrado na conta CNPJ ou editado explicitamente na empresa.
  // Rejeita e-mails para nunca exibir e-mail no lugar da razão social.
  const rawLegalCandidate = [raw.legalName, raw.razaoSocial, accountLegal]
    .find((v) => typeof v === "string" && v.trim().length > 0 && !v.includes("@") && v.trim() !== UNREGISTERED_LEGAL_NAME_LABEL);

  const legalName = rawLegalCandidate ? String(rawLegalCandidate).trim() : base.legalName;
  const hasRegisteredLegalName = Boolean(rawLegalCandidate);

  const rawCnpj = typeof raw.cnpj === "string" && raw.cnpj.trim() ? raw.cnpj.trim() : base.cnpj;
  const mv = raw.movement && typeof raw.movement === "object" ? raw.movement : {};
  const ba = raw.brainAuthorization && typeof raw.brainAuthorization === "object" ? raw.brainAuthorization : {};

  return {
    ...base,
    isDemo: raw.isDemo === false ? false : true,
    stage1VisualPreview: typeof raw.stage1VisualPreview === "boolean" ? raw.stage1VisualPreview : true,
    accountUserId: account.userId,
    companyId: rawCnpj ? `cnpj-${rawCnpj.replace(/\D/g, "")}` : base.companyId,
    legalName,
    hasRegisteredLegalName,
    cnpj: rawCnpj,
    logoUrl: sanitizeLogoUrl(raw.logoUrl),
    accent: sanitizeHexColor(raw.accent, base.accent),
    accent2: sanitizeHexColor(raw.accent2, base.accent2),
    approverName:
      typeof raw.approverName === "string" && raw.approverName.trim()
        ? raw.approverName.trim()
        : base.approverName,
    schedule:
      typeof raw.schedule === "string" && raw.schedule.trim()
        ? raw.schedule.trim()
        : base.schedule,
    routines: sanitizeStringList(raw.routines, base.routines, 8),
    categories: sanitizeStringList(raw.categories, base.categories, 14),
    rules: sanitizeStringList(raw.rules, base.rules, 10),
    screenLines: sanitizeStringList(raw.screenLines, base.screenLines, 4),
    tasks: sanitizeStringMap(raw.tasks),
    statuses: sanitizeStringMap(raw.statuses),
    speeches: sanitizeStringMap(raw.speeches),
    runtimeOverrides:
      raw.runtimeOverrides && typeof raw.runtimeOverrides === "object" && !Array.isArray(raw.runtimeOverrides)
        ? raw.runtimeOverrides
        : {},
    meetingParticipants: Array.isArray(raw.meetingParticipants)
      ? raw.meetingParticipants.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 8)
      : null,
    patrolStops:
      raw.patrolStops && typeof raw.patrolStops === "object" && !Array.isArray(raw.patrolStops)
        ? raw.patrolStops
        : null,
    workflow:
      raw.workflow && typeof raw.workflow === "object" && !Array.isArray(raw.workflow)
        ? raw.workflow
        : null,
    movement: {
      maxWalkers: Math.round(clampNumber(mv.maxWalkers, 1, 5, 3)),
      pace: clampNumber(mv.pace, 0.75, 1.3, 1),
      patrolIntervalSec: clampNumber(mv.patrolIntervalSec, 45, 600, 120),
    },
    brainAuthorization: {
      enabled: ba.enabled === true || raw.brainEnabled === true,
      authorizedBy: typeof ba.authorizedBy === "string" ? ba.authorizedBy.trim() : "",
      scope: typeof ba.scope === "string" ? ba.scope.trim() : "",
      authorizedAt: typeof ba.authorizedAt === "string" ? ba.authorizedAt.trim() : "",
    },
    agentSeats:
      raw.agentSeats && typeof raw.agentSeats === "object" && !Array.isArray(raw.agentSeats)
        ? raw.agentSeats
        : null,
    agentSectors: sanitizeStringMap(raw.agentSectors),
  };
}

export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(stableStringify).join(",") + "]";
  const rec = v as Record<string, unknown>;
  return (
    "{" +
    Object.keys(rec)
      .sort()
      .map((k) => JSON.stringify(k) + ":" + stableStringify(rec[k]))
      .join(",") +
    "}"
  );
}

/**
 * Resolve se o último sinal de vida de um agente está expirado ("sem sinal").
 */
export function isAgentSignalStale(updatedAt: string | undefined, nowMs = Date.now()): boolean {
  if (!updatedAt) return true;
  const parsed = Date.parse(updatedAt);
  if (!Number.isFinite(parsed)) return true;
  return nowMs - parsed > HEARTBEAT_STALE_MS;
}

export function resolveEffectiveAgentStatus(
  raw: AgentRuntimeStatus,
  nowMs = Date.now()
): AgentRuntimeStatus {
  if (raw.status === "offline" || isAgentSignalStale(raw.updated_at, nowMs)) {
    return {
      ...raw,
      status: "offline",
      current_task: raw.current_task || "Sem sinal recente do agente.",
      message: "Sem sinal — aguardando nova atualização.",
    };
  }
  return raw;
}

/**
 * Leitura e escrita da configuração editável do escritório isolada estritamente
 * por `userId` no navegador (Etapa 1, sem alterar tabelas do Supabase).
 */
export function loadAccountOfficeConfig(
  userId: string,
  companyData?: CompanyData | null
): OfficeCompanyConfig {
  const key = `${OFFICE_STORAGE_PREFIX}${userId}`;
  let saved: Record<string, any> | null = null;
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      // Garante isolamento estrito: só aceita se o registro pertencer exatamente a este userId
      if (parsed && typeof parsed === "object" && parsed.accountUserId === userId) {
        saved = parsed;
      }
    }
  } catch {
    saved = null;
  }

  // Se o host forneceu `window.HORASIS_OFFICE_CONTEXT`, mescla respeitando isolamento da conta
  const hostCtx =
    typeof window !== "undefined" && (window as any).HORASIS_OFFICE_CONTEXT
      ? (window as any).HORASIS_OFFICE_CONTEXT
      : null;

  const mergedRaw = {
    ...(hostCtx && typeof hostCtx === "object" ? hostCtx : {}),
    ...(saved || {}),
    // Dados cadastrais oficiais da Horasis prevalecem quando não há override explícito salvo
    legalName:
      saved?.legalName && saved.legalName !== UNREGISTERED_LEGAL_NAME_LABEL
        ? saved.legalName
        : companyData?.razonSocial?.trim() || hostCtx?.legalName || "",
    cnpj: saved?.cnpj || companyData?.cnpj?.trim() || hostCtx?.cnpj || "",
  };

  return normalizeOfficeConfig(mergedRaw, { userId, companyData });
}

export function saveAccountOfficeConfig(config: OfficeCompanyConfig): void {
  if (!config.accountUserId || config.accountUserId === "demo") return;
  const key = `${OFFICE_STORAGE_PREFIX}${config.accountUserId}`;
  try {
    localStorage.setItem(key, JSON.stringify(config));
  } catch {
    // ignore quota errors
  }
}

/**
 * Limpa integralmente quaisquer estados locais do escritório ao sair da conta,
 * impedindo que qualquer dado da conta anterior permaneça no navegador.
 */
export function clearAllOfficeLocalState(): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(OFFICE_STORAGE_PREFIX)) {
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

/**
 * Fonte de dados da Etapa 1: demonstração local isolada por conta autenticada.
 *
 * Na Etapa 2, basta implementar `SupabaseRealtimeStatusSource` seguindo a
 * mesma interface `AgentStatusDataSource` (lendo `agent_statuses` / eventos
 * gravados pelo Muse filtrados por `company_id` via RLS) e injetá-lo no
 * `AgentStatusProvider`.
 */
export class LocalDemoStatusSource implements AgentStatusDataSource {
  readonly mode = "demo" as const;
  readonly badgeLabel = STAGE1_DEMO_BADGE;

  getStatuses(config: OfficeCompanyConfig, nowMs = Date.now()): AgentRuntimeStatus[] {
    const nowIso = new Date(nowMs).toISOString();
    const startedIso = new Date(nowMs - 4 * 60 * 1000).toISOString();
    const brainOn = config.brainAuthorization.enabled;
    const isVisualPreview = !brainOn && config.stage1VisualPreview;

    return AGENTS_CATALOG.map((def) => {
      const ov = config.runtimeOverrides[def.agentId] || config.runtimeOverrides[def.role] || {};
      const customTask =
        ov.current_task ||
        config.tasks[def.role] ||
        config.tasks[def.legacyRoleKey] ||
        def.defaultTask;
      const customSpeech =
        ov.message ||
        config.speeches[def.role] ||
        config.speeches[def.legacyRoleKey] ||
        (isVisualPreview ? def.previewSeatedLine : def.defaultSpeech);

      const defaultStatus: AgentStatusKind = ov.status
        ? ov.status
        : !brainOn && !isVisualPreview
        ? "idle"
        : def.idx === 8
        ? "waiting"
        : "working";

      const raw: AgentRuntimeStatus = {
        agent_id: def.agentId,
        company_id: config.companyId,
        role_name: def.role,
        status: defaultStatus,
        current_task:
          !brainOn && !ov.current_task && !isVisualPreview
            ? "Sem execução: o cérebro está desligado nesta conta até autorização explícita."
            : customTask,
        dispute_id: ov.dispute_id ?? null,
        dispute_label: ov.dispute_label ?? null,
        progress: typeof ov.progress === "number" ? Math.max(0, Math.min(100, Math.round(ov.progress))) : null,
        message: customSpeech,
        started_at: startedIso,
        updated_at: ov.updated_at || nowIso,
        last_result: ov.last_result ?? null,
        block_reason: ov.block_reason ?? null,
      };

      return resolveEffectiveAgentStatus(raw, nowMs);
    });
  }
}

export const defaultDemoStatusSource = new LocalDemoStatusSource();

/**
 * Coalescedor anti-alternação:
 * - Ignora contexto idêntico ao aplicado.
 * - Impede que um contexto placeholder/sem razão social substitua uma conta real já aplicada.
 * - Coalesça mudanças rápidas consecutivas para evitar piscar no painel.
 */
export function shouldRejectContextDowngrade(
  current: OfficeCompanyConfig,
  incoming: OfficeCompanyConfig
): boolean {
  if (current.accountUserId !== incoming.accountUserId) return false;
  if (current.hasRegisteredLegalName && !incoming.hasRegisteredLegalName) {
    return true;
  }
  return false;
}

export interface AgentStatusContextValue {
  config: OfficeCompanyConfig;
  statuses: AgentRuntimeStatus[];
  statusByAgentId: Record<string, AgentRuntimeStatus>;
  dataSourceMode: "demo" | "supabase-realtime";
  badgeLabel: string;
  updateConfig: (updater: (prev: OfficeCompanyConfig) => OfficeCompanyConfig) => void;
  applyExternalContext: (raw: Record<string, any>) => void;
  resetAccountConfig: () => void;
}

const AgentStatusContext = createContext<AgentStatusContextValue | null>(null);

export interface AgentStatusProviderProps {
  accountUserId: string;
  companyData: CompanyData;
  companyProfileReady?: boolean;
  dataSource?: AgentStatusDataSource;
  onSyncCompanyIdentity?: (patch: { razonSocial?: string; cnpj?: string }) => void;
  children: React.ReactNode;
}

export function AgentStatusProvider({
  accountUserId,
  companyData,
  companyProfileReady = true,
  dataSource = defaultDemoStatusSource,
  onSyncCompanyIdentity,
  children,
}: AgentStatusProviderProps) {
  const [config, setConfig] = useState<OfficeCompanyConfig>(() =>
    loadAccountOfficeConfig(accountUserId, companyData)
  );
  const appliedKeyRef = useRef<string>(stableStringify(config));
  const pendingTimerRef = useRef<number | null>(null);
  const currentConfigRef = useRef<OfficeCompanyConfig>(config);
  currentConfigRef.current = config;

  // Ao trocar de conta autenticada, recarrega do zero sem herdar nenhum estado da conta anterior
  useEffect(() => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    const fresh = loadAccountOfficeConfig(accountUserId, companyData);
    appliedKeyRef.current = stableStringify(fresh);
    setConfig(fresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountUserId]);

  // Sincroniza razão social / CNPJ quando o perfil corporativo da conta termina de carregar
  useEffect(() => {
    if (!companyProfileReady) return;
    const incomingLegal = (companyData.razonSocial || "").trim();
    const incomingCnpj = (companyData.cnpj || "").trim();
    if (!incomingLegal && !incomingCnpj) return;

    const current = currentConfigRef.current;
    const next = normalizeOfficeConfig(
      {
        ...current,
        legalName: incomingLegal || current.legalName,
        cnpj: incomingCnpj || current.cnpj,
      },
      { userId: accountUserId, companyData }
    );
    if (shouldRejectContextDowngrade(current, next)) return;
    const nextKey = stableStringify(next);
    if (nextKey === appliedKeyRef.current) return;
    appliedKeyRef.current = nextKey;
    setConfig(next);
  }, [accountUserId, companyData, companyProfileReady]);

  // Expõe contexto da conta autenticada (somente leitura segura) para compatibilidade do contrato Horasis
  useEffect(() => {
    if (typeof window !== "undefined") {
      (window as any).HORASIS_OFFICE_CONTEXT = {
        companyId: config.companyId,
        legalName: config.legalName,
        cnpj: config.cnpj,
        accent: config.accent,
        accent2: config.accent2,
        approverName: config.approverName,
        schedule: config.schedule,
        routines: config.routines,
        categories: config.categories,
        rules: config.rules,
        screenLines: config.screenLines,
        brainAuthorization: config.brainAuthorization,
      };
    }
  }, [config]);

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
    };
  }, []);

  const updateConfig = useCallback(
    (updater: (prev: OfficeCompanyConfig) => OfficeCompanyConfig) => {
      setConfig((prev) => {
        const updatedRaw = updater(prev);
        const normalized = normalizeOfficeConfig(updatedRaw, {
          userId: accountUserId,
          companyData,
        });
        const nextKey = stableStringify(normalized);
        if (nextKey === appliedKeyRef.current) return prev;
        appliedKeyRef.current = nextKey;
        saveAccountOfficeConfig(normalized);

        // Mantém coerência com a fonte única de identidade da conta se razão social ou CNPJ mudarem
        if (
          onSyncCompanyIdentity &&
          normalized.hasRegisteredLegalName &&
          (normalized.legalName !== (companyData.razonSocial || "").trim() ||
            normalized.cnpj !== (companyData.cnpj || "").trim())
        ) {
          onSyncCompanyIdentity({
            razonSocial: normalized.legalName,
            cnpj: normalized.cnpj,
          });
        }

        return normalized;
      });
    },
    [accountUserId, companyData, onSyncCompanyIdentity]
  );

  // Contrato anti-alternação para atualizações externas (postMessage / Etapa 2 Realtime)
  const applyExternalContext = useCallback(
    (raw: Record<string, any>) => {
      const current = currentConfigRef.current;
      const next = normalizeOfficeConfig(raw, { userId: accountUserId, companyData });
      const nextKey = stableStringify(next);
      if (nextKey === appliedKeyRef.current) {
        if (pendingTimerRef.current !== null) {
          window.clearTimeout(pendingTimerRef.current);
          pendingTimerRef.current = null;
        }
        return;
      }
      if (shouldRejectContextDowngrade(current, next)) return;

      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        if (nextKey !== appliedKeyRef.current) {
          appliedKeyRef.current = nextKey;
          setConfig(next);
        }
      }, 1200);
    },
    [accountUserId, companyData]
  );

  const resetAccountConfig = useCallback(() => {
    try {
      localStorage.removeItem(`${OFFICE_STORAGE_PREFIX}${accountUserId}`);
    } catch {
      // ignore
    }
    const fresh = createDefaultOfficeConfig({
      accountUserId,
      companyId: companyData.cnpj
        ? `cnpj-${companyData.cnpj.replace(/\D/g, "")}`
        : `conta-${accountUserId}`,
      legalName: companyData.razonSocial,
      cnpj: companyData.cnpj,
      isDemo: true,
      stage1VisualPreview: true,
    });
    appliedKeyRef.current = stableStringify(fresh);
    setConfig(fresh);
  }, [accountUserId, companyData]);

  // Recalcula statuses quando config muda e verifica sinal de vida a cada 30s
  const [clockTick, setClockTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setClockTick((t) => t + 1), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const statuses = useMemo(
    () => dataSource.getStatuses(config, Date.now()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [config, dataSource, clockTick]
  );

  const statusByAgentId = useMemo(() => {
    const map: Record<string, AgentRuntimeStatus> = {};
    for (const s of statuses) {
      map[s.agent_id] = s;
    }
    return map;
  }, [statuses]);

  const value = useMemo<AgentStatusContextValue>(
    () => ({
      config,
      statuses,
      statusByAgentId,
      dataSourceMode: dataSource.mode,
      badgeLabel: dataSource.badgeLabel,
      updateConfig,
      applyExternalContext,
      resetAccountConfig,
    }),
    [config, statuses, statusByAgentId, dataSource, updateConfig, applyExternalContext, resetAccountConfig]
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
