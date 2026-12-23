-- ==============================================================================
-- HORASIS - Persistência Total no Banco de Dados (Supabase)
-- Execute 1 única vez no SQL Editor do painel Supabase do seu projeto.
-- Script 100% idempotente (pode ser reexecutado com segurança).
-- ==============================================================================

-- 1. Novas colunas na tabela planilhas_disputas (flags que antes ficavam só no navegador)
alter table public.planilhas_disputas
  add column if not exists no_calendario boolean not null default true,
  add column if not exists verificado boolean not null default false,
  add column if not exists analisado_por_ia boolean not null default false,
  add column if not exists nivel_risco_armadilhas text not null default '',
  add column if not exists armadilhas_resumo text not null default '',
  add column if not exists autopilot_disputa_id text not null default '';

-- 2. Coluna de ordenação manual nas certidões fiscais
alter table public.certidoes_fiscais
  add column if not exists position integer not null default 0;

-- 3. Disputas salvas (favoritos) no Radar de Oportunidades
create table if not exists public.disputas_salvas_radar (
  user_id text not null,
  numero_controle_pncp text not null,
  dados jsonb not null default '{}'::jsonb,
  salvo_em text not null default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, numero_controle_pncp)
);

create index if not exists disputas_salvas_radar_user_salvo_idx
  on public.disputas_salvas_radar (user_id, salvo_em desc);

-- 4. Estado do Radar Autopilot (configurações, fornecedores, regras fiscais e oportunidades)
create table if not exists public.radar_autopilot_estado (
  user_id text primary key,
  config jsonb not null default '{}'::jsonb,
  resultados jsonb not null default '[]'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

-- 5. Kits pré-preparados do Radar Autopilot por disputa
create table if not exists public.radar_autopilot_kits (
  user_id text not null,
  disputa_id text not null,
  dados jsonb not null default '{}'::jsonb,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, disputa_id)
);

create index if not exists radar_autopilot_kits_user_updated_idx
  on public.radar_autopilot_kits (user_id, updated_at desc);

-- 6. Modelos personalizados do Criador de Documentos
create table if not exists public.modelos_documentos_usuario (
  id text not null,
  user_id text not null,
  title text not null default '',
  category text not null default 'declaracoes',
  description text not null default '',
  badge_text text not null default 'Modelo Personalizado',
  default_markdown text not null default '',
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, id)
);

create index if not exists modelos_documentos_usuario_user_updated_idx
  on public.modelos_documentos_usuario (user_id, updated_at desc);

-- 7. Habilitar RLS estrito por dono (auth.uid()::text = user_id::text)
alter table public.disputas_salvas_radar enable row level security;
alter table public.radar_autopilot_estado enable row level security;
alter table public.radar_autopilot_kits enable row level security;
alter table public.modelos_documentos_usuario enable row level security;

drop policy if exists "Permitir tudo disputas_salvas_radar" on public.disputas_salvas_radar;
drop policy if exists "Acesso proprio disputas_salvas_radar" on public.disputas_salvas_radar;
create policy "Acesso proprio disputas_salvas_radar" on public.disputas_salvas_radar
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo radar_autopilot_estado" on public.radar_autopilot_estado;
drop policy if exists "Acesso proprio radar_autopilot_estado" on public.radar_autopilot_estado;
create policy "Acesso proprio radar_autopilot_estado" on public.radar_autopilot_estado
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo radar_autopilot_kits" on public.radar_autopilot_kits;
drop policy if exists "Acesso proprio radar_autopilot_kits" on public.radar_autopilot_kits;
create policy "Acesso proprio radar_autopilot_kits" on public.radar_autopilot_kits
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

drop policy if exists "Permitir tudo modelos_documentos_usuario" on public.modelos_documentos_usuario;
drop policy if exists "Acesso proprio modelos_documentos_usuario" on public.modelos_documentos_usuario;
create policy "Acesso proprio modelos_documentos_usuario" on public.modelos_documentos_usuario
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

-- 8. Habilitar Realtime de forma idempotente para sincronização entre aparelhos
do $$
declare
  tbl text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array array[
      'disputas_salvas_radar',
      'radar_autopilot_estado',
      'radar_autopilot_kits',
      'modelos_documentos_usuario'
    ] loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
exception
  when others then
    null;
end $$;
