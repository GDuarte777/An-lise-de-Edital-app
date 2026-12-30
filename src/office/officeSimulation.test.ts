import { beforeEach, describe, expect, it } from "vitest";
import { AGENTS_CATALOG, OFFICE_ROOMS } from "./types";
import {
  UNREGISTERED_LEGAL_NAME_LABEL,
  clearAllOfficeLocalState,
  createDefaultOfficeConfig,
  defaultDemoStatusSource,
  isAgentSignalStale,
  loadAccountOfficeConfig,
  normalizeOfficeConfig,
  resolveEffectiveAgentStatus,
  saveAccountOfficeConfig,
  shouldRejectContextDowngrade,
} from "./officeConfigStore";
import { OfficeSimulation } from "./officeSimulation";

// Mock simples de localStorage para ambiente Node/Vitest
const memoryStorage = new Map<string, string>();
const mockLocalStorage = {
  get length() {
    return memoryStorage.size;
  },
  key(index: number) {
    return Array.from(memoryStorage.keys())[index] ?? null;
  },
  getItem(key: string) {
    return memoryStorage.has(key) ? memoryStorage.get(key)! : null;
  },
  setItem(key: string, value: string) {
    memoryStorage.set(key, String(value));
  },
  removeItem(key: string) {
    memoryStorage.delete(key);
  },
  clear() {
    memoryStorage.clear();
  },
};

Object.defineProperty(globalThis, "localStorage", {
  value: mockLocalStorage,
  configurable: true,
});

describe("Escritório dos Agentes — Catálogo, Isolamento por Conta e Simulação Contínua", () => {
  beforeEach(() => {
    memoryStorage.clear();
  });

  it("define exatamente os 17 cargos oficiais distribuídos nas 6 salas sem assentos sobrepostos", () => {
    expect(AGENTS_CATALOG).toHaveLength(17);

    const ids = new Set(AGENTS_CATALOG.map((a) => a.agentId));
    expect(ids.size).toBe(17);

    const roomsUsed = new Set(AGENTS_CATALOG.map((a) => a.roomId));
    expect(roomsUsed).toEqual(
      new Set(["captacao", "preparo", "execucao", "suporte", "reuniao", "controle"])
    );
    expect(Object.keys(OFFICE_ROOMS)).toHaveLength(7); // 6 salas + visão geral

    // Nenhum par de assentos sobreposto
    for (let i = 0; i < AGENTS_CATALOG.length; i++) {
      for (let j = i + 1; j < AGENTS_CATALOG.length; j++) {
        const a = AGENTS_CATALOG[i];
        const b = AGENTS_CATALOG[j];
        const dist = Math.hypot(a.seatX - b.seatX, a.seatZ - b.seatZ);
        expect(dist).toBeGreaterThanOrEqual(1.7);
      }
    }
  });

  it("isola totalmente contas distintas, rejeita e-mail como razão social, mantém cérebro desligado por padrão e limpa tudo ao sair", () => {
    const cfgA = normalizeOfficeConfig(
      {
        legalName: "EMPRESA ALFA COMERCIO LTDA",
        cnpj: "11.111.111/0001-11",
        accent: "#2563eb",
        categories: ["Informática", "Periféricos"],
      },
      { userId: "user-a" }
    );
    saveAccountOfficeConfig(cfgA);

    const cfgB = normalizeOfficeConfig(
      {
        legalName: "EMPRESA BETA SERVICOS ME",
        cnpj: "22.222.222/0001-22",
        accent: "#dc2626",
        categories: ["Limpeza"],
      },
      { userId: "user-b" }
    );
    saveAccountOfficeConfig(cfgB);

    // Conta nova sem configuração salva recebe padrão limpo e cérebro desligado
    const cfgNew = loadAccountOfficeConfig("user-novo", {
      razonSocial: "usuario@email.com", // e-mail nunca pode virar razão social
      cnpj: "",
      address: "",
      phone: "",
      email: "usuario@email.com",
      representativeName: "Usuário Teste",
      representativeCpf: "",
      bankDetails: "",
    });
    expect(cfgNew.legalName).toBe(UNREGISTERED_LEGAL_NAME_LABEL);
    expect(cfgNew.hasRegisteredLegalName).toBe(false);
    expect(cfgNew.brainAuthorization.enabled).toBe(false);

    // Isolamento: carregar conta A não vaza nada da B e vice-versa
    const loadedA = loadAccountOfficeConfig("user-a");
    const loadedB = loadAccountOfficeConfig("user-b");
    expect(loadedA.legalName).toBe("EMPRESA ALFA COMERCIO LTDA");
    expect(loadedA.categories).toEqual(["Informática", "Periféricos"]);
    expect(loadedB.legalName).toBe("EMPRESA BETA SERVICOS ME");
    expect(loadedB.categories).toEqual(["Limpeza"]);

    // Anti-alternação: contexto sem razão social não rebaixa conta real já aplicada
    const downgradeCandidate = createDefaultOfficeConfig({
      accountUserId: "user-a",
      legalName: "",
    });
    expect(shouldRejectContextDowngrade(loadedA, downgradeCandidate)).toBe(true);

    // Ao sair da conta, limpa integralmente os dados locais do escritório
    clearAllOfficeLocalState();
    const afterSignOut = loadAccountOfficeConfig("user-a");
    expect(afterSignOut.legalName).toBe(UNREGISTERED_LEGAL_NAME_LABEL);
    expect(afterSignOut.categories).toEqual(["Categorias definidas nesta conta"]);
  });

  it("reage corretamente a status operacionais (working, blocked, error, done, idle, offline) e sinal antigo (>10 min)", () => {
    const cfg = createDefaultOfficeConfig({
      accountUserId: "user-status",
      legalName: "CONTA TESTE LICITACOES LTDA",
      cnpj: "33.333.333/0001-33",
      stage1VisualPreview: true,
    });
    const now = Date.now();
    cfg.runtimeOverrides = {
      "auditor-qualidade": {
        status: "blocked",
        block_reason: "Link PNCP divergente",
        updated_at: new Date(now).toISOString(),
      },
      "radar-buscas": {
        status: "working",
        updated_at: new Date(now - 15 * 60 * 1000).toISOString(), // >10 min => offline ("Sem sinal")
      },
      "cotador-manual": {
        status: "done",
        last_result: "Cotação fechada com 8 itens",
        updated_at: new Date(now).toISOString(),
      },
    };

    const statuses = defaultDemoStatusSource.getStatuses(cfg, now);
    const auditor = statuses.find((s) => s.agent_id === "auditor-qualidade")!;
    const radar = statuses.find((s) => s.agent_id === "radar-buscas")!;
    const cotador = statuses.find((s) => s.agent_id === "cotador-manual")!;

    expect(auditor.status).toBe("blocked");
    expect(radar.status).toBe("offline");
    expect(isAgentSignalStale(new Date(now - 15 * 60 * 1000).toISOString(), now)).toBe(true);
    expect(resolveEffectiveAgentStatus(radar, now).message).toContain("Sem sinal");
    expect(cotador.status).toBe("done");

    const sim = new OfficeSimulation(cfg, statuses, {}, 42);
    expect(sim.statusDisplayFor(sim.agents[15])).toContain("Bloqueado");
    expect(sim.statusDisplayFor(sim.agents[1])).toBe("Sem sinal");
    expect(sim.statusDisplayFor(sim.agents[5])).toContain("Concluído");
  });

  it("executa simulação contínua de 5 minutos (300s) + Reunião agora com 0 travessias de vidro, 0 invasões de obstáculos e separação segura", () => {
    const cfg = createDefaultOfficeConfig({
      accountUserId: "user-sim",
      legalName: "SIMULACAO CONTINUA LTDA",
      cnpj: "44.444.444/0001-44",
      stage1VisualPreview: true,
    });
    const statuses = defaultDemoStatusSource.getStatuses(cfg);
    const sim = new OfficeSimulation(cfg, statuses, {}, 12345);

    // 1. Primeiros 120 segundos de rotina normal + rondas
    sim.stepSeconds(120);

    // 2. Chama Reunião agora e avança mais 180 segundos (total 5 minutos contínuos)
    const meetingStarted = sim.callMeeting();
    expect(meetingStarted).toBe(true);
    const snap = sim.stepSeconds(180);

    expect(snap.companySelectorPresent).toBe(false);
    expect(snap.agents).toHaveLength(17);
    expect(snap.stats.glassCrossings).toBe(0);
    expect(snap.stats.obstacleHits).toBe(0);
    expect(snap.stats.tripsCompleted).toBeGreaterThan(0);
    expect(snap.stats.patrols).toBeGreaterThan(0);
    expect(snap.stats.meetings).toBe(1);
    expect(snap.stats.bubblesShown).toBeGreaterThan(0);
    expect(snap.stats.maxBubbles).toBeLessThanOrEqual(2);
    expect(snap.stats.maxCluster).toBeLessThanOrEqual(4);
    expect(snap.stats.minFreeDistance).toBeGreaterThanOrEqual(0.45);
    // Após os 180s pós-reunião, a reunião já terminou e ninguém ficou preso em modo meetSit
    expect(snap.meeting).toBe(false);
    expect(snap.agents.filter((a) => a.mode === "meetSit")).toHaveLength(0);
  });
});
