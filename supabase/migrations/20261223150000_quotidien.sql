-- Fonctions du quotidien : agenda, rappels avec notifications, listes, notes.
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table public.skadi_evenements (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  titre text not null check (char_length(titre) between 1 and 200),
  debut timestamptz not null,
  fin timestamptz check (fin is null or fin >= debut),
  lieu text check (char_length(lieu) <= 200),
  created_at timestamptz not null default now()
);
create index skadi_evenements_user_idx on public.skadi_evenements (user_id, debut);

create table public.skadi_rappels (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  evenement_id bigint references public.skadi_evenements (id) on delete cascade,
  texte text not null check (char_length(texte) between 1 and 300),
  quand timestamptz not null,
  repetition text check (repetition in ('jour', 'semaine_ouvree', 'semaine', 'mois')),
  -- Fuseau de la personne : un rappel de 8 h reste à 8 h après un changement d'heure.
  fuseau text not null default 'Europe/Paris' check (char_length(fuseau) <= 64),
  envoye boolean not null default false,
  created_at timestamptz not null default now()
);
create index skadi_rappels_user_idx on public.skadi_rappels (user_id, quand);
create index skadi_rappels_dus_idx on public.skadi_rappels (quand) where not envoye;
create index skadi_rappels_evenement_idx on public.skadi_rappels (evenement_id);

create table public.skadi_articles (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  liste text not null check (char_length(liste) between 1 and 60),
  article text not null check (char_length(article) between 1 and 200),
  created_at timestamptz not null default now()
);
create index skadi_articles_user_idx on public.skadi_articles (user_id, liste);

create table public.skadi_notes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  titre text not null check (char_length(titre) between 1 and 200),
  contenu text not null check (char_length(contenu) between 1 and 10000),
  created_at timestamptz not null default now()
);
create index skadi_notes_user_idx on public.skadi_notes (user_id);

-- Appareils abonnés aux notifications.
create table public.skadi_appareils (
  -- Seuls les services de notification des navigateurs sont acceptés.
  endpoint text primary key check (char_length(endpoint) <= 1000 and endpoint ~
    '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/'),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  created_at timestamptz not null default now()
);
create index skadi_appareils_user_idx on public.skadi_appareils (user_id);

-- Réglages internes (clés de notification, jeton de la tâche planifiée) :
-- aucun droit ni aucune règle pour les comptes, seul le serveur y accède.
create table public.skadi_reglages (
  cle text primary key,
  valeur text not null
);
alter table public.skadi_reglages enable row level security;
revoke all on table public.skadi_reglages from anon, authenticated;
grant select, insert on table public.skadi_reglages to service_role;
insert into public.skadi_reglages values ('jeton_cron', gen_random_uuid()::text || gen_random_uuid()::text);

do $$
declare t text;
begin
  foreach t in array array['skadi_evenements', 'skadi_rappels', 'skadi_articles', 'skadi_notes', 'skadi_appareils'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()) and exists (select 1 from public.jarvis_membres m where m.user_id = (select auth.uid())))', t || '_own', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
  end loop;
end $$;
grant select, delete on table public.skadi_appareils to service_role;
grant select, update on table public.skadi_rappels to service_role;

-- Prend les rappels arrivés à échéance et prépare le suivant s'ils se répètent.
-- La mise à jour verrouille chaque ligne : un rappel ne part jamais deux fois.
create function public.skadi_prendre_rappels()
returns table (user_id uuid, texte text)
language plpgsql security invoker set search_path = '' as $$
declare r record; prochain timestamp; k int;
begin
  for r in select * from public.skadi_rappels x
    where not x.envoye and x.quand <= now() order by x.quand limit 100 for update skip locked
  loop
    if r.repetition is null then
      update public.skadi_rappels x set envoye = true where x.id = r.id;
    else
      k := 0;
      loop
        k := k + 1;
        prochain := (r.quand at time zone r.fuseau) + case r.repetition
          when 'semaine' then make_interval(weeks => k)
          when 'mois' then make_interval(months => k)
          else make_interval(days => k) end;
        exit when prochain at time zone r.fuseau > now()
          and (r.repetition <> 'semaine_ouvree' or extract(isodow from prochain) < 6);
      end loop;
      update public.skadi_rappels x set quand = prochain at time zone r.fuseau where x.id = r.id;
    end if;
    user_id := r.user_id; texte := r.texte;
    return next;
  end loop;
end $$;
revoke all on function public.skadi_prendre_rappels() from public, anon, authenticated;
grant execute on function public.skadi_prendre_rappels() to service_role;

-- Chaque minute, réveille la fonction d'envoi seulement s'il y a un rappel dû.
select cron.schedule('skadi-rappels', '* * * * *', $$
  select net.http_post(
    url := 'https://pcrbucjkctgptjbwljuz.supabase.co/functions/v1/skadi-rappels',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-skadi-jeton',
      (select valeur from public.skadi_reglages where cle = 'jeton_cron')),
    body := '{}'::jsonb)
  where exists (select 1 from public.skadi_rappels where not envoye and quand <= now())
$$);
