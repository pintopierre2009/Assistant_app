// Outils du quotidien de Skadi : agenda, rappels, listes, notes, météo,
// minuteur et menus enregistrés dans Menu_app.
import { betaTool } from "@anthropic-ai/sdk/helpers/beta/json-schema";
import type { SupabaseClient } from "@supabase/supabase-js";

type Entree = Record<string, unknown>;
const REPETITIONS = ["jour", "semaine_ouvree", "semaine", "mois"] as const;
const CRENEAUX: Record<string, string> = { pdj: "petit-déjeuner", dej: "déjeuner", col: "collation", din: "dîner" };
const LOCALE = "Date et heure locales de la personne, sans décalage, par exemple 2027-01-15T09:00.";

/** Heure locale « AAAA-MM-JJTHH:MM » d'un instant dans un fuseau. */
export function versLocale(d: Date, fuseau: string): string {
  return new Intl.DateTimeFormat("sv-SE", { dateStyle: "short", timeStyle: "short", timeZone: fuseau }).format(d).replace(" ", "T");
}
/** Instant correspondant à une heure locale, changements d'heure compris. */
export function depuisLocale(v: unknown, fuseau: string): Date {
  const m = /^(\d{4}-\d\d-\d\d)(?:[T ](\d\d:\d\d))?/.exec(String(v));
  const visee = m ? Date.parse(`${m[1]}T${m[2] || "00:00"}Z`) : NaN;
  if (isNaN(visee)) throw new Error("Date illisible : attendu AAAA-MM-JJTHH:MM.");
  let t = visee;
  for (let i = 0; i < 2; i++) t += visee - Date.parse(versLocale(new Date(t), fuseau) + "Z");
  return new Date(t);
}
const lisible = (d: Date, timeZone: string) =>
  new Intl.DateTimeFormat("fr-FR", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone }).format(d);

const CIELS: [number, string][] = [[0, "ciel dégagé"], [2, "peu nuageux"], [3, "couvert"], [48, "brouillard"], [57, "bruine"], [67, "pluie"],
  [77, "neige"], [82, "averses"], [86, "averses de neige"], [99, "orages"]];
const ciel = (code: number) => CIELS.find(([max]) => code <= max)?.[1] ?? "indéterminé";
async function lire(url: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res?.ok) throw new Error("Le service météo ne répond pas : cherche la météo sur le web.");
  return await res.json();
}

export function outilsQuotidiens(db: SupabaseClient, fuseau: string, actions: string[], minuteurs: { secondes: number; nom: string }[]) {
  const ok = (error: { message: string } | null) => { if (error) throw new Error(`Échec : ${error.message}`); };
  const texte = (v: unknown, max: number) => {
    if (typeof v !== "string" || !v.trim() || v.length > max) throw new Error(`Texte attendu (${max} caractères maximum).`);
    return v.trim();
  };
  const futur = (v: unknown) => {
    const d = depuisLocale(v, fuseau);
    if (d.getTime() < Date.now() - 60_000) throw new Error("Cette date est déjà passée.");
    return d;
  };
  const outil = (name: string, description: string, properties: Record<string, unknown>, required: string[], run: (e: Entree) => Promise<string>) =>
    betaTool({
      name, description,
      // deno-lint-ignore no-explicit-any
      inputSchema: { type: "object", additionalProperties: false, properties, required } as any,
      run: (e) => run(e as Entree),
    });
  const T = { type: "string" }, N = { type: "integer" };
  const quand = { type: "string", description: LOCALE };

  // Prévient si aucun appareil ne peut recevoir les notifications.
  const alerte = async () => {
    const { count } = await db.from("skadi_appareils").select("endpoint", { count: "exact", head: true });
    return count ? "" : " Attention : les notifications ne sont activées sur aucun appareil ; dis à la personne de les activer dans le menu.";
  };
  const supprimer = (table: string, colonne: string, libelle: string) => async (e: Entree) => {
    if (!Number.isInteger(e.id)) throw new Error("Numéro entier attendu.");
    const { data, error } = await db.from(table).delete().eq("id", e.id).select(colonne);
    ok(error);
    if (!data?.length) throw new Error("Aucun élément ne porte ce numéro.");
    actions.push(`${libelle} : ${(data[0] as unknown as Record<string, string>)[colonne]}`);
    return "Supprimé.";
  };

  return [
    outil("ajouter_evenement", "Ajoute un rendez-vous ou un événement à l'agenda de Skadi, avec si besoin une notification avant.", {
      titre: T, debut: quand, fin: quand, lieu: T,
      rappel_minutes: { type: "integer", description: "Facultatif : notification ce nombre de minutes avant le début (0 = au début)." },
    }, ["titre", "debut"], async (e) => {
      const titre = texte(e.titre, 200), debut = depuisLocale(e.debut, fuseau);
      const { data, error } = await db.from("skadi_evenements").insert({
        titre, debut: debut.toISOString(), fin: e.fin ? depuisLocale(e.fin, fuseau).toISOString() : null, lieu: e.lieu ? texte(e.lieu, 200) : null,
      }).select("id").single();
      ok(error);
      actions.push(`Agenda : ${titre}, ${lisible(debut, fuseau)}`);
      if (!Number.isInteger(e.rappel_minutes)) return `Ajouté, événement n° ${data!.id}.`;
      const t = new Date(debut.getTime() - Math.max(0, e.rappel_minutes as number) * 60_000);
      if (t.getTime() < Date.now()) return `Ajouté, événement n° ${data!.id}, sans rappel car l'heure du rappel est passée.`;
      const r = await db.from("skadi_rappels").insert({ evenement_id: data!.id, texte: `${titre} — ${lisible(debut, fuseau)}`.slice(0, 300), quand: t.toISOString(), fuseau });
      if (r.error) return `Événement n° ${data!.id} ajouté, mais son rappel n'a pas pu être créé.`;
      actions.push(`Rappel : ${lisible(t, fuseau)}`);
      return `Ajouté avec rappel, événement n° ${data!.id}.${await alerte()}`;
    }),
    outil("lire_agenda", "Lit l'agenda entre deux dates. Inutile pour les 7 prochains jours, déjà dans le contexte.", { du: quand, au: quand }, ["du", "au"], async (e) => {
      const { data, error } = await db.from("skadi_evenements").select("id, titre, debut, fin, lieu")
        .gte("debut", depuisLocale(e.du, fuseau).toISOString()).lte("debut", depuisLocale(e.au, fuseau).toISOString()).order("debut").limit(100);
      ok(error);
      return JSON.stringify(data!.map((x) => ({ ...x, debut: versLocale(new Date(x.debut), fuseau), fin: x.fin && versLocale(new Date(x.fin), fuseau) })));
    }),
    outil("supprimer_evenement", "Supprime un événement de l'agenda et ses rappels, à la demande de la personne. Pour le déplacer, supprime-le puis ajoute-le à la nouvelle date.", { id: N }, ["id"],
      supprimer("skadi_evenements", "titre", "Retiré de l'agenda")),
    outil("creer_rappel", "Programme une notification à une heure donnée, une fois ou de façon répétée. Pour une durée courte (cuisson, pause), utilise plutôt lancer_minuteur.", {
      texte: T, quand, repetition: { type: "string", enum: [...REPETITIONS], description: "Facultatif. semaine_ouvree = du lundi au vendredi." },
    }, ["texte", "quand"], async (e) => {
      const t = texte(e.texte, 300), d = futur(e.quand), repetition = e.repetition ?? null;
      if (repetition !== null && !REPETITIONS.includes(repetition as typeof REPETITIONS[number])) throw new Error("Répétition inconnue.");
      const { data, error } = await db.from("skadi_rappels").insert({ texte: t, quand: d.toISOString(), repetition, fuseau }).select("id").single();
      ok(error);
      actions.push(`Rappel : ${t}, ${lisible(d, fuseau)}${repetition ? " (répété)" : ""}`);
      return `Programmé, rappel n° ${data!.id}.${await alerte()}`;
    }),
    outil("supprimer_rappel", "Annule un rappel à venir.", { id: N }, ["id"], supprimer("skadi_rappels", "texte", "Rappel annulé")),
    outil("ajouter_a_liste", "Ajoute des articles à une liste (courses, valise, idées…). Réutilise le nom d'une liste existante si elle convient.", {
      liste: T, articles: { type: "array", items: T },
    }, ["liste", "articles"], async (e) => {
      if (!Array.isArray(e.articles) || !e.articles.length || e.articles.length > 100) throw new Error("De 1 à 100 articles attendus.");
      const liste = texte(e.liste, 60).toLowerCase(), articles = e.articles.map((a) => texte(a, 200));
      const { error } = await db.from("skadi_articles").insert(articles.map((article) => ({ liste, article })));
      ok(error);
      actions.push(`Liste « ${liste} » : ${articles.join(", ")}`);
      return "Ajouté.";
    }),
    outil("retirer_de_liste", "Retire des articles d'une liste (achetés, faits ou annulés), par leurs numéros.", { ids: { type: "array", items: N } }, ["ids"], async (e) => {
      if (!Array.isArray(e.ids) || !e.ids.length || !e.ids.every(Number.isInteger)) throw new Error("Numéros entiers attendus.");
      const { data, error } = await db.from("skadi_articles").delete().in("id", e.ids).select("article");
      ok(error);
      if (!data?.length) throw new Error("Aucun article ne porte ces numéros.");
      actions.push(`Retiré : ${data.map((x) => x.article).join(", ")}`);
      return "Retiré.";
    }),
    outil("noter", "Enregistre une note que la personne veut garder (idée, compte rendu, référence).", { titre: T, contenu: T }, ["titre", "contenu"], async (e) => {
      const titre = texte(e.titre, 200);
      const { data, error } = await db.from("skadi_notes").insert({ titre, contenu: texte(e.contenu, 10000) }).select("id").single();
      ok(error);
      actions.push(`Note enregistrée : ${titre}`);
      return `Enregistrée, note n° ${data!.id}.`;
    }),
    outil("chercher_notes", "Cherche dans les notes par mot ; sans mot, renvoie les plus récentes.", { mot: T }, [], async (e) => {
      const { data, error } = await db.from("skadi_notes").select("id, titre, contenu").order("id", { ascending: false }).limit(200);
      ok(error);
      const plat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
      const mot = plat(String(e.mot ?? ""));
      const trouvees = data!.filter((n) => plat(`${n.titre} ${n.contenu}`).includes(mot)).slice(0, 10);
      return trouvees.length ? JSON.stringify(trouvees) : "Aucune note trouvée.";
    }),
    outil("supprimer_note", "Supprime une note, à la demande de la personne.", { id: N }, ["id"], supprimer("skadi_notes", "titre", "Note supprimée")),
    outil("meteo", "Météo actuelle et prévisions sur 7 jours pour une ville. Si tu ne connais pas la ville, demande-la puis mémorise-la.", { ville: T }, ["ville"], async (e) => {
      const g = await lire(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&name=${encodeURIComponent(texte(e.ville, 100))}`);
      const l = g.results?.[0];
      if (!l) throw new Error("Ville introuvable.");
      const m = await lire(`https://api.open-meteo.com/v1/forecast?latitude=${l.latitude}&longitude=${l.longitude}&timezone=auto&forecast_days=7` +
        "&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_min,temperature_2m_max,precipitation_probability_max");
      return JSON.stringify({
        lieu: [l.name, l.admin1, l.country].filter(Boolean).join(", "),
        maintenant: { temperature: m.current.temperature_2m, ressenti: m.current.apparent_temperature, ciel: ciel(m.current.weather_code), vent_kmh: m.current.wind_speed_10m },
        jours: m.daily.time.map((date: string, i: number) => ({
          date, ciel: ciel(m.daily.weather_code[i]), min: m.daily.temperature_2m_min[i], max: m.daily.temperature_2m_max[i], pluie_pourcent: m.daily.precipitation_probability_max[i],
        })),
      });
    }),
    outil("lancer_minuteur", "Lance un minuteur à l'écran (cuisson, pause), de 1 seconde à 3 heures. Il ne sonne que si la page reste ouverte.", { secondes: N, nom: T }, ["secondes", "nom"], (e) => {
      const secondes = e.secondes as number;
      if (!Number.isInteger(secondes) || secondes < 1 || secondes > 10800) throw new Error("Durée de 1 à 10800 secondes attendue.");
      const nom = texte(e.nom, 60);
      minuteurs.push({ secondes, nom });
      actions.push(`Minuteur : ${nom}, ${secondes < 60 ? `${secondes} s` : `${Math.floor(secondes / 60)} min${secondes % 60 ? ` ${secondes % 60} s` : ""}`}`);
      return Promise.resolve("Lancé.");
    }),
    outil("lire_menus", "Lit les derniers menus enregistrés dans l'application Menu_app : repas de chaque jour et courses restantes. Les jours sont numérotés à partir de l'enregistrement, sans date.", {}, [], async () => {
      const { data, error } = await db.from("menus").select("name, days, meals, shop, created_at").order("created_at", { ascending: false }).limit(2);
      ok(error);
      if (!data?.length) return "Aucun menu enregistré dans Menu_app.";
      return JSON.stringify(data.map((m) => {
        const parJour = Math.max(1, Math.round(m.meals.length / m.days));
        return {
          nom: m.name, enregistre_le: versLocale(new Date(m.created_at), fuseau),
          repas: m.meals.map((r: Entree, i: number) => ({ jour: Math.floor(i / parJour) + 1, moment: CRENEAUX[r.s as string] ?? "repas", plat: r.n, entree: r.en || undefined, dessert: r.ds || undefined })),
          courses: m.shop.filter((x: Entree) => x.on !== false && !x.got).map((x: Entree) => `${x.n} ${x.qty || ""}`.trim()),
        };
      }));
    }),
  ];
}

/** Données du quotidien jointes à chaque message. */
export async function contexteQuotidien(db: SupabaseClient, fuseau: string) {
  const maintenant = Date.now(), iso = (ms: number) => new Date(ms).toISOString();
  const [agenda, rappels, articles] = await Promise.all([
    db.from("skadi_evenements").select("id, titre, debut, fin, lieu").gte("debut", iso(maintenant - 43_200_000)).lte("debut", iso(maintenant + 7 * 86_400_000)).order("debut").limit(50),
    db.from("skadi_rappels").select("id, texte, quand, repetition").eq("envoye", false).order("quand").limit(50),
    db.from("skadi_articles").select("id, liste, article").order("id").limit(200),
  ]);
  const error = agenda.error || rappels.error || articles.error;
  if (error) throw new Error(error.message);
  const local = (v: string | null) => v && versLocale(new Date(v), fuseau);
  const listes: Record<string, { id: number; article: string }[]> = {};
  for (const { id, liste, article } of articles.data!) (listes[liste] ??= []).push({ id, article });
  return {
    agenda_7_jours: agenda.data!.map((x) => ({ ...x, debut: local(x.debut), fin: local(x.fin) })),
    rappels: rappels.data!.map((x) => ({ ...x, quand: local(x.quand) })),
    listes,
  };
}
