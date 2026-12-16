import {
  BellRing,
  History,
  Loader2,
  Play,
  RefreshCw,
  Server,
} from "lucide-react";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import type { ServerAutopilotStatusResponse } from "../utils/radarAutopilot";

interface AutopilotServerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  serverStatus: ServerAutopilotStatusResponse | null;
  carregandoServidor: boolean;
  rodandoNoServidor: boolean;
  onAtualizar: () => void;
  onRodarNoServidorAgora: () => void;
  onMarcarNotificacoesLidas: () => void;
}

function labelOrigemHistorico(origem: string): string {
  if (origem === "servidor_agendado") return "Servidor 24h (11h/18h)";
  if (origem === "servidor_manual") return "Servidor Manual";
  return "Navegador";
}

export default function AutopilotServerModal({
  open,
  onOpenChange,
  serverStatus,
  carregandoServidor,
  rodandoNoServidor,
  onAtualizar,
  onRodarNoServidorAgora,
  onMarcarNotificacoesLidas,
}: AutopilotServerModalProps) {
  const notificacoesNaoLidas = serverStatus?.notificacoesNaoLidas || [];
  const historicoServidor = serverStatus?.historicoExecucoes || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[85vh] flex flex-col gap-5 p-6">
        <DialogHeader className="border-b border-border pb-4 space-y-1.5">
          <div className="flex items-center gap-2.5 pr-6">
            <Server className="w-4 h-4 text-primary shrink-0" />
            <DialogTitle className="text-base font-semibold">
              Servidor 24h e Histórico de Execuções
            </DialogTitle>
          </div>
          <DialogDescription className="text-xs text-muted-foreground">
            {serverStatus?.ativoNoServidor
              ? "Agendador autônomo sincronizado no servidor para 11:00 e 18:00 BRT todos os dias."
              : "Sincronizado com o servidor · mantenha a rotina diária ativa para varreduras automáticas às 11:00 e 18:00."}
          </DialogDescription>
        </DialogHeader>

        {/* Notificações não lidas de execuções em segundo plano */}
        {notificacoesNaoLidas.length > 0 && (
          <div className="rounded-lg border border-primary/30 bg-primary/[0.05] px-4 py-3 flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <BellRing className="w-4 h-4 text-primary shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <p className="font-semibold text-foreground">
                  {notificacoesNaoLidas.length}{" "}
                  {notificacoesNaoLidas.length === 1
                    ? "nova execução em segundo plano"
                    : "novas execuções em segundo plano"}
                </p>
                <p className="text-muted-foreground leading-relaxed">
                  {notificacoesNaoLidas[0].titulo} — {notificacoesNaoLidas[0].mensagem}
                </p>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              onClick={onMarcarNotificacoesLidas}
              className="h-8 px-3 text-xs font-medium cursor-pointer shrink-0"
            >
              Marcar como lido
            </Button>
          </div>
        )}

        {/* Faixa de comando do servidor */}
        <div className="flex flex-wrap items-center justify-between gap-3 py-3 border-y border-border/70">
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-foreground">Execução Autônoma (11:00 e 18:00 BRT)</p>
            <p className="text-muted-foreground tabular-nums">
              {serverStatus?.ultimaExecucaoServidorEm
                ? `Última execução: ${new Date(serverStatus.ultimaExecucaoServidorEm).toLocaleString("pt-BR")}`
                : "Nenhuma execução em segundo plano registrada ainda."}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={carregandoServidor}
              onClick={onAtualizar}
              className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${carregandoServidor ? "animate-spin" : ""}`} />
              Atualizar
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={rodandoNoServidor}
              onClick={onRodarNoServidorAgora}
              className="h-8 px-3 text-xs font-medium gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {rodandoNoServidor ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              Rodar no Servidor Agora
            </Button>
          </div>
        </div>

        {/* Lista do histórico */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {historicoServidor.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-5 py-8 text-center text-xs text-muted-foreground space-y-1.5">
              <History className="w-5 h-5 mx-auto opacity-50" />
              <p className="font-medium text-foreground">Sem histórico de execuções ainda</p>
              <p>
                Assim que o Piloto Automático rodar às 11:00, 18:00 ou manualmente, o resumo aparecerá aqui.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-border rounded-lg border border-border overflow-hidden">
              {historicoServidor.slice(0, 15).map((entry) => (
                <div
                  key={entry.id}
                  className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-muted/20"
                >
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-foreground tabular-nums">
                        {new Date(entry.executadoEm).toLocaleString("pt-BR")}
                      </span>
                      <span aria-hidden="true" className="text-muted-foreground">·</span>
                      <span className="text-muted-foreground">
                        {labelOrigemHistorico(entry.origem)}
                      </span>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">{entry.resumo}</p>
                  </div>
                  <div className="flex items-center gap-3 text-xs tabular-nums shrink-0">
                    <span className="text-muted-foreground">
                      Analisadas: <strong className="text-foreground">{entry.processadas}</strong>
                    </span>
                    <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                      Agendadas: {entry.aprovadas}
                    </span>
                    {entry.descartadasNegativas > 0 && (
                      <span className="text-muted-foreground">
                        Excluídas: {entry.descartadasNegativas}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
