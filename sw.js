// Service worker de TellMe (généré au build) : le jeu fonctionne hors ligne une fois chargé.
// Les appels aux fournisseurs d'IA ne sont jamais mis en cache.
const CACHE = "tellme-mx4jg2pn";
const PRECACHE = [
 "./",
 "./assets/editor-dYeTPad0.js",
 "./assets/main-DwazzZWi.js",
 "./assets/debugView-q6KPifms.js",
 "./assets/storage-DKIhgBao.js",
 "./assets/worldScene-DniiA0sc.js",
 "./assets/Caveat-dvo8OX84.woff2",
 "./assets/EBGaramond-Italic-BG4h2o14.woff2",
 "./assets/EBGaramond-Nv0fUlp0.woff2",
 "./assets/SpecialElite-C2X9vXtI.woff2",
 "./assets/editor-CvoG4bKe.css",
 "./assets/main-6NGQHJ1N.css",
 "./manifest.webmanifest",
 "./icons/icon.svg",
 "./icons/icon-192.png",
 "./icons/icon-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("tellme-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Pages : le réseau d'abord (mises à jour), le cache sinon.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy));
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./index.html"))),
    );
    return;
  }
  // Fichiers (noms avec empreinte) : le cache d'abord.
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })),
  );
});
