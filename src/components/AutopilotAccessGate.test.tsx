// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import AutopilotAccessGate, {
  limparSessaoAcessoAutopilot,
  obterTokenAcessoAutopilotMemoria,
} from "./AutopilotAccessGate";

describe("AutopilotAccessGate", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    limparSessaoAcessoAutopilot();
    localStorage.clear();
    sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    limparSessaoAcessoAutopilot();
  });

  it("inicia bloqueado e não renderiza o conteúdo protegido", () => {
    render(
      <AutopilotAccessGate>
        {() => <div>Conteúdo Piloto IA</div>}
      </AutopilotAccessGate>
    );

    expect(screen.getByText(/Acesso restrito — Piloto Automático IA/i)).toBeTruthy();
    expect(screen.queryByText("Conteúdo Piloto IA")).toBeNull();
  });

  it("exibe mensagem de erro quando o servidor rejeita a senha (401)", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: "Senha incorreta. Tente novamente." }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      })
    );

    render(
      <AutopilotAccessGate>
        {() => <div>Conteúdo Piloto IA</div>}
      </AutopilotAccessGate>
    );

    fireEvent.change(screen.getByLabelText(/Senha de acesso/i), { target: { value: "0000" } });
    fireEvent.click(screen.getByRole("button", { name: /Desbloquear acesso/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Senha incorreta");
    });
    expect(screen.queryByText("Conteúdo Piloto IA")).toBeNull();
    expect(obterTokenAcessoAutopilotMemoria()).toBeNull();
  });

  it("exibe aviso de limite de tentativas quando o servidor retorna 429", async () => {
    globalThis.fetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: false,
          error: "Muitas tentativas incorretas. Aguarde 5 min e tente novamente.",
        }),
        {
          status: 429,
          headers: { "Content-Type": "application/json" },
        }
      )
    );

    render(
      <AutopilotAccessGate>
        {() => <div>Conteúdo Piloto IA</div>}
      </AutopilotAccessGate>
    );

    fireEvent.change(screen.getByLabelText(/Senha de acesso/i), { target: { value: "9999" } });
    fireEvent.click(screen.getByRole("button", { name: /Desbloquear acesso/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toContain("Muitas tentativas incorretas");
    });
  });

  it("desbloqueia em memória, mantém acesso ao trocar de aba e rebloqueia ao clicar em Bloquear acesso", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === "/api/autopilot/access/verify") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, token: "tok_sessao_teste_abc" }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      if (url === "/api/autopilot/access/logout") {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });
    globalThis.fetch = fetchMock;

    const firstRender = render(
      <AutopilotAccessGate>
        {(onLock) => (
          <div>
            <span>Conteúdo Piloto IA</span>
            <button type="button" onClick={onLock}>
              Bloquear acesso
            </button>
          </div>
        )}
      </AutopilotAccessGate>
    );

    fireEvent.change(screen.getByLabelText(/Senha de acesso/i), { target: { value: "1234" } });
    fireEvent.click(screen.getByRole("button", { name: /Desbloquear acesso/i }));

    await waitFor(() => {
      expect(screen.getByText("Conteúdo Piloto IA")).toBeTruthy();
    });

    // Nunca grava token ou senha no storage do navegador
    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
    expect(obterTokenAcessoAutopilotMemoria()).toBe("tok_sessao_teste_abc");

    // Simula troca de aba interna (desmonta e remonta o componente sem recarregar a página)
    firstRender.unmount();
    render(
      <AutopilotAccessGate>
        {(onLock) => (
          <div>
            <span>Conteúdo Piloto IA</span>
            <button type="button" onClick={onLock}>
              Bloquear acesso
            </button>
          </div>
        )}
      </AutopilotAccessGate>
    );
    expect(screen.getByText("Conteúdo Piloto IA")).toBeTruthy();

    // Clica em Bloquear acesso -> volta imediatamente para a tela de senha e revoga no servidor
    fireEvent.click(screen.getByRole("button", { name: /Bloquear acesso/i }));
    expect(screen.getByText(/Acesso restrito — Piloto Automático IA/i)).toBeTruthy();
    expect(obterTokenAcessoAutopilotMemoria()).toBeNull();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/autopilot/access/logout",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer tok_sessao_teste_abc",
        }),
      })
    );
  });
});
