// Test de la page Jarvis dans Chromium, sans réseau : connexion, envoi d'un
// message, affichage des actions, échappement du HTML, tâches et erreurs.
import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import assert from "node:assert/strict";

function stub() {
  const user = { id: "u-test" };
  const tables = { jarvis_messages: [], jarvis_memoire: [], jarvis_taches: [] };
  window.__tables = tables;
  let next = 1;
  let notify = () => {};
  const from = (t) => {
    let op = "select", payload, desc = false;
    const eqs = [];
    const q = {
      select: () => q, limit: () => q,
      order: (_c, o) => { desc = o?.ascending === false; return q; },
      eq: (k, v) => { eqs.push([k, v]); return q; },
      update: (v) => { op = "update"; payload = v; return q; },
      delete: () => { op = "delete"; return q; },
      then: (ok, ko) => {
        const hit = (r) => eqs.every(([k, v]) => r[k] === v);
        let data = tables[t].filter(hit);
        if (op === "update") data.forEach((r) => Object.assign(r, payload));
        if (op === "delete") tables[t] = tables[t].filter((r) => !hit(r));
        data = desc ? [...data].reverse() : [...data];
        return Promise.resolve({ data, error: null }).then(ok, ko);
      },
    };
    return q;
  };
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
      if (body.message === "panne") return { data: null, error: { context: new Response(JSON.stringify({ error: "Limite atteinte." })) } };
      tables.jarvis_taches.push({ id: next++, titre: "Appeler le dentiste", echeance: null, fait: false });
      return { data: { reponse: "C’est noté. <img src=x onerror=alert(1)> https://example.com/a.", actions: ["Tâche ajoutée : Appeler le dentiste"] }, error: null };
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
  await page.goto(pathToFileURL(resolve("index.html")).href);

  await page.fill("#email", "test@example.com");
  await page.fill("#pw", "secret");
  await page.click("#login button");
  await page.waitForSelector("#ask", { state: "visible" });
  await page.waitForSelector(".msg.bot");
  assert.equal(await page.isVisible("#login"), false);

  await page.fill("#text", "Ajoute : appeler le dentiste");
  await page.press("#text", "Enter");
  await page.waitForSelector("text=✓ Tâche ajoutée");
  assert.equal(await page.evaluate(() => window.__sent.message), "Ajoute : appeler le dentiste");
  assert.equal(await page.locator("#log img").count(), 0, "le HTML d’une réponse ne doit pas être interprété");
  assert.equal(await page.getAttribute("#log a", "href"), "https://example.com/a");
  assert.equal(await page.isEnabled("#send"), true);

  await page.click("#toggle");
  await page.click('#tasks button:has-text("Fait")');
  await page.waitForSelector("text=Aucune tâche");
  assert.equal(await page.evaluate(() => window.__tables.jarvis_taches[0].fait), true);

  await page.fill("#text", "panne");
  await page.click("#send");
  await page.waitForSelector(".msg.err:has-text('Limite atteinte.')");
  assert.equal(await page.inputValue("#text"), "panne", "le message refusé doit pouvoir être renvoyé");
  if (process.env.CAPTURE) await page.screenshot({ path: process.env.CAPTURE });

  await page.click("#logout");
  await page.waitForSelector("#login", { state: "visible" });
  assert.equal(await page.locator(".msg").count(), 0, "la conversation doit disparaître à la déconnexion");
  assert.deepEqual(errors, []);
  console.log("Jarvis : test réussi");
} finally {
  await browser.close();
}
