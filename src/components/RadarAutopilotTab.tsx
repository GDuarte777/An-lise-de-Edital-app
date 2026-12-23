import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Ban,
  BellRing,
  Bot,
  BriefcaseBusiness,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Loader2,
  Lock,
  Play,
  Plus,
  Receipt,
  Server,
  ShieldAlert,
  Sparkles,
  Square,
  Store,
  ThumbsUp,
  Trash2,
  TrendingDown,
  TrendingUp,
  Truck,
  X,
} from "lucide-react";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/input";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import AutopilotKitModal from "./AutopilotKitModal";
import AutopilotOffersDrawer from "./AutopilotOffersDrawer";
import AutopilotSuppliersModal from "./AutopilotSuppliersModal";
import AutopilotServerModal from "./AutopilotServerModal";
import { obterEstiloNotaCapag } from "../utils/capagData";
import { type StatusBuscaPncp } from "../utils/pncpQuery";
import {
  ALIQUOTA_ICMS_INTERNA_UF,
  type ConfiguracaoFiscalEmpresa,
  calcularImpostosEMargemDisputa,
} from "../utils/tributosEstado";
import {
  SUGESTOES_PALAVRAS_NEGATIVAS,
  type ItemFornecedorCatalogo,
  type KitPrePreparadoDisputa,
  buscarKitPrePreparado,
  calcularEstimativaFreteDisputa,
  classificarTipoObjeto,
  extrairNomeCanalDeUrl,
  gerarKitPrePreparado,
  salvarKitPrePreparado,
  sincronizarKitsAutopilotComSupabase,
} from "../utils/autopilotIntelligence";
import { subscribeToSupabaseTable } from "../utils/supabaseClient";
import {
  type AutopilotConfig,
  type AutopilotDisputaResultado,
  type AutopilotFiltrosBusca,
  type ServerAutopilotStatusResponse,
  agendarDisputaAutopilotNoCalendario,
  aplicarRevisaoUsuarioDisputa,
  assinarEstadoGlobalAutopilot,
  cancelarVarreduraAutopilotGlobal,
  carregarConfigAutopilot,
  carregarResultadosAutopilot,
  dispararVarreduraNoServidorAgora,
  disputaEstaNoCalendario,
  excluirResultadoAutopilot,
  iniciarVarreduraAutopilotGlobal,
  marcarNotificacoesServidorLidas,
  obterEstadoGlobalAutopilot,
  obterProximaExecucaoAgendada,
  pesquisarMaisOfertasDisputa,
  recalcularDisputaPorOferta,
  salvarConfigAutopilot,
  salvarResultadosAutopilot,
  sincronizarAutopilotComSupabase,
  sincronizarResultadosDoServidorAutopilot,
  verificarEDispararAgendamentoAutopilot,
} from "../utils/radarAutopilot";

export interface OpcaoUf {
  sigla: string;
  nome: string;
}

export interface OpcaoIdNome {
  id: string;
  nome: string;
}

interface RadarAutopilotTabProps {
  allUfs: OpcaoUf[];
  allModalidades: OpcaoIdNome[];
  allFontes: OpcaoIdNome[];
  currentRadarFilters: AutopilotFiltrosBusca;
  onSelectForAnalysis?: (text: string) => void;
  onLockAccess?: () => void;
}

const EXEMPLOS_OBJETOS = [
  "Notebook",
  "Ar condicionado",
  "Cadeira ergonômica",
  "Impressora laser",
  "Material de escritório",
  "Monitor LED",
];

function formatarMoeda(valor?: number | null): string {
  const num = Number(valor) || 0;
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatarPct(valor?: number | null): string {
  const num = Number(valor) || 0;
  return `${num.toFixed(2).replace(".", ",")}%`;
}

function formatarPctCurto(valor?: number | null): string {
  const num = Number(valor) || 0;
  return `${num.toFixed(1).replace(".", ",")}%`;
}

function labelOrigemCusto(
  origem?: "tabela_propria" | "cotacao_atacado" | "cotacao_web",
  descontoPct?: number
): string {
  if (origem === "tabela_propria") return "Tabela Própria";
  if (origem === "cotacao_atacado") {
    return descontoPct && descontoPct > 0
      ? `Atacado (-${descontoPct.toFixed(0)}%)`
      : "Cotação Atacado";
  }
  return "Cotação Web";
}

function labelStatusPncpCurto(status: StatusBuscaPncp): string {
  switch (status) {
    case "recebendo_proposta":
      return "Recebendo Propostas";
    case "propostas_encerradas":
      return "Em Julgamento";
    case "encerradas":
      return "Encerradas";
    case "todos":
      return "Todas Publicadas";
    default:
      return "Abertas";
  }
}

const UI_PREFS_STORAGE_KEY = "aip_autopilot_ui_prefs";

function carregarPreferenciasMinimizacao(): {
  buscaMinimizada: boolean;
  financeiroMinimizado: boolean;
} {
  try {
    const raw = localStorage.getItem(UI_PREFS_STORAGE_KEY);
    if (!raw) return { buscaMinimizada: false, financeiroMinimizado: false };
    const parsed = JSON.parse(raw);
    return {
      buscaMinimizada: Boolean(parsed?.buscaMinimizada),
      financeiroMinimizado: Boolean(parsed?.financeiroMinimizado),
    };
  } catch {
    return { buscaMinimizada: false, financeiroMinimizado: false };
  }
}

export default function RadarAutopilotTab({
  allUfs,
  allModalidades,
  allFontes,
  currentRadarFilters,
  onSelectForAnalysis,
  onLockAccess,
}: RadarAutopilotTabProps) {
  const [config, setConfig] = useState<AutopilotConfig>(() => carregarConfigAutopilot());
  const configRef = useRef<AutopilotConfig>(config);
  configRef.current = config;

  const [resultados, setResultados] = useState<AutopilotDisputaResultado[]>(() =>
    carregarResultadosAutopilot()
  );
  const [estadoGlobal, setEstadoGlobal] = useState(() => obterEstadoGlobalAutopilot());

  const [novoObjetoInput, setNovoObjetoInput] = useState("");
  const [novaNegativaInput, setNovaNegativaInput] = useState("");
  const [filtroResultado, setFiltroResultado] = useState<
    "todos" | "pendentes" | "aprovadas" | "sem_fonte" | "reprovadas"
  >("todos");
  const [avisoLocal, setAvisoLocal] = useState<string | null>(null);
  const [copiadoFiltros, setCopiadoFiltros] = useState(false);

  // Preferências persistidas de minimização dos 2 painéis de configuração
  const [buscaMinimizada, setBuscaMinimizada] = useState<boolean>(
    () => carregarPreferenciasMinimizacao().buscaMinimizada
  );
  const [financeiroMinimizado, setFinanceiroMinimizado] = useState<boolean>(
    () => carregarPreferenciasMinimizacao().financeiroMinimizado
  );

  // Popups dedicados (Catálogo de Fornecedores e Servidor 24h)
  const [modalFornecedoresAberto, setModalFornecedoresAberto] = useState(false);
  const [modalServidorAberto, setModalServidorAberto] = useState(false);

  // Servidor 24h & Notificações
  const [serverStatus, setServerStatus] = useState<ServerAutopilotStatusResponse | null>(null);
  const [carregandoServidor, setCarregandoServidor] = useState(false);
  const [rodandoNoServidor, setRodandoNoServidor] = useState(false);

  // Detalhes expansíveis de itens TR, Modal do Kit Pré-Preparado, Drawer de Ofertas e Confirmação de Exclusão
  const [itensExpandidos, setItensExpandidos] = useState<Record<string, boolean>>({});
  const [kitModalAberto, setKitModalAberto] = useState<KitPrePreparadoDisputa | null>(null);
  const [drawerDisputaId, setDrawerDisputaId] = useState<string | null>(null);
  const [pesquisandoMaisLojas, setPesquisandoMaisLojas] = useState(false);
  const [avisoPesquisaDrawer, setAvisoPesquisaDrawer] = useState<string | null>(null);
  const [disputaParaExcluir, setDisputaParaExcluir] = useState<AutopilotDisputaResultado | null>(
    null
  );

  const alternarBuscaMinimizada = () => {
    setBuscaMinimizada((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(
          UI_PREFS_STORAGE_KEY,
          JSON.stringify({ buscaMinimizada: next, financeiroMinimizado })
        );
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  const alternarFinanceiroMinimizado = () => {
    setFinanceiroMinimizado((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(
          UI_PREFS_STORAGE_KEY,
          JSON.stringify({ buscaMinimizada, financeiroMinimizado: next })
        );
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  };

  // Dropdowns de multi-seleção espelhando o Radar
  const [showUfMenu, setShowUfMenu] = useState(false);
  const [showModMenu, setShowModMenu] = useState(false);
  const [showFonteMenu, setShowFonteMenu] = useState(false);
  const [ufBusca, setUfBusca] = useState("");
  const [fonteBusca, setFonteBusca] = useState("");
  const [agoraRelogio, setAgoraRelogio] = useState(() => new Date());
  const [erroSyncSupabase, setErroSyncSupabase] = useState<string | null>(null);
  const dropdownContainerRef = useRef<HTMLDivElement>(null);

  const atualizarConfig = (updater: (prev: AutopilotConfig) => AutopilotConfig) => {
    const next = updater(configRef.current);
    configRef.current = next;
    setConfig(next);
    salvarConfigAutopilot(next);
  };

  // Assina eventos globais (quando o agendador ou outra aba atualiza estado/resultados)
  useEffect(() => {
    const unsub = assinarEstadoGlobalAutopilot(() => {
      setEstadoGlobal(obterEstadoGlobalAutopilot());
      setResultados(carregarResultadosAutopilot());
    });
    const onConfigUpdated = () => {
      const loaded = carregarConfigAutopilot();
      if (JSON.stringify(loaded) === JSON.stringify(configRef.current)) return;
      configRef.current = loaded;
      setConfig(loaded);
    };
    const onResultsUpdated = () => setResultados(carregarResultadosAutopilot());

    const onSyncError = (ev: Event) => {
      const detail = (ev as CustomEvent<{ error?: string }>)?.detail;
      setErroSyncSupabase(detail?.error ? String(detail.error) : null);
    };

    window.addEventListener("aip_autopilot_config_updated", onConfigUpdated);
    window.addEventListener("aip_autopilot_results_updated", onResultsUpdated);
    window.addEventListener("aip_autopilot_sync_error", onSyncError);

    const sincronizarBanco = () => {
      void sincronizarAutopilotComSupabase()
        .then((res) => {
          if (res.ok) {
            if (res.config) {
              configRef.current = res.config;
              setConfig(res.config);
            }
            if (res.resultados) {
              setResultados(res.resultados);
            }
            setErroSyncSupabase(null);
          }
        })
        .catch(() => {});
      void sincronizarKitsAutopilotComSupabase().catch(() => {});
    };

    sincronizarBanco();
    window.addEventListener("focus", sincronizarBanco);
    window.addEventListener("aip_sync_disputas", sincronizarBanco);
    const unsubEstado = subscribeToSupabaseTable("radar_autopilot_estado", sincronizarBanco);
    const unsubKits = subscribeToSupabaseTable("radar_autopilot_kits", () => {
      void sincronizarKitsAutopilotComSupabase().catch(() => {});
    });

    return () => {
      unsub();
      unsubEstado();
      unsubKits();
      window.removeEventListener("aip_autopilot_config_updated", onConfigUpdated);
      window.removeEventListener("aip_autopilot_results_updated", onResultsUpdated);
      window.removeEventListener("aip_autopilot_sync_error", onSyncError);
      window.removeEventListener("focus", sincronizarBanco);
      window.removeEventListener("aip_sync_disputas", sincronizarBanco);
    };
  }, []);

  // Sincroniza status, histórico e notificações do agendador 24h do servidor ao abrir
  const recarregarStatusServidor = async () => {
    setCarregandoServidor(true);
    try {
      const status = await sincronizarResultadosDoServidorAutopilot();
      if (status) {
        setServerStatus(status);
        setResultados(carregarResultadosAutopilot());
      }
    } finally {
      setCarregandoServidor(false);
    }
  };

  useEffect(() => {
    void recarregarStatusServidor();
  }, []);

  // Fecha menus de multi-seleção ao clicar fora
  useEffect(() => {
    const handleClickOutside = (ev: MouseEvent) => {
      if (
        dropdownContainerRef.current &&
        !dropdownContainerRef.current.contains(ev.target as Node)
      ) {
        setShowUfMenu(false);
        setShowModMenu(false);
        setShowFonteMenu(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // Atualiza relógio de próxima execução e verifica janelas 11:00 / 18:00 a cada 30s
  useEffect(() => {
    const tick = () => {
      const now = new Date();
      setAgoraRelogio(now);
      verificarEDispararAgendamentoAutopilot(now);
    };
    tick();
    const timer = window.setInterval(tick, 30_000);
    return () => window.clearInterval(timer);
  }, [config.ativo, config.objetos.length]);

  const proximaExecucao = useMemo(
    () => obterProximaExecucaoAgendada(config, agoraRelogio),
    [config, agoraRelogio]
  );

  // Prévia ao vivo de imposto, frete estimado e margem mínima (exemplo prático em 2 estados)
  const previaFiscal = useMemo(() => {
    const orig = config.configFiscal.ufOrigem || "";
    const ufExemplo1 = orig || "BA";
    const ufExemplo2 = ufExemplo1 === "SP" ? "BA" : "SP";

    const frete1 = config.freteAutomaticoAtivo
      ? calcularEstimativaFreteDisputa({
          ufOrigem: orig,
          ufDestino: ufExemplo1,
          municipioDestino: ufExemplo1 === "BA" ? "Salvador" : "São Paulo",
          descricaoObjeto: config.objetos[0] || "Notebook",
          custoProdutosTotal: 6000,
          freteAutomaticoAtivo: true,
          custosOperacionaisPercentual: config.custosOperacionaisPercentual,
        })
      : null;

    const frete2 = config.freteAutomaticoAtivo
      ? calcularEstimativaFreteDisputa({
          ufOrigem: orig,
          ufDestino: ufExemplo2,
          municipioDestino: ufExemplo2 === "SP" ? "Campinas" : "Feira de Santana",
          descricaoObjeto: config.objetos[0] || "Notebook",
          custoProdutosTotal: 6000,
          freteAutomaticoAtivo: true,
          custosOperacionaisPercentual: config.custosOperacionaisPercentual,
        })
      : null;

    const ex1 = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 6000,
      ufDestino: ufExemplo1,
      configFiscal: config.configFiscal,
      percentualFreteLogisticaOverride: frete1
        ? frete1.percentualTotalLogistica
        : config.custosOperacionaisPercentual,
    });
    const ex2 = calcularImpostosEMargemDisputa({
      receitaEstimadaTotal: 10000,
      custoProdutosTotal: 6000,
      ufDestino: ufExemplo2,
      configFiscal: config.configFiscal,
      percentualFreteLogisticaOverride: frete2
        ? frete2.percentualTotalLogistica
        : config.custosOperacionaisPercentual,
    });
    return { ex1, ex2, ufExemplo1, ufExemplo2, frete1, frete2 };
  }, [
    config.configFiscal,
    config.freteAutomaticoAtivo,
    config.custosOperacionaisPercentual,
    config.objetos,
  ]);

  const handleAdicionarObjetos = (textoBruto?: string) => {
    const fonte = textoBruto ?? novoObjetoInput;
    const itens = fonte
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (itens.length === 0) return;

    atualizarConfig((prev) => {
      const existentes = new Set(prev.objetos.map((o) => o.toLowerCase()));
      const adicionados = itens.filter((i) => !existentes.has(i.toLowerCase()));
      if (adicionados.length === 0) return prev;
      return {
        ...prev,
        ativo: prev.pausadoManualmente === true ? prev.ativo : true,
        objetos: [...prev.objetos, ...adicionados],
      };
    });

    if (textoBruto === undefined) {
      setNovoObjetoInput("");
    }
    setAvisoLocal(null);
  };

  const handleRemoverObjeto = (alvo: string) => {
    atualizarConfig((prev) => ({
      ...prev,
      objetos: prev.objetos.filter((o) => o !== alvo),
    }));
  };

  const handleAdicionarNegativas = (textoBruto?: string) => {
    const fonte = textoBruto ?? novaNegativaInput;
    const termos = fonte
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    if (termos.length === 0) return;

    atualizarConfig((prev) => {
      const existentes = new Set((prev.palavrasNegativas || []).map((p) => p.toLowerCase()));
      const novos = termos.filter((t) => !existentes.has(t.toLowerCase()));
      if (novos.length === 0) return prev;
      return { ...prev, palavrasNegativas: [...(prev.palavrasNegativas || []), ...novos] };
    });

    if (textoBruto === undefined) {
      setNovaNegativaInput("");
    }
  };

  const handleRemoverNegativa = (termo: string) => {
    atualizarConfig((prev) => ({
      ...prev,
      palavrasNegativas: (prev.palavrasNegativas || []).filter((p) => p !== termo),
    }));
  };

  const handleRemoverOrgaoIgnorado = (orgao: string) => {
    atualizarConfig((prev) => ({
      ...prev,
      orgaosIgnorados: (prev.orgaosIgnorados || []).filter((o) => o !== orgao),
    }));
  };

  const handleAdicionarFornecedorItem = (novoItem: ItemFornecedorCatalogo) => {
    atualizarConfig((prev) => ({
      ...prev,
      catalogoFornecedores: [novoItem, ...(prev.catalogoFornecedores || [])],
    }));
  };

  const handleImportarFornecedoresItens = (itensImportados: ItemFornecedorCatalogo[]) => {
    atualizarConfig((prev) => {
      const existentes = prev.catalogoFornecedores || [];
      const mapa = new Map<string, ItemFornecedorCatalogo>();
      for (const it of existentes) {
        mapa.set(it.produto.toLowerCase(), it);
      }
      for (const novo of itensImportados) {
        mapa.set(novo.produto.toLowerCase(), novo);
      }
      return {
        ...prev,
        catalogoFornecedores: Array.from(mapa.values()),
      };
    });
  };

  const handleRemoverFornecedor = (id: string) => {
    atualizarConfig((prev) => ({
      ...prev,
      catalogoFornecedores: (prev.catalogoFornecedores || []).filter((c) => c.id !== id),
    }));
  };

  const handleCopiarFiltrosRadar = () => {
    atualizarConfig((prev) => ({
      ...prev,
      filtros: {
        ...currentRadarFilters,
      },
    }));
    setCopiadoFiltros(true);
    window.setTimeout(() => setCopiadoFiltros(false), 2200);
  };

  const atualizarFiscal = <K extends keyof ConfiguracaoFiscalEmpresa>(
    campo: K,
    valor: ConfiguracaoFiscalEmpresa[K]
  ) => {
    atualizarConfig((prev) => ({
      ...prev,
      configFiscal: {
        ...prev.configFiscal,
        modoSimplificado: true,
        [campo]: valor,
      },
    }));
  };

  const toggleItemFiltro = (campo: "ufs" | "modalidades" | "fontes", id: string) => {
    atualizarConfig((prev) => {
      const atual = prev.filtros[campo];
      const existe = atual.includes(id);
      return {
        ...prev,
        filtros: {
          ...prev.filtros,
          [campo]: existe ? atual.filter((x) => x !== id) : [...atual, id],
        },
      };
    });
  };

  const handleExecutarAgora = async () => {
    if (config.objetos.length === 0) {
      setAvisoLocal("Adicione pelo menos um produto ou objeto acima antes de iniciar a varredura da IA.");
      return;
    }
    setAvisoLocal(null);
    await iniciarVarreduraAutopilotGlobal(config, "manual");
    void recarregarStatusServidor();
  };

  const handleRodarNoServidorAgora = async () => {
    if (config.objetos.length === 0) {
      setAvisoLocal("Adicione pelo menos um produto ou objeto antes de acionar a varredura no servidor.");
      return;
    }
    setAvisoLocal(null);
    setRodandoNoServidor(true);
    try {
      const res = await dispararVarreduraNoServidorAgora(config);
      if (!res.ok) {
        setAvisoLocal(res.error || "Não foi possível acionar a varredura no servidor.");
      } else {
        await recarregarStatusServidor();
      }
    } finally {
      setRodandoNoServidor(false);
    }
  };

  const handleMarcarNotificacoesLidas = async () => {
    await marcarNotificacoesServidorLidas(true);
    setServerStatus((prev) =>
      prev ? { ...prev, notificacoesNaoLidas: [], resultadosServidor: [] } : prev
    );
    window.dispatchEvent(new Event("aip_autopilot_notifications_read"));
  };

  const handleToggleAtivo = () => {
    if (!config.ativo && config.objetos.length === 0) {
      setAvisoLocal("Adicione ao menos um produto/objeto para ativar o agendamento diário (11:00 e 18:00).");
      return;
    }
    setAvisoLocal(null);
    atualizarConfig((prev) => {
      const proximoAtivo = !prev.ativo;
      return {
        ...prev,
        ativo: proximoAtivo,
        pausadoManualmente: !proximoAtivo,
      };
    });
  };

  const handleAgendarManualmente = (item: AutopilotDisputaResultado) => {
    const salvo = agendarDisputaAutopilotNoCalendario(item);
    const atualizados = resultados.map((r) =>
      r.id === item.id
        ? {
            ...r,
            agendadaNoCalendario: true,
            disputaCalendarioId: salvo.id,
            revisaoUsuario: "confirmada" as const,
            revisadoEm: new Date().toISOString(),
          }
        : r
    );
    setResultados(atualizados);
    salvarResultadosAutopilot(atualizados);
  };

  const handleAbrirComparadorOfertas = (item: AutopilotDisputaResultado) => {
    setAvisoPesquisaDrawer(null);
    setDrawerDisputaId(item.id);
  };

  const handleSelecionarOfertaDisputa = (
    item: AutopilotDisputaResultado,
    ofertaIdx: number
  ) => {
    const atualizado = recalcularDisputaPorOferta(item, ofertaIdx, configRef.current);
    setResultados((prev) => prev.map((r) => (r.id === atualizado.id ? atualizado : r)));
  };

  const handleConfirmarParticipacaoDisputa = (item: AutopilotDisputaResultado) => {
    const atualizado = aplicarRevisaoUsuarioDisputa(item, "confirmada", configRef.current);
    setResultados((prev) => prev.map((r) => (r.id === atualizado.id ? atualizado : r)));
    setAvisoPesquisaDrawer("Participação confirmada e sincronizada no Calendário com o produto selecionado.");
  };

  const handleDescartarDisputa = (item: AutopilotDisputaResultado) => {
    const atualizado = aplicarRevisaoUsuarioDisputa(item, "descartada", configRef.current);
    setResultados((prev) => prev.map((r) => (r.id === atualizado.id ? atualizado : r)));
    setAvisoPesquisaDrawer("Disputa descartada e removida do Calendário.");
  };

  const handlePesquisarMaisLojasDisputa = async (item: AutopilotDisputaResultado) => {
    setPesquisandoMaisLojas(true);
    setAvisoPesquisaDrawer(null);
    try {
      const { atualizado, novasOfertasCount } = await pesquisarMaisOfertasDisputa(
        item,
        configRef.current
      );
      setResultados((prev) => prev.map((r) => (r.id === atualizado.id ? atualizado : r)));
      setAvisoPesquisaDrawer(
        novasOfertasCount > 0
          ? `${novasOfertasCount} ${novasOfertasCount === 1 ? "nova oferta encontrada" : "novas ofertas encontradas"} e adicionadas à comparação.`
          : "Nenhuma nova loja encontrada além das já listadas. Você também pode abrir a busca direta no Google Shopping."
      );
    } catch (err: any) {
      setAvisoPesquisaDrawer(
        err?.message || "Não foi possível pesquisar novas lojas agora. Tente novamente em instantes."
      );
    } finally {
      setPesquisandoMaisLojas(false);
    }
  };

  const handleFeedbackRelevante = (item: AutopilotDisputaResultado) => {
    atualizarConfig((prev) => {
      const atual = prev.feedbackDisputas?.[item.id];
      const nextFeedback = { ...(prev.feedbackDisputas || {}) };
      if (atual === "relevante") {
        delete nextFeedback[item.id];
      } else {
        nextFeedback[item.id] = "relevante";
      }
      return { ...prev, feedbackDisputas: nextFeedback };
    });
  };

  const handleIgnorarOrgaoDisputa = (item: AutopilotDisputaResultado) => {
    const nomeOrgao = item.orgao?.trim();
    if (!nomeOrgao) return;
    atualizarConfig((prev) => {
      const lista = prev.orgaosIgnorados || [];
      const jaExiste = lista.some((o) => o.toLowerCase() === nomeOrgao.toLowerCase());
      return {
        ...prev,
        orgaosIgnorados: jaExiste ? lista : [...lista, nomeOrgao],
        feedbackDisputas: {
          ...(prev.feedbackDisputas || {}),
          [item.id]: "ignorado",
        },
      };
    });
  };

  const handleAbrirKitDisputa = (item: AutopilotDisputaResultado) => {
    const salvo =
      item.kitPrePreparado ||
      buscarKitPrePreparado([
        item.disputaCalendarioId,
        item.id,
        item.numeroControlePNCP,
        item.linkPNCP,
      ]);

    if (salvo) {
      setKitModalAberto(salvo);
      return;
    }

    const calc = item.calculoFiscal;
    const kit = gerarKitPrePreparado({
      disputaId: item.id,
      numeroControlePNCP: item.numeroControlePNCP,
      linkPNCP: item.linkPNCP,
      orgao: item.orgao,
      municipio: item.municipio,
      uf: item.uf,
      numeroCompra: item.numeroCompra,
      modalidade: item.modalidade,
      portal: item.portal,
      dataHoraDisputa: item.dataHoraDisputa,
      objetoCompra: item.objetoCompra,
      prazoEntrega: item.prazoEntrega,
      prazoPagamento: item.prazoPagamento,
      itensCotados: item.itensAnalisados || [],
      valorEstimadoTotal: calc?.receitaEstimadaTotal ?? item.valorEstimadoTotal,
      custoProdutosTotal: calc?.custoProdutosTotal ?? 0,
      valorImpostosTotal: calc?.valorImpostosTotal ?? 0,
      aliquotaImpostosPct: calc?.aliquotaTotalImpostos ?? 0,
      valorFreteLogisticaTotal: calc?.valorFreteDespesasTotal ?? 0,
      custoTotalOperacao: calc?.custoTotalOperacao ?? 0,
      lancePisoTotal: calc?.valorMinimoPisoTotal ?? item.valorEstimadoTotal,
      lanceAlvoSugeridoTotal: calc?.nossoValorAlvoTotal ?? item.valorEstimadoTotal,
      lucroNoEstimadoTotal: calc?.lucroLiquidoTotal ?? 0,
      margemNoEstimadoPct: calc?.margemLiquidaPercentual ?? 0,
      margemMinimaExigidaPct:
        calc?.margemLucroMinimaExigida ?? config.configFiscal.margemLucroMinimaPercentual ?? 15,
      resumoFiscal: calc?.resumoFiscalCurto || `Imposto automático (${item.uf})`,
      resumoFrete: item.calculoFrete?.resumoCurto || "Frete padrão estimado",
      radarArmadilhas: item.radarArmadilhas,
      competitividade: item.competitividade,
    });
    salvarKitPrePreparado(kit, [item.id, item.disputaCalendarioId || "", item.numeroControlePNCP]);
    setKitModalAberto(kit);
  };

  const handleLimparResultados = () => {
    setResultados([]);
    salvarResultadosAutopilot([]);
  };

  const executarExclusaoDisputa = (
    item: AutopilotDisputaResultado,
    removerDoCalendario: boolean
  ) => {
    const { resultadosAtualizados, configAtualizada } = excluirResultadoAutopilot(item, {
      removerDoCalendario,
    });
    setResultados(resultadosAtualizados);
    setConfig(configAtualizada);
    setItensExpandidos((prev) => {
      if (!prev[item.id]) return prev;
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    if (drawerDisputaId === item.id) {
      setDrawerDisputaId(null);
      setAvisoPesquisaDrawer(null);
    }
    if (kitModalAberto?.disputaId === item.id) {
      setKitModalAberto(null);
    }
    setDisputaParaExcluir(null);
  };

  const handleSolicitarExclusaoDisputa = (item: AutopilotDisputaResultado) => {
    if (disputaEstaNoCalendario(item)) {
      setDisputaParaExcluir(item);
      return;
    }
    executarExclusaoDisputa(item, false);
  };

  const drawerDisputa = useMemo(
    () => (drawerDisputaId ? resultados.find((r) => r.id === drawerDisputaId) || null : null),
    [resultados, drawerDisputaId]
  );

  const resultadosFiltrados = useMemo(() => {
    if (filtroResultado === "pendentes") {
      return resultados.filter(
        (r) =>
          (r.decisao === "aprovada_calendario" || r.agendadaNoCalendario) &&
          r.revisaoUsuario !== "confirmada" &&
          r.revisaoUsuario !== "descartada"
      );
    }
    if (filtroResultado === "aprovadas") {
      return resultados.filter(
        (r) =>
          (r.decisao === "aprovada_calendario" || r.agendadaNoCalendario) &&
          r.revisaoUsuario !== "descartada"
      );
    }
    if (filtroResultado === "sem_fonte") {
      return resultados.filter(
        (r) =>
          r.decisao === "sem_fonte_confiavel" &&
          !r.agendadaNoCalendario &&
          r.revisaoUsuario !== "descartada"
      );
    }
    if (filtroResultado === "reprovadas") {
      return resultados.filter(
        (r) =>
          r.revisaoUsuario === "descartada" ||
          (r.decisao !== "aprovada_calendario" &&
            r.decisao !== "sem_fonte_confiavel" &&
            !r.agendadaNoCalendario)
      );
    }
    return resultados;
  }, [resultados, filtroResultado]);

  const contadores = useMemo(() => {
    const pendentes = resultados.filter(
      (r) =>
        (r.decisao === "aprovada_calendario" || r.agendadaNoCalendario) &&
        r.revisaoUsuario !== "confirmada" &&
        r.revisaoUsuario !== "descartada"
    ).length;
    const aprovadas = resultados.filter(
      (r) =>
        (r.decisao === "aprovada_calendario" || r.agendadaNoCalendario) &&
        r.revisaoUsuario !== "descartada"
    ).length;
    const semFonte = resultados.filter(
      (r) =>
        r.decisao === "sem_fonte_confiavel" &&
        !r.agendadaNoCalendario &&
        r.revisaoUsuario !== "descartada"
    ).length;
    const reprovadas = resultados.filter(
      (r) =>
        r.revisaoUsuario === "descartada" ||
        (r.decisao !== "aprovada_calendario" &&
          r.decisao !== "sem_fonte_confiavel" &&
          !r.agendadaNoCalendario)
    ).length;
    return { total: resultados.length, pendentes, aprovadas, semFonte, reprovadas };
  }, [resultados]);

  const ufsFiltradas = useMemo(() => {
    const q = ufBusca.trim().toLowerCase();
    if (!q) return allUfs;
    return allUfs.filter(
      (u) => u.sigla.toLowerCase().includes(q) || u.nome.toLowerCase().includes(q)
    );
  }, [allUfs, ufBusca]);

  const fontesFiltradas = useMemo(() => {
    const q = fonteBusca.trim().toLowerCase();
    if (!q) return allFontes;
    return allFontes.filter(
      (f) => f.nome.toLowerCase().includes(q) || f.id.includes(q)
    );
  }, [allFontes, fonteBusca]);

  const sugestoesNegativasDisponiveis = useMemo(() => {
    const ativos = new Set((config.palavrasNegativas || []).map((p) => p.toLowerCase()));
    return SUGESTOES_PALAVRAS_NEGATIVAS.filter((s) => !ativos.has(s.toLowerCase()));
  }, [config.palavrasNegativas]);

  const { progress, lastError } = estadoGlobal;
  const isRunning = progress.ativo;
  const lucroMinimoAtual = config.configFiscal.margemLucroMinimaPercentual ?? 15;
  const impostoManualAtual = config.configFiscal.aliquotaImpostoManualUnico;
  const temImpostoManual =
    typeof impostoManualAtual === "number" && Number.isFinite(impostoManualAtual);
  const notificacoesNaoLidas = serverStatus?.notificacoesNaoLidas || [];
  const resumoBuscaMinimizada = useMemo(() => {
    const partes: string[] = [];
    if (config.objetos.length > 0) {
      const amostra = config.objetos.slice(0, 3).join(", ");
      const extras = config.objetos.length > 3 ? ` +${config.objetos.length - 3}` : "";
      partes.push(`Objetos: ${amostra}${extras}`);
    } else {
      partes.push("Nenhum objeto cadastrado");
    }
    if ((config.palavrasNegativas || []).length > 0) {
      partes.push(`${config.palavrasNegativas.length} exclusões`);
    }
    partes.push(
      config.filtros.ufs.length > 0 ? `UF: ${config.filtros.ufs.join(", ")}` : "Brasil inteiro"
    );
    partes.push(labelStatusPncpCurto(config.filtros.status));
    return partes.join(" · ");
  }, [config.objetos, config.palavrasNegativas, config.filtros.ufs, config.filtros.status]);

  const resumoFinanceiroMinimizado = useMemo(() => {
    const impostoTxt = temImpostoManual
      ? `Imposto fixo ${formatarPct(impostoManualAtual)}`
      : "Imposto automático por UF";
    const atacadoTxt = `Atacado -${config.descontoAtacadoPercentual}%`;
    const freteTxt = config.freteAutomaticoAtivo ? "Frete automático" : "Frete desligado";
    return `Lucro mín.: ${formatarPctCurto(lucroMinimoAtual)} · ${impostoTxt} · ${atacadoTxt} · ${freteTxt}`;
  }, [
    lucroMinimoAtual,
    temImpostoManual,
    impostoManualAtual,
    config.descontoAtacadoPercentual,
    config.freteAutomaticoAtivo,
  ]);

  return (
    <div className="space-y-6">
      {erroSyncSupabase && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-xs text-destructive flex items-center justify-between gap-3"
        >
          <span className="font-medium">{erroSyncSupabase}</span>
          <button
            type="button"
            onClick={() => setErroSyncSupabase(null)}
            className="text-destructive/80 hover:text-destructive font-semibold shrink-0"
          >
            Fechar
          </button>
        </div>
      )}
      {/* Banner discreto de notificação ao abrir — Execuções em Segundo Plano */}
      {notificacoesNaoLidas.length > 0 && (
        <div
          role="status"
          className="rounded-xl border border-primary/30 bg-primary/[0.05] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <BellRing className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <div className="space-y-0.5 min-w-0">
              <p className="text-xs font-semibold text-foreground">
                Novas execuções em segundo plano ({notificacoesNaoLidas.length})
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">
                {notificacoesNaoLidas[0].titulo} — {notificacoesNaoLidas[0].mensagem}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setModalServidorAberto(true)}
              className="h-8 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Ver Histórico
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={handleMarcarNotificacoesLidas}
              className="h-8 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Marcar como lido
            </Button>
          </div>
        </div>
      )}

      {/* Barra Superior de Comando (limpa, com botões dedicados para popups) */}
      <Card className="p-5 rounded-xl border border-border bg-card shadow-none">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <h3 className="text-base font-semibold text-foreground tracking-tight">
                Piloto Automático IA
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <span
                className={
                  config.ativo && !config.pausadoManualmente
                    ? "font-medium text-emerald-700 dark:text-emerald-400"
                    : "font-medium text-muted-foreground"
                }
              >
                {config.ativo && !config.pausadoManualmente
                  ? config.objetos.length > 0
                    ? `Automático diário às 11:00 e 18:00 · Próx.: ${proximaExecucao.label}`
                    : "Automático diário às 11:00 e 18:00 (adicione um objeto)"
                  : "Rotina diária (11:00 e 18:00) pausada"}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                CAPAG A/B · Lucro mín. {formatarPctCurto(lucroMinimoAtual)}
              </span>
              {config.ultimaExecucaoEm && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">
                    Última varredura: {new Date(config.ultimaExecucaoEm).toLocaleString("pt-BR")}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setModalFornecedoresAberto(true)}
              className="h-9 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-muted-foreground" />
              <span>Fornecedores ({(config.catalogoFornecedores || []).length})</span>
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setModalServidorAberto(true)}
              className="h-9 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Server className="w-3.5 h-3.5 text-muted-foreground" />
              <span>
                Servidor 24h
                {notificacoesNaoLidas.length > 0 ? ` (${notificacoesNaoLidas.length})` : ""}
              </span>
            </Button>

            <Button
              type="button"
              variant={config.ativo && !config.pausadoManualmente ? "outline" : "secondary"}
              size="sm"
              onClick={handleToggleAtivo}
              className="h-9 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Clock className="w-3.5 h-3.5" />
              {config.ativo && !config.pausadoManualmente
                ? "Pausar 11h / 18h"
                : "Ativar Diário (11h e 18h)"}
            </Button>

            {onLockAccess && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onLockAccess}
                title="Bloquear acesso novamente (exigirá senha)"
                className="h-9 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Bloquear acesso</span>
              </Button>
            )}

            {isRunning ? (
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={cancelarVarreduraAutopilotGlobal}
                className="h-9 px-4 text-xs font-semibold gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Parar Varredura
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                onClick={handleExecutarAgora}
                className="h-9 px-4 text-xs font-semibold gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                Executar Varredura Agora
              </Button>
            )}
          </div>
        </div>

        {(avisoLocal || lastError) && (
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3.5 py-2.5 text-xs text-destructive">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{avisoLocal || lastError}</span>
          </div>
        )}

        {(isRunning || progress.etapaAtual) && (
          <div className="mt-4 pt-4 border-t border-border/70 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-foreground">
                {isRunning ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-primary shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span>{progress.etapaAtual}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
                <span>
                  Processadas:{" "}
                  <strong className="text-foreground">
                    {progress.processadas}/{progress.totalEncontrado}
                  </strong>
                </span>
                <span>
                  Agendadas:{" "}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {progress.aprovadas}
                  </strong>
                </span>
                {(progress.descartadasNegativas || 0) > 0 && (
                  <span>
                    Excluídas:{" "}
                    <strong className="text-foreground">{progress.descartadasNegativas}</strong>
                  </span>
                )}
                <span>
                  Reprov. CAPAG:{" "}
                  <strong className="text-foreground">{progress.reprovadasCapag}</strong>
                </span>
                <span>
                  Reprov. Margem:{" "}
                  <strong className="text-foreground">{progress.reprovadasMargem}</strong>
                </span>
              </div>
            </div>
            {progress.disputaAtualLabel && isRunning && (
              <p className="text-xs text-muted-foreground truncate">
                Analisando: {progress.disputaAtualLabel}
              </p>
            )}
            {progress.totalEncontrado > 0 && (
              <div className="h-1.5 w-full rounded-full bg-border overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round((progress.processadas / progress.totalEncontrado) * 100)
                    )}%`,
                  }}
                />
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Bloco 1 Unificado & Minimizável: Objetos, Palavras Negativas e Filtros da Busca PNCP */}
      <Card
        ref={dropdownContainerRef}
        className="rounded-xl border border-border bg-card shadow-none"
      >
        <div
          className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
            !buscaMinimizada ? "border-b border-border/70" : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <Filter className="w-4 h-4 text-primary" />
              <h4 className="text-sm font-semibold text-foreground">
                1. Objetos e Filtros da Busca
              </h4>
            </div>
            <span className="text-xs text-muted-foreground truncate max-w-xl tabular-nums">
              {resumoBuscaMinimizada}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!buscaMinimizada && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleCopiarFiltrosRadar}
                className="h-8 px-2.5 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {copiadoFiltros ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Filtros copiados
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copiar filtros atuais do Radar
                  </>
                )}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={alternarBuscaMinimizada}
              aria-expanded={!buscaMinimizada}
              aria-label={
                buscaMinimizada
                  ? "Expandir Objetos e Filtros da Busca"
                  : "Minimizar Objetos e Filtros da Busca"
              }
              className="h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>{buscaMinimizada ? "Expandir" : "Minimizar"}</span>
              {buscaMinimizada ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5" />
              )}
            </Button>
          </div>
        </div>

        {!buscaMinimizada && (
          <div className="p-5 space-y-5">
            {/* Faixa Superior Compacta: Produtos/Objetos à esquerda | Palavras Negativas à direita */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Produtos / Serviços */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-foreground">
                    Produtos ou Serviços desejados
                  </label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {config.objetos.length}{" "}
                    {config.objetos.length === 1 ? "item" : "itens"}
                  </span>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={novoObjetoInput}
                    onChange={(e) => setNovoObjetoInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAdicionarObjetos();
                      }
                    }}
                    placeholder="Ex.: Notebook i5, Cadeira ergonômica, Ar condicionado..."
                    className="flex-1 h-9 text-xs"
                    aria-label="Novo produto ou objeto para busca autônoma"
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleAdicionarObjetos()}
                    className="h-9 px-3 text-xs font-semibold gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Adicionar Objeto
                  </Button>
                </div>

                {config.objetos.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {config.objetos.map((obj) => {
                      const tipoObj = classificarTipoObjeto(obj);
                      return (
                        <span
                          key={obj}
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1 text-xs font-medium text-foreground"
                        >
                          <span>{obj}</span>
                          <span className="text-[11px] text-muted-foreground font-normal">
                            ({tipoObj === "servico" ? "Serviço" : "Produto"})
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoverObjeto(obj)}
                            aria-label={`Remover objeto ${obj}`}
                            className="text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>Sugestões:</span>
                    {EXEMPLOS_OBJETOS.slice(0, 4).map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => handleAdicionarObjetos(ex)}
                        className="rounded-md border border-border bg-muted/30 hover:bg-muted px-2 py-0.5 text-xs text-foreground transition-colors cursor-pointer"
                      >
                        + {ex}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Palavras-chave Negativas & Órgãos Ignorados */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-foreground">
                    Palavras-chave Negativas (excluir)
                  </label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {(config.palavrasNegativas || []).length} exclusão(ões)
                  </span>
                </div>

                <div className="flex gap-2">
                  <Input
                    value={novaNegativaInput}
                    onChange={(e) => setNovaNegativaInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleAdicionarNegativas();
                      }
                    }}
                    placeholder="Ex.: locação, manutenção, instalação, usado..."
                    className="flex-1 h-9 text-xs"
                    aria-label="Nova palavra-chave negativa"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleAdicionarNegativas()}
                    className="h-9 px-3 text-xs font-medium gap-1.5 shrink-0 cursor-pointer whitespace-nowrap"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Adicionar Exclusão
                  </Button>
                </div>

                {(config.palavrasNegativas || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {config.palavrasNegativas.map((termo) => (
                      <span
                        key={termo}
                        className="inline-flex items-center gap-1.5 rounded-md border border-destructive/25 bg-destructive/8 px-2 py-0.5 text-xs font-medium text-destructive"
                      >
                        <span>− {termo}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoverNegativa(termo)}
                          aria-label={`Remover exclusão ${termo}`}
                          className="hover:opacity-75 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {sugestoesNegativasDisponiveis.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span>Rápido:</span>
                    {sugestoesNegativasDisponiveis.slice(0, 4).map((sug) => (
                      <button
                        key={sug}
                        type="button"
                        onClick={() => handleAdicionarNegativas(sug)}
                        className="rounded-md border border-border bg-muted/30 hover:bg-muted px-2 py-0.5 text-xs text-foreground transition-colors cursor-pointer"
                      >
                        − {sug}
                      </button>
                    ))}
                  </div>
                )}

                {(config.orgaosIgnorados || []).length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1 text-xs text-muted-foreground">
                    <span>Órgãos ignorados:</span>
                    {config.orgaosIgnorados.map((orgao) => (
                      <span
                        key={orgao}
                        className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        <span className="max-w-[180px] truncate">{orgao}</span>
                        <button
                          type="button"
                          onClick={() => handleRemoverOrgaoIgnorado(orgao)}
                          aria-label={`Desbloquear órgão ${orgao}`}
                          className="hover:text-foreground cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Divisória limpa separando Objetos dos Filtros PNCP */}
            <div className="border-t border-border/70 pt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {/* UFs */}
              <div className="relative space-y-1">
                <label className="text-xs font-medium text-foreground">Estados (UF)</label>
                <button
                  type="button"
                  onClick={() => {
                    setShowUfMenu((v) => !v);
                    setShowModMenu(false);
                    setShowFonteMenu(false);
                  }}
                  className="w-full h-9 px-3 rounded-md border border-input bg-background text-left text-xs flex items-center justify-between gap-2 hover:bg-muted/40 cursor-pointer"
                >
                  <span className="truncate text-foreground">
                    {config.filtros.ufs.length === 0
                      ? "Todos os Estados (Brasil)"
                      : config.filtros.ufs.join(", ")}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                </button>
                {showUfMenu && (
                  <div className="absolute z-40 mt-1 w-full min-w-[220px] rounded-lg border border-border bg-popover p-2 shadow-lg space-y-2">
                    <div className="flex items-center gap-1.5">
                      <Input
                        value={ufBusca}
                        onChange={(e) => setUfBusca(e.target.value)}
                        placeholder="Filtrar estado..."
                        className="h-7 text-xs"
                      />
                      {config.filtros.ufs.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            atualizarConfig((p) => ({ ...p, filtros: { ...p.filtros, ufs: [] } }))
                          }
                          className="h-7 px-2 text-xs"
                        >
                          Limpar
                        </Button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {ufsFiltradas.map((u) => {
                        const checked = config.filtros.ufs.includes(u.sigla);
                        return (
                          <label
                            key={u.sigla}
                            className="flex items-center gap-2 px-2 py-1 rounded hover:bg-muted cursor-pointer text-xs"
                          >
                            <Checkbox
                              checked={checked}
                              onCheckedChange={() => toggleItemFiltro("ufs", u.sigla)}
                            />
                            <span className="font-mono font-semibold text-xs">{u.sigla}</span>
                            <span className="text-muted-foreground truncate">{u.nome}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Cidade / Município / Órgão */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">
                  Cidade / Município / Órgão
                </label>
                <Input
                  value={config.filtros.cidadeOrgao}
                  onChange={(e) =>
                    atualizarConfig((p) => ({
                      ...p,
                      filtros: { ...p.filtros, cidadeOrgao: e.target.value },
                    }))
                  }
                  placeholder="Ex.: Campinas, Prefeitura..."
                  className="h-9 text-xs"
                />
              </div>

              {/* Modalidades */}
              <div className="relative space-y-1">
                <label className="text-xs font-medium text-foreground">Modalidades PNCP</label>
                <button
                  type="button"
                  onClick={() => {
                    setShowModMenu((v) => !v);
                    setShowUfMenu(false);
                    setShowFonteMenu(false);
                  }}
                  className="w-full h-9 px-3 rounded-md border border-input bg-background text-left text-xs flex items-center justify-between gap-2 hover:bg-muted/40 cursor-pointer"
                >
                  <span className="truncate text-foreground">
                    {config.filtros.modalidades.length === 0
                      ? "Todas as Modalidades"
                      : `${config.filtros.modalidades.length} selecionada(s)`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                </button>
                {showModMenu && (
                  <div className="absolute z-40 mt-1 w-full min-w-[240px] rounded-lg border border-border bg-popover p-2 shadow-lg space-y-1">
                    {config.filtros.modalidades.length > 0 && (
                      <div className="flex justify-end pb-1">
                        <button
                          type="button"
                          onClick={() =>
                            atualizarConfig((p) => ({
                              ...p,
                              filtros: { ...p.filtros, modalidades: [] },
                            }))
                          }
                          className="text-xs text-primary hover:underline cursor-pointer"
                        >
                          Limpar seleção
                        </button>
                      </div>
                    )}
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {allModalidades.map((m) => (
                        <label
                          key={m.id}
                          className="flex items-center gap-2 px-2 py-1 rounded hover:bg-muted cursor-pointer text-xs"
                        >
                          <Checkbox
                            checked={config.filtros.modalidades.includes(m.id)}
                            onCheckedChange={() => toggleItemFiltro("modalidades", m.id)}
                          />
                          <span className="truncate">{m.nome}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Portais / Fontes */}
              <div className="relative space-y-1">
                <label className="text-xs font-medium text-foreground">Portais / Fontes PNCP</label>
                <button
                  type="button"
                  onClick={() => {
                    setShowFonteMenu((v) => !v);
                    setShowUfMenu(false);
                    setShowModMenu(false);
                  }}
                  className="w-full h-9 px-3 rounded-md border border-input bg-background text-left text-xs flex items-center justify-between gap-2 hover:bg-muted/40 cursor-pointer"
                >
                  <span className="truncate text-foreground">
                    {config.filtros.fontes.length === 0
                      ? "Todos os Portais"
                      : `${config.filtros.fontes.length} portal(is)`}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                </button>
                {showFonteMenu && (
                  <div className="absolute z-40 mt-1 w-full min-w-[260px] rounded-lg border border-border bg-popover p-2 shadow-lg space-y-2 right-0">
                    <div className="flex items-center gap-1.5">
                      <Input
                        value={fonteBusca}
                        onChange={(e) => setFonteBusca(e.target.value)}
                        placeholder="Buscar portal..."
                        className="h-7 text-xs"
                      />
                      {config.filtros.fontes.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            atualizarConfig((p) => ({
                              ...p,
                              filtros: { ...p.filtros, fontes: [] },
                            }))
                          }
                          className="h-7 px-2 text-xs"
                        >
                          Limpar
                        </Button>
                      )}
                    </div>
                    <div className="max-h-48 overflow-y-auto space-y-0.5">
                      {fontesFiltradas.map((f) => (
                        <label
                          key={f.id}
                          className="flex items-center gap-2 px-2 py-1 rounded hover:bg-muted cursor-pointer text-xs"
                        >
                          <Checkbox
                            checked={config.filtros.fontes.includes(f.id)}
                            onCheckedChange={() => toggleItemFiltro("fontes", f.id)}
                          />
                          <span className="truncate">{f.nome}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Status das Disputas */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Status das Disputas</label>
                <Select
                  value={config.filtros.status}
                  onValueChange={(v) =>
                    atualizarConfig((p) => ({
                      ...p,
                      filtros: { ...p.filtros, status: v as StatusBuscaPncp },
                    }))
                  }
                >
                  <SelectTrigger className="h-9 text-xs" aria-label="Status das Disputas">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="abertas">Todas Públicas (Abertas)</SelectItem>
                    <SelectItem value="recebendo_proposta">
                      Recebendo Propostas (Em Aberto)
                    </SelectItem>
                    <SelectItem value="propostas_encerradas">
                      Em Julgamento / Propostas Encerradas
                    </SelectItem>
                    <SelectItem value="encerradas">Encerradas</SelectItem>
                    <SelectItem value="todos">
                      Todas as Publicadas (Abertas e Encerradas)
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Valor Mínimo */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Valor Mínimo (R$)</label>
                <Input
                  value={config.filtros.valorMin}
                  onChange={(e) =>
                    atualizarConfig((p) => ({
                      ...p,
                      filtros: { ...p.filtros, valorMin: e.target.value },
                    }))
                  }
                  placeholder="Ex.: 5000"
                  className="h-9 text-xs tabular-nums"
                />
              </div>

              {/* Valor Máximo */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Valor Máximo (R$)</label>
                <Input
                  value={config.filtros.valorMax}
                  onChange={(e) =>
                    atualizarConfig((p) => ({
                      ...p,
                      filtros: { ...p.filtros, valorMax: e.target.value },
                    }))
                  }
                  placeholder="Ex.: 250000"
                  className="h-9 text-xs tabular-nums"
                />
              </div>

              {/* Período + Máx. por scan */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Período</label>
                  <Select
                    value={String(config.filtros.periodDays)}
                    onValueChange={(v) =>
                      atualizarConfig((p) => ({
                        ...p,
                        filtros: { ...p.filtros, periodDays: Number(v) || 15 },
                      }))
                    }
                  >
                    <SelectTrigger className="h-9 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="7">7 dias</SelectItem>
                      <SelectItem value="15">15 dias</SelectItem>
                      <SelectItem value="30">30 dias</SelectItem>
                      <SelectItem value="60">60 dias</SelectItem>
                      <SelectItem value="90">90 dias</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-foreground">Máx. / scan</label>
                  <Input
                    type="number"
                    min={1}
                    max={25}
                    value={config.limitePorExecucao}
                    onChange={(e) =>
                      atualizarConfig((p) => ({
                        ...p,
                        limitePorExecucao: Math.min(25, Math.max(1, Number(e.target.value) || 1)),
                      }))
                    }
                    className="h-9 text-xs tabular-nums"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </Card>

      {/* Bloco 2 Minimizável: Lucro Mínimo, Imposto por Estado e Frete / Atacado */}
      <Card className="rounded-xl border border-border bg-card shadow-none">
        <div
          className={`px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 ${
            !financeiroMinimizado ? "border-b border-border/70" : ""
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
            <div className="flex items-center gap-2 shrink-0">
              <Receipt className="w-4 h-4 text-primary" />
              <h4 className="text-sm font-semibold text-foreground">
                2. Lucro Mínimo, Imposto por Estado e Frete / Atacado
              </h4>
            </div>
            <span className="text-xs text-muted-foreground truncate max-w-xl tabular-nums">
              {resumoFinanceiroMinimizado}
            </span>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={alternarFinanceiroMinimizado}
            aria-expanded={!financeiroMinimizado}
            aria-label={
              financeiroMinimizado
                ? "Expandir Lucro Mínimo, Imposto e Frete"
                : "Minimizar Lucro Mínimo, Imposto e Frete"
            }
            className="h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground gap-1 cursor-pointer whitespace-nowrap shrink-0"
          >
            <span>{financeiroMinimizado ? "Expandir" : "Minimizar"}</span>
            {financeiroMinimizado ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5" />
            )}
          </Button>
        </div>

        {!financeiroMinimizado && (
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Lucro Mínimo (%) */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">Lucro Mínimo (%)</label>
                <Input
                  type="number"
                  step="0.5"
                  min="0"
                  max="80"
                  value={lucroMinimoAtual}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = raw === "" ? 0 : Math.min(80, Math.max(0, Number(raw) || 0));
                    atualizarFiscal("margemLucroMinimaPercentual", num);
                  }}
                  aria-label="Lucro Mínimo (%)"
                  placeholder="Ex.: 15"
                  className="h-9 text-xs tabular-nums"
                />
              </div>

              {/* Imposto (%) opcional */}
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-foreground">
                    Imposto (%) <span className="text-muted-foreground font-normal">(opcional)</span>
                  </label>
                  {temImpostoManual && (
                    <button
                      type="button"
                      onClick={() => atualizarFiscal("aliquotaImpostoManualUnico", null)}
                      className="text-xs font-medium text-primary hover:underline cursor-pointer"
                    >
                      Voltar ao automático
                    </button>
                  )}
                </div>
                <Input
                  type="number"
                  step="0.5"
                  min="0"
                  max="60"
                  value={temImpostoManual ? impostoManualAtual : ""}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (raw === "") {
                      atualizarFiscal("aliquotaImpostoManualUnico", null);
                    } else {
                      const num = Math.min(60, Math.max(0, Number(raw) || 0));
                      atualizarFiscal("aliquotaImpostoManualUnico", num);
                    }
                  }}
                  aria-label="Imposto (%)"
                  placeholder="Automático pelo estado da disputa"
                  className="h-9 text-xs tabular-nums"
                />
              </div>

              {/* UF da Empresa */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">
                  Estado da sua Empresa{" "}
                  <span className="text-muted-foreground font-normal">(opcional)</span>
                </label>
                <Select
                  value={config.configFiscal.ufOrigem || "__auto__"}
                  onValueChange={(v) => atualizarFiscal("ufOrigem", v === "__auto__" ? "" : v)}
                >
                  <SelectTrigger className="h-9 text-xs" aria-label="Estado da sua empresa (opcional)">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__auto__">Automático (somente estado da disputa)</SelectItem>
                    {allUfs.map((u) => (
                      <SelectItem key={u.sigla} value={u.sigla}>
                        {u.sigla} — {u.nome} (ICMS {ALIQUOTA_ICMS_INTERNA_UF[u.sigla]}%)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-3 border-t border-border/70 items-end">
              {/* Frete Automático */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground flex items-center gap-1.5">
                  <Truck className="w-3.5 h-3.5 text-muted-foreground" />
                  Frete Automático Regional
                </label>
                <label className="flex items-center gap-2.5 h-9 px-3 rounded-md border border-input bg-background cursor-pointer">
                  <Checkbox
                    checked={config.freteAutomaticoAtivo}
                    onCheckedChange={(checked) =>
                      atualizarConfig((p) => ({ ...p, freteAutomaticoAtivo: Boolean(checked) }))
                    }
                    aria-label="Ativar frete automático regional"
                  />
                  <span className="text-xs text-foreground truncate">
                    Estimar frete por UF e porte do item
                  </span>
                </label>
              </div>

              {/* Desconto Atacado Padrão (%) */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">
                  Desconto Atacado Padrão (%)
                </label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  max="50"
                  value={config.descontoAtacadoPercentual}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = raw === "" ? 0 : Math.min(50, Math.max(0, Number(raw) || 0));
                    atualizarConfig((p) => ({ ...p, descontoAtacadoPercentual: num }));
                  }}
                  aria-label="Desconto Atacado Padrão (%)"
                  placeholder="Ex.: 10"
                  className="h-9 text-xs tabular-nums"
                />
              </div>

              {/* Custos Operacionais (%) */}
              <div className="space-y-1">
                <label className="text-xs font-medium text-foreground">
                  Custos Operacionais (%){" "}
                  <span className="text-muted-foreground font-normal">(opcional)</span>
                </label>
                <Input
                  type="number"
                  step="0.5"
                  min="0"
                  max="30"
                  value={config.custosOperacionaisPercentual}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const num = raw === "" ? 0 : Math.min(30, Math.max(0, Number(raw) || 0));
                    atualizarConfig((p) => ({ ...p, custosOperacionaisPercentual: num }));
                  }}
                  aria-label="Custos Operacionais (%)"
                  placeholder="Ex.: 2"
                  className="h-9 text-xs tabular-nums"
                />
              </div>
            </div>

            {/* Prévia limpa de 1 linha */}
            <div className="pt-3 border-t border-border/60 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground tabular-nums">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>
                  Simulação <strong className="text-foreground">{previaFiscal.ufExemplo1}</strong>:{" "}
                  Imposto {formatarPct(previaFiscal.ex1.aliquotaTotalImpostos)}
                  {previaFiscal.frete1
                    ? ` + Frete ${formatarPctCurto(previaFiscal.frete1.percentualTotalLogistica)}`
                    : ""}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Simulação <strong className="text-foreground">{previaFiscal.ufExemplo2}</strong>:{" "}
                  Imposto {formatarPct(previaFiscal.ex2.aliquotaTotalImpostos)}
                  {previaFiscal.ex2.aliquotaDifal > 0
                    ? ` (DIFAL ${formatarPct(previaFiscal.ex2.aliquotaDifal)})`
                    : ""}
                  {previaFiscal.frete2
                    ? ` + Frete ${formatarPctCurto(previaFiscal.frete2.percentualTotalLogistica)}`
                    : ""}
                </span>
              </div>
              <span>
                Agenda automaticamente se lucro ≥{" "}
                <strong className="text-foreground">{formatarPctCurto(lucroMinimoAtual)}</strong>
              </span>
            </div>
          </div>
        )}
      </Card>

      {/* Seção de Resultados: Cabeçalho Independente + Cards Individuais Bem Espaçados */}
      <section className="space-y-4 pt-2" aria-label="Cotações analisadas pelo Piloto Automático">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-0.5">
            <h4 className="text-base font-semibold text-foreground tracking-tight">
              Cotações Analisadas
            </h4>
            <p className="text-xs text-muted-foreground">
              Cada card representa uma disputa independente. Clique em Comparar Ofertas para revisar os produtos nos marketplaces e dar a palavra final.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setFiltroResultado("todos")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filtroResultado === "todos"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Todas ({contadores.total})
              </button>
              <button
                type="button"
                onClick={() => setFiltroResultado("pendentes")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filtroResultado === "pendentes"
                    ? "bg-background text-primary shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Pendentes ({contadores.pendentes})
              </button>
              <button
                type="button"
                onClick={() => setFiltroResultado("aprovadas")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filtroResultado === "aprovadas"
                    ? "bg-background text-emerald-700 dark:text-emerald-400 shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Lucrativas ({contadores.aprovadas})
              </button>
              <button
                type="button"
                onClick={() => setFiltroResultado("sem_fonte")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filtroResultado === "sem_fonte"
                    ? "bg-background text-amber-700 dark:text-amber-400 shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Sem Fonte ({contadores.semFonte})
              </button>
              <button
                type="button"
                onClick={() => setFiltroResultado("reprovadas")}
                className={`px-2.5 py-1.5 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  filtroResultado === "reprovadas"
                    ? "bg-background text-foreground shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                Reprovadas ({contadores.reprovadas})
              </button>
            </div>

            {resultados.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleLimparResultados}
                className="h-8 px-2.5 text-xs text-muted-foreground hover:text-destructive gap-1 cursor-pointer whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Limpar
              </Button>
            )}
          </div>
        </div>

        {resultadosFiltrados.length === 0 ? (
          <Card className="p-10 rounded-xl border border-border bg-card shadow-none text-center space-y-2">
            <Bot className="w-7 h-7 mx-auto text-muted-foreground/45" />
            <p className="text-sm font-semibold text-foreground">
              Nenhuma cotação nesta visão ainda
            </p>
            <p className="text-xs text-muted-foreground max-w-md mx-auto leading-relaxed">
              Adicione seus produtos ou serviços acima — o Piloto Automático executa sozinho às 11:00 e 18:00 todos os dias, ou clique em{" "}
              <strong className="text-foreground">Executar Varredura Agora</strong>.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {resultadosFiltrados.map((item) => {
              const capagEstilo = obterEstiloNotaCapag(item.notaCapag);
              const descartadaUsuario = item.revisaoUsuario === "descartada";
              const confirmadaUsuario = item.revisaoUsuario === "confirmada";
              const aprovada =
                !descartadaUsuario &&
                (item.decisao === "aprovada_calendario" || item.agendadaNoCalendario);
              const ehSemFonte =
                !descartadaUsuario &&
                item.decisao === "sem_fonte_confiavel" &&
                !item.agendadaNoCalendario;
              const calc = item.calculoFiscal;
              const cot = item.cotacao;
              const frete = item.calculoFrete;
              const radar = item.radarArmadilhas;
              const comp = item.competitividade;
              const temArmadilhas = Boolean(radar && radar.totalArmadilhas > 0);
              const riscoAlto = radar?.nivelRisco === "alto";
              const feedbackAtual = config.feedbackDisputas?.[item.id];
              const orgaoJaIgnorado = (config.orgaosIgnorados || []).some(
                (o) => o.toLowerCase() === item.orgao.toLowerCase()
              );
              const itensTR = item.itensAnalisados || [];
              const expandido = Boolean(itensExpandidos[item.id]);

              // Oferta atualmente selecionada (padrão: menor preço na posição 0)
              const ofertasLista = cot?.ofertas || [];
              const idxOfertaAtiva = Math.min(
                Math.max(0, item.ofertaSelecionadaIndex ?? 0),
                Math.max(0, ofertasLista.length - 1)
              );
              const ofertaAtiva = ofertasLista[idxOfertaAtiva];
              const canaisUnicos =
                cot?.totalCanaisUnicos ||
                new Set(
                  ofertasLista.map((o) =>
                    extrairNomeCanalDeUrl(o.url || "", o.fonte).toLowerCase()
                  )
                ).size;

              // Resolve o site/canal real que justificou a cotação
              const urlCanalCotacao =
                (ofertaAtiva && /^https?:\/\//i.test(String(ofertaAtiva.url || ""))
                  ? ofertaAtiva.url
                  : "") ||
                cot?.urlCanalPrincipal ||
                ofertasLista.find((o) => /^https?:\/\//i.test(String(o?.url || "")))?.url ||
                cot?.fontesWeb?.find((f) => /^https?:\/\//i.test(String(f?.url || "")))?.url ||
                "";
              const nomeCanalCotacao = cot
                ? (ofertaAtiva
                    ? extrairNomeCanalDeUrl(ofertaAtiva.url || "", ofertaAtiva.fonte)
                    : "") ||
                  cot.canalPrincipal ||
                  (urlCanalCotacao
                    ? extrairNomeCanalDeUrl(urlCanalCotacao, cot.fontePrincipal)
                    : cot.fontePrincipal)
                : "";
              const precoCanalCotacao =
                ofertaAtiva?.precoUnitario || cot?.precoUnitarioMedio || 0;
              const temCotacaoVerificada = Boolean(
                cot && !ehSemFonte && cot.fonteConfiavel !== false && cot.precoUnitarioMedio > 0
              );

              const totalImpostoFrete = calc
                ? Math.round((calc.valorImpostosTotal + calc.valorFreteDespesasTotal) * 100) / 100
                : 0;

              return (
                <article
                  key={item.id}
                  data-testid="autopilot-result-card"
                  className={`rounded-xl border border-border bg-card p-5 sm:p-6 transition-colors ${
                    descartadaUsuario ? "opacity-75" : ""
                  }`}
                >
                  {/* ZONA 1: Cabeçalho de Contexto, Status & Identificação da Disputa */}
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground min-w-0">
                        <span>{item.municipio ? `${item.municipio}/${item.uf}` : item.uf}</span>
                        <span aria-hidden="true">·</span>
                        <span className={`font-semibold ${capagEstilo.badgeText}`}>
                          CAPAG {item.notaCapag}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="text-foreground font-medium">{item.objetoBuscado}</span>
                        {item.dataHoraDisputa && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">Sessão {item.dataHoraDisputa}</span>
                          </>
                        )}
                        {item.executadoEmSegundoPlano && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>Automático 24h</span>
                          </>
                        )}
                      </div>

                      <div className="shrink-0">
                        {descartadaUsuario ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                            <Ban className="w-3.5 h-3.5" />
                            Descartada por você
                          </span>
                        ) : aprovada ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                            <CalendarCheck2 className="w-3.5 h-3.5" />
                            Agendada no Calendário
                            <span className="font-normal text-muted-foreground">
                              · {confirmadaUsuario ? "Confirmada" : "Revisão pendente"}
                            </span>
                          </span>
                        ) : ehSemFonte ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                            <AlertCircle className="w-3.5 h-3.5" />
                            Sem Fonte Real de Preço
                          </span>
                        ) : item.decisao === "reprovada_capag" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                            <ShieldAlert className="w-3.5 h-3.5" />
                            CAPAG {item.notaCapag} Reprovado
                          </span>
                        ) : item.decisao === "reprovada_margem" ? (
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-destructive">
                            <TrendingDown className="w-3.5 h-3.5" />
                            Abaixo do Lucro Mínimo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                            <AlertCircle className="w-3.5 h-3.5" />
                            Erro na Análise
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="space-y-1">
                      <h5 className="text-[15px] font-semibold text-foreground leading-snug">
                        {item.orgao}
                        {item.numeroCompra ? (
                          <span className="font-normal text-muted-foreground">
                            {" "}
                            — {item.numeroCompra}
                          </span>
                        ) : null}
                      </h5>
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2 max-w-4xl">
                        {item.objetoCompra}
                      </p>
                    </div>
                  </div>

                  {/* ZONA 2: Faixa Financeira Tabular (divisória superior e inferior nítida) */}
                  <div className="mt-4 py-4 border-y border-border/70">
                    {calc && temCotacaoVerificada ? (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 sm:gap-6 tabular-nums">
                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            Estimado ({item.quantidadeReferencia} {item.unidadeReferencia})
                          </p>
                          <p className="text-[15px] font-semibold text-foreground">
                            {formatarMoeda(calc.receitaEstimadaTotal)}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            Custo Cotado (
                            {labelOrigemCusto(
                              item.origemCustoPrincipal,
                              config.descontoAtacadoPercentual
                            )}
                            )
                          </p>
                          <p className="text-[15px] font-semibold text-foreground">
                            {formatarMoeda(precoCanalCotacao)}/
                            {item.unidadeReferencia.toLowerCase()}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            Imposto ({formatarPctCurto(calc.aliquotaTotalImpostos)}) + Frete
                          </p>
                          <p className="text-[15px] font-semibold text-foreground">
                            {formatarMoeda(totalImpostoFrete)}
                          </p>
                        </div>

                        <div className="space-y-1">
                          <p className="text-xs text-muted-foreground">
                            Lucro Líquido (mín.{" "}
                            {formatarPctCurto(calc.margemLucroMinimaExigida ?? lucroMinimoAtual)})
                          </p>
                          <p
                            className={`text-[15px] font-semibold flex items-center gap-1.5 ${
                              calc.atingiuMargemMinima
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-destructive"
                            }`}
                          >
                            {calc.atingiuMargemMinima ? (
                              <TrendingUp className="w-4 h-4 shrink-0" />
                            ) : (
                              <TrendingDown className="w-4 h-4 shrink-0" />
                            )}
                            <span>
                              {formatarMoeda(calc.lucroLiquidoTotal)} (
                              {formatarPctCurto(calc.margemLiquidaPercentual)})
                            </span>
                          </p>
                        </div>
                      </div>
                    ) : ehSemFonte ? (
                      <p className="text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
                        {item.motivoDecisao}
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {item.motivoDecisao}
                      </p>
                    )}
                  </div>

                  {/* ZONA 3: Fonte Real da Cotação & Aviso de Risco (quando houver) */}
                  {(temCotacaoVerificada && nomeCanalCotacao) || (temArmadilhas && radar) ? (
                    <div className="pt-4 space-y-2 text-xs">
                      {temCotacaoVerificada && nomeCanalCotacao && (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-muted-foreground">
                            {idxOfertaAtiva === 0 && ofertasLista.length > 1
                              ? "Fonte da cotação (menor preço):"
                              : "Fonte da cotação:"}
                          </span>
                          {urlCanalCotacao ? (
                            <a
                              href={urlCanalCotacao}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 font-semibold text-primary hover:underline"
                            >
                              <span>{nomeCanalCotacao}</span>
                              <span className="text-muted-foreground font-normal tabular-nums">
                                ({formatarMoeda(precoCanalCotacao)}/
                                {item.unidadeReferencia.toLowerCase()})
                              </span>
                              <ExternalLink className="w-3 h-3 shrink-0" />
                            </a>
                          ) : (
                            <span className="font-semibold text-foreground">
                              {nomeCanalCotacao}{" "}
                              <span className="text-muted-foreground font-normal tabular-nums">
                                ({formatarMoeda(precoCanalCotacao)}/
                                {item.unidadeReferencia.toLowerCase()})
                              </span>
                            </span>
                          )}
                          {ofertasLista.length > 1 && (
                            <span className="text-muted-foreground">
                              · cotado em {Math.max(canaisUnicos, 1)}{" "}
                              {Math.max(canaisUnicos, 1) === 1 ? "loja" : "lojas"} (
                              {ofertasLista.length} opções)
                            </span>
                          )}
                        </div>
                      )}

                      {temArmadilhas && radar && (
                        <button
                          type="button"
                          onClick={() =>
                            setItensExpandidos((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                          }
                          className={`inline-flex items-center gap-1.5 text-xs font-medium hover:underline cursor-pointer ${
                            riscoAlto
                              ? "text-destructive"
                              : "text-amber-700 dark:text-amber-400"
                          }`}
                        >
                          <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {riscoAlto ? "Alerta de Risco Alto" : "Atenção no Edital"} ·{" "}
                            {radar.armadilhas
                              .slice(0, 2)
                              .map((a) => a.titulo)
                              .join(" · ")}
                          </span>
                        </button>
                      )}
                    </div>
                  ) : null}

                  {/* ZONA 4: Rodapé de Ações */}
                  <div className="mt-4 pt-4 border-t border-border/50 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant={ofertasLista.length > 0 ? "default" : "outline"}
                        size="sm"
                        onClick={() => handleAbrirComparadorOfertas(item)}
                        className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
                      >
                        <Store className="w-3.5 h-3.5" />
                        {ofertasLista.length > 0
                          ? `Comparar Ofertas (${ofertasLista.length})`
                          : "Pesquisar Ofertas"}
                      </Button>

                      {(aprovada || item.kitPrePreparado || calc) && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => handleAbrirKitDisputa(item)}
                          className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
                        >
                          <BriefcaseBusiness className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                          Kit Pré-Preparado
                        </Button>
                      )}

                      {item.linkPNCP && (
                        <a
                          href={item.linkPNCP}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background hover:bg-muted px-3 h-8 text-xs font-medium text-foreground transition-colors whitespace-nowrap"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Abrir no PNCP
                        </a>
                      )}
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setItensExpandidos((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <span>{expandido ? "Ocultar detalhes" : "Ver detalhes"}</span>
                        {expandido ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSolicitarExclusaoDisputa(item)}
                        aria-label={`Excluir cotação ${item.orgao}`}
                        title="Apagar esta cotação e bloquear nas próximas buscas automáticas"
                        className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-destructive transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Excluir</span>
                      </button>
                    </div>
                  </div>

                  {/* Gaveta Expansível de Detalhes (bem espaçada e separada por zonas) */}
                  {expandido && (
                    <div className="mt-4 pt-5 border-t border-border space-y-5 text-xs">
                      <p className="text-muted-foreground leading-relaxed">{item.motivoDecisao}</p>

                      {calc && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">Estratégia de Lances</p>
                            <p className="font-medium text-foreground">
                              Piso: {formatarMoeda(calc.valorMinimoPisoTotal)} · Alvo:{" "}
                              {formatarMoeda(calc.nossoValorAlvoTotal)}
                            </p>
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs text-muted-foreground">Tributos e Logística</p>
                            <p className="font-medium text-foreground">
                              {calc.resumoFiscalCurto}
                              {frete ? ` · ${frete.resumoCurto}` : ""}
                            </p>
                          </div>
                          {comp && (
                            <div className="space-y-1">
                              <p className="text-xs text-muted-foreground">Competitividade PNCP</p>
                              <p className="font-medium text-foreground">
                                {comp.amostraAnalisada > 0
                                  ? `${
                                      comp.classificacao === "agressiva"
                                        ? "Agressiva"
                                        : comp.classificacao === "moderada"
                                          ? "Moderada"
                                          : "Saudável"
                                    } (-${formatarPctCurto(comp.descontoMedioHistoricoPct)} em ${
                                      comp.amostraAnalisada
                                    } certames)`
                                  : "Sem histórico suficiente"}
                              </p>
                            </div>
                          )}
                        </div>
                      )}

                      {cot && (cot.ofertas.length > 0 || cot.fontesWeb.length > 0) && (
                        <div className="space-y-2 pt-4 border-t border-border/60">
                          <p className="text-xs font-semibold text-foreground">
                            Ofertas e canais verificados
                          </p>
                          <div className="divide-y divide-border/50">
                            {cot.ofertas.map((of, oIdx) => (
                              <div
                                key={`${item.id}-of-${oIdx}`}
                                className="flex flex-wrap items-center justify-between gap-3 py-2"
                              >
                                <div className="min-w-0 flex-1">
                                  <span className="font-medium text-foreground">{of.fonte}</span>
                                  <span className="text-muted-foreground"> — {of.titulo}</span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                                  <span className="font-semibold text-foreground">
                                    {formatarMoeda(of.precoUnitario)}
                                  </span>
                                  {of.url && (
                                    <a
                                      href={of.url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-primary hover:underline"
                                    >
                                      <span>Abrir site</span>
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {temArmadilhas && radar && (
                        <div className="space-y-2 pt-4 border-t border-border/60">
                          <p className="text-xs font-semibold text-foreground">
                            Pontos de atenção do Edital ({radar.totalArmadilhas})
                          </p>
                          <ul className="space-y-2 text-muted-foreground">
                            {radar.armadilhas.map((arm, aIdx) => (
                              <li
                                key={`${item.id}-arm-${aIdx}`}
                                className="flex items-start gap-2 leading-relaxed"
                              >
                                <ShieldAlert
                                  className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                    arm.severidade === "alta"
                                      ? "text-destructive"
                                      : "text-amber-700 dark:text-amber-400"
                                  }`}
                                />
                                <span>
                                  <strong className="text-foreground">{arm.titulo}:</strong>{" "}
                                  {arm.descricao}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {itensTR.length > 0 && (
                        <div className="space-y-2 pt-4 border-t border-border/60">
                          <p className="text-xs font-semibold text-foreground">
                            Itens do Termo de Referência analisados ({itensTR.length})
                          </p>
                          <div className="rounded-lg border border-border overflow-x-auto">
                            <table className="w-full text-xs">
                              <thead className="bg-muted/40 border-b border-border text-muted-foreground">
                                <tr>
                                  <th className="text-left px-3 py-2 font-medium">Item</th>
                                  <th className="text-right px-3 py-2 font-medium">Qtd</th>
                                  <th className="text-right px-3 py-2 font-medium">Estimado</th>
                                  <th className="text-right px-3 py-2 font-medium">Custo Unit.</th>
                                  <th className="text-left px-3 py-2 font-medium">Canal</th>
                                  <th className="text-right px-3 py-2 font-medium">Margem</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border tabular-nums">
                                {itensTR.map((tr, i) => (
                                  <tr key={`${item.id}-tr-${i}`}>
                                    <td className="px-3 py-2 font-medium text-foreground max-w-[260px] truncate">
                                      {tr.numeroItem ? `#${tr.numeroItem} ` : ""}
                                      {tr.descricao}
                                    </td>
                                    <td className="px-3 py-2 text-right text-muted-foreground">
                                      {tr.quantidade} {tr.unidade}
                                    </td>
                                    <td className="px-3 py-2 text-right text-foreground">
                                      {formatarMoeda(tr.valorTotalEstimado)}
                                    </td>
                                    <td className="px-3 py-2 text-right text-foreground">
                                      {formatarMoeda(tr.custoUnitario)}
                                    </td>
                                    <td className="px-3 py-2 text-muted-foreground">
                                      {tr.fornecedorReferencia ||
                                        labelOrigemCusto(
                                          tr.origemCusto,
                                          tr.descontoAtacadoAplicadoPct
                                        )}
                                    </td>
                                    <td
                                      className={`px-3 py-2 text-right font-semibold ${
                                        tr.margemBrutaPct >= 20
                                          ? "text-emerald-700 dark:text-emerald-400"
                                          : "text-foreground"
                                      }`}
                                    >
                                      {formatarPctCurto(tr.margemBrutaPct)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Ações secundárias */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-border/60">
                        <div className="flex flex-wrap items-center gap-2">
                          {onSelectForAnalysis && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                onSelectForAnalysis(
                                  [
                                    `Órgão: ${item.orgao}`,
                                    `Número: ${item.numeroCompra}`,
                                    `UF/Município: ${item.municipio ? `${item.municipio}/${item.uf}` : item.uf}`,
                                    `Objeto: ${item.objetoCompra}`,
                                    item.linkPNCP ? `Link PNCP: ${item.linkPNCP}` : "",
                                    item.numeroControlePNCP
                                      ? `ID PNCP: ${item.numeroControlePNCP}`
                                      : "",
                                  ]
                                    .filter(Boolean)
                                    .join("\n")
                                )
                              }
                              className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-primary" />
                              Abrir no Analisador
                            </Button>
                          )}

                          {!aprovada && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => handleAgendarManualmente(item)}
                              className="h-8 px-3 text-xs font-medium text-muted-foreground hover:text-foreground gap-1.5 cursor-pointer whitespace-nowrap"
                            >
                              <CalendarCheck2 className="w-3.5 h-3.5" />
                              Agendar mesmo assim
                            </Button>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <Button
                            type="button"
                            variant={feedbackAtual === "relevante" ? "secondary" : "ghost"}
                            size="sm"
                            onClick={() => handleFeedbackRelevante(item)}
                            className={`h-8 px-2.5 text-xs font-medium gap-1 cursor-pointer ${
                              feedbackAtual === "relevante"
                                ? "text-emerald-700 dark:text-emerald-400"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                            <span>{feedbackAtual === "relevante" ? "Relevante" : "Útil"}</span>
                          </Button>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={orgaoJaIgnorado}
                            onClick={() => handleIgnorarOrgaoDisputa(item)}
                            className="h-8 px-2.5 text-xs font-medium text-muted-foreground hover:text-destructive gap-1 cursor-pointer"
                          >
                            <Ban className="w-3.5 h-3.5" />
                            <span>{orgaoJaIgnorado ? "Órgão ignorado" : "Ignorar órgão"}</span>
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Modal Dedicado: Catálogo Próprio de Fornecedores (CSV/Excel + Cadastro Manual) */}
      <AutopilotSuppliersModal
        open={modalFornecedoresAberto}
        onOpenChange={setModalFornecedoresAberto}
        catalogo={config.catalogoFornecedores || []}
        descontoAtacadoPercentual={config.descontoAtacadoPercentual}
        onAdicionarItem={handleAdicionarFornecedorItem}
        onImportarItens={handleImportarFornecedoresItens}
        onRemoverItem={handleRemoverFornecedor}
      />

      {/* Modal Dedicado: Servidor 24h & Histórico de Execuções */}
      <AutopilotServerModal
        open={modalServidorAberto}
        onOpenChange={setModalServidorAberto}
        serverStatus={serverStatus}
        carregandoServidor={carregandoServidor}
        rodandoNoServidor={rodandoNoServidor}
        onAtualizar={recarregarStatusServidor}
        onRodarNoServidorAgora={handleRodarNoServidorAgora}
        onMarcarNotificacoesLidas={handleMarcarNotificacoesLidas}
      />

      {/* Modal do Kit Pré-Preparado IA (Checklist, Estratégia & Piso, Rascunho de Proposta PDF) */}
      <AutopilotKitModal
        kit={kitModalAberto}
        open={Boolean(kitModalAberto)}
        onOpenChange={(open) => {
          if (!open) setKitModalAberto(null);
        }}
        onKitUpdated={(kitAtualizado) => {
          setKitModalAberto(kitAtualizado);
          setResultados((prev) =>
            prev.map((r) =>
              r.id === kitAtualizado.disputaId ? { ...r, kitPrePreparado: kitAtualizado } : r
            )
          );
        }}
      />

      {/* Painel Lateral Comparativo de Ofertas & Dossiê (Estilo Google Shopping + Decisão Final) */}
      <AutopilotOffersDrawer
        open={Boolean(drawerDisputa)}
        onOpenChange={(open) => {
          if (!open) {
            setDrawerDisputaId(null);
            setAvisoPesquisaDrawer(null);
          }
        }}
        item={drawerDisputa}
        config={config}
        pesquisandoMais={pesquisandoMaisLojas}
        avisoPesquisa={avisoPesquisaDrawer}
        onSelecionarOferta={handleSelecionarOfertaDisputa}
        onConfirmarParticipacao={handleConfirmarParticipacaoDisputa}
        onDescartarDisputa={handleDescartarDisputa}
        onPesquisarMaisLojas={handlePesquisarMaisLojasDisputa}
        onAbrirKit={(disputaItem) => {
          setDrawerDisputaId(null);
          handleAbrirKitDisputa(disputaItem);
        }}
      />

      {/* Diálogo de Confirmação ao Excluir Cotação que já está no Calendário */}
      <Dialog
        open={Boolean(disputaParaExcluir)}
        onOpenChange={(open) => {
          if (!open) setDisputaParaExcluir(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold text-foreground">
              Apagar cotação agendada no Calendário?
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground leading-relaxed pt-1">
              {disputaParaExcluir ? (
                <>
                  <strong className="text-foreground">{disputaParaExcluir.orgao}</strong>
                  {disputaParaExcluir.numeroCompra ? ` — ${disputaParaExcluir.numeroCompra}` : ""} já
                  está agendada no Calendário. Ela será removida desta lista e bloqueada para não
                  voltar nas buscas automáticas (11h e 18h). Deseja remover também do Calendário?
                </>
              ) : null}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-col sm:flex-row gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDisputaParaExcluir(null)}
              className="h-9 px-3 text-xs cursor-pointer whitespace-nowrap"
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                disputaParaExcluir && executarExclusaoDisputa(disputaParaExcluir, false)
              }
              className="h-9 px-3 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Apagar só desta lista
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() =>
                disputaParaExcluir && executarExclusaoDisputa(disputaParaExcluir, true)
              }
              className="h-9 px-3 text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              Apagar e remover do Calendário
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
