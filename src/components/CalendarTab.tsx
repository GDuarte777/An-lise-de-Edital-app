import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays, ChevronLeft, ChevronRight, ExternalLink, Filter, Landmark, AlertCircle, CalendarPlus,
  Plus, Pencil, Trash2, Link2, MessageSquarePlus, CalendarX, Sparkles, FileText, CheckCircle,
  BriefcaseBusiness, ShieldAlert, Calculator, Trophy
} from "lucide-react";
import { DisputaRow, DisputaStatus, DisputaStatusType, EditalAnalysis } from "../types";
import {
  fetchDisputasComStatus,
  fetchStatusDisputasFromSupabase,
  subscribeToSupabaseTable,
  saveDisputaToSupabase,
  deleteDisputaFromSupabase,
  generateUUID,
  definirDisputaNoCalendarioLocal,
  lerDisputasForaDoCalendario
} from "../utils/supabaseClient";
import { abrirChatDaDisputa } from "../utils/chatDisputa";
import {
  validarDisputaManual,
  criarDisputaManual,
  aplicarEdicaoManual,
  dadosDeDisputa,
  separarDataHora,
  ehLinkPncpOficial,
  DadosDisputaManual,
  ErrosDisputaManual
} from "../utils/disputaManual";
import { parseDisputaDate, getContrastTextColor } from "../utils/disputaDates";
import {
  marcarDisputaPendenteSync,
  limparDisputaPendenteSync,
  marcarDisputaExcluida,
  lerDisputasExcluidas,
  mesclarDisputasComPendentesLocais,
  lerDisputasVerificadas,
  definirDisputaVerificadaLocal,
  lerDisputasAnalisadasPorIA,
  ehDisputaAnalisadaPorIA,
  obterRiscoArmadilhasDisputa,
} from "../utils/disputaSync";
import {
  buscarKitPrePreparado,
  gerarKitPrePreparado,
  salvarKitPrePreparado,
  sincronizarKitsAutopilotComSupabase,
  type KitPrePreparadoDisputa,
} from "../utils/autopilotIntelligence";
import { baixarIcsDeDisputas, contarDisputasExportaveis } from "../utils/icsExport";
import { useEditalHistory } from "../utils/editalHistory";
import { extrairNumeroEdital } from "../utils/identificacaoEdital";
import { extrairValorEstimadoDoEdital } from "../utils/dossieExecutivo";
import { encontrarEditalDaDisputa } from "../utils/disputaDossie";
import DisputaDateTag from "./DisputaDateTag";
import AutopilotKitModal from "./AutopilotKitModal";
import DisputaManualQuoteModal from "./DisputaManualQuoteModal";
import {
  COTACOES_MANUAIS_EVENT,
  type CotacaoManualDisputa,
  calcularMetricasOfertaExcel,
  calcularResumoCotacaoManual,
  carregarTodasCotacoesManuais,
  marcarProdutoVencedorCotacao,
  removerCotacaoManual,
  removerCotacaoManualNoServidor,
  salvarCotacaoManual,
  salvarCotacaoManualNoServidor,
  sincronizarCotacoesManuaisComServidor,
} from "../utils/cotacaoManualDisputa";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Badge } from "./ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Textarea } from "./ui/textarea";

interface CalendarTabProps {
  onNavigateToDisputas?: () => void;
  externalDisputas?: DisputaRow[];
  externalStatusTypes?: DisputaStatusType[];
  externalStatusFilter?: string;
  onExternalStatusFilterChange?: (newFilter: string) => void;
  onExternalStatusChange?: (id: string, newStatus: DisputaStatus) => void;
  onExternalToggleCalendario?: (id: string) => void;
  onExternalToggleVerificado?: (id: string) => void;
  onExternalDeleteDisputa?: (id: string) => Promise<void> | void;
  onVerDossie?: (row: DisputaRow) => void;
  disputasComDossie?: Set<string>;
  onExternalApplyCotacaoTargets?: (
    disputaId: string,
    valores: { nossoValorAlvo: number; valorMinimoPiso: number }
  ) => void;
}

const DEFAULT_CALENDAR_STATUS_TYPES: DisputaStatusType[] = [
  { id: "status-default-0", label: "Agendada", color: "#64748b", position: 0 },
  { id: "status-default-1", label: "Em Disputa", color: "#f59e0b", position: 1 },
  { id: "status-default-2", label: "Vencida", color: "#22c55e", position: 2 },
  { id: "status-default-3", label: "Em Recurso", color: "#8b5cf6", position: 3 },
  { id: "status-default-4", label: "Homologada", color: "#10b981", position: 4 },
  { id: "status-default-5", label: "Perdida", color: "#ef4444", position: 5 },
  { id: "status-default-6", label: "Cancelada", color: "#71717a", position: 6 }
];

const WEEKDAY_LABELS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];

const formatBRL = (value: number) =>
  (value || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

// Chave estável por dia de calendário local (evita o deslocamento de fuso
// horário que toISOString() introduziria).
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function isSameDay(a: Date, b: Date): boolean {
  return dayKey(a) === dayKey(b);
}

// Gera as células do mês (7 colunas), completando com dias do mês anterior/
// seguinte só o necessário para fechar semanas inteiras — sem linha extra fixa.
function getCalendarCells(monthDate: Date): { date: Date; inMonth: boolean }[] {
  const year = monthDate.getFullYear();
  const month = monthDate.getMonth();
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const daysInPrevMonth = new Date(year, month, 0).getDate();

  const cells: { date: Date; inMonth: boolean }[] = [];
  for (let i = firstWeekday - 1; i >= 0; i--) {
    cells.push({ date: new Date(year, month - 1, daysInPrevMonth - i), inMonth: false });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    cells.push({ date: new Date(year, month, d), inMonth: true });
  }
  while (cells.length % 7 !== 0) {
    const next = new Date(cells[cells.length - 1].date);
    next.setDate(next.getDate() + 1);
    cells.push({ date: next, inMonth: false });
  }
  return cells;
}

export default function CalendarTab({
  onNavigateToDisputas,
  externalDisputas,
  externalStatusTypes,
  externalStatusFilter,
  onExternalStatusFilterChange,
  onExternalStatusChange,
  onExternalToggleCalendario,
  onExternalToggleVerificado,
  onExternalDeleteDisputa,
  onVerDossie,
  disputasComDossie,
  onExternalApplyCotacaoTargets,
}: CalendarTabProps) {
  const [internalStatusTypes, setStatusTypes] = useState<DisputaStatusType[]>(() => {
    const saved = localStorage.getItem("aip_disputas_status_types");
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      } catch (e) {
        console.error(e);
      }
    }
    return DEFAULT_CALENDAR_STATUS_TYPES;
  });

  const [internalDisputas, setDisputas] = useState<DisputaRow[]>(() => {
    const saved = localStorage.getItem("aip_disputas_sheet");
    const foraDoCalendario = lerDisputasForaDoCalendario();
    const excluidas = lerDisputasExcluidas();
    const verificadas = lerDisputasVerificadas();
    const analisadasIa = lerDisputasAnalisadasPorIA();
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((r: any) => r?.id && !excluidas.has(r.id))
            .map((r: any) => ({
              ...r,
              noCalendario: typeof r.noCalendario === "boolean" ? r.noCalendario : !foraDoCalendario.has(r.id),
              verificado: typeof r.verificado === "boolean" ? r.verificado : verificadas.has(String(r.id)),
              analisadoPorIA: ehDisputaAnalisadaPorIA(r, analisadasIa),
            }));
        }
      } catch (e) {
        console.error(e);
      }
    }
    return [];
  });

  const [internalStatusFilter, setInternalStatusFilter] = useState<string>("Todas");
  const statusTypes = externalStatusTypes && externalStatusTypes.length > 0 ? externalStatusTypes : internalStatusTypes;
  const disputas = externalDisputas || internalDisputas;
  const statusFilter = externalStatusFilter !== undefined ? externalStatusFilter : internalStatusFilter;
  const setStatusFilter = (val: string) => {
    setInternalStatusFilter(val);
    onExternalStatusFilterChange?.(val);
  };
  const [currentMonth, setCurrentMonth] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [selectedDay, setSelectedDay] = useState<Date | null>(null);
  const [disputaParaExcluir, setDisputaParaExcluir] = useState<DisputaRow | null>(null);
  const [excluindoDisputa, setExcluindoDisputa] = useState(false);
  const [kitModalAberto, setKitModalAberto] = useState<KitPrePreparadoDisputa | null>(null);
  const [cotacoesManuais, setCotacoesManuais] = useState<Record<string, CotacaoManualDisputa>>(
    () => carregarTodasCotacoesManuais()
  );
  const [disputaCotacaoAtiva, setDisputaCotacaoAtiva] = useState<DisputaRow | null>(null);

  useEffect(() => {
    const syncCotacoesLocais = () => setCotacoesManuais(carregarTodasCotacoesManuais());
    window.addEventListener(COTACOES_MANUAIS_EVENT, syncCotacoesLocais);
    window.addEventListener("storage", syncCotacoesLocais);

    let ativo = true;
    const syncCotacoesServidor = () => {
      void sincronizarCotacoesManuaisComServidor()
        .then((res) => {
          if (ativo && res.ok) {
            setCotacoesManuais(res.cotacoes);
          }
        })
        .catch(() => {});
      void sincronizarKitsAutopilotComSupabase().catch(() => {});
    };
    syncCotacoesServidor();
    window.addEventListener("focus", syncCotacoesServidor);
    window.addEventListener("aip_sync_disputas", syncCotacoesServidor);

    const unsubscribeCotacoes = subscribeToSupabaseTable(
      "cotacoes_manuais_disputas",
      () => syncCotacoesServidor()
    );
    const unsubscribeKits = subscribeToSupabaseTable(
      "radar_autopilot_kits",
      () => {
        void sincronizarKitsAutopilotComSupabase().catch(() => {});
      }
    );

    return () => {
      ativo = false;
      unsubscribeCotacoes();
      unsubscribeKits();
      window.removeEventListener("focus", syncCotacoesServidor);
      window.removeEventListener("aip_sync_disputas", syncCotacoesServidor);
      window.removeEventListener(COTACOES_MANUAIS_EVENT, syncCotacoesLocais);
      window.removeEventListener("storage", syncCotacoesLocais);
    };
  }, []);

  const handleSalvarCotacaoManual = useCallback(
    async (
      cotacao: CotacaoManualDisputa,
      cotacaoAnterior?: CotacaoManualDisputa | null
    ) => {
      const res = await salvarCotacaoManualNoServidor(cotacao, cotacaoAnterior);
      if (res.ok && res.todas) {
        setCotacoesManuais(res.todas);
      }
      return {
        ok: res.ok,
        error: res.error,
        cotacaoSalva: res.cotacaoSalva,
      };
    },
    []
  );

  const handleRemoverCotacaoManual = useCallback(async (disputaId: string) => {
    const res = await removerCotacaoManualNoServidor(disputaId);
    if (res.ok && res.todas) {
      setCotacoesManuais(res.todas);
    }
    return { ok: res.ok, error: res.error };
  }, []);

  const handleMarcarVencedorCotacao = useCallback((disputaId: string, ofertaId: string) => {
    setCotacoesManuais(marcarProdutoVencedorCotacao(disputaId, ofertaId));
  }, []);

  const handleAlternarVencedorRapido = useCallback(
    (disputaId: string) => {
      const cot = cotacoesManuais[disputaId];
      if (!cot || cot.ofertas.length === 0) return;
      if (!cot.ofertaSelecionadaId) {
        const resumoAtual = calcularResumoCotacaoManual(cot, 0);
        const alvoId = resumoAtual.ofertaPrincipal?.id || cot.ofertas[0].id;
        setCotacoesManuais(marcarProdutoVencedorCotacao(disputaId, alvoId));
        return;
      }
      if (cot.ofertas.length === 1) {
        const atualizada = { ...cot, ofertaSelecionadaId: null };
        setCotacoesManuais(salvarCotacaoManual(atualizada));
        void salvarCotacaoManualNoServidor(atualizada, cot).catch(() => {});
        return;
      }
      const idx = cot.ofertas.findIndex((o) => o.id === cot.ofertaSelecionadaId);
      const proxima = cot.ofertas[(idx + 1) % cot.ofertas.length];
      setCotacoesManuais(marcarProdutoVencedorCotacao(disputaId, proxima.id));
    },
    [cotacoesManuais]
  );

  const handleAplicarAlvosCotacaoCalendario = useCallback(
    (disputaId: string, valores: { nossoValorAlvo: number; valorMinimoPiso: number }) => {
      if (onExternalApplyCotacaoTargets) {
        onExternalApplyCotacaoTargets(disputaId, valores);
        return;
      }
      const alvo = disputas.find((r) => r.id === disputaId);
      if (!alvo) return;
      const atualizada: DisputaRow = {
        ...alvo,
        nossoValorAlvo: valores.nossoValorAlvo,
        valorMinimoPiso: valores.valorMinimoPiso,
      };
      setDisputas((prev) => {
        const nova = prev.map((r) => (r.id === disputaId ? atualizada : r));
        localStorage.setItem("aip_disputas_sheet", JSON.stringify(nova));
        return nova;
      });
      void saveDisputaToSupabase(atualizada).catch(() => {});
      window.dispatchEvent(new Event("aip_sync_disputas"));
    },
    [disputas, onExternalApplyCotacaoTargets]
  );

  const abrirKitDaDisputa = useCallback((row: DisputaRow) => {
    const salvo = buscarKitPrePreparado([
      row.id,
      row.autopilotDisputaId,
      row.numeroLicitacao,
      row.linkPNCP,
    ]);
    if (salvo) {
      setKitModalAberto(salvo);
      return;
    }
    const valorEst = Number(row.valorEstimadoItem) || 0;
    const risco = obterRiscoArmadilhasDisputa(row);
    const fallback = gerarKitPrePreparado({
      disputaId: row.id,
      linkPNCP: row.linkPNCP,
      orgao: row.orgao || "Órgão não informado",
      numeroCompra: row.numeroLicitacao || "N/A",
      modalidade: "Licitação Eletrônica",
      portal: row.portal || "PNCP",
      dataHoraDisputa: row.dataHoraDisputa || "",
      objetoCompra: row.produtoItem || row.observacoes || "Objeto não detalhado",
      itensCotados: [],
      valorEstimadoTotal: valorEst,
      custoProdutosTotal: 0,
      valorImpostosTotal: 0,
      aliquotaImpostosPct: 0,
      valorFreteLogisticaTotal: 0,
      custoTotalOperacao: 0,
      lancePisoTotal: Number(row.valorMinimoPiso) || Number(row.nossoValorAlvo) || valorEst,
      lanceAlvoSugeridoTotal: Number(row.nossoValorAlvo) || valorEst,
      lucroNoEstimadoTotal: 0,
      margemNoEstimadoPct: 0,
      margemMinimaExigidaPct: 15,
      resumoFiscal: "Consulte os detalhes fiscais no Piloto Automático IA.",
      resumoFrete: "Estimativa disponível após nova varredura.",
      radarArmadilhas: risco
        ? {
            nivelRisco: risco.nivelRiscoArmadilhas,
            totalArmadilhas: 1,
            armadilhas: [
              {
                tipo: "outro",
                titulo: "Alerta identificado no edital",
                severidade: risco.nivelRiscoArmadilhas === "alto" ? "alta" : "media",
                descricao: risco.armadilhasResumo,
              },
            ],
            resumoCurto: risco.armadilhasResumo,
          }
        : undefined,
    });
    salvarKitPrePreparado(fallback, [row.id, row.numeroLicitacao || ""].filter(Boolean));
    setKitModalAberto(fallback);
  }, []);

  const editalHistory = useEditalHistory();
  const [selectedHistoryId, setSelectedHistoryId] = useState<string>("");

  // ── Marcação manual ──────────────────────────────────────────────────
  // Uma disputa só existia como subproduto: ou a IA extraía a data da análise
  // de um edital, ou a linha era digitada na Planilha. Quem já sabe da sessão
  // precisava arrastar um PDF para a análise só para anotá-la no calendário.
  const FORM_VAZIO: DadosDisputaManual = {
    orgao: "", data: "", hora: "", numeroLicitacao: "", portal: "",
    produtoItem: "", observacoes: "", linkPNCP: "", status: ""
  };
  const [formAberto, setFormAberto] = useState(false);
  const [formDados, setFormDados] = useState<DadosDisputaManual>(FORM_VAZIO);
  const [errosForm, setErrosForm] = useState<ErrosDisputaManual>({});
  const [editando, setEditando] = useState<DisputaRow | null>(null);
  const [salvando, setSalvando] = useState(false);
  // Quando o banco recusa a gravação, a linha fica só no navegador. Dizer isso
  // é melhor do que deixar o usuário acreditar que a disputa está sincronizada.
  const [avisoSalvamento, setAvisoSalvamento] = useState<string | null>(null);

  const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const realtimeConnectedRef = useRef(false);

  // Calendário é somente leitura: um refetch completo a cada evento é
  // suficiente (sem a necessidade do merge granular INSERT/UPDATE/DELETE
  // usado na Planilha, que existe lá para preservar edições locais pendentes).
  const refreshFromSupabase = useCallback(async () => {
    try {
      const [resultado, dbTypes] = await Promise.all([
        fetchDisputasComStatus(),
        fetchStatusDisputasFromSupabase()
      ]);
      // Só sobrescreve quando o banco respondeu de fato. Antes, qualquer falha
      // (Supabase não configurado, tabela ausente, rede) voltava como lista
      // vazia e apagava o cache local — uma disputa marcada à mão aparecia e
      // desaparecia no refresh seguinte.
      if (resultado.ok) {
        let localRows: DisputaRow[] = [];
        try {
          const savedLocal = localStorage.getItem("aip_disputas_sheet");
          if (savedLocal) {
            const parsedLocal = JSON.parse(savedLocal);
            if (Array.isArray(parsedLocal)) localRows = parsedLocal;
          }
        } catch {
          // ignore
        }
        const { rows: mescladas, pendentesReenviar, excluidasNoBanco } = mesclarDisputasComPendentesLocais(
          resultado.rows,
          localRows
        );
        setDisputas(mescladas);
        localStorage.setItem("aip_disputas_sheet", JSON.stringify(mescladas));

        if (excluidasNoBanco.length > 0) {
          excluidasNoBanco.forEach((exId) => {
            deleteDisputaFromSupabase(exId).catch(() => {});
          });
        }

        if (pendentesReenviar.length > 0) {
          pendentesReenviar.forEach((p) => {
            saveDisputaToSupabase(p)
              .then((res) => {
                if (res?.success) limparDisputaPendenteSync(p.id);
              })
              .catch(() => {});
          });
        }
      }
      if (Array.isArray(dbTypes) && dbTypes.length > 0) {
        setStatusTypes(dbTypes);
        localStorage.setItem("aip_disputas_status_types", JSON.stringify(dbTypes));
      }
    } catch (e) {
      console.warn("Erro ao buscar dados do Supabase para o calendário:", e);
    }
  }, []);

  useEffect(() => {
    refreshFromSupabase();

    const unsubscribe = subscribeToSupabaseTable(
      "planilhas_disputas",
      () => refreshFromSupabase(),
      (status) => {
        if (status === "SUBSCRIBED") {
          realtimeConnectedRef.current = true;
          if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
          }
        } else if (status === "CLOSED" || status === "TIMED_OUT" || status === "CHANNEL_ERROR") {
          realtimeConnectedRef.current = false;
          if (!pollingIntervalRef.current) {
            pollingIntervalRef.current = setInterval(() => {
              if (!realtimeConnectedRef.current) refreshFromSupabase();
            }, 30000);
          }
        }
      }
    );

    const handleSync = () => refreshFromSupabase();
    window.addEventListener("focus", handleSync);
    window.addEventListener("aip_sync_disputas", handleSync);
    window.addEventListener("aip_edital_history_updated", handleSync);

    return () => {
      unsubscribe();
      if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current);
      window.removeEventListener("focus", handleSync);
      window.removeEventListener("aip_sync_disputas", handleSync);
      window.removeEventListener("aip_edital_history_updated", handleSync);
    };
  }, [refreshFromSupabase]);

  const sortedStatusTypes = useMemo(
    () => [...statusTypes].sort((a, b) => a.position - b.position),
    [statusTypes]
  );

  const getStatusColor = useCallback(
    (status: DisputaStatus): string => statusTypes.find(s => s.label === status)?.color || "#71717a",
    [statusTypes]
  );

  // Disputas marcadas como "noCalendario !== false" entram na grade do calendário
  const disputasNoCalendario = useMemo(
    () => disputas.filter(r => r.noCalendario !== false),
    [disputas]
  );

  const disputasForaDoCalendarioCount = useMemo(
    () => disputas.filter(r => r.noCalendario === false).length,
    [disputas]
  );

  const filteredDisputas = useMemo(
    () => statusFilter === "Todas"
      ? disputasNoCalendario
      : disputasNoCalendario.filter(r => r.status === statusFilter),
    [disputasNoCalendario, statusFilter]
  );

  const handleAlterarStatusInterno = (id: string, novoStatus: DisputaStatus) => {
    if (onExternalStatusChange) {
      onExternalStatusChange(id, novoStatus);
      return;
    }
    setDisputas(prev => {
      const next = prev.map(r => {
        if (r.id === id) {
          const updated = { ...r, status: novoStatus };
          saveDisputaToSupabase(updated).catch(() => {});
          return updated;
        }
        return r;
      });
      localStorage.setItem("aip_disputas_sheet", JSON.stringify(next));
      return next;
    });
    window.dispatchEvent(new Event("aip_sync_disputas"));
  };

  const handleRemoverDoCalendario = (id: string) => {
    if (onExternalToggleCalendario) {
      onExternalToggleCalendario(id);
      return;
    }
    definirDisputaNoCalendarioLocal(id, false);
    setDisputas(prev => {
      const next = prev.map(r => {
        if (r.id === id) {
          const updated = { ...r, noCalendario: false };
          saveDisputaToSupabase(updated).catch(() => {});
          return updated;
        }
        return r;
      });
      localStorage.setItem("aip_disputas_sheet", JSON.stringify(next));
      return next;
    });
    window.dispatchEvent(new Event("aip_sync_disputas"));
  };

  const handleToggleVerificado = (id: string) => {
    if (onExternalToggleVerificado) {
      onExternalToggleVerificado(id);
      return;
    }
    marcarDisputaPendenteSync(id);
    setDisputas(prev => {
      const next = prev.map(r => {
        if (r.id === id) {
          const novoValor = !r.verificado;
          definirDisputaVerificadaLocal(id, novoValor);
          const updated = { ...r, verificado: novoValor };
          saveDisputaToSupabase(updated)
            .then(res => { if (res?.success) limparDisputaPendenteSync(id); })
            .catch(() => {});
          return updated;
        }
        return r;
      });
      localStorage.setItem("aip_disputas_sheet", JSON.stringify(next));
      return next;
    });
    window.dispatchEvent(new Event("aip_sync_disputas"));
  };

  // O botão de exportar mostra quantos eventos sairiam de fato: disputa sem
  // data legível não vira evento, e anunciar um número maior que o exportado
  // faria o usuário achar que o arquivo veio incompleto.
  const exportaveis = useMemo(() => contarDisputasExportaveis(filteredDisputas), [filteredDisputas]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, DisputaRow[]>();
    filteredDisputas.forEach(row => {
      const date = parseDisputaDate(row.dataHoraDisputa);
      if (!date) return;
      const key = dayKey(date);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(row);
    });
    map.forEach(list => list.sort((a, b) => {
      const da = parseDisputaDate(a.dataHoraDisputa)?.getTime() || 0;
      const db = parseDisputaDate(b.dataHoraDisputa)?.getTime() || 0;
      return da - db;
    }));
    return map;
  }, [filteredDisputas]);

  const disputasSemData = useMemo(
    () => filteredDisputas.filter(r => !parseDisputaDate(r.dataHoraDisputa)),
    [filteredDisputas]
  );

  const upcomingDisputas = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return filteredDisputas
      .map(row => ({ row, date: parseDisputaDate(row.dataHoraDisputa) }))
      .filter((e): e is { row: DisputaRow; date: Date } => e.date !== null && e.date.getTime() >= startOfToday.getTime())
      .sort((a, b) => a.date.getTime() - b.date.getTime())
      .slice(0, 8);
  }, [filteredDisputas]);

  const today = new Date();
  const cells = useMemo(() => getCalendarCells(currentMonth), [currentMonth]);
  const monthLabel = currentMonth.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const monthLabelCapitalized = monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1);

  const goToMonth = (delta: number) => {
    setCurrentMonth(prev => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };
  const goToToday = () => {
    const now = new Date();
    setCurrentMonth(new Date(now.getFullYear(), now.getMonth(), 1));
  };

  const abrirNovaDisputa = (dia?: Date) => {
    setEditando(null);
    setSelectedHistoryId("");
    setErrosForm({});
    setAvisoSalvamento(null);
    setFormDados({
      ...FORM_VAZIO,
      // Clicar no dia 12 e ter de digitar "12" de novo é trabalho repetido:
      // o dia clicado já vem preenchido.
      data: dia ? dayKey(dia) : "",
      status: sortedStatusTypes[0]?.label || ""
    });
    setFormAberto(true);
  };

  const abrirEdicao = (row: DisputaRow) => {
    setEditando(row);
    setSelectedHistoryId("");
    setErrosForm({});
    setAvisoSalvamento(null);
    setFormDados(dadosDeDisputa(row));
    setSelectedDay(null);
    setFormAberto(true);
  };

  const fecharForm = () => {
    setFormAberto(false);
    setEditando(null);
    setSelectedHistoryId("");
    setFormDados(FORM_VAZIO);
    setErrosForm({});
    setAvisoSalvamento(null);
    setSalvando(false);
  };

  const handleSelecionarEditalAnalisado = (historyId: string) => {
    setSelectedHistoryId(historyId);
    if (!historyId) return;

    const item = editalHistory.find(h => h.id === historyId);
    if (!item || !item.analysis) return;

    const editalObj: EditalAnalysis = item.analysis;
    const iden: any = editalObj.identificacaoCertame || {};
    const fin: any = editalObj.viabilidadeFinanceira || {};
    const editalAny: any = editalObj;

    const orgao = iden.orgaoComprador || editalAny.orgao || item.title || "";
    const numeroLicitacao =
      iden.numeroEdital ||
      iden.numeroLicitacao ||
      iden.identificacaoNumerica ||
      extrairNumeroEdital([editalObj.rawText, editalObj.reportMarkdown].filter(Boolean).join(" ")) ||
      "";
    const portal = iden.portalEletronico || iden.portal || "Compras.gov.br";
    const firstItem = editalObj.itensEdital?.[0] || editalAny.itens?.[0];
    const produtoItem = firstItem?.descricao || editalObj.descricaoProduto || editalAny.objeto || "";
    const linkPNCP =
      iden.linkPNCP ||
      editalObj.linkPNCP ||
      editalAny.linkPNCP ||
      (iden.idContratacaoPNCP
        ? `https://pncp.gov.br/app/editais/${iden.idContratacaoPNCP}`
        : editalAny.idContratacaoPNCP
          ? `https://pncp.gov.br/app/editais/${editalAny.idContratacaoPNCP}`
          : "");
    const veredito = editalObj.parecerFinal?.veredito || (editalObj.parecerFinal as any)?.recomendacao || "";
    const observacoes =
      (editalObj as any).resumoExecutivo ||
      (veredito ? `Extraído do edital analisado. Veredito: ${veredito}` : `Importado do edital analisado (${item.title}).`);

    const rawDataHora = iden.dataHoraSessao || iden.dataAbertura || iden.dataSessao || "";
    const parsedSeparado = separarDataHora(rawDataHora);
    let dataExtraida = parsedSeparado.data;
    let horaExtraida = parsedSeparado.hora;

    if (!dataExtraida && rawDataHora) {
      const dt = parseDisputaDate(rawDataHora);
      if (dt) {
        dataExtraida = dayKey(dt);
        const hh = String(dt.getHours()).padStart(2, "0");
        const mm = String(dt.getMinutes()).padStart(2, "0");
        if (hh !== "00" || mm !== "00") {
          horaExtraida = `${hh}:${mm}`;
        }
      }
    }

    const valorEstimadoNum = extrairValorEstimadoDoEdital(editalObj);

    setFormDados(prev => ({
      ...prev,
      orgao: orgao || prev.orgao,
      data: dataExtraida || prev.data || dayKey(new Date()),
      hora: horaExtraida || prev.hora,
      numeroLicitacao: numeroLicitacao || prev.numeroLicitacao,
      portal: portal || prev.portal,
      produtoItem: produtoItem || prev.produtoItem,
      observacoes: observacoes || prev.observacoes,
      linkPNCP: linkPNCP || prev.linkPNCP,
      status: prev.status || sortedStatusTypes[0]?.label || "Agendada",
      valorEstimadoItem: valorEstimadoNum || prev.valorEstimadoItem,
      nossoValorAlvo: valorEstimadoNum > 0 ? Number((valorEstimadoNum * 0.9).toFixed(2)) : prev.nossoValorAlvo
    }));
    setErrosForm({});
  };

  /** Grava no estado, no cache local e no banco — nessa ordem. */
  const aplicarLocalmente = (row: DisputaRow) => {
    setDisputas(prev => {
      const semEla = prev.filter(r => r.id !== row.id);
      const nova = [row, ...semEla];
      localStorage.setItem("aip_disputas_sheet", JSON.stringify(nova));
      return nova;
    });
  };

  const salvarDisputa = async (e: React.FormEvent) => {
    e.preventDefault();

    const erros = validarDisputaManual(formDados);
    setErrosForm(erros);
    if (Object.keys(erros).length > 0) return;

    setSalvando(true);
    setAvisoSalvamento(null);
    try {
      const row = editando
        ? aplicarEdicaoManual(editando, formDados)
        : criarDisputaManual(formDados, {
            id: generateUUID(),
            statusPadrao: sortedStatusTypes[0]?.label
          });

      marcarDisputaPendenteSync(row.id);
      aplicarLocalmente(row);

      const res = await saveDisputaToSupabase(row);
      if (res.success) {
        limparDisputaPendenteSync(row.id);
      }
      // A Planilha de Disputas escuta este evento: a linha criada aqui aparece
      // lá sem precisar recarregar a página.
      window.dispatchEvent(new Event("aip_sync_disputas"));

      if (!res.success) {
        setAvisoSalvamento(
          `A disputa foi salva neste navegador, mas não no banco: ${res.message}`
        );
        setSalvando(false);
        return;
      }

      fecharForm();
    } catch (err: any) {
      setAvisoSalvamento(`Não foi possível salvar: ${err?.message || "erro desconhecido"}`);
      setSalvando(false);
    }
  };

  const solicitarExclusaoDisputa = (row: DisputaRow) => {
    setDisputaParaExcluir(row);
  };

  const confirmarExclusaoDisputa = async () => {
    if (!disputaParaExcluir) return;
    const row = disputaParaExcluir;
    setExcluindoDisputa(true);

    marcarDisputaExcluida(row.id);
    setCotacoesManuais(removerCotacaoManual(row.id));
    void removerCotacaoManualNoServidor(row.id).catch(() => {});
    setDisputas((prev) => {
      const nova = prev.filter((r) => r.id !== row.id);
      localStorage.setItem("aip_disputas_sheet", JSON.stringify(nova));
      return nova;
    });

    if (selectedDay) {
      const restantesNoDia = (eventsByDay.get(dayKey(selectedDay)) || []).filter((r) => r.id !== row.id);
      if (restantesNoDia.length === 0) {
        setSelectedDay(null);
      }
    }

    try {
      if (onExternalDeleteDisputa) {
        await onExternalDeleteDisputa(row.id);
      } else {
        await deleteDisputaFromSupabase(row.id);
        window.dispatchEvent(new Event("aip_sync_disputas"));
      }
    } catch (err) {
      console.warn("Erro ao excluir disputa no Supabase:", err);
    } finally {
      setExcluindoDisputa(false);
      setDisputaParaExcluir(null);
    }
  };

  const selectedDayEvents = selectedDay ? (eventsByDay.get(dayKey(selectedDay)) || []) : [];

  const resolverValorLicitacaoPopup = useCallback(
    (row: DisputaRow): number => {
      const matchDossie = encontrarEditalDaDisputa(row, editalHistory);
      const valorDossie = matchDossie?.edital ? extrairValorEstimadoDoEdital(matchDossie.edital) : 0;
      if (valorDossie > 0) return valorDossie;
      const estimadoLinha = Number(row.valorEstimadoItem) || 0;
      return estimadoLinha > 0 ? estimadoLinha : 0;
    },
    [editalHistory]
  );

  return (
    <div className="flex flex-col gap-5 select-text font-sans text-foreground">

      {/* ─────────── Cabeçalho ─────────── */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <span className="shrink-0 rounded-xl border border-primary/20 bg-primary/10 p-2 text-primary">
            <CalendarDays className="h-5 w-5" />
          </span>
          <div className="min-w-0">
            <h2 className="text-lg font-bold tracking-tight sm:text-xl">Calendário de Disputas</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              As datas vindas da análise de editais e da Planilha entram aqui sozinhas — e você pode marcar
              uma disputa à mão clicando em qualquer dia.
            </p>
          </div>
        </div>

        {/* O calendário da plataforma só avisa quem está com ela aberta. O .ics
            leva a sessão para a agenda que a pessoa realmente consulta, com
            alarme na véspera e uma hora antes. */}
        <div className="flex shrink-0 items-center gap-2">
        <Button type="button" size="sm" onClick={() => abrirNovaDisputa()}>
          <Plus className="h-3.5 w-3.5" />
          Marcar disputa
        </Button>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="shrink-0"
          disabled={exportaveis === 0}
          onClick={() => baixarIcsDeDisputas(filteredDisputas)}
          title={
            exportaveis === 0
              ? "Nenhuma disputa com data de sessão reconhecível para exportar"
              : "Baixar .ics para Google Agenda, Outlook ou o calendário do celular"
          }
        >
          <CalendarPlus className="h-3.5 w-3.5" />
          Exportar agenda ({exportaveis})
        </Button>
        </div>
      </div>

      {/* Lista interativa de disputas sem data reconhecível */}
      {disputasSemData.length > 0 && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-warning/30 bg-warning/10 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="h-4 w-4 shrink-0 text-warning" />
              <span className="font-semibold text-foreground">
                Disputas sem data ({disputasSemData.length}) — defina a data para posicioná-las na grade mensal.
              </span>
            </div>
            {onNavigateToDisputas && (
              <Button type="button" variant="link" size="sm" className="h-auto p-0 text-xs" onClick={onNavigateToDisputas}>
                Ver na Planilha
              </Button>
            )}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {disputasSemData.map((row) => (
              <div
                key={row.id}
                className={`flex items-center justify-between gap-2 rounded-lg border bg-card px-2.5 py-2 ${
                  row.verificado ? "border-emerald-500/40 bg-emerald-500/[0.02]" : "border-border"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: getStatusColor(row.status) }}
                    />
                    <span className="truncate font-semibold text-foreground">
                      {row.orgao || "Órgão não informado"}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 pl-3.5 text-[10px] text-muted-foreground">
                    {row.numeroLicitacao && <span className="font-mono font-semibold text-primary">{row.numeroLicitacao}</span>}
                    {row.status && <span>• {row.status}</span>}
                    {ehDisputaAnalisadaPorIA(row) && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/35 bg-indigo-500/12 px-1.5 py-0 text-[9px] font-semibold text-indigo-700 dark:text-indigo-300"
                        title="Disputa analisada e agendada automaticamente pelo Piloto Automático IA"
                      >
                        <Sparkles className="h-2.5 w-2.5 shrink-0" />
                        Analisado por IA
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    aria-pressed={Boolean(row.verificado)}
                    onClick={() => handleToggleVerificado(row.id)}
                    title={
                      row.verificado
                        ? "Disputa já estudada/verificada — clique para desmarcar"
                        : "Disputa ainda não estudada — clique para marcar como Verificado"
                    }
                    className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition ${
                      row.verificado
                        ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                        : "border-border bg-muted/60 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                    }`}
                  >
                    {row.verificado ? (
                      <>
                        <CheckCircle className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        <span>Verificado</span>
                      </>
                    ) : (
                      <>
                        <span className="h-2 w-2 shrink-0 rounded-full border border-current opacity-60" />
                        <span>Não Verificado</span>
                      </>
                    )}
                  </button>
                  {(() => {
                    const cot = cotacoesManuais[row.id];
                    const resumo = cot?.ofertas?.length
                      ? calcularResumoCotacaoManual(cot, row.valorEstimadoItem)
                      : null;
                    return (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className={`h-7 gap-1 whitespace-nowrap px-2 text-[11px] font-semibold ${
                            resumo
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                              : "border-border text-foreground hover:border-primary/40"
                          }`}
                          onClick={() => setDisputaCotacaoAtiva(row)}
                          title={
                            resumo
                              ? `Abrir cotação manual (${resumo.totalOfertas} ${
                                  resumo.totalOfertas === 1 ? "produto" : "produtos"
                                })`
                              : "Criar cotação manual para esta disputa"
                          }
                        >
                          <Calculator className="h-3 w-3 shrink-0" />
                          <span>{resumo ? `Cotação (${resumo.totalOfertas})` : "Cotação"}</span>
                        </Button>
                        {resumo && (
                          <button
                            type="button"
                            aria-pressed={resumo.vencedorExplicitamenteMarcado}
                            onClick={() => handleAlternarVencedorRapido(row.id)}
                            title={
                              resumo.vencedorExplicitamenteMarcado
                                ? `Vencedor: ${resumo.ofertaPrincipal?.produto || ""} — clique para alternar`
                                : "Marcar produto vencedor desta cotação"
                            }
                            className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[11px] font-semibold transition ${
                              resumo.vencedorExplicitamenteMarcado
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                                : "border-border bg-muted/60 text-muted-foreground hover:border-emerald-500/50 hover:text-foreground"
                            }`}
                          >
                            <Trophy className="h-3 w-3 shrink-0" />
                            <span>
                              {resumo.vencedorExplicitamenteMarcado ? "Vencedor" : "Marcar vencedor"}
                            </span>
                          </button>
                        )}
                      </>
                    );
                  })()}
                  {onVerDossie && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-7 gap-1 border-primary/35 bg-primary/10 px-2 text-[11px] font-semibold text-primary hover:bg-primary/20 hover:text-primary"
                      onClick={() => onVerDossie(row)}
                      title={
                        disputasComDossie?.has(row.id)
                          ? "Abrir Dossiê Executivo desta disputa"
                          : "Sem Dossiê salvo — abrir Análise de Edital"
                      }
                    >
                      <FileText className="h-3 w-3 shrink-0" />
                      <span>Ver Dossiê</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2 text-[11px] font-semibold"
                    onClick={() => abrirEdicao(row)}
                  >
                    <Pencil className="h-3 w-3" />
                    Definir data
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-muted-foreground hover:text-foreground"
                    title="Retirar apenas do Calendário (mantém na Planilha)"
                    onClick={() => handleRemoverDoCalendario(row.id)}
                  >
                    <CalendarX className="h-3.5 w-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="h-7 w-7 text-destructive hover:bg-destructive/10 hover:text-destructive"
                    title="Excluir definitivamente do Calendário e da Planilha"
                    onClick={() => solicitarExclusaoDisputa(row)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ─────────── Filtro por status + legenda ─────────── */}
      <Card className="flex flex-col gap-3 p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-center gap-1.5 rounded-lg border border-input bg-muted px-2.5 py-1.5">
          <Filter className="h-3.5 w-3.5 shrink-0 text-primary" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="min-w-0 cursor-pointer bg-transparent text-xs font-semibold text-foreground focus:outline-none"
            title="Filtrar por status"
          >
            <option value="Todas">Todos os status</option>
            {sortedStatusTypes.map(s => (
              <option key={s.id} value={s.label}>{s.label}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {sortedStatusTypes.map(s => {
            const active = statusFilter === s.label;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => setStatusFilter(active ? "Todas" : s.label)}
                title={active ? "Clique para mostrar todos os status" : `Filtrar por "${s.label}"`}
                className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold transition ${
                  active
                    ? "border-primary bg-primary/15 text-foreground ring-1 ring-primary/40"
                    : "border-border hover:border-primary/40"
                }`}
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                {s.label}
              </button>
            );
          })}
          {disputasForaDoCalendarioCount > 0 && (
            <span
              className="ml-1 rounded-full border border-dashed border-border bg-muted/60 px-2.5 py-1 text-[10px] font-medium text-muted-foreground"
              title="Disputas mantidas na Planilha, mas ocultadas do Calendário"
            >
              {disputasForaDoCalendarioCount} fora do calendário
            </span>
          )}
        </div>
      </Card>

      {/* ─────────── Grade mensal + próximas disputas ─────────── */}
      <div className="grid gap-4 lg:grid-cols-[1fr_300px]">

        <Card className="min-w-0 gap-3 p-3 sm:p-4">
          {/* Navegação de mês */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold capitalize sm:text-base">{monthLabelCapitalized}</h3>
            <div className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="outline" size="icon" className="h-7 w-7" onClick={() => goToMonth(-1)} title="Mês anterior">
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-[11px]" onClick={goToToday}>
                Hoje
              </Button>
              <Button type="button" variant="outline" size="icon" className="h-7 w-7" onClick={() => goToMonth(1)} title="Próximo mês">
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </div>
          </div>

          {/* Cabeçalho dos dias da semana */}
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-bold uppercase text-muted-foreground">
            {WEEKDAY_LABELS.map(w => <div key={w}>{w}</div>)}
          </div>

          {/* Grade de dias */}
          <div className="grid grid-cols-7 gap-1">
            {cells.map(({ date, inMonth }) => {
              const key = dayKey(date);
              const events = eventsByDay.get(key) || [];
              const isToday = isSameDay(date, today);
              return (
                <button
                  key={key}
                  type="button"
                  // Dia vazio não fazia nada ao ser clicado. Agora é o caminho
                  // mais curto para marcar uma disputa: a data já vem pronta.
                  onClick={() => (events.length > 0 ? setSelectedDay(date) : abrirNovaDisputa(date))}
                  title={events.length > 0 ? "Ver disputas deste dia" : "Marcar uma disputa neste dia"}
                  className={`group flex min-h-16 flex-col items-start gap-0.5 rounded-lg border p-1 text-left transition sm:min-h-24 sm:p-1.5 cursor-pointer hover:border-primary/40 ${
                    inMonth ? "border-border bg-card" : "border-transparent bg-muted/30 opacity-50"
                  } ${isToday ? "ring-2 ring-primary" : ""}`}
                >
                  <span className={`text-[10px] font-bold sm:text-xs ${isToday ? "text-primary" : "text-foreground"}`}>
                    {date.getDate()}
                  </span>

                  {/* Telas maiores: chips de texto com hora + órgão */}
                  <div className="hidden w-full min-w-0 flex-col gap-0.5 sm:flex">
                    {events.slice(0, 2).map(row => {
                      const isIa = ehDisputaAnalisadaPorIA(row);
                      return (
                        <span
                          key={row.id}
                          className="flex items-center gap-1 truncate rounded px-1 py-0.5 text-[9px] font-semibold"
                          style={{ backgroundColor: getStatusColor(row.status), color: getContrastTextColor(getStatusColor(row.status)) }}
                          title={`${isIa ? "[Analisado por IA] " : ""}${row.verificado ? "[Verificado] " : ""}${row.orgao} — ${row.dataHoraDisputa}`}
                        >
                          {isIa && (
                            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-black/20 px-1 py-0 text-[8px] font-bold tracking-tight">
                              <Sparkles className="h-2 w-2 shrink-0" />
                              IA
                            </span>
                          )}
                          <span className="truncate">
                            {row.verificado ? `✓ ${row.orgao}` : row.orgao}
                          </span>
                        </span>
                      );
                    })}
                    {events.length > 2 && (
                      <span className="text-[9px] font-semibold text-muted-foreground">+{events.length - 2} mais</span>
                    )}
                  </div>

                  {events.length === 0 && inMonth && (
                    <Plus className="mt-auto hidden h-3 w-3 self-end text-muted-foreground opacity-0 transition group-hover:opacity-100 sm:block" />
                  )}

                  {/* Telas pequenas: pontos coloridos, um por evento (máx. 4) */}
                  <div className="flex w-full flex-wrap gap-0.5 sm:hidden">
                    {events.slice(0, 4).map(row => (
                      <span
                        key={row.id}
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: getStatusColor(row.status) }}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Próximas disputas */}
        <Card className="min-w-0 gap-3 p-3 sm:p-4">
          <h3 className="text-sm font-bold">Próximas Disputas</h3>
          {upcomingDisputas.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhuma disputa futura com data definida.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {upcomingDisputas.map(({ row, date }) => (
                <div
                  key={row.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedDay(date)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedDay(date);
                    }
                  }}
                  className={`flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg border p-2 text-left transition hover:border-primary/40 ${
                    row.verificado ? "border-emerald-500/40 bg-emerald-500/[0.02]" : "border-border"
                  }`}
                >
                  <div className="flex min-w-0 items-center justify-between gap-1.5">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: getStatusColor(row.status) }} />
                      <span className="truncate text-xs font-semibold">{row.orgao || "Órgão não informado"}</span>
                    </div>
                    <button
                      type="button"
                      aria-pressed={Boolean(row.verificado)}
                      onClick={(e) => { e.stopPropagation(); handleToggleVerificado(row.id); }}
                      title={
                        row.verificado
                          ? "Disputa já estudada/verificada — clique para desmarcar"
                          : "Disputa ainda não estudada — clique para marcar como Verificado"
                      }
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold transition ${
                        row.verificado
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                          : "border-border bg-muted/60 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                      }`}
                    >
                      {row.verificado ? (
                        <>
                          <CheckCircle className="h-2.5 w-2.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span>Verificado</span>
                        </>
                      ) : (
                        <>
                          <span className="h-2 w-2 shrink-0 rounded-full border border-current opacity-60" />
                          <span>Não Verificado</span>
                        </>
                      )}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 pl-3.5">
                    <span className="font-mono text-[10px] text-success">{row.dataHoraDisputa}</span>
                    <DisputaDateTag value={row.dataHoraDisputa} className="px-1.5 py-0 text-[9px]" />
                    {ehDisputaAnalisadaPorIA(row) && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/35 bg-indigo-500/12 px-1.5 py-0 text-[9px] font-semibold text-indigo-700 dark:text-indigo-300"
                        title="Disputa analisada automaticamente pelo Piloto Automático IA"
                      >
                        <Sparkles className="h-2.5 w-2.5 shrink-0" />
                        Analisado por IA
                      </span>
                    )}
                  </div>
                  {(() => {
                    const cot = cotacoesManuais[row.id];
                    const resumo = cot?.ofertas?.length
                      ? calcularResumoCotacaoManual(cot, row.valorEstimadoItem)
                      : null;
                    return (
                      <div
                        className="mt-1 flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDisputaCotacaoAtiva(row);
                          }}
                          title={
                            resumo
                              ? `Abrir cotação manual (${resumo.totalOfertas} ${
                                  resumo.totalOfertas === 1 ? "produto" : "produtos"
                                })`
                              : "Criar cotação manual para esta disputa"
                          }
                          className={`inline-flex h-6 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border px-2 text-[10px] font-semibold transition ${
                            resumo
                              ? "border-border bg-muted/40 text-foreground hover:border-primary/40"
                              : "border-dashed border-border bg-transparent text-muted-foreground hover:border-primary/40 hover:text-foreground"
                          }`}
                        >
                          <Calculator className="h-2.5 w-2.5 shrink-0" />
                          <span>{resumo ? `Cotação (${resumo.totalOfertas})` : "Cotação"}</span>
                        </button>

                        {resumo && cot && cot.ofertas.length === 1 && (
                          <button
                            type="button"
                            aria-pressed={resumo.vencedorExplicitamenteMarcado}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleAlternarVencedorRapido(row.id);
                            }}
                            title={
                              resumo.vencedorExplicitamenteMarcado
                                ? `Vencedor: ${resumo.ofertaPrincipal?.produto || ""} — clique para desmarcar`
                                : "Marcar este produto como vencedor"
                            }
                            className={`inline-flex h-6 min-w-0 flex-1 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border px-2 text-[10px] font-semibold transition ${
                              resumo.vencedorExplicitamenteMarcado
                                ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                                : "border-border bg-background text-muted-foreground hover:border-emerald-500/50 hover:text-foreground"
                            }`}
                          >
                            <Trophy className="h-2.5 w-2.5 shrink-0" />
                            <span className="truncate">
                              {resumo.vencedorExplicitamenteMarcado ? "Vencedor" : "Marcar vencedor"}
                            </span>
                          </button>
                        )}

                        {resumo && cot && cot.ofertas.length > 1 && (
                          <div className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-border bg-background px-1.5 py-0.5">
                            <Trophy
                              className={`h-2.5 w-2.5 shrink-0 ${
                                resumo.vencedorExplicitamenteMarcado
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-muted-foreground"
                              }`}
                            />
                            <select
                              aria-label={`Selecionar produto vencedor de ${row.orgao || "disputa"}`}
                              value={cot.ofertaSelecionadaId || ""}
                              onClick={(e) => e.stopPropagation()}
                              onChange={(e) => {
                                e.stopPropagation();
                                if (e.target.value) {
                                  handleMarcarVencedorCotacao(row.id, e.target.value);
                                }
                              }}
                              className="min-w-0 flex-1 cursor-pointer truncate bg-transparent text-[10px] font-semibold text-foreground focus:outline-none"
                            >
                              <option value="" className="bg-popover text-popover-foreground">
                                Marcar vencedor...
                              </option>
                              {cot.ofertas.map((of) => (
                                <option
                                  key={of.id}
                                  value={of.id}
                                  className="bg-popover text-popover-foreground"
                                >
                                  {of.produto} ({formatBRL(of.precoUnitario)})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* ─────────── Diálogo com as disputas do dia selecionado ─────────── */}
      <Dialog open={!!selectedDay} onOpenChange={(open) => { if (!open) setSelectedDay(null); }}>
        <DialogContent className="max-h-[88vh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto overflow-x-hidden p-4 sm:max-w-xl sm:p-6">
          <DialogHeader className="min-w-0 pr-6">
            <DialogTitle className="break-words text-base sm:text-lg">
              {selectedDay?.toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {selectedDayEvents.length} disputa{selectedDayEvents.length === 1 ? "" : "s"} agendada{selectedDayEvents.length === 1 ? "" : "s"} nesta data.
            </DialogDescription>
          </DialogHeader>

          <div className="min-w-0 space-y-3">
            {selectedDayEvents.map(row => (
              <div
                key={row.id}
                className={`min-w-0 max-w-full space-y-2 overflow-hidden rounded-xl border bg-card/60 p-3 sm:p-3.5 ${
                  row.verificado ? "border-emerald-500/40 bg-emerald-500/[0.02]" : "border-border"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="break-words text-sm font-semibold leading-snug text-foreground">
                      {row.orgao || "Órgão não informado"}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {ehDisputaAnalisadaPorIA(row) && (
                        <span
                          className="inline-flex items-center gap-1 rounded-md border border-indigo-500/35 bg-indigo-500/12 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:text-indigo-300"
                          title="Disputa analisada, cotada e agendada automaticamente pelo Piloto Automático IA"
                        >
                          <Sparkles className="h-3 w-3 shrink-0" />
                          Analisado por IA
                        </span>
                      )}
                      {(() => {
                        const risco = obterRiscoArmadilhasDisputa(row);
                        if (!risco) return null;
                        const ehAlto = risco.nivelRiscoArmadilhas === "alto";
                        return (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                              ehAlto
                                ? "border-destructive/40 bg-destructive/12 text-destructive"
                                : "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                            }`}
                            title={risco.armadilhasResumo}
                          >
                            <ShieldAlert className="h-3 w-3 shrink-0" />
                            {ehAlto ? "Alerta de Risco Alto" : "Atenção no Edital"}
                          </span>
                        );
                      })()}
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-pressed={Boolean(row.verificado)}
                      onClick={() => handleToggleVerificado(row.id)}
                      title={
                        row.verificado
                          ? "Disputa já estudada/verificada — clique para desmarcar"
                          : "Disputa ainda não estudada — clique para marcar como Verificado"
                      }
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                        row.verificado
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-300"
                          : "border-border bg-muted/60 text-muted-foreground hover:border-primary/40 hover:text-foreground"
                      }`}
                    >
                      {row.verificado ? (
                        <>
                          <CheckCircle className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <span>Verificado</span>
                        </>
                      ) : (
                        <>
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full border border-current opacity-60" />
                          <span>Não Verificado</span>
                        </>
                      )}
                    </button>
                    <select
                      value={row.status}
                      onChange={(e) => handleAlterarStatusInterno(row.id, e.target.value as DisputaStatus)}
                      style={{
                        backgroundColor: getStatusColor(row.status),
                        color: getContrastTextColor(getStatusColor(row.status)),
                        borderColor: getStatusColor(row.status)
                      }}
                      title="Alterar status desta disputa"
                      className="shrink-0 cursor-pointer rounded-lg border px-2.5 py-1 text-[11px] font-bold focus:outline-none"
                    >
                      {!sortedStatusTypes.some(s => s.label === row.status) && row.status && (
                        <option value={row.status} className="bg-popover text-popover-foreground">
                          {row.status}
                        </option>
                      )}
                      {sortedStatusTypes.map(s => (
                        <option key={s.id} value={s.label} className="bg-popover text-popover-foreground">
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {row.numeroLicitacao && (
                  <p className="break-words font-mono text-xs font-bold text-primary">
                    {row.numeroLicitacao}
                  </p>
                )}

                {row.produtoItem && (
                  <p className="break-words text-xs leading-relaxed text-muted-foreground">
                    {row.produtoItem}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2">
                  <span className="flex min-w-0 items-center gap-1.5 text-xs text-success">
                    <Landmark className="h-3.5 w-3.5 shrink-0" />
                    <span className="break-words">{row.dataHoraDisputa}</span>
                  </span>
                  {(() => {
                    const valorLicitacao = resolverValorLicitacaoPopup(row);
                    if (valorLicitacao <= 0) return null;
                    return (
                      <span
                        className="shrink-0 font-mono text-xs font-bold text-foreground"
                        title="Valor estimado oficial da licitação"
                      >
                        {formatBRL(valorLicitacao)}
                      </span>
                    );
                  })()}
                </div>

                {row.observacoes && (
                  <p className="break-words whitespace-pre-wrap border-t border-border pt-2 text-xs text-muted-foreground">
                    {row.observacoes}
                  </p>
                )}

                {row.linkPNCP && (
                  <a
                    href={row.linkPNCP.startsWith("http") ? row.linkPNCP : `https://${row.linkPNCP}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex max-w-full items-center gap-1 break-all text-xs font-medium text-primary hover:underline"
                  >
                    <span>{ehLinkPncpOficial(row.linkPNCP) ? "Abrir edital no PNCP" : "Abrir link da disputa"}</span>
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                )}

                {(() => {
                  const cot = cotacoesManuais[row.id];
                  if (!cot || cot.ofertas.length === 0) return null;
                  const resumo = calcularResumoCotacaoManual(cot, row.valorEstimadoItem);
                  return (
                    <div className="space-y-2 rounded-lg border border-border/80 bg-muted/25 p-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2">
                          {resumo.ofertaPrincipal?.imagemUrl && (
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border/60 bg-white p-0.5">
                              <img
                                src={resumo.ofertaPrincipal.imagemUrl}
                                alt={resumo.ofertaPrincipal.produto}
                                referrerPolicy="no-referrer"
                                className="max-h-full max-w-full object-contain"
                              />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              <Trophy
                                className={`h-3 w-3 shrink-0 ${
                                  resumo.vencedorExplicitamenteMarcado
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : "text-muted-foreground"
                                }`}
                              />
                              <span>
                                {resumo.vencedorExplicitamenteMarcado
                                  ? "Produto Vencedor"
                                  : `Cotação (${resumo.totalOfertas} ${
                                      resumo.totalOfertas === 1 ? "produto" : "produtos"
                                    })`}
                              </span>
                            </p>
                            <p className="truncate text-xs font-semibold text-foreground">
                              {resumo.ofertaPrincipal?.produto || "Produto cotado"}
                              {resumo.ofertaPrincipal?.fornecedor
                                ? ` · ${resumo.ofertaPrincipal.fornecedor}`
                                : ""}
                            </p>
                          </div>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className="text-xs font-bold text-foreground">
                            {resumo.totalItensConfirmados === 0 && resumo.totalItensSobConsulta > 0
                              ? "Sob consulta"
                              : resumo.totalItens > 1
                                ? formatBRL(resumo.custoTotalConfirmadoGeral)
                                : formatBRL(resumo.custoTotalOperacao)}
                          </p>
                          {resumo.receitaReferencia > 0 && (
                            <p
                              className={`text-[10px] font-semibold ${
                                resumo.statusMargem === "saudavel"
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : resumo.statusMargem === "atencao"
                                  ? "text-amber-600 dark:text-amber-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {resumo.lucroLiquido >= 0 ? "+" : ""}
                              {formatBRL(resumo.lucroLiquido)} (
                              {resumo.margemLiquidaPercentual.toFixed(1)}%)
                            </p>
                          )}
                        </div>
                      </div>

                      {/* Botões acionáveis para marcar o produto vencedor direto do card do Calendário */}
                      <div className="flex flex-wrap items-center gap-1.5 border-t border-border/60 pt-2">
                        {cot.ofertas.map((of) => {
                          const ehVencedor = cot.ofertaSelecionadaId === of.id;
                          const mOf = calcularMetricasOfertaExcel(of, cot, row.valorEstimadoItem);
                          return (
                            <button
                              key={of.id}
                              type="button"
                              aria-pressed={ehVencedor}
                              onClick={() => handleMarcarVencedorCotacao(row.id, of.id)}
                              title={`Marcar "${of.produto}" (${formatBRL(mOf.custoTotal)}) como vencedor`}
                              className={`inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
                                ehVencedor
                                  ? "border-emerald-500/60 bg-emerald-500/15 font-semibold text-emerald-700 dark:text-emerald-300"
                                  : "border-border bg-background text-muted-foreground hover:border-emerald-500/40 hover:text-foreground"
                              }`}
                            >
                              <Trophy className="h-3 w-3 shrink-0" />
                              <span className="max-w-[160px] truncate">{of.produto}</span>
                              <span className="font-mono text-[10px] tabular-nums opacity-80">
                                {formatBRL(of.precoUnitario)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="flex flex-wrap items-center justify-end gap-1.5 border-t border-border pt-2">
                  {(() => {
                    const cot = cotacoesManuais[row.id];
                    const qtdCot = cot?.ofertas?.length || 0;
                    return (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className={`h-7 gap-1 whitespace-nowrap px-2 text-[11px] font-semibold ${
                          qtdCot > 0
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                            : "border-border text-foreground hover:border-primary/40"
                        }`}
                        onClick={() => setDisputaCotacaoAtiva(row)}
                        title={
                          qtdCot > 0
                            ? "Abrir e comparar cotações manuais desta disputa"
                            : "Criar cotação manual com links de marketplaces"
                        }
                      >
                        <Calculator className="h-3 w-3 shrink-0" />
                        <span>{qtdCot > 0 ? `Cotação (${qtdCot})` : "Cotação"}</span>
                      </Button>
                    );
                  })()}
                  {(ehDisputaAnalisadaPorIA(row) ||
                    Boolean(
                      buscarKitPrePreparado([
                        row.id,
                        row.autopilotDisputaId,
                        row.numeroLicitacao,
                        row.linkPNCP,
                      ])
                    )) && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 border-emerald-500/35 bg-emerald-500/10 px-2 text-[11px] font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                      onClick={() => abrirKitDaDisputa(row)}
                      title="Abrir Kit Pré-Preparado IA (Checklist de Habilitação, Lance Piso e Rascunho de Proposta)"
                    >
                      <BriefcaseBusiness className="h-3 w-3 shrink-0" />
                      <span>Kit Pré-Preparado</span>
                    </Button>
                  )}
                  {onVerDossie && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 border-primary/35 bg-primary/10 px-2 text-[11px] font-semibold text-primary hover:bg-primary/20 hover:text-primary"
                      onClick={() => { setSelectedDay(null); onVerDossie(row); }}
                      title={
                        disputasComDossie?.has(row.id)
                          ? "Abrir Dossiê Executivo desta disputa"
                          : "Sem Dossiê salvo — abrir Análise de Edital"
                      }
                    >
                      <FileText className="h-3 w-3 shrink-0" />
                      <span>Ver Dossiê</span>
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-[11px] text-primary hover:bg-primary/10 hover:text-primary"
                    onClick={() => { setSelectedDay(null); abrirChatDaDisputa(row); }}
                    title="Abrir um chat da IA já com os dados desta disputa"
                  >
                    <MessageSquarePlus className="h-3 w-3 shrink-0" />
                    <span>Falar com a IA</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-[11px]"
                    onClick={() => abrirEdicao(row)}
                  >
                    <Pencil className="h-3 w-3 shrink-0" />
                    <span>Editar</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
                    onClick={() => handleRemoverDoCalendario(row.id)}
                    title="Retirar apenas do Calendário (mantém na Planilha de Disputas)"
                  >
                    <CalendarX className="h-3 w-3 shrink-0" />
                    <span>Tirar do Calendário</span>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => solicitarExclusaoDisputa(row)}
                  >
                    <Trash2 className="h-3 w-3 shrink-0" />
                    <span>Excluir</span>
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <DialogFooter className="flex-wrap gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => { const dia = selectedDay; setSelectedDay(null); abrirNovaDisputa(dia || undefined); }}
            >
              <Plus className="h-3.5 w-3.5" />
              Marcar outra neste dia
            </Button>
            {onNavigateToDisputas && (
              <Button type="button" variant="outline" size="sm" onClick={() => { setSelectedDay(null); onNavigateToDisputas(); }}>
                Ver na Planilha de Disputas
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ─────────── Marcar / editar disputa à mão ─────────── */}
      <Dialog open={formAberto} onOpenChange={(aberto) => { if (!aberto) fecharForm(); }}>
        <DialogContent className="max-h-[90vh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto overflow-x-hidden p-4 sm:max-w-2xl sm:p-6">
          <DialogHeader className="min-w-0 pr-6">
            <DialogTitle className="flex items-center gap-2">
              <CalendarDays className="h-4.5 w-4.5 shrink-0 text-primary" />
              <span>{editando ? "Editar disputa" : "Marcar disputa no calendário"}</span>
            </DialogTitle>
            <DialogDescription className="text-xs">
              {editando
                ? "A disputa é a mesma da Planilha: você pode editar os campos ou carregar dados de um edital já analisado."
                : "Preencha manualmente ou escolha abaixo uma disputa/edital que já foi analisado para importar todos os dados automaticamente."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={salvarDisputa} className="min-w-0 space-y-4 text-xs">
            {/* Seletor de Editais já analisados */}
            <div className="rounded-xl border border-primary/25 bg-primary/5 p-3">
              <Label className="mb-1.5 flex items-center gap-1.5 text-xs font-bold text-primary">
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                <span>Escolher uma disputa já analisada (Histórico de Editais)</span>
              </Label>
              {editalHistory.length === 0 ? (
                <p className="text-[11px] text-muted-foreground">
                  Nenhum edital analisado encontrado no histórico ainda. Ao analisar um edital na aba Análise de Edital, ele aparecerá aqui para seleção rápida.
                </p>
              ) : (
                <>
                  <select
                    value={selectedHistoryId}
                    onChange={(e) => handleSelecionarEditalAnalisado(e.target.value)}
                    className="h-9 w-full cursor-pointer rounded-lg border border-input bg-background px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">-- Selecione um edital analisado para preencher automaticamente --</option>
                    {editalHistory.map((item, idx) => {
                      const iden = item.analysis?.identificacaoCertame;
                      const orgao = iden?.orgaoComprador || item.title || `Edital #${idx + 1}`;
                      const num = iden?.identificacaoNumerica || iden?.modalidade || "";
                      const dataSessao = iden?.dataHoraSessao ? ` • Sessão: ${iden.dataHoraSessao}` : "";
                      return (
                        <option key={item.id} value={item.id}>
                          {orgao}{num ? ` (${num})` : ""}{dataSessao} — Analisado em {item.date}
                        </option>
                      );
                    })}
                  </select>
                  <p className="mt-1 text-[10px] text-muted-foreground">
                    Ao selecionar uma disputa analisada, os campos de órgão, data/hora, nº do processo, portal, link PNCP e objeto são preenchidos automaticamente.
                  </p>
                </>
              )}
            </div>
            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">
                Órgão ou título da disputa <span className="text-destructive">*</span>
              </Label>
              <Input
                autoFocus
                value={formDados.orgao}
                onChange={(e) => { setFormDados({ ...formDados, orgao: e.target.value }); setErrosForm({ ...errosForm, orgao: undefined }); }}
                className={errosForm.orgao ? "border-destructive" : ""}
                placeholder="Ex: Prefeitura de Camaçari — PE 45/2026"
              />
              {errosForm.orgao ? (
                <p className="mt-1 text-[10px] font-medium text-destructive">{errosForm.orgao}</p>
              ) : (
                <p className="mt-1 text-[10px] text-muted-foreground">É este texto que aparece na grade do calendário.</p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <Label className="mb-1 block text-xs font-medium text-muted-foreground">
                  Data <span className="text-destructive">*</span>
                </Label>
                <Input
                  type="date"
                  value={formDados.data}
                  onChange={(e) => { setFormDados({ ...formDados, data: e.target.value }); setErrosForm({ ...errosForm, data: undefined }); }}
                  className={errosForm.data ? "border-destructive" : ""}
                />
                {errosForm.data && <p className="mt-1 text-[10px] font-medium text-destructive">{errosForm.data}</p>}
              </div>

              <div>
                <Label className="mb-1 block text-xs font-medium text-muted-foreground">Hora da sessão</Label>
                <Input
                  type="time"
                  value={formDados.hora || ""}
                  onChange={(e) => { setFormDados({ ...formDados, hora: e.target.value }); setErrosForm({ ...errosForm, hora: undefined }); }}
                  className={errosForm.hora ? "border-destructive" : ""}
                />
                {errosForm.hora && <p className="mt-1 text-[10px] font-medium text-destructive">{errosForm.hora}</p>}
              </div>

              <div>
                <Label className="mb-1 block text-xs font-medium text-muted-foreground">Status</Label>
                <select
                  value={formDados.status || ""}
                  onChange={(e) => setFormDados({ ...formDados, status: e.target.value })}
                  className="h-9 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                >
                  {sortedStatusTypes.length === 0 && <option value="">Agendada</option>}
                  {sortedStatusTypes.map(st => (
                    <option key={st.id} value={st.label}>{st.label}</option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-1 block text-xs font-medium text-muted-foreground">Nº do pregão / processo</Label>
                <Input
                  value={formDados.numeroLicitacao || ""}
                  onChange={(e) => setFormDados({ ...formDados, numeroLicitacao: e.target.value })}
                  placeholder="Ex: PE 45/2026"
                />
              </div>
              <div>
                <Label className="mb-1 block text-xs font-medium text-muted-foreground">Portal da disputa</Label>
                <Input
                  value={formDados.portal || ""}
                  onChange={(e) => setFormDados({ ...formDados, portal: e.target.value })}
                  placeholder="Ex: Compras.gov.br, BLL, Licitanet"
                />
              </div>
            </div>

            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">Link do edital no PNCP</Label>
              <Input
                value={formDados.linkPNCP || ""}
                onChange={(e) => { setFormDados({ ...formDados, linkPNCP: e.target.value }); setErrosForm({ ...errosForm, linkPNCP: undefined }); }}
                className={errosForm.linkPNCP ? "border-destructive" : ""}
                placeholder="https://pncp.gov.br/app/editais/..."
              />
              {errosForm.linkPNCP ? (
                <p className="mt-1 text-[10px] font-medium text-destructive">{errosForm.linkPNCP}</p>
              ) : formDados.linkPNCP && !ehLinkPncpOficial(formDados.linkPNCP) ? (
                <p className="mt-1 flex items-center gap-1 text-[10px] text-muted-foreground">
                  <Link2 className="h-3 w-3 shrink-0" />
                  Não é um endereço do PNCP — será salvo como link da disputa.
                </p>
              ) : (
                <p className="mt-1 text-[10px] text-muted-foreground">Opcional. Vira um atalho para o edital no dia da sessão.</p>
              )}
            </div>

            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">Objeto / o que será disputado</Label>
              <Input
                value={formDados.produtoItem || ""}
                onChange={(e) => setFormDados({ ...formDados, produtoItem: e.target.value })}
                placeholder="Ex: Aquisição de 200 notebooks 16GB"
              />
            </div>

            <div>
              <Label className="mb-1 block text-xs font-medium text-muted-foreground">Descrição / anotações</Label>
              <Textarea
                rows={3}
                value={formDados.observacoes || ""}
                onChange={(e) => setFormDados({ ...formDados, observacoes: e.target.value })}
                placeholder="Estratégia, piso de margem, quem avisou da sessão, o que falta providenciar..."
              />
            </div>

            {avisoSalvamento && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                <p className="text-[11px] leading-relaxed text-foreground">{avisoSalvamento}</p>
              </div>
            )}

            <DialogFooter className="gap-2 border-t border-border pt-3">
              <Button type="button" variant="outline" onClick={fecharForm}>Cancelar</Button>
              <Button type="submit" disabled={salvando}>
                {salvando ? "Salvando..." : editando ? "Salvar alterações" : "Marcar no calendário"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* ─────────── Modal de confirmação de exclusão definitiva ─────────── */}
      <Dialog
        open={!!disputaParaExcluir}
        onOpenChange={(aberto) => {
          if (!aberto && !excluindoDisputa) setDisputaParaExcluir(null);
        }}
      >
        <DialogContent className="w-full max-w-[calc(100vw-1.5rem)] p-5 sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-destructive">
              <Trash2 className="h-4.5 w-4.5 shrink-0" />
              <span>Confirmar exclusão definitiva</span>
            </DialogTitle>
            <DialogDescription className="pt-1 text-xs leading-relaxed text-muted-foreground">
              Tem certeza que deseja excluir definitivamente esta disputa do Calendário e da Planilha de Disputas?
            </DialogDescription>
          </DialogHeader>

          {disputaParaExcluir && (
            <div className="rounded-xl border border-border bg-muted/40 p-3 text-xs space-y-1">
              <p className="font-semibold text-foreground break-words">
                {disputaParaExcluir.orgao || "Órgão não informado"}
              </p>
              {disputaParaExcluir.numeroLicitacao && (
                <p className="font-mono font-bold text-primary">
                  {disputaParaExcluir.numeroLicitacao}
                </p>
              )}
              {disputaParaExcluir.dataHoraDisputa && (
                <p className="text-muted-foreground">
                  Sessão: {disputaParaExcluir.dataHoraDisputa}
                </p>
              )}
            </div>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={excluindoDisputa}
              onClick={() => setDisputaParaExcluir(null)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={excluindoDisputa}
              onClick={confirmarExclusaoDisputa}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{excluindoDisputa ? "Excluindo..." : "Sim, Excluir Definitivamente"}</span>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AutopilotKitModal
        kit={kitModalAberto}
        open={Boolean(kitModalAberto)}
        onOpenChange={(open) => {
          if (!open) setKitModalAberto(null);
        }}
        onKitUpdated={(kitAtualizado) => setKitModalAberto(kitAtualizado)}
      />

      <DisputaManualQuoteModal
        open={Boolean(disputaCotacaoAtiva)}
        onOpenChange={(open) => {
          if (!open) setDisputaCotacaoAtiva(null);
        }}
        disputa={disputaCotacaoAtiva}
        cotacaoInicial={
          disputaCotacaoAtiva ? cotacoesManuais[disputaCotacaoAtiva.id] || null : null
        }
        itensEdital={
          disputaCotacaoAtiva
            ? encontrarEditalDaDisputa(disputaCotacaoAtiva, editalHistory)?.edital?.itensEdital || []
            : []
        }
        empresaPadrao={(() => {
          try {
            const raw = localStorage.getItem("aip_company_data");
            return raw ? JSON.parse(raw) : null;
          } catch {
            return null;
          }
        })()}
        onSave={handleSalvarCotacaoManual}
        onDeleteCotacao={handleRemoverCotacaoManual}
        onApplyTargetsToDisputa={handleAplicarAlvosCotacaoCalendario}
      />
    </div>
  );
}
