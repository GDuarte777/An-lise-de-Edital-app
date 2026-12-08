import { DisputaRow } from "../types";

const PENDENTES_SYNC_KEY = "aip_disputas_pendentes_sync";
const EXCLUIDAS_SYNC_KEY = "aip_disputas_removidas";
const MAX_TOMBSTONES = 500;

// Proteção em memória para resistir mesmo se localStorage falhar
const memoryPendentes = new Set<string>();
const memoryExcluidas = new Set<string>();

/**
 * Mantém a lista de IDs de disputas criadas/alteradas localmente cujo envio ao
 * banco ainda está em andamento ou falhou. Isso evita que um refresh imediato
 * do Calendário sobrescreva uma disputa recém-inserida pelo Analisador sem
 * ressuscitar registros que foram excluídos intencionalmente.
 */
export function lerDisputasPendentesSync(): Set<string> {
  const combined = new Set<string>(memoryPendentes);
  try {
    const raw = localStorage.getItem(PENDENTES_SYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          if (id) combined.add(String(id));
        });
      }
    }
  } catch {
    // ignore storage errors
  }
  return combined;
}

/**
 * Lê o conjunto de IDs de disputas que o usuário excluiu explicitamente,
 * impedindo que qualquer aba ou refresh regrave a disputa apagada no Supabase.
 */
export function lerDisputasExcluidas(): Set<string> {
  const combined = new Set<string>(memoryExcluidas);
  try {
    const raw = localStorage.getItem(EXCLUIDAS_SYNC_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        parsed.forEach((id) => {
          if (id) combined.add(String(id));
        });
      }
    }
  } catch {
    // ignore storage errors
  }
  return combined;
}

export function limparDisputaExcluida(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  memoryExcluidas.delete(strId);
  try {
    const set = lerDisputasExcluidas();
    if (!set.has(strId)) return;
    set.delete(strId);
    localStorage.setItem(EXCLUIDAS_SYNC_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function marcarDisputaPendenteSync(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  limparDisputaExcluida(strId);
  memoryPendentes.add(strId);
  try {
    const set = lerDisputasPendentesSync();
    set.add(strId);
    localStorage.setItem(PENDENTES_SYNC_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function limparDisputaPendenteSync(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  memoryPendentes.delete(strId);
  try {
    const set = lerDisputasPendentesSync();
    if (!set.has(strId)) return;
    set.delete(strId);
    localStorage.setItem(PENDENTES_SYNC_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function marcarDisputaExcluida(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  limparDisputaPendenteSync(strId);
  memoryExcluidas.add(strId);
  try {
    const set = lerDisputasExcluidas();
    set.add(strId);
    const arr = Array.from(set);
    const trimmed = arr.length > MAX_TOMBSTONES ? arr.slice(arr.length - MAX_TOMBSTONES) : arr;
    localStorage.setItem(EXCLUIDAS_SYNC_KEY, JSON.stringify(trimmed));
  } catch {
    // ignore storage errors
  }
}

const VERIFICADAS_STORAGE_KEY = "aip_disputas_verificadas";

export function lerDisputasVerificadas(): Set<string> {
  try {
    const raw = localStorage.getItem(VERIFICADAS_STORAGE_KEY);
    if (!raw) return new Set<string>();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter(Boolean).map(String)) : new Set<string>();
  } catch {
    return new Set<string>();
  }
}

export function definirDisputaVerificadaLocal(id: string, verificado: boolean): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  try {
    const set = lerDisputasVerificadas();
    if (verificado) {
      set.add(strId);
    } else {
      set.delete(strId);
    }
    localStorage.setItem(VERIFICADAS_STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function mesclarDisputasComPendentesLocais(
  dbRows: DisputaRow[],
  localRows: DisputaRow[]
): { rows: DisputaRow[]; pendentesReenviar: DisputaRow[]; excluidasNoBanco: string[] } {
  const excluidasIds = lerDisputasExcluidas();
  const pendentesIds = lerDisputasPendentesSync();
  const verificadasIds = lerDisputasVerificadas();

  const excluidasNoBanco = dbRows
    .map((r) => r.id)
    .filter((id) => Boolean(id) && excluidasIds.has(id));

  const aplicarVerificado = (r: DisputaRow): DisputaRow => ({
    ...r,
    verificado: typeof r.verificado === "boolean" ? r.verificado : verificadasIds.has(r.id),
  });

  const dbFiltradas = dbRows
    .filter((r) => !excluidasIds.has(r.id))
    .map(aplicarVerificado);

  if (pendentesIds.size === 0 || localRows.length === 0) {
    return { rows: dbFiltradas, pendentesReenviar: [], excluidasNoBanco };
  }

  const localById = new Map(
    localRows.filter((r) => !excluidasIds.has(r.id)).map((r) => [r.id, aplicarVerificado(r)])
  );
  const dbIds = new Set(dbFiltradas.map((r) => r.id));
  const pendentesReenviar: DisputaRow[] = [];

  const merged = dbFiltradas.map((dbRow) => {
    if (pendentesIds.has(dbRow.id)) {
      const localVersion = localById.get(dbRow.id);
      if (localVersion) {
        pendentesReenviar.push(localVersion);
        return localVersion;
      }
    }
    return dbRow;
  });

  for (const localRow of localRows) {
    if (
      !excluidasIds.has(localRow.id) &&
      pendentesIds.has(localRow.id) &&
      !dbIds.has(localRow.id)
    ) {
      const normalizada = aplicarVerificado(localRow);
      merged.unshift(normalizada);
      pendentesReenviar.push(normalizada);
    }
  }

  return { rows: merged, pendentesReenviar, excluidasNoBanco };
}

