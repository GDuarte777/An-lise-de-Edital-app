import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  ExternalLink,
  ImageOff,
  Link2,
  Loader2,
  Package,
  Pencil,
  Plus,
  Star,
  Store,
  Trash2,
  Trophy,
  Truck,
  X,
} from "lucide-react";
import type { DisputaRow } from "../types";
import {
  type CotacaoManualDisputa,
  type ModoImpostoCotacaoManual,
  type OfertaCotacaoManual,
  calcularMetricasOfertaExcel,
  calcularResumoCotacaoManual,
  criarCotacaoManualInicial,
  extrairDadosProdutoDoLink,
  extrairNomeFornecedorDeLink,
  gerarIdOfertaManual,
  normalizarLinkSeguro,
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

interface DisputaManualQuoteModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disputa: DisputaRow | null;
  cotacaoInicial: CotacaoManualDisputa | null;
  onSave: (cotacao: CotacaoManualDisputa) => void;
  onDeleteCotacao?: (disputaId: string) => void;
  onApplyTargetsToDisputa?: (
    disputaId: string,
    valores: { nossoValorAlvo: number; valorMinimoPiso: number }
  ) => void;
}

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

export default function DisputaManualQuoteModal({
  open,
  onOpenChange,
  disputa,
  cotacaoInicial,
  onSave,
  onDeleteCotacao,
  onApplyTargetsToDisputa,
}: DisputaManualQuoteModalProps) {
  const [draft, setDraft] = useState<CotacaoManualDisputa | null>(null);
  const [quantidadeInput, setQuantidadeInput] = useState("1");

  const [linkInput, setLinkInput] = useState("");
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

  useEffect(() => {
    if (!open || !disputa) return;
    const base: CotacaoManualDisputa = cotacaoInicial
      ? {
          ...cotacaoInicial,
          quantidadeGlobal: resolverQuantidadeCotacao(
            cotacaoInicial,
            cotacaoInicial.ofertas[0] || null
          ),
          ofertas: cotacaoInicial.ofertas.map((o) => ({
            ...o,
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
              o.lucroDesejadoPercentual !== undefined ? o.lucroDesejadoPercentual : 0,
            lucroDesejadoValor: o.lucroDesejadoValor ?? 0,
          })),
        }
      : criarCotacaoManualInicial(disputa);

    setDraft(base);
    setQuantidadeInput(String(Math.max(1, base.quantidadeGlobal || 1)));
    setLinkInput("");
    setExtraindoLink(false);
    setAvisoExtracao(null);
    setEditandoDetalhesId(null);
    setErroDetalhes(null);
    setImagensComErro({});
    setCellDrafts({});
    setAlvosAplicadosFeedback(false);
  }, [open, disputa, cotacaoInicial]);

  const resumo = useMemo(() => {
    if (!draft) return null;
    return calcularResumoCotacaoManual(draft, 0);
  }, [draft]);

  if (!disputa || !draft || !resumo) return null;

  const ofertaEditandoDetalhes = editandoDetalhesId
    ? draft.ofertas.find((o) => o.id === editandoDetalhesId) || null
    : null;

  const atualizarDraft = (updater: (prev: CotacaoManualDisputa) => CotacaoManualDisputa) => {
    setDraft((prev) => (prev ? updater(prev) : prev));
    setAlvosAplicadosFeedback(false);
  };

  const atualizarOferta = (
    ofertaId: string,
    patch: Partial<OfertaCotacaoManual>
  ) => {
    atualizarDraft((prev) => ({
      ...prev,
      ofertas: prev.ofertas.map((o) => (o.id === ofertaId ? { ...o, ...patch } : o)),
    }));
  };

  const qtdGlobalAtual = Math.max(1, draft.quantidadeGlobal || 1);
  const valorEstimadoTotalDisputa = Math.max(0, Number(disputa.valorEstimadoItem) || 0);
  const valorEstimadoUnitarioDisputa =
    valorEstimadoTotalDisputa > 0
      ? Math.round((valorEstimadoTotalDisputa / qtdGlobalAtual + Number.EPSILON) * 100) / 100
      : 0;

  const handleAplicarValorEstimadoNasLinhas = () => {
    if (valorEstimadoUnitarioDisputa <= 0) return;
    setCellDrafts((prev) => {
      const next = { ...prev };
      for (const k of Object.keys(next)) {
        if (k.endsWith(":valorOrgao")) delete next[k];
      }
      return next;
    });
    atualizarDraft((prev) => ({
      ...prev,
      valorVendaReferencia: valorEstimadoUnitarioDisputa,
      ofertas: prev.ofertas.map((o) => ({
        ...o,
        valorOrgao: valorEstimadoUnitarioDisputa,
      })),
    }));
  };

  const handleAlterarQuantidadeGlobal = (raw: string) => {
    setQuantidadeInput(raw);
    const parsed = Math.max(1, Math.round(parseNumeroMonetario(raw)) || 1);
    atualizarDraft((prev) => ({
      ...prev,
      quantidadeGlobal: parsed,
      ofertas: prev.ofertas.map((o) => ({ ...o, quantidade: parsed })),
    }));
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
      const qtdAtual = Math.max(1, draft.quantidadeGlobal || 1);
      const novaOferta: OfertaCotacaoManual = {
        id: gerarIdOfertaManual(),
        produto: dados.titulo || disputa.produtoItem || "Produto cotado",
        descricao: dados.descricao || "",
        imagemUrl: dados.imagemUrl || "",
        fornecedor:
          dados.fornecedor || extrairNomeFornecedorDeLink(dados.link) || "Marketplace",
        link: dados.link,
        precoUnitario: dados.precoUnitario || 0,
        quantidade: qtdAtual,
        frete: 0,
        freteGratis: Boolean(dados.freteGratis),
        modoImposto: "valor",
        impostoValor: 0,
        impostoPercentual: 0,
        valorOrgao: draft.valorVendaReferencia > 0 ? draft.valorVendaReferencia : 0,
        modoLucroDesejado: "percentual",
        lucroDesejadoPercentual: 0,
        lucroDesejadoValor: 0,
        avaliacao: dados.avaliacao,
        totalAvaliacoes: dados.totalAvaliacoes,
        origemColeta: dados.origemColeta || "direta",
      };

      atualizarDraft((prev) => ({
        ...prev,
        ofertas: [...prev.ofertas, novaOferta],
      }));
      setLinkInput("");

      if (resultado.parcial || dados.precoUnitario <= 0) {
        setAvisoExtracao({
          tipo: "aviso",
          texto:
            resultado.aviso ||
            "Produto adicionado. Confira ou ajuste o preço, frete e imposto na planilha abaixo.",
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

  const handleAdicionarManual = () => {
    const qtdAtual = Math.max(1, draft.quantidadeGlobal || 1);
    const novaId = gerarIdOfertaManual();
    const novaOferta: OfertaCotacaoManual = {
      id: novaId,
      produto: disputa.produtoItem ? `${disputa.produtoItem}` : "Novo produto",
      descricao: "",
      imagemUrl: "",
      fornecedor: "Fornecedor manual",
      link: "",
      precoUnitario: 0,
      quantidade: qtdAtual,
      frete: 0,
      freteGratis: false,
      modoImposto: "valor",
      impostoValor: 0,
      impostoPercentual: 0,
      valorOrgao: draft.valorVendaReferencia > 0 ? draft.valorVendaReferencia : 0,
      modoLucroDesejado: "percentual",
      lucroDesejadoPercentual: 0,
      lucroDesejadoValor: 0,
      origemColeta: "manual",
    };

    atualizarDraft((prev) => ({
      ...prev,
      ofertas: [...prev.ofertas, novaOferta],
    }));
    setEditandoDetalhesId(novaId);
    setErroDetalhes(null);
    setAvisoExtracao(null);
  };

  const handleRemoverOferta = (ofertaId: string) => {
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
  };

  const handleMarcarVencedor = (ofertaId: string) => {
    atualizarDraft((prev) => ({
      ...prev,
      ofertaSelecionadaId: prev.ofertaSelecionadaId === ofertaId ? null : ofertaId,
    }));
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

  const handleSalvar = () => {
    const ofertasSanitizadas = draft.ofertas.map((o) => {
      const linkCheck = normalizarLinkSeguro(o.link);
      const imgCheck = normalizarLinkSeguro(o.imagemUrl || "");
      return {
        ...o,
        produto: o.produto.trim() || "Produto cotado",
        fornecedor: o.fornecedor.trim() || "Marketplace",
        link: linkCheck.valido ? linkCheck.url : "",
        imagemUrl: imgCheck.valido ? imgCheck.url : "",
        quantidade: Math.max(1, draft.quantidadeGlobal || 1),
      };
    });

    onSave({
      ...draft,
      ofertas: ofertasSanitizadas,
      atualizadoEm: new Date().toISOString(),
    });
    onOpenChange(false);
  };

  const handleAplicarAlvos = () => {
    if (!onApplyTargetsToDisputa || !resumo.temOferta) return;
    onSave({
      ...draft,
      atualizadoEm: new Date().toISOString(),
    });
    onApplyTargetsToDisputa(disputa.id, {
      nossoValorAlvo: resumo.lanceAlvoSugerido,
      valorMinimoPiso: resumo.precoPisoSugerido,
    });
    setAlvosAplicadosFeedback(true);
  };

  const corLucro = (status: ReturnType<typeof calcularMetricasOfertaExcel>["statusMargem"]) => {
    if (status === "saudavel") return "text-emerald-600 dark:text-emerald-400";
    if (status === "atencao") return "text-amber-600 dark:text-amber-400";
    if (status === "prejuizo") return "text-rose-600 dark:text-rose-400";
    return "text-muted-foreground";
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92vh] w-full max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[1140px] sm:p-0">
        {/* ─────────── Cabeçalho limpo ─────────── */}
        <DialogHeader className="border-b border-border/70 px-5 py-4 pr-12 text-left">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="text-base font-semibold tracking-tight text-foreground">
              Cotação Manual
            </DialogTitle>
            {draft.ofertas.length > 0 && (
              <span className="font-mono text-xs tabular-nums text-muted-foreground">
                · {draft.ofertas.length}{" "}
                {draft.ofertas.length === 1 ? "produto" : "produtos"}
              </span>
            )}
          </div>
          <DialogDescription className="line-clamp-1 text-xs text-muted-foreground">
            {disputa.orgao || "Órgão não informado"}
            {disputa.numeroLicitacao ? ` · ${disputa.numeroLicitacao}` : ""}
            {disputa.produtoItem ? ` · ${disputa.produtoItem}` : ""}
          </DialogDescription>
        </DialogHeader>

        {/* ─────────── Corpo rolável ─────────── */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Barra de colar link + parâmetros compartilhados da disputa */}
          <div className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleBuscarEAdicionarLink();
              }}
              className="flex flex-col gap-2 sm:flex-row sm:items-center"
            >
              <div className="relative min-w-0 flex-1">
                <Link2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="url"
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
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="submit"
                  size="sm"
                  className="h-9 gap-1.5 whitespace-nowrap px-3.5 text-xs font-medium"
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
                  onClick={handleAdicionarManual}
                  className="h-9 gap-1 whitespace-nowrap px-3 text-xs font-medium"
                  disabled={extraindoLink}
                  title="Adicionar card vazio para preencher manualmente"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Manual
                </Button>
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

          {/* 2. Vitrine estilo Google Shopping (apenas dados do produto) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Produtos Cotados
              </h3>
              {draft.ofertas.length > 0 && (
                <span className="text-[11px] text-muted-foreground">
                  Selecione qual produto é o vencedor desta disputa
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
                  const linkCheck = normalizarLinkSeguro(oferta.link);
                  const linkSeguro = linkCheck.valido ? linkCheck.url : "";
                  const imgValida =
                    Boolean(oferta.imagemUrl) && !imagensComErro[oferta.id];
                  const ehFallbackWeb = oferta.origemColeta === "fallback_web";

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
                      {/* Moldura branca estilo Google Shopping */}
                      <div className="relative flex h-40 w-full items-center justify-center border-b border-border/50 bg-white p-3">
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

                        {isWinner && (
                          <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                            <Trophy className="h-2.5 w-2.5" />
                            Vencedor
                          </span>
                        )}

                        <div className="absolute right-2 top-2 flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setEditandoDetalhesId((curr) =>
                                curr === oferta.id ? null : oferta.id
                              );
                              setErroDetalhes(null);
                            }}
                            title="Editar título, imagem, link e descrição"
                            aria-label={`Editar detalhes de ${oferta.produto}`}
                            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-600 transition hover:border-zinc-300 hover:text-zinc-900"
                          >
                            <Pencil className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoverOferta(oferta.id)}
                            title="Remover produto"
                            aria-label={`Remover ${oferta.produto}`}
                            className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-zinc-200 bg-white/95 text-zinc-500 transition hover:border-rose-300 hover:text-rose-600"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>

                      {/* Conteúdo do card: exclusivamente informações do produto */}
                      <div className="flex flex-1 flex-col gap-1.5 p-3">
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
                            {oferta.precoUnitario > 0
                              ? formatBRL(oferta.precoUnitario)
                              : "Preço a definir"}
                          </span>
                        </div>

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

                        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-muted-foreground">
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
                        </div>

                        {oferta.descricao && (
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                            {oferta.descricao}
                          </p>
                        )}

                        {/* Botão acionável de marcar vencedor */}
                        <Button
                          type="button"
                          size="sm"
                          variant={isWinner ? "default" : "outline"}
                          aria-pressed={isWinner}
                          onClick={() => handleMarcarVencedor(oferta.id)}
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

          {/* Painel discreto de edição de detalhes do produto selecionado */}
          {ofertaEditandoDetalhes && (
            <div className="space-y-3 rounded-xl border border-primary/30 bg-muted/25 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-foreground">
                  Editar detalhes do produto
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
                    {ofertaEditandoDetalhes.freteGratis ? "Frete Grátis ativo" : "Marcar Frete Grátis"}
                  </button>
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-[11px] text-muted-foreground">
                    Link do anúncio
                  </Label>
                  <Input
                    type="url"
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
                    type="url"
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
                    Descrição / Especificações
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

              {erroDetalhes && (
                <p className="text-xs text-destructive">{erroDetalhes}</p>
              )}
            </div>
          )}

          {/* 3. Tabela comparativa editável estilo Excel (Valor Órgão, Imposto, Frete, Lucro Desejado, Lucro Líquido e Lance Limite) */}
          {draft.ofertas.length > 0 && (
            <section className="space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Planilha Comparativa
                </h3>
                <span className="text-[11px] text-muted-foreground">
                  Valores por unidade (Frete e Imposto em R$ são do pedido inteiro, rateados pela
                  quantidade) — Lucro Líquido e Lance limite em tempo real
                </span>
              </div>

              {/* Barra compacta da Planilha Excel */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Label
                      htmlFor="cotacao-qtd-global"
                      className="text-[11px] font-medium text-muted-foreground whitespace-nowrap"
                    >
                      Quantidade
                    </Label>
                    <Input
                      id="cotacao-qtd-global"
                      type="number"
                      min={1}
                      step={1}
                      value={quantidadeInput}
                      onChange={(e) => handleAlterarQuantidadeGlobal(e.target.value)}
                      className="h-8 w-20 bg-background font-mono text-xs tabular-nums"
                    />
                  </div>

                  {valorEstimadoUnitarioDisputa > 0 && (
                    <button
                      type="button"
                      onClick={handleAplicarValorEstimadoNasLinhas}
                      className="inline-flex h-8 cursor-pointer items-center rounded-md border border-border bg-background px-2.5 text-[11px] font-medium text-primary transition hover:border-primary/50 hover:bg-primary/5 whitespace-nowrap"
                      title={
                        qtdGlobalAtual > 1
                          ? `Preencher Valor Órgão unitário em todas as linhas (${formatBRL(valorEstimadoTotalDisputa)} ÷ ${qtdGlobalAtual} un = ${formatBRL(valorEstimadoUnitarioDisputa)}/un)`
                          : `Preencher Valor Órgão em todas as linhas com ${formatBRL(valorEstimadoUnitarioDisputa)}`
                      }
                    >
                      Usar estimado do órgão ({formatBRL(valorEstimadoUnitarioDisputa)}
                      {qtdGlobalAtual > 1 ? "/un" : ""})
                    </button>
                  )}
                </div>

                {/* Resumo do Vencedor com Lucro Líquido + Lance Limite (base unitária + total do lote) */}
                <div className="flex flex-1 flex-wrap items-center justify-between gap-4 rounded-lg border border-border/70 bg-background px-3 py-1.5 sm:min-w-[320px] sm:max-w-[500px]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                      <Trophy
                        className={cn(
                          "h-3 w-3 shrink-0",
                          resumo.vencedorExplicitamenteMarcado
                            ? "text-emerald-600 dark:text-emerald-400"
                            : "text-muted-foreground"
                        )}
                      />
                      <span>
                        {resumo.vencedorExplicitamenteMarcado
                          ? "Produto Vencedor"
                          : "Menor custo (marque o vencedor)"}
                      </span>
                    </div>
                    <p className="truncate text-xs font-medium text-foreground">
                      {resumo.ofertaPrincipal
                        ? `${resumo.ofertaPrincipal.produto} · ${resumo.ofertaPrincipal.fornecedor}`
                        : "—"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-4 font-mono tabular-nums">
                    <div className="text-right">
                      <p className={cn("text-xs font-bold", corLucro(resumo.statusMargem))}>
                        {resumo.valorOrgaoUnitario > 0 && resumo.custoUnitarioOperacao > 0
                          ? `${resumo.lucroLiquidoUnitario >= 0 ? "+" : ""}${formatBRL(
                              resumo.lucroLiquidoUnitario
                            )}`
                          : "—"}
                      </p>
                      <p className="text-[10px] text-muted-foreground">
                        {resumo.valorOrgaoUnitario > 0 && resumo.custoUnitarioOperacao > 0
                          ? `${resumo.margemLiquidaPercentual.toFixed(1)}%${
                              resumo.quantidadeGlobal > 1
                                ? ` · ${resumo.quantidadeGlobal}x ${resumo.lucroLiquido >= 0 ? "+" : ""}${formatBRL(resumo.lucroLiquido)}`
                                : " · Lucro Líq."
                            }`
                          : "Lucro Líquido"}
                      </p>
                    </div>

                    <div className="h-6 w-px bg-border/70" aria-hidden="true" />

                    <div className="text-right">
                      <p
                        className={cn(
                          "text-xs font-bold",
                          resumo.lanceLimiteInviavel || resumo.lanceLimiteAcimaOrgao
                            ? "text-rose-600 dark:text-rose-400"
                            : "text-foreground"
                        )}
                      >
                        {resumo.lanceLimiteInviavel
                          ? "Inviável"
                          : resumo.lanceLimiteUnitario > 0
                            ? formatBRL(resumo.lanceLimiteUnitario)
                            : "—"}
                      </p>
                      <p
                        className={cn(
                          "text-[10px]",
                          resumo.lanceLimiteAcimaOrgao
                            ? "font-medium text-rose-600 dark:text-rose-400"
                            : "text-muted-foreground"
                        )}
                      >
                        {resumo.lanceLimiteAcimaOrgao
                          ? "Acima do órgão"
                          : resumo.quantidadeGlobal > 1 && resumo.lanceLimite > 0
                            ? `${resumo.quantidadeGlobal}x ${formatBRL(resumo.lanceLimite)}`
                            : "Lance limite"}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border bg-card">
                <table className="w-full min-w-[1060px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-muted/40 text-[11px] font-medium text-muted-foreground">
                      <th className="w-[58px] px-2 py-2 text-center">Venc.</th>
                      <th className="min-w-[175px] px-2.5 py-2">Produto / Loja</th>
                      <th className="w-[104px] px-2 py-2 text-right">Unitário (R$)</th>
                      <th className="w-[116px] px-2 py-2 text-right">Valor Órgão (R$)</th>
                      <th className="w-[144px] px-2 py-2 text-right">Imposto</th>
                      <th className="w-[94px] px-2 py-2 text-right">Frete (R$)</th>
                      <th className="w-[144px] px-2 py-2 text-right">Lucro Desejado</th>
                      <th className="w-[138px] px-2.5 py-2 text-right">Lucro Líquido</th>
                      <th className="w-[148px] px-2.5 py-2 text-right">Lance limite</th>
                      <th className="w-[62px] px-2 py-2 text-right">Ações</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/70">
                    {draft.ofertas.map((oferta) => {
                      const m = calcularMetricasOfertaExcel(oferta, draft, 0);
                      const isWinner = draft.ofertaSelecionadaId === oferta.id;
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
                            isWinner && "bg-emerald-500/[0.06]"
                          )}
                        >
                          {/* Coluna Vencedor */}
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              aria-pressed={isWinner}
                              aria-label={`Marcar ${oferta.produto} como vencedor`}
                              onClick={() => handleMarcarVencedor(oferta.id)}
                              className={cn(
                                "inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border transition",
                                isWinner
                                  ? "border-emerald-600 bg-emerald-600 text-white"
                                  : "border-border bg-background text-muted-foreground hover:border-emerald-500/60 hover:text-emerald-600"
                              )}
                              title={
                                isWinner
                                  ? "Produto marcado como vencedor"
                                  : "Marcar como vencedor"
                              }
                            >
                              <Trophy className="h-3.5 w-3.5" />
                            </button>
                          </td>

                          {/* Coluna Produto / Loja */}
                          <td className="px-2.5 py-2">
                            <input
                              type="text"
                              value={oferta.produto}
                              onChange={(e) =>
                                atualizarOferta(oferta.id, { produto: e.target.value })
                              }
                              aria-label={`Nome do produto ${oferta.produto}`}
                              className="w-full rounded border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-medium text-foreground focus:border-primary/50 focus:bg-background focus:outline-none"
                            />
                            <div className="mt-0.5 flex items-center gap-1.5 px-1.5 text-[10px] text-muted-foreground">
                              <span className="truncate">{oferta.fornecedor}</span>
                              {oferta.link && (
                                <a
                                  href={oferta.link}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-0.5 text-primary hover:underline"
                                >
                                  Link
                                  <ExternalLink className="h-2.5 w-2.5" />
                                </a>
                              )}
                            </div>
                          </td>

                          {/* Coluna Preço Unitário */}
                          <td className="px-2 py-2 align-top">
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
                                    atualizarOferta(oferta.id, { precoUnitario: val })
                                )
                              }
                              onBlur={() => clearCellDraft(`${oferta.id}:preco`)}
                              placeholder="0,00"
                              className="h-7 bg-background px-2 text-right font-mono text-xs tabular-nums"
                            />
                            {m.quantidade > 1 && m.subtotalProdutos > 0 && (
                              <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                {m.quantidade}x = {formatBRL(m.subtotalProdutos)}
                              </p>
                            )}
                          </td>

                          {/* Coluna Valor pago pelo Órgão (unitário, editável por linha) */}
                          <td className="px-2 py-2 align-top">
                            <Input
                              type="text"
                              inputMode="decimal"
                              aria-label={`Valor do órgão de ${oferta.produto}`}
                              value={getCellValue(
                                `${oferta.id}:valorOrgao`,
                                m.valorOrgaoUnitario
                              )}
                              onChange={(e) =>
                                setCellNumeric(
                                  `${oferta.id}:valorOrgao`,
                                  e.target.value,
                                  (val) => atualizarOferta(oferta.id, { valorOrgao: val })
                                )
                              }
                              onBlur={() => clearCellDraft(`${oferta.id}:valorOrgao`)}
                              placeholder="0,00"
                              className="h-7 bg-background px-2 text-right font-mono text-xs tabular-nums"
                            />
                            {m.quantidade > 1 && m.valorOrgaoTotal > 0 && (
                              <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                {m.quantidade}x = {formatBRL(m.valorOrgaoTotal)}
                              </p>
                            )}
                          </td>

                          {/* Coluna Imposto por produto (R$ do pedido rateado ou % unitário) */}
                          <td className="px-2 py-2 align-top">
                            <div className="flex items-center gap-1">
                              <Input
                                type="text"
                                inputMode="decimal"
                                aria-label={`Imposto de ${oferta.produto}`}
                                value={getCellValue(`${oferta.id}:imposto`, impNum)}
                                onChange={(e) =>
                                  setCellNumeric(
                                    `${oferta.id}:imposto`,
                                    e.target.value,
                                    (val) =>
                                      atualizarOferta(
                                        oferta.id,
                                        modoImp === "percentual"
                                          ? { impostoPercentual: Math.min(94, val) }
                                          : { impostoValor: val }
                                      )
                                  )
                                }
                                onBlur={() => clearCellDraft(`${oferta.id}:imposto`)}
                                placeholder={modoImp === "percentual" ? "0" : "0,00"}
                                className="h-7 min-w-0 flex-1 bg-background px-2 text-right font-mono text-xs tabular-nums"
                              />
                              <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-input bg-muted/40">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAlternarModoImpostoOferta(oferta, "valor")
                                  }
                                  className={cn(
                                    "cursor-pointer px-1.5 py-1 text-[10px] font-semibold transition",
                                    modoImp === "valor"
                                      ? "bg-primary text-primary-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                  title="Imposto em Reais (R$) do pedido inteiro (rateado pela quantidade)"
                                >
                                  R$
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAlternarModoImpostoOferta(oferta, "percentual")
                                  }
                                  className={cn(
                                    "cursor-pointer px-1.5 py-1 text-[10px] font-semibold transition",
                                    modoImp === "percentual"
                                      ? "bg-primary text-primary-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                  title="Imposto em Percentual (%) sobre o valor unitário"
                                >
                                  %
                                </button>
                              </div>
                            </div>
                            {modoImp === "percentual" && m.valorImpostoUnitario > 0 && (
                              <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                = {formatBRL(m.valorImpostoUnitario)}
                                {m.quantidade > 1 ? "/un" : ""}
                              </p>
                            )}
                            {modoImp === "valor" &&
                              m.quantidade > 1 &&
                              m.valorImpostoTotal > 0 && (
                                <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                  ÷ {m.quantidade} = {formatBRL(m.valorImpostoUnitario)}/un
                                </p>
                              )}
                          </td>

                          {/* Coluna Frete (R$ do pedido inteiro, rateado pela quantidade) */}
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

                          {/* Coluna Lucro Desejado (% sobre o lance ou R$/un; inicia em 0%) */}
                          <td className="px-2 py-2 align-top">
                            <div className="flex items-center gap-1">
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
                                    (val) =>
                                      atualizarOferta(
                                        oferta.id,
                                        modoLucro === "percentual"
                                          ? { lucroDesejadoPercentual: Math.min(94, val) }
                                          : { lucroDesejadoValor: val }
                                      )
                                  )
                                }
                                onBlur={() => clearCellDraft(`${oferta.id}:lucroDesejado`)}
                                placeholder={modoLucro === "percentual" ? "0" : "0,00"}
                                className="h-7 min-w-0 flex-1 bg-background px-2 text-right font-mono text-xs tabular-nums"
                              />
                              <div className="inline-flex shrink-0 overflow-hidden rounded-md border border-input bg-muted/40">
                                <button
                                  type="button"
                                  aria-label={`Lucro em percentual para ${oferta.produto}`}
                                  onClick={() =>
                                    handleAlternarModoLucroOferta(oferta, "percentual")
                                  }
                                  className={cn(
                                    "cursor-pointer px-1.5 py-1 text-[10px] font-semibold transition",
                                    modoLucro === "percentual"
                                      ? "bg-primary text-primary-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                  title="Lucro desejado em % sobre o lance (margem por dentro)"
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
                                    "cursor-pointer px-1.5 py-1 text-[10px] font-semibold transition",
                                    modoLucro === "valor"
                                      ? "bg-primary text-primary-foreground"
                                      : "text-muted-foreground hover:text-foreground"
                                  )}
                                  title="Lucro desejado unitário em Reais (R$/un)"
                                >
                                  R$
                                </button>
                              </div>
                            </div>
                            {modoLucro === "percentual" &&
                              !m.lanceLimiteInviavel &&
                              m.lucroNoLanceLimiteUnitario > 0 && (
                                <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                  = {formatBRL(m.lucroNoLanceLimiteUnitario)}
                                  {m.quantidade > 1 ? "/un" : ""}
                                </p>
                              )}
                            {modoLucro === "valor" &&
                              m.quantidade > 1 &&
                              m.lucroNoLanceLimite > 0 && (
                                <p className="mt-0.5 text-right font-mono text-[10px] tabular-nums text-muted-foreground">
                                  {m.quantidade}x = {formatBRL(m.lucroNoLanceLimite)}
                                </p>
                              )}
                          </td>

                          {/* Coluna Lucro Líquido (por unidade + total do lote abaixo) */}
                          <td className="px-2.5 py-2 align-top text-right font-mono tabular-nums">
                            {m.temLucroCalculavel ? (
                              <div>
                                <div
                                  className={cn(
                                    "font-semibold",
                                    corLucro(m.statusMargem)
                                  )}
                                >
                                  {m.lucroLiquidoUnitario >= 0 ? "+" : ""}
                                  {formatBRL(m.lucroLiquidoUnitario)}
                                </div>
                                <div className="text-[10px] text-muted-foreground">
                                  {m.margemLiquidaPercentual.toFixed(1)}% · Custo{" "}
                                  {formatBRL(m.custoUnitario)}
                                  {m.quantidade > 1 ? "/un" : ""}
                                </div>
                                {m.quantidade > 1 && (
                                  <div className="text-[10px] text-muted-foreground">
                                    {m.quantidade}x ={" "}
                                    {m.lucroLiquido >= 0 ? "+" : ""}
                                    {formatBRL(m.lucroLiquido)}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <span className="text-[11px] text-muted-foreground">—</span>
                                {m.custoUnitario > 0 && (
                                  <div className="text-[10px] text-muted-foreground">
                                    Custo {formatBRL(m.custoUnitario)}
                                    {m.quantidade > 1 ? "/un" : ""}
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Coluna Lance limite (por unidade + total do lote abaixo) */}
                          <td
                            data-testid={`lance-limite-cell-${oferta.id}`}
                            className={cn(
                              "px-2.5 py-2 align-top text-right font-mono tabular-nums",
                              (m.lanceLimiteAcimaOrgao || m.lanceLimiteInviavel) &&
                                "bg-rose-500/10"
                            )}
                          >
                            {m.lanceLimiteInviavel ? (
                              <div className="text-rose-600 dark:text-rose-400">
                                <div className="inline-flex items-center justify-end gap-1 font-semibold">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  <span>Inviável</span>
                                </div>
                                <div className="text-[10px]">Imposto + lucro ≥ 95%</div>
                              </div>
                            ) : m.lanceLimiteUnitario > 0 ? (
                              <div>
                                <div
                                  className={cn(
                                    "inline-flex items-center justify-end gap-1 font-semibold",
                                    m.lanceLimiteAcimaOrgao
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-foreground"
                                  )}
                                >
                                  {m.lanceLimiteAcimaOrgao && (
                                    <AlertCircle className="h-3 w-3 shrink-0" />
                                  )}
                                  <span>{formatBRL(m.lanceLimiteUnitario)}</span>
                                </div>
                                {m.lanceLimiteAcimaOrgao ? (
                                  <div className="text-[10px] font-medium text-rose-600 dark:text-rose-400">
                                    Acima do órgão (+{formatBRL(Math.abs(m.folgaLanceUnitaria))})
                                  </div>
                                ) : m.temValorOrgao ? (
                                  <div className="text-[10px] text-emerald-700 dark:text-emerald-400">
                                    Folga {formatBRL(m.folgaLanceUnitaria)}
                                  </div>
                                ) : (
                                  <div className="text-[10px] text-muted-foreground">
                                    Piso c/ lucro
                                  </div>
                                )}
                                {m.quantidade > 1 && (
                                  <div className="text-[10px] text-muted-foreground">
                                    {m.quantidade}x = {formatBRL(m.lanceLimite)}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-muted-foreground">—</span>
                            )}
                          </td>

                          {/* Ações da linha */}
                          <td className="px-2 py-2 align-top text-right">
                            <div className="inline-flex items-center gap-0.5">
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-muted-foreground hover:text-foreground"
                                onClick={() => {
                                  setEditandoDetalhesId((curr) =>
                                    curr === oferta.id ? null : oferta.id
                                  );
                                  setErroDetalhes(null);
                                }}
                                title="Editar link, imagem e descrição"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                className="h-7 w-7 text-muted-foreground hover:text-destructive"
                                onClick={() => handleRemoverOferta(oferta.id)}
                                title="Remover linha"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>

        {/* ─────────── Rodapé fixo ─────────── */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 bg-muted/20 px-5 py-3">
          <div className="flex items-center gap-2">
            {cotacaoInicial && onDeleteCotacao && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 gap-1.5 whitespace-nowrap text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  onDeleteCotacao(disputa.id);
                  onOpenChange(false);
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remover cotação
              </Button>
            )}
            {resumo.temOferta && resumo.lanceLimiteUnitario > 0 && (
              <span className="hidden font-mono text-[11px] tabular-nums text-muted-foreground md:inline">
                Piso: {formatBRL(resumo.precoPisoUnitario)}
                {resumo.quantidadeGlobal > 1 ? "/un" : ""} · Lance limite:{" "}
                {formatBRL(resumo.lanceLimiteUnitario)}
                {resumo.quantidadeGlobal > 1
                  ? `/un (${resumo.quantidadeGlobal}x ${formatBRL(resumo.lanceLimite)})`
                  : ""}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onApplyTargetsToDisputa && resumo.temOferta && resumo.lanceAlvoSugerido > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAplicarAlvos}
                className="h-8 gap-1.5 whitespace-nowrap text-xs"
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
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 whitespace-nowrap text-xs"
              onClick={() => onOpenChange(false)}
            >
              Fechar
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 whitespace-nowrap px-4 text-xs font-medium"
              onClick={handleSalvar}
            >
              Salvar cotação
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
