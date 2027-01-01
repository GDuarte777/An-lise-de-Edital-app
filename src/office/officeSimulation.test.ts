import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AGENTS_CATALOG,
  BRAIN_STATE_LABELS,
  DbAgentStatusRow,
  DbAgentTaskRow,
  DbBrainAuthorizationRow,
  DbDadosEmpresaRow,
  OFFICIAL_AGENT_KEYS,
} from "./types";
import {
  AGENT_HEARTBEAT_STALE_MS,
  applyRealtimeListChange,
  buildEffectiveAgentStatuses,
  buildOfficeConfigFromDb,
  buildSafeQueuedTaskInsert,
  canCancelAgentTask,
  cancelQueuedTaskInSupabase,
  clearAllOfficeLocalState,
  computeBrainState,
  createQueuedTaskInSupabase,
  fetchInitialOfficeData,
  isBrainAuthorized,
  isLastSeenStale,
  removeAllOfficeRealtimeChannels,
  saveOfficeConfigInSupabase,
  subscribeOfficeRealtime,
} from "./officeConfigStore";
import { OfficeSimulation } from "./officeSimulation";

const EXPECTED_17_KEYS = [
  "chefe",
  "radar",
  "triagem",
  "editais",
  "dossie_pncp",
  "cotacao",
  "viabilidade",
  "documentos",
  "propostas",
  "lances",
  "prazos",
  "pos_vitoria",
  "mercado",
  "horasis_cockpit",
  "memoria_relatorios",
  "auditoria",
  "risco",
] as const;

function makeAuthorizedRow(userId: string): DbBrainAuthorizationRow {
  return {
    user_id: userId,
    gabriel_authorized: true,
    account_authorized: true,
    scope: "office:full",
    authorized_at: "2026-06-01T10:00:00.000Z",
    revoked_at: null,
  };
}

function makeFreshStatusRows(
  userId: string,
  nowMs: number,
  overrides?: Partial<Record<string, Partial<DbAgentStatusRow>>>
): DbAgentStatusRow[] {
  const iso = new Date(nowMs - 15_000).toISOString();
  return AGENTS_CATALOG.map((def) => {
    const patch = overrides?.[def.agentKey] || {};
    return {
      user_id: userId,
      agent_key: def.agentKey,
      agent_name: def.role,
      role: def.role,
      status: "idle",
      task_id: null,
      task_title: null,
      message: null,
      progress: null,
      metadata: null,
      last_seen_at: iso,
      ...patch,
    };
  });
}

describe("Escritório dos Agentes — Etapa 2 (Supabase Real, RLS, Realtime e Isolamento)", () => {
  it("1. Mantém exatamente as 17 chaves oficiais de cargos sem duplicação", () => {
    expect(AGENTS_CATALOG).toHaveLength(17);
    expect(OFFICIAL_AGENT_KEYS).toHaveLength(17);
    expect(new Set(OFFICIAL_AGENT_KEYS).size).toBe(17);
    for (const key of EXPECTED_17_KEYS) {
      expect(OFFICIAL_AGENT_KEYS).toContain(key);
    }
  });

  it("2. Conta sem autorização -> Cérebro desligado, equipe sentada, sem trabalho falso e tarefas bloqueadas", () => {
    const now = Date.now();
    const cases: Array<DbBrainAuthorizationRow | null> = [
      null,
      { user_id: "u1", gabriel_authorized: false, account_authorized: true, revoked_at: null },
      { user_id: "u1", gabriel_authorized: true, account_authorized: false, revoked_at: null },
      {
        user_id: "u1",
        gabriel_authorized: true,
        account_authorized: true,
        revoked_at: "2026-06-02T12:00:00.000Z",
      },
    ];

    for (const authRow of cases) {
      expect(isBrainAuthorized(authRow)).toBe(false);
      const dbRows = makeFreshStatusRows("u1", now, {
        radar: { status: "working", message: "Buscando no PNCP" },
      });
      const brainState = computeBrainState(authRow, dbRows, now);
      expect(brainState).toBe("disabled");
      expect(BRAIN_STATE_LABELS[brainState]).toBe("Cérebro desligado — aguardando autorização");

      const cfg = buildOfficeConfigFromDb("u1", null, null, authRow);
      const effective = buildEffectiveAgentStatuses(dbRows, brainState, cfg.companyId, now);
      expect(effective).toHaveLength(17);
      expect(effective.every((s) => s.status === "idle" && s.message === "")).toBe(true);

      const sim = new OfficeSimulation(cfg, effective, brainState);
      for (let i = 0; i < 120; i++) sim.step(0.1);
      const snap = sim.snapshot();
      expect(snap.totalAgents).toBe(17);
      expect(snap.workingNow).toBe(0);
      expect(snap.walkers).toBe(0);
      expect(snap.seated).toBe(17);
      expect(snap.bubbles).toBe(0);
      expect(sim.callMeeting()).toBe(false);

      const taskCheck = buildSafeQueuedTaskInsert("u1", false, {
        title: "Teste bloqueado",
        agent_key: "radar",
      });
      expect(taskCheck.payload).toBeUndefined();
      expect(taskCheck.error).toContain("Cérebro desligado");
    }
  });

  it("3. Conta autorizada sem status recente (> 2 min ou vazio) -> Sem sinal do cérebro e agentes offline sentados", () => {
    const now = Date.now();
    const auth = makeAuthorizedRow("u2");
    expect(isBrainAuthorized(auth)).toBe(true);

    // Caso A: tabela agent_status vazia
    expect(computeBrainState(auth, [], now)).toBe("no_signal");
    expect(BRAIN_STATE_LABELS.no_signal).toBe("Sem sinal do cérebro");

    // Caso B: registros com last_seen_at > 2 minutos atrás
    const staleIso = new Date(now - AGENT_HEARTBEAT_STALE_MS - 15_000).toISOString();
    expect(isLastSeenStale(staleIso, now)).toBe(true);
    const staleRows: DbAgentStatusRow[] = [
      {
        user_id: "u2",
        agent_key: "radar",
        status: "working",
        message: "Estava rodando há 3 minutos",
        last_seen_at: staleIso,
      },
    ];
    const brainState = computeBrainState(auth, staleRows, now);
    expect(brainState).toBe("no_signal");

    const cfg = buildOfficeConfigFromDb(
      "u2",
      { user_id: "u2", razon_social: "EMPRESA TESTE LTDA", cnpj: "12.345.678/0001-99" },
      null,
      auth
    );
    const effective = buildEffectiveAgentStatuses(staleRows, brainState, cfg.companyId, now);
    expect(effective).toHaveLength(17);
    expect(effective.every((s) => s.status === "offline" && s.is_stale)).toBe(true);

    const sim = new OfficeSimulation(cfg, effective, brainState);
    for (let i = 0; i < 90; i++) sim.step(0.1);
    const snap = sim.snapshot();
    expect(snap.totalAgents).toBe(17);
    expect(snap.workingNow).toBe(0);
    expect(snap.walkers).toBe(0);
    expect(snap.seated).toBe(17);
    expect(sim.callMeeting()).toBe(false);
  });

  it("4. Contador exato dos 17 agentes e status misto (sinal recente vs agente expirado)", () => {
    const now = Date.now();
    const auth = makeAuthorizedRow("u3");
    const staleIso = new Date(now - AGENT_HEARTBEAT_STALE_MS - 60_000).toISOString();
    const rows = makeFreshStatusRows("u3", now, {
      radar: { status: "working", task_title: "Varredura PNCP", message: "Consultando editais de TI" },
      cotacao: { status: "working", task_title: "Cotação item 4", message: "Validando fornecedor" },
      auditoria: { status: "working", task_title: "Auditoria final", message: "Revisando conformidade" },
      propostas: { status: "waiting", message: "Aguardando aprovação do responsável" },
      risco: { status: "working", last_seen_at: staleIso, message: "Sinal antigo" },
    });

    const brainState = computeBrainState(auth, rows, now);
    expect(brainState).toBe("connected");
    expect(BRAIN_STATE_LABELS[brainState]).toBe("Cérebro conectado");

    const cfg = buildOfficeConfigFromDb(
      "u3",
      { user_id: "u3", razon_social: "ALPHA LICITACOES LTDA", cnpj: "99.888.777/0001-66" },
      null,
      auth
    );
    const effective = buildEffectiveAgentStatuses(rows, brainState, cfg.companyId, now);
    expect(effective).toHaveLength(17);

    // risco expirou (> 2 min), portanto vira offline e NÃO conta em workingNow!
    const risco = effective.find((s) => s.agent_key === "risco")!;
    expect(risco.status).toBe("offline");
    expect(risco.is_stale).toBe(true);

    const sim = new OfficeSimulation(cfg, effective, brainState);
    const snap = sim.snapshot();
    expect(snap.totalAgents).toBe(17);
    expect(snap.workingNow).toBe(3); // radar, cotacao, auditoria
  });

  it("5. Realtime das 6 tabelas filtra por user_id, atualiza status sem reload e bloqueia vazamento de outra conta", () => {
    const now = Date.now();
    const registeredListeners: Array<{
      table: string;
      filter: string;
      cb: (payload: any) => void;
    }> = [];

    const mockChannel: any = {
      on: vi.fn((_event: string, opts: any, cb: (payload: any) => void) => {
        registeredListeners.push({ table: opts.table, filter: opts.filter, cb });
        return mockChannel;
      }),
      subscribe: vi.fn((cb?: (status: string) => void) => {
        cb?.("SUBSCRIBED");
        return mockChannel;
      }),
    };

    const removeChannelMock = vi.fn().mockResolvedValue("ok");
    const mockClient = {
      channel: vi.fn(() => mockChannel),
      removeChannel: removeChannelMock,
    } as unknown as SupabaseClient;

    let statuses: DbAgentStatusRow[] = [];
    let channelStatus = "connecting";

    const unsubscribe = subscribeOfficeRealtime(mockClient, "conta-A", {
      onDadosEmpresa: vi.fn(),
      onBrainAuth: vi.fn(),
      onOfficeConfig: vi.fn(),
      onAgentStatus: (eventType, newRow, oldRow) => {
        statuses = applyRealtimeListChange(
          statuses,
          eventType,
          newRow,
          oldRow,
          (r) => r?.agent_key ?? null
        );
      },
      onAgentTask: vi.fn(),
      onAgentEvent: vi.fn(),
      onChannelStatus: (st) => {
        channelStatus = st;
      },
    });

    // Verifica que todas as 6 tabelas foram assinadas com filter user_id=eq.conta-A
    const tables = registeredListeners.map((l) => l.table).sort();
    expect(tables).toEqual([
      "agent_brain_authorizations",
      "agent_events",
      "agent_office_config",
      "agent_status",
      "agent_tasks",
      "dados_empresa",
    ]);
    expect(registeredListeners.every((l) => l.filter === "user_id=eq.conta-A")).toBe(true);
    expect(channelStatus).toBe("subscribed");

    const statusListener = registeredListeners.find((l) => l.table === "agent_status")!;

    // Simula INSERT real em agent_status para conta-A
    statusListener.cb({
      eventType: "INSERT",
      new: {
        user_id: "conta-A",
        agent_key: "cotacao",
        status: "working",
        task_id: "t-100",
        task_title: "Cotar lote 3",
        message: "Levando cotação validada ao Auditor de Qualidade",
        metadata: { target_agent_key: "auditoria" },
        last_seen_at: new Date(now).toISOString(),
      },
      old: null,
    });
    expect(statuses).toHaveLength(1);
    expect(statuses[0].status).toBe("working");

    // Simula evento indevido de outra conta (conta-B) -> ignorado pela defesa em profundidade
    statusListener.cb({
      eventType: "INSERT",
      new: {
        user_id: "conta-B",
        agent_key: "radar",
        status: "working",
        message: "Dados sigilosos de outra empresa",
        last_seen_at: new Date(now).toISOString(),
      },
      old: null,
    });
    expect(statuses).toHaveLength(1);
    expect(statuses.some((s) => s.user_id === "conta-B")).toBe(false);

    // Verifica que a cena reage com balão real + deslocamento coerente sem loop infinito
    const auth = makeAuthorizedRow("conta-A");
    const cfg = buildOfficeConfigFromDb(
      "conta-A",
      { user_id: "conta-A", razon_social: "CONTA A LTDA", cnpj: "11.111.111/0001-11" },
      null,
      auth
    );
    const effective = buildEffectiveAgentStatuses(statuses, "connected", cfg.companyId, now);
    const sim = new OfficeSimulation(cfg, effective, "connected");
    const cotador = sim.agents.find((a) => a.agentKey === "cotacao")!;
    expect(cotador.bubbleText).toContain("Levando cotação validada");

    // Avança a simulação: realiza o deslocamento coerente até auditoria, volta à mesa e para sem loop
    for (let i = 0; i < 450; i++) sim.step(0.1);
    const snap = sim.snapshot();
    expect(snap.stats.tripsStarted).toBe(1);
    expect(snap.stats.tripsCompleted).toBe(1);
    expect(snap.stats.glassCrossings).toBe(0);
    expect(snap.stats.obstacleHits).toBe(0);
    expect(cotador.mode).toBe("sit");

    // Reenvio do mesmo status/tarefa não reinicia caminhada em loop
    sim.syncFromSupabase(cfg, effective, "connected");
    for (let i = 0; i < 100; i++) sim.step(0.1);
    expect(sim.snapshot().stats.tripsStarted).toBe(1);

    // Remoção limpa de canais ao sair / trocar de conta
    unsubscribe();
    expect(removeChannelMock).toHaveBeenCalledTimes(1);
  });

  it("6. Fila de tarefas cria apenas status queued com user_id da sessão e cancela somente queued", async () => {
    const insertedPayloads: any[] = [];
    const updateCalls: Array<{ payload: any; eqs: Array<[string, any]> }> = [];

    const mockClient = {
      from: vi.fn((table: string) => {
        if (table !== "agent_tasks") throw new Error("unexpected table");
        return {
          insert: (rows: any[]) => {
            insertedPayloads.push(rows[0]);
            return {
              select: () => ({
                single: async () => ({
                  data: { id: "task-1", created_at: "2026-06-01T12:00:00Z", ...rows[0] },
                  error: null,
                }),
              }),
            };
          },
          update: (payload: any) => {
            const eqs: Array<[string, any]> = [];
            const chain: any = {
              eq: (col: string, val: any) => {
                eqs.push([col, val]);
                return chain;
              },
              select: () => ({
                maybeSingle: async () => {
                  updateCalls.push({ payload, eqs });
                  return {
                    data: {
                      id: "task-1",
                      user_id: "user-abc",
                      title: "Buscar editais",
                      status: "cancelled",
                      created_at: "2026-06-01T12:00:00Z",
                    },
                    error: null,
                  };
                },
              }),
            };
            return chain;
          },
        };
      }),
    } as unknown as SupabaseClient;

    // Bloqueia criação se cérebro não autorizado
    const blocked = await createQueuedTaskInSupabase(mockClient, "user-abc", false, {
      title: "Tentar criar sem autorização",
    });
    expect(blocked.task).toBeNull();
    expect(blocked.error).toContain("Cérebro desligado");
    expect(insertedPayloads).toHaveLength(0);

    // Permite criar se cérebro autorizado — força status queued e user_id=requested_by=session
    const created = await createQueuedTaskInSupabase(mockClient, "user-abc", true, {
      title: "Analisar edital 12/2026",
      description: "Verificar exigências técnicas",
      agent_key: "editais",
      priority: 2,
    });
    expect(created.error).toBeNull();
    expect(created.task?.status).toBe("queued");
    expect(insertedPayloads[0]).toEqual({
      user_id: "user-abc",
      requested_by: "user-abc",
      title: "Analisar edital 12/2026",
      description: "Verificar exigências técnicas",
      agent_key: "editais",
      priority: 2,
      status: "queued",
    });

    // Cancelamento permitido somente para queued
    const queuedTask: DbAgentTaskRow = {
      id: "task-1",
      user_id: "user-abc",
      title: "Analisar edital 12/2026",
      status: "queued",
      created_at: "2026-06-01T12:00:00Z",
    };
    expect(canCancelAgentTask(queuedTask)).toBe(true);
    const cancelled = await cancelQueuedTaskInSupabase(mockClient, "user-abc", queuedTask);
    expect(cancelled.error).toBeNull();
    expect(cancelled.task?.status).toBe("cancelled");
    expect(updateCalls[0].payload).toEqual({ status: "cancelled" });
    expect(updateCalls[0].eqs).toEqual([
      ["id", "task-1"],
      ["user_id", "user-abc"],
      ["status", "queued"],
    ]);

    // Recusa cancelar tarefa em execução ou concluída
    const runningTask: DbAgentTaskRow = { ...queuedTask, status: "running" };
    const completedTask: DbAgentTaskRow = { ...queuedTask, status: "completed" };
    expect(canCancelAgentTask(runningTask)).toBe(false);
    expect(canCancelAgentTask(completedTask)).toBe(false);
    const resRunning = await cancelQueuedTaskInSupabase(mockClient, "user-abc", runningTask);
    expect(resRunning.task).toBeNull();
    expect(resRunning.error).toContain("queued");
  });

  it("7. Carregamento inicial consulta todas as 6 tabelas filtrando por user_id e usando razon_social real", async () => {
    const queries: Array<{ table: string; selectCols: string; eqs: Array<[string, any]> }> = [];

    const mockClient = {
      from: vi.fn((table: string) => {
        const record = { table, selectCols: "", eqs: [] as Array<[string, any]> };
        queries.push(record);
        const chain: any = {
          select: (cols: string) => {
            record.selectCols = cols;
            return chain;
          },
          eq: (col: string, val: any) => {
            record.eqs.push([col, val]);
            return chain;
          },
          order: () => chain,
          limit: () => Promise.resolve({ data: [], error: null }),
          maybeSingle: () => {
            if (table === "dados_empresa") {
              return Promise.resolve({
                data: {
                  user_id: "uid-99",
                  razon_social: "SILVA & GOMES COMERCIO LTDA",
                  cnpj: "04.555.666/0001-22",
                  email: "contato@silvagomes.com.br",
                } satisfies DbDadosEmpresaRow,
                error: null,
              });
            }
            return Promise.resolve({ data: null, error: null });
          },
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
        return chain;
      }),
    } as unknown as SupabaseClient;

    const res = await fetchInitialOfficeData(mockClient, "uid-99");
    expect(res.error).toBeNull();
    expect(res.data.empresa?.razon_social).toBe("SILVA & GOMES COMERCIO LTDA");
    expect(queries).toHaveLength(6);
    for (const q of queries) {
      expect(q.eqs).toContainEqual(["user_id", "uid-99"]);
    }
    const empQuery = queries.find((q) => q.table === "dados_empresa")!;
    expect(empQuery.selectCols).toContain("razon_social");

    // Empresa sem razão social -> nunca inventa nome e nunca usa e-mail no lugar
    const cfgEmpty = buildOfficeConfigFromDb(
      "uid-sem-empresa",
      { user_id: "uid-sem-empresa", razon_social: "", cnpj: "", email: "dono@exemplo.com" },
      null,
      null
    );
    expect(cfgEmpty.hasRegisteredLegalName).toBe(false);
    expect(cfgEmpty.legalName).toBe("");
    expect(cfgEmpty.hasRegisteredCnpj).toBe(false);
  });

  it("8. Salvar configurações grava diretamente em public.agent_office_config com upsert por user_id", async () => {
    const upserts: Array<{ rows: any[]; opts: any }> = [];
    const mockClient = {
      from: vi.fn((table: string) => {
        expect(table).toBe("agent_office_config");
        return {
          upsert: (rows: any[], opts: any) => {
            upserts.push({ rows, opts });
            return {
              select: () => ({
                maybeSingle: async () => ({ data: rows[0], error: null }),
              }),
            };
          },
        };
      }),
    } as unknown as SupabaseClient;

    const res = await saveOfficeConfigInSupabase(mockClient, "uid-cfg", {
      logoUrl: "javascript:alert(1)", // deve ser descartada pelo sanitizador
      accent: "#11aa77",
      accent2: "#ffaa00",
      approverName: "Maria Diretora",
      schedule: "08h às 18h",
      routines: ["Varredura diária 08h"],
      categories: ["Informática", "Mobiliário"],
      rules: ["Somente margem >= 22%"],
      screenLines: ["Margem >= 22%"],
      movement: { maxWalkers: 4, pace: 1.05, patrolIntervalSec: 120 },
      agentSectors: {},
    });

    expect(res.error).toBeNull();
    expect(upserts).toHaveLength(1);
    expect(upserts[0].opts).toEqual({ onConflict: "user_id" });
    expect(upserts[0].rows[0].user_id).toBe("uid-cfg");
    expect(upserts[0].rows[0].config.logoUrl).toBe("");
    expect(upserts[0].rows[0].config.accent).toBe("#11aa77");
  });

  it("9. Limpeza de logout/troca de conta remove todos os canais Realtime ativos", () => {
    const removeChannel = vi.fn().mockResolvedValue("ok");
    const mockChannel: any = {
      on: vi.fn().mockReturnThis(),
      subscribe: vi.fn().mockReturnThis(),
    };
    const mockClient = {
      channel: vi.fn(() => mockChannel),
      removeChannel,
    } as unknown as SupabaseClient;

    subscribeOfficeRealtime(mockClient, "conta-1", {
      onDadosEmpresa: vi.fn(),
      onBrainAuth: vi.fn(),
      onOfficeConfig: vi.fn(),
      onAgentStatus: vi.fn(),
      onAgentTask: vi.fn(),
      onAgentEvent: vi.fn(),
    });

    removeAllOfficeRealtimeChannels();
    expect(removeChannel).toHaveBeenCalledTimes(1);

    // Chamar clearAllOfficeLocalState após já limpo não quebra
    clearAllOfficeLocalState();
    expect(removeChannel).toHaveBeenCalledTimes(1);
  });

  it("10. Reunião agora só executa com cérebro conectado e sem atravessar paredes/vidros", () => {
    const now = Date.now();
    const auth = makeAuthorizedRow("u-meet");
    const rows = makeFreshStatusRows("u-meet", now, {
      chefe: { status: "working", message: "Iniciando alinhamento" },
    });
    const cfg = buildOfficeConfigFromDb(
      "u-meet",
      { user_id: "u-meet", razon_social: "REUNIAO SEGURA LTDA", cnpj: "22.333.444/0001-55" },
      null,
      auth
    );
    const effective = buildEffectiveAgentStatuses(rows, "connected", cfg.companyId, now);
    const sim = new OfficeSimulation(cfg, effective, "connected");

    expect(sim.callMeeting()).toBe(true);
    for (let i = 0; i < 650; i++) sim.step(0.1);
    const snap = sim.snapshot();
    expect(snap.stats.meetings).toBe(1);
    expect(snap.stats.glassCrossings).toBe(0);
    expect(snap.stats.obstacleHits).toBe(0);
  });
});
