import React from "react";
import {
  AlertCircle,
  BriefcaseBusiness,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ExternalLink,
  FileText,
  Loader2,
  Search,
  ShieldAlert,
  Star,
  Store,
  TrendingDown,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { Button } from "./ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./ui/sheet";
import { extrairNomeCanalDeUrl } from "../utils/autopilotIntelligence";
import type {
  AutopilotConfig,
  AutopilotDisputaResultado,
  AutopilotQuoteOffer,
} from "../utils/radarAutopilot";
import { obterEstiloNotaCapag } from "../utils/capagData";

interface AutopilotOffersDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: AutopilotDisputaResultado | null;
  config: AutopilotConfig;
  pesquisandoMais: boolean;
  avisoPesquisa?: string | null;
  onSelecionarOferta: (item: AutopilotDisputaResultado, ofertaIdx: number) => void;
  onConfirmarParticipacao: (item: AutopilotDisputaResultado) => void;
  onDescartarDisputa: (item: AutopilotDisputaResultado) => void;
  onPesquisarMaisLojas: (item: AutopilotDisputaResultado) => void;
  onAbrirKit?: (item: AutopilotDisputaResultado) => void;
}

function formatarMoeda(valor: number): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatarPct(valor: number): string {
  return `${(Number(valor) || 0).toFixed(1).replace(".", ",")}%`;
}

function iniciaisCanal(nome: string): string {
  const limpo = String(nome || "").trim();
  if (!limpo) return "LO";
  const partes = limpo.split(/\s+/).filter(Boolean);
  if (partes.length >= 2) {
    return `${partes[0][0]}${partes[1][0]}`.toUpperCase();
  }
  return limpo.slice(0, 2).toUpperCase();
}

export default function AutopilotOffersDrawer({
  open,
  onOpenChange,
  item,
  config,
  pesquisandoMais,
  avisoPesquisa,
  onSelecionarOferta,
  onConfirmarParticipacao,
  onDescartarDisputa,
  onPesquisarMaisLojas,
  onAbrirKit,
}: AutopilotOffersDrawerProps) {
  if (!item) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="w-full sm:max-w-2xl p-0" />
      </Sheet>
    );
  }

  const cot = item.cotacao;
  const ofertas: AutopilotQuoteOffer[] = cot?.ofertas || [];
  const idxAtivo = Math.min(
    Math.max(0, item.ofertaSelecionadaIndex ?? 0),
    Math.max(0, ofertas.length - 1)
  );
  const calc = item.calculoFiscal;
  const radar = item.radarArmadilhas;
  const capagEstilo = obterEstiloNotaCapag(item.notaCapag);
  const totalImpostoFrete = calc
    ? Math.round((calc.valorImpostosTotal + calc.valorFreteDespesasTotal) * 100) / 100
    : 0;
  const canaisUnicos = new Set(
    ofertas.map((o) => (o.fonte || "").toLowerCase().trim()).filter(Boolean)
  ).size;
  const ehDescartada = item.revisaoUsuario === "descartada";
  const ehConfirmada = item.revisaoUsuario === "confirmada";
  const termoGoogleShopping = encodeURIComponent(
    (item.objetoCompra || item.objetoBuscado || "").slice(0, 110)
  );
  const urlGoogleShopping = `https://www.google.com/search?tbm=shop&q=${termoGoogleShopping}`;

  const especificacoes = (item.especificacoesEdital || []).filter(Boolean);
  const temDossie = Boolean(
    item.resumoEdital ||
      especificacoes.length > 0 ||
      item.prazoEntrega ||
      item.prazoPagamento ||
      (radar && radar.totalArmadilhas > 0)
  );

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="w-full sm:max-w-2xl p-0 gap-0 flex flex-col bg-background"
      >
        {/* 1. Cabeçalho fixo com identificação e cálculo financeiro ao vivo */}
        <SheetHeader className="px-6 pt-5 pb-4 border-b border-border space-y-3 shrink-0 pr-12">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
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
            <span aria-hidden="true">·</span>
            {ehConfirmada ? (
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                Confirmada por você
              </span>
            ) : ehDescartada ? (
              <span className="font-semibold text-muted-foreground">
                Descartada por você
              </span>
            ) : (
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                Aguardando sua revisão
              </span>
            )}
          </div>

          <div className="space-y-1">
            <SheetTitle className="text-base font-bold text-foreground leading-snug">
              {item.orgao}
              {item.numeroCompra ? (
                <span className="font-normal text-muted-foreground"> — {item.numeroCompra}</span>
              ) : null}
            </SheetTitle>
            <SheetDescription className="text-xs text-muted-foreground leading-relaxed line-clamp-2">
              {item.objetoCompra}
            </SheetDescription>
          </div>

          {/* Faixa financeira em tempo real (recalcula imediatamente ao escolher outro produto) */}
          {calc && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-border/70 tabular-nums">
              <div>
                <p className="text-[11px] text-muted-foreground">
                  Estimado ({item.quantidadeReferencia} {item.unidadeReferencia})
                </p>
                <p className="text-sm font-semibold text-foreground mt-0.5">
                  {formatarMoeda(calc.receitaEstimadaTotal)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">Custo Selecionado</p>
                <p className="text-sm font-semibold text-foreground mt-0.5">
                  {formatarMoeda(cot?.precoUnitarioMedio || 0)}/
                  {item.unidadeReferencia.toLowerCase()}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">
                  Imposto ({formatarPct(calc.aliquotaTotalImpostos)}) + Frete
                </p>
                <p className="text-sm font-semibold text-foreground mt-0.5">
                  {formatarMoeda(totalImpostoFrete)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-muted-foreground">
                  Lucro Líquido (mín. {formatarPct(calc.margemLucroMinimaExigida)})
                </p>
                <p
                  data-testid="drawer-lucro-liquido"
                  className={`text-sm font-bold mt-0.5 flex items-center gap-1 ${
                    calc.atingiuMargemMinima
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive"
                  }`}
                >
                  {calc.atingiuMargemMinima ? (
                    <TrendingUp className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <TrendingDown className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {formatarMoeda(calc.lucroLiquidoTotal)} (
                    {formatarPct(calc.margemLiquidaPercentual)})
                  </span>
                </p>
              </div>
            </div>
          )}
        </SheetHeader>

        {/* 2. Conteúdo rolável: Dossiê do Edital + Lista de Produtos estilo Google */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Dossiê & Requisitos do Edital */}
          {temDossie && (
            <section className="space-y-2.5 pb-5 border-b border-border">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-primary" />
                  Dossiê &amp; Especificações do Edital
                </h4>
                {item.linkPNCP && (
                  <a
                    href={item.linkPNCP}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <span>Ver edital no PNCP</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>

              {item.resumoEdital && (
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {item.resumoEdital}
                </p>
              )}

              {especificacoes.length > 0 && (
                <ul className="space-y-1 text-xs text-foreground list-disc pl-4">
                  {especificacoes.slice(0, 4).map((esp, i) => (
                    <li key={`esp-${i}`} className="leading-snug text-muted-foreground">
                      <span className="text-foreground">{esp}</span>
                    </li>
                  ))}
                </ul>
              )}

              {(item.prazoEntrega || item.prazoPagamento) && (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground pt-1">
                  {item.prazoEntrega && (
                    <span>
                      Entrega: <strong className="text-foreground">{item.prazoEntrega}</strong>
                    </span>
                  )}
                  {item.prazoPagamento && (
                    <span>
                      Pagamento: <strong className="text-foreground">{item.prazoPagamento}</strong>
                    </span>
                  )}
                </div>
              )}

              {radar && radar.totalArmadilhas > 0 && (
                <div className="pt-1 space-y-1">
                  {radar.armadilhas.slice(0, 3).map((arm, idx) => (
                    <p
                      key={`drawer-arm-${idx}`}
                      className={`text-xs flex items-start gap-1.5 ${
                        arm.severidade === "alta"
                          ? "text-destructive"
                          : "text-amber-700 dark:text-amber-400"
                      }`}
                    >
                      <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        <strong>{arm.titulo}:</strong> {arm.descricao}
                      </span>
                    </p>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Lista comparativa multi-marketplaces no estilo Google Shopping */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-bold text-foreground">
                  Opções encontradas nos Marketplaces
                </h4>
                <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                  {ofertas.length > 0
                    ? `${ofertas.length} ${ofertas.length === 1 ? "opção 100% compatível" : "opções 100% compatíveis"} em ${Math.max(1, canaisUnicos)} ${canaisUnicos === 1 ? "canal" : "canais"} · Ordenadas do menor preço para o maior.`
                    : "Nenhuma oferta 100% compatível com o edital encontrada ainda para este item."}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pesquisandoMais}
                  onClick={() => onPesquisarMaisLojas(item)}
                  className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer"
                >
                  {pesquisandoMais ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Search className="w-3.5 h-3.5" />
                  )}
                  <span>{pesquisandoMais ? "Pesquisando..." : "Pesquisar mais lojas"}</span>
                </Button>

                <a
                  href={urlGoogleShopping}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors px-1.5"
                >
                  <span>Google Shopping</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>

            {avisoPesquisa && (
              <p className="text-xs text-muted-foreground bg-muted/40 border border-border rounded-lg px-3 py-2">
                {avisoPesquisa}
              </p>
            )}

            {ofertas.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-6 text-center space-y-2.5">
                <AlertCircle className="w-6 h-6 mx-auto text-amber-600 dark:text-amber-400" />
                <p className="text-xs font-semibold text-foreground">
                  Faltou fonte real de preço para esta disputa
                </p>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  {item.motivoDecisao}
                </p>
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={pesquisandoMais}
                    onClick={() => onPesquisarMaisLojas(item)}
                    className="h-8 px-3 text-xs gap-1.5 cursor-pointer"
                  >
                    {pesquisandoMais ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    Pesquisar lojas na Web agora
                  </Button>
                </div>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {ofertas.map((of, idx) => {
                  const selecionada = idx === idxAtivo;
                  const canalNome = of.url
                    ? extrairNomeCanalDeUrl(of.url, of.fonte)
                    : of.fonte;
                  const atendeTotal = of.atendeEspecificacaoEdital !== "parcial";
                  const destaques =
                    of.destaquesTecnicos && of.destaquesTecnicos.length > 0
                      ? of.destaquesTecnicos
                      : [
                          {
                            rotulo: "Referência",
                            texto: `Anúncio encontrado em ${canalNome}. Clique no título para conferir a ficha técnica completa.`,
                          },
                        ];

                  const tipoObj = cot?.tipoObjeto || "produto";
                  const ehTabelaPropria =
                    cot?.origemPesquisa === "tabela_propria" ||
                    canalNome.toLowerCase().includes("tabela própria");
                  const descAtacado =
                    !ehTabelaPropria && tipoObj === "produto"
                      ? Math.max(0, Number(config.descontoAtacadoPercentual) || 0)
                      : 0;
                  const custoUnitComAtacado =
                    descAtacado > 0
                      ? Math.round(of.precoUnitario * (1 - descAtacado / 100) * 100) / 100
                      : of.precoUnitario;

                  return (
                    <div
                      key={of.id || `${item.id}-drawer-of-${idx}`}
                      className={`py-4 first:pt-1 transition-colors ${
                        selecionada ? "bg-muted/25 -mx-3 px-3 rounded-lg" : ""
                      }`}
                    >
                      <div className="flex items-start gap-3.5">
                        {/* Bloco visual limpo do canal (sem URLs de imagem externas quebradas) */}
                        <div
                          aria-hidden="true"
                          className={`w-12 h-12 rounded-lg border shrink-0 flex flex-col items-center justify-center text-xs font-bold tracking-tight ${
                            selecionada
                              ? "border-primary/40 bg-primary/10 text-primary"
                              : "border-border bg-muted/40 text-muted-foreground"
                          }`}
                        >
                          <Store className="w-3.5 h-3.5 mb-0.5 opacity-80" />
                          <span className="text-[10px] leading-none">
                            {iniciaisCanal(canalNome)}
                          </span>
                        </div>

                        <div className="min-w-0 flex-1 space-y-2">
                          {/* Linha 1: Título clicável estilo Google + botão de seleção */}
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              {of.url ? (
                                <a
                                  href={of.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-sm font-semibold text-foreground underline decoration-muted-foreground/50 underline-offset-4 hover:text-primary hover:decoration-primary transition-colors inline-flex items-start gap-1.5 leading-snug"
                                >
                                  <span>{of.titulo}</span>
                                  <ExternalLink className="w-3.5 h-3.5 shrink-0 mt-0.5 text-muted-foreground" />
                                </a>
                              ) : (
                                <p className="text-sm font-semibold text-foreground leading-snug">
                                  {of.titulo}
                                </p>
                              )}

                              {/* Linha 2: Preço em destaque + parcelamento + loja + avaliação */}
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 mt-1 tabular-nums">
                                <span className="text-sm font-bold text-foreground">
                                  {formatarMoeda(of.precoUnitario)}
                                </span>
                                {of.parcelamento && (
                                  <span className="text-xs text-muted-foreground">
                                    {of.parcelamento}
                                  </span>
                                )}
                                {descAtacado > 0 && (
                                  <span className="text-[11px] text-muted-foreground">
                                    (c/ -{descAtacado}% atacado: {formatarMoeda(custoUnitComAtacado)})
                                  </span>
                                )}
                              </div>

                              {/* Linha 3: Nome do canal + avaliação + menor preço + aderência */}
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5 text-xs text-muted-foreground">
                                <span className="font-medium text-foreground">
                                  {of.lojasExtras || canalNome}
                                </span>
                                {typeof of.avaliacao === "number" && of.avaliacao > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="inline-flex items-center gap-0.5 tabular-nums">
                                      <span className="text-foreground font-medium">
                                        {of.avaliacao.toFixed(1)}
                                      </span>
                                      <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                      {of.totalAvaliacoes ? (
                                        <span>({of.totalAvaliacoes})</span>
                                      ) : null}
                                    </span>
                                  </>
                                )}
                                {idx === 0 && ofertas.length > 1 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                                      Menor preço
                                    </span>
                                  </>
                                )}
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    atendeTotal
                                      ? "font-medium text-emerald-700 dark:text-emerald-400"
                                      : "font-medium text-amber-700 dark:text-amber-400"
                                  }
                                >
                                  {atendeTotal
                                    ? "Atende 100% ao edital"
                                    : "Verificar especificação"}
                                </span>
                              </div>
                            </div>

                            <Button
                              type="button"
                              size="sm"
                              variant={selecionada ? "default" : "outline"}
                              onClick={() => onSelecionarOferta(item, idx)}
                              className="h-7 px-2.5 text-xs font-medium gap-1 shrink-0 cursor-pointer whitespace-nowrap"
                            >
                              {selecionada ? (
                                <>
                                  <Check className="w-3.5 h-3.5" />
                                  Selecionado
                                </>
                              ) : (
                                "Usar este produto"
                              )}
                            </Button>
                          </div>

                          {/* Linha 4: Tópicos técnicos no estilo Google (Configuração + Aderência ao Edital) */}
                          <ul className="space-y-1 pt-0.5 text-xs text-muted-foreground list-disc pl-4">
                            {destaques.slice(0, 3).map((d, dIdx) => (
                              <li key={`dt-${idx}-${dIdx}`} className="leading-relaxed">
                                <strong className="text-foreground font-semibold">
                                  {d.rotulo}:
                                </strong>{" "}
                                {d.texto}
                              </li>
                            ))}
                          </ul>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* 3. Rodapé fixo de decisão final do usuário */}
        <div className="px-6 py-4 border-t border-border bg-card shrink-0 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">
              {ehConfirmada
                ? "Disputa confirmada e sincronizada no Calendário com o produto selecionado."
                : ehDescartada
                ? "Disputa descartada por você (removida do Calendário)."
                : item.agendadaNoCalendario
                ? "Agendada automaticamente no Calendário — revise os produtos acima e confirme ou descarte."
                : "Revise os produtos acima e decida se vale a pena participar desta disputa."}
            </span>
            {onAbrirKit && (item.kitPrePreparado || calc) && (
              <button
                type="button"
                onClick={() => onAbrirKit(item)}
                className="inline-flex items-center gap-1 font-medium text-primary hover:underline cursor-pointer"
              >
                <BriefcaseBusiness className="w-3.5 h-3.5" />
                <span>Abrir Kit Pré-Preparado</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onDescartarDisputa(item)}
              className="h-9 px-3.5 text-xs font-semibold gap-1.5 text-destructive hover:text-destructive hover:bg-destructive/10 border-destructive/30 cursor-pointer"
            >
              <XCircle className="w-4 h-4" />
              {item.agendadaNoCalendario
                ? "Não vale a pena — Remover do Calendário"
                : "Não vale a pena — Descartar"}
            </Button>

            <Button
              type="button"
              size="sm"
              onClick={() => onConfirmarParticipacao(item)}
              className="h-9 px-4 text-xs font-semibold gap-1.5 bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
            >
              {item.agendadaNoCalendario ? (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  Vale a pena — Confirmar Disputa
                </>
              ) : (
                <>
                  <CalendarCheck2 className="w-4 h-4" />
                  Vale a pena — Agendar no Calendário
                </>
              )}
            </Button>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
}
