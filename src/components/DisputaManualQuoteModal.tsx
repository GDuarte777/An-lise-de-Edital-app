import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowUpRight,
  Building2,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  ExternalLink,
  History,
  ImageOff,
  Link2,
  Loader2,
  Package,
  Pencil,
  Plus,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Store,
  Trash2,
  Trophy,
  Truck,
  X,
} from "lucide-react";
import type { DisputaRow, EditalAnalysis } from "../types";
import {
  type ConformidadeOferta,
  type CotacaoManualDisputa,
  type ModoImpostoCotacaoManual,
  type MoedaCotacaoManual,
  type OfertaCotacaoManual,
  type PeriodoCobrancaCotacao,
  calcularMetricasOfertaExcel,
  calcularResumoCotacaoManual,
  criarCotacaoManualInicial,
  detectarDivergenciasComEdital,
  extrairDadosProdutoDoLink,
  extrairNomeFornecedorDeLink,
  gerarIdOfertaManual,
  labelPeriodoCotacao,
  normalizarLinkSeguro,
  obterDataHojeIso,
  parseNumeroMonetario,
  resolverQuantidadeCotacao,
} from "../utils/cotacaoManualDisputa";
import { cn } from "../lib/utils";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

export type EditalItemOption = NonNullable<EditalAnalysis["itensEdital"]>[number];

export interface SaveCotacaoResult {
  ok: boolean;
  error?: string;
  cotacaoSalva?: CotacaoManualDisputa;
}

interface DisputaManualQuoteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disputa: DisputaRow | null;
  cotacaoInicial: CotacaoManualDisputa | null;
  itensEdital?: EditalItemOption[];
  empresaPadrao?: { cnpj?: string; razonSocial?: string } | null;
  onSave: (
    cotacao: CotacaoManualDisputa,
    cotacaoAnterior?: CotacaoManualDisputa | null
  ) => Promise<SaveCotacaoResult | void> | SaveCotacaoResult | void;
  onDeleteCotacao?: (
    disputaId: string
  ) => Promise<{ ok: boolean; error?: string } | void> | { ok: boolean; error?: string } | void;
  onApplyTargetsToDisputa?: (
    disputaId: string,
    valores: { nossoValorAlvo: number; valorMinimoPiso: number }
  ) => void;
}

type ModalTab = "planilha" | "viabilidade" | "historico";

const CONFORMIDADE_LABELS: Record<ConformidadeOferta, string> = {
  conforme: "100% Conforme",
  parcial: "Parcial",
  nao_conforme: "Não conforme",
  a_verificar: "A verificar",
};

function formatBRL(value: number): string {
  return (Number.isFinite(value) ? value : 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatNumberForInput(value: number): string {
  if (!Number.isFinite(value) || value === 0) return "";
  return String(value).replace(".", ",");
}

function formatDataHoraBR(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function parseValorEstimadoItemEdital(item: EditalItemOption): number {
  const bruto = parseNumeroMonetario(item.valorEstimado);
  if (bruto <= 0) return 0;
  return bruto;
}

function serializarDraftComparacao(cot: CotacaoManualDisputa | null): string {
  if (!cot) return "";
  const { atualizadoEm: _a, historico: _h, ...rest } = cot;
  return JSON.stringify(rest);
}

export default function DisputaManualQuoteModal({
  open,
  onOpenChange,
  disputa,
  cotacaoInicial,
  itensEdital = [],
  empresaPadrao = null,
  onSave,
  onDeleteCotacao,
  onApplyTargetsToDisputa,
}: DisputaManualQuoteModalProps) {
  const [draft, setDraft] = useState<CotacaoManualDisputa | null>(null);
  const [activeTab, setActiveTab] = useState<ModalTab>("planilha");
  const initialSnapshotRef = useRef<string>("");

  const [linkInput, setLinkInput] = useState("");
  const [itemEditalSelecionadoIdx, setItemEditalSelecionadoIdx] = useState<string>("");
  const [extraindoLink, setExtraindoLink] = useState(false);
  const [avisoExtracao, setAvisoExtracao] = useState<{
    tipo: "erro" | "aviso" | "sucesso";
    texto: string;
  } | null>(null);

  const [editandoDetalhesId, setEditandoDetalhesId] = useState<string | null>(null);
  const [erroDetalhes, setErroDetalhes] = useState<string | null>(null);
  const [imagensComErro, setImagensComErro] = useState<Record<string, boolean>>({});
  const [cellDrafts, setCellDrafts] = useState<Record<string, string>>({});
  const [alvosAplicadosFeedback, setAlvosAplicadosFeedback] = useState(false);

  const [salvando, setSalvando] = useState(false);
  const [excluindoCotacao, setExcluindoCotacao] = useState(false);
  const [erroServidor, setErroServidor] = useState<string | null>(null);
  const [sucessoServidor, setSucessoServidor] = useState<string | null>(null);
  const [confirmandoFecharNaoSalvo, setConfirmandoFecharNaoSalvo] = useState(false);
  const [confirmandoExcluirCotacao, setConfirmandoExcluirCotacao] = useState(false);
  const [confirmandoExcluirOfertaId, setConfirmandoExcluirOfertaId] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !disputa) return;
    const hoje = obterDataHojeIso();
    const base: CotacaoManualDisputa = cotacaoInicial
      ? {
          ...cotacaoInicial,
          empresaCnpj: cotacaoInicial.empresaCnpj || empresaPadrao?.cnpj || "",
          empresaRazaoSocial: cotacaoInicial.empresaRazaoSocial || empresaPadrao?.razonSocial || "",
          ofertas: cotacaoInicial.ofertas.map((o) => ({
            ...o,
            quantidade: resolverQuantidadeCotacao(cotacaoInicial, o),
            modoImposto: o.modoImposto ?? cotacaoInicial.modoImposto ?? "valor",
            impostoValor:
              o.impostoValor !== undefined ? o.impostoValor : cotacaoInicial.impostoValorTotal || 0,
            impostoPercentual:
              o.impostoPercentual !== undefined
                ? o.impostoPercentual
                : cotacaoInicial.impostoPercentual || 0,
            valorOrgao:
              o.valorOrgao !== undefined ? o.valorOrgao : cotacaoInicial.valorVendaReferencia || 0,
            modoLucroDesejado: o.modoLucroDesejado ?? "percentual",
            lucroDesejadoPercentual:
              o.lucroDesejadoPercentual !== undefined
                ? o.lucroDesejadoPercentual
                : cotacaoInicial.margemMinimaAlvo || 0,
            lucroDesejadoValor: o.lucroDesejadoValor ?? 0,
            dataPesquisa: o.dataPesquisa || hoje,
            conformidade: o.conformidade || "a_verificar",
            moeda: o.moeda === "USD" ? "USD" : "BRL",
            periodoCotado: o.periodoCotado || "unico",
            periodoEdital: o.periodoEdital || "unico",
          })),
        }
      : criarCotacaoManualInicial(disputa, empresaPadrao);

    setDraft(base);
    initialSnapshotRef.current = serializarDraftComparacao(base);
    setActiveTab("planilha");
    setLinkInput("");
    setItemEditalSelecionadoIdx("");
    setExtraindoLink(false);
    setAvisoExtracao(null);
    setEditandoDetalhesId(null);
    setErroDetalhes(null);
    setImagensComErro({});
    setCellDrafts({});
    setAlvosAplicadosFeedback(false);
    setSalvando(false);
    setExcluindoCotacao(false);
    setErroServidor(null);
    setSucessoServidor(null);
    setConfirmandoFecharNaoSalvo(false);
    setConfirmandoExcluirCotacao(false);
    setConfirmandoExcluirOfertaId(null);
  }, [open, disputa, cotacaoInicial, empresaPadrao]);

  const resumo = useMemo(() => {
    if (!draft) return null;
    return calcularResumoCotacaoManual(draft, 0);
  }, [draft]);

  const isDirty = useMemo(() => {
    if (!draft) return false;
    return serializarDraftComparacao(draft) !== initialSnapshotRef.current;
  }, [draft]);

  const maisBarataConformePorOferta = useMemo(() => {
    const ids = new Set<string>();
    if (!resumo) return ids;
    for (const g of resumo.gruposItens) {
      if (g.ofertaMaisBarataConformeId) ids.add(g.ofertaMaisBarataConformeId);
    }
    return ids;
  }, [resumo]);

  if (!disputa || !draft || !resumo) return null;

  const ofertaEditandoDetalhes = editandoDetalhesId
    ? draft.ofertas.find((o) => o.id === editandoDetalhesId) || null
    : null;

  const atualizarDraft = (updater: (prev: CotacaoManualDisputa) => CotacaoManualDisputa) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setAlvosAplicadosFeedback(false);
    setSucessoServidor(null);
    setConfirmandoFecharNaoSalvo(false);
  };

  const atualizarOferta = (ofertaId: string, patch: Partial<OfertaCotacaoManual>) => {
    atualizarDraft((prev) => ({
      ...prev,
      ofertas: prev.ofertas.map((o) => (o.id === ofertaId ? { ...o, ...patch } : o)),
    }));
  };

  const tentarFecharModal = (proximoEstado: boolean) => {
    if (proximoEstado) {
      onOpenChange(true);
      return;
    }
    if (salvando || excluindoCotacao) return;
    if (isDirty) {
      setConfirmandoFecharNaoSalvo(true);
      return;
    }
    onOpenChange(false);
  };

  const itemEditalAtualSelecionado: EditalItemOption | null = (() => {
    if (!itemEditalSelecionadoIdx) return null;
    const idx = Number(itemEditalSelecionadoIdx);
    if (!Number.isInteger(idx) || idx < 0 || idx >= itensEdital.length) return null;
    return itensEdital[idx];
  })();

  const criarCamposEditalParaNovaOferta = (item?: EditalItemOption | null) => {
    if (!item) {
      return {
        quantidade: Math.max(1, Math.round(Number(disputa.quantidade) || 1)),
        valorOrgao: draft.valorVendaReferencia > 0 ? draft.valorVendaReferencia : 0,
        unidadeEdital: disputa.unidadeMedida || "UN",
      };
    }
    const qtd = Math.max(1, Math.round(Number(item.quantidade) || 1));
    const est = parseValorEstimadoItemEdital(item);
    return {
      itemEditalId: `edital-item-${item.numero}`,
      numeroItemEdital: String(item.numero),
      descricaoEdital: item.descricao || "",
      unidadeEdital: item.unidade || "UN",
      quantidade: qtd,
      valorOrgao: est,
    };
  };

  const handleImportarItensDoEdital = () => {
    if (!itensEdital.length) return;
    const hoje = obterDataHojeIso();
    const numerosExistentes = new Set(
      draft.ofertas
        .map((o) => String(o.numeroItemEdital || "").trim())
        .filter(Boolean)
    );
    const novos: OfertaCotacaoManual[] = [];
    for (const item of itensEdital) {
      const numStr = String(item.numero);
      if (numerosExistentes.has(numStr)) continue;
      const qtd = Math.max(1, Math.round(Number(item.quantidade) || 1));
      const est = parseValorEstimadoItemEdital(item);
      novos.push({
        id: gerarIdOfertaManual(),
        produto: item.descricao || `Item ${numStr}`,
        descricao: "",
        imagemUrl: "",
        fornecedor: "A cotar",
        link: "",
        precoUnitario: 0,
        custoSobConsulta: true,
        quantidade: qtd,
        frete: 0,
        freteGratis: false,
        modoImposto: draft.modoImposto || "valor",
        impostoValor: draft.modoImposto === "valor" ? draft.impostoValorTotal || 0 : 0,
        impostoPercentual: draft.modoImposto === "percentual" ? draft.impostoPercentual || 0 : 0,
        valorOrgao: est,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: draft.margemMinimaAlvo || 0,
        lucroDesejadoValor: 0,
        origemColeta: "manual",
        itemEditalId: `edital-item-${numStr}`,
        numeroItemEdital: numStr,
        descricaoEdital: item.descricao || "",
        unidadeEdital: item.unidade || "UN",
        dataPesquisa: hoje,
        conformidade: "a_verificar",
        moeda: "BRL",
        periodoCotado: "unico",
        periodoEdital: "unico",
      });
    }

    if (novos.length === 0) {
      setAvisoExtracao({
        tipo: "aviso",
        texto: "Todos os itens do edital já foram adicionados à cotação.",
      });
      return;
    }

    atualizarDraft((prev) => ({
      ...prev,
      ofertas: [...prev.ofertas, ...novos],
    }));
    setAvisoExtracao({
      tipo: "sucesso",
      texto: `${novos.length} ${novos.length === 1 ? "item do edital importado" : "itens do edital importados"} como "Sob consulta" (o estimado nunca entra como custo confirmado).`,
    });
  };

  const handleBuscarEAdicionarLink = async () => {
    const rawLink = linkInput.trim();
    if (!rawLink) {
      setAvisoExtracao({
        tipo: "erro",
        texto: "Cole o link de um produto antes de buscar.",
      });
      return;
    }

    setExtraindoLink(true);
    setAvisoExtracao(null);

    try {
      const resultado = await extrairDadosProdutoDoLink(rawLink);
      if (!resultado.ok || !resultado.dados) {
        setAvisoExtracao({
          tipo: "erro",
          texto: resultado.error || "Não foi possível coletar os dados deste link.",
        });
        return;
      }

      const dados = resultado.dados;
      const camposEdital = criarCamposEditalParaNovaOferta(itemEditalAtualSelecionado);
      const hoje = obterDataHojeIso();
      const tituloFinal = dados.titulo || itemEditalAtualSelecionado?.descricao || disputa.produtoItem || "Produto cotado";
      const divergencias = detectarDivergenciasComEdital(
        tituloFinal,
        dados.descricao,
        camposEdital.descricaoEdital
      );

      const novaOferta: OfertaCotacaoManual = {
        id: gerarIdOfertaManual(),
        produto: tituloFinal,
        descricao: dados.descricao || "",
        imagemUrl: dados.imagemUrl || "",
        fornecedor:
          dados.fornecedor || extrairNomeFornecedorDeLink(dados.link) || "Marketplace",
        link: dados.link,
        precoUnitario: dados.precoUnitario || 0,
        custoSobConsulta: dados.precoUnitario <= 0,
        quantidade: camposEdital.quantidade,
        frete: 0,
        freteGratis: Boolean(dados.freteGratis),
        modoImposto: draft.modoImposto || "valor",
        impostoValor: draft.modoImposto === "valor" ? draft.impostoValorTotal || 0 : 0,
        impostoPercentual: draft.modoImposto === "percentual" ? draft.impostoPercentual || 0 : 0,
        valorOrgao: camposEdital.valorOrgao,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: draft.margemMinimaAlvo || 0,
        lucroDesejadoValor: 0,
        avaliacao: dados.avaliacao,
        totalAvaliacoes: dados.totalAvaliacoes,
        origemColeta: dados.origemColeta || "direta",
        itemEditalId: camposEdital.itemEditalId,
        numeroItemEdital: camposEdital.numeroItemEdital,
        descricaoEdital: camposEdital.descricaoEdital,
        unidadeEdital: camposEdital.unidadeEdital,
        dataPesquisa: hoje,
        conformidade: divergencias.length > 0 ? "parcial" : "a_verificar",
        moeda: "BRL",
        periodoCotado: "unico",
        periodoEdital: "unico",
      };

      atualizarDraft((prev) => ({
        ...prev,
        ofertas: [...prev.ofertas, novaOferta],
      }));
      setLinkInput("");

      if (divergencias.length > 0) {
        setAvisoExtracao({
          tipo: "aviso",
          texto: `Produto adicionado com ${divergencias.length} alerta(s) de divergência frente ao edital — revise os detalhes (o salvamento continua liberado).`,
        });
      } else if (resultado.parcial || dados.precoUnitario <= 0) {
        setAvisoExtracao({
          tipo: "aviso",
          texto:
            resultado.aviso ||
            "Produto adicionado. Confira ou ajuste o preço, quantidade, frete e imposto na planilha abaixo.",
        });
      } else {
        setAvisoExtracao({
          tipo: "sucesso",
          texto: `Produto coletado de ${novaOferta.fornecedor} e adicionado à comparação.`,
        });
      }
    } finally {
      setExtraindoLink(false);
    }
  };

  const handleAdicionarManual = (baseItem?: OfertaCotacaoManual) => {
    const hoje = obterDataHojeIso();
    const novaId = gerarIdOfertaManual();
    const camposEdital = baseItem
      ? {
          itemEditalId: baseItem.itemEditalId || (baseItem.numeroItemEdital ? `item:${baseItem.numeroItemEdital}` : `grupo-${baseItem.id}`),
          numeroItemEdital: baseItem.numeroItemEdital || "",
          descricaoEdital: baseItem.descricaoEdital || baseItem.produto,
          unidadeEdital: baseItem.unidadeEdital || "UN",
          quantidade: baseItem.quantidade || 1,
          valorOrgao: baseItem.valorOrgao || 0,
          periodoEdital: baseItem.periodoEdital || ("unico" as PeriodoCobrancaCotacao),
        }
      : {
          ...criarCamposEditalParaNovaOferta(itemEditalAtualSelecionado),
          periodoEdital: "unico" as PeriodoCobrancaCotacao,
        };

    const novaOferta: OfertaCotacaoManual = {
      id: novaId,
      produto: baseItem
        ? baseItem.produto
        : itemEditalAtualSelecionado?.descricao || disputa.produtoItem || "Novo produto",
      descricao: "",
      imagemUrl: "",
      fornecedor: baseItem ? "Novo fornecedor" : "Fornecedor manual",
      link: "",
      precoUnitario: 0,
      custoSobConsulta: false,
      quantidade: camposEdital.quantidade,
      frete: 0,
      freteGratis: false,
      modoImposto: draft.modoImposto || "valor",
      impostoValor: draft.modoImposto === "valor" ? draft.impostoValorTotal || 0 : 0,
      impostoPercentual: draft.modoImposto === "percentual" ? draft.impostoPercentual || 0 : 0,
      valorOrgao: camposEdital.valorOrgao,
      modoLucroDesejado: "percentual",
      lucroDesejadoPercentual: draft.margemMinimaAlvo || 0,
      lucroDesejadoValor: 0,
      origemColeta: "manual",
      itemEditalId: camposEdital.itemEditalId,
      numeroItemEdital: camposEdital.numeroItemEdital,
      descricaoEdital: camposEdital.descricaoEdital,
      unidadeEdital: camposEdital.unidadeEdital,
      dataPesquisa: hoje,
      conformidade: "a_verificar",
      moeda: "BRL",
      periodoCotado: "unico",
      periodoEdital: camposEdital.periodoEdital,
    };

    atualizarDraft((prev) => {
      // Se estamos adicionando um 2º fornecedor a uma oferta que ainda não tinha itemEditalId, vincula ambos
      const ofertasAtualizadas =
        baseItem && !baseItem.itemEditalId
          ? prev.ofertas.map((o) =>
              o.id === baseItem.id
                ? { ...o, itemEditalId: camposEdital.itemEditalId }
                : o
            )
          : prev.ofertas;
      return {
        ...prev,
        ofertas: [...ofertasAtualizadas, novaOferta],
      };
    });
    setEditandoDetalhesId(novaId);
    setErroDetalhes(null);
    setAvisoExtracao(null);
  };

  const handleConfirmarRemoverOferta = (ofertaId: string) => {
    atualizarDraft((prev) => {
      const restantes = prev.ofertas.filter((o) => o.id !== ofertaId);
      return {
        ...prev,
        ofertas: restantes,
        ofertaSelecionadaId:
          prev.ofertaSelecionadaId === ofertaId ? null : prev.ofertaSelecionadaId,
      };
    });
    if (editandoDetalhesId === ofertaId) {
      setEditandoDetalhesId(null);
    }
    setConfirmandoExcluirOfertaId(null);
  };

  const handleMarcarVencedor = (oferta: OfertaCotacaoManual) => {
    atualizarDraft((prev) => {
      const mesmoGrupo = (o: OfertaCotacaoManual) =>
        Boolean(oferta.itemEditalId && o.itemEditalId === oferta.itemEditalId) ||
        Boolean(oferta.numeroItemEdital && o.numeroItemEdital === oferta.numeroItemEdital);
      const jaSelecionada = prev.ofertaSelecionadaId === oferta.id;
      return {
        ...prev,
        ofertaSelecionadaId: jaSelecionada ? null : oferta.id,
        ofertas: prev.ofertas.map((o) => {
          if (o.id === oferta.id) {
            return { ...o, selecionadaNoItem: !jaSelecionada };
          }
          if (mesmoGrupo(o)) {
            return { ...o, selecionadaNoItem: false };
          }
          return o;
        }),
      };
    });
  };

  const getCellValue = (key: string, numericFallback: number): string => {
    if (Object.prototype.hasOwnProperty.call(cellDrafts, key)) {
      return cellDrafts[key];
    }
    return formatNumberForInput(numericFallback);
  };

  const setCellNumeric = (
    key: string,
    raw: string,
    onValidNumber: (val: number) => void
  ) => {
    setCellDrafts((prev) => ({ ...prev, [key]: raw }));
    onValidNumber(parseNumeroMonetario(raw));
  };

  const clearCellDraft = (key: string) => {
    setCellDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, key)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleAlternarModoImpostoOferta = (
    oferta: OfertaCotacaoManual,
    novoModo: ModoImpostoCotacaoManual
  ) => {
    if ((oferta.modoImposto || "valor") === novoModo) return;
    clearCellDraft(`${oferta.id}:imposto`);
    atualizarOferta(oferta.id, { modoImposto: novoModo });
  };

  const handleAlternarModoLucroOferta = (
    oferta: OfertaCotacaoManual,
    novoModo: ModoImpostoCotacaoManual
  ) => {
    if ((oferta.modoLucroDesejado || "percentual") === novoModo) return;
    clearCellDraft(`${oferta.id}:lucroDesejado`);
    atualizarOferta(oferta.id, { modoLucroDesejado: novoModo });
  };

  const handleAplicarPremissasEmTodasLinhas = () => {
    setCellDrafts((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) {
        if (k.endsWith(":imposto") || k.endsWith(":lucroDesejado")) delete next[k];
      }
      return next;
    });
    atualizarDraft((prev) => ({
      ...prev,
      ofertas: prev.ofertas.map((o) => ({
        ...o,
        modoImposto: prev.modoImposto,
        impostoPercentual: prev.impostoPercentual,
        impostoValor: prev.impostoValorTotal,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: prev.margemMinimaAlvo,
      })),
    }));
  };

  const handleSalvarDetalhesUrl = (
    ofertaId: string,
    campo: "link" | "imagemUrl",
    raw: string
  ) => {
    const trimmed = raw.trim();
    if (!trimmed) {
      setErroDetalhes(null);
      atualizarOferta(ofertaId, { [campo]: "" });
      return;
    }
    const check = normalizarLinkSeguro(trimmed);
    if (!check.valido) {
      setErroDetalhes(check.erro || "Link inválido. Use http:// ou https://.");
      return;
    }
    setErroDetalhes(null);
    if (campo === "imagemUrl") {
      setImagensComErro((prev) => ({ ...prev, [ofertaId]: false }));
      atualizarOferta(ofertaId, { imagemUrl: check.url });
    } else {
      const ofertaAtual = draft.ofertas.find((o) => o.id === ofertaId);
      const fornecedorAuto = extrairNomeFornecedorDeLink(check.url);
      atualizarOferta(ofertaId, {
        link: check.url,
        fornecedor:
          !ofertaAtual?.fornecedor || ofertaAtual.fornecedor === "Fornecedor manual"
            ? fornecedorAuto || ofertaAtual?.fornecedor || "Marketplace"
            : ofertaAtual.fornecedor,
      });
    }
  };

  const montarPayloadParaSalvar = (): CotacaoManualDisputa => {
    const ofertasSanitizadas = draft.ofertas.map((o) => {
      const linkCheck = normalizarLinkSeguro(o.link);
      const imgCheck = normalizarLinkSeguro(o.imagemUrl || "");
      return {
        ...o,
        produto: o.produto.replace(/\u00a0/g, " ").trim() || "Produto cotado",
        fornecedor: o.fornecedor.trim() || "Marketplace",
        link: linkCheck.valido ? linkCheck.url : "",
        imagemUrl: imgCheck.valido ? imgCheck.url : "",
        quantidade: Math.max(1, Math.round(Number(o.quantidade) || 1)),
      };
    });

    return {
      ...draft,
      ofertas: ofertasSanitizadas,
      atualizadoEm: new Date().toISOString(),
    };
  };

  const handleSalvar = async (fecharAposSalvar = true): Promise<boolean> => {
    setSalvando(true);
    setErroServidor(null);
    setSucessoServidor(null);
    try {
      const payload = montarPayloadParaSalvar();
      const resultado = await Promise.resolve(onSave(payload, cotacaoInicial));

      if (resultado && typeof resultado === "object" && resultado.ok === false) {
        setErroServidor(
          resultado.error ||
            "Falha ao salvar no servidor. Seus dados foram preservados na tela — tente novamente."
        );
        return false;
      }

      const finalCotacao =
        resultado && typeof resultado === "object" && resultado.cotacaoSalva
          ? resultado.cotacaoSalva
          : payload;

      setDraft(finalCotacao);
      initialSnapshotRef.current = serializarDraftComparacao(finalCotacao);
      setConfirmandoFecharNaoSalvo(false);
      setSucessoServidor("Cotação salva e confirmada no servidor.");

      if (fecharAposSalvar) {
        onOpenChange(false);
      }
      return true;
    } catch (err: any) {
      setErroServidor(
        err?.message ||
          "Erro de rede ao salvar no servidor. Seus dados continuam na tela."
      );
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const handleConfirmarExcluirCotacao = async () => {
    if (!onDeleteCotacao) return;
    setExcluindoCotacao(true);
    setErroServidor(null);
    try {
      const res = await Promise.resolve(onDeleteCotacao(disputa.id));
      if (res && typeof res === "object" && res.ok === false) {
        setErroServidor(res.error || "Não foi possível excluir a cotação no servidor.");
        setConfirmandoExcluirCotacao(false);
        return;
      }
      setConfirmandoExcluirCotacao(false);
      onOpenChange(false);
    } catch (err: any) {
      setErroServidor(err?.message || "Erro de rede ao excluir a cotação.");
      setConfirmandoExcluirCotacao(false);
    } finally {
      setExcluindoCotacao(false);
    }
  };

  const handleAplicarAlvos = async () => {
    if (!onApplyTargetsToDisputa || !resumo.temOferta) return;
    const salvo = await handleSalvar(false);
    if (!salvo) return;
    const alvoFinal =
      resumo.totalItens > 1 && resumo.lanceLimiteGeral > 0
        ? resumo.lanceLimiteGeral
        : resumo.lanceAlvoSugerido;
    const pisoFinal =
      resumo.totalItens > 1 && resumo.precoPisoGeral > 0
        ? resumo.precoPisoGeral
        : resumo.precoPisoSugerido;
    onApplyTargetsToDisputa(disputa.id, {
      nossoValorAlvo: alvoFinal,
      valorMinimoPiso: pisoFinal,
    });
    setAlvosAplicadosFeedback(true);
  };

  const corLucro = (status: ReturnType<typeof calcularMetricasOfertaExcel>["statusMargem"]) => {
    if (status === "saudavel") return "text-emerald-600 dark:text-emerald-400";
    if (status === "atencao") return "text-amber-600 dark:text-amber-400";
    if (status === "prejuizo") return "text-rose-600 dark:text-rose-400";
    return "text-muted-foreground";
  };

  const historicoEventos = draft.historico || [];
  const totalValorEstimadoDisputa = Math.max(0, Number(disputa.valorEstimadoItem) || 0);

  return (
    <Dialog open={open} onOpenChange={tentarFecharModal}>
      <DialogContent className="flex max-h-[94vh] w-full max-w-[calc(100vw-0.75rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1220px] sm:p-0">
        {/* ─────────── Cabeçalho ─────────── */}
        <DialogHeader className="border-b border-border/70 px-4 py-3.5 pr-12 text-left sm:px-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-base font-semibold tracking-tight text-foreground">
                  Cotação Manual
                </DialogTitle>
                {draft.ofertas.length > 0 && (
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    · {resumo.totalItens}{" "}
                    {resumo.totalItens === 1 ? "item" : "itens"} ({draft.ofertas.length}{" "}
                    {draft.ofertas.length === 1 ? "oferta" : "ofertas"})
                  </span>
                )}
                {isDirty && (
                  <span className="inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                    Alterações não salvas
                  </span>
                )}
              </div>
              <DialogDescription className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                {disputa.orgao || "Órgão não informado"}
                {disputa.numeroLicitacao ? ` · ${disputa.numeroLicitacao}` : ""}
                {disputa.produtoItem ? ` · ${disputa.produtoItem}` : ""}
              </DialogDescription>
            </div>

            {/* Navegação por abas */}
            <div
              role="tablist"
              aria-label="Seções da cotação"
              className="flex flex-wrap items-center gap-1 rounded-lg border border-border/70 bg-muted/40 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "planilha"}
                onClick={() => setActiveTab("planilha")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition",
                  activeTab === "planilha"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <ClipboardList className="h-3.5 w-3.5" />
                Planilha ({draft.ofertas.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "viabilidade"}
                onClick={() => setActiveTab("viabilidade")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition",
                  activeTab === "viabilidade"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Viabilidade & Premissas
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "historico"}
                onClick={() => setActiveTab("historico")}
                className={cn(
                  "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition",
                  activeTab === "historico"
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                <History className="h-3.5 w-3.5" />
                Histórico ({historicoEventos.length})
              </button>
            </div>
          </div>
        </DialogHeader>

        {/* ─────────── Banners de status do servidor / alterações não salvas ─────────── */}
        {(erroServidor || sucessoServidor || confirmandoFecharNaoSalvo) && (
          <div className="space-y-2 border-b border-border/70 bg-muted/20 px-4 py-2.5 sm:px-5">
            {erroServidor && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  {erroServidor}
                </span>
                <button
                  type="button"
                  onClick={() => setErroServidor(null)}
                  className="shrink-0 opacity-75 hover:opacity-100"
                  aria-label="Fechar erro"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {sucessoServidor && !erroServidor && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
                <span className="flex items-center gap-1.5 font-medium">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  {sucessoServidor}
                </span>
              </div>
            )}

            {confirmandoFecharNaoSalvo && (
              <div
                data-testid="confirm-unsaved-close"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                <span className="flex items-center gap-1.5 font-medium">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Você tem alterações não salvas na cotação. Deseja salvar antes de fechar?
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    disabled={salvando}
                    onClick={() => void handleSalvar(true)}
                  >
                    Salvar e fechar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => {
                      setConfirmandoFecharNaoSalvo(false);
                      onOpenChange(false);
                    }}
                  >
                    Descartar alterações
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => setConfirmandoFecharNaoSalvo(false)}
                  >
                    Continuar editando
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ─────────── Corpo rolável ─────────── */}
        <div className="flex-1 space-y-5 overflow-y-auto px-4 py-4 sm:px-5">
          {/* KPIs Consolidados (visíveis em Planilha e Viabilidade quando há ofertas) */}
          {activeTab !== "historico" && draft.ofertas.length > 0 && (
            <section className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
                <div className="rounded-xl border border-border/80 bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Custo Total Confirmado
                  </p>
                  <p
                    data-testid="kpi-custo-confirmado"
                    className="mt-0.5 font-mono text-base font-bold tabular-nums text-foreground"
                  >
                    {resumo.totalItensConfirmados > 0
                      ? formatBRL(resumo.custoTotalConfirmadoGeral)
                      : "Sob consulta"}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {resumo.totalItensConfirmados} confirmado(s)
                    {resumo.totalItensSobConsulta > 0
                      ? ` · ${resumo.totalItensSobConsulta} sob consulta`
                      : ""}
                  </p>
                </div>

                <div className="rounded-xl border border-border/80 bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Custo × Estimado
                  </p>
                  <p
                    className={cn(
                      "mt-0.5 font-mono text-base font-bold tabular-nums",
                      resumo.valorEstimadoConfirmadosGeral <= 0
                        ? "text-muted-foreground"
                        : resumo.diferencaCustoEstimadoGeralReais > 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-emerald-600 dark:text-emerald-400"
                    )}
                  >
                    {resumo.valorEstimadoConfirmadosGeral > 0 && resumo.custoTotalConfirmadoGeral > 0
                      ? `${resumo.diferencaCustoEstimadoGeralReais > 0 ? "+" : ""}${formatBRL(
                          resumo.diferencaCustoEstimadoGeralReais
                        )}`
                      : "—"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {resumo.valorEstimadoTotalGeral > 0
                      ? `Est.: ${formatBRL(resumo.valorEstimadoTotalGeral)}${
                          resumo.valorEstimadoConfirmadosGeral > 0 &&
                          resumo.custoTotalConfirmadoGeral > 0
                            ? ` (${resumo.diferencaCustoEstimadoGeralPercentual > 0 ? "+" : ""}${resumo.diferencaCustoEstimadoGeralPercentual.toFixed(1)}%)`
                            : ""
                        }`
                      : "Informe o estimado na planilha"}
                  </p>
                </div>

                <div className="rounded-xl border border-border/80 bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Preço Mínimo / Lance Limite
                  </p>
                  <p
                    className={cn(
                      "mt-0.5 font-mono text-base font-bold tabular-nums",
                      resumo.folgaTetoGeral < 0
                        ? "text-rose-600 dark:text-rose-400"
                        : "text-foreground"
                    )}
                  >
                    {resumo.lanceLimiteGeral > 0 ? formatBRL(resumo.lanceLimiteGeral) : "—"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] tabular-nums text-muted-foreground">
                    {resumo.valorEstimadoConfirmadosGeral > 0 && resumo.lanceLimiteGeral > 0
                      ? resumo.folgaTetoGeral >= 0
                        ? `Folga teto: ${formatBRL(resumo.folgaTetoGeral)}`
                        : `Excede teto: +${formatBRL(Math.abs(resumo.folgaTetoGeral))}`
                      : resumo.precoPisoGeral > 0
                        ? `Piso (0% lucro): ${formatBRL(resumo.precoPisoGeral)}`
                        : "Sem custo confirmado"}
                  </p>
                </div>

                <div className="rounded-xl border border-border/80 bg-card p-3">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Margem no Estimado
                  </p>
                  <p
                    className={cn(
                      "mt-0.5 font-mono text-base font-bold tabular-nums",
                      resumo.valorEstimadoConfirmadosGeral <= 0
                        ? "text-muted-foreground"
                        : resumo.lucroNoEstimadoGeral < 0
                          ? "text-rose-600 dark:text-rose-400"
                          : "text-emerald-600 dark:text-emerald-400"
                    )}
                  >
                    {resumo.valorEstimadoConfirmadosGeral > 0 && resumo.custoTotalConfirmadoGeral > 0
                      ? `${resumo.margemNoEstimadoGeral.toFixed(1)}%`
                      : "—"}
                  </p>
                  <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                    {resumo.valorEstimadoConfirmadosGeral > 0 && resumo.custoTotalConfirmadoGeral > 0
                      ? `${resumo.lucroNoEstimadoGeral >= 0 ? "+" : ""}${formatBRL(
                          resumo.lucroNoEstimadoGeral
                        )} · Imp. ${
                          draft.modoImposto === "percentual"
                            ? `${draft.impostoPercentual || 0}%`
                            : formatBRL(draft.impostoValorTotal || 0)
                        }`
                      : `Margem alvo: ${draft.margemMinimaAlvo || 0}%`}
                  </p>
                </div>
              </div>

              {/* Alertas automáticos acionáveis */}
              {(resumo.totalItensAcimaEstimado > 0 ||
                resumo.totalItensSobConsulta > 0 ||
                resumo.totalOfertasDesatualizadas > 0) && (
                <div className="flex flex-wrap items-center gap-2">
                  {resumo.totalItensAcimaEstimado > 0 && (
                    <div
                      data-testid="alert-custo-acima-estimado"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-700 dark:text-rose-300"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                      {resumo.totalItensAcimaEstimado}{" "}
                      {resumo.totalItensAcimaEstimado === 1
                        ? "item com custo acima do estimado do órgão"
                        : "itens com custo acima do estimado do órgão"}
                    </div>
                  )}
                  {resumo.totalItensSobConsulta > 0 && (
                    <div
                      data-testid="alert-custo-sob-consulta"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300"
                    >
                      <Clock className="h-3.5 w-3.5 shrink-0" />
                      {resumo.totalItensSobConsulta}{" "}
                      {resumo.totalItensSobConsulta === 1
                        ? "item sob consulta (excluído do custo confirmado)"
                        : "itens sob consulta (excluídos do custo confirmado)"}
                    </div>
                  )}
                  {resumo.totalOfertasDesatualizadas > 0 && (
                    <div
                      data-testid="alert-preco-desatualizado"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-800 dark:text-amber-300"
                    >
                      <CalendarClock className="h-3.5 w-3.5 shrink-0" />
                      {resumo.totalOfertasDesatualizadas}{" "}
                      {resumo.totalOfertasDesatualizadas === 1
                        ? "preço pesquisado há mais de 7 dias"
                        : "preços pesquisados há mais de 7 dias"}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* ═══════════════════ ABA 1: PLANILHA ═══════════════════ */}
          {activeTab === "planilha" && (
            <>
              {/* 1. Barra de colar link + vínculo rápido com item do edital */}
              <div className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3.5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleBuscarEAdicionarLink();
                  }}
                  className="flex flex-col gap-2 lg:flex-row lg:items-center"
                >
                  {itensEdital.length > 0 && (
                    <select
                      aria-label="Vincular ao item do edital"
                      value={itemEditalSelecionadoIdx}
                      onChange={(e) => setItemEditalSelecionadoIdx(e.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs text-foreground lg:max-w-[230px]"
                    >
                      <option value="">Sem vínculo de item</option>
                      {itensEdital.map((it, idx) => (
                        <option key={`${it.numero}-${idx}`} value={String(idx)}>
                          Item {it.numero} ({it.quantidade}x) — {(it.descricao || "").slice(0, 38)}
                        </option>
                      ))}
                    </select>
                  )}

                  <div className="relative min-w-0 flex-1">
                    <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      type="text"
                      inputMode="url"
                      value={linkInput}
                      onChange={(e) => {
                        setLinkInput(e.target.value);
                        if (avisoExtracao?.tipo === "erro") setAvisoExtracao(null);
                      }}
                      placeholder="Cole o link do produto (Mercado Livre, Amazon, KaBuM, Magalu, Shopee...)"
                      aria-label="Link do produto para cotação"
                      className="h-9 bg-background pl-9 text-xs"
                      disabled={extraindoLink}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="submit"
                      size="sm"
                      className="h-9 flex-1 gap-1.5 whitespace-nowrap px-3.5 text-xs font-medium sm:flex-none"
                      disabled={extraindoLink}
                    >
                      {extraindoLink ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Coletando...
                        </>
                      ) : (
                        <>
                          <Plus className="h-3.5 w-3.5" />
                          Buscar e Adicionar
                        </>
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleAdicionarManual()}
                      className="h-9 gap-1 whitespace-nowrap px-3 text-xs font-medium"
                      disabled={extraindoLink}
                      title="Adicionar linha manual para preencher livremente"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Manual
                    </Button>
                    {itensEdital.length > 0 && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={handleImportarItensDoEdital}
                        className="h-9 gap-1 whitespace-nowrap px-3 text-xs font-medium text-primary"
                        disabled={extraindoLink}
                        title="Importar itens do edital como sob consulta para cotar fornecedores"
                      >
                        <ClipboardList className="h-3.5 w-3.5" />
                        Itens do Edital ({itensEdital.length})
                      </Button>
                    )}
                  </div>
                </form>

                {avisoExtracao && (
                  <div
                    className={cn(
                      "flex items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs",
                      avisoExtracao.tipo === "erro" &&
                        "border-destructive/30 bg-destructive/10 text-destructive",
                      avisoExtracao.tipo === "aviso" &&
                        "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300",
                      avisoExtracao.tipo === "sucesso" &&
                        "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      {avisoExtracao.texto}
                    </span>
                    <button
                      type="button"
                      onClick={() => setAvisoExtracao(null)}
                      className="shrink-0 opacity-70 hover:opacity-100"
                      aria-label="Fechar aviso"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* 2. Vitrine de Produtos Cotados */}
              <section className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Produtos Cotados
                  </h3>
                  {draft.ofertas.length > 0 && (
                    <span className="text-[11px] text-muted-foreground">
                      Compare fornecedores por item, verifique conformidade e marque o vencedor
                    </span>
                  )}
                </div>

                {draft.ofertas.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border bg-muted/15 px-6 py-10 text-center">
                    <Package className="mb-2.5 h-7 w-7 text-muted-foreground/60" />
                    <p className="text-sm font-medium text-foreground">
                      Nenhum produto cotado ainda
                    </p>
                    <p className="mt-1 max-w-md text-xs text-muted-foreground">
                      Cole links de marketplaces no campo acima para importar foto, título,
                      preço e descrição automaticamente — ou clique em{" "}
                      <span className="font-medium text-foreground">Manual</span> para cadastrar.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                    {draft.ofertas.map((oferta) => {
                      const isWinner = draft.ofertaSelecionadaId === oferta.id;
                      const isMaisBarataConforme = maisBarataConformePorOferta.has(oferta.id);
                      const mCard = calcularMetricasOfertaExcel(oferta, draft, 0);
                      const linkCheck = normalizarLinkSeguro(oferta.link);
                      const linkSeguro = linkCheck.valido ? linkCheck.url : "";
                      const imgValida =
                        Boolean(oferta.imagemUrl) && !imagensComErro[oferta.id];
                      const ehFallbackWeb = oferta.origemColeta === "fallback_web";
                      const divergencias = detectarDivergenciasComEdital(
                        oferta.produto,
                        oferta.descricao,
                        oferta.descricaoEdital
                      );
                      const confirmandoDeleteEsta = confirmandoExcluirOfertaId === oferta.id;

                      return (
                        <article
                          key={oferta.id}
                          data-testid={`shopping-card-${oferta.id}`}
                          className={cn(
                            "group flex flex-col overflow-hidden rounded-xl border bg-card transition-colors",
                            isWinner
                              ? "border-emerald-500 ring-1 ring-emerald-500/35"
                              : "border-border hover:border-border/90"
                          )}
                        >
                          {/* Moldura branca */}
                          <div className="relative flex h-36 w-full items-center justify-center border-b border-border/50 bg-white p-3">
                            {imgValida ? (
                              <img
                                src={oferta.imagemUrl}
                                alt={oferta.produto}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                onError={() =>
                                  setImagensComErro((prev) => ({ ...prev, [oferta.id]: true }))
                                }
                                className="max-h-full max-w-full object-contain"
                              />
                            ) : (
                              <div className="flex flex-col items-center gap-1 text-zinc-400">
                                <ImageOff className="h-6 w-6" />
                                <span className="max-w-[140px] truncate text-[10px] font-medium">
                                  {oferta.fornecedor || "Sem imagem"}
                                </span>
                              </div>
                            )}

                            <div className="absolute left-2 top-2 flex flex-col items-start gap-1">
                              {oferta.numeroItemEdital && (
                                <span className="inline-flex items-center rounded bg-zinc-900/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                                  Item {oferta.numeroItemEdital} · {mCard.quantidade}x
                                </span>
                              )}
                              {isWinner && (
                                <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                                  <Trophy className="h-2.5 w-2.5" />
                                  Vencedor
                                </span>
                              )}
                              {isMaisBarataConforme && !isWinner && (
                                <span
                                  data-testid={`badge-melhor-conforme-${oferta.id}`}
                                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-semibold text-white"
                                >
                                  <ShieldCheck className="h-2.5 w-2.5" />
                                  Mais barata conforme
                                </span>
                              )}
                            </div>

                            <div className="absolute right-2 top-2 flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleAdicionarManual(oferta)}
                                title="Adicionar outro fornecedor para este mesmo item"
                                aria-label={`Adicionar fornecedor para ${oferta.produto}`}
                                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-600 transition hover:border-primary/50 hover:text-primary"
                              >
                                <Plus className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditandoDetalhesId((curr) =>
                                    curr === oferta.id ? null : oferta.id
                                  );
                                  setErroDetalhes(null);
                                }}
                                title="Editar título, edital, moeda, período, conformidade e link"
                                aria-label={`Editar detalhes de ${oferta.produto}`}
                                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900"
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmandoExcluirOfertaId(oferta.id)}
                                title="Remover produto"
                                aria-label={`Remover ${oferta.produto}`}
                                className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-500 transition hover:border-rose-300 hover:text-rose-600"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>

                          {/* Conteúdo do card */}
                          <div className="flex flex-1 flex-col gap-1.5 p-3">
                            {confirmandoDeleteEsta && (
                              <div className="flex items-center justify-between gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-1 text-[11px] text-destructive">
                                <span className="font-medium">Remover?</span>
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleConfirmarRemoverOferta(oferta.id)}
                                    className="cursor-pointer rounded bg-destructive px-1.5 py-0.5 text-[10px] font-semibold text-white"
                                  >
                                    Sim
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmandoExcluirOfertaId(null)}
                                    className="cursor-pointer rounded border border-border bg-background px-1.5 py-0.5 text-[10px] text-foreground"
                                  >
                                    Não
                                  </button>
                                </div>
                              </div>
                            )}

                            {linkSeguro ? (
                              <a
                                href={linkSeguro}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="line-clamp-2 text-[13px] font-medium leading-snug text-primary hover:underline"
                                title={oferta.produto}
                              >
                                {oferta.produto}
                              </a>
                            ) : (
                              <p
                                className="line-clamp-2 text-[13px] font-medium leading-snug text-foreground"
                                title={oferta.produto}
                              >
                                {oferta.produto}
                              </p>
                            )}

                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-mono text-base font-bold tabular-nums text-foreground">
                                {oferta.custoSobConsulta
                                  ? "Sob consulta"
                                  : mCard.precoUnitario > 0
                                    ? formatBRL(mCard.precoUnitario)
                                    : "Preço a definir"}
                              </span>
                              {!oferta.numeroItemEdital && mCard.quantidade > 1 && (
                                <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                                  {mCard.quantidade}x
                                </span>
                              )}
                            </div>

                            {mCard.normalizacao.foiConvertido && mCard.normalizacao.formulaTexto && (
                              <p className="font-mono text-[10px] text-muted-foreground">
                                {mCard.normalizacao.formulaTexto}
                              </p>
                            )}

                            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                              <Store className="h-3 w-3 shrink-0" />
                              <span className="truncate">{oferta.fornecedor || "Loja"}</span>
                              {ehFallbackWeb && (
                                <span
                                  data-testid={`fallback-dot-${oferta.id}`}
                                  title="Dados de referência coletados via comparadores nacionais (fallback)"
                                  aria-label="Dados de referência coletados via comparadores nacionais (fallback)"
                                  className="h-2 w-2 shrink-0 rounded-full bg-zinc-400/80 dark:bg-zinc-500"
                                />
                              )}
                              {linkSeguro && (
                                <a
                                  href={linkSeguro}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ml-auto shrink-0 text-muted-foreground hover:text-primary"
                                  title="Abrir anúncio original"
                                >
                                  <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] text-muted-foreground">
                              {oferta.frete > 0 ? (
                                <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                                  <Truck className="h-3 w-3 shrink-0" />
                                  +{formatBRL(oferta.frete)}
                                </span>
                              ) : oferta.freteGratis ? (
                                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                                  <Truck className="h-3 w-3 shrink-0" />
                                  Grátis
                                </span>
                              ) : null}

                              {typeof oferta.avaliacao === "number" && oferta.avaliacao > 0 && (
                                <span className="inline-flex items-center gap-0.5 font-mono tabular-nums">
                                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                  {oferta.avaliacao.toFixed(1)}
                                  {oferta.totalAvaliacoes ? ` (${oferta.totalAvaliacoes})` : ""}
                                </span>
                              )}

                              {oferta.conformidade && oferta.conformidade !== "a_verificar" && (
                                <span
                                  className={cn(
                                    "rounded px-1.5 py-0.5 text-[10px] font-semibold",
                                    oferta.conformidade === "conforme" &&
                                      "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
                                    oferta.conformidade === "parcial" &&
                                      "bg-amber-500/12 text-amber-700 dark:text-amber-300",
                                    oferta.conformidade === "nao_conforme" &&
                                      "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                                  )}
                                >
                                  {CONFORMIDADE_LABELS[oferta.conformidade]}
                                </span>
                              )}

                              {mCard.precoDesatualizado && (
                                <span
                                  className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:text-amber-300"
                                  title={`Pesquisado há ${mCard.diasDesdePesquisa} dias (> 7 dias)`}
                                >
                                  <CalendarClock className="h-2.5 w-2.5" />
                                  {mCard.diasDesdePesquisa}d
                                </span>
                              )}
                            </div>

                            {divergencias.length > 0 && (
                              <p
                                className="flex items-start gap-1 rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-1 text-[10px] text-amber-800 dark:text-amber-300"
                                title={divergencias.join(" ")}
                              >
                                <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                                <span className="line-clamp-2">{divergencias[0]}</span>
                              </p>
                            )}

                            {oferta.descricao && (
                              <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                                {oferta.descricao}
                              </p>
                            )}

                            <Button
                              type="button"
                              size="sm"
                              variant={isWinner ? "default" : "outline"}
                              aria-pressed={isWinner}
                              onClick={() => handleMarcarVencedor(oferta)}
                              className={cn(
                                "mt-auto h-8 w-full gap-1.5 whitespace-nowrap pt-0 text-xs font-medium",
                                isWinner &&
                                  "bg-emerald-600 text-white hover:bg-emerald-700 dark:bg-emerald-600 dark:hover:bg-emerald-500"
                              )}
                            >
                              <Trophy className="h-3.5 w-3.5 shrink-0" />
                              {isWinner ? "Produto Vencedor" : "Marcar como Vencedor"}
                            </Button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Painel completo de edição de detalhes do produto selecionado */}
              {ofertaEditandoDetalhes && (() => {
                const mEdit = calcularMetricasOfertaExcel(ofertaEditandoDetalhes, draft, 0);
                const divsEdit = detectarDivergenciasComEdital(
                  ofertaEditandoDetalhes.produto,
                  ofertaEditandoDetalhes.descricao,
                  ofertaEditandoDetalhes.descricaoEdital
                );
                return (
                  <div className="space-y-3 rounded-xl border border-primary/35 bg-muted/25 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-foreground">
                        Editar detalhes completos do produto / fornecedor
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-7 gap-1 px-2 text-xs"
                        onClick={() => {
                          setEditandoDetalhesId(null);
                          setErroDetalhes(null);
                        }}
                      >
                        <Check className="h-3.5 w-3.5" />
                        Concluir
                      </Button>
                    </div>

                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-[11px] text-muted-foreground">
                          Título do produto
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.produto}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              produto: e.target.value,
                            })
                          }
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Loja / Fornecedor
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.fornecedor}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              fornecedor: e.target.value,
                            })
                          }
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Status do preço
                        </Label>
                        <button
                          type="button"
                          onClick={() =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              custoSobConsulta: !ofertaEditandoDetalhes.custoSobConsulta,
                            })
                          }
                          className={cn(
                            "flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border text-xs font-medium transition",
                            ofertaEditandoDetalhes.custoSobConsulta
                              ? "border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                              : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          )}
                        >
                          <Clock className="h-3.5 w-3.5" />
                          {ofertaEditandoDetalhes.custoSobConsulta
                            ? "Custo sob consulta"
                            : "Custo confirmado"}
                        </button>
                      </div>

                      {/* Vínculo com item do edital */}
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Nº Item do Edital
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.numeroItemEdital || ""}
                          onChange={(e) => {
                            const num = e.target.value.trim();
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              numeroItemEdital: e.target.value,
                              itemEditalId: num ? `item:${num}` : ofertaEditandoDetalhes.itemEditalId,
                            });
                          }}
                          placeholder="Ex: 1, 2, Lote A"
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-[11px] text-muted-foreground">
                          Descrição exigida no edital
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.descricaoEdital || ""}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              descricaoEdital: e.target.value,
                            })
                          }
                          placeholder="Especificação técnica exigida pelo órgão..."
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Unidade
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.unidadeEdital || ""}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              unidadeEdital: e.target.value,
                            })
                          }
                          placeholder="UN, CX, MÊS..."
                          className="h-8 bg-background text-xs"
                        />
                      </div>

                      {/* Pesquisa, Validade e Conformidade */}
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Data da pesquisa
                        </Label>
                        <Input
                          type="date"
                          value={ofertaEditandoDetalhes.dataPesquisa || ""}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              dataPesquisa: e.target.value,
                            })
                          }
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Validade da proposta
                        </Label>
                        <Input
                          type="date"
                          value={ofertaEditandoDetalhes.validadeProposta || ""}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              validadeProposta: e.target.value,
                            })
                          }
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Conformidade com o edital
                        </Label>
                        <select
                          aria-label="Conformidade com o edital"
                          value={ofertaEditandoDetalhes.conformidade || "a_verificar"}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              conformidade: e.target.value as ConformidadeOferta,
                            })
                          }
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="conforme">100% Conforme ao edital</option>
                          <option value="parcial">Conformidade parcial</option>
                          <option value="nao_conforme">Não conforme</option>
                          <option value="a_verificar">A verificar</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Frete grátis
                        </Label>
                        <button
                          type="button"
                          onClick={() =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              freteGratis: !ofertaEditandoDetalhes.freteGratis,
                              frete: !ofertaEditandoDetalhes.freteGratis
                                ? 0
                                : ofertaEditandoDetalhes.frete,
                            })
                          }
                          className={cn(
                            "flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border text-xs font-medium transition",
                            ofertaEditandoDetalhes.freteGratis
                              ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-input bg-background text-muted-foreground hover:text-foreground"
                          )}
                        >
                          <Truck className="h-3.5 w-3.5" />
                          {ofertaEditandoDetalhes.freteGratis
                            ? "Frete Grátis ativo"
                            : "Marcar Frete Grátis"}
                        </button>
                      </div>

                      {/* Normalização de Moeda e Período */}
                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">Moeda</Label>
                        <select
                          aria-label="Moeda da cotação"
                          value={ofertaEditandoDetalhes.moeda || "BRL"}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              moeda: e.target.value as MoedaCotacaoManual,
                              dataCambio:
                                e.target.value === "USD" && !ofertaEditandoDetalhes.dataCambio
                                  ? obterDataHojeIso()
                                  : ofertaEditandoDetalhes.dataCambio,
                            })
                          }
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="BRL">BRL (R$)</option>
                          <option value="USD">USD (US$)</option>
                        </select>
                      </div>

                      {ofertaEditandoDetalhes.moeda === "USD" && (
                        <>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">
                              Cotação USD (R$)
                            </Label>
                            <Input
                              type="text"
                              inputMode="decimal"
                              value={getCellValue(
                                `${ofertaEditandoDetalhes.id}:cambio`,
                                ofertaEditandoDetalhes.taxaCambio || 0
                              )}
                              onChange={(e) =>
                                setCellNumeric(
                                  `${ofertaEditandoDetalhes.id}:cambio`,
                                  e.target.value,
                                  (val) =>
                                    atualizarOferta(ofertaEditandoDetalhes.id, {
                                      taxaCambio: val,
                                    })
                                )
                              }
                              onBlur={() => clearCellDraft(`${ofertaEditandoDetalhes.id}:cambio`)}
                              placeholder="Ex: 5,50"
                              className="h-8 bg-background font-mono text-xs"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-[11px] text-muted-foreground">
                              Data do câmbio
                            </Label>
                            <Input
                              type="date"
                              value={ofertaEditandoDetalhes.dataCambio || ""}
                              onChange={(e) =>
                                atualizarOferta(ofertaEditandoDetalhes.id, {
                                  dataCambio: e.target.value,
                                })
                              }
                              className="h-8 bg-background text-xs"
                            />
                          </div>
                        </>
                      )}

                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Período cotado
                        </Label>
                        <select
                          aria-label="Período cotado"
                          value={ofertaEditandoDetalhes.periodoCotado || "unico"}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              periodoCotado: e.target.value as PeriodoCobrancaCotacao,
                            })
                          }
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="unico">Único / Unitário</option>
                          <option value="mensal">Mensal</option>
                          <option value="anual">Anual</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <Label className="text-[11px] text-muted-foreground">
                          Período do edital
                        </Label>
                        <select
                          aria-label="Período do edital"
                          value={ofertaEditandoDetalhes.periodoEdital || "unico"}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              periodoEdital: e.target.value as PeriodoCobrancaCotacao,
                            })
                          }
                          className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                        >
                          <option value="unico">Único / Unitário</option>
                          <option value="mensal">Mensal</option>
                          <option value="anual">Anual</option>
                        </select>
                      </div>

                      {/* Links e descrição */}
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-[11px] text-muted-foreground">
                          Link do anúncio
                        </Label>
                        <Input
                          type="text"
                          inputMode="url"
                          defaultValue={ofertaEditandoDetalhes.link}
                          key={`link-${ofertaEditandoDetalhes.id}`}
                          onBlur={(e) =>
                            handleSalvarDetalhesUrl(
                              ofertaEditandoDetalhes.id,
                              "link",
                              e.target.value
                            )
                          }
                          placeholder="https://..."
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2">
                        <Label className="text-[11px] text-muted-foreground">
                          URL da imagem principal
                        </Label>
                        <Input
                          type="text"
                          inputMode="url"
                          defaultValue={ofertaEditandoDetalhes.imagemUrl || ""}
                          key={`img-${ofertaEditandoDetalhes.id}`}
                          onBlur={(e) =>
                            handleSalvarDetalhesUrl(
                              ofertaEditandoDetalhes.id,
                              "imagemUrl",
                              e.target.value
                            )
                          }
                          placeholder="https://.../foto-produto.jpg"
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                      <div className="space-y-1 sm:col-span-2 lg:col-span-4">
                        <Label className="text-[11px] text-muted-foreground">
                          Descrição / Especificações técnicas
                        </Label>
                        <Input
                          value={ofertaEditandoDetalhes.descricao || ""}
                          onChange={(e) =>
                            atualizarOferta(ofertaEditandoDetalhes.id, {
                              descricao: e.target.value,
                            })
                          }
                          placeholder="Ex: Intel Core i5, 16GB RAM, SSD 512GB, Windows 11..."
                          className="h-8 bg-background text-xs"
                        />
                      </div>
                    </div>

                    {mEdit.normalizacao.foiConvertido && mEdit.normalizacao.formulaTexto && (
                      <div className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-1.5 font-mono text-[11px] text-foreground">
                        Conversão aplicada: {mEdit.normalizacao.formulaTexto}
                      </div>
                    )}

                    {divsEdit.length > 0 && (
                      <div className="space-y-1 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-800 dark:text-amber-300">
                        <p className="font-semibold">
                          Possíveis divergências com o edital (não bloqueia o salvamento):
                        </p>
                        <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                          {divsEdit.map((d, i) => (
                            <li key={i}>{d}</li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {erroDetalhes && (
                      <p className="text-xs text-destructive">{erroDetalhes}</p>
                    )}
                  </div>
                );
              })()}

              {/* 3. Planilha Comparativa (quantidade por item!) */}
              {draft.ofertas.length > 0 && (
                <section className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      Planilha Comparativa
                    </h3>
                    <span className="text-[11px] text-muted-foreground">
                      Quantidade independente por item · Frete e Imposto em R$ são do pedido inteiro
                      (rateados pela quantidade da linha)
                    </span>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-border bg-card">
                    <table className="w-full min-w-[1140px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-border bg-muted/40 text-[11px] font-medium text-muted-foreground">
                          <th className="w-[54px] px-2 py-2 text-center">Venc.</th>
                          <th className="min-w-[190px] px-2.5 py-2">Produto / Item</th>
                          <th className="w-[74px] px-2 py-2 text-right">Qtd</th>
                          <th className="w-[122px] px-2 py-2 text-right">Unitário</th>
                          <th className="w-[124px] px-2 py-2 text-right">Valor Órgão (R$)</th>
                          <th className="w-[140px] px-2 py-2 text-right">Imposto</th>
                          <th className="w-[92px] px-2 py-2 text-right">Frete (R$)</th>
                          <th className="w-[140px] px-2 py-2 text-right">Lucro Desejado</th>
                          <th className="w-[138px] px-2.5 py-2 text-right">Lucro Líquido</th>
                          <th className="w-[148px] px-2.5 py-2 text-right">Lance limite</th>
                          <th className="w-[62px] px-2 py-2 text-right">Ações</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border/70">
                        {draft.ofertas.map((oferta) => {
                          const m = calcularMetricasOfertaExcel(oferta, draft, 0);
                          const isWinner = draft.ofertaSelecionadaId === oferta.id;
                          const isMaisBarataConforme = maisBarataConformePorOferta.has(oferta.id);
                          const modoImp = oferta.modoImposto ?? "valor";
                          const impNum =
                            modoImp === "percentual"
                              ? oferta.impostoPercentual ?? 0
                              : oferta.impostoValor ?? 0;
                          const modoLucro = oferta.modoLucroDesejado ?? "percentual";
                          const lucroDesejadoNum =
                            modoLucro === "percentual"
                              ? oferta.lucroDesejadoPercentual ?? 0
                              : oferta.lucroDesejadoValor ?? 0;

                          return (
                            <tr
                              key={oferta.id}
                              className={cn(
                                "transition-colors hover:bg-muted/25",
                                isWinner && "bg-emerald-500/[0.06]",
                                m.custoAcimaEstimado && "bg-rose-500/[0.04]"
                              )}
                            >
                              {/* Vencedor */}
                              <td className="px-2 py-2 text-center">
                                <button
                                  type="button"
                                  aria-pressed={isWinner}
                                  aria-label={`Marcar ${oferta.produto} como vencedor`}
                                  onClick={() => handleMarcarVencedor(oferta)}
                                  className={cn(
                                    "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition",
                                    isWinner
                                      ? "border-emerald-500 bg-emerald-600 text-white"
                                      : "border-border bg-background text-muted-foreground hover:border-emerald-500/60 hover:text-emerald-600"
                                  )}
                                  title={
                                    isWinner
                                      ? "Produto selecionado como vencedor (clique para desmarcar)"
                                      : "Marcar como produto vencedor"
                                  }
                                >
                                  <Trophy className="h-3.5 w-3.5" />
                                </button>
                              </td>

                              {/* Produto / Item */}
                              <td className="px-2.5 py-2">
                                <div className="min-w-0 max-w-[240px]">
                                  <div className="flex flex-wrap items-center gap-1">
                                    {oferta.numeroItemEdital && (
                                      <span className="rounded bg-muted px-1 py-0 font-mono text-[10px] font-semibold text-foreground">
                                        #{oferta.numeroItemEdital}
                                      </span>
                                    )}
                                    <p
                                      className="truncate text-xs font-medium text-foreground"
                                      title={oferta.produto}
                                    >
                                      {oferta.produto}
                                    </p>
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted-foreground">
                                    <span className="truncate">{oferta.fornecedor}</span>
                                    {isMaisBarataConforme && (
                                      <span className="font-medium text-emerald-600 dark:text-emerald-400">
                                        · 100% conforme
                                      </span>
                                    )}
                                    {m.precoDesatualizado && (
                                      <span className="font-medium text-amber-600 dark:text-amber-400">
                                        · {m.diasDesdePesquisa}d
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </td>

                              {/* Quantidade POR ITEM */}
                              <td className="px-2 py-2 align-top">
                                <Input
                                  type="number"
                                  min={1}
                                  step={1}
                                  aria-label={`Quantidade de ${oferta.produto}`}
                                  value={String(m.quantidade)}
                                  onChange={(e) => {
                                    const parsed = Math.max(
                                      1,
                                      Math.round(Number(e.target.value) || 1)
                                    );
                                    atualizarOferta(oferta.id, { quantidade: parsed });
                                  }}
                                  className="h-7 bg-background px-1.5 text-right font-mono text-xs tabular-nums"
                                />
                                {oferta.unidadeEdital && (
                                  <p className="mt-0.5 text-right text-[10px] text-muted-foreground">
                                    {oferta.unidadeEdital}
                                  </p>
                                )}
                              </td>

                              {/* Preço Unitário + toggle Sob consulta */}
                              <td className="px-2 py-2 align-top">
                                {oferta.custoSobConsulta ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      atualizarOferta(oferta.id, { custoSobConsulta: false })
                                    }
                                    className="flex h-7 w-full cursor-pointer items-center justify-center rounded-md border border-amber-500/50 bg-amber-500/10 px-1.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
                                    title="Clique para informar custo confirmado"
                                  >
                                    Sob consulta
                                  </button>
                                ) : (
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Preço unitário de ${oferta.produto}`}
                                    value={getCellValue(
                                      `${oferta.id}:preco`,
                                      oferta.precoUnitario
                                    )}
                                    onChange={(e) =>
                                      setCellNumeric(
                                        `${oferta.id}:preco`,
                                        e.target.value,
                                        (val) =>
                                          atualizarOferta(oferta.id, {
                                            precoUnitario: val,
                                          })
                                      )
                                    }
                                    onBlur={() => clearCellDraft(`${oferta.id}:preco`)}
                                    placeholder="0,00"
                                    className="h-7 bg-background px-2 text-right font-mono text-xs tabular-nums"
                                  />
                                )}
                                <div className="mt-0.5 flex items-center justify-between gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      atualizarOferta(oferta.id, {
                                        custoSobConsulta: !oferta.custoSobConsulta,
                                      })
                                    }
                                    className="cursor-pointer text-[10px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                                  >
                                    {oferta.custoSobConsulta ? "Informar R$" : "Sob consulta"}
                                  </button>
                                  {!oferta.custoSobConsulta && m.subtotalProdutos > 0 && (
                                    <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                                      {m.quantidade}x {formatBRL(m.subtotalProdutos)}
                                    </span>
                                  )}
                                </div>
                                {m.normalizacao.foiConvertido && m.normalizacao.formulaTexto && (
                                  <p
                                    className="mt-0.5 truncate text-right font-mono text-[9.5px] text-primary"
                                    title={m.normalizacao.formulaTexto}
                                  >
                                    → {formatBRL(m.precoUnitario)}/{labelPeriodoCotacao(m.normalizacao.periodoEdital)}
                                  </p>
                                )}
                              </td>

                              {/* Valor Órgão + Custo x Estimado */}
                              <td className="px-2 py-2 align-top">
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`Valor do órgão de ${oferta.produto}`}
                                  value={getCellValue(
                                    `${oferta.id}:valorOrgao`,
                                    oferta.valorOrgao ?? 0
                                  )}
                                  onChange={(e) =>
                                    setCellNumeric(
                                      `${oferta.id}:valorOrgao`,
                                      e.target.value,
                                      (val) =>
                                        atualizarOferta(oferta.id, {
                                          valorOrgao: val,
                                        })
                                    )
                                  }
                                  onBlur={() => clearCellDraft(`${oferta.id}:valorOrgao`)}
                                  placeholder="0,00"
                                  className="h-7 bg-background px-2 text-right font-mono text-xs tabular-nums"
                                />
                                {m.temValorOrgao && m.temCustoConfirmado ? (
                                  <p
                                    className={cn(
                                      "mt-0.5 text-right font-mono text-[10px] tabular-nums",
                                      m.custoAcimaEstimado
                                        ? "font-semibold text-rose-600 dark:text-rose-400"
                                        : "text-muted-foreground"
                                    )}
                                  >
                                    {m.custoAcimaEstimado
                                      ? `Acima +${formatBRL(m.diferencaCustoEstimadoUnitario)} (+${m.diferencaCustoEstimadoPercentual.toFixed(1)}%)`
                                      : `${m.diferencaCustoEstimadoPercentual.toFixed(1)}% vs est.`}
                                  </p>
                                ) : m.quantidade > 1 && m.valorOrgaoTotal > 0 ? (
                                  <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                    {m.quantidade}x = {formatBRL(m.valorOrgaoTotal)}
                                  </p>
                                ) : null}
                              </td>

                              {/* Imposto (R$ pedido ou % por unidade) */}
                              <td className="px-2 py-2 align-top">
                                <div className="flex items-center gap-1">
                                  <div className="inline-flex h-7 shrink-0 overflow-hidden rounded-md border border-input bg-muted/40">
                                    <button
                                      type="button"
                                      aria-label={`Imposto em reais para ${oferta.produto}`}
                                      onClick={() =>
                                        handleAlternarModoImpostoOferta(oferta, "valor")
                                      }
                                      className={cn(
                                        "cursor-pointer px-1.5 text-[10px] font-semibold transition",
                                        modoImp === "valor"
                                          ? "bg-primary text-primary-foreground"
                                          : "text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      R$
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Imposto em percentual para ${oferta.produto}`}
                                      onClick={() =>
                                        handleAlternarModoImpostoOferta(oferta, "percentual")
                                      }
                                      className={cn(
                                        "cursor-pointer px-1.5 text-[10px] font-semibold transition",
                                        modoImp === "percentual"
                                          ? "bg-primary text-primary-foreground"
                                          : "text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      %
                                    </button>
                                  </div>
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Imposto de ${oferta.produto}`}
                                    value={getCellValue(`${oferta.id}:imposto`, impNum)}
                                    onChange={(e) =>
                                      setCellNumeric(
                                        `${oferta.id}:imposto`,
                                        e.target.value,
                                        (val) => {
                                          if (modoImp === "percentual") {
                                            atualizarOferta(oferta.id, {
                                              modoImposto: "percentual",
                                              impostoPercentual: Math.min(94, val),
                                            });
                                          } else {
                                            atualizarOferta(oferta.id, {
                                              modoImposto: "valor",
                                              impostoValor: val,
                                            });
                                          }
                                        }
                                      )
                                    }
                                    onBlur={() => clearCellDraft(`${oferta.id}:imposto`)}
                                    placeholder={modoImp === "percentual" ? "0" : "0,00"}
                                    className="h-7 min-w-0 flex-1 bg-background px-2 text-right font-mono text-xs tabular-nums"
                                  />
                                </div>
                                {modoImp === "valor" &&
                                  m.quantidade > 1 &&
                                  m.valorImpostoTotal > 0 && (
                                    <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                      ÷ {m.quantidade} = {formatBRL(m.valorImpostoUnitario)}/un
                                    </p>
                                  )}
                                {modoImp === "percentual" && m.valorImpostoUnitario > 0 && (
                                  <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                    {formatBRL(m.valorImpostoUnitario)}/un
                                  </p>
                                )}
                              </td>

                              {/* Frete do pedido */}
                              <td className="px-2 py-2 align-top">
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  aria-label={`Frete de ${oferta.produto}`}
                                  value={getCellValue(`${oferta.id}:frete`, oferta.frete)}
                                  onChange={(e) =>
                                    setCellNumeric(
                                      `${oferta.id}:frete`,
                                      e.target.value,
                                      (val) =>
                                        atualizarOferta(oferta.id, {
                                          frete: val,
                                          freteGratis: val === 0 ? oferta.freteGratis : false,
                                        })
                                    )
                                  }
                                  onBlur={() => clearCellDraft(`${oferta.id}:frete`)}
                                  placeholder="0,00"
                                  className="h-7 bg-background px-2 text-right font-mono text-xs tabular-nums"
                                />
                                {m.quantidade > 1 && m.frete > 0 && (
                                  <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                    ÷ {m.quantidade} = {formatBRL(m.freteUnitario)}/un
                                  </p>
                                )}
                              </td>

                              {/* Lucro Desejado (% ou R$) */}
                              <td className="px-2 py-2 align-top">
                                <div className="flex items-center gap-1">
                                  <div className="inline-flex h-7 shrink-0 overflow-hidden rounded-md border border-input bg-muted/40">
                                    <button
                                      type="button"
                                      aria-label={`Lucro em percentual para ${oferta.produto}`}
                                      onClick={() =>
                                        handleAlternarModoLucroOferta(oferta, "percentual")
                                      }
                                      className={cn(
                                        "cursor-pointer px-1.5 text-[10px] font-semibold transition",
                                        modoLucro === "percentual"
                                          ? "bg-primary text-primary-foreground"
                                          : "text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      %
                                    </button>
                                    <button
                                      type="button"
                                      aria-label={`Lucro em reais para ${oferta.produto}`}
                                      onClick={() =>
                                        handleAlternarModoLucroOferta(oferta, "valor")
                                      }
                                      className={cn(
                                        "cursor-pointer px-1.5 text-[10px] font-semibold transition",
                                        modoLucro === "valor"
                                          ? "bg-primary text-primary-foreground"
                                          : "text-muted-foreground hover:text-foreground"
                                      )}
                                    >
                                      R$
                                    </button>
                                  </div>
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    aria-label={`Lucro desejado de ${oferta.produto}`}
                                    value={getCellValue(
                                      `${oferta.id}:lucroDesejado`,
                                      lucroDesejadoNum
                                    )}
                                    onChange={(e) =>
                                      setCellNumeric(
                                        `${oferta.id}:lucroDesejado`,
                                        e.target.value,
                                        (val) => {
                                          if (modoLucro === "percentual") {
                                            atualizarOferta(oferta.id, {
                                              modoLucroDesejado: "percentual",
                                              lucroDesejadoPercentual: Math.min(94, val),
                                            });
                                          } else {
                                            atualizarOferta(oferta.id, {
                                              modoLucroDesejado: "valor",
                                              lucroDesejadoValor: val,
                                            });
                                          }
                                        }
                                      )
                                    }
                                    onBlur={() => clearCellDraft(`${oferta.id}:lucroDesejado`)}
                                    placeholder={modoLucro === "percentual" ? "0" : "0,00"}
                                    className="h-7 min-w-0 flex-1 bg-background px-2 text-right font-mono text-xs tabular-nums"
                                  />
                                </div>
                              </td>

                              {/* Lucro Líquido */}
                              <td className="px-2.5 py-2 text-right font-mono tabular-nums align-top">
                                {m.custoSobConsulta ? (
                                  <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                                    Sob consulta
                                  </span>
                                ) : m.temLucroCalculavel ? (
                                  <>
                                    <p className={cn("text-xs font-bold", corLucro(m.statusMargem))}>
                                      {m.lucroLiquidoUnitario >= 0 ? "+" : ""}
                                      {formatBRL(m.lucroLiquidoUnitario)}
                                    </p>
                                    <p className="text-[10px] text-muted-foreground">
                                      {m.margemLiquidaPercentual.toFixed(1)}%
                                      {m.quantidade > 1
                                        ? ` · ${m.quantidade}x ${m.lucroLiquido >= 0 ? "+" : ""}${formatBRL(m.lucroLiquido)}`
                                        : ""}
                                    </p>
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>

                              {/* Lance limite (imediatamente após Lucro Líquido!) */}
                              <td
                                className={cn(
                                  "px-2.5 py-2 text-right font-mono tabular-nums align-top",
                                  (m.lanceLimiteInviavel || m.lanceLimiteAcimaOrgao) &&
                                    "bg-rose-500/10"
                                )}
                              >
                                {m.custoSobConsulta ? (
                                  <span className="text-[11px] text-muted-foreground">
                                    Aguardando custo
                                  </span>
                                ) : m.lanceLimiteInviavel ? (
                                  <>
                                    <p className="text-xs font-bold text-rose-600 dark:text-rose-400">
                                      Inviável
                                    </p>
                                    <p className="text-[10px] text-rose-600/80 dark:text-rose-400/80">
                                      Imp. + Margem ≥ 95%
                                    </p>
                                  </>
                                ) : m.lanceLimiteUnitario > 0 ? (
                                  <>
                                    <p
                                      className={cn(
                                        "text-xs font-bold",
                                        m.lanceLimiteAcimaOrgao
                                          ? "text-rose-600 dark:text-rose-400"
                                          : "text-foreground"
                                      )}
                                    >
                                      {formatBRL(m.lanceLimiteUnitario)}
                                    </p>
                                    {m.lanceLimiteAcimaOrgao ? (
                                      <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                                        Acima do órgão (+{formatBRL(Math.abs(m.folgaLanceUnitaria))})
                                      </p>
                                    ) : m.temValorOrgao ? (
                                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                                        Folga {formatBRL(m.folgaLanceUnitaria)}
                                        {m.quantidade > 1
                                          ? ` · ${m.quantidade}x ${formatBRL(m.lanceLimite)}`
                                          : ""}
                                      </p>
                                    ) : m.quantidade > 1 ? (
                                      <p className="text-[10px] text-muted-foreground">
                                        {m.quantidade}x = {formatBRL(m.lanceLimite)}
                                      </p>
                                    ) : null}
                                  </>
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>

                              {/* Ações */}
                              <td className="px-2 py-2 text-right align-top">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditandoDetalhesId((curr) =>
                                        curr === oferta.id ? null : oferta.id
                                      );
                                      setErroDetalhes(null);
                                    }}
                                    title="Editar detalhes completos"
                                    aria-label={`Editar linha de ${oferta.produto}`}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmandoExcluirOfertaId(oferta.id)}
                                    title="Remover linha"
                                    aria-label={`Remover linha de ${oferta.produto}`}
                                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>

                      {/* Rodapé com Total Geral Confirmado */}
                      <tfoot>
                        <tr className="border-t-2 border-border bg-muted/35 font-mono text-xs tabular-nums">
                          <td colSpan={3} className="px-2.5 py-2.5 font-sans font-semibold text-foreground">
                            Total Geral ({resumo.totalItensConfirmados} confirmado
                            {resumo.totalItensConfirmados === 1 ? "" : "s"}
                            {resumo.totalItensSobConsulta > 0
                              ? ` · ${resumo.totalItensSobConsulta} sob consulta`
                              : ""}
                            )
                          </td>
                          <td
                            data-testid="tfoot-custo-confirmado"
                            className="px-2 py-2.5 text-right font-bold text-foreground"
                          >
                            {resumo.totalItensConfirmados > 0
                              ? formatBRL(resumo.custoTotalConfirmadoGeral)
                              : "Sob consulta"}
                          </td>
                          <td className="px-2 py-2.5 text-right font-semibold text-muted-foreground">
                            {resumo.valorEstimadoTotalGeral > 0
                              ? formatBRL(resumo.valorEstimadoTotalGeral)
                              : "—"}
                          </td>
                          <td className="px-2 py-2.5 text-right text-muted-foreground">
                            {resumo.valorImpostoConfirmadoGeral > 0
                              ? formatBRL(resumo.valorImpostoConfirmadoGeral)
                              : "—"}
                          </td>
                          <td className="px-2 py-2.5 text-right text-muted-foreground">
                            {resumo.custoFreteConfirmadoGeral > 0
                              ? formatBRL(resumo.custoFreteConfirmadoGeral)
                              : "—"}
                          </td>
                          <td className="px-2 py-2.5 text-right text-muted-foreground">
                            {draft.custosExtras > 0 ? `+${formatBRL(draft.custosExtras)} ext.` : "—"}
                          </td>
                          <td
                            className={cn(
                              "px-2.5 py-2.5 text-right font-bold",
                              resumo.valorEstimadoConfirmadosGeral <= 0
                                ? "text-muted-foreground"
                                : resumo.lucroNoEstimadoGeral < 0
                                  ? "text-rose-600 dark:text-rose-400"
                                  : "text-emerald-600 dark:text-emerald-400"
                            )}
                          >
                            {resumo.valorEstimadoConfirmadosGeral > 0 &&
                            resumo.custoTotalConfirmadoGeral > 0
                              ? `${resumo.lucroNoEstimadoGeral >= 0 ? "+" : ""}${formatBRL(
                                  resumo.lucroNoEstimadoGeral
                                )}`
                              : "—"}
                          </td>
                          <td
                            className={cn(
                              "px-2.5 py-2.5 text-right font-bold",
                              resumo.folgaTetoGeral < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-foreground"
                            )}
                          >
                            {resumo.lanceLimiteGeral > 0
                              ? formatBRL(resumo.lanceLimiteGeral)
                              : "—"}
                          </td>
                          <td />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </section>
              )}
            </>
          )}

          {/* ═══════════════════ ABA 2: VIABILIDADE & PREMISSAS ═══════════════════ */}
          {activeTab === "viabilidade" && (
            <section className="space-y-4">
              <div className="rounded-xl border border-border bg-card p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-primary" />
                    <h3 className="text-sm font-semibold text-foreground">
                      Premissas da Empresa e Formação de Preço
                    </h3>
                  </div>
                  {draft.ofertas.length > 0 && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={handleAplicarPremissasEmTodasLinhas}
                      className="h-8 text-xs"
                    >
                      Aplicar imposto e margem em todos os itens
                    </Button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">CNPJ da Empresa</Label>
                    <Input
                      value={draft.empresaCnpj || ""}
                      onChange={(e) =>
                        atualizarDraft((prev) => ({ ...prev, empresaCnpj: e.target.value }))
                      }
                      placeholder="00.000.000/0001-00"
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                  <div className="space-y-1 sm:col-span-2">
                    <Label className="text-xs text-muted-foreground">Razão Social / Unidade</Label>
                    <Input
                      value={draft.empresaRazaoSocial || ""}
                      onChange={(e) =>
                        atualizarDraft((prev) => ({
                          ...prev,
                          empresaRazaoSocial: e.target.value,
                        }))
                      }
                      placeholder="Nome da empresa licitante"
                      className="h-9 text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      Imposto padrão (alíquota % ou R$)
                    </Label>
                    <div className="flex items-center gap-1.5">
                      <div className="inline-flex h-9 shrink-0 overflow-hidden rounded-md border border-input bg-muted/40">
                        <button
                          type="button"
                          onClick={() =>
                            atualizarDraft((prev) => ({ ...prev, modoImposto: "percentual" }))
                          }
                          className={cn(
                            "cursor-pointer px-2.5 text-xs font-semibold",
                            draft.modoImposto === "percentual"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground"
                          )}
                        >
                          %
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            atualizarDraft((prev) => ({ ...prev, modoImposto: "valor" }))
                          }
                          className={cn(
                            "cursor-pointer px-2.5 text-xs font-semibold",
                            draft.modoImposto === "valor"
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground"
                          )}
                        >
                          R$
                        </button>
                      </div>
                      <Input
                        type="text"
                        inputMode="decimal"
                        value={getCellValue(
                          "global:imposto",
                          draft.modoImposto === "percentual"
                            ? draft.impostoPercentual
                            : draft.impostoValorTotal
                        )}
                        onChange={(e) =>
                          setCellNumeric("global:imposto", e.target.value, (val) =>
                            atualizarDraft((prev) =>
                              prev.modoImposto === "percentual"
                                ? { ...prev, impostoPercentual: Math.min(94, val) }
                                : { ...prev, impostoValorTotal: val }
                            )
                          )
                        }
                        onBlur={() => clearCellDraft("global:imposto")}
                        placeholder={draft.modoImposto === "percentual" ? "Ex: 11,5" : "0,00"}
                        className="h-9 font-mono text-xs"
                      />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      Margem líquida desejada (%)
                    </Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={getCellValue("global:margem", draft.margemMinimaAlvo)}
                      onChange={(e) =>
                        setCellNumeric("global:margem", e.target.value, (val) =>
                          atualizarDraft((prev) => ({
                            ...prev,
                            margemMinimaAlvo: Math.min(94, val),
                          }))
                        )
                      }
                      onBlur={() => clearCellDraft("global:margem")}
                      placeholder="Ex: 15"
                      className="h-9 font-mono text-xs"
                    />
                  </div>

                  <div className="space-y-1">
                    <Label className="text-xs text-muted-foreground">
                      Custos extras da disputa (R$)
                    </Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      value={getCellValue("global:extras", draft.custosExtras)}
                      onChange={(e) =>
                        setCellNumeric("global:extras", e.target.value, (val) =>
                          atualizarDraft((prev) => ({ ...prev, custosExtras: val }))
                        )
                      }
                      onBlur={() => clearCellDraft("global:extras")}
                      placeholder="Garantia, taxa portal, logística..."
                      className="h-9 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">
                    Observações estratégicas e premissas da cotação
                  </Label>
                  <Input
                    value={draft.observacoesGerais || ""}
                    onChange={(e) =>
                      atualizarDraft((prev) => ({
                        ...prev,
                        observacoesGerais: e.target.value,
                      }))
                    }
                    placeholder="Ex: Simples Nacional Anexo I (11%), entrega CIF em 15 dias úteis..."
                    className="h-9 text-xs"
                  />
                </div>
              </div>

              {/* Memória de cálculo explícita */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Composição do Custo Confirmado
                  </p>
                  <div className="space-y-1 font-mono text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Produtos:</span>
                      <span>{formatBRL(resumo.custoProdutosConfirmadoGeral)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Frete:</span>
                      <span>{formatBRL(resumo.custoFreteConfirmadoGeral)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Impostos:</span>
                      <span>{formatBRL(resumo.valorImpostoConfirmadoGeral)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Custos extras:</span>
                      <span>{formatBRL(draft.custosExtras || 0)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1 font-bold text-foreground">
                      <span className="font-sans">Total Confirmado:</span>
                      <span>{formatBRL(resumo.custoTotalConfirmadoGeral)}</span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Preço-Piso e Folga no Teto
                  </p>
                  <div className="space-y-1 font-mono text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Preço-piso (empate):</span>
                      <span>{formatBRL(resumo.precoPisoGeral)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Lance limite (c/ margem):</span>
                      <span className="font-bold">{formatBRL(resumo.lanceLimiteGeral)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Teto estimado (itens conf.):</span>
                      <span>{formatBRL(resumo.valorEstimadoConfirmadosGeral)}</span>
                    </div>
                    <div className="flex justify-between border-t border-border pt-1 font-bold">
                      <span className="font-sans">Folga no teto:</span>
                      <span
                        className={
                          resumo.folgaTetoGeral < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }
                      >
                        {resumo.folgaTetoGeral >= 0 ? "+" : ""}
                        {formatBRL(resumo.folgaTetoGeral)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-1.5">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Cenário Vendendo pelo Estimado
                  </p>
                  <div className="space-y-1 font-mono text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Estimado total edital:</span>
                      <span>
                        {formatBRL(
                          resumo.valorEstimadoTotalGeral || totalValorEstimadoDisputa
                        )}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Lucro líquido:</span>
                      <span
                        className={
                          resumo.lucroNoEstimadoGeral < 0
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-emerald-600 dark:text-emerald-400"
                        }
                      >
                        {resumo.lucroNoEstimadoGeral >= 0 ? "+" : ""}
                        {formatBRL(resumo.lucroNoEstimadoGeral)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="font-sans text-muted-foreground">Margem líquida:</span>
                      <span className="font-bold">
                        {resumo.margemNoEstimadoGeral.toFixed(1)}%
                      </span>
                    </div>
                    <p className="border-t border-border pt-1 font-sans text-[10.5px] text-muted-foreground">
                      Fórmula por dentro: Preço = Custo Base ÷ (1 − Imposto% − Margem%).
                      {draft.empresaCnpj ? ` CNPJ: ${draft.empresaCnpj}.` : ""}
                    </p>
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* ═══════════════════ ABA 3: HISTÓRICO / AUDITORIA ═══════════════════ */}
          {activeTab === "historico" && (
            <section
              data-testid="cotacao-historico-panel"
              className="space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Histórico de Alterações (Auditoria)
                </h3>
                {draft.atualizadoEm && (
                  <span className="text-[11px] text-muted-foreground">
                    Última gravação: {formatDataHoraBR(draft.atualizadoEm)}
                    {draft.atualizadoPorNome ? ` por ${draft.atualizadoPorNome}` : ""}
                  </span>
                )}
              </div>

              {historicoEventos.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border bg-muted/15 px-6 py-10 text-center text-xs text-muted-foreground">
                  Nenhuma alteração salva no servidor ainda. Ao clicar em{" "}
                  <span className="font-semibold text-foreground">Salvar cotação</span>, o
                  sistema registrará automaticamente quem alterou, quando e o que mudou.
                </div>
              ) : (
                <div className="space-y-2">
                  {historicoEventos.map((ev) => (
                    <div
                      key={ev.id}
                      className="rounded-xl border border-border bg-card p-3 text-xs space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-primary">
                            {ev.acao}
                          </span>
                          <span className="font-semibold text-foreground">{ev.resumo}</span>
                        </div>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {formatDataHoraBR(ev.quando)}
                        </span>
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Responsável:{" "}
                        <span className="font-medium text-foreground">
                          {ev.usuarioNome || "Usuário"}
                        </span>
                        {ev.usuarioEmail ? ` (${ev.usuarioEmail})` : ""}
                      </p>
                      {ev.detalhes && ev.detalhes.length > 0 && (
                        <ul className="list-disc pl-4 text-[11px] text-muted-foreground space-y-0.5">
                          {ev.detalhes.map((det, idx) => (
                            <li key={idx}>{det}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>

        {/* ─────────── Rodapé responsivo (sem cortar botões no celular) ─────────── */}
        <div className="border-t border-border/70 bg-muted/20 px-4 py-3 sm:px-5">
          {confirmandoExcluirCotacao ? (
            <div
              data-testid="confirm-delete-cotacao"
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="text-xs font-medium text-destructive">
                Confirmar exclusão definitiva desta cotação no servidor?
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-8 text-xs"
                  disabled={excluindoCotacao}
                  onClick={() => setConfirmandoExcluirCotacao(false)}
                >
                  Cancelar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  className="h-8 text-xs"
                  disabled={excluindoCotacao}
                  onClick={() => void handleConfirmarExcluirCotacao()}
                >
                  {excluindoCotacao ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Excluindo...
                    </>
                  ) : (
                    "Sim, excluir cotação"
                  )}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {cotacaoInicial && onDeleteCotacao && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={salvando || excluindoCotacao}
                    onClick={() => setConfirmandoExcluirCotacao(true)}
                    className="h-8 gap-1.5 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Excluir cotação
                  </Button>
                )}

                {onApplyTargetsToDisputa && resumo.temOferta && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={salvando}
                    onClick={() => void handleAplicarAlvos()}
                    className="h-8 gap-1.5 px-3 text-xs"
                  >
                    {alvosAplicadosFeedback ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                        Alvo e Piso aplicados
                      </>
                    ) : (
                      <>
                        <ArrowUpRight className="h-3.5 w-3.5" />
                        Aplicar Alvo e Piso
                      </>
                    )}
                  </Button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={salvando}
                  onClick={() => tentarFecharModal(false)}
                  className="h-8 px-3 text-xs"
                >
                  Fechar
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={salvando}
                  onClick={() => void handleSalvar(true)}
                  className="h-8 gap-1.5 px-4 text-xs font-semibold"
                >
                  {salvando ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Salvando...
                    </>
                  ) : (
                    "Salvar cotação"
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
