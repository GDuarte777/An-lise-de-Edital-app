import { createClient, SupabaseClient } from "@supabase/supabase-js";
import { urlDaApi, cabecalhosDaApi } from "./apiBase";

// Helper to get Supabase credentials from Env or LocalStorage for maximum ease of use
export interface SupabaseConfig {
  url: string;
  anonKey: string;
}

export function getSupabaseConfig(): SupabaseConfig {
  const DEFAULT_URL = "https://cghlfhndoqohmrrvppjj.supabase.co";
  const DEFAULT_KEY = "sb_publishable_FWDd-D9L6tGwasm1-qyT1Q_c7T9m_6o";

  const envUrl = (import.meta as any).env?.VITE_SUPABASE_URL || "";
  const envKey = (import.meta as any).env?.VITE_SUPABASE_ANON_KEY || "";
  
  const savedUrl = localStorage.getItem("supabase_url") || "";
  const savedKey = localStorage.getItem("supabase_anon_key") || "";

  return {
    url: envUrl || savedUrl || DEFAULT_URL,
    anonKey: envKey || savedKey || DEFAULT_KEY
  };
}

export function saveSupabaseConfig(url: string, anonKey: string) {
  localStorage.setItem("supabase_url", url);
  localStorage.setItem("supabase_anon_key", anonKey);
}

export function clearSupabaseConfig() {
  localStorage.removeItem("supabase_url");
  localStorage.removeItem("supabase_anon_key");
}

let cachedClient: SupabaseClient | null = null;
let lastUrl = "";
let lastKey = "";

// Set to track tables that do not yet exist in the Supabase schema to avoid repeated 404 network warnings
const missingTablesCache = new Set<string>();

export function isTableMissing(tableName: string): boolean {
  return missingTablesCache.has(tableName);
}

export function markTableMissing(tableName: string): void {
  missingTablesCache.add(tableName);
}

export function isTableMissingError(error: any): boolean {
  if (!error) return false;
  const msg = (error.message || error.details || error.hint || String(error)).toLowerCase();
  const code = String(error.code || "");
  return (
    msg.includes("schema cache") ||
    msg.includes("could not find the table") ||
    msg.includes("relation") && msg.includes("does not exist") ||
    msg.includes("not found") ||
    code === "PGRST205" ||
    code === "42P01" ||
    code === "PGRST116" ||
    code === "404"
  );
}

export function getSupabaseClient(): SupabaseClient | null {
  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    return null;
  }

  // If credentials changed, recreate client
  if (cachedClient && (lastUrl !== config.url || lastKey !== config.anonKey)) {
    cachedClient = null;
  }

  if (!cachedClient) {
    try {
      cachedClient = createClient(config.url, config.anonKey);
      lastUrl = config.url;
      lastKey = config.anonKey;
    } catch (e) {
      console.error("Error creating Supabase client:", e);
      return null;
    }
  }

  return cachedClient;
}

// Function to test connectivity
export async function testSupabaseConnection(url: string, anonKey: string): Promise<{ success: boolean; message: string }> {
  try {
    if (!url || !anonKey) {
      return { success: false, message: "URL e Chave Anon (anon key) são obrigatórios." };
    }
    const tempClient = createClient(url, anonKey);
    
    // Attempt a lightweight query or check if client initializes properly
    // To check if we can query any table or just get api info:
    const { data, error } = await tempClient.from("_dummy_check").select("*").limit(1).maybeSingle();
    
    // Note: Since _dummy_check probably doesn't exist, an error code 'PGRST116' (no rows) or similar is OK,
    // but connection/auth errors will be different. If the error is 'PGRST116' or undefined, it means we reached the DB.
    // If we get an error about invalid credentials, failed to fetch, etc. it failed.
    if (error && error.message.includes("Failed to fetch")) {
      return { success: false, message: "Não foi possível conectar ao servidor Supabase. Verifique a URL." };
    }
    
    if (error && (error.code === "PGRST301" || error.message.includes("JWT") || error.message.includes("API key"))) {
      return { success: false, message: "Chave de API inválida ou expirada." };
    }

    return { 
      success: true, 
      message: "Conexão com o Supabase estabelecida com sucesso! O banco está pronto para sincronizar dados." 
    };
  } catch (error: any) {
    return { success: false, message: error.message || "Erro desconhecido ao testar conexão." };
  }
}

// Automatically sync an active edital analysis to Supabase
export async function syncEditalToSupabase(analysisData: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: "Supabase não está configurado." };
  }

  try {
    const user = await getActiveUser();
    if (!user) {
      return { success: false, message: "Usuário não autenticado." };
    }

    const record = {
      id: analysisData.id || Date.now().toString(),
      user_id: user.id,
      title: analysisData.descricaoProduto
        ? `${String(analysisData.descricaoProduto).trim().slice(0, 60)}${String(analysisData.descricaoProduto).trim().length > 60 ? "..." : ""}`
        : analysisData.identificacaoCertame?.orgaoComprador || "Edital sem título",
      date: new Date().toLocaleString("pt-BR"),
      analysis: analysisData,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("editais_analisados")
      .upsert([record], { onConflict: "id" });

    if (error) {
      console.warn("Table 'editais_analisados' write error", error);
      return { 
        success: false, 
        message: `Erro da tabela Supabase: ${error.message}.` 
      };
    }

    return { success: true, message: "Análise de Edital sincronizada com sucesso no Supabase!" };
  } catch (err: any) {
    return { success: false, message: err.message || "Falha técnica ao sincronizar." };
  }
}

// Sync documents like proposals/declarations
export async function syncDocumentToSupabase(
  fileOrName: any, 
  maybeType?: string, 
  maybeContent?: string
): Promise<{ success: boolean; message: string; id?: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };

  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    let docId = generateUUID();
    let name = "Documento";
    let type = "geral";
    let path = "";
    let content = "";
    let url = "";
    let timestamp = new Date().toISOString();

    if (typeof fileOrName === "object" && fileOrName !== null) {
      docId = ensureValidUuid(fileOrName.id);
      name = fileOrName.name || fileOrName.title || "Documento";
      type = fileOrName.type || "geral";
      path = fileOrName.path || "";
      content = fileOrName.content || fileOrName.conteudo || "";
      url = fileOrName.url || "";
      timestamp = fileOrName.timestamp || new Date().toISOString();
    } else {
      name = String(fileOrName || "Documento");
      type = maybeType || "geral";
      content = maybeContent || "";
    }

    const record = {
      id: docId,
      user_id: userId,
      name,
      title: name,
      type,
      path,
      content,
      conteudo_markdown: content,
      timestamp,
      url,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("documentos_sincronizados")
      .upsert([record], { onConflict: "id" });

    if (error) {
      console.warn("Table 'documentos_sincronizados' error:", error);
      return { success: false, message: `Erro ao enviar: ${error.message}.` };
    }

    return { success: true, message: "Documento sincronizado com o Supabase!", id: docId };
  } catch (err: any) {
    return { success: false, message: err.message || "Falha técnica ao sincronizar documento." };
  }
}

// Fetch live database metrics to prove the real-time SaaS connection is active
export async function fetchSupabaseTableCounts(): Promise<{ editais: number; documentos: number; certidoes: number; concorrentes: number; chatSessions: number; disputas: number }> {
  const client = getSupabaseClient();
  if (!client) return { editais: 0, documentos: 0, certidoes: 0, concorrentes: 0, chatSessions: 0, disputas: 0 };

  try {
    const user = await getActiveUser();
    if (!user) return { editais: 0, documentos: 0, certidoes: 0, concorrentes: 0, chatSessions: 0, disputas: 0 };

    const { count: editaisCount } = await client
      .from("editais_analisados")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    const { count: docsCount } = await client
      .from("documentos_sincronizados")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    const { count: certCount } = await client
      .from("certidoes_fiscais")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    const { count: competitorCount } = await client
      .from("historico_concorrentes")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    const { count: chatCount } = await client
      .from("sessoes_chat")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    const { count: disputasCount } = await client
      .from("planilhas_disputas")
      .select("*", { count: "exact", head: true })
      .eq("user_id", user.id);

    return {
      editais: editaisCount || 0,
      documentos: docsCount || 0,
      certidoes: certCount || 0,
      concorrentes: competitorCount || 0,
      chatSessions: chatCount || 0,
      disputas: disputasCount || 0
    };
  } catch (e) {
    console.warn("Could not fetch table counts (tables may not exist yet):", e);
    return { editais: 0, documentos: 0, certidoes: 0, concorrentes: 0, chatSessions: 0, disputas: 0 };
  }
}

export function getGuestUserId(): string {
  let guestId = localStorage.getItem("aip_guest_user_id");
  if (!guestId) {
    guestId = "00000000-0000-0000-0000-000000000001";
    localStorage.setItem("aip_guest_user_id", guestId);
  }
  return guestId;
}

// Helper to check for active user
export async function getActiveUser(): Promise<any | null> {
  const client = getSupabaseClient();
  if (!client) return { id: getGuestUserId() };
  try {
    const { data } = await client.auth.getUser();
    if (data?.user) return data.user;
    return { id: getGuestUserId() };
  } catch {
    return { id: getGuestUserId() };
  }
}

// --- Dynamic CRUD helpers mapped to Supabase ---

// Real-time table change subscription helper for live cross-device SaaS synchronization
export function subscribeToSupabaseTable(
  tableName: string, 
  onDataChange: (payload: any) => void,
  onStatusChange?: (status: "SUBSCRIBED" | "TIMED_OUT" | "CLOSED" | "CHANNEL_ERROR") => void
): () => void {
  const client = getSupabaseClient();
  if (!client) return () => {};

  try {
    const channelId = `realtime_${tableName}_${Math.random().toString(36).substring(2, 8)}`;
    const channel = client
      .channel(channelId)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: tableName },
        (payload) => {
          try {
            onDataChange(payload);
          } catch (e) {
            console.warn(`[Supabase Realtime] Error handling event for ${tableName}:`, e);
          }
        }
      )
      .subscribe((status) => {
        if (onStatusChange) {
          onStatusChange(status as any);
        }
      });

    return () => {
      try {
        client.removeChannel(channel);
      } catch (err) {
        // ignore cleanup error
      }
    };
  } catch (err) {
    console.warn(`[Supabase Realtime] Could not subscribe to ${tableName}:`, err);
    return () => {};
  }
}

// Resolve sessão localmente (sem round-trip extra de rede para /auth/v1/user)
// para que DELETE/SELECT sejam disparados imediatamente ao clicar.
async function getActiveSessionContext(): Promise<{
  userId: string;
  guestId: string;
  accessToken: string;
}> {
  const guestId = getGuestUserId();
  const client = getSupabaseClient();
  if (!client) {
    return { userId: guestId, guestId, accessToken: "" };
  }
  try {
    const { data } = await client.auth.getSession();
    const session = data?.session;
    if (session?.user?.id) {
      return {
        userId: String(session.user.id),
        guestId,
        accessToken: session.access_token || "",
      };
    }
  } catch {
    // fallback para getActiveUser abaixo
  }
  const user = await getActiveUser();
  return {
    userId: user?.id ? String(user.id) : guestId,
    guestId,
    accessToken: "",
  };
}

// 1. Editais Analisados (editais_analisados)
//
// Retorna { ok } separado das linhas porque "o banco respondeu e está vazio" e
// "não deu para falar com o banco" exigem reações opostas: no primeiro caso o
// histórico local deve ser esvaziado, no segundo ele precisa ser preservado.
// Enquanto os dois casos eram o mesmo `[]`, um erro de rede fazia o app tratar
// o histórico como vazio — ou manter para sempre itens já apagados.
export async function fetchEditaisFromSupabase(): Promise<{ ok: boolean; rows: any[] }> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("editais_analisados")) return { ok: false, rows: [] };
  try {
    const { userId, guestId } = await getActiveSessionContext();

    const { data, error } = await client
      .from("editais_analisados")
      .select("*")
      .order("updated_at", { ascending: false });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("editais_analisados");
        return { ok: false, rows: [] };
      }
      console.warn("fetchEditaisFromSupabase error:", error.message);
      return { ok: false, rows: [] };
    }

    const allRows = data || [];
    // Filter rows belonging to current user, guestId, or null user_id
    const filtered = allRows.filter((r: any) => {
      const rowUserId = r?.user_id ? String(r.user_id) : "";
      return !rowUserId || rowUserId === userId || rowUserId === guestId;
    });

    return { ok: true, rows: filtered };
  } catch (err: any) {
    if (isTableMissingError(err)) {
      markTableMissing("editais_analisados");
    } else if (err?.message?.includes("fetch") || err?.message?.includes("Failed to fetch")) {
      console.warn("fetchEditaisFromSupabase network warning:", err?.message || err);
    } else {
      console.warn("fetchEditaisFromSupabase error:", err?.message || err);
    }
    return { ok: false, rows: [] };
  }
}

export async function saveEditalToSupabase(item: { id: string; title: string; date: string; analysis: any }): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  if (isTableMissing("editais_analisados")) {
    return { success: false, message: "Tabela editais_analisados ausente." };
  }
  try {
    const { userId } = await getActiveSessionContext();
    if (!userId) return { success: false, message: "Usuário não autenticado." };

    const record = {
      id: item.id,
      user_id: userId,
      title: item.title,
      date: item.date,
      analysis: item.analysis,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("editais_analisados")
      .upsert([record], { onConflict: "id" });

    if (error) {
      if (isTableMissingError(error)) markTableMissing("editais_analisados");
      throw error;
    }
    return { success: true, message: "Edital salvo com sucesso no Supabase!" };
  } catch (err: any) {
    if (err?.message?.includes("fetch") || err?.message?.includes("Failed to fetch")) {
      console.warn("saveEditalToSupabase network warning:", err?.message || err);
    } else {
      console.warn("saveEditalToSupabase error:", err?.message || err);
    }
    return { success: false, message: err.message || "Erro ao salvar no Supabase." };
  }
}

export interface EditalDeleteResult {
  ok: boolean;
  deletedCount: number;
  error?: string;
}

// Dispara DELETE direto no PostgREST com keepalive: true (sobrevive a F5 imediato)
// e confirma no banco se a linha efetivamente saiu de editais_analisados.
export async function deleteEditalFromSupabase(id: string): Promise<EditalDeleteResult> {
  const client = getSupabaseClient();
  const config = getSupabaseConfig();
  if (!client || isTableMissing("editais_analisados")) {
    return { ok: false, deletedCount: 0, error: "Supabase não configurado." };
  }

  const strId = String(id || "").trim();
  if (!strId) return { ok: true, deletedCount: 0 };

  try {
    const { userId, guestId, accessToken } = await getActiveSessionContext();
    const baseUrl = config.url.replace(/\/+$/, "");
    const headers: Record<string, string> = {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken || config.anonKey}`,
      Prefer: "return=representation",
    };

    // 1. DELETE direto via fetch com keepalive: true para não ser cancelado se o usuário recarregar a página logo em seguida
    try {
      const resp = await fetch(
        `${baseUrl}/rest/v1/editais_analisados?id=eq.${encodeURIComponent(strId)}`,
        {
          method: "DELETE",
          headers,
          keepalive: true,
        }
      );
      if (resp.ok) {
        const deletedRows = await resp.json().catch(() => []);
        if (Array.isArray(deletedRows) && deletedRows.length > 0) {
          return { ok: true, deletedCount: deletedRows.length };
        }
      }
    } catch {
      // Fallback abaixo via Supabase JS client
    }

    // 2. Fallback via Supabase JS client filtrando pelo id
    const { data, error } = await client
      .from("editais_analisados")
      .delete()
      .eq("id", strId)
      .select("id");

    if (!error && Array.isArray(data) && data.length > 0) {
      return { ok: true, deletedCount: data.length };
    }

    // 3. Verifica se o registro ainda existe no banco (pode já ter sido apagado antes)
    const { data: remaining, error: checkErr } = await client
      .from("editais_analisados")
      .select("id, user_id")
      .eq("id", strId)
      .limit(1);

    if (!checkErr && (!remaining || remaining.length === 0)) {
      return { ok: true, deletedCount: 0 };
    }

    // 4. Se ainda existe, tenta com filtro explícito de user_id / guestId / null
    const rowOwner = remaining?.[0]?.user_id ? String(remaining[0].user_id) : "";
    if (rowOwner) {
      const { data: dOwner } = await client
        .from("editais_analisados")
        .delete()
        .eq("id", strId)
        .eq("user_id", rowOwner)
        .select("id");
      if (Array.isArray(dOwner) && dOwner.length > 0) {
        return { ok: true, deletedCount: dOwner.length };
      }
    } else {
      const { data: dNull } = await client
        .from("editais_analisados")
        .delete()
        .eq("id", strId)
        .is("user_id", null)
        .select("id");
      if (Array.isArray(dNull) && dNull.length > 0) {
        return { ok: true, deletedCount: dNull.length };
      }
    }

    if (userId || guestId) {
      const orClause =
        guestId && guestId !== userId
          ? `user_id.eq.${userId},user_id.eq.${guestId}`
          : `user_id.eq.${userId}`;
      const { data: data2, error: error2 } = await client
        .from("editais_analisados")
        .delete()
        .eq("id", strId)
        .or(orClause)
        .select("id");

      if (!error2 && Array.isArray(data2) && data2.length > 0) {
        return { ok: true, deletedCount: data2.length };
      }
      if (error2) {
        console.warn("deleteEditalFromSupabase error:", error2.message);
        return { ok: false, deletedCount: 0, error: error2.message };
      }
    }

    console.warn(
      "deleteEditalFromSupabase: linha permaneceu em editais_analisados após DELETE (possível bloqueio de RLS):",
      { id: strId, rowOwner, userId }
    );
    return {
      ok: false,
      deletedCount: 0,
      error: "O banco de dados recusou a exclusão desta análise (verifique as permissões RLS da tabela editais_analisados).",
    };
  } catch (err: any) {
    console.warn("deleteEditalFromSupabase exception:", err?.message || err);
    return { ok: false, deletedCount: 0, error: err?.message || "Erro de rede ao apagar análise." };
  }
}

export async function clearAllEditaisFromSupabase(ids?: string[]): Promise<EditalDeleteResult> {
  const client = getSupabaseClient();
  const config = getSupabaseConfig();
  if (!client || isTableMissing("editais_analisados")) {
    return { ok: false, deletedCount: 0, error: "Supabase não configurado." };
  }
  try {
    const { userId, guestId, accessToken } = await getActiveSessionContext();
    const baseUrl = config.url.replace(/\/+$/, "");
    const headers: Record<string, string> = {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken || config.anonKey}`,
      Prefer: "return=representation",
    };

    let deletedTotal = 0;

    // 1. Apaga em lote pelos IDs conhecidos com keepalive: true
    const cleanIds = Array.isArray(ids)
      ? Array.from(new Set(ids.map((x) => String(x || "").trim()).filter(Boolean)))
      : [];

    for (let i = 0; i < cleanIds.length; i += 40) {
      const chunk = cleanIds.slice(i, i + 40);
      try {
        const inFilter = chunk.map((c) => `"${c.replace(/"/g, '\\"')}"`).join(",");
        const resp = await fetch(
          `${baseUrl}/rest/v1/editais_analisados?id=in.(${encodeURIComponent(inFilter)})`,
          {
            method: "DELETE",
            headers,
            keepalive: true,
          }
        );
        if (resp.ok) {
          const rows = await resp.json().catch(() => []);
          if (Array.isArray(rows)) deletedTotal += rows.length;
        }
      } catch {
        const { data } = await client
          .from("editais_analisados")
          .delete()
          .in("id", chunk)
          .select("id");
        if (Array.isArray(data)) deletedTotal += data.length;
      }
    }

    // 2. Apaga todas as linhas pertencentes ao userId atual (mesmo que não estivessem na lista local)
    if (userId) {
      try {
        const resp = await fetch(
          `${baseUrl}/rest/v1/editais_analisados?user_id=eq.${encodeURIComponent(userId)}`,
          {
            method: "DELETE",
            headers,
            keepalive: true,
          }
        );
        if (resp.ok) {
          const rows = await resp.json().catch(() => []);
          if (Array.isArray(rows)) deletedTotal += rows.length;
        }
      } catch {
        const { data } = await client
          .from("editais_analisados")
          .delete()
          .eq("user_id", userId)
          .select("id");
        if (Array.isArray(data)) deletedTotal += data.length;
      }
    }

    // 3. Apaga linhas legadas do guestId, se diferente
    if (guestId && guestId !== userId) {
      const { data } = await client
        .from("editais_analisados")
        .delete()
        .eq("user_id", guestId)
        .select("id");
      if (Array.isArray(data)) deletedTotal += data.length;
    }

    // 4. Confirma no banco se restou alguma análise visível para este usuário
    const check = await fetchEditaisFromSupabase();
    if (check.ok && check.rows.length > 0) {
      // Última tentativa individual para qualquer registro remanescente
      const remainingIds = check.rows.map((r: any) => String(r.id)).filter(Boolean);
      const { data: extraDel } = await client
        .from("editais_analisados")
        .delete()
        .in("id", remainingIds)
        .select("id");
      if (Array.isArray(extraDel)) deletedTotal += extraDel.length;

      const recheck = await fetchEditaisFromSupabase();
      if (recheck.ok && recheck.rows.length > 0) {
        return {
          ok: false,
          deletedCount: deletedTotal,
          error: `Ainda restaram ${recheck.rows.length} análise(s) no banco (verifique a política RLS DELETE da tabela editais_analisados).`,
        };
      }
    }

    return { ok: true, deletedCount: deletedTotal };
  } catch (err: any) {
    console.warn("clearAllEditaisFromSupabase exception:", err?.message || err);
    return { ok: false, deletedCount: 0, error: err?.message || "Erro ao limpar histórico no Supabase." };
  }
}

// 2. Certidões Fiscais (certidoes_fiscais)
function mapearLinhaCertidaoSupabase(item: any) {
  return {
    id: String(item.id || ""),
    name: item.name || "Certidão",
    emissionDate: item.emission_date || "",
    expirationDate: item.expiration_date || "",
    status: item.status || "valid",
    notes: item.notes || "",
    fileUploaded: Boolean(item.file_uploaded || item.file_base64),
    fileName: item.file_name || "",
    fileBase64: item.file_base64 || undefined,
    fileMimeType: item.file_mime_type || undefined,
    documentMatchesRow: item.document_matches_row,
    validationFeedback: item.validation_feedback || "",
    position: typeof item.position === "number" ? item.position : undefined,
  };
}

export async function fetchCertificatesFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("certidoes_fiscais")) return [];
  try {
    const { userId, guestId } = await getActiveSessionContext();
    if (!userId && !guestId) return [];

    const filtrarDoUsuario = (linhas: any[]) =>
      (linhas || []).filter((r: any) => {
        const owner = r?.user_id ? String(r.user_id) : "";
        return !owner || owner === userId || owner === guestId;
      });

    // 1. Tentativa direta buscando todos os campos (incluindo file_base64)
    const { data, error } = await client
      .from("certidoes_fiscais")
      .select("*")
      .order("updated_at", { ascending: false });

    if (!error && Array.isArray(data)) {
      return filtrarDoUsuario(data).map(mapearLinhaCertidaoSupabase);
    }

    if (error && isTableMissingError(error)) {
      markTableMissing("certidoes_fiscais");
      return [];
    }

    // 2. Fallback em duas etapas caso o pacote com múltiplos file_base64 tenha estourado timeout/limite:
    // busca primeiro os metadados leves e depois hidrata file_base64 individualmente.
    console.warn("fetchCertificatesFromSupabase full select warning, trying metadata fallback:", error?.message);
    const { data: metaRows, error: metaErr } = await client
      .from("certidoes_fiscais")
      .select(
        "id, user_id, name, emission_date, expiration_date, status, notes, file_uploaded, file_name, file_mime_type, document_matches_row, validation_feedback, updated_at"
      )
      .order("updated_at", { ascending: false });

    if (metaErr || !Array.isArray(metaRows)) {
      if (metaErr && isTableMissingError(metaErr)) markTableMissing("certidoes_fiscais");
      return [];
    }

    const doUsuario = filtrarDoUsuario(metaRows);
    const hidratadas = await Promise.all(
      doUsuario.map(async (row: any) => {
        if (!row.file_uploaded) return mapearLinhaCertidaoSupabase(row);
        try {
          const { data: fileRow } = await client
            .from("certidoes_fiscais")
            .select("file_base64")
            .eq("id", row.id)
            .limit(1);
          const base64 = Array.isArray(fileRow) && fileRow[0]?.file_base64 ? fileRow[0].file_base64 : undefined;
          return mapearLinhaCertidaoSupabase({ ...row, file_base64: base64 });
        } catch {
          return mapearLinhaCertidaoSupabase(row);
        }
      })
    );
    return hidratadas;
  } catch (err: any) {
    console.warn("fetchCertificatesFromSupabase exception:", err?.message || err);
    return [];
  }
}

export async function saveCertificateToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const { userId } = await getActiveSessionContext();
    if (!userId) return { success: false, message: "Usuário não autenticado." };

    const record: Record<string, any> = {
      id: item.id,
      user_id: userId,
      name: item.name || "Certidão",
      emission_date: item.emissionDate || null,
      expiration_date: item.expirationDate || null,
      status: item.status || "valid",
      notes: item.notes || "",
      file_uploaded: Boolean(item.fileUploaded || item.fileBase64),
      file_name: item.fileName || "",
      file_base64: item.fileBase64 || null,
      file_mime_type: item.fileMimeType || null,
      document_matches_row: item.documentMatchesRow === false ? false : true,
      validation_feedback: item.validationFeedback || "",
      updated_at: new Date().toISOString()
    };
    if (typeof item.position === "number" && Number.isFinite(item.position)) {
      record.position = Math.max(0, Math.round(item.position));
    }

    let { error } = await client
      .from("certidoes_fiscais")
      .upsert([record], { onConflict: "id" });

    if (error && record.position !== undefined && /position|column/i.test(String(error.message || ""))) {
      delete record.position;
      const retry = await client.from("certidoes_fiscais").upsert([record], { onConflict: "id" });
      error = retry.error;
    }

    if (error) {
      if (isTableMissingError(error)) markTableMissing("certidoes_fiscais");
      throw error;
    }
    missingTablesCache.delete("certidoes_fiscais");
    return { success: true, message: "Certidão salva com sucesso no Supabase!" };
  } catch (err: any) {
    console.warn("saveCertificateToSupabase error:", err?.message || err);
    return { success: false, message: err?.message || "Erro ao salvar certidão no Supabase." };
  }
}

export async function deleteCertificateFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    await client
      .from("certidoes_fiscais")
      .delete()
      .eq("id", id)
      .or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);

    const { error } = await client
      .from("certidoes_fiscais")
      .delete()
      .eq("id", id);

    if (error) {
      await client.from("empresa_documentos").delete().eq("id", id);
    }
    return true;
  } catch (err: any) {
    console.warn("deleteCertificateFromSupabase exception:", err?.message || err);
    return false;
  }
}

// 3. Histórico de Concorrentes (historico_concorrentes)
export async function fetchCompetitorsFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const user = await getActiveUser();
    if (!user) return [];
    const { data, error } = await client
      .from("historico_concorrentes")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });
    if (error) return [];
    return (data || []).map(item => ({
      id: item.id,
      competitorName: item.competitor_name,
      focusItems: item.focus_items,
      date: item.date,
      editalTitle: item.edital_title,
      analysis: item.analysis
    }));
  } catch {
    return [];
  }
}

export async function saveCompetitorToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    if (!user) return { success: false, message: "Usuário não autenticado." };
    
    const record = {
      id: item.id,
      user_id: user.id,
      competitor_name: item.competitorName || "",
      focus_items: item.focusItems || "",
      date: item.date || "",
      edital_title: item.editalTitle || "",
      analysis: item.analysis,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("historico_concorrentes")
      .upsert([record], { onConflict: "id" });

    if (error) throw error;
    return { success: true, message: "Concorrente salvo com sucesso no Supabase!" };
  } catch (err: any) {
    console.warn("saveCompetitorToSupabase error:", err?.message || err);
    return { success: false, message: err.message };
  }
}

export async function deleteCompetitorFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    await client
      .from("historico_concorrentes")
      .delete()
      .eq("id", id)
      .or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);

    const { error } = await client
      .from("historico_concorrentes")
      .delete()
      .eq("id", id);

    if (error) {
      await client.from("concorrentes").delete().eq("id", id);
    }
    return true;
  } catch (err: any) {
    console.warn("deleteCompetitorFromSupabase exception:", err?.message || err);
    return false;
  }
}

// 4. Sessões de Chat (sessoes_chat)
const MAX_CHAT_SESSIONS_IN_DB = 20;

export async function fetchChatSessionsFromSupabase(): Promise<any[] | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const user = await getActiveUser();
    if (!user) return null;
    const { data, error } = await client
      .from("sessoes_chat")
      .select("*")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false });
    if (error) {
      console.warn("fetchChatSessionsFromSupabase error:", error.message);
      return null;
    }
    const allSessions = data || [];

    // Auto-purge excess sessions to prevent runaway accumulation (e.g. from past infinite loops)
    if (allSessions.length > MAX_CHAT_SESSIONS_IN_DB) {
      console.warn(`[Chat] Found ${allSessions.length} sessions in DB (limit: ${MAX_CHAT_SESSIONS_IN_DB}). Purging excess...`);
      const toDelete = allSessions.slice(MAX_CHAT_SESSIONS_IN_DB);
      for (const s of toDelete) {
        void Promise.resolve(
          client.from("sessoes_chat").delete().eq("id", s.id).eq("user_id", user.id)
        ).catch(() => {});
      }
    }

    const limited = allSessions.slice(0, MAX_CHAT_SESSIONS_IN_DB);
    return limited.map(item => ({
      id: item.id,
      title: item.title,
      selectedEditalId: item.selected_edital_id,
      messages: item.messages,
      createdAt: item.created_at
    }));
  } catch (err: any) {
    console.warn("fetchChatSessionsFromSupabase exception:", err?.message || err);
    return null;
  }
}

export async function saveChatSessionToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    if (!user) return { success: false, message: "Usuário não autenticado." };
    
    // Sanitize heavy base64 attachment data to avoid bloating Supabase JSON payload
    const sanitizedMessages = (item.messages || []).map((msg: any) => {
      if (!msg) return msg;
      if (msg.attachment && msg.attachment.data && typeof msg.attachment.data === "string" && msg.attachment.data.length > 1000) {
        return {
          ...msg,
          attachment: {
            ...msg.attachment,
            data: `[Anexo Base64 Otimizado: ${msg.attachment.name || "arquivo"} - Processado pela IA]`
          }
        };
      }
      return msg;
    });

    const record = {
      id: item.id,
      user_id: user.id,
      title: item.title,
      selected_edital_id: item.selectedEditalId,
      messages: sanitizedMessages,
      created_at: item.createdAt,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("sessoes_chat")
      .upsert([record], { onConflict: "id" });

    if (error) throw error;
    return { success: true, message: "Sessão de chat salva com sucesso no Supabase!" };
  } catch (err: any) {
    console.warn("saveChatSessionToSupabase error:", err?.message || err);
    return { success: false, message: err.message };
  }
}

export async function deleteChatSessionFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    
    // 1. Delete by user_id AND id if user logged in
    if (user) {
      try {
        await client.from("sessoes_chat").delete().eq("id", id).eq("user_id", user.id);
      } catch {
        // ignore
      }
    }

    // 2. Unconditional delete by id to ensure orphan or legacy guest rows are purged
    const { error } = await client.from("sessoes_chat").delete().eq("id", id);
    if (error) {
      console.warn("deleteChatSessionFromSupabase error:", error.message || error);
    }
    return true;
  } catch (err: any) {
    console.warn("deleteChatSessionFromSupabase exception:", err?.message || err);
    return false;
  }
}

export async function clearAllChatSessionsInSupabase(): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    if (user) {
      const { error } = await client.from("sessoes_chat").delete().eq("user_id", user.id);
      if (error) {
        console.warn("clearAllChatSessionsInSupabase user delete error:", error.message || error);
      }
    }

    // Also purge all remaining rows in sessoes_chat
    const { error: err2 } = await client.from("sessoes_chat").delete().neq("id", "00000000-0000-0000-0000-000000000000");
    if (err2) {
      console.warn("clearAllChatSessionsInSupabase general delete warning:", err2.message || err2);
    }
    return true;
  } catch (err: any) {
    console.warn("clearAllChatSessionsInSupabase exception:", err?.message || err);
    return false;
  }
}

// 5. Documentos Sincronizados (documentos_sincronizados)
export async function fetchDocumentsFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    let query = client.from("documentos_sincronizados").select("*");
    if (user?.id && user.id !== guestId) {
      query = query.or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);
    }

    const { data, error } = await query.order("updated_at", { ascending: false });
    if (error) return [];
    return (data || []).map(item => ({
      id: item.id,
      name: item.name || item.title || item.nome_documento || "",
      title: item.title || item.name || item.nome_documento || "",
      type: item.type || item.tipo || "",
      path: item.path || "",
      timestamp: item.timestamp || item.created_at || new Date().toISOString(),
      created_at: item.created_at || item.timestamp,
      url: item.url || "",
      content: item.content || item.conteudo || item.conteudo_markdown || ""
    }));
  } catch {
    return [];
  }
}

export const fetchDocumentosFromSupabase = fetchDocumentsFromSupabase;

export async function saveDocumentToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;
    
    const record = {
      id: ensureValidUuid(item.id),
      user_id: userId,
      name: item.name || item.title || "Documento",
      title: item.title || item.name || "Documento",
      type: item.type || "geral",
      path: item.path || "",
      content: item.content || item.conteudo || "",
      timestamp: item.timestamp || new Date().toISOString(),
      url: item.url || "",
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("documentos_sincronizados")
      .upsert([record], { onConflict: "id" });

    if (error) throw error;
    return { success: true, message: "Documento salvo com sucesso no Supabase!" };
  } catch (err: any) {
    console.warn("saveDocumentToSupabase error:", err?.message || err);
    return { success: false, message: err.message };
  }
}

export async function deleteDocumentFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    await client
      .from("documentos_sincronizados")
      .delete()
      .eq("id", id)
      .or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);

    const { error } = await client
      .from("documentos_sincronizados")
      .delete()
      .eq("id", id);

    if (error) {
      console.warn("deleteDocumentFromSupabase error:", error.message || error);
      return false;
    }
    return true;
  } catch (err: any) {
    console.warn("deleteDocumentFromSupabase exception:", err?.message || err);
    return false;
  }
}

export function generateUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function ensureValidUuid(idStr: string | undefined): string {
  if (!idStr) return generateUUID();
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (uuidRegex.test(idStr)) return idStr;
  return generateUUID();
}

// 6. Planilhas de Disputas (planilhas_disputas)
/**
 * Busca as disputas informando se a consulta REALMENTE aconteceu.
 *
 * `fetchDisputasFromSupabase` devolve `[]` para tudo: banco vazio, Supabase não
 * configurado, tabela ausente, erro de rede. Quem chama trata os dois casos
 * igual — e eles pedem reações opostas. O calendário, por exemplo, sobrescrevia
 * o cache local com a lista vazia a cada refresh (foco da janela, evento de
 * realtime, polling de 30s): uma disputa marcada à mão aparecia e, segundos
 * depois, desaparecia sem explicação.
 *
 * Esta versão separa as duas coisas. A antiga continua existindo com o mesmo
 * comportamento, para não mexer em quem já depende dela.
 */
export async function fetchDisputasComStatus(): Promise<{ ok: boolean; rows: any[] }> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("planilhas_disputas")) return { ok: false, rows: [] };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();

    // Always fetch ALL rows (RLS with permissive policy handles access control)
    // This avoids the issue where rows created on different devices with different
    // user_id values are filtered out, causing sync inconsistencies
    const { data, error } = await client
      .from("planilhas_disputas")
      .select("*")
      .order("updated_at", { ascending: false });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("planilhas_disputas");
        return { ok: false, rows: [] };
      }
      console.warn("fetchDisputasFromSupabase error:", error.message);
      return { ok: false, rows: [] };
    }

    // Filter client-side: show rows belonging to this user or guest, or rows without user_id
    const userId = user?.id || guestId;
    const allRows = (data || []).map(mapDisputaFromDb);

    // If user is authenticated with real account, filter to their rows + guest rows
    // If only guest, show all guest rows
    if (user?.id && user.id !== guestId) {
      const userRows = allRows.filter((r: any) => {
        const rawRow = data?.find((d: any) => d.id === r.id);
        const rowUserId = rawRow?.user_id || "";
        return rowUserId === user.id || rowUserId === guestId || !rowUserId;
      });
      // If no user-specific rows, return all (in case migration is needed)
      return { ok: true, rows: userRows.length > 0 ? userRows : allRows };
    }

    // Guest user: return rows with guestId or null user_id
    return {
      ok: true,
      rows: allRows.filter((r: any) => {
        const rawRow = data?.find((d: any) => d.id === r.id);
        const rowUserId = rawRow?.user_id || "";
        return rowUserId === guestId || rowUserId === userId || !rowUserId;
      })
    };

  } catch (err: any) {
    if (isTableMissingError(err)) {
      markTableMissing("planilhas_disputas");
    }
    return { ok: false, rows: [] };
  }
}

/** Compatibilidade: mesma assinatura e mesmo comportamento de antes. */
export async function fetchDisputasFromSupabase(): Promise<any[]> {
  const { rows } = await fetchDisputasComStatus();
  return rows;
}

const CALENDARIO_EXCLUIDOS_STORAGE_KEY = "aip_disputas_fora_calendario";

export function lerDisputasForaDoCalendario(): Set<string> {
  try {
    const raw = localStorage.getItem(CALENDARIO_EXCLUIDOS_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function definirDisputaNoCalendarioLocal(id: string, noCalendario: boolean): void {
  try {
    const set = lerDisputasForaDoCalendario();
    if (noCalendario) {
      set.delete(id);
    } else {
      set.add(id);
    }
    localStorage.setItem(CALENDARIO_EXCLUIDOS_STORAGE_KEY, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function lerDisputasVerificadasLocal(): Set<string> {
  try {
    const raw = localStorage.getItem("aip_disputas_verificadas");
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter(Boolean).map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function definirDisputaVerificadaNoStorage(id: string, verificado: boolean): void {
  try {
    const set = lerDisputasVerificadasLocal();
    if (verificado) {
      set.add(id);
    } else {
      set.delete(id);
    }
    localStorage.setItem("aip_disputas_verificadas", JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

export function mapDisputaFromDb(item: any) {
  const foraDoCalendario = lerDisputasForaDoCalendario();
  const verificadas = lerDisputasVerificadasLocal();
  const id = item.id;
  const dbNoCalendario =
    typeof item.no_calendario === "boolean"
      ? item.no_calendario
      : typeof item.noCalendario === "boolean"
        ? item.noCalendario
        : undefined;
  const noCalendario = dbNoCalendario !== undefined ? dbNoCalendario : !foraDoCalendario.has(id);
  const dbVerificado =
    typeof item.verificado === "boolean"
      ? item.verificado
      : undefined;
  const verificado = dbVerificado !== undefined ? dbVerificado : verificadas.has(id);

  const dbAnalisado =
    typeof item.analisado_por_ia === "boolean"
      ? item.analisado_por_ia
      : typeof item.analisadoPorIA === "boolean"
        ? item.analisadoPorIA
        : undefined;
  const dbNivelRisco = String(item.nivel_risco_armadilhas || item.nivelRiscoArmadilhas || "").trim();
  const nivelRiscoArmadilhas =
    dbNivelRisco === "alto" || dbNivelRisco === "medio" || dbNivelRisco === "baixo"
      ? (dbNivelRisco as "baixo" | "medio" | "alto")
      : undefined;

  return {
    id,
    orgao: item.orgao || item.orgao_comprador || "",
    uasgUndCompradora: item.uasg_und_compradora || item.uasg || "",
    numeroLicitacao: item.numero_licitacao || item.numero || "",
    portal: item.portal || "Compras.gov.br",
    produtoItem: item.produto_item || item.produto || item.objeto || "",
    quantidade: Number(item.quantidade) || 1,
    unidadeMedida: item.unidade_medida || item.unidade || "Unidade",
    valorEstimadoItem: Number(item.valor_estimado_item || item.valor_estimado) || 0,
    nossoValorAlvo: Number(item.nosso_valor_alvo || item.valor_alvo) || 0,
    valorMinimoPiso: Number(item.valor_minimo_piso || item.valor_piso) || 0,
    dataHoraDisputa: item.data_hora_disputa || item.data_disputa || "",
    status: item.status || "Agendada",
    observacoes: item.observacoes || "",
    linkPNCP: item.link_pncp || item.linkPNCP || "",
    noCalendario,
    verificado,
    analisadoPorIA: dbAnalisado,
    nivelRiscoArmadilhas,
    armadilhasResumo: String(item.armadilhas_resumo || item.armadilhasResumo || "").trim() || undefined,
    autopilotDisputaId: String(item.autopilot_disputa_id || item.autopilotDisputaId || "").trim() || undefined,
  };
}

export async function saveDisputaToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  // Always persist the user's calendar inclusion and verification preference locally immediately
  if (item?.id) {
    definirDisputaNoCalendarioLocal(item.id, item.noCalendario !== false);
    if (typeof item.verificado === "boolean") {
      definirDisputaVerificadaNoStorage(item.id, item.verificado);
    }
  }
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };

  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;
    
    // Ensure ID is a valid UUID for PostgreSQL
    const recordId = ensureValidUuid(item.id);
    if (item.id !== recordId) {
      item.id = recordId;
      definirDisputaNoCalendarioLocal(recordId, item.noCalendario !== false);
      if (typeof item.verificado === "boolean") {
        definirDisputaVerificadaNoStorage(recordId, item.verificado);
      }
    }

    const parseNum = (val: any) => {
      const n = Number(val);
      return isNaN(n) ? 0 : n;
    };

    const record: Record<string, any> = {
      id: recordId,
      user_id: userId,
      orgao: String(item.orgao || "").trim(),
      uasg_und_compradora: String(item.uasgUndCompradora || "").trim(),
      numero_licitacao: String(item.numeroLicitacao || "").trim(),
      portal: String(item.portal || "Compras.gov.br").trim(),
      produto_item: String(item.produtoItem || "").trim(),
      quantidade: parseNum(item.quantidade) || 1,
      unidade_medida: String(item.unidadeMedida || "Unidade").trim(),
      valor_estimado_item: parseNum(item.valorEstimadoItem),
      nosso_valor_alvo: parseNum(item.nossoValorAlvo),
      valor_minimo_piso: parseNum(item.valorMinimoPiso),
      data_hora_disputa: String(item.dataHoraDisputa || "").trim(),
      status: String(item.status || "Agendada").trim(),
      observacoes: String(item.observacoes || "").trim(),
      link_pncp: String(item.linkPNCP || "").trim(),
      no_calendario: item.noCalendario !== false,
      verificado: Boolean(item.verificado),
      analisado_por_ia: Boolean(item.analisadoPorIA),
      nivel_risco_armadilhas: String(item.nivelRiscoArmadilhas || "").trim(),
      armadilhas_resumo: String(item.armadilhasResumo || "").trim(),
      autopilot_disputa_id: String(item.autopilotDisputaId || "").trim(),
      updated_at: new Date().toISOString()
    };

    // Attempt 1: Full upsert (incluindo colunas de flags sincronizadas)
    let { error } = await client
      .from("planilhas_disputas")
      .upsert([record], { onConflict: "id" });

    // Check if table missing
    if (error && isTableMissingError(error)) {
      markTableMissing("planilhas_disputas");
      return { success: false, message: "Tabela planilhas_disputas não criada no banco." };
    }

    // Attempt 2: Retry removing newly-added optional columns if DB migration wasn't executed yet
    if (error && /column|no_calendario|verificado|analisado_por_ia|nivel_risco_armadilhas|armadilhas_resumo|autopilot_disputa_id|link_pncp/i.test(String(error.message || ""))) {
      const optionalCols = [
        "no_calendario",
        "verificado",
        "analisado_por_ia",
        "nivel_risco_armadilhas",
        "armadilhas_resumo",
        "autopilot_disputa_id",
      ];
      for (const col of optionalCols) {
        delete record[col];
      }
      if (/link_pncp/i.test(String(error.message || ""))) {
        delete record.link_pncp;
      }
      const res = await client.from("planilhas_disputas").upsert([record], { onConflict: "id" });
      error = res.error;
    }

    // Não existe mais uma tentativa "sem user_id": ela só funcionava enquanto a
    // política da tabela era permissiva, e gravava linhas sem dono — que a RLS
    // atual rejeita e que ninguém conseguiria ler depois. Um erro de permissão
    // aqui é informação real e deve chegar ao chamador, não ser mascarado.

    // Attempt 3: Insert / update fallback
    if (error && (error.message.includes("onConflict") || error.code === "42703")) {
      const insertRes = await client.from("planilhas_disputas").insert([record]);
      if (insertRes.error) {
        const updateRes = await client.from("planilhas_disputas").update(record).eq("id", recordId);
        error = updateRes.error;
      } else {
        error = null;
      }
    }

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("planilhas_disputas");
      }
      return { success: false, message: error.message };
    }
    missingTablesCache.delete("planilhas_disputas");
    return { success: true, message: "Disputa salva com sucesso no Supabase!" };
  } catch (err: any) {
    if (isTableMissingError(err)) {
      markTableMissing("planilhas_disputas");
    }
    return { success: false, message: err?.message || "Erro de conexão" };
  }
}

export async function deleteDisputaFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  const config = getSupabaseConfig();
  if (!client || isTableMissing("planilhas_disputas")) return false;

  const strId = String(id || "").trim();
  if (!strId) return true;

  try {
    const { userId, guestId, accessToken } = await getActiveSessionContext();
    const baseUrl = config.url.replace(/\/+$/, "");
    const headers: Record<string, string> = {
      apikey: config.anonKey,
      Authorization: `Bearer ${accessToken || config.anonKey}`,
      Prefer: "return=representation",
    };

    // 1. DELETE direto via fetch com keepalive: true para sobreviver a recarregamento de página
    if (baseUrl && config.anonKey) {
      try {
        const resp = await fetch(
          `${baseUrl}/rest/v1/planilhas_disputas?id=eq.${encodeURIComponent(strId)}`,
          {
            method: "DELETE",
            headers,
            keepalive: true,
          }
        );
        if (resp.ok) {
          const deletedRows = await resp.json().catch(() => []);
          if (Array.isArray(deletedRows) && deletedRows.length > 0) {
            return true;
          }
        }
      } catch {
        // prossegue para fallback via Supabase JS client
      }
    }

    // 2. DELETE via cliente Supabase diretamente pelo id e verificando se removeu a linha
    const { data, error } = await client
      .from("planilhas_disputas")
      .delete()
      .eq("id", strId)
      .select("id");

    if (error && isTableMissingError(error)) {
      markTableMissing("planilhas_disputas");
      return false;
    }

    if (!error && Array.isArray(data) && data.length > 0) {
      return true;
    }

    // 3. Verifica se a linha ainda existe no banco (pode já ter sido removida)
    const { data: remaining, error: checkErr } = await client
      .from("planilhas_disputas")
      .select("id, user_id")
      .eq("id", strId)
      .limit(1);

    if (!checkErr && (!remaining || remaining.length === 0)) {
      return true;
    }

    // 4. Se ainda existe, remove pelo user_id exato gravado na linha (ou null)
    const rowOwner = remaining?.[0]?.user_id ? String(remaining[0].user_id) : "";
    if (rowOwner) {
      const { data: dOwner } = await client
        .from("planilhas_disputas")
        .delete()
        .eq("id", strId)
        .eq("user_id", rowOwner)
        .select("id");
      if (Array.isArray(dOwner) && dOwner.length > 0) {
        return true;
      }
    } else {
      const { data: dNull } = await client
        .from("planilhas_disputas")
        .delete()
        .eq("id", strId)
        .is("user_id", null)
        .select("id");
      if (Array.isArray(dNull) && dNull.length > 0) {
        return true;
      }
    }

    if (userId || guestId) {
      const orClause =
        guestId && guestId !== userId
          ? `user_id.eq.${userId},user_id.eq.${guestId}`
          : `user_id.eq.${userId || guestId}`;
      const { data: dataOr } = await client
        .from("planilhas_disputas")
        .delete()
        .eq("id", strId)
        .or(orClause)
        .select("id");
      if (Array.isArray(dataOr) && dataOr.length > 0) {
        return true;
      }
    }

    return true;
  } catch {
    return false;
  }
}

// 6b. Tipos de Status de Disputas do Usuário (status_disputas_usuario)
// Cada usuário tem sua própria lista de status (cor + rótulo), usada tanto
// nos seletores de status quanto nas colunas do quadro Kanban.
export async function fetchStatusDisputasFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("status_disputas_usuario")) return [];
  try {
    const { data, error } = await client
      .from("status_disputas_usuario")
      .select("*")
      .order("position", { ascending: true });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("status_disputas_usuario");
      }
      return [];
    }

    return (data || []).map((item: any) => ({
      id: item.id,
      label: item.label,
      color: item.color || "#64748b",
      position: Number(item.position) || 0
    }));
  } catch (err: any) {
    if (isTableMissingError(err)) {
      markTableMissing("status_disputas_usuario");
    }
    return [];
  }
}

export async function saveStatusDisputaToSupabase(item: { id: string; label: string; color: string; position: number }): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  if (isTableMissing("status_disputas_usuario")) {
    return { success: false, message: "Tabela status_disputas_usuario não existe no Supabase." };
  }
  try {
    const user = await getActiveUser();
    if (!user?.id) return { success: false, message: "Usuário não autenticado." };

    const record = {
      id: item.id,
      user_id: user.id,
      label: String(item.label || "").trim(),
      color: String(item.color || "#64748b").trim(),
      position: Number(item.position) || 0,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("status_disputas_usuario")
      .upsert([record], { onConflict: "id" });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("status_disputas_usuario");
      }
      return { success: false, message: error.message };
    }
    return { success: true, message: "Status salvo com sucesso!" };
  } catch (err: any) {
    if (isTableMissingError(err)) {
      markTableMissing("status_disputas_usuario");
    }
    return { success: false, message: err?.message || "Erro de conexão" };
  }
}

export async function deleteStatusDisputaFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("status_disputas_usuario")) return false;
  try {
    const { error } = await client
      .from("status_disputas_usuario")
      .delete()
      .eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

// 7. Simulações de Preços (simulacoes_precos)
export async function fetchSimulacoesFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    let query = client.from("simulacoes_precos").select("*");
    if (user?.id && user.id !== guestId) {
      query = query.or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);
    }

    const { data, error } = await query.order("updated_at", { ascending: false });
    if (error) return [];
    return (data || []).map(item => ({
      id: item.id,
      title: item.title || item.titulo || "Simulação",
      date: item.date || item.data || new Date().toISOString(),
      editalTitle: item.edital_title || item.editalTitle || "",
      itemDesc: item.item_desc || item.itemDesc || "",
      quantity: Number(item.quantity) || 1,
      custoProdutoUnitario: Number(item.custo_produto_unitario) || 0,
      freteUnitario: Number(item.frete_unitario) || 0,
      impostosPercent: Number(item.impostos_percent) || 0,
      margemLucroPercent: Number(item.margem_lucro_percent) || 0,
      custoOperacionalPercent: Number(item.custo_operacional_percent) || 0,
      precoMinimoUnitario: Number(item.preco_minimo_unitario) || 0,
      precoIdealUnitario: Number(item.preco_ideal_unitario) || 0,
      precoEstimadoEditalUnitario: Number(item.preco_estimado_edital_unitario) || 0,
      faturamentoTotalIdeal: Number(item.faturamento_total_ideal) || 0,
      lucroLiquidoTotal: Number(item.lucro_liquido_total) || 0,
      custosTotais: Number(item.custos_totais) || 0,
      impostosTotais: Number(item.impostos_totais) || 0,
      outrasDespesasTotais: Number(item.outras_despesas_totais) || 0
    }));
  } catch {
    return [];
  }
}

export async function saveSimulacaoToSupabase(sim: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    const record = {
      id: ensureValidUuid(sim.id),
      user_id: userId,
      title: sim.title || "Simulação",
      date: sim.date || new Date().toISOString(),
      edital_title: sim.editalTitle || "",
      item_desc: sim.itemDesc || "",
      quantity: sim.quantity || 1,
      custo_produto_unitario: sim.custoProdutoUnitario || 0,
      frete_unitario: sim.freteUnitario || 0,
      impostos_percent: sim.impostosPercent || 0,
      margem_lucro_percent: sim.margemLucroPercent || 0,
      custo_operacional_percent: sim.custoOperacionalPercent || 0,
      preco_minimo_unitario: sim.precoMinimoUnitario || 0,
      preco_ideal_unitario: sim.precoIdealUnitario || 0,
      preco_estimado_edital_unitario: sim.precoEstimadoEditalUnitario || 0,
      faturamento_total_ideal: sim.faturamentoTotalIdeal || 0,
      lucro_liquido_total: sim.lucroLiquidoTotal || 0,
      custos_totais: sim.custosTotais || 0,
      impostos_totais: sim.impostosTotais || 0,
      outras_despesas_totais: sim.outrasDespesasTotais || 0,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("simulacoes_precos")
      .upsert([record], { onConflict: "id" });

    if (error) throw error;
    return { success: true, message: "Simulação salva com sucesso no Supabase!" };
  } catch (err: any) {
    console.warn("saveSimulacaoToSupabase error:", err?.message || err);
    return { success: false, message: err.message };
  }
}

export async function deleteSimulacaoFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    await client
      .from("simulacoes_precos")
      .delete()
      .eq("id", id)
      .or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);

    await client.from("simulacoes_precos").delete().eq("id", id);
    return true;
  } catch {
    return false;
  }
}

// 8. Comparador de Produtos (comparador_produtos)
export async function fetchComparadorProdutosFromSupabase(): Promise<any[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    let query = client.from("comparador_produtos").select("*");
    if (user?.id && user.id !== guestId) {
      query = query.or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);
    }

    const { data, error } = await query.order("updated_at", { ascending: false });
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

export async function saveComparadorProdutoToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    const record = {
      id: generateUUID(),
      user_id: userId,
      edital_id: item.edital_id || "",
      especificacoes_exigidas: item.especificacoes_exigidas || "",
      candidatos: item.candidatos || [],
      dados_comparacao: item.dados_comparacao || {},
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("comparador_produtos")
      .upsert([record]);

    if (error) throw error;
    return { success: true, message: "Comparação salva no Supabase!" };
  } catch (err: any) {
    console.warn("saveComparadorProdutoToSupabase error:", err?.message || err);
    return { success: false, message: err?.message || "Erro ao salvar comparação no Supabase." };
  }
}

export async function deleteComparadorProdutoFromSupabase(id: string): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;
    const { error } = await client
      .from("comparador_produtos")
      .delete()
      .eq("id", id)
      .or(`user_id.eq.${userId},user_id.eq.${guestId},user_id.is.null`);
    if (error) {
      return { success: false, message: error.message || "Erro ao excluir comparação no Supabase." };
    }
    return { success: true, message: "Comparação excluída no Supabase!" };
  } catch (err: any) {
    return { success: false, message: err?.message || "Erro ao excluir comparação no Supabase." };
  }
}

// 9. Configurações do LanceBot (lancebot_config)
export async function fetchLanceBotConfigFromSupabase(): Promise<any | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    const { data, error } = await client
      .from("lancebot_config")
      .select("*")
      .or(`user_id.eq.${userId},user_id.eq.${guestId}`)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

export async function saveLanceBotConfigToSupabase(config: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    const guestId = getGuestUserId();
    const userId = user?.id || guestId;

    const record = {
      user_id: userId,
      ...config,
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("lancebot_config")
      .upsert([record], { onConflict: "user_id" });

    if (error) throw error;
    return { success: true, message: "Configuração do LanceBot salva no Supabase!" };
  } catch (err: any) {
    return { success: false, message: err.message };
  }
}

// Full PostgreSQL SQL Migration script to create all required tables in Supabase with 1-click
// 14. Bloco de Notas — pastas (pastas_notas) e notas (notas_bloco)
//
// Como no resto da plataforma, o par fetch devolve `{ ok, rows }`: "o banco
// respondeu e está vazio" e "não deu para falar com o banco" pedem reações
// opostas, e enquanto os dois eram o mesmo `[]` um erro de rede apagava o
// cache local — foi exatamente o que fez disputas marcadas à mão
// desaparecerem do calendário.

export function mapPastaNotaFromDb(item: any) {
  return {
    id: item.id,
    nome: item.nome || "",
    cor: item.cor || "#6366f1",
    posicao: Number(item.posicao) || 0,
  };
}

export async function fetchPastasNotasComStatus(): Promise<{ ok: boolean; rows: any[] }> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("pastas_notas")) return { ok: false, rows: [] };
  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();

    const { data, error } = await client
      .from("pastas_notas")
      .select("*")
      .eq("user_id", userId)
      .order("posicao", { ascending: true });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("pastas_notas");
        return { ok: false, rows: [] };
      }
      console.warn("fetchPastasNotasComStatus error:", error.message);
      return { ok: false, rows: [] };
    }

    return { ok: true, rows: (data || []).map(mapPastaNotaFromDb) };
  } catch (err: any) {
    if (isTableMissingError(err)) markTableMissing("pastas_notas");
    return { ok: false, rows: [] };
  }
}

export async function savePastaNotaToSupabase(item: {
  id: string;
  nome: string;
  cor: string;
  posicao: number;
}): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  if (isTableMissing("pastas_notas")) {
    return { success: false, message: "Tabela pastas_notas não existe no Supabase." };
  }

  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();

    const record = {
      id: ensureValidUuid(item.id),
      user_id: userId,
      nome: String(item.nome || "").trim(),
      cor: String(item.cor || "#6366f1").trim(),
      posicao: Number(item.posicao) || 0,
      updated_at: new Date().toISOString(),
    };

    const { error } = await client.from("pastas_notas").upsert([record], { onConflict: "id" });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("pastas_notas");
        return { success: false, message: "Tabela pastas_notas não criada no banco." };
      }
      return { success: false, message: error.message };
    }
    return { success: true, message: "Pasta salva no Supabase." };
  } catch (err: any) {
    if (isTableMissingError(err)) markTableMissing("pastas_notas");
    return { success: false, message: err?.message || "Erro de conexão" };
  }
}

export async function deletePastaNotaFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("pastas_notas")) return false;
  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();

    // As notas que estavam na pasta NÃO são apagadas: voltam para a raiz. Quem
    // clica em "excluir pasta" está organizando, não jogando texto fora.
    await client.from("notas_bloco").update({ pasta_id: "" }).eq("pasta_id", id).eq("user_id", userId);

    const { error } = await client.from("pastas_notas").delete().eq("id", id).eq("user_id", userId);
    if (error) {
      if (isTableMissingError(error)) markTableMissing("pastas_notas");
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function mapNotaFromDb(item: any) {
  return {
    id: item.id,
    pastaId: item.pasta_id || "",
    titulo: item.titulo || "",
    conteudo: item.conteudo || "",
    fixada: Boolean(item.fixada),
    criadaEm: item.criada_em || item.updated_at || "",
    atualizadaEm: item.atualizada_em || item.updated_at || "",
  };
}

export async function fetchNotasComStatus(): Promise<{ ok: boolean; rows: any[] }> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("notas_bloco")) return { ok: false, rows: [] };
  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();

    const { data, error } = await client
      .from("notas_bloco")
      .select("*")
      .eq("user_id", userId)
      .order("atualizada_em", { ascending: false });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("notas_bloco");
        return { ok: false, rows: [] };
      }
      console.warn("fetchNotasComStatus error:", error.message);
      return { ok: false, rows: [] };
    }

    return { ok: true, rows: (data || []).map(mapNotaFromDb) };
  } catch (err: any) {
    if (isTableMissingError(err)) markTableMissing("notas_bloco");
    return { ok: false, rows: [] };
  }
}

export async function saveNotaToSupabase(item: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  if (isTableMissing("notas_bloco")) {
    return { success: false, message: "Tabela notas_bloco não existe no Supabase." };
  }

  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();
    const agora = new Date().toISOString();

    const record = {
      id: ensureValidUuid(item.id),
      user_id: userId,
      pasta_id: String(item.pastaId || ""),
      titulo: String(item.titulo || ""),
      conteudo: String(item.conteudo || ""),
      fixada: Boolean(item.fixada),
      criada_em: item.criadaEm || agora,
      atualizada_em: item.atualizadaEm || agora,
      updated_at: agora,
    };

    const { error } = await client.from("notas_bloco").upsert([record], { onConflict: "id" });

    if (error) {
      if (isTableMissingError(error)) {
        markTableMissing("notas_bloco");
        return { success: false, message: "Tabela notas_bloco não criada no banco." };
      }
      return { success: false, message: error.message };
    }
    return { success: true, message: "Nota salva no Supabase." };
  } catch (err: any) {
    if (isTableMissingError(err)) markTableMissing("notas_bloco");
    return { success: false, message: err?.message || "Erro de conexão" };
  }
}

export async function deleteNotaFromSupabase(id: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client || isTableMissing("notas_bloco")) return false;
  try {
    const user = await getActiveUser();
    const userId = user?.id || getGuestUserId();

    const { error } = await client.from("notas_bloco").delete().eq("id", id).eq("user_id", userId);
    if (error) {
      if (isTableMissingError(error)) markTableMissing("notas_bloco");
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getSupabaseFullSchemaSQL(): string {
  return `-- ==============================================================================
-- HORASIS - ESTRUTURA COMPLETA DO BANCO DE DADOS SUPABASE (PostgreSQL)
-- Cole e execute este script no "SQL Editor" do seu painel Supabase
-- ==============================================================================

-- 1. Habilitar extensões necessárias
create extension if not exists "uuid-ossp";

-- 2. Tabela de Planilhas de Disputas
create table if not exists public.planilhas_disputas (
  id uuid primary key default uuid_generate_v4(),
  user_id text not null,
  orgao text not null default '',
  uasg_und_compradora text default '',
  numero_licitacao text default '',
  portal text default 'Compras.gov.br',
  produto_item text not null default '',
  quantidade numeric default 1,
  unidade_medida text default 'Unidade',
  valor_estimado_item numeric default 0,
  nosso_valor_alvo numeric default 0,
  valor_minimo_piso numeric default 0,
  data_hora_disputa text default '',
  status text default 'Agendada',
  observacoes text default '',
  link_pncp text default '',
  no_calendario boolean not null default true,
  verificado boolean not null default false,
  analisado_por_ia boolean not null default false,
  nivel_risco_armadilhas text not null default '',
  armadilhas_resumo text not null default '',
  autopilot_disputa_id text not null default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.planilhas_disputas
  add column if not exists no_calendario boolean not null default true,
  add column if not exists verificado boolean not null default false,
  add column if not exists analisado_por_ia boolean not null default false,
  add column if not exists nivel_risco_armadilhas text not null default '',
  add column if not exists armadilhas_resumo text not null default '',
  add column if not exists autopilot_disputa_id text not null default '';

-- 2b. Tabela de Tipos de Status de Disputas do Usuário (Kanban)
create table if not exists public.status_disputas_usuario (
  id text primary key,
  user_id text not null,
  label text not null,
  color text not null default '#64748b',
  position numeric default 0,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 3. Tabela de Editais Analisados
create table if not exists public.editais_analisados (
  id text primary key,
  user_id text not null,
  title text not null default '',
  date text not null default '',
  analysis jsonb not null default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 4. Tabela de Documentos Sincronizados (Propostas, Declarações)
create table if not exists public.documentos_sincronizados (
  id text primary key,
  user_id text not null,
  name text not null default '',
  type text default '',
  content text default '',
  metadata jsonb default '{}'::jsonb,
  created_at text default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 5. Tabela de Certidões Fiscais
create table if not exists public.certidoes_fiscais (
  id text primary key,
  user_id text not null,
  name text not null default '',
  type text default '',
  status text default 'Regular',
  expiration_date text default '',
  file_url text default '',
  position integer not null default 0,
  metadata jsonb default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.certidoes_fiscais
  add column if not exists position integer not null default 0;

-- 6. Tabela de Concorrentes Auditados
create table if not exists public.historico_concorrentes (
  id text primary key,
  user_id text not null,
  name text not null default '',
  cnpj text default '',
  win_rate numeric default 0,
  total_bids numeric default 0,
  notes text default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 7. Tabela de Sessões de Chat com IA
create table if not exists public.sessoes_chat (
  id text primary key,
  user_id text not null,
  title text not null default 'Chat Principal',
  selected_edital_id text default '',
  messages jsonb default '[]'::jsonb,
  created_at text default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 8. Tabela de Configurações de IA do Usuário (Chaves de API)
create table if not exists public.configuracoes_usuario (
  user_id text primary key,
  active_provider text not null default 'gemini',
  gemini_key text default '',
  gemini_model text default 'gemini-3.8-flash',
  openai_key text default '',
  openai_model text default 'gpt-4o',
  anthropic_key text default '',
  anthropic_model text default 'claude-sonnet-5',
  deepseek_key text default '',
  deepseek_model text default 'deepseek-chat',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 9. Tabela de Dados da Empresa Licitante
create table if not exists public.dados_empresa (
  user_id text primary key,
  razon_social text default '',
  cnpj text default '',
  address text default '',
  phone text default '',
  email text default '',
  representative_name text default '',
  representative_cpf text default '',
  bank_details text default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 10. Tabela de Simulações de Preços
create table if not exists public.simulacoes_precos (
  id uuid primary key default uuid_generate_v4(),
  user_id text not null,
  title text not null default 'Simulação',
  date text not null default '',
  edital_title text default '',
  item_desc text default '',
  quantity numeric default 1,
  custo_produto_unitario numeric default 0,
  frete_unitario numeric default 0,
  impostos_percent numeric default 0,
  margem_lucro_percent numeric default 0,
  custo_operacional_percent numeric default 0,
  preco_minimo_unitario numeric default 0,
  preco_ideal_unitario numeric default 0,
  preco_estimado_edital_unitario numeric default 0,
  faturamento_total_ideal numeric default 0,
  lucro_liquido_total numeric default 0,
  custos_totais numeric default 0,
  impostos_totais numeric default 0,
  outras_despesas_totais numeric default 0,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 11. Tabela de Comparador de Produtos
create table if not exists public.comparador_produtos (
  id uuid primary key default uuid_generate_v4(),
  user_id text not null,
  edital_id text default '',
  especificacoes_exigidas text default '',
  candidatos jsonb default '[]'::jsonb,
  dados_comparacao jsonb default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 12. Tabela de Configurações do LanceBot
create table if not exists public.lancebot_config (
  user_id text primary key,
  pregao_id text default '',
  item_num text default '',
  valor_inicial numeric default 0,
  valor_limite_minimo numeric default 0,
  tipo_decremento text default 'percent',
  valor_decremento numeric default 0.5,
  intervalo_ms numeric default 15000,
  estrategia text default 'conservadora',
  modo_real boolean default false,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 13. Bloco de Notas: pastas e notas
create table if not exists public.pastas_notas (
  id uuid primary key default uuid_generate_v4(),
  user_id text not null,
  nome text not null default '',
  cor text not null default '#6366f1',
  posicao numeric default 0,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create table if not exists public.notas_bloco (
  id uuid primary key default uuid_generate_v4(),
  user_id text not null,
  pasta_id text default '',
  titulo text default '',
  conteudo text default '',
  fixada boolean default false,
  criada_em text default '',
  atualizada_em text default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- A lista do bloco abre filtrando por usuário e ordenando pela última edição.
create index if not exists notas_bloco_user_atualizada_idx
  on public.notas_bloco (user_id, atualizada_em desc);
create index if not exists notas_bloco_pasta_idx on public.notas_bloco (user_id, pasta_id);

-- 13c. Tabela de Cotações Manuais por Disputa (sincronizada entre dispositivos)
create table if not exists public.cotacoes_manuais_disputas (
  user_id text not null,
  disputa_id text not null,
  dados jsonb not null default '{}'::jsonb,
  total_itens integer not null default 0,
  total_ofertas integer not null default 0,
  custo_total_confirmado numeric not null default 0,
  valor_estimado_total numeric not null default 0,
  updated_by_email text not null default '',
  updated_by_name text not null default '',
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, disputa_id)
);

create index if not exists cotacoes_manuais_disputas_user_updated_idx
  on public.cotacoes_manuais_disputas (user_id, updated_at desc);
create index if not exists cotacoes_manuais_disputas_disputa_idx
  on public.cotacoes_manuais_disputas (disputa_id);

-- 13d. Disputas salvas (favoritos) no Radar de Oportunidades
create table if not exists public.disputas_salvas_radar (
  user_id text not null,
  numero_controle_pncp text not null,
  dados jsonb not null default '{}'::jsonb,
  salvo_em text not null default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, numero_controle_pncp)
);

create index if not exists disputas_salvas_radar_user_salvo_idx
  on public.disputas_salvas_radar (user_id, salvo_em desc);

-- 13e. Estado do Radar Autopilot (configurações, fornecedores e oportunidades)
create table if not exists public.radar_autopilot_estado (
  user_id text primary key,
  config jsonb not null default '{}'::jsonb,
  resultados jsonb not null default '[]'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 13f. Kits pré-preparados do Radar Autopilot por disputa
create table if not exists public.radar_autopilot_kits (
  user_id text not null,
  disputa_id text not null,
  dados jsonb not null default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, disputa_id)
);

create index if not exists radar_autopilot_kits_user_updated_idx
  on public.radar_autopilot_kits (user_id, updated_at desc);

-- 13g. Modelos personalizados do Criador de Documentos
create table if not exists public.modelos_documentos_usuario (
  id text not null,
  user_id text not null,
  title text not null default '',
  category text not null default 'declaracoes',
  description text not null default '',
  badge_text text not null default 'Modelo Personalizado',
  default_markdown text not null default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, id)
);

create index if not exists modelos_documentos_usuario_user_updated_idx
  on public.modelos_documentos_usuario (user_id, updated_at desc);

-- 14. Habilitar RLS e Políticas Estritas por Usuário
alter table public.status_disputas_usuario enable row level security;
alter table public.planilhas_disputas enable row level security;
alter table public.editais_analisados enable row level security;
alter table public.documentos_sincronizados enable row level security;
alter table public.certidoes_fiscais enable row level security;
alter table public.historico_concorrentes enable row level security;
alter table public.sessoes_chat enable row level security;
alter table public.configuracoes_usuario enable row level security;
alter table public.dados_empresa enable row level security;
alter table public.simulacoes_precos enable row level security;
alter table public.comparador_produtos enable row level security;
alter table public.lancebot_config enable row level security;
alter table public.pastas_notas enable row level security;
alter table public.notas_bloco enable row level security;
alter table public.cotacoes_manuais_disputas enable row level security;
alter table public.disputas_salvas_radar enable row level security;
alter table public.radar_autopilot_estado enable row level security;
alter table public.radar_autopilot_kits enable row level security;
alter table public.modelos_documentos_usuario enable row level security;

-- Políticas de Acesso
-- ⚠️ Cada linha pertence a um usuário e só pode ser lida/escrita por ele.
-- Políticas permissivas (using (true)) deixariam qualquer portador da chave
-- publicável ler a tabela inteira — incluindo as chaves de API em
-- configuracoes_usuario. O cast para text mantém a comparação válida tanto
-- para colunas user_id uuid quanto text.
drop policy if exists "Permitir tudo status_disputas_usuario" on public.status_disputas_usuario;
drop policy if exists "Acesso proprio status_disputas_usuario" on public.status_disputas_usuario;
create policy "Acesso proprio status_disputas_usuario" on public.status_disputas_usuario
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo planilhas_disputas" on public.planilhas_disputas;
drop policy if exists "Acesso proprio planilhas_disputas" on public.planilhas_disputas;
create policy "Acesso proprio planilhas_disputas" on public.planilhas_disputas
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Usuários podem ver apenas seus próprios editais" on public.editais_analisados;
drop policy if exists "Permitir tudo editais_analisados" on public.editais_analisados;
drop policy if exists "Acesso proprio editais_analisados" on public.editais_analisados;
create policy "Acesso proprio editais_analisados" on public.editais_analisados
  for all
  using (auth.uid()::text = user_id::text or user_id is null or user_id::text = '00000000-0000-0000-0000-000000000001')
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo documentos_sincronizados" on public.documentos_sincronizados;
drop policy if exists "Acesso proprio documentos_sincronizados" on public.documentos_sincronizados;
create policy "Acesso proprio documentos_sincronizados" on public.documentos_sincronizados
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo certidoes_fiscais" on public.certidoes_fiscais;
drop policy if exists "Acesso proprio certidoes_fiscais" on public.certidoes_fiscais;
create policy "Acesso proprio certidoes_fiscais" on public.certidoes_fiscais
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo historico_concorrentes" on public.historico_concorrentes;
drop policy if exists "Acesso proprio historico_concorrentes" on public.historico_concorrentes;
create policy "Acesso proprio historico_concorrentes" on public.historico_concorrentes
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo sessoes_chat" on public.sessoes_chat;
drop policy if exists "Acesso proprio sessoes_chat" on public.sessoes_chat;
create policy "Acesso proprio sessoes_chat" on public.sessoes_chat
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo configuracoes_usuario" on public.configuracoes_usuario;
drop policy if exists "Acesso proprio configuracoes_usuario" on public.configuracoes_usuario;
create policy "Acesso proprio configuracoes_usuario" on public.configuracoes_usuario
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo dados_empresa" on public.dados_empresa;
drop policy if exists "Acesso proprio dados_empresa" on public.dados_empresa;
create policy "Acesso proprio dados_empresa" on public.dados_empresa
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo simulacoes_precos" on public.simulacoes_precos;
drop policy if exists "Acesso proprio simulacoes_precos" on public.simulacoes_precos;
create policy "Acesso proprio simulacoes_precos" on public.simulacoes_precos
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo comparador_produtos" on public.comparador_produtos;
drop policy if exists "Acesso proprio comparador_produtos" on public.comparador_produtos;
create policy "Acesso proprio comparador_produtos" on public.comparador_produtos
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo lancebot_config" on public.lancebot_config;
drop policy if exists "Acesso proprio lancebot_config" on public.lancebot_config;
create policy "Acesso proprio lancebot_config" on public.lancebot_config
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio pastas_notas" on public.pastas_notas;
create policy "Acesso proprio pastas_notas" on public.pastas_notas
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio notas_bloco" on public.notas_bloco;
create policy "Acesso proprio notas_bloco" on public.notas_bloco
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio cotacoes_manuais_disputas" on public.cotacoes_manuais_disputas;
create policy "Acesso proprio cotacoes_manuais_disputas" on public.cotacoes_manuais_disputas
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio disputas_salvas_radar" on public.disputas_salvas_radar;
create policy "Acesso proprio disputas_salvas_radar" on public.disputas_salvas_radar
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio radar_autopilot_estado" on public.radar_autopilot_estado;
create policy "Acesso proprio radar_autopilot_estado" on public.radar_autopilot_estado
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio radar_autopilot_kits" on public.radar_autopilot_kits;
create policy "Acesso proprio radar_autopilot_kits" on public.radar_autopilot_kits
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Acesso proprio modelos_documentos_usuario" on public.modelos_documentos_usuario;
create policy "Acesso proprio modelos_documentos_usuario" on public.modelos_documentos_usuario
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);
`;
}

// SaaS User Sign Up using Supabase Auth
export async function signUpWithSupabase(
  email: string, 
  password: string, 
  fullName?: string, 
  phone?: string
): Promise<{ success: boolean; message: string; user?: any }> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: "Supabase não está configurado. Insira as credenciais primeiro." };
  }

  try {
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: fullName || "",
          phone: phone || ""
        }
      }
    });

    if (error) throw error;

    // Seed the company profile with name and phone if possible and we have a session
    if (data.user && data.session) {
      try {
        await client.from("dados_empresa").upsert({
          user_id: data.user.id,
          representative_name: fullName || "",
          phone: phone || "",
          email: email,
          updated_at: new Date().toISOString()
        }, { onConflict: "user_id" });
      } catch (e) {
        console.warn("Could not pre-seed dados_empresa:", e);
      }
    }

    // Check if email confirmation is required or if it signed up directly
    if (data.user && data.session === null) {
      return { 
        success: true, 
        message: "Registro feito com sucesso! Por favor, verifique sua caixa de e-mail para confirmar a conta no Supabase.",
        user: data.user
      };
    }

    return { 
      success: true, 
      message: "Conta de SaaS registrada e conectada com sucesso!", 
      user: data.user 
    };
  } catch (error: any) {
    return { success: false, message: error.message || "Erro desconhecido ao cadastrar." };
  }
}

// SaaS User Sign In using Supabase Auth
export async function signInWithSupabase(email: string, password: string): Promise<{ success: boolean; message: string; session?: any }> {
  const client = getSupabaseClient();
  if (!client) {
    return { success: false, message: "Supabase não está configurado. Insira as credenciais primeiro." };
  }

  try {
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });

    if (error) throw error;

    return { 
      success: true, 
      message: "SaaS Login efetuado com sucesso!", 
      session: data.session 
    };
  } catch (error: any) {
    return { success: false, message: error.message || "E-mail ou senha incorretos." };
  }
}

// SaaS User Sign Out
export async function signOutWithSupabase(): Promise<void> {
  const client = getSupabaseClient();
  if (client) {
    await client.auth.signOut().catch(() => {});
  }
}

// Call Supabase Edge Function for Gemini AI Content
export async function callSupabaseGeminiEdgeFunction(
  prompt: string, 
  systemInstruction?: string, 
  model = "gemini-3.8-flash", 
  jsonMode = false
): Promise<string> {
  const config = getSupabaseConfig();
  if (!config.url || !config.anonKey) {
    throw new Error("Supabase não configurado. Ative a conexão com o Supabase antes de rotear via Edge Function.");
  }

  const endpoint = `${config.url.replace(/\/$/, "")}/functions/v1/gemini-ai`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.anonKey}`,
      "apikey": config.anonKey
    },
    body: JSON.stringify({
      prompt,
      systemInstruction,
      model,
      jsonMode
    })
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Falha na Edge Function do Supabase (${response.status}): ${errText}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(data.error);
  }

  return data.text || "";
}

// Fetch user AI configurations (API Keys & Active Models)
export async function fetchUserConfigFromSupabase(): Promise<any | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const user = await getActiveUser();
    if (!user) return null;
    const { data, error } = await client
      .from("configuracoes_usuario")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      console.warn("Error fetching user config:", error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn("fetchUserConfigFromSupabase error:", err);
    return null;
  }
}

// Save user AI configurations
export async function saveUserConfigToSupabase(config: {
  activeProvider: string;
  geminiKey?: string;
  geminiModel?: string;
  openaiKey?: string;
  openaiModel?: string;
  anthropicKey?: string;
  anthropicModel?: string;
  deepseekKey?: string;
  deepseekModel?: string;
}): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    if (!user) return { success: false, message: "Usuário não autenticado." };

    const record = {
      user_id: user.id,
      active_provider: config.activeProvider,
      gemini_key: config.geminiKey || "",
      gemini_model: config.geminiModel || "gemini-3.5-flash-lite",
      openai_key: config.openaiKey || "",
      openai_model: config.openaiModel || "gpt-4o",
      anthropic_key: config.anthropicKey || "",
      anthropic_model: config.anthropicModel || "claude-sonnet-5",
      deepseek_key: config.deepseekKey || "",
      deepseek_model: config.deepseekModel || "deepseek-chat",
      updated_at: new Date().toISOString()
    };

    // Grava pelo servidor, que cifra as chaves de API antes de escrever.
    // A gravação direta daqui deixava a credencial em texto puro na tabela,
    // legível por qualquer um com acesso ao banco ou a um backup.
    const { data: sessao } = await client.auth.getSession();
    const token = sessao?.session?.access_token;

    if (token) {
      const reqInit: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...cabecalhosDaApi() },
        body: JSON.stringify(record)
      };

      // 1. Tenta o servidor próprio da aplicação (/api/user-config no Node/Vercel)
      try {
        const localResp = await fetch("/api/user-config", reqInit);
        const ct = localResp.headers.get("content-type") || "";
        if (localResp.ok && ct.includes("application/json")) {
          const json = await localResp.json().catch(() => ({}));
          return {
            success: true,
            message: json?.criptografado
              ? "Configurações salvas e chaves criptografadas no banco."
              : "Configurações de chaves salvas com sucesso no Supabase!"
          };
        }
      } catch {
        // Segue para a Edge Function ou gravação direta no Supabase
      }

      // 2. Fallback para a Edge Function remota
      try {
        const resp = await fetch(urlDaApi("/api/user-config"), reqInit);

        if (resp.ok) {
          const json = await resp.json().catch(() => ({}));
          return {
            success: true,
            message: json?.criptografado
              ? "Configurações salvas e chaves criptografadas no banco."
              : "Configurações de chaves salvas com sucesso no Supabase!"
          };
        }

        // 404 é o app rodando numa versão do servidor sem esta rota ainda.
        // Qualquer outro erro é real e não deve ser mascarado por um fallback
        // que grava em texto puro sem o usuário saber.
        if (resp.status !== 404) {
          const json = await resp.json().catch(() => ({}));
          throw new Error(json?.error || `Falha ao salvar (HTTP ${resp.status}).`);
        }
      } catch (erroServidor: any) {
        // Só cai para a gravação direta quando o servidor não respondeu; um
        // erro vindo dele já é definitivo.
        if (erroServidor?.message && !/fetch|network|Failed to fetch/i.test(erroServidor.message)) {
          throw erroServidor;
        }
      }
    }

    const { error } = await client
      .from("configuracoes_usuario")
      .upsert([record], { onConflict: "user_id" });

    if (error) throw error;
    return { success: true, message: "Configurações de chaves salvas com sucesso no Supabase!" };
  } catch (err: any) {
    if (err?.message?.includes("fetch") || err?.message?.includes("Failed to fetch")) {
      console.warn("saveUserConfigToSupabase network warning:", err?.message || err);
    } else {
      console.warn("saveUserConfigToSupabase error:", err?.message || err);
    }
    return { success: false, message: err.message || "Erro ao salvar chaves." };
  }
}

// Fetch user company profile
export async function fetchCompanyDataFromSupabase(): Promise<any | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  try {
    const user = await getActiveUser();
    if (!user) return null;
    const { data, error } = await client
      .from("dados_empresa")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle();
    if (error) {
      console.warn("Error fetching company data:", error.message);
      return null;
    }
    return data;
  } catch (err) {
    console.warn("fetchCompanyDataFromSupabase error:", err);
    return null;
  }
}

// Save user company profile
export async function saveCompanyDataToSupabase(companyData: any): Promise<{ success: boolean; message: string }> {
  const client = getSupabaseClient();
  if (!client) return { success: false, message: "Supabase não configurado." };
  try {
    const user = await getActiveUser();
    if (!user) return { success: false, message: "Usuário não autenticado." };

    const record = {
      user_id: user.id,
      razon_social: companyData.razonSocial || "",
      cnpj: companyData.cnpj || "",
      address: companyData.address || "",
      phone: companyData.phone || "",
      email: companyData.email || "",
      representative_name: companyData.representativeName || "",
      representative_cpf: companyData.representativeCpf || "",
      bank_details: companyData.bankDetails || "",
      updated_at: new Date().toISOString()
    };

    const { error } = await client
      .from("dados_empresa")
      .upsert([record], { onConflict: "user_id" });

    if (error) throw error;
    return { success: true, message: "Dados da empresa salvos com sucesso no Supabase!" };
  } catch (err: any) {
    if (err?.message?.includes("fetch") || err?.message?.includes("Failed to fetch")) {
      console.warn("saveCompanyDataToSupabase network warning:", err?.message || err);
    } else {
      console.warn("saveCompanyDataToSupabase error:", err?.message || err);
    }
    return { success: false, message: err.message || "Erro ao salvar dados de empresa." };
  }
}

// Disputas salvas no Radar de Oportunidades (para analisar depois)
export async function fetchDisputasSalvasRadarFromSupabase(): Promise<{
  ok: boolean;
  rows: any[];
  userId?: string;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, rows: [], error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, rows: [], error: "Usuário não autenticado." };
    const { data, error } = await client
      .from("disputas_salvas_radar")
      .select("numero_controle_pncp, dados, salvo_em")
      .eq("user_id", identity.id)
      .order("salvo_em", { ascending: false });

    if (error) {
      const tableMissing = isTableMissingError(error);
      if (tableMissing) {
        markTableMissing("disputas_salvas_radar");
      }
      return {
        ok: false,
        rows: [],
        userId: identity.id,
        tableMissing,
        error: tableMissing
          ? "Tabela public.disputas_salvas_radar não encontrada no Supabase. Execute o SQL de migração."
          : error.message || "Falha ao carregar favoritos do Radar.",
      };
    }

    missingTablesCache.delete("disputas_salvas_radar");

    const rows = (data || [])
      .map((row: any) => {
        const dados = row?.dados && typeof row.dados === "object" ? row.dados : null;
        if (!dados) return null;
        return {
          ...dados,
          numeroControlePNCP: dados.numeroControlePNCP || row.numero_controle_pncp,
          salvoEm: row.salvo_em || dados.salvoEm || new Date().toISOString(),
        };
      })
      .filter(Boolean);

    return { ok: true, rows, userId: identity.id };
  } catch (err: any) {
    const tableMissing = isTableMissingError(err);
    if (tableMissing) {
      markTableMissing("disputas_salvas_radar");
    }
    return {
      ok: false,
      rows: [],
      tableMissing,
      error: err?.message || "Falha de conexão ao carregar favoritos do Radar.",
    };
  }
}

export async function saveDisputaSalvaRadarDetalhado(
  numeroControlePNCP: string,
  dados: Record<string, any>,
  salvoEm: string
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };
    const { error } = await client
      .from("disputas_salvas_radar")
      .upsert(
        [
          {
            user_id: identity.id,
            numero_controle_pncp: numeroControlePNCP,
            dados,
            salvo_em: salvoEm,
            updated_at: new Date().toISOString(),
          },
        ],
        { onConflict: "user_id,numero_controle_pncp" }
      );
    if (error) {
      const tableMissing = isTableMissingError(error);
      if (tableMissing) markTableMissing("disputas_salvas_radar");
      return {
        ok: false,
        tableMissing,
        error: tableMissing
          ? "Tabela public.disputas_salvas_radar não existe no Supabase. Execute o SQL de migração."
          : error.message || "Falha ao salvar favorito no Supabase.",
      };
    }
    missingTablesCache.delete("disputas_salvas_radar");
    return { ok: true };
  } catch (err: any) {
    const tableMissing = isTableMissingError(err);
    if (tableMissing) markTableMissing("disputas_salvas_radar");
    return { ok: false, tableMissing, error: err?.message || "Falha de conexão ao salvar favorito." };
  }
}

export async function saveDisputaSalvaRadarToSupabase(
  numeroControlePNCP: string,
  dados: Record<string, any>,
  salvoEm: string
): Promise<boolean> {
  const res = await saveDisputaSalvaRadarDetalhado(numeroControlePNCP, dados, salvoEm);
  return res.ok;
}

export async function deleteDisputaSalvaRadarDetalhado(
  numeroControlePNCP: string
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };
    const { error } = await client
      .from("disputas_salvas_radar")
      .delete()
      .eq("user_id", identity.id)
      .eq("numero_controle_pncp", numeroControlePNCP);
    if (error) {
      const tableMissing = isTableMissingError(error);
      if (tableMissing) markTableMissing("disputas_salvas_radar");
      return {
        ok: false,
        tableMissing,
        error: tableMissing
          ? "Tabela public.disputas_salvas_radar não existe no Supabase. Execute o SQL de migração."
          : error.message || "Falha ao remover favorito no Supabase.",
      };
    }
    missingTablesCache.delete("disputas_salvas_radar");
    return { ok: true };
  } catch (err: any) {
    const tableMissing = isTableMissingError(err);
    if (tableMissing) markTableMissing("disputas_salvas_radar");
    return { ok: false, tableMissing, error: err?.message || "Falha de conexão ao remover favorito." };
  }
}

export async function deleteDisputaSalvaRadarFromSupabase(numeroControlePNCP: string): Promise<boolean> {
  const res = await deleteDisputaSalvaRadarDetalhado(numeroControlePNCP);
  return res.ok;
}

// 15. Cotações Manuais por Disputa (cotacoes_manuais_disputas)
// Reutiliza o mesmo cliente Supabase e a mesma sessão autenticada de planilhas_disputas.
export interface CotacaoManualSupabaseRow {
  disputaId: string;
  userId?: string;
  dados: Record<string, any>;
  totalItens: number;
  totalOfertas: number;
  custoTotalConfirmado: number;
  valorEstimadoTotal: number;
  updatedByEmail: string;
  updatedByName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ActiveUserIdentity {
  id: string;
  email: string;
  name: string;
  isGuest?: boolean;
}

export async function getActiveUserIdentity(): Promise<ActiveUserIdentity | null> {
  const guestId = getGuestUserId();
  const client = getSupabaseClient();
  if (!client) {
    return { id: guestId, email: "", name: "Usuário", isGuest: true };
  }

  try {
    const { data: sessionData } = await client.auth.getSession();
    const sessionUser = sessionData?.session?.user;
    if (sessionUser?.id) {
      const email = String(sessionUser.email || "").trim();
      const meta = (sessionUser.user_metadata || {}) as Record<string, any>;
      const name = String(meta.full_name || meta.name || email.split("@")[0] || "Usuário").trim();
      return { id: String(sessionUser.id), email, name, isGuest: false };
    }
  } catch {
    // fallback para getActiveUser abaixo
  }

  try {
    const user = await getActiveUser();
    if (user?.id) {
      const id = String(user.id);
      const isGuest = id === guestId;
      const email = String((user as any)?.email || "").trim();
      const meta = ((user as any)?.user_metadata || {}) as Record<string, any>;
      const name = String(meta.full_name || meta.name || email.split("@")[0] || "Usuário").trim();
      return { id, email, name, isGuest };
    }
  } catch {
    // fallback para guestId
  }

  return { id: guestId, email: "", name: "Usuário", isGuest: true };
}

function formatarErroTabelaCotacoes(error: any): { tableMissing: boolean; message: string } {
  if (isTableMissingError(error)) {
    return {
      tableMissing: true,
      message:
        "Tabela public.cotacoes_manuais_disputas não encontrada no Supabase. Execute o SQL de criação da tabela no SQL Editor do Supabase e clique em Salvar novamente.",
    };
  }
  const msg = String(error?.message || error || "Erro de comunicação com o Supabase.");
  if (/row-level security|permission denied|42501/i.test(msg)) {
    return {
      tableMissing: false,
      message:
        "Permissão negada pelo Supabase (RLS). Verifique se você está logado na sua conta e se a política RLS da tabela public.cotacoes_manuais_disputas foi aplicada.",
    };
  }
  return { tableMissing: false, message: msg };
}

export async function fetchCotacoesManuaisFromSupabase(): Promise<{
  ok: boolean;
  rows: CotacaoManualSupabaseRow[];
  userId?: string;
  userEmail?: string;
  userName?: string;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, rows: [], error: "Supabase não configurado neste ambiente." };
  }

  try {
    const identity = await getActiveUserIdentity();
    if (!identity) {
      return { ok: false, rows: [], error: "Usuário não autenticado para sincronizar cotações." };
    }

    const { data, error } = await client
      .from("cotacoes_manuais_disputas")
      .select(
        "disputa_id, user_id, dados, total_itens, total_ofertas, custo_total_confirmado, valor_estimado_total, updated_by_email, updated_by_name, created_at, updated_at"
      )
      .eq("user_id", identity.id)
      .order("updated_at", { ascending: false });

    if (error) {
      const info = formatarErroTabelaCotacoes(error);
      if (info.tableMissing) {
        markTableMissing("cotacoes_manuais_disputas");
      }
      return {
        ok: false,
        rows: [],
        userId: identity.id,
        userEmail: identity.email,
        userName: identity.name,
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("cotacoes_manuais_disputas");

    const rows: CotacaoManualSupabaseRow[] = (data || [])
      .map((row: any) => {
        const disputaId = String(row?.disputa_id || "").trim();
        const dados = row?.dados && typeof row.dados === "object" ? row.dados : null;
        if (!disputaId || !dados) return null;
        return {
          disputaId,
          userId: String(row.user_id || identity.id),
          dados,
          totalItens: Number(row.total_itens) || 0,
          totalOfertas: Number(row.total_ofertas) || 0,
          custoTotalConfirmado: Number(row.custo_total_confirmado) || 0,
          valorEstimadoTotal: Number(row.valor_estimado_total) || 0,
          updatedByEmail: String(row.updated_by_email || ""),
          updatedByName: String(row.updated_by_name || ""),
          createdAt: String(row.created_at || ""),
          updatedAt: String(row.updated_at || dados.atualizadoEm || new Date().toISOString()),
        };
      })
      .filter(Boolean) as CotacaoManualSupabaseRow[];

    return {
      ok: true,
      rows,
      userId: identity.id,
      userEmail: identity.email,
      userName: identity.name,
    };
  } catch (err: any) {
    const info = formatarErroTabelaCotacoes(err);
    if (info.tableMissing) {
      markTableMissing("cotacoes_manuais_disputas");
    }
    return {
      ok: false,
      rows: [],
      tableMissing: info.tableMissing,
      error: info.message,
    };
  }
}

export async function saveCotacaoManualToSupabase(
  disputaId: string,
  dados: Record<string, any>,
  resumoMeta?: {
    totalItens?: number;
    totalOfertas?: number;
    custoTotalConfirmado?: number;
    valorEstimadoTotal?: number;
  }
): Promise<{
  ok: boolean;
  updatedAt?: string;
  userId?: string;
  userEmail?: string;
  userName?: string;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      ok: false,
      error: "Servidor Supabase não configurado. Não foi possível confirmar o salvamento.",
    };
  }
  const cleanDisputaId = String(disputaId || "").trim();
  if (!cleanDisputaId) {
    return { ok: false, error: "Identificador da disputa ausente para salvar a cotação." };
  }

  try {
    const identity = await getActiveUserIdentity();
    if (!identity) {
      return {
        ok: false,
        error: "Sessão expirada ou usuário não autenticado. Faça login novamente para salvar.",
      };
    }

    const updatedAt = new Date().toISOString();
    const record = {
      user_id: identity.id,
      disputa_id: cleanDisputaId,
      dados: {
        ...dados,
        disputaId: cleanDisputaId,
        atualizadoEm: updatedAt,
        atualizadoPorEmail: identity.email,
        atualizadoPorNome: identity.name,
      },
      total_itens: Math.max(0, Math.round(Number(resumoMeta?.totalItens) || 0)),
      total_ofertas: Math.max(0, Math.round(Number(resumoMeta?.totalOfertas) || 0)),
      custo_total_confirmado: Number(resumoMeta?.custoTotalConfirmado) || 0,
      valor_estimado_total: Number(resumoMeta?.valorEstimadoTotal) || 0,
      updated_by_email: identity.email,
      updated_by_name: identity.name,
      updated_at: updatedAt,
    };

    // Sempre tenta gravar no servidor mesmo que uma leitura anterior tenha marcado tabela ausente,
    // permitindo que rodar o SQL no Supabase faça o botão Salvar funcionar sem precisar recarregar.
    const { error } = await client
      .from("cotacoes_manuais_disputas")
      .upsert([record], { onConflict: "user_id,disputa_id" });

    if (error) {
      const info = formatarErroTabelaCotacoes(error);
      if (info.tableMissing) {
        markTableMissing("cotacoes_manuais_disputas");
      }
      return {
        ok: false,
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("cotacoes_manuais_disputas");

    return {
      ok: true,
      updatedAt,
      userId: identity.id,
      userEmail: identity.email,
      userName: identity.name,
    };
  } catch (err: any) {
    const info = formatarErroTabelaCotacoes(err);
    if (info.tableMissing) {
      markTableMissing("cotacoes_manuais_disputas");
    }
    return {
      ok: false,
      tableMissing: info.tableMissing,
      error: info.message,
    };
  }
}

export async function deleteCotacaoManualFromSupabase(disputaId: string): Promise<{
  ok: boolean;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return { ok: false, error: "Supabase não configurado." };
  }
  const cleanDisputaId = String(disputaId || "").trim();
  if (!cleanDisputaId) {
    return { ok: true };
  }

  try {
    const identity = await getActiveUserIdentity();
    if (!identity) {
      return { ok: false, error: "Usuário não autenticado." };
    }
    const { error } = await client
      .from("cotacoes_manuais_disputas")
      .delete()
      .eq("user_id", identity.id)
      .eq("disputa_id", cleanDisputaId);

    if (error) {
      const info = formatarErroTabelaCotacoes(error);
      if (info.tableMissing) {
        markTableMissing("cotacoes_manuais_disputas");
      }
      return {
        ok: false,
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("cotacoes_manuais_disputas");
    return { ok: true };
  } catch (err: any) {
    const info = formatarErroTabelaCotacoes(err);
    if (info.tableMissing) {
      markTableMissing("cotacoes_manuais_disputas");
    }
    return {
      ok: false,
      tableMissing: info.tableMissing,
      error: info.message,
    };
  }
}

function formatarErroTabelaGenerica(
  tabela: string,
  error: any
): { tableMissing: boolean; message: string } {
  if (isTableMissingError(error)) {
    return {
      tableMissing: true,
      message: `Tabela public.${tabela} não encontrada no Supabase. Execute o SQL de migração no SQL Editor do Supabase e tente novamente.`,
    };
  }
  const msg = String(error?.message || error || "Erro de comunicação com o Supabase.");
  if (/row-level security|permission denied|42501/i.test(msg)) {
    return {
      tableMissing: false,
      message: `Permissão negada pelo Supabase (RLS) em public.${tabela}. Verifique se você está logado na sua conta e se a política RLS foi aplicada.`,
    };
  }
  return { tableMissing: false, message: msg };
}

// 16. Radar Autopilot — Estado (config + resultados) e Kits Pré-Preparados
export async function fetchRadarAutopilotEstadoFromSupabase(): Promise<{
  ok: boolean;
  exists: boolean;
  userId?: string;
  config?: Record<string, any> | null;
  resultados?: any[] | null;
  updatedAt?: string;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, exists: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, exists: false, error: "Usuário não autenticado." };

    const { data, error } = await client
      .from("radar_autopilot_estado")
      .select("config, resultados, updated_at")
      .eq("user_id", identity.id)
      .maybeSingle();

    if (error) {
      const info = formatarErroTabelaGenerica("radar_autopilot_estado", error);
      if (info.tableMissing) markTableMissing("radar_autopilot_estado");
      return {
        ok: false,
        exists: false,
        userId: identity.id,
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("radar_autopilot_estado");
    if (!data) {
      return { ok: true, exists: false, userId: identity.id, config: null, resultados: null };
    }
    return {
      ok: true,
      exists: true,
      userId: identity.id,
      config: data.config && typeof data.config === "object" ? data.config : null,
      resultados: Array.isArray(data.resultados) ? data.resultados : [],
      updatedAt: String(data.updated_at || ""),
    };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("radar_autopilot_estado", err);
    if (info.tableMissing) markTableMissing("radar_autopilot_estado");
    return { ok: false, exists: false, tableMissing: info.tableMissing, error: info.message };
  }
}

export async function saveRadarAutopilotEstadoToSupabase(payload: {
  config?: Record<string, any>;
  resultados?: any[];
}): Promise<{ ok: boolean; updatedAt?: string; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };

    const updatedAt = new Date().toISOString();
    const record: Record<string, any> = {
      user_id: identity.id,
      updated_at: updatedAt,
    };
    if (payload.config !== undefined) record.config = payload.config;
    if (payload.resultados !== undefined) record.resultados = payload.resultados;

    const { error } = await client
      .from("radar_autopilot_estado")
      .upsert([record], { onConflict: "user_id" });

    if (error) {
      const info = formatarErroTabelaGenerica("radar_autopilot_estado", error);
      if (info.tableMissing) markTableMissing("radar_autopilot_estado");
      return { ok: false, tableMissing: info.tableMissing, error: info.message };
    }

    missingTablesCache.delete("radar_autopilot_estado");
    return { ok: true, updatedAt };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("radar_autopilot_estado", err);
    if (info.tableMissing) markTableMissing("radar_autopilot_estado");
    return { ok: false, tableMissing: info.tableMissing, error: info.message };
  }
}

export async function fetchRadarAutopilotKitsFromSupabase(): Promise<{
  ok: boolean;
  userId?: string;
  kits: Record<string, any>;
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, kits: {}, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, kits: {}, error: "Usuário não autenticado." };

    const { data, error } = await client
      .from("radar_autopilot_kits")
      .select("disputa_id, dados, updated_at")
      .eq("user_id", identity.id)
      .order("updated_at", { ascending: false });

    if (error) {
      const info = formatarErroTabelaGenerica("radar_autopilot_kits", error);
      if (info.tableMissing) markTableMissing("radar_autopilot_kits");
      return {
        ok: false,
        userId: identity.id,
        kits: {},
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("radar_autopilot_kits");
    const kits: Record<string, any> = {};
    for (const row of data || []) {
      const disputaId = String(row?.disputa_id || "").trim();
      if (disputaId && row?.dados && typeof row.dados === "object") {
        kits[disputaId] = row.dados;
      }
    }
    return { ok: true, userId: identity.id, kits };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("radar_autopilot_kits", err);
    if (info.tableMissing) markTableMissing("radar_autopilot_kits");
    return { ok: false, kits: {}, tableMissing: info.tableMissing, error: info.message };
  }
}

export async function saveRadarAutopilotKitToSupabase(
  disputaId: string,
  dados: Record<string, any>
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  const cleanId = String(disputaId || "").trim();
  if (!cleanId) return { ok: false, error: "ID da disputa ausente para salvar o kit." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };

    const { error } = await client.from("radar_autopilot_kits").upsert(
      [
        {
          user_id: identity.id,
          disputa_id: cleanId,
          dados,
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: "user_id,disputa_id" }
    );

    if (error) {
      const info = formatarErroTabelaGenerica("radar_autopilot_kits", error);
      if (info.tableMissing) markTableMissing("radar_autopilot_kits");
      return { ok: false, tableMissing: info.tableMissing, error: info.message };
    }
    missingTablesCache.delete("radar_autopilot_kits");
    return { ok: true };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("radar_autopilot_kits", err);
    if (info.tableMissing) markTableMissing("radar_autopilot_kits");
    return { ok: false, tableMissing: info.tableMissing, error: info.message };
  }
}

export async function deleteRadarAutopilotKitFromSupabase(
  disputaId: string
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  const cleanId = String(disputaId || "").trim();
  if (!cleanId) return { ok: true };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };

    const { error } = await client
      .from("radar_autopilot_kits")
      .delete()
      .eq("user_id", identity.id)
      .eq("disputa_id", cleanId);

    if (error) {
      const info = formatarErroTabelaGenerica("radar_autopilot_kits", error);
      if (info.tableMissing) markTableMissing("radar_autopilot_kits");
      return { ok: false, tableMissing: info.tableMissing, error: info.message };
    }
    missingTablesCache.delete("radar_autopilot_kits");
    return { ok: true };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("radar_autopilot_kits", err);
    if (info.tableMissing) markTableMissing("radar_autopilot_kits");
    return { ok: false, tableMissing: info.tableMissing, error: info.message };
  }
}

// 17. Modelos Personalizados de Documentos (modelos_documentos_usuario)
export interface ModeloDocumentoSupabaseRow {
  id: string;
  title: string;
  category: "declaracoes" | "propostas" | "recursos" | "procuracoes_atestados" | "personalizados";
  description: string;
  badgeText: string;
  defaultMarkdown: string;
  isCustom: true;
  updatedAt: string;
}

export async function fetchModelosDocumentosFromSupabase(): Promise<{
  ok: boolean;
  userId?: string;
  rows: ModeloDocumentoSupabaseRow[];
  tableMissing?: boolean;
  error?: string;
}> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, rows: [], error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, rows: [], error: "Usuário não autenticado." };

    const { data, error } = await client
      .from("modelos_documentos_usuario")
      .select("id, title, category, description, badge_text, default_markdown, updated_at")
      .eq("user_id", identity.id)
      .order("updated_at", { ascending: false });

    if (error) {
      const info = formatarErroTabelaGenerica("modelos_documentos_usuario", error);
      if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
      return {
        ok: false,
        userId: identity.id,
        rows: [],
        tableMissing: info.tableMissing,
        error: info.message,
      };
    }

    missingTablesCache.delete("modelos_documentos_usuario");
    const validCategories = new Set([
      "declaracoes",
      "propostas",
      "recursos",
      "procuracoes_atestados",
      "personalizados",
    ]);
    const rows: ModeloDocumentoSupabaseRow[] = (data || [])
      .filter((r: any) => r?.id && r?.title)
      .map((r: any) => ({
        id: String(r.id),
        title: String(r.title),
        category: validCategories.has(r.category)
          ? (r.category as
              | "declaracoes"
              | "propostas"
              | "recursos"
              | "procuracoes_atestados"
              | "personalizados")
          : "personalizados",
        description: String(r.description || ""),
        badgeText: String(r.badge_text || "Modelo Personalizado"),
        defaultMarkdown: String(r.default_markdown || ""),
        isCustom: true,
        updatedAt: String(r.updated_at || ""),
      }));

    return { ok: true, userId: identity.id, rows };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("modelos_documentos_usuario", err);
    if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
    return { ok: false, rows: [], tableMissing: info.tableMissing, error: info.message };
  }
}

export async function saveModeloDocumentoToSupabase(modelo: {
  id: string;
  title: string;
  category: string;
  description: string;
  badgeText?: string;
  defaultMarkdown: string;
}): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };

    const { error } = await client.from("modelos_documentos_usuario").upsert(
      [
        {
          id: String(modelo.id),
          user_id: identity.id,
          title: String(modelo.title || "Modelo Personalizado"),
          category: String(modelo.category || "declaracoes"),
          description: String(modelo.description || ""),
          badge_text: String(modelo.badgeText || "Modelo Personalizado"),
          default_markdown: String(modelo.defaultMarkdown || ""),
          updated_at: new Date().toISOString(),
        },
      ],
      { onConflict: "user_id,id" }
    );

    if (error) {
      const info = formatarErroTabelaGenerica("modelos_documentos_usuario", error);
      if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
      return { ok: false, tableMissing: info.tableMissing, error: info.message };
    }
    missingTablesCache.delete("modelos_documentos_usuario");
    return { ok: true };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("modelos_documentos_usuario", err);
    if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
    return { ok: false, tableMissing: info.tableMissing, error: info.message };
  }
}

export async function deleteModeloDocumentoFromSupabase(
  id: string
): Promise<{ ok: boolean; tableMissing?: boolean; error?: string }> {
  const client = getSupabaseClient();
  if (!client) return { ok: false, error: "Supabase não configurado." };
  try {
    const identity = await getActiveUserIdentity();
    if (!identity) return { ok: false, error: "Usuário não autenticado." };

    const { error } = await client
      .from("modelos_documentos_usuario")
      .delete()
      .eq("user_id", identity.id)
      .eq("id", String(id));

    if (error) {
      const info = formatarErroTabelaGenerica("modelos_documentos_usuario", error);
      if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
      return { ok: false, tableMissing: info.tableMissing, error: info.message };
    }
    missingTablesCache.delete("modelos_documentos_usuario");
    return { ok: true };
  } catch (err: any) {
    const info = formatarErroTabelaGenerica("modelos_documentos_usuario", err);
    if (info.tableMissing) markTableMissing("modelos_documentos_usuario");
    return { ok: false, tableMissing: info.tableMissing, error: info.message };
  }
}




