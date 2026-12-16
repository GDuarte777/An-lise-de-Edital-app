import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AlertCircle, Eye, EyeOff, Loader2, Lock } from "lucide-react";
import { Button } from "./ui/button";
import { Card } from "./ui/card";
import { Input } from "./ui/input";

/**
 * Portão temporário de acesso para testes em produção da aba Piloto Automático IA.
 *
 * O token de sessão fica exclusivamente na memória JS do navegador (nunca em
 * localStorage/sessionStorage): alternar entre abas internas mantém a área
 * liberada, enquanto recarregar a página ou clicar em "Bloquear acesso" volta
 * imediatamente a exigir a senha.
 */
let autopilotAccessTokenMemoria: string | null = null;

export function obterTokenAcessoAutopilotMemoria(): string | null {
  return autopilotAccessTokenMemoria;
}

export function limparSessaoAcessoAutopilot(): void {
  autopilotAccessTokenMemoria = null;
}

interface AutopilotAccessGateProps {
  children: (onLockAccess: () => void) => ReactNode;
}

export default function AutopilotAccessGate({ children }: AutopilotAccessGateProps) {
  const [desbloqueado, setDesbloqueado] = useState<boolean>(() => Boolean(autopilotAccessTokenMemoria));
  const [senha, setSenha] = useState("");
  const [mostrarSenha, setMostrarSenha] = useState(false);
  const [verificando, setVerificando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!desbloqueado) {
      inputRef.current?.focus();
    }
  }, [desbloqueado]);

  const handleBloquear = () => {
    const tokenAtual = autopilotAccessTokenMemoria;
    autopilotAccessTokenMemoria = null;
    setDesbloqueado(false);
    setSenha("");
    setMostrarSenha(false);
    setErro(null);

    if (tokenAtual) {
      void fetch("/api/autopilot/access/logout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenAtual}`,
        },
        body: JSON.stringify({ token: tokenAtual }),
      }).catch(() => {
        // Bloqueio local já foi aplicado imediatamente.
      });
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const limpa = senha.trim();
    if (!limpa) {
      setErro("Informe a senha para continuar.");
      inputRef.current?.focus();
      return;
    }

    setVerificando(true);
    setErro(null);

    try {
      const resp = await fetch("/api/autopilot/access/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senha: limpa }),
      });

      const contentType = resp.headers.get("content-type") || "";
      const data = contentType.includes("application/json")
        ? await resp.json().catch(() => null)
        : null;

      if (resp.ok && data?.ok && typeof data?.token === "string" && data.token.length > 0) {
        autopilotAccessTokenMemoria = data.token;
        setSenha("");
        setMostrarSenha(false);
        setDesbloqueado(true);
        return;
      }

      if (resp.status === 429) {
        setErro(
          data?.error ||
            "Muitas tentativas incorretas. Aguarde alguns minutos e tente novamente."
        );
      } else if (resp.status === 401 || resp.status === 400) {
        setErro(data?.error || "Senha incorreta. Tente novamente.");
      } else {
        setErro(
          data?.error ||
            "Não foi possível validar a senha no servidor. Tente novamente em instantes."
        );
      }
      setSenha("");
      inputRef.current?.focus();
    } catch {
      setErro("Falha de conexão ao validar a senha. Verifique o servidor e tente novamente.");
    } finally {
      setVerificando(false);
    }
  };

  if (desbloqueado) {
    return <>{children(handleBloquear)}</>;
  }

  return (
    <div className="py-12 px-4 flex items-center justify-center">
      <Card className="w-full max-w-md rounded-xl border border-border bg-card p-6 sm:p-7 shadow-none">
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-lg border border-border bg-muted/60 text-foreground flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-foreground tracking-tight">
              Acesso restrito — Piloto Automático IA
            </h3>
            <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
              Área temporariamente protegida para validação em produção. Digite a senha de acesso para continuar.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="autopilot-access-passcode"
              className="block text-xs font-medium text-foreground"
            >
              Senha de acesso
            </label>
            <div className="relative">
              <Input
                ref={inputRef}
                id="autopilot-access-passcode"
                type={mostrarSenha ? "text" : "password"}
                inputMode="numeric"
                autoComplete="off"
                placeholder="Digite a senha"
                value={senha}
                onChange={(e) => {
                  setSenha(e.target.value);
                  if (erro) setErro(null);
                }}
                disabled={verificando}
                className="h-10 pr-10 text-sm tracking-widest"
              />
              <button
                type="button"
                onClick={() => setMostrarSenha((prev) => !prev)}
                aria-label={mostrarSenha ? "Ocultar senha" : "Mostrar senha"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                tabIndex={-1}
              >
                {mostrarSenha ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {erro && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2.5 text-xs text-destructive"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{erro}</span>
            </div>
          )}

          <Button
            type="submit"
            disabled={verificando || !senha.trim()}
            className="w-full h-10 text-sm font-medium gap-2 cursor-pointer whitespace-nowrap"
          >
            {verificando ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Validando acesso...
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                Desbloquear acesso
              </>
            )}
          </Button>
        </form>

        <p className="mt-5 pt-4 border-t border-border/70 text-[11px] text-muted-foreground leading-relaxed">
          As varreduras automáticas agendadas (11:00 e 18:00) continuam operando normalmente em segundo plano enquanto este bloqueio estiver ativo.
        </p>
      </Card>
    </div>
  );
}
