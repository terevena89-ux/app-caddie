// Service worker : garde une copie des fichiers pour ouvrir l'appli sans réseau.
// À CHAQUE NOUVELLE VERSION : changer le numéro ci-dessous.
const CACHE = "caddie-v0.1.4";
// Fixed-version libs: own cache kept across updates, else an update wipes Firebase (blank page offline)
const LIBS = "caddie-libs";
const LIBS_DEPART = ["app", "auth", "firestore"].map(m => `https://www.gstatic.com/firebasejs/12.4.0/firebase-${m}.js`);
const bonne = rep => rep && (rep.ok || rep.type === "opaque");

const FICHIERS = [
  "./", "index.html", "style.css", "app.js", "champs-mobile.js", "garde-fiche.js", "notes-idees.js", "reglages-communs.js", "CHANGELOG.md",
  "excel-style.js", "firebase-config.js", "manifest.json",
  "icones/icone.svg", "icones/icone-192.png"
];

// « reload » : GitHub laisse le tel garder un fichier 10 min sans revérifier ;
// sans ça on rangerait l'ancienne version sous l'étiquette de la nouvelle.
self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FICHIERS.map(f => new Request(f, { cache: "reload" }))))
      .then(() => caches.open(LIBS)).then(c => Promise.all(LIBS_DEPART.map(u =>
        c.match(u).then(d => d || fetch(u).then(rep => bonne(rep) && c.put(u, rep))).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      // Caches shared by all my apps (same github.io origin): only delete our own prefix, else the others die offline
      .then(noms => Promise.all(noms.filter(n => n.startsWith("caddie-") && n !== CACHE && n !== LIBS).map(n => caches.delete(n))))
      .then(() => self.clients.claim())
  );
});

// Ressources externes à garder en copie : bibliothèques à version fixe + police des titres
const EXTERNES = ["www.gstatic.com", "cdnjs.cloudflare.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (EXTERNES.includes(url.hostname)) {
    // Opaque copy unusable for a cors request (module)
    e.respondWith(
      caches.match(req).then(copie => (copie && !(copie.type === "opaque" && req.mode === "cors")) ? copie : fetch(req).then(rep => {
        if (bonne(rep)) { const clone = rep.clone(); caches.open(LIBS).then(c => c.put(req, clone)); }
        return rep;
      }))
    );
    return;
  }

  // Fichiers de l'appli : réseau d'abord (dernière version), copie si hors ligne.
  // req.url et pas req : le navigateur refuse de modifier une demande d'ouverture de page.
  if (url.origin === location.origin) {
    // Weak network: cached copy after 3 s, otherwise endless loading
    const reseau = fetch(req.url, { cache: "no-cache" }).then(rep => {
      if (!url.search && bonne(rep)) {
        const clone = rep.clone();
        caches.open(CACHE).then(c => c.put(req, clone));
      }
      return rep;
    });
    const copie = () => caches.match(req, { ignoreSearch: true });
    const attente = new Promise(ok => setTimeout(ok, 3000)).then(copie).then(c => c || reseau);
    e.respondWith(Promise.race([reseau, attente]).catch(() => copie().then(c => c || Response.error())));
    e.waitUntil(reseau.catch(() => {}));   // laisse le temps de ranger la réponse tardive
  }
});
