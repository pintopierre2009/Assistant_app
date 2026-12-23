-- Jarvis, assistant personnel (page jarvis/, fonction Edge « jarvis »).
-- L'inscription à l'application étant ouverte, seuls les comptes présents dans
-- jarvis_membres peuvent utiliser l'assistant (chaque message est facturé).
-- Un compte s'ajoute uniquement depuis l'administration de la base.
create table public.jarvis_membres (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.jarvis_membres enable row level security;
create policy jarvis_membres_select_own on public.jarvis_membres for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on table public.jarvis_membres from anon, authenticated;
grant select on table public.jarvis_membres to authenticated;

create table public.jarvis_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role text not null check (role in ('user', 'assistant')),
  contenu text not null check (char_length(contenu) between 1 and 60000),
  created_at timestamptz not null default now()
);
create index jarvis_messages_user_idx on public.jarvis_messages (user_id, id desc);

create table public.jarvis_memoire (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  contenu text not null check (char_length(contenu) between 1 and 500),
  created_at timestamptz not null default now()
);
create index jarvis_memoire_user_idx on public.jarvis_memoire (user_id);

create table public.jarvis_taches (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  titre text not null check (char_length(titre) between 1 and 300),
  echeance timestamptz,
  fait boolean not null default false,
  created_at timestamptz not null default now()
);
create index jarvis_taches_user_idx on public.jarvis_taches (user_id, fait);

alter table public.jarvis_messages enable row level security;
alter table public.jarvis_memoire enable row level security;
alter table public.jarvis_taches enable row level security;

create policy jarvis_messages_own on public.jarvis_messages for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy jarvis_memoire_own on public.jarvis_memoire for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy jarvis_taches_own on public.jarvis_taches for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on table public.jarvis_messages, public.jarvis_memoire, public.jarvis_taches from anon, authenticated;
grant select, insert, delete on table public.jarvis_messages, public.jarvis_memoire to authenticated;
grant select, insert, update, delete on table public.jarvis_taches to authenticated;
