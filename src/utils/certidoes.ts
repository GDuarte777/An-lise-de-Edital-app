import { Certificate } from "../types";

// ═══════════════════════════════════════════════════════════════════════
// REGRAS DA GESTÃO DE CERTIDÕES E PERSISTÊNCIA EXPANDIDA (INDEXEDDB)
//
// Ficam fora do componente por dois motivos concretos:
// 1. A decisão "esta certidão pode ser baixada?" é compartilhada entre cartões,
//    tabela e modal.
// 2. O localStorage do navegador tem trava rígida de ~5 MB. Gravar vários PDFs
//    em Base64 direto no localStorage lançava QuotaExceededError não tratado
//    dentro do useEffect do React e desmontava a aplicação inteira (tela preta).
//    Agora os binários Base64 são persistidos no IndexedDB (sem limite de 5 MB)
//    com espelho em memória, e o localStorage é sempre gravado com try/catch.
// ═══════════════════════════════════════════════════════════════════════

export type EstadoArquivo = "sem_arquivo" | "baixavel" | "sem_conteudo";

export function estadoArquivoCertidao(
  cert: Pick<Certificate, "fileUploaded" | "fileBase64"> & { id?: string }
): EstadoArquivo {
  if (cert?.fileBase64 || (cert?.fileUploaded && cert?.id && memoryFileStore.has(String(cert.id)))) {
    return "baixavel";
  }
  if (cert?.fileUploaded) return "sem_conteudo";
  return "sem_arquivo";
}

/** Frase que explica ao usuário por que não há o que baixar. */
export function explicacaoArquivoIndisponivel(cert: Pick<Certificate, "fileName">): string {
  const nome = cert?.fileName ? `"${cert.fileName}" ` : "";
  return (
    `O arquivo ${nome}foi registrado, mas o conteúdo não está guardado na plataforma — ` +
    "isso acontece com anexos enviados antes de a plataforma passar a armazenar o documento. " +
    "Reenvie o arquivo para poder baixá-lo quando precisar."
  );
}

// ─────────────────── Identificação de IDs legados vs. "Nova Certidão" ───────────────────

const IDS_FICTICIOS_LEGADOS = new Set([
  "cert-1",
  "cert-2",
  "cert-3",
  "contrato-social",
  "outra-certidao",
]);

/**
 * Retorna true APENAS para os 5 placeholders fictícios antigos da primeira versão,
 * preservando integralmente todas as certidões criadas pelo botão "Nova Certidão"
 * (ex.: "cert-1733512345678", UUIDs ou qualquer outro ID personalizado).
 */
export function ehIdCertidaoFicticiaLegada(id: unknown): boolean {
  const strId = String(id || "").trim();
  if (!strId) return true;
  return IDS_FICTICIOS_LEGADOS.has(strId);
}

// ─────────────────── Tombstones de certidões excluídas pelo usuário ───────────────────

const CHAVE_CERTIDOES_EXCLUIDAS = "aip_certificates_deleted_ids";

export function lerCertidoesExcluidas(): Set<string> {
  try {
    const bruto = localStorage.getItem(CHAVE_CERTIDOES_EXCLUIDAS);
    if (!bruto) return new Set();
    const parsed = JSON.parse(bruto);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function marcarCertidaoExcluida(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  try {
    const atual = lerCertidoesExcluidas();
    atual.add(strId);
    localStorage.setItem(CHAVE_CERTIDOES_EXCLUIDAS, JSON.stringify(Array.from(atual)));
  } catch {
    // ignore quota errors
  }
}

export function limparCertidaoExcluida(id: string): void {
  const strId = String(id || "").trim();
  if (!strId) return;
  try {
    const atual = lerCertidoesExcluidas();
    if (atual.delete(strId)) {
      localStorage.setItem(CHAVE_CERTIDOES_EXCLUIDAS, JSON.stringify(Array.from(atual)));
    }
  } catch {
    // ignore
  }
}

// ─────────────────── Armazenamento Expandido de Arquivos (IndexedDB) ───────────────────

export interface ArquivoCertidaoGuardado {
  fileBase64: string;
  fileName?: string;
  fileMimeType?: string;
}

const IDB_NAME = "aip_cert_files_db";
const IDB_VERSION = 1;
const IDB_STORE = "cert_files";

// Espelho em memória para acesso imediato na sessão e em ambientes de teste (jsdom)
const memoryFileStore = new Map<string, ArquivoCertidaoGuardado>();

function abrirBancoArquivos(): Promise<IDBDatabase | null> {
  if (typeof window === "undefined" || typeof window.indexedDB === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function salvarArquivoCertidaoNoIndexedDB(
  certId: string,
  arquivo: ArquivoCertidaoGuardado
): Promise<void> {
  const strId = String(certId || "").trim();
  if (!strId || !arquivo?.fileBase64) return;

  memoryFileStore.set(strId, {
    fileBase64: arquivo.fileBase64,
    fileName: arquivo.fileName,
    fileMimeType: arquivo.fileMimeType,
  });

  const db = await abrirBancoArquivos();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      store.put({
        id: strId,
        fileBase64: arquivo.fileBase64,
        fileName: arquivo.fileName || "",
        fileMimeType: arquivo.fileMimeType || "application/pdf",
        updatedAt: Date.now(),
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

export async function removerArquivoCertidaoDoIndexedDB(certId: string): Promise<void> {
  const strId = String(certId || "").trim();
  if (!strId) return;
  memoryFileStore.delete(strId);

  const db = await abrirBancoArquivos();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      store.delete(strId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve();
    }
  });
}

export async function carregarTodosArquivosCertidoesDoIndexedDB(): Promise<
  Map<string, ArquivoCertidaoGuardado>
> {
  const resultado = new Map<string, ArquivoCertidaoGuardado>(memoryFileStore);
  const db = await abrirBancoArquivos();
  if (!db) return resultado;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, "readonly");
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? req.result : [];
        for (const item of items) {
          if (item?.id && item?.fileBase64) {
            const entry: ArquivoCertidaoGuardado = {
              fileBase64: String(item.fileBase64),
              fileName: item.fileName ? String(item.fileName) : undefined,
              fileMimeType: item.fileMimeType ? String(item.fileMimeType) : undefined,
            };
            resultado.set(String(item.id), entry);
            memoryFileStore.set(String(item.id), entry);
          }
        }
        db.close();
        resolve(resultado);
      };
      req.onerror = () => {
        db.close();
        resolve(resultado);
      };
    } catch {
      try {
        db.close();
      } catch {
        // ignore
      }
      resolve(resultado);
    }
  });
}

export function obterArquivoCertidaoEmMemoria(certId: string): ArquivoCertidaoGuardado | undefined {
  return memoryFileStore.get(String(certId || "").trim());
}

// ─────────────────── Sanitização e Persistência Segura no localStorage ───────────────────

export const CHAVE_LOCALSTORAGE_CERTIDOES = "aip_certificates";
// Acima de ~120 KB por arquivo, o Base64 vai apenas para o IndexedDB e o
// localStorage guarda somente os metadados leves, evitando QuotaExceededError.
const LIMITE_BASE64_INLINE_CHARS = 120_000;

export function sanitizarCertidao(
  raw: any,
  evaluateStatusFn?: (expirationDate: string) => "expired" | "expiring_soon" | "valid"
): Certificate {
  const id = String(raw?.id || `cert-${Date.now()}`).trim();
  const explicitNotUploaded = raw?.fileUploaded === false && !raw?.fileBase64;
  const memFile = explicitNotUploaded ? undefined : memoryFileStore.get(id);
  const fileBase64 =
    typeof raw?.fileBase64 === "string" && raw.fileBase64.length > 0
      ? raw.fileBase64
      : memFile?.fileBase64 || undefined;
  const fileName =
    typeof raw?.fileName === "string" && raw.fileName.trim().length > 0
      ? raw.fileName
      : memFile?.fileName || undefined;
  const fileMimeType =
    typeof raw?.fileMimeType === "string" && raw.fileMimeType.trim().length > 0
      ? raw.fileMimeType
      : memFile?.fileMimeType || undefined;

  if (typeof raw?.fileBase64 === "string" && raw.fileBase64.length > 0) {
    memoryFileStore.set(id, { fileBase64: raw.fileBase64, fileName, fileMimeType });
  }

  const fileUploaded = Boolean(raw?.fileUploaded || fileBase64);
  const expirationDate = typeof raw?.expirationDate === "string" ? raw.expirationDate : "";
  const emissionDate = typeof raw?.emissionDate === "string" ? raw.emissionDate : "";
  const rawStatus =
    raw?.status === "expired" || raw?.status === "expiring_soon" || raw?.status === "valid"
      ? raw.status
      : "valid";

  const status =
    fileUploaded && expirationDate && evaluateStatusFn
      ? evaluateStatusFn(expirationDate)
      : rawStatus;

  return {
    id,
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name : "Certidão sem título",
    emissionDate,
    expirationDate,
    status,
    notes: typeof raw?.notes === "string" ? raw.notes : "",
    fileUploaded,
    fileName,
    fileBase64,
    fileMimeType,
    documentMatchesRow:
      typeof raw?.documentMatchesRow === "boolean" ? raw.documentMatchesRow : undefined,
    validationFeedback:
      typeof raw?.validationFeedback === "string" ? raw.validationFeedback : undefined,
  };
}

/**
 * Grava as certidões no localStorage COM PROTEÇÃO TOTAL contra QuotaExceededError
 * e sincroniza qualquer arquivo Base64 no IndexedDB para que nunca se perca.
 */
export function salvarCertidoesNoCacheLocal(certs: Certificate[]): void {
  if (!Array.isArray(certs)) return;

  // 1. Garante que todo arquivo Base64 presente em memória vá para o IndexedDB
  for (const cert of certs) {
    if (cert?.id && cert?.fileBase64) {
      void salvarArquivoCertidaoNoIndexedDB(cert.id, {
        fileBase64: cert.fileBase64,
        fileName: cert.fileName,
        fileMimeType: cert.fileMimeType,
      });
    }
  }

  // 2. Prepara versão leve para o localStorage (remove Base64 pesados > 120 KB)
  const versaoLeve = certs.map((c) => {
    if (c?.fileBase64 && c.fileBase64.length > LIMITE_BASE64_INLINE_CHARS) {
      const { fileBase64: _omit, ...resto } = c;
      return { ...resto, fileUploaded: true };
    }
    return c;
  });

  try {
    localStorage.setItem(CHAVE_LOCALSTORAGE_CERTIDOES, JSON.stringify(versaoLeve));
  } catch {
    // 3. Fallback se ainda assim o localStorage estiver cheio por outros dados:
    // grava apenas metadados sem nenhum fileBase64 (os arquivos já estão no IndexedDB).
    try {
      const apenasMetadados = certs.map(({ fileBase64: _omit, ...resto }) => ({
        ...resto,
        fileUploaded: Boolean(resto.fileUploaded || _omit),
      }));
      localStorage.setItem(CHAVE_LOCALSTORAGE_CERTIDOES, JSON.stringify(apenasMetadados));
    } catch (err2) {
      console.warn("Aviso: cota do localStorage atingida; certidões mantidas no IndexedDB e Supabase.", err2);
    }
  }
}

/**
 * Mescla de forma não-destrutiva:
 * 1. Todas as certidões retornadas pelo Supabase (incluindo "Nova Certidão" `cert-<timestamp>`)
 * 2. Certidões locais ainda não presentes no banco
 * 3. As 16 certidões padrão (`initialCerts`)
 * Hidratando `fileBase64` a partir do banco, cache local ou IndexedDB.
 */
export function mesclarCertidoesBancoELocal(
  dbCerts: any[],
  localCerts: Certificate[],
  initialCerts: Certificate[],
  evaluateStatusFn: (expirationDate: string) => "expired" | "expiring_soon" | "valid",
  arquivosIdb?: Map<string, ArquivoCertidaoGuardado>
): { merged: Certificate[]; pendentesParaSubir: Certificate[] } {
  const excluidas = lerCertidoesExcluidas();
  const standardMap = new Map(initialCerts.map((c) => [c.id, c]));
  const localMap = new Map(
    (localCerts || [])
      .filter((c) => c?.id && !ehIdCertidaoFicticiaLegada(c.id) && !excluidas.has(c.id))
      .map((c) => [c.id, c])
  );

  const dbValidas = (dbCerts || []).filter(
    (d) => d?.id && !ehIdCertidaoFicticiaLegada(d.id) && !excluidas.has(String(d.id))
  );
  const dbMap = new Map(dbValidas.map((d) => [String(d.id), d]));

  const pendentesParaSubir: Certificate[] = [];
  localMap.forEach((localCert, id) => {
    // Só sobe para o banco certidões personalizadas ou padrão que já tenham arquivo/edição
    const isStandard = standardMap.has(id);
    if (!dbMap.has(id) && (!isStandard || localCert.fileUploaded || localCert.expirationDate)) {
      pendentesParaSubir.push(localCert);
    }
  });

  const hidratar = (base: any, id: string): Certificate => {
    const local = localMap.get(id);
    const standard = standardMap.get(id);
    const hasUploadedFlag =
      base?.fileUploaded !== undefined
        ? Boolean(base.fileUploaded || base?.fileBase64)
        : Boolean(local?.fileUploaded || local?.fileBase64);

    const idbFile = hasUploadedFlag ? arquivosIdb?.get(id) || memoryFileStore.get(id) : undefined;

    const fileBase64 =
      base?.fileBase64 ||
      (hasUploadedFlag ? local?.fileBase64 || idbFile?.fileBase64 : undefined) ||
      undefined;
    const fileName =
      base?.fileName || (hasUploadedFlag ? local?.fileName || idbFile?.fileName : "") || "";
    const fileMimeType =
      base?.fileMimeType ||
      (hasUploadedFlag ? local?.fileMimeType || idbFile?.fileMimeType : undefined) ||
      undefined;
    const fileUploaded = Boolean(hasUploadedFlag || fileBase64);

    const expirationDate = base?.expirationDate || local?.expirationDate || "";
    const emissionDate = base?.emissionDate || local?.emissionDate || "";

    return sanitizarCertidao(
      {
        ...standard,
        ...local,
        ...base,
        id,
        name: base?.name || local?.name || standard?.name || "Certidão",
        notes: base?.notes ?? local?.notes ?? standard?.notes ?? "",
        emissionDate,
        expirationDate,
        fileUploaded,
        fileName,
        fileBase64,
        fileMimeType,
      },
      evaluateStatusFn
    );
  };

  const resultadoMap = new Map<string, Certificate>();

  // 1. Primeiro preserva a ordem atual de localCerts (se existir), atualizando com dados do banco
  for (const local of localCerts || []) {
    if (!local?.id || ehIdCertidaoFicticiaLegada(local.id) || excluidas.has(local.id)) continue;
    const dbRow = dbMap.get(local.id);
    resultadoMap.set(local.id, hidratar(dbRow || local, local.id));
  }

  // 2. Adiciona todas as certidões vindas do Supabase que não estavam em localCerts
  //    (ex.: certidões criadas via "Nova Certidão" recuperadas do banco!)
  const recuperadasDoBanco: Certificate[] = [];
  for (const dbRow of dbValidas) {
    const id = String(dbRow.id);
    if (!resultadoMap.has(id)) {
      recuperadasDoBanco.push(hidratar(dbRow, id));
    }
  }

  // 3. Garante que as certidões padrão não excluídas pelo usuário estejam presentes
  const padroesFaltantes: Certificate[] = [];
  for (const std of initialCerts) {
    if (!excluidas.has(std.id) && !resultadoMap.has(std.id) && !recuperadasDoBanco.some((r) => r.id === std.id)) {
      padroesFaltantes.push(hidratar(std, std.id));
    }
  }

  // Coloca as certidões recuperadas do banco no topo para visibilidade imediata
  const combinadas = [
    ...recuperadasDoBanco,
    ...Array.from(resultadoMap.values()),
    ...padroesFaltantes,
  ];

  return { merged: combinadas, pendentesParaSubir };
}

// ─────────────────────────── validação do formulário ───────────────────────────

export interface DadosFormularioCertidao {
  name: string;
  emissionDate: string;
  expirationDate: string;
  notes?: string;
}

/** Erros por campo; objeto vazio significa formulário válido. */
export type ErrosFormularioCertidao = Partial<Record<"name" | "emissionDate" | "expirationDate", string>>;

/** Interpreta "AAAA-MM-DD" como dia local, sem o deslocamento de fuso do parser nativo. */
function parseDataLocal(valor: string): Date | null {
  const m = String(valor || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d;
}

export function validarFormularioCertidao(dados: DadosFormularioCertidao): ErrosFormularioCertidao {
  const erros: ErrosFormularioCertidao = {};

  if (!dados.name || !dados.name.trim()) {
    erros.name = "Informe o nome da certidão.";
  }

  const emissao = parseDataLocal(dados.emissionDate);
  const vencimento = parseDataLocal(dados.expirationDate);

  if (dados.emissionDate && !emissao) erros.emissionDate = "Data de emissão inválida.";
  if (dados.expirationDate && !vencimento) erros.expirationDate = "Data de vencimento inválida.";

  if (emissao && vencimento && vencimento.getTime() < emissao.getTime()) {
    erros.expirationDate = "O vencimento não pode ser anterior à emissão.";
  }

  return erros;
}

export function formularioCertidaoValido(dados: DadosFormularioCertidao): boolean {
  return Object.keys(validarFormularioCertidao(dados)).length === 0;
}

// ─────────────────────────── prévia do vencimento ───────────────────────────

export interface PreviaVencimento {
  tom: "neutro" | "valido" | "atencao" | "vencido";
  texto: string;
  dias: number | null;
}

export function previaVencimento(expirationDate: string, hoje: Date = new Date()): PreviaVencimento {
  const vencimento = parseDataLocal(expirationDate);
  if (!vencimento) {
    return { tom: "neutro", texto: "Sem data de vencimento — a certidão não entra no controle de prazos.", dias: null };
  }

  const inicioHoje = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  const dias = Math.ceil((vencimento.getTime() - inicioHoje.getTime()) / 86400000);
  const formatada = vencimento.toLocaleDateString("pt-BR");

  if (dias < 0) {
    return { tom: "vencido", texto: `Vencida desde ${formatada} (${Math.abs(dias)} dia(s)).`, dias };
  }
  if (dias === 0) {
    return { tom: "atencao", texto: `Vence hoje (${formatada}).`, dias };
  }
  if (dias <= 15) {
    return { tom: "atencao", texto: `Vence em ${dias} dia(s), em ${formatada}.`, dias };
  }
  return { tom: "valido", texto: `Válida por mais ${dias} dia(s), até ${formatada}.`, dias };
}

/** Formata data YYYY-MM-DD ou ISO com segurança para exibição sem crash em valores inválidos. */
export function formatarDataCertidaoSegura(dateStr?: string): string {
  if (!dateStr || typeof dateStr !== "string" || !dateStr.trim()) return "Sem Venc.";
  const local = parseDataLocal(dateStr);
  if (local) {
    const dd = String(local.getDate()).padStart(2, "0");
    const mm = String(local.getMonth() + 1).padStart(2, "0");
    const yyyy = local.getFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  const dt = new Date(dateStr);
  if (!isNaN(dt.getTime())) {
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const yyyy = dt.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }
  return dateStr;
}
