import { useEffect, useState } from "react";
import {
  AlertTriangle,
  BriefcaseBusiness,
  Check,
  CheckSquare,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Scale,
  ShieldAlert,
  TrendingUp,
} from "lucide-react";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  type KitPrePreparadoDisputa,
  atualizarItemChecklistKit,
  exportarPropostaKitPdf,
} from "../utils/autopilotIntelligence";

interface AutopilotKitModalProps {
  kit: KitPrePreparadoDisputa | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onKitUpdated?: (kit: KitPrePreparadoDisputa) => void;
}

function formatBRL(valor?: number | null): string {
  return (Number(valor) || 0).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });
}

function formatPct(valor?: number | null): string {
  return `${(Number(valor) || 0).toFixed(1).replace(".", ",")}%`;
}

export default function AutopilotKitModal({
  kit,
  open,
  onOpenChange,
  onKitUpdated,
}: AutopilotKitModalProps) {
  const [abaAtiva, setAbaAtiva] = useState<"checklist" | "lances" | "proposta">("checklist");
  const [kitLocal, setKitLocal] = useState<KitPrePreparadoDisputa | null>(kit);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    setKitLocal(kit);
    if (open) {
      setAbaAtiva("checklist");
      setCopiado(false);
    }
  }, [kit, open]);

  if (!kitLocal) return null;

  const totalChecklist = kitLocal.checklistHabilitacao.length;
  const concluidos = kitLocal.checklistHabilitacao.filter((c) => c.concluido).length;
  const progressoPct = totalChecklist > 0 ? Math.round((concluidos / totalChecklist) * 100) : 0;
  const est = kitLocal.estrategiaLances;

  const handleToggleItem = (itemId: string, proximo: boolean) => {
    const atualizado = atualizarItemChecklistKit(kitLocal.disputaId, itemId, proximo) || {
      ...kitLocal,
      checklistHabilitacao: kitLocal.checklistHabilitacao.map((it) =>
        it.id === itemId ? { ...it, concluido: proximo } : it
      ),
    };
    setKitLocal(atualizado);
    onKitUpdated?.(atualizado);
  };

  const handleCopiarProposta = async () => {
    try {
      await navigator.clipboard.writeText(kitLocal.rascunhoPropostaTexto);
      setCopiado(true);
      window.setTimeout(() => setCopiado(false), 2000);
    } catch {
      // fallback silencioso
    }
  };

  const handleBaixarPdf = () => {
    exportarPropostaKitPdf(kitLocal);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] w-full max-w-[calc(100vw-1.5rem)] overflow-y-auto p-4 sm:max-w-3xl sm:p-6">
        <DialogHeader className="space-y-1.5 pr-6">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="flex items-center gap-2 text-base font-bold text-foreground">
              <BriefcaseBusiness className="h-4.5 w-4.5 shrink-0 text-primary" />
              <span>Kit Pré-Preparado IA</span>
            </DialogTitle>
            {kitLocal.nivelRiscoArmadilhas !== "baixo" && (
              <span
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                  kitLocal.nivelRiscoArmadilhas === "alto"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300"
                }`}
              >
                <ShieldAlert className="h-3 w-3 shrink-0" />
                {kitLocal.nivelRiscoArmadilhas === "alto"
                  ? "Alerta de Risco Alto"
                  : "Atenção no Edital"}
              </span>
            )}
          </div>
          <DialogDescription className="text-xs leading-relaxed text-muted-foreground">
            <span className="font-semibold text-foreground">{kitLocal.orgao}</span>
            {kitLocal.municipioUf ? ` · ${kitLocal.municipioUf}` : ""}
            {kitLocal.numeroCompra ? ` · ${kitLocal.numeroCompra}` : ""}
            {kitLocal.dataHoraDisputa ? ` · Sessão: ${kitLocal.dataHoraDisputa}` : ""}
          </DialogDescription>
        </DialogHeader>

        {/* Navegação interna limpa (3 abas funcionais) */}
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-muted/60 p-1">
          <button
            type="button"
            onClick={() => setAbaAtiva("checklist")}
            className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              abaAtiva === "checklist"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <CheckSquare className="h-3.5 w-3.5 shrink-0" />
            <span>Checklist ({concluidos}/{totalChecklist})</span>
          </button>
          <button
            type="button"
            onClick={() => setAbaAtiva("lances")}
            className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              abaAtiva === "lances"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Scale className="h-3.5 w-3.5 shrink-0" />
            <span>Estratégia & Piso</span>
          </button>
          <button
            type="button"
            onClick={() => setAbaAtiva("proposta")}
            className={`inline-flex flex-1 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
              abaAtiva === "proposta"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <FileText className="h-3.5 w-3.5 shrink-0" />
            <span>Rascunho de Proposta</span>
          </button>
        </div>

        {/* ABA 1: CHECKLIST INTERATIVO DE HABILITAÇÃO */}
        {abaAtiva === "checklist" && (
          <div className="space-y-4">
            <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-foreground">
                  Progresso de Documentação para Habilitação
                </span>
                <span className="font-mono font-semibold tabular-nums text-primary">
                  {progressoPct}% ({concluidos} de {totalChecklist})
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all duration-200"
                  style={{ width: `${progressoPct}%` }}
                />
              </div>
            </div>

            {kitLocal.armadilhas.length > 0 && (
              <div className="space-y-2 rounded-lg border border-amber-500/35 bg-amber-500/[0.06] p-3">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Pontos de Risco Detectados pelo Radar de Armadilhas
                </p>
                <ul className="space-y-1.5 text-xs text-foreground">
                  {kitLocal.armadilhas.map((arm, idx) => (
                    <li key={`${arm.tipo}-${idx}`} className="flex items-start gap-2">
                      <span
                        className={`mt-0.5 shrink-0 text-[10px] font-bold uppercase ${
                          arm.severidade === "alta"
                            ? "text-destructive"
                            : "text-amber-700 dark:text-amber-300"
                        }`}
                      >
                        [{arm.severidade === "alta" ? "ALTO" : "MÉDIO"}]
                      </span>
                      <span>
                        <strong className="font-semibold">{arm.titulo}:</strong>{" "}
                        <span className="text-muted-foreground">{arm.descricao}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="divide-y divide-border rounded-lg border border-border">
              {kitLocal.checklistHabilitacao.map((item) => (
                <label
                  key={item.id}
                  className="flex cursor-pointer items-start gap-3 p-3 transition-colors hover:bg-muted/40"
                >
                  <Checkbox
                    checked={item.concluido}
                    onCheckedChange={(checked) => handleToggleItem(item.id, Boolean(checked))}
                    className="mt-0.5"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p
                      className={`text-xs font-medium leading-snug ${
                        item.concluido
                          ? "text-muted-foreground line-through"
                          : "text-foreground"
                      }`}
                    >
                      {item.titulo}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {item.origem === "edital" ? "Exigência específica do edital" : "Documentação padrão Lei 14.133"}
                      {" · "}
                      {item.obrigatorio ? "Obrigatório" : "Opcional"}
                    </p>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* ABA 2: ESTRATÉGIA DE LANCES E PISO INEGOCIÁVEL */}
        {abaAtiva === "lances" && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-destructive/35 bg-destructive/[0.05] p-3.5">
                <p className="text-[11px] font-semibold text-destructive">
                  Lance Piso Inegociável (Nunca baixar deste valor)
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
                  {formatBRL(est.lancePisoTotal)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Cobre custo + impostos + frete garantindo exatamente{" "}
                  <strong className="text-foreground">{formatPct(est.margemMinimaExigidaPct)}</strong>{" "}
                  de lucro líquido mínimo.
                </p>
              </div>

              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/[0.06] p-3.5">
                <p className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                  <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                  Lance Alvo Sugerido (Proposta Inicial)
                </p>
                <p className="mt-1 font-mono text-xl font-bold tabular-nums text-foreground">
                  {formatBRL(est.lanceAlvoSugeridoTotal)}
                </p>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Referência do órgão: {formatBRL(est.valorEstimadoTotal)} · Margem no estimado:{" "}
                  <strong className="text-foreground">{formatPct(est.margemNoEstimadoPct)}</strong>
                </p>
              </div>
            </div>

            <div className="overflow-hidden rounded-lg border border-border">
              <div className="grid grid-cols-2 divide-x divide-y divide-border text-xs sm:grid-cols-4 sm:divide-y-0">
                <div className="p-3">
                  <p className="text-[11px] text-muted-foreground">Custo Produtos</p>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-foreground">
                    {formatBRL(est.custoProdutosTotal)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] text-muted-foreground">
                    Impostos ({formatPct(est.aliquotaImpostosPct)})
                  </p>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-foreground">
                    {formatBRL(est.valorImpostosTotal)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] text-muted-foreground">Frete & Logística</p>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-foreground">
                    {formatBRL(est.valorFreteLogisticaTotal)}
                  </p>
                </div>
                <div className="p-3">
                  <p className="text-[11px] text-muted-foreground">Lucro no Estimado</p>
                  <p className="mt-0.5 font-mono font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                    {formatBRL(est.lucroNoEstimadoTotal)}
                  </p>
                </div>
              </div>
              <div className="border-t border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
                {est.resumoFiscal} · {est.resumoFrete}
              </div>
            </div>

            {est.alertaCompetitividade && (
              <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-foreground">
                <span className="font-semibold">Histórico de competitividade: </span>
                <span className="text-muted-foreground">{est.alertaCompetitividade}</span>
              </div>
            )}

            {kitLocal.itensCotados.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-foreground">
                  Itens Cotados do Termo de Referência ({kitLocal.itensCotados.length})
                </p>
                <div className="overflow-x-auto rounded-lg border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-border bg-muted/40 text-[11px] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Item / Descrição</th>
                        <th className="px-3 py-2 text-right font-semibold">Qtd</th>
                        <th className="px-3 py-2 text-right font-semibold">Custo Unit.</th>
                        <th className="px-3 py-2 text-right font-semibold">Est. Total</th>
                        <th className="px-3 py-2 font-semibold">Origem</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {kitLocal.itensCotados.map((it, idx) => (
                        <tr key={`${it.numeroItem ?? idx}-${idx}`}>
                          <td className="max-w-[240px] truncate px-3 py-2 text-foreground" title={it.descricao}>
                            {it.numeroItem ? `#${it.numeroItem} ` : ""}
                            {it.descricao}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">
                            {it.quantidade} {it.unidade}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                            {formatBRL(it.custoUnitario)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-foreground">
                            {formatBRL(it.valorTotalEstimado)}
                          </td>
                          <td className="px-3 py-2 text-[11px] text-muted-foreground">
                            {it.origemCusto === "tabela_propria"
                              ? `Tabela Própria (${it.fornecedorReferencia})`
                              : it.fornecedorReferencia}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ABA 3: RASCUNHO DE PROPOSTA COMERCIAL */}
        {abaAtiva === "proposta" && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                Preenchido automaticamente com dados da sua empresa, órgão, itens e valores-alvo. A linha interna de piso é removida ao exportar o PDF.
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopiarProposta}
                  className="h-8 gap-1.5 text-xs"
                >
                  {copiado ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                  <span>{copiado ? "Copiado!" : "Copiar Proposta"}</span>
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleBaixarPdf}
                  className="h-8 gap-1.5 text-xs"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Baixar PDF</span>
                </Button>
              </div>
            </div>

            <pre className="max-h-[380px] overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-muted/35 p-3.5 font-mono text-[11px] leading-relaxed text-foreground">
              {kitLocal.rascunhoPropostaTexto}
            </pre>
          </div>
        )}

        {kitLocal.linkPNCP && (
          <div className="flex items-center justify-between border-t border-border pt-3 text-xs">
            <a
              href={kitLocal.linkPNCP}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 font-medium text-primary hover:underline"
            >
              <span>Abrir edital oficial no PNCP</span>
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
              Fechar
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
