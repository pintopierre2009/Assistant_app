// Notifications de Skadi.
// GET  : renvoie la clé publique dont le navigateur a besoin pour s'abonner.
// POST : envoie les rappels dus ; réservé à la tâche planifiée de la base,
//        reconnue à son jeton (la vérification JWT est donc désactivée).
import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function reglage(cle: string): Promise<string | null> {
  const { data, error } = await db.from("skadi_reglages").select("valeur").eq("cle", cle).maybeSingle();
  if (error) throw new Error(error.message);
  return data?.valeur ?? null;
}
// Les clés sont créées à la première demande et ne quittent pas la base.
async function cles(): Promise<{ publicKey: string; privateKey: string }> {
  const connues = await reglage("vapid");
  if (connues) return JSON.parse(connues);
  // En cas de demandes simultanées, la première écriture l'emporte.
  await db.from("skadi_reglages").insert({ cle: "vapid", valeur: JSON.stringify(webpush.generateVAPIDKeys()) });
  return JSON.parse((await reglage("vapid"))!);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    if (req.method === "GET") return json({ cle: (await cles()).publicKey });
    if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);
    const jeton = await reglage("jeton_cron");
    if (!jeton || req.headers.get("x-skadi-jeton") !== jeton) return json({ error: "Accès refusé." }, 401);

    const { data: rappels, error } = await db.rpc("skadi_prendre_rappels");
    if (error) throw new Error(error.message);
    if (!rappels?.length) return json({ envoyes: 0 });
    const { publicKey, privateKey } = await cles();
    const comptes = [...new Set((rappels as { user_id: string }[]).map((r) => r.user_id))];
    const { data: appareils, error: e2 } = await db.from("skadi_appareils").select("endpoint, p256dh, auth, user_id").in("user_id", comptes);
    if (e2) throw new Error(e2.message);

    let envoyes = 0;
    await Promise.all((rappels as { user_id: string; texte: string }[]).flatMap((r) =>
      appareils!.filter((a) => a.user_id === r.user_id).map(async (a) => {
        try {
          const d = webpush.generateRequestDetails(
            { endpoint: a.endpoint, keys: { p256dh: a.p256dh, auth: a.auth } },
            JSON.stringify({ texte: r.texte }),
            { TTL: 86400, urgency: "high", vapidDetails: { subject: "https://github.com/pintopierre2009", publicKey, privateKey } },
          );
          const res = await fetch(d.endpoint, {
            method: "POST", headers: d.headers as Record<string, string>, body: new Uint8Array(d.body!), signal: AbortSignal.timeout(15_000),
          });
          await res.body?.cancel();
          if (res.ok) envoyes++;
          // L'appareil s'est désabonné : on l'oublie.
          else if (res.status === 404 || res.status === 410) await db.from("skadi_appareils").delete().eq("endpoint", a.endpoint);
          else console.error("skadi-rappels", res.status);
        } catch (e) { console.error("skadi-rappels", e instanceof Error ? e.message : e); }
      })
    ));
    return json({ envoyes });
  } catch (e) {
    console.error("skadi-rappels", e instanceof Error ? e.message : e);
    return json({ error: "Erreur interne." }, 500);
  }
});
