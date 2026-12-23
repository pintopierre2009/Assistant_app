// Test de la page Skadi dans Chromium, sans réseau : connexion, envoi d'un
// message, affichage des actions, échappement du HTML, tâches et erreurs, et
// états de la sphère animée (repos, écoute, réflexion, parole).
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";

function stub() {
  const user = { id: "u-test" };
  const tables = { jarvis_messages: [], jarvis_memoire: [], jarvis_taches: [], skadi_evenements: [], skadi_rappels: [], skadi_notes: [], skadi_appareils: [],
    skadi_articles: [{ id: 1, liste: "courses", article: "Lait" }] };
  window.__tables = tables;
  let next = 1;
  let notify = () => {};
  const from = (t) => {
    let op = "select", payload, desc = false;
    const eqs = [];
    const q = {
      select: () => q, limit: () => q, gte: () => q,
      upsert: (v) => { op = "upsert"; payload = v; return q; },
      order: (_c, o) => { desc = o?.ascending === false; return q; },
      eq: (k, v) => { eqs.push([k, v]); return q; },
      update: (v) => { op = "update"; payload = v; return q; },
      delete: () => { op = "delete"; return q; },
      then: (ok, ko) => {
        const hit = (r) => eqs.every(([k, v]) => r[k] === v);
        if (op === "upsert") tables[t].push(payload);
        let data = tables[t].filter(hit);
        if (op === "update") data.forEach((r) => Object.assign(r, payload));
        if (op === "delete") tables[t] = tables[t].filter((r) => !hit(r));
        data = desc ? [...data].reverse() : [...data];
        return Promise.resolve({ data, error: null }).then(ok, ko);
      },
    };
    return q;
  };
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  window.__queue = [];
  // Remplace voix-worker.js : un son grave de 3 secondes, sans téléchargement.
  window.__tts = [];
  Object.defineProperty(window, "caches", { value: {} });
  window.Worker = class {
    postMessage({ id, voix, texte }) {
      const reply = (m) => setTimeout(() => this.onmessage({ data: { id, ...m } }), 20);
      if (window.__ttsError) return reply({ erreur: window.__ttsError });
      if (!texte) { reply({ recu: 50, total: 100 }); return reply({ pret: true }); }
      window.__tts.push({ voix, texte });
      reply({ son: Float32Array.from({ length: 66150 }, (_, i) => 0.3 * Math.sin(i / 16)), taux: 22050 });
    }
    terminate() {}
  };
  // Abonnement aux notifications simulé.
  let sub = null;
  const reg = { pushManager: {
    getSubscription: async () => sub,
    subscribe: async (o) => {
      window.__pushKey = o.applicationServerKey.length;
      sub = { endpoint: "https://fcm.googleapis.com/x", toJSON: () => ({ endpoint: "https://fcm.googleapis.com/x", keys: { p256dh: "p", auth: "a" } }), unsubscribe: async () => { sub = null; } };
      return sub;
    },
  } };
  Object.defineProperty(navigator, "serviceWorker", { value: { register: async () => reg, ready: Promise.resolve(reg), getRegistration: async () => reg } });
  window.Notification = class { static requestPermission = async () => "granted"; };
  // Dictée et synthèse vocale pilotées par le test.
  window.SpeechRecognition = class { constructor() { window.__reco = this; } start() {} stop() { this.onend(); } };
  Object.defineProperty(window, "speechSynthesis", { value: {
    addEventListener() {},
    getVoices: () => [["Eddy", "fr-FR"], ["Thomas", "fr-FR"], ["Microsoft Vivienne Natural", "fr-FR"], ["Samantha Natural", "en-US"]]
      .map(([name, lang]) => ({ name, lang, voiceURI: name, localService: true })),
    cancel() { window.__queue = []; },
    speak(u) { if (u.text) { window.__queue.push(u); if (window.__queue.length === 1) u.onstart(); } },
  } });
  window.supabase = { createClient: () => ({
    from,
    auth: {
      getSession: async () => ({ data: { session: null } }),
      onAuthStateChange: (f) => { notify = f; },
      signInWithPassword: async () => { notify("SIGNED_IN", { user }); return { data: { user }, error: null }; },
      signOut: async () => notify("SIGNED_OUT", null),
    },
    functions: { invoke: async (_n, { body }) => {
      window.__sent = body;
      await new Promise((r) => { window.__answer = r; });
      if (body.message === "panne") return { data: null, error: { context: new Response(JSON.stringify({ error: "Limite atteinte." })) } };
      tables.jarvis_taches.push({ id: next++, titre: "Appeler le dentiste", echeance: null, fait: false });
      return { data: { reponse: "C’est noté. <img src=x onerror=alert(1)> https://example.com/a.", actions: ["Tâche ajoutée : Appeler le dentiste"], minuteurs: body.message === "Ma journée" ? [{ secondes: 2, nom: "thé" }] : [] }, error: null };
    } },
  }) };
}

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(/^https?:/, (r) => /supabase-js/.test(r.request().url())
    ? r.fulfill({ contentType: "application/javascript", body: `(${stub})()` }) : r.abort());
  await page.route(/skadi-rappels/, (r) => r.fulfill({ json: { cle: Buffer.alloc(65, 4).toString("base64url") }, headers: { "access-control-allow-origin": "*" } }));
  await page.goto(pathToFileURL(resolve("index.html")).href);

  await page.fill("#email", "test@example.com");
  await page.fill("#pw", "secret");
  await page.click("#login button");
  await page.waitForSelector("#ask", { state: "visible" });
  await page.waitForSelector(".msg.bot");
  assert.equal(await page.isVisible("#login"), false);

  const mode = () => page.getAttribute("#app", "data-mode");
  const capture = async (n) => { if (process.env.CAPTURE) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.CAPTURE}-${n}.png` }); } };
  assert.equal(await mode(), "repos");
  const image = () => page.evaluate(() => document.getElementById("orb").toDataURL());
  const before = await image();
  await page.waitForTimeout(200);
  assert.notEqual(await image(), before, "la sphère doit être animée");
  await capture("repos");

  // Dictée depuis la sphère, réflexion, puis réponse lue à voix haute.
  await page.click("#voice");
  await page.waitForSelector("#voice-info:has-text('Voix prête')", { state: "attached" });
  await page.click("#orb");
  assert.equal(await mode(), "ecoute");
  await page.evaluate(() => { window.__reco.onspeechstart(); window.__reco.onresult({ results: [[{ transcript: "Ajoute : appeler le dentiste" }]] }); });
  await capture("ecoute");
  await page.evaluate(() => window.__reco.onend());
  assert.equal(await mode(), "reflexion");
  assert.equal(await page.textContent("#state"), "Je réfléchis…");
  await capture("reflexion");
  await page.evaluate(() => window.__answer());
  await page.waitForSelector("text=✓ Tâche ajoutée");
  const until = (m) => page.waitForSelector(`#app[data-mode="${m}"]`);
  await until("parole");
  // Sans choix de l'utilisateur : Jessica, préparée à l'activation de la voix.
  assert.deepEqual(await page.evaluate(() => window.__tts[0]), { voix: "jessica", texte: "C’est noté." });
  assert.equal(await page.evaluate(() => window.__queue.length), 0, "la voix de l’appareil reste silencieuse");
  await capture("parole");
  assert.deepEqual(await page.evaluate(() => phrases("Il fait 3.5 degrés. Couvrez-vous ! Source : https://a.fr/x")), ["Il fait 3.5 degrés.", "Couvrez-vous !", "Source :"]);
  await page.click("#orb");
  assert.equal(await mode(), "repos", "toucher la sphère doit interrompre la lecture");
  assert.equal(await page.evaluate(() => window.__sent.message), "Ajoute : appeler le dentiste");
  assert.equal(await page.locator("#log img").count(), 0, "le HTML d’une réponse ne doit pas être interprété");
  assert.equal(await page.getAttribute("#log a", "href"), "https://example.com/a");
  assert.equal(await page.isEnabled("#send"), true);

  await page.click("#toggle");
  // Voix de l'appareil : les plus naturelles d'abord, écoutées dès le choix.
  assert.deepEqual(await page.$$eval("#pick option", (o) => o.map((x) => x.value).filter((v) => v.startsWith("a:"))), ["a:Microsoft Vivienne Natural", "a:Thomas", "a:Eddy"]);
  await page.selectOption("#pick", "a:Thomas");
  assert.equal(await page.evaluate(() => window.__queue[0].voice.name), "Thomas");
  await capture("reglages");
  await page.evaluate(() => { for (const u of window.__queue) u.onend(); });
  assert.equal(await mode(), "repos", "la sphère revient au repos à la fin de la lecture");
  // Voix neuronale : préparée puis écoutée dès le choix, la sphère suit le son.
  await page.evaluate(() => { window.__queue = []; });
  await page.selectOption("#pick", "n:siwis");
  await until("parole");
  assert.deepEqual(await page.evaluate(() => window.__tts.find((t) => t.voix === "siwis")), { voix: "siwis", texte: "Bonjour, je suis Skadi." });
  assert.match(await page.textContent("#voice-info"), /Voix prête/);
  assert.equal(await page.evaluate(() => window.__queue.length), 0, "la voix de l’appareil reste silencieuse");
  await page.evaluate(() => hush());
  assert.equal(await mode(), "repos");
  // En panne : le menu affiche la cause, une réponse passe à l'appareil.
  await page.evaluate(() => { window.__ttsError = "Réseau absent."; });
  await page.selectOption("#pick", "n:pierre");
  await page.waitForSelector("#voice-info:has-text('Réseau absent.')");
  await page.evaluate(() => say("Bonjour. Tout va bien."));
  await until("parole");
  assert.deepEqual(await page.evaluate(() => window.__queue.map((u) => u.text)), ["Bonjour.", "Tout va bien."]);
  await page.evaluate(() => hush());
  await page.click('#tasks button:has-text("Fait")');
  await page.waitForSelector("text=Aucune tâche");
  assert.equal(await page.evaluate(() => window.__tables.jarvis_taches[0].fait), true);

  await page.fill("#text", "panne");
  await page.click("#send");
  await page.evaluate(() => window.__answer());
  await page.waitForSelector(".msg.err:has-text('Limite atteinte.')");
  assert.equal(await page.inputValue("#text"), "panne", "le message refusé doit pouvoir être renvoyé");
  assert.equal(await mode(), "repos");

  // Notifications : activées puis désactivées, l'appareil est enregistré puis oublié.
  const appareils = () => page.evaluate(() => window.__tables.skadi_appareils.length);
  await page.click("#notif");
  await page.waitForSelector("#notif:has-text('Désactiver')");
  assert.equal(await appareils(), 1);
  assert.equal(await page.evaluate(() => window.__pushKey), 65);
  await page.click("#notif");
  await page.waitForSelector("#notif:has-text('Activer les')");
  assert.equal(await appareils(), 0);
  await page.click("#notif");
  await page.waitForSelector("#notif:has-text('Désactiver')");

  // Listes, demande rapide et minuteur.
  await page.click('#listes button:has-text("Retirer")');
  await page.waitForSelector("text=Aucune liste");
  await page.click("#toggle");
  await page.click('#quick button:has-text("Ma journée")');
  await page.evaluate(() => window.__answer());
  await page.waitForSelector("#timers li:has-text('thé : 0:0')");
  await capture("minuteur");
  await page.waitForSelector("text=Minuteur terminé : thé");
  assert.equal(await page.locator("#timers li").count(), 0);
  await page.click("#toggle");

  await page.click("#logout");
  await page.waitForSelector("#login", { state: "visible" });
  assert.equal(await appareils(), 0, "la déconnexion arrête les notifications");
  assert.equal(await page.locator(".msg").count(), 0, "la conversation doit disparaître à la déconnexion");
  assert.deepEqual(errors, []);
  console.log("Skadi : test réussi");
} finally {
  await browser.close();
}
