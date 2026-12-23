import { describe, it, expect, beforeEach, vi } from "vitest";

const storageMap = new Map<string, string>();
const localStorageMock = {
  getItem: (key: string) => (storageMap.has(key) ? storageMap.get(key)! : null),
  setItem: (key: string, value: string) => {
    storageMap.set(key, String(value));
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
};
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageMock,
  writable: true,
});

const mocks = vi.hoisted(() => ({
  fetchRadarAutopilotEstadoFromSupabase: vi.fn(),
  saveRadarAutopilotEstadoToSupabase: vi.fn(),
  fetchRadarAutopilotKitsFromSupabase: vi.fn(),
  saveRadarAutopilotKitToSupabase: vi.fn(),
  fetchDisputasSalvasRadarFromSupabase: vi.fn(),
  saveDisputaSalvaRadarDetalhado: vi.fn(),
  deleteDisputaSalvaRadarDetalhado: vi.fn(),
}));

vi.mock("./supabaseClient", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./supabaseClient")>();
  return {
    ...actual,
    fetchRadarAutopilotEstadoFromSupabase: mocks.fetchRadarAutopilotEstadoFromSupabase,
    saveRadarAutopilotEstadoToSupabase: mocks.saveRadarAutopilotEstadoToSupabase,
    fetchRadarAutopilotKitsFromSupabase: mocks.fetchRadarAutopilotKitsFromSupabase,
    saveRadarAutopilotKitToSupabase: mocks.saveRadarAutopilotKitToSupabase,
    fetchDisputasSalvasRadarFromSupabase: mocks.fetchDisputasSalvasRadarFromSupabase,
    saveDisputaSalvaRadarDetalhado: mocks.saveDisputaSalvaRadarDetalhado,
    deleteDisputaSalvaRadarDetalhado: mocks.deleteDisputaSalvaRadarDetalhado,
  };
});

import { sincronizarAutopilotComSupabase, criarConfigAutopilotPadrao } from "./radarAutopilot";
import { sincronizarKitsAutopilotComSupabase, carregarKitsPrePreparados } from "./autopilotIntelligence";
import {
  sincronizarDisputasSalvasComNuvem,
  persistirAlternanciaSalvoComResultado,
  type DisputaSalvaRadar,
} from "./radarSalvos";

describe("Persistência total da plataforma no Supabase", () => {
  beforeEach(() => {
    localStorageMock.clear();
    vi.clearAllMocks();
  });

  it("Autopilot: migra dados legados do navegador 1x sem duplicar e hidrata em aparelho limpo", async () => {
    const cfgLegacy = {
      ...criarConfigAutopilotPadrao(),
      objetos: ["notebook corporativo"],
    };
    localStorage.setItem("aip_radar_autopilot_config_v1", JSON.stringify(cfgLegacy));
    localStorage.setItem("aip_radar_autopilot_results_v1", JSON.stringify([{ id: "res-1" }]));

    mocks.fetchRadarAutopilotEstadoFromSupabase.mockResolvedValueOnce({
      ok: true,
      exists: false,
      userId: "user-123",
      config: null,
      resultados: [],
    });
    mocks.saveRadarAutopilotEstadoToSupabase.mockResolvedValueOnce({ ok: true });

    const first = await sincronizarAutopilotComSupabase();
    expect(first.ok).toBe(true);
    expect(first.migrado).toBe(true);
    expect(mocks.saveRadarAutopilotEstadoToSupabase).toHaveBeenCalledTimes(1);

    // Segunda chamada com servidor vazio NÃO re-migra (evita duplicação)
    mocks.fetchRadarAutopilotEstadoFromSupabase.mockResolvedValueOnce({
      ok: true,
      exists: false,
      userId: "user-123",
      config: null,
      resultados: [],
    });
    const second = await sincronizarAutopilotComSupabase();
    expect(second.ok).toBe(true);
    expect(second.migrado).toBe(false);
    expect(mocks.saveRadarAutopilotEstadoToSupabase).toHaveBeenCalledTimes(1);

    // Aparelho limpo hidrata a partir do servidor
    localStorageMock.clear();
    mocks.fetchRadarAutopilotEstadoFromSupabase.mockResolvedValueOnce({
      ok: true,
      exists: true,
      userId: "user-123",
      config: { objetos: ["impressora laser"] },
      resultados: [{ id: "srv-1" }],
    });
    const hydrated = await sincronizarAutopilotComSupabase();
    expect(hydrated.ok).toBe(true);
    expect(hydrated.config?.objetos).toEqual(["impressora laser"]);
    expect(hydrated.resultados).toHaveLength(1);
  });

  it("Kits do Autopilot: migra kits legados 1x sem duplicar e restaura do servidor", async () => {
    const legacyKit = {
      disputaId: "disp-42",
      orgao: "Prefeitura Exemplo",
      criadoEm: "2026-12-23T10:00:00Z",
      checklist: [],
    };
    localStorage.setItem("aip_autopilot_kits_v1", JSON.stringify({ "disp-42": legacyKit }));

    mocks.fetchRadarAutopilotKitsFromSupabase.mockResolvedValueOnce({
      ok: true,
      userId: "user-123",
      kits: {},
    });
    mocks.saveRadarAutopilotKitToSupabase.mockResolvedValueOnce({ ok: true });

    const migrated = await sincronizarKitsAutopilotComSupabase();
    expect(migrated.ok).toBe(true);
    expect(migrated.migrados).toBe(1);
    expect(mocks.saveRadarAutopilotKitToSupabase).toHaveBeenCalledTimes(1);

    // Outro navegador sem cache local recebe os kits direto do servidor
    localStorageMock.clear();
    mocks.fetchRadarAutopilotKitsFromSupabase.mockResolvedValueOnce({
      ok: true,
      userId: "user-123",
      kits: { "disp-42": legacyKit },
    });
    const synced = await sincronizarKitsAutopilotComSupabase();
    expect(synced.ok).toBe(true);
    expect(synced.kits["disp-42"]?.disputaId).toBe("disp-42");
    expect(carregarKitsPrePreparados()["disp-42"]?.disputaId).toBe("disp-42");
  });

  it("Radar Favoritos: migra legados sem duplicar e reporta erro real quando falha ao salvar", async () => {
    const favLocal = {
      numeroControlePNCP: "12345678000199-1-000010/2026",
      objetoCompra: "Aquisição de notebooks",
      orgaoEntidade: { razaoSocial: "Órgão Teste" },
      salvoEm: "2026-12-23T09:00:00.000Z",
    } as unknown as DisputaSalvaRadar;

    mocks.fetchDisputasSalvasRadarFromSupabase.mockResolvedValueOnce({
      ok: true,
      userId: "user-123",
      rows: [],
    });
    mocks.saveDisputaSalvaRadarDetalhado.mockResolvedValueOnce({ ok: true });

    const lista = await sincronizarDisputasSalvasComNuvem([favLocal]);
    expect(lista).toHaveLength(1);
    expect(mocks.saveDisputaSalvaRadarDetalhado).toHaveBeenCalledTimes(1);

    // Falha de rede/RLS ao salvar novo favorito devolve erro explícito (nunca falso positivo)
    mocks.saveDisputaSalvaRadarDetalhado.mockResolvedValueOnce({
      ok: false,
      error: "Erro de permissão RLS na tabela disputas_salvas_radar.",
    });
    const erroRes = await persistirAlternanciaSalvoComResultado({
      salvo: true,
      chave: favLocal.numeroControlePNCP,
      itemSalvo: favLocal,
    });
    expect(erroRes.ok).toBe(false);
    expect(erroRes.error).toContain("RLS");
  });
});
