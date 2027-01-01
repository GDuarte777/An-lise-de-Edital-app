import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ListTodo,
  Lock,
  Plus,
  RefreshCw,
  X,
  XCircle,
} from "lucide-react";
import {
  AGENT_DEF_BY_KEY,
  AGENT_TASK_STATUS_COLORS,
  AGENT_TASK_STATUS_LABELS,
  AGENTS_CATALOG,
  BRAIN_STATE_LABELS,
  BrainConnectionState,
  DbAgentTaskRow,
  OfficialAgentKey,
} from "../../office/types";
import { canCancelAgentTask, NewAgentTaskInput } from "../../office/officeConfigStore";

interface OfficeTasksDrawerProps {
  open: boolean;
  onClose: () => void;
  brainState: BrainConnectionState;
  brainAuthorized: boolean;
  tasks: DbAgentTaskRow[];
  loading: boolean;
  onRefresh: () => Promise<void>;
  onCreateTask: (input: NewAgentTaskInput) => Promise<{ ok: boolean; error?: string }>;
  onCancelTask: (task: DbAgentTaskRow) => Promise<{ ok: boolean; error?: string }>;
}

type TaskFilter = "all" | "active" | "completed" | "failed";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function priorityLabel(p: number | null | undefined): string {
  switch (p) {
    case 1:
      return "P1 · Crítica";
    case 2:
      return "P2 · Alta";
    case 4:
      return "P4 · Baixa";
    case 5:
      return "P5 · Mínima";
    default:
      return "P3 · Normal";
  }
}

export const OfficeTasksDrawer: React.FC<OfficeTasksDrawerProps> = ({
  open,
  onClose,
  brainState,
  brainAuthorized,
  tasks,
  loading,
  onRefresh,
  onCreateTask,
  onCancelTask,
}) => {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [agentKey, setAgentKey] = useState<OfficialAgentKey | "">("");
  const [priority, setPriority] = useState<number>(3);
  const [submitting, setSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [filter, setFilter] = useState<TaskFilter>("all");

  useEffect(() => {
    if (!open) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const counts = useMemo(() => {
    let queued = 0;
    let running = 0;
    let completed = 0;
    let failed = 0;
    for (const t of tasks) {
      if (t.status === "queued") queued++;
      else if (t.status === "running") running++;
      else if (t.status === "completed") completed++;
      else if (t.status === "failed") failed++;
    }
    return { queued, running, active: queued + running, completed, failed };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    if (filter === "active") {
      return tasks.filter((t) => t.status === "queued" || t.status === "running");
    }
    if (filter === "completed") {
      return tasks.filter((t) => t.status === "completed");
    }
    if (filter === "failed") {
      return tasks.filter((t) => t.status === "failed" || t.status === "cancelled");
    }
    return tasks;
  }, [tasks, filter]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!brainAuthorized || submitting) return;

    setSubmitting(true);
    setFeedback(null);
    const res = await onCreateTask({
      title,
      description,
      agent_key: agentKey || null,
      priority,
    });
    setSubmitting(false);

    if (!res.ok) {
      setFeedback({ type: "err", text: res.error || "Não foi possível enfileirar a tarefa." });
      return;
    }

    setTitle("");
    setDescription("");
    setAgentKey("");
    setPriority(3);
    setFeedback({ type: "ok", text: "Tarefa enviada para a fila (queued) com sucesso." });
  };

  const handleCancel = async (task: DbAgentTaskRow) => {
    if (!canCancelAgentTask(task) || cancellingId) return;
    setCancellingId(task.id);
    setFeedback(null);
    const res = await onCancelTask(task);
    setCancellingId(null);
    if (!res.ok) {
      setFeedback({ type: "err", text: res.error || "Não foi possível cancelar a tarefa." });
    } else {
      setFeedback({ type: "ok", text: `Tarefa "${task.title}" cancelada.` });
    }
  };

  return (
    <div className="absolute inset-0 z-40 flex justify-end">
      {/* Backdrop sólido translúcido sem backdrop-blur para não degradar WebGL */}
      <div
        className="absolute inset-0 bg-slate-950/65"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Fila de tarefas do escritório"
        className="relative z-10 flex h-full w-full max-w-[460px] flex-col border-l border-white/15 bg-[#0b1322] text-slate-100 shadow-2xl"
      >
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 px-4 py-3.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <ListTodo className="size-4 shrink-0 text-emerald-400" />
              <h2 className="truncate text-sm font-bold text-white">Fila de Tarefas</h2>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
                {counts.queued} na fila · {counts.running} em execução
              </span>
            </div>
            <p className="mt-1 truncate text-[11px] text-slate-400">
              {BRAIN_STATE_LABELS[brainState]}
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void onRefresh()}
              disabled={loading}
              title="Recarregar fila do Supabase"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              title="Fechar fila de tarefas"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Corpo com scroll */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 space-y-4">
          {/* Bloco de criação de tarefa */}
          {!brainAuthorized ? (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-100">
              <div className="flex items-start gap-2.5">
                <Lock className="mt-0.5 size-4 shrink-0 text-amber-300" />
                <div className="space-y-1">
                  <div className="font-bold text-amber-200">
                    Envio bloqueado — Cérebro desligado
                  </div>
                  <p className="text-[11px] leading-relaxed text-amber-100/90">
                    A autorização do cérebro é individual por conta autenticada. Enquanto{" "}
                    <code className="rounded bg-black/30 px-1 text-[10px]">
                      gabriel_authorized
                    </code>{" "}
                    e{" "}
                    <code className="rounded bg-black/30 px-1 text-[10px]">
                      account_authorized
                    </code>{" "}
                    não estiverem ativos (sem revogação), o envio de tarefas permanece bloqueado.
                  </p>
                </div>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleSubmit}
              className="space-y-2.5 rounded-xl border border-white/10 bg-[#101c30] p-3.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                  Nova tarefa para a equipe
                </span>
                {brainState === "no_signal" && (
                  <span className="text-[10px] font-medium text-amber-300">
                    Cérebro sem sinal recente — ficará na fila
                  </span>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Título da tarefa *
                </label>
                <input
                  type="text"
                  required
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Conferir edital 42/2026 e validar preço-piso"
                  className="w-full rounded-lg border border-white/15 bg-[#09111f] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400/70 focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-300">
                  Descrição / instruções
                </label>
                <textarea
                  rows={2}
                  maxLength={1200}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Detalhes, número do PNCP, itens prioritários ou prazo..."
                  className="w-full resize-none rounded-lg border border-white/15 bg-[#09111f] px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-emerald-400/70 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    Agente responsável
                  </label>
                  <select
                    value={agentKey}
                    onChange={(e) => setAgentKey(e.target.value as OfficialAgentKey | "")}
                    className="w-full rounded-lg border border-white/15 bg-[#09111f] px-2 py-1.5 text-xs text-white focus:border-emerald-400/70 focus:outline-none"
                  >
                    <option value="">Geral (Chefe distribui)</option>
                    {AGENTS_CATALOG.map((ag) => (
                      <option key={ag.agentKey} value={ag.agentKey}>
                        {ag.role}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-300">
                    Prioridade
                  </label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(Number(e.target.value))}
                    className="w-full rounded-lg border border-white/15 bg-[#09111f] px-2 py-1.5 text-xs text-white focus:border-emerald-400/70 focus:outline-none"
                  >
                    <option value={1}>1 · Crítica</option>
                    <option value={2}>2 · Alta</option>
                    <option value={3}>3 · Normal</option>
                    <option value={4}>4 · Baixa</option>
                    <option value={5}>5 · Mínima</option>
                  </select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-400">
                  Criada sempre como <strong className="text-slate-200">Na fila (queued)</strong>
                </span>
                <button
                  type="submit"
                  disabled={submitting || !title.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Plus className="size-3.5" />
                  {submitting ? "Enviando..." : "Enfileirar tarefa"}
                </button>
              </div>
            </form>
          )}

          {feedback && (
            <div
              className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs ${
                feedback.type === "ok"
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-red-500/40 bg-red-500/10 text-red-200"
              }`}
            >
              {feedback.type === "ok" ? (
                <CheckCircle2 className="mt-0.5 size-3.5 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
          )}

          {/* Filtros da lista */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Tarefas recentes ({filteredTasks.length})
            </span>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: "all", label: "Todas" },
                  { id: "active", label: `Ativas (${counts.active})` },
                  { id: "completed", label: `Concluídas (${counts.completed})` },
                  { id: "failed", label: "Falhas/Canc." },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id)}
                  className={`rounded-md px-2 py-1 text-[10px] font-semibold transition-colors ${
                    filter === tab.id
                      ? "bg-emerald-500/20 text-emerald-200 border border-emerald-400/40"
                      : "bg-white/5 text-slate-400 border border-white/10 hover:text-white"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Lista de tarefas */}
          {filteredTasks.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-4 py-8 text-center text-xs text-slate-400">
              Nenhuma tarefa encontrada nesta visualização.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredTasks.map((task) => {
                const stColor = AGENT_TASK_STATUS_COLORS[task.status] || AGENT_TASK_STATUS_COLORS.queued;
                const stLabel = AGENT_TASK_STATUS_LABELS[task.status] || task.status;
                const agentDef =
                  task.agent_key && task.agent_key in AGENT_DEF_BY_KEY
                    ? AGENT_DEF_BY_KEY[task.agent_key as OfficialAgentKey]
                    : null;
                const allowCancel = canCancelAgentTask(task);

                return (
                  <article
                    key={task.id}
                    className="rounded-xl border border-white/10 bg-[#101a2d] p-3 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-xs font-bold leading-snug text-white break-words">
                        {task.title}
                      </h3>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold"
                        style={{
                          color: stColor.css,
                          backgroundColor: stColor.bg,
                          border: `1px solid ${stColor.border}`,
                        }}
                      >
                        {stLabel}
                      </span>
                    </div>

                    {task.description && (
                      <p className="text-[11px] leading-relaxed text-slate-300 break-words">
                        {task.description}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
                      <span>
                        Cargo:{" "}
                        <strong className="text-slate-200">
                          {agentDef ? agentDef.role : task.agent_key || "Geral / Chefe"}
                        </strong>
                      </span>
                      <span>{priorityLabel(task.priority)}</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3" />
                        {formatDateTime(task.created_at)}
                      </span>
                    </div>

                    {task.result && (
                      <div className="rounded-lg border border-sky-400/25 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-100 break-words">
                        <span className="font-semibold text-sky-300">Resultado: </span>
                        {task.result}
                      </div>
                    )}

                    {task.error && (
                      <div className="rounded-lg border border-red-400/30 bg-red-500/10 px-2.5 py-1.5 text-[11px] text-red-200 break-words">
                        <span className="font-semibold text-red-300">Erro: </span>
                        {task.error}
                      </div>
                    )}

                    {allowCancel && (
                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          disabled={cancellingId === task.id}
                          onClick={() => void handleCancel(task)}
                          className="inline-flex items-center gap-1 rounded-md border border-red-400/35 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/20 disabled:opacity-50"
                        >
                          <XCircle className="size-3.5" />
                          {cancellingId === task.id ? "Cancelando..." : "Cancelar na fila"}
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
