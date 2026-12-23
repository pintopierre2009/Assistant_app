# Skadi

Assistant personnel : chat et voix en français, recherche web, mémoire, tâches, agenda, rappels,
listes, notes, météo ([Open-Meteo](https://open-meteo.com), CC BY 4.0), minuteurs et lecture des menus de Menu_app.

- `index.html` : la page, installable sur téléphone (`manifest.webmanifest`, `icon.svg`).
- `voix-worker.js` : la voix naturelle, calculée dans le navigateur avec [Piper](https://github.com/rhasspy/piper).
  Voix entraînées sur [SIWIS](https://datashare.is.ed.ac.uk/handle/10283/2353) (CC BY 4.0) et [UPMC](https://github.com/marytts/upmc-pierre-data) (CC BY-SA 4.0).
- `supabase/functions/jarvis` : la fonction Edge qui appelle Claude. Secret requis : `ANTHROPIC_API_KEY`.
- `sw.js` et `supabase/functions/skadi-rappels` : les notifications. Une tâche planifiée de la base appelle la fonction
  quand un rappel est dû ; la fonction se déploie sans vérification JWT, car elle contrôle son propre jeton.
- `supabase/migrations` : les tables `jarvis_*` et `skadi_*`.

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
