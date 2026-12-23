# Skadi

Assistant personnel : chat et voix en français, recherche web, mémoire et tâches.

- `index.html` : la page, installable sur téléphone (`manifest.webmanifest`, `icon.svg`).
- `supabase/functions/jarvis` : la fonction Edge qui appelle Claude. Secret requis : `ANTHROPIC_API_KEY`.
- `supabase/functions/skadi-voix` : la voix, avec Google Cloud Text-to-Speech. Secret requis : `GOOGLE_TTS_KEY`.
  Sans ce secret, Skadi parle avec la voix de l'appareil.
- `supabase/migrations` : les tables `jarvis_*`.

« Jarvis » était le premier nom de l'assistant : la fonction et les tables le conservent.

## Base partagée avec Menu_app

Skadi utilise le même projet Supabase que Menu_app : mêmes comptes et même clé Claude.
L'inscription étant ouverte dans Menu_app, seuls les comptes présents dans `jarvis_membres`
peuvent utiliser Skadi, avec 100 messages au plus par 24 heures.

Pour autoriser un compte, dans l'éditeur SQL de Supabase :

```sql
insert into public.jarvis_membres (user_id)
select id from auth.users where email = 'adresse@example.com';
```

Les migrations de Menu_app sont dans son propre dépôt : ne pas lancer `supabase db push` ni
`supabase db reset` sur la base commune depuis un seul des deux.

## Vérifications

```bash
npm ci
npm run check
```
