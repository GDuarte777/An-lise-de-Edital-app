import { describe, it, expect } from "vitest";
import { getSupabaseFullSchemaSQL } from "./supabaseClient";

// O script é o que o usuário cola no SQL Editor do Supabase. Uma tabela nova
// sem RLS ou sem política vira dado legível por qualquer portador da chave
// publicável — já foi o caso aqui antes das políticas "Acesso proprio".
describe("script de schema — Bloco de Notas", () => {
  const sql = getSupabaseFullSchemaSQL();

  it("cria as tabelas de notas, cotações manuais e persistência completa da plataforma", () => {
    expect(sql).toContain("create table if not exists public.pastas_notas");
    expect(sql).toContain("create table if not exists public.notas_bloco");
    expect(sql).toContain("create table if not exists public.cotacoes_manuais_disputas");
    expect(sql).toContain("create table if not exists public.disputas_salvas_radar");
    expect(sql).toContain("create table if not exists public.radar_autopilot_estado");
    expect(sql).toContain("create table if not exists public.radar_autopilot_kits");
    expect(sql).toContain("create table if not exists public.modelos_documentos_usuario");
  });

  it("inclui as colunas de flags de disputa e ordenação de certidões", () => {
    expect(sql).toContain("add column if not exists no_calendario");
    expect(sql).toContain("add column if not exists verificado");
    expect(sql).toContain("add column if not exists analisado_por_ia");
    expect(sql).toContain("add column if not exists position integer");
  });

  it("liga RLS nas tabelas", () => {
    for (const tabela of [
      "pastas_notas",
      "notas_bloco",
      "cotacoes_manuais_disputas",
      "disputas_salvas_radar",
      "radar_autopilot_estado",
      "radar_autopilot_kits",
      "modelos_documentos_usuario",
    ]) {
      expect(sql).toContain(`alter table public.${tabela} enable row level security`);
    }
  });

  it("restringe cada linha ao seu dono — nunca using (true)", () => {
    for (const tabela of [
      "pastas_notas",
      "notas_bloco",
      "cotacoes_manuais_disputas",
      "disputas_salvas_radar",
      "radar_autopilot_estado",
      "radar_autopilot_kits",
      "modelos_documentos_usuario",
    ]) {
      const politica = new RegExp(
        `create policy "Acesso proprio ${tabela}" on public\\.${tabela}\\s+for all using \\(auth\\.uid\\(\\)::text = user_id::text\\)\\s+with check \\(auth\\.uid\\(\\)::text = user_id::text\\)`,
      );
      expect(sql).toMatch(politica);
    }
    // O script cita `using (true)` num comentário, explicando por que NÃO se
    // usa; o que não pode existir é uma política de verdade com ele.
    const politicasPermissivas = sql
      .split("\n")
      .filter((l) => !l.trimStart().startsWith("--"))
      .filter((l) => l.includes("using (true)"));
    expect(politicasPermissivas).toEqual([]);
  });

  it("indexa o que as consultas realmente usam", () => {
    expect(sql).toContain("notas_bloco_user_atualizada_idx");
    expect(sql).toContain("notas_bloco_pasta_idx");
    expect(sql).toContain("cotacoes_manuais_disputas_user_updated_idx");
    expect(sql).toContain("disputas_salvas_radar_user_salvo_idx");
    expect(sql).toContain("radar_autopilot_kits_user_updated_idx");
    expect(sql).toContain("modelos_documentos_usuario_user_updated_idx");
  });
});
