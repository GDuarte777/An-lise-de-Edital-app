import { type ChangeEvent, useMemo, useRef, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  Loader2,
  Plus,
  Trash2,
  Upload,
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import {
  type ItemFornecedorCatalogo,
  gerarModeloCsvFornecedores,
  parsePlanilhaFornecedoresArquivo,
} from "../utils/autopilotIntelligence";

interface AutopilotSuppliersModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  catalogo: ItemFornecedorCatalogo[];
  descontoAtacadoPercentual: number;
  onAdicionarItem: (item: ItemFornecedorCatalogo) => void;
  onImportarItens: (itens: ItemFornecedorCatalogo[]) => void;
  onRemoverItem: (id: string) => void;
}

function formatarMoeda(valor?: number | null): string {
  const num = Number(valor) || 0;
  return num.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

export default function AutopilotSuppliersModal({
  open,
  onOpenChange,
  catalogo,
  descontoAtacadoPercentual,
  onAdicionarItem,
  onImportarItens,
  onRemoverItem,
}: AutopilotSuppliersModalProps) {
  const [fornProduto, setFornProduto] = useState("");
  const [fornCusto, setFornCusto] = useState("");
  const [fornNome, setFornNome] = useState("");
  const [fornUnidade, setFornUnidade] = useState("UN");
  const [fornBusca, setFornBusca] = useState("");
  const [fornStatusMsg, setFornStatusMsg] = useState<string | null>(null);
  const [importandoPlanilha, setImportandoPlanilha] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const catalogoFiltrado = useMemo(() => {
    const q = fornBusca.trim().toLowerCase();
    if (!q) return catalogo;
    return catalogo.filter(
      (it) =>
        it.produto.toLowerCase().includes(q) ||
        it.fornecedor.toLowerCase().includes(q)
    );
  }, [catalogo, fornBusca]);

  const handleAdicionarFornecedorManual = () => {
    const prod = fornProduto.trim();
    const custoNum = Number(fornCusto.replace(/[^\d.,]/g, "").replace(",", "."));
    if (!prod || !Number.isFinite(custoNum) || custoNum <= 0) {
      setFornStatusMsg("Informe o nome do produto e um custo unitário válido.");
      return;
    }

    const novo: ItemFornecedorCatalogo = {
      id: `forn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      produto: prod,
      custoUnitario: Math.round(custoNum * 100) / 100,
      fornecedor: fornNome.trim() || "Fornecedor Próprio",
      unidade: fornUnidade.trim().toUpperCase() || "UN",
      atualizadoEm: new Date().toISOString(),
    };

    onAdicionarItem(novo);
    setFornProduto("");
    setFornCusto("");
    setFornNome("");
    setFornUnidade("UN");
    setFornStatusMsg(`"${prod}" adicionado ao catálogo próprio.`);
  };

  const handleImportarPlanilha = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImportandoPlanilha(true);
    setFornStatusMsg(null);
    try {
      const importados = await parsePlanilhaFornecedoresArquivo(file);
      if (importados.length === 0) {
        setFornStatusMsg(
          "Nenhum item válido encontrado. Use colunas: produto, custo, fornecedor, unidade."
        );
        return;
      }
      onImportarItens(importados);
      setFornStatusMsg(
        `${importados.length} ${importados.length === 1 ? "item importado" : "itens importados"} da planilha.`
      );
    } catch (err: any) {
      setFornStatusMsg(err?.message || "Erro ao ler planilha de fornecedores.");
    } finally {
      setImportandoPlanilha(false);
    }
  };

  const handleBaixarModeloCsv = () => {
    const csv = gerarModeloCsvFornecedores();
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "modelo_fornecedores_atacado.csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[85vh] flex flex-col gap-5 p-6">
        <DialogHeader className="border-b border-border pb-4 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-3 pr-6">
            <div className="flex items-center gap-2.5">
              <FileSpreadsheet className="w-4 h-4 text-primary shrink-0" />
              <DialogTitle className="text-base font-semibold">
                Catálogo de Fornecedores ({catalogo.length})
              </DialogTitle>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.txt"
                onChange={handleImportarPlanilha}
                className="hidden"
                aria-label="Importar planilha CSV ou Excel de fornecedores"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={importandoPlanilha}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {importandoPlanilha ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Importar CSV / Excel
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={handleBaixarModeloCsv}
                className="h-8 px-2.5 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Modelo CSV
              </Button>
            </div>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            Cadastre sua tabela de atacado ou distribuidores. A IA consulta seu catálogo próprio antes de cotar nos marketplaces.
          </DialogDescription>
        </DialogHeader>

        {/* Cadastro manual rápido */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
          <div className="sm:col-span-4 space-y-1">
            <label className="text-xs font-medium text-foreground">Produto / Modelo</label>
            <Input
              value={fornProduto}
              onChange={(e) => setFornProduto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAdicionarFornecedorManual();
                }
              }}
              placeholder="Ex.: Notebook i5 16GB 512GB"
              className="h-9 text-xs"
              aria-label="Produto do fornecedor"
            />
          </div>
          <div className="sm:col-span-2 space-y-1">
            <label className="text-xs font-medium text-foreground">Custo Unit. (R$)</label>
            <Input
              value={fornCusto}
              onChange={(e) => setFornCusto(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAdicionarFornecedorManual();
                }
              }}
              placeholder="2450,00"
              className="h-9 text-xs tabular-nums"
              aria-label="Custo unitário do fornecedor"
            />
          </div>
          <div className="sm:col-span-3 space-y-1">
            <label className="text-xs font-medium text-foreground">Fornecedor</label>
            <Input
              value={fornNome}
              onChange={(e) => setFornNome(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAdicionarFornecedorManual();
                }
              }}
              placeholder="Ex.: Aldo / Ingram"
              className="h-9 text-xs"
              aria-label="Nome do fornecedor"
            />
          </div>
          <div className="sm:col-span-1 space-y-1">
            <label className="text-xs font-medium text-foreground">Unid.</label>
            <Input
              value={fornUnidade}
              onChange={(e) => setFornUnidade(e.target.value)}
              placeholder="UN"
              className="h-9 text-xs uppercase"
              aria-label="Unidade do fornecedor"
            />
          </div>
          <div className="sm:col-span-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleAdicionarFornecedorManual}
              className="w-full h-9 text-xs font-semibold gap-1 cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Adicionar Fornecedor
            </Button>
          </div>
        </div>

        {fornStatusMsg && (
          <p className="text-xs text-primary font-medium">{fornStatusMsg}</p>
        )}

        {/* Tabela de itens cadastrados */}
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {catalogo.length > 0 ? (
            <>
              {catalogo.length > 5 && (
                <Input
                  value={fornBusca}
                  onChange={(e) => setFornBusca(e.target.value)}
                  placeholder="Filtrar produto ou fornecedor..."
                  className="h-8 text-xs max-w-xs"
                />
              )}
              <div className="rounded-lg border border-border overflow-hidden flex-1 min-h-0">
                <div className="max-h-72 overflow-y-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-muted/40 border-b border-border text-[11px] text-muted-foreground sticky top-0">
                      <tr>
                        <th className="text-left px-3.5 py-2.5 font-medium">Produto</th>
                        <th className="text-left px-3.5 py-2.5 font-medium">Fornecedor</th>
                        <th className="text-left px-3.5 py-2.5 font-medium">Unid.</th>
                        <th className="text-right px-3.5 py-2.5 font-medium">Custo Unit.</th>
                        <th className="w-10 px-2 py-2.5" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {catalogoFiltrado.map((it) => (
                        <tr key={it.id} className="hover:bg-muted/20">
                          <td className="px-3.5 py-2.5 font-medium text-foreground">{it.produto}</td>
                          <td className="px-3.5 py-2.5 text-muted-foreground">{it.fornecedor}</td>
                          <td className="px-3.5 py-2.5 font-mono text-[11px] text-muted-foreground">
                            {it.unidade}
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono font-semibold tabular-nums text-foreground">
                            {formatarMoeda(it.custoUnitario)}
                          </td>
                          <td className="px-2 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => onRemoverItem(it.id)}
                              aria-label={`Remover fornecedor ${it.produto}`}
                              className="text-muted-foreground hover:text-destructive transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-xs text-muted-foreground leading-relaxed">
              Nenhum produto cadastrado na tabela própria ainda. Enquanto vazio, a IA usa cotações dos marketplaces com desconto atacado padrão de{" "}
              <strong className="text-foreground">{descontoAtacadoPercentual}%</strong>.
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
