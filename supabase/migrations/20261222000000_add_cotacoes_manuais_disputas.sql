-- ==============================================================================
-- HORASIS - Tabela de Cotações Manuais por Disputa (persistência entre aparelhos)
-- Execute no SQL Editor do painel Supabase do seu projeto
-- ==============================================================================

create table if not exists public.cotacoes_manuais_disputas (
  user_id text not null,
  disputa_id text not null,
  dados jsonb not null default '{}'::jsonb,
  total_itens integer not null default 0,
  total_ofertas integer not null default 0,
  custo_total_confirmado numeric not null default 0,
  valor_estimado_total numeric not null default 0,
  updated_by_email text not null default '',
  updated_by_name text not null default '',
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  primary key (user_id, disputa_id)
);

create index if not exists cotacoes_manuais_disputas_user_updated_idx
  on public.cotacoes_manuais_disputas (user_id, updated_at desc);

create index if not exists cotacoes_manuais_disputas_disputa_idx
  on public.cotacoes_manuais_disputas (disputa_id);

alter table public.cotacoes_manuais_disputas enable row level security;

drop policy if exists "Permitir tudo cotacoes_manuais_disputas" on public.cotacoes_manuais_disputas;
drop policy if exists "Acesso proprio cotacoes_manuais_disputas" on public.cotacoes_manuais_disputas;
create policy "Acesso proprio cotacoes_manuais_disputas" on public.cotacoes_manuais_disputas
  for all using (auth.uid()::text = user_id::text)
  with check (auth.uid()::text = user_id::text);

-- Habilita Realtime com segurança (idempotente)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'cotacoes_manuais_disputas'
     ) then
    alter publication supabase_realtime add table public.cotacoes_manuais_disputas;
  end if;
exception
  when others then
    null;
end $$;
