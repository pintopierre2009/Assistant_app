// Voix de Skadi : transforme un court texte en MP3 avec Google Cloud
// Text-to-Speech. Réservé aux comptes inscrits dans jarvis_membres.
// Secret requis : GOOGLE_TTS_KEY (Supabase > Edge Functions > Secrets).
import { createClient } from "@supabase/supabase-js";

const VOIX = ["Aoede", "Kore", "Leda", "Zephyr", "Charon", "Orus", "Puck", "Fenrir"];
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Méthode non autorisée." }, 405);

  const authorization = req.headers.get("Authorization") || "";
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: authorization } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: auth } = await db.auth.getUser(authorization.replace(/^Bearer\s+/i, ""));
  if (!auth?.user) return json({ error: "Connectez-vous pour écouter Skadi." }, 401);
  const { data: membre } = await db.from("jarvis_membres").select("user_id").maybeSingle();
  if (!membre) return json({ error: "Ce compte n’est pas autorisé à utiliser Skadi." }, 403);

  const cle = Deno.env.get("GOOGLE_TTS_KEY");
  if (!cle) return json({ error: "La clé GOOGLE_TTS_KEY n’est pas encore configurée dans les secrets Supabase." }, 503);

  let body: { texte?: unknown; voix?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Requête invalide." }, 400); }
  const texte = typeof body?.texte === "string" ? body.texte.trim() : "";
  const voix = String(body?.voix);
  if (!texte || texte.length > 1500 || !VOIX.includes(voix)) return json({ error: "Texte ou voix invalide." }, 400);

  let res: Response;
  try {
    res = await fetch(`${Deno.env.get("GOOGLE_TTS_URL") || "https://texttospeech.googleapis.com"}/v1/text:synthesize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Goog-Api-Key": cle },
      body: JSON.stringify({
        input: { text: texte },
        voice: { languageCode: "fr-FR", name: `fr-FR-Chirp3-HD-${voix}` },
        audioConfig: { audioEncoding: "MP3" },
      }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    return json({ error: "Google Cloud ne répond pas." }, 502);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.audioContent) {
    // Le message de Google explique la cause (API non activée, facturation…).
    const detail = String(data?.error?.message || "réponse illisible").slice(0, 300);
    console.error("skadi-voix", res.status, detail);
    return json({ error: `Google Cloud a refusé la demande (${res.status}) : ${detail}` }, 502);
  }
  return json({ audio: data.audioContent });
});
