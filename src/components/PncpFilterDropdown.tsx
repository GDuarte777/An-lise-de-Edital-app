import React, { useMemo, useState } from "react";
import { Check, ChevronDown, Loader2, Plus, Search, X } from "lucide-react";
import { Button } from "./ui/button";
import { Badge } from "./ui/badge";
import { Input } from "./ui/input";
import { normalizarTextoBuscaPncp } from "../utils/pncpQuery";
import type { OpcaoFiltroPncp } from "../utils/pncpCatalogs";

export interface PncpFilterDropdownProps {
  id: string;
  label: string;
  placeholder?: string;
  searchPlaceholder?: string;
  allLabel?: string;
  options: OpcaoFiltroPncp[];
  selectedValues: string[];
  onChange: (next: string[]) => void;
  isOpen: boolean;
  onToggleOpen: () => void;
  onApply?: () => void;
  mode?: "multi" | "single";
  searchable?: boolean;
  loading?: boolean;
  emptyText?: string;
  allowCustomEntry?: boolean;
  customEntryLabel?: string;
  maxVisibleWithoutSearch?: number;
  icon?: React.ReactNode;
}

/**
 * Dropdown rolável padronizado para os 18 filtros oficiais do PNCP no Radar Explorar.
 * Suporta rolagem vertical suave (subindo e descendo), pesquisa interna sem acento,
 * multi-seleção ou seleção única e inclusão direta de código/CNPJ/UASG.
 */
export default function PncpFilterDropdown({
  id,
  label,
  placeholder = "Selecione",
  searchPlaceholder = "Filtrar opções...",
  allLabel = "Todos",
  options,
  selectedValues,
  onChange,
  isOpen,
  onToggleOpen,
  onApply,
  mode = "multi",
  searchable = true,
  loading = false,
  emptyText = "Nenhuma opção encontrada",
  allowCustomEntry = false,
  customEntryLabel = "Adicionar filtro",
  maxVisibleWithoutSearch = 250,
  icon,
}: PncpFilterDropdownProps) {
  const [query, setQuery] = useState("");

  const optionsById = useMemo(() => {
    const map = new Map<string, OpcaoFiltroPncp>();
    for (const opt of options) {
      map.set(opt.id, opt);
    }
    return map;
  }, [options]);

  const filteredOptions = useMemo(() => {
    const q = normalizarTextoBuscaPncp(query);
    if (!q) {
      // Mantém itens selecionados sempre visíveis no topo + fatia rolável ampla
      if (options.length <= maxVisibleWithoutSearch) return options;
      const selecionados: OpcaoFiltroPncp[] = [];
      const restantes: OpcaoFiltroPncp[] = [];
      const selSet = new Set(selectedValues);
      for (const opt of options) {
        if (selSet.has(opt.id)) selecionados.push(opt);
        else if (restantes.length < maxVisibleWithoutSearch) restantes.push(opt);
      }
      return [...selecionados, ...restantes];
    }

    const qDigits = query.replace(/\D/g, "");
    const matched: OpcaoFiltroPncp[] = [];
    for (const opt of options) {
      const texto = normalizarTextoBuscaPncp(
        `${opt.nome} ${opt.codigo || ""} ${opt.subtitulo || ""} ${opt.uf || ""}`
      );
      const idDigits = opt.id.replace(/\D/g, "");
      if (texto.includes(q) || (qDigits.length >= 2 && idDigits.includes(qDigits))) {
        matched.push(opt);
        if (matched.length >= 300) break;
      }
    }
    return matched;
  }, [options, query, selectedValues, maxVisibleWithoutSearch]);

  const trimmedQuery = query.trim();
  const canAddCustom =
    allowCustomEntry &&
    trimmedQuery.length >= 2 &&
    !options.some(
      (o) =>
        o.id.toLowerCase() === trimmedQuery.toLowerCase() ||
        normalizarTextoBuscaPncp(o.nome) === normalizarTextoBuscaPncp(trimmedQuery)
    );

  const summaryText = useMemo(() => {
    if (selectedValues.length === 0) return placeholder;
    const labels = selectedValues.map((val) => {
      const opt = optionsById.get(val);
      if (!opt) return val;
      return opt.uf ? `${opt.nome} (${opt.uf})` : opt.nome;
    });
    if (labels.length === 1) return labels[0];
    return `${labels.slice(0, 2).join(", ")}${labels.length > 2 ? ` (+${labels.length - 2})` : ""}`;
  }, [selectedValues, optionsById, placeholder]);

  const handleToggleItem = (itemId: string) => {
    if (mode === "single") {
      if (selectedValues.includes(itemId)) {
        onChange([]);
      } else {
        onChange([itemId]);
      }
      return;
    }
    if (selectedValues.includes(itemId)) {
      onChange(selectedValues.filter((v) => v !== itemId));
    } else {
      onChange([...selectedValues, itemId]);
    }
  };

  const handleAddCustom = () => {
    if (!trimmedQuery) return;
    const digits = trimmedQuery.replace(/\D/g, "");
    const valueToAdd = digits.length === 11 || digits.length === 14 ? digits : trimmedQuery;
    if (!selectedValues.includes(valueToAdd)) {
      onChange(mode === "single" ? [valueToAdd] : [...selectedValues, valueToAdd]);
    }
    setQuery("");
  };

  return (
    <div className="space-y-1.5 relative" data-pncp-dropdown={id}>
      <label
        htmlFor={`pncp-filter-trigger-${id}`}
        className="text-[10px] font-bold text-foreground uppercase tracking-wider flex items-center justify-between gap-2"
      >
        <span className="truncate">{label}</span>
        {selectedValues.length > 0 && (
          <span className="text-[9px] font-semibold text-primary shrink-0">
            {mode === "single" ? "Ativo" : `${selectedValues.length} selec.`}
          </span>
        )}
      </label>

      <Button
        id={`pncp-filter-trigger-${id}`}
        type="button"
        variant="outline"
        aria-expanded={isOpen}
        onClick={onToggleOpen}
        className={`w-full h-9 px-2.5 text-xs justify-between gap-2 font-normal ${
          selectedValues.length > 0 ? "border-primary/50 bg-primary/5" : ""
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="text-primary shrink-0">{icon}</span>}
          <span
            className={`truncate ${
              selectedValues.length > 0 ? "font-semibold text-foreground" : "text-muted-foreground"
            }`}
          >
            {summaryText}
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {selectedValues.length > 0 && mode === "multi" && (
            <Badge className="text-[10px] font-extrabold px-1.5 py-0.5 rounded-full">
              {selectedValues.length}
            </Badge>
          )}
          <ChevronDown
            className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${
              isOpen ? "rotate-180 text-primary" : ""
            }`}
          />
        </div>
      </Button>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full mt-1 bg-popover text-popover-foreground border border-border rounded-xl shadow-xl z-50 p-2.5 space-y-2 animate-in fade-in zoom-in-95 duration-150">
          {searchable && (
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <Input
                type="text"
                placeholder={searchPlaceholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && canAddCustom) {
                    e.preventDefault();
                    handleAddCustom();
                  }
                }}
                className="w-full h-auto bg-muted pl-8 pr-7 py-1.5 text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Limpar busca do filtro"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          {/* Actions Header */}
          <div className="flex items-center justify-between border-b border-border pb-1.5 text-[10px]">
            <button
              type="button"
              onClick={() => onChange([])}
              className={`font-bold transition-colors cursor-pointer ${
                selectedValues.length === 0 ? "text-primary" : "text-muted-foreground hover:text-primary"
              }`}
            >
              ✓ {allLabel}
            </button>
            <div className="flex items-center gap-2">
              {options.length > maxVisibleWithoutSearch && !query && (
                <span className="text-[9px] text-muted-foreground font-mono">
                  {options.length.toLocaleString("pt-BR")} opções
                </span>
              )}
              {selectedValues.length > 0 && (
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-destructive hover:underline font-medium cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>
          </div>

          {/* Scrollable List (sobe e desce) */}
          <div className="max-h-60 overflow-y-auto space-y-1 scrollbar-thin pr-1">
            {loading && options.length === 0 ? (
              <div className="p-4 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-primary" />
                <span>Carregando opções oficiais...</span>
              </div>
            ) : (
              <>
                {canAddCustom && (
                  <button
                    type="button"
                    onClick={handleAddCustom}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between bg-primary/10 hover:bg-primary/20 text-primary font-semibold transition-colors cursor-pointer"
                  >
                    <span className="truncate flex items-center gap-1.5">
                      <Plus className="w-3.5 h-3.5 shrink-0" />
                      {customEntryLabel}: &ldquo;{trimmedQuery}&rdquo;
                    </span>
                  </button>
                )}

                {filteredOptions.length === 0 && !canAddCustom ? (
                  <div className="p-3 text-center text-xs text-muted-foreground">{emptyText}</div>
                ) : (
                  filteredOptions.map((opt) => {
                    const isSelected = selectedValues.includes(opt.id);
                    return (
                      <button
                        type="button"
                        key={opt.id}
                        onClick={() => handleToggleItem(opt.id)}
                        className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                          isSelected
                            ? "bg-primary/10 text-primary font-bold"
                            : "hover:bg-muted text-foreground"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            {opt.codigo && (
                              <span
                                className={`px-1.5 py-0.5 rounded text-[9px] font-mono shrink-0 ${
                                  isSelected
                                    ? "bg-primary text-primary-foreground font-bold"
                                    : "bg-muted text-muted-foreground"
                                }`}
                              >
                                {opt.codigo}
                              </span>
                            )}
                            <span className="truncate">{opt.nome}</span>
                          </div>
                          {opt.subtitulo && (
                            <p className="text-[10px] text-muted-foreground truncate mt-0.5">
                              {opt.subtitulo}
                            </p>
                          )}
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-primary shrink-0" />}
                      </button>
                    );
                  })
                )}
              </>
            )}
          </div>

          <div className="pt-1 border-t border-border flex items-center justify-between gap-2">
            {loading && options.length > 0 ? (
              <span className="text-[9px] text-muted-foreground flex items-center gap-1">
                <Loader2 className="w-3 h-3 animate-spin" />
                Atualizando catálogo...
              </span>
            ) : (
              <span className="text-[9px] text-muted-foreground">
                Role para ver mais opções
              </span>
            )}
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onToggleOpen();
                onApply?.();
              }}
              className="h-auto px-3 py-1 text-[10px] font-bold"
            >
              Concluir
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
