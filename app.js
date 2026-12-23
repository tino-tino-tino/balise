'use strict';
const VERSION = 17; // à changer en même temps que sw.js
const $ = s => document.querySelector(s), view = $('#view');
/* h('p.cls', {attrs}, enfants) : le texte passe toujours par textContent */
function h(sel, at, ...kids) {
  const [tag, ...cl] = sel.split('.'), e = document.createElement(tag || 'div'); if (cl.length) e.className = cl.join(' ');
  for (const [k, v] of Object.entries(at || {})) k.startsWith('on') ? e.addEventListener(k.slice(2), v) : v === false || v == null ? 0 : v === true ? e.setAttribute(k, '') : e.setAttribute(k, v);
  e.append(...kids.flat().filter(k => k != null && k !== false)); return e;
}
const fr = (n, d = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 });
const km = m => m < 995 ? fr(Math.round(m / 10) * 10) + ' m' : fr(m / 1000, m < 1e5 ? 1 : 0) + ' km';
const dur = x => { const m = Math.round(x * 60); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'); };
const mo = b => fr(b / 1048576, b < 1e7 ? 1 : 0) + ' Mo';
let tt; function toast(s) { const t = $('#toast'); t.textContent = s; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 4500); }

/* ---------- carte ---------- */
const map = L.map('map', { rotate: true, touchRotate: true, rotateControl: false, pitchDrag: false, zoomControl: false, renderer: L.canvas({ tolerance: 9, padding: .3 }), maxZoom: 19 }).setView([46.5, 2.6], 6);
L.control.zoom({ position: 'bottomright' }).addTo(map); L.control.scale({ imperial: false }).addTo(map); map.attributionControl.setPrefix('');
const OSMC = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const bases = {
  ign: ['Plan IGN (France)', new IgnLayer({ maxZoom: 19, attribution: '© IGN' })],
  topo: ['Relief (monde)', L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 19, maxNativeZoom: 17, attribution: OSMC + ', © OpenTopoMap' })],
  osm: ['OpenStreetMap (monde)', L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: OSMC })],
  sat: ['Photo aérienne (France)', L.tileLayer('https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&FORMAT=image/jpeg&TILEMATRIXSET=PM&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}', { maxZoom: 19, attribution: '© IGN' })]
};
let base, baseChosen = false;
function setBase(k) { if (base === k) return; if (base) bases[base][1].remove(); base = k; bases[k][1].addTo(map); drawLayers(); }
function drawLayers() { $('#layers').replaceChildren(...Object.entries(bases).map(([k, [n]]) => h('button', { 'aria-pressed': String(k === base), onclick: () => { baseChosen = true; setBase(k); toggleLayers(false); } }, n))); }
function toggleLayers(on) { $('#layers').hidden = !on; $('#btn-layers').setAttribute('aria-expanded', on); }
$('#btn-layers').onclick = () => toggleLayers($('#layers').hidden);
map.attributionControl.addAttribution('Sentiers : <a href="https://hiking.waymarkedtrails.org">Waymarked Trails</a>, ' + OSMC);
setBase('ign');
async function autoBase(p) { if (baseChosen || !navigator.onLine) return; try { setBase(await ignCovers(p) ? 'ign' : 'topo'); } catch { } }
const trails = L.layerGroup().addTo(map), sel = L.layerGroup().addTo(map), extra = L.layerGroup().addTo(map), draft = L.layerGroup().addTo(map), over = L.layerGroup().addTo(map);
new ResizeObserver(() => { map.invalidateSize({ pan: false }); if (me && follow) map.setView(me.ll, map.getZoom(), { animate: false }); }).observe($('#map'));

function drawRoute(hike, fit = true) {
  sel.clearLayers(); extra.clearLayers();
  const ll = hike.segs.map(s => s.map(p => [p[0], p[1]]));
  if (hike.around) {
    const st = { w: { color: '#4b93d1', weight: 1.5 }, p: { color: '#7a5230', weight: 1.5, dashArray: '5 4' }, r: { color: '#8d9693', weight: 2.5 } };
    if (hike.around.paths.length && !navigator.onLine) for (const [k, g] of hike.around.paths) L.polyline(g, { ...st[k], interactive: false }).addTo(extra);
    for (const o of hike.around.pois) {
      const c = o.k === 'eau' || o.k === 'source' ? 'eau' : o.k === 'abri' || o.k === 'refuge' ? 'abri' : 'haut';
      const label = { eau: 'Eau potable', source: 'Source (potabilité non garantie)', abri: 'Abri', refuge: 'Refuge', sommet: 'Sommet', col: 'Col' }[o.k];
      L.marker(o.p, { title: label, icon: L.divIcon({ className: 'poi ' + c, iconSize: [22, 22], html: { eau: '~', abri: '⌂', haut: '▲' }[c] }) }).bindPopup(h('div', 0, h('b', 0, o.n || label), h('br'), (o.n ? label : '') + (o.e ? ` ${o.e} m` : ''))).addTo(extra);
    }
  }
  L.polyline(ll, { color: '#fff', weight: 9, opacity: .9, interactive: false }).addTo(sel);
  L.polyline(ll, { color: '#d6005c', weight: 5, interactive: false }).addTo(sel);
  const t = turnIndex(hike);
  if (hike.shape === 'boucle' && t != null) L.polyline(hike.rev ? ll[0].slice(0, t + 1) : ll[0].slice(t), { color: '#0b62d6', weight: 5, interactive: false }).addTo(sel);
  const last = ll[ll.length - 1], end = t != null ? ll[0][t] : last[last.length - 1];
  if (dist(end, ll[0][0]) > 150) L.circleMarker(end, { radius: 7, color: '#fff', weight: 3, fillColor: '#d6005c', fillOpacity: 1 }).bindTooltip('Arrivée').addTo(sel);
  const a = ll[0][0]; L.circleMarker(a, { radius: 7, color: '#fff', weight: 3, fillColor: '#1b1f1e', fillOpacity: 1 }).bindTooltip('Départ').addTo(sel);
  if (fit) release(), map.fitBounds(L.latLngBounds(ll.flat()), { padding: [30, 30] });
}

/* ---------- position ---------- */
let me = null, meMark, meAcc, watch = null, follow = false;
const geoErr = e => toast(!window.isSecureContext ? 'Le GPS exige une adresse en https.' : e.code === 1 ? 'Accès à la position refusé. Autorise-le dans les réglages du navigateur.' : 'Position introuvable pour le moment. Réessaie à ciel ouvert.');
function showMe(p) {
  const c = p.coords, ll = [c.latitude, c.longitude]; me = { ll, acc: c.accuracy, alt: c.altitude, t: p.timestamp, course: me?.course ?? null };
  if (!meMark) { meAcc = L.circle(ll, { radius: 1, weight: 1, color: '#0b62d6', fillOpacity: .1, interactive: false }).addTo(map); meMark = L.marker(ll, { interactive: false, zIndexOffset: 1000, icon: L.divIcon({ className: '', iconSize: [20, 20], html: '<div class="me"><i class="no"></i></div>' }) }).addTo(map); }
  meMark.setLatLng(ll); meAcc.setLatLng(ll).setRadius(c.accuracy);
  me.now = c.speed > .4 && c.heading >= 0 ? c.heading : null; if (me.now != null) me.course = me.now; // à l'arrêt, on garde la dernière direction connue
  if (follow && !map.touchGestures?._gesture) map.setView(ll, Math.max(map.getZoom(), 15));
  if (nav) navStep(c, p.timestamp); aim();
}
function startWatch() { if (watch == null) watch = navigator.geolocation.watchPosition(showMe, e => { if (e.code === 1) geoErr(e); }, { enableHighAccuracy: true, maximumAge: 2000 }); }
function locate() {
  return new Promise((ok, no) => {
    if (!navigator.geolocation) { toast('Ce navigateur ne donne pas accès au GPS.'); return no(); }
    navigator.geolocation.getCurrentPosition(p => { showMe(p); startWatch(); ok(me.ll); }, e => { geoErr(e); no(e); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 15000 });
  });
}
const setFollow = v => { follow = v; $('#btn-locate').classList.toggle('on', v); };
$('#btn-locate').onclick = async () => { askCompass(); try { const p = me ? me.ll : await locate(); setFollow(true); map.setView(p, Math.max(map.getZoom(), 15)); aim(); } catch { } };
map.on('dragstart', () => { setFollow(false); setHeadUp(false); });

/* ---------- rotation de la carte ---------- */
let headUp = false, auto = false, byHand = false;
const mapTurn = () => turn(0, map.getBearing()); // -180 à 180, positif = carte tournée vers la droite
function setMapTurn(b) { auto = true; map.setBearing(b); auto = false; }
function setHeadUp(v) { headUp = v; $('#btn-north').classList.toggle('on', v); }
/* Avant un recadrage demandé par l'appli : on arrête de suivre et on remet le nord en haut. */
function release() { if (nav) return; setFollow(false); setHeadUp(false); if (mapTurn()) setMapTurn(0); }
function northUp() { setHeadUp(false); byHand = false; auto = true; map.resetNorth({ duration: .3 }); setTimeout(() => { auto = false; }, 400); }
map.on('rotate', () => {
  $('#btn-north svg').style.transform = `rotate(${mapTurn()}deg)`;
  if (!auto) { byHand = true; if (headUp) setHeadUp(false); }
  if (!aiming) aiming = requestAnimationFrame(() => { aiming = 0; aim(); });
});
map.on('moveend', () => { if (byHand && !map.touchGestures?._gesture) { byHand = false; if (mapTurn() && Math.abs(mapTurn()) < 8) northUp(); } }); // un zoom à deux doigts ne penche pas la carte
/* Bouton boussole : carte tournée -> nord en haut ; nord en haut -> la carte tourne avec le téléphone. */
$('#btn-north').onclick = async () => {
  if (headUp || Math.abs(mapTurn()) > 1) { northUp(); return toast('Nord en haut.'); }
  await askCompass(true); if (compass.h == null) await new Promise(r => setTimeout(r, 600));
  if (compass.h == null) return canAsk() && compass.no ? 0 : toast('Pas de boussole sur cet appareil. Tourne la carte avec deux doigts.');
  try { const p = me ? me.ll : await locate(); setHeadUp(true); setFollow(true); map.setView(p, Math.max(map.getZoom(), 15)); aim(); toast('La carte tourne avec toi.'); } catch { }
};
document.addEventListener('click', () => { if (me) askCompass(); }); // iPhone : l'autorisation ne peut être demandée que pendant un appui

/* ---------- navigation entre écrans ---------- */
let tab = 'explore', nav = null, viewNo = 0;
const setSize = s => document.body.dataset.size = s;
$('#grip').onclick = () => { const s = document.body.dataset.size; setSize(s === 'full' ? 'low' : s === 'low' ? (nav ? 'nav' : 'half') : 'full'); };
function render(...n) { viewNo++; view.replaceChildren(...n.flat().filter(Boolean)); view.scrollTop = 0; }
function go(t) {
  if (nav) { toast('Termine la rando en cours pour changer d\'écran.'); return; }
  tab = t; for (const b of document.querySelectorAll('#tabs button')) b.dataset.tab === t ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  sel.clearLayers(); extra.clearLayers(); over.clearLayers(); draft.clearLayers(); $('#btn-area').hidden = true;
  t === 'explore' ? map.addLayer(trails) : map.removeLayer(trails);
  if (document.body.dataset.size !== 'full') setSize('half');
  ({ explore, create, saved })[t]();
}
for (const b of document.querySelectorAll('#tabs button')) b.onclick = () => go(b.dataset.tab);
const online = () => { $('#offline').hidden = navigator.onLine; }; addEventListener('online', online); addEventListener('offline', online); online();

/* ---------- explorer ---------- */
const ex = { center: null, label: '', radius: 5000, len: '', results: null, busy: false, err: '', no: 0, dests: null, kind: '', more: false };
async function runSearch(center, label, quiet) {
  const no = ++ex.no; Object.assign(ex, { center, label, busy: true, err: '', results: null, dests: null, more: false }); $('#btn-area').hidden = true;
  if (!quiet) { trails.clearLayers(); if (tab === 'explore') explore(); release(); map.fitBounds(L.latLng(center).toBounds(ex.radius * 2)); }
  autoBase(center);
  destinations(center, ex.radius).catch(() => []).then(d => { if (no !== ex.no) return; ex.dests = d; if (tab === 'explore' && !ex.open) explore(true); });
  try { const r = await searchArea(center, ex.radius); if (no !== ex.no) return; ex.results = r; }
  catch (e) { if (no !== ex.no) return; ex.err = navigator.onLine ? 'Le serveur des sentiers ne répond pas. Réessaie dans un instant.' : 'La recherche a besoin d\'Internet. Tes randos téléchargées sont dans « Mes randos ».'; }
  ex.busy = false; if (tab === 'explore' && !ex.open) explore(true);
}
const wayInfo = w => `${w.sac === null ? 'Difficulté inconnue, ' : w.sac > 3 ? `Haute montagne (T${w.sac}), ` : ''}${w.short ? 'S\'arrête sous le sommet, ' : ''}+${fr(w.up)} m, ${dur(hikeTime(w.len, w.up, w.down))} aller-retour`;
const passes = r => { if (!ex.len) return true; const [a, b] = ex.len.split('-').map(Number); return r.cut ? b >= 999 : r.len >= a * 1000 && r.len < b * 1000; };
function explore(keep) {
  const top = keep ? view.scrollTop : 0, typed = keep ? view.querySelector('input[type=search]')?.value : ''; ex.open = false; trails.clearLayers();
  const q = h('input', { type: 'search', placeholder: 'Lac, sommet, refuge, ville…', value: (keep ? typed : ex.q) || '', 'aria-label': 'Chercher un lieu', enterkeyhint: 'search' }), places = h('div');
  const form = h('form.row', { onsubmit: async e => {
    e.preventDefault(); if (!q.value.trim()) return; ex.q = q.value; places.replaceChildren(h('p.soft', 0, 'Recherche du lieu…'));
    try {
      const two = /^(.+?)\s+(?:depuis|à partir d[eu]s?|au départ d[eu]s?|en partant d[eu]s?)\s+(.+)$/i.exec(q.value.trim()), r = await findPlace(two ? two[1] : q.value.trim(), me && me.ll); if (!r.length) return places.replaceChildren(h('p.soft', 0, 'Aucun lieu trouvé. Vérifie l\'orthographe.'));
      const pick = x => { if (x.kind) { ex.open = true; runSearch(x.p, x.name, true); openDest(x, two && two[2]); } else runSearch(x.p, x.name); };
      if (r.sure) return pick(r[0]);
      places.replaceChildren(h('p.soft', { style: 'margin-top:12px' }, r[0].fit < .75 ? `Pas de lieu nommé exactement « ${q.value.trim()} ». Tu cherchais peut-être :` : 'Lequel cherches-tu ?'), h('ul.list', 0, r.map(x => h('li', 0, h('button', { style: 'grid-template-columns:1fr', onclick: () => pick(x) }, h('span', 0, h('b', 0, x.name), h('small', 0, x.where)))))));
    } catch { places.replaceChildren(h('p.warn', 0, navigator.onLine ? 'La recherche de lieux ne répond pas. Réessaie dans un instant.' : 'La recherche a besoin d\'Internet.')); }
  } }, q, h('button.btn', { type: 'submit' }, 'Chercher'));
  const near = h('button.btn.main.wide', { onclick: async () => { askCompass(); near.disabled = true; near.textContent = 'Recherche de ta position…'; try { ex.q = ''; await runSearch(await locate(), 'ta position'); } catch { explore(); } } }, 'Sentiers autour de moi');
  const out = [form, places, near];
  if (ex.center) {
    const opt = (v, t, cur) => h('option', { value: v, selected: String(cur) === String(v) }, t);
    out.push(h('div.filters', 0,
      h('label', 0, 'Rayon', h('select', { onchange: e => { ex.radius = +e.target.value; runSearch(ex.center, ex.label); } }, [2, 5, 10, 20].map(k => opt(k * 1000, k + ' km', ex.radius)))),
      h('label', 0, 'Longueur', h('select', { onchange: e => { ex.len = e.target.value; explore(); } }, opt('', 'Toutes', ex.len), opt('0-5', 'Moins de 5 km', ex.len), opt('5-10', '5 à 10 km', ex.len), opt('10-20', '10 à 20 km', ex.len), opt('20-999', 'Plus de 20 km', ex.len)))));
  }
  if (ex.dests && ex.dests.length) {
    const kinds = Object.keys(KINDS).filter(k => ex.dests.some(d => d.kind === k)), by = kinds.map(k => ex.dests.filter(d => d.kind === k)), mixed = [];
    if (!kinds.includes(ex.kind)) ex.kind = '';
    for (let i = 0; by.some(l => l[i]); i++) for (const l of by) if (l[i]) mixed.push(l[i]); // un de chaque type à tour de rôle
    const all = ex.kind ? ex.dests.filter(d => d.kind === ex.kind) : mixed, show = ex.more ? all : all.slice(0, 6);
    out.push(h('h2.block', 0, 'Où aller près de ' + ex.label), h('div.chips', 0, ['', ...kinds].map(k => h('button', { 'aria-pressed': String(ex.kind === k), onclick: () => { ex.kind = k; ex.more = false; explore(true); } }, k ? KINDS[k][0] : 'Tout'))),
      h('ul.list', 0, show.map(d => h('li', 0, h('button', { style: 'grid-template-columns:1fr auto', onclick: () => openDest(d) }, h('span', 0, h('b', 0, d.name), h('small', 0, KINDS[d.kind][0])), h('span.km', 0, km(d.d)))))),
      all.length > show.length ? h('button.btn.wide', { onclick: () => { ex.more = true; explore(true); } }, `Voir les ${all.length} lieux`) : null);
  }
  if (ex.busy) out.push(h('p.soft.block', { role: 'status' }, `Recherche des sentiers près de ${ex.label}…`));
  else if (ex.err) out.push(h('p.warn.block', 0, ex.err), ex.center && navigator.onLine && h('button.btn', { onclick: () => runSearch(ex.center, ex.label) }, 'Réessayer'));
  else if (ex.results) {
    const list = ex.results.filter(passes);
    out.push(h('h2.block', 0, list.length ? `${list.length} circuit${list.length > 1 ? 's' : ''} balisé${list.length > 1 ? 's' : ''}` : 'Aucun circuit balisé ici'));
    if (!list.length) out.push(h('p.soft', 0, 'Choisis plutôt une destination, élargis le rayon, ou trace ton parcours dans « Créer ».'));
    out.push(h('ul.list', 0, list.map(r => {
      const line = L.polyline(r.lines, { color: '#6d1f9c', weight: 3.5, opacity: .7 }).on('click', () => { if (tab === 'explore' && !ex.open) openOSM(r); }).bindTooltip(h('span', 0, r.name), { sticky: true }).addTo(trails);
      const hi = on => () => { line.setStyle(on ? { color: '#d6005c', weight: 6, opacity: 1 } : { color: '#6d1f9c', weight: 3.5, opacity: .7 }); if (on) line.bringToFront(); };
      return h('li', 0, h('button', { onclick: () => openOSM(r), onmouseenter: hi(true), onmouseleave: hi(false) },
        r.symbol ? h('img', { src: symbolURL(r.symbol), alt: '', loading: 'lazy', onerror: e => e.target.replaceWith(h('span.nosym')) }) : h('span.nosym'),
        h('span', 0, h('b', 0, r.name), h('small', 0, `passe à ${km(r.near)}`)),
        h('span.km', 0, r.cut ? '> ' + fr(Math.max(1, Math.floor(r.len / 1000))) + ' km' : '≈ ' + km(r.len))));
    })));
  } else out.push(h('p.soft.block', 0, 'Cherche un lac, un sommet ou un refuge pour voir comment y monter. Ou trouve un circuit balisé, télécharge-le avec sa carte, puis suis-le au GPS même sans réseau. Gratuit et sans compte.'));
  if (!ex.center) out.push(versionLine());
  render(out); view.scrollTop = top;
}
const backToList = () => { sel.clearLayers(); extra.clearLayers(); over.clearLayers(); map.addLayer(trails); if (ex.center) map.fitBounds(L.latLng(ex.center).toBounds(ex.radius * 2)); explore(); };

/* ---------- destination : itinéraires calculés depuis les parkings ---------- */
const found = new Map(), mine = new Map(); // itinéraires calculés, et ceux dont le départ a été choisi à la main
async function openDest(d, from) {
  ex.open = true; $('#btn-area').hidden = true; map.removeLayer(trails); sel.clearLayers(); extra.clearLayers(); over.clearLayers();
  const key = d.p.join(), box = h('div'), again = () => openDest(d), own = h('input', { type: 'text', placeholder: 'Hameau, parking, col…', 'aria-label': 'Lieu de départ', enterkeyhint: 'go' }), ownBtn = h('button.btn', { type: 'submit' }, 'Calculer');
  const fromPlace = async q => {
    ownBtn.disabled = true; ownBtn.textContent = 'Calcul…';
    try {
      const s = await startNamed(q, d), w = s && await wayTo(d, { p: s.p, name: s.name }); if (w) mine.set(key, [w, ...(mine.get(key) || []).filter(x => x.id !== w.id)]);
      if (no !== viewNo) return true; if (w) { open(w); return true; }
      toast(s ? `Pas de chemin de moins de 16 km depuis ${s.name}.` : `« ${q} » introuvable à moins de 16 km.`);
    } catch { toast(navigator.onLine ? 'Le calcul d\'itinéraire ne répond pas. Réessaie dans un instant.' : 'Il faut Internet pour calculer un itinéraire.'); }
    ownBtn.disabled = false; ownBtn.textContent = 'Calculer';
  };
  render(h('button.back', { onclick: backToList }, '← Retour'), h('h1', 0, d.name), h('p.soft', { style: 'margin-top:6px' }, 'Itinéraires à pied depuis les parkings autour, calculés sur les chemins d\'OpenStreetMap.'), box,
    h('h2.block', 0, 'Partir d\'ailleurs'), h('form.row', { style: 'margin-top:8px', onsubmit: e => { e.preventDefault(); const q = own.value.trim(); if (q) fromPlace(q); } }, own, ownBtn),
    h('button.btn.wide', { onclick: async e => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'Calcul depuis ta position…';
      try { const w = await wayTo(d, { p: me ? me.ll : await locate(), name: 'ma position' }); if (w) { if (no === viewNo) open(w); return; } toast('Trop loin à pied (plus de 16 km aller) ou aucun chemin.'); } catch { toast('Itinéraire impossible à calculer depuis ta position.'); }
      b.disabled = false; b.textContent = 'Partir de ma position';
    } }, 'Partir de ma position'));
  const no = viewNo, open = async w => { over.clearLayers(); detail(await Hikes.get(w.id) || w, again); };
  L.circleMarker(d.p, { radius: 8, color: '#fff', weight: 3, fillColor: '#1b1f1e', fillOpacity: 1 }).bindTooltip(h('span', 0, d.name), { permanent: true, direction: 'top', offset: [0, -8] }).addTo(sel);
  release(); map.setView(d.p, 13); autoBase(d.p);
  const draw = (l, done, doing = 'Calcul des itinéraires…') => {
    if (no !== viewNo) return; over.clearLayers();
    const own = mine.get(key) || [], top = [...own, ...l.filter(x => !own.some(y => y.id === x.id))];
    box.replaceChildren(h('ul.list', 0, top.map(w => {
      const line = L.polyline(w.segs[0].slice(0, Math.ceil(w.segs[0].length / 2)).map(p => [p[0], p[1]]), { color: '#6d1f9c', weight: 4, opacity: .8 }).on('click', () => open(w)).bindTooltip(h('span', 0, 'Depuis ' + w.from), { sticky: true }).addTo(over);
      const hi = on => () => { line.setStyle(on ? { color: '#d6005c', weight: 6, opacity: 1 } : { color: '#6d1f9c', weight: 4, opacity: .8 }); if (on) line.bringToFront(); };
      return h('li', 0, h('button', { style: 'grid-template-columns:1fr auto', onclick: () => open(w), onmouseenter: hi(true), onmouseleave: hi(false) }, h('span', 0, h('b', 0, 'Depuis ' + w.from), h('small', 0, wayInfo(w))), h('span.km', 0, km(w.len))));
    }), (l.starts || []).filter(s => s.state === 'calcul' || s.state === 'raté').map(s => h('li', 0, h('button', { style: 'grid-template-columns:1fr', disabled: s.state === 'calcul', onclick: async () => {
      s.state = 'calcul'; draw(l, done, doing); // un départ dont le calcul a échoué reste visible et se relance
      try { const w = await wayTo(d, s); s.state = w ? 'ok' : 'loin'; if (w) { l.push(w); l.sort((x, y) => x.cost - y.cost); } } catch { s.state = 'raté'; } draw(l, done, doing);
    } }, h('span', 0, h('b', 0, 'Depuis ' + s.name), h('small', 0, s.state === 'raté' ? 'Calcul raté. Touche pour réessayer.' : `À ${km(s.d)} à vol d'oiseau, calcul en cours…`)))))), done ? l.more ? '' : h('button.btn.wide', { onclick: async e => {
      e.currentTarget.disabled = true; draw(l, false, 'Recherche de variantes…');
      const r = await variants(d, l, x => draw(x, false, 'Recherche de variantes…')); r.more = true; found.set(key, r); if (no !== viewNo) return;
      draw(r, true); if (r.length === l.length) toast('Pas d\'autre chemin vraiment différent.');
    } }, 'Chercher des variantes') : h('p.soft', { role: 'status', style: 'margin-top:12px' }, doing));
    if (done && top.length) release(), map.fitBounds(L.latLngBounds(top.flatMap(w => w.segs[0].map(p => [p[0], p[1]]))), { padding: [40, 40] });
  };
  if (from) { own.value = from; box.replaceChildren(h('p.soft.block', { role: 'status' }, 'Calcul de l\'itinéraire…')); if (await fromPlace(from)) return; }
  if (found.has(key)) return draw(found.get(key), true);
  box.replaceChildren(h('p.soft.block', { role: 'status' }, 'Recherche des départs possibles…'));
  try {
    const st = await trailheads(d.p), l = st.length ? await waysTo(d, st, x => draw(x, false)) : [];
    if (l.length) { found.set(key, l); return draw(l, true); }
    if (no === viewNo) box.replaceChildren(h('p.warn.block', 0, 'Aucun chemin trouvé depuis un parking proche. Indique un départ ci-dessous, essaie depuis ta position, ou trace le parcours dans « Créer ».'));
  } catch { if (no === viewNo) box.replaceChildren(h('p.warn.block', 0, navigator.onLine ? 'Le calcul d\'itinéraire ne répond pas.' : 'Le calcul d\'itinéraire a besoin d\'Internet.'), h('button.btn', { onclick: again }, 'Réessayer')); }
}
map.on('dragend', () => { if (tab === 'explore' && !nav && !ex.open && !ex.busy && map.getZoom() >= 10 && navigator.onLine) $('#btn-area').hidden = false; });
$('#btn-area').onclick = () => { const c = map.getCenter(); runSearch([c.lat, c.lng], 'cette zone'); };
async function openOSM(r) {
  ex.open = true; $('#btn-area').hidden = true;
  const back = backToList;
  const kept = await Hikes.get('osm-' + r.id); if (kept) return detail(kept, back);
  render(h('button.back', { onclick: back }, '← Retour'), h('h1', 0, r.name), h('p.soft.block', { role: 'status' }, 'Chargement du tracé…')); const no = viewNo;
  try { const x = await loadRoute(r.id), ends = measure(x.segs).pts, from = me ? me.ll : ex.center;
    if (dist(ends[ends.length - 1], from) < dist(ends[0], from) - 200) x.segs = flip(x.segs); // partir du bout le plus proche
    if (no === viewNo) detail(x, back); }
  catch { if (no === viewNo) render(h('button.back', { onclick: back }, '← Retour'), h('h1', 0, r.name), h('p.warn.block', 0, 'Le tracé n\'a pas pu être chargé.'), h('button.btn', { onclick: () => openOSM(r) }, 'Réessayer')); }
}

/* ---------- fiche ---------- */
function chart(hike, m) {
  const pr = hike.prof.pr, W = 340, H = 120, es = pr.map(p => p[1]), lo = Math.min(...es), hi = Math.max(...es), span = Math.max(60, hi - lo), T = m.total || 1;
  const X = d => d / T * W, Y = e => H - 4 - (e - lo) / span * (H - 14), path = pr.map(p => `${X(p[0]).toFixed(1)},${Y(p[1]).toFixed(1)}`).join('L');
  const box = h('div.chart'), out = h('output', 0, h('span', 0, `Min ${fr(lo)} m`), h('span', 0, `Max ${fr(hi)} m`)), idle = [...out.childNodes];
  box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Profil d'altitude, de ${Math.round(lo)} à ${Math.round(hi)} mètres"><path d="M0,${H}L${path}L${W},${H}Z" fill="#e4e9e7"/><path d="M${path}" fill="none" stroke="#1b1f1e" stroke-width="2" vector-effect="non-scaling-stroke"/><line y1="0" y2="${H}" stroke="#d6005c" stroke-width="2" vector-effect="non-scaling-stroke" visibility="hidden"/></svg>`;
  box.append(out); const ln = box.querySelector('line'); let mk;
  const at = d => { ln.setAttribute('x1', X(d)); ln.setAttribute('x2', X(d)); ln.setAttribute('visibility', 'visible'); };
  box.addEventListener('pointermove', e => {
    if (nav) return; const b = box.getBoundingClientRect(), d = Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * T; at(d);
    const n = pr.reduce((a, p) => Math.abs(p[0] - d) < Math.abs(a[0] - d) ? p : a), ll = pointAt(m, d);
    mk ? mk.setLatLng(ll) : mk = L.circleMarker(ll, { radius: 7, color: '#fff', weight: 3, fillColor: '#d6005c', fillOpacity: 1 }).addTo(over);
    out.replaceChildren(h('span', 0, km(d)), h('span', 0, fr(n[1]) + ' m'));
  });
  box.addEventListener('pointerleave', () => { if (nav) return; ln.setAttribute('visibility', 'hidden'); mk && mk.remove(); mk = null; out.replaceChildren(...idle); });
  box.at = at; return box;
}
function facts(hike, m) {
  const p = hike.prof, d = (a, b) => h('div', 0, h('dt', 0, a), h('dd', 0, b));
  return h('dl.facts', 0, d('Distance', km(m.total)), d('Montée', p ? '+' + fr(p.up) + ' m' : '…'), d('Descente', p ? '−' + fr(p.down) + ' m' : '…'), hike.kind === 'track' ? d('Durée', dur(hike.took / 3600000)) : d('Durée estimée', p ? dur(hikeTime(m.total, p.up, p.down)) : '…'));
}
let job = null;
async function detail(hike, back) {
  map.removeLayer(trails); over.clearLayers(); drawRoute(hike); if (document.body.dataset.size !== 'full') setSize('half');
  const m = measure(hike.segs), loop = m.total > 500 && dist(m.pts[0], m.pts[m.pts.length - 1]) < 150;
  const fx = h('div', 0, facts(hike, m)), ch = h('div'), off = h('div.block'), type = h('p.soft');
  const describe = () => type.textContent = [hike.kind === 'track' ? 'Rando enregistrée le ' + new Date(hike.date).toLocaleDateString('fr-FR') : hike.shape ? { ar: 'Aller-retour par le même chemin', boucle: 'Boucle : retour par un autre chemin', aller: 'Aller seul', retour: 'Retour seul' }[hike.shape] : hike.ar ? 'Aller-retour par le même chemin' : loop ? 'Boucle' : 'Le départ et l\'arrivée sont différents', hike.prof && hike.kind !== 'track' && `effort ${effort(m.total, hike.prof.up, hike.prof.down).toLowerCase()} (estimé)`].filter(Boolean).join(', ');
  describe();
  const canShape = hike.kind !== 'track' && hike.segs.length === 1 && (hike.ar || hike.base || !loop);
  const shapes = canShape && h('div.chips', { role: 'group', 'aria-label': 'Aller et retour' }, Object.entries(SHAPES).map(([k, t]) => h('button', { 'aria-pressed': String(shapeOf(hike) === k), onclick: async e => {
    if (shapeOf(hike) === k) return; const no = viewNo, b = e.currentTarget; for (const x of shapes.children) x.disabled = true; if (k === 'boucle') b.textContent = 'Recherche d\'un autre retour…';
    const id = hike.firstShape === k ? hike.base : (hike.base || hike.id) + '~' + k, x = await Hikes.get(id) || await reshape(hike, k).catch(() => null); if (no !== viewNo) return;
    if (x) return detail(x, back);
    for (const x of shapes.children) x.disabled = false; b.textContent = t; toast(navigator.onLine ? 'Pas d\'autre chemin de retour trouvé ici.' : 'Il faut Internet pour chercher un autre chemin de retour.');
  } }, t)));
  const start = hike.kind !== 'track' && h('button.btn.main.grow', { onclick: () => startNav(hike, back) }, 'Démarrer');
  render(h('button.back', { onclick: back }, '← Retour'), h('h1', 0, hike.name), type, shapes, hike.shape === 'boucle' && h('p.soft', 0, 'Aller en rose, retour en bleu.'),
    hike.segs.length > 1 && hike.kind === 'osm' && h('p.warn', 0, `Le tracé compte ${hike.segs.length} morceaux séparés dans OpenStreetMap (variantes ou trous). Vérifie-le sur la carte.`),
    hike.kind === 'calc' && h(hike.sac > 3 || hike.sac === null ? 'p.alert' : 'p.warn', 0, hike.sac === null ? 'Difficulté inconnue : ce tracé peut comporter des passages de haute montagne. Renseigne-toi avant de partir.' : hike.sac > 3 ? `Passages de haute montagne (cotation T${hike.sac}) : expérience et équipement nécessaires.` : `Tracé calculé, pas un circuit officiel. ${hike.sac === 3 ? 'Il comporte des passages exigeants (T3). ' : ''}Vérifie le balisage, la météo et l'enneigement.`),
    hike.short && h('p.alert', 0, `Le chemin s'arrête à environ ${km(hike.gap)} du sommet. La fin n'est pas un sentier connu : elle peut demander de l'escalade.`),
    !hike.short && hike.gap > 150 && h('p.soft', 0, `Le chemin s'arrête à environ ${km(hike.gap)} du point indiqué.`),
    fx, ch, h('div.row.block', 0, start, hike.kind !== 'track' && (!canShape || hike.shape === 'boucle') && h('button.btn', { onclick: async () => {
      Object.assign(hike, reversed(hike, m.total));
      if (hike.kept) await Hikes.put(hike); detail(hike, back);
    } }, 'Inverser le sens'), h('button.btn', { onclick: () => exportGPX(hike) }, 'Exporter en GPX')), off,
    hike.desc && h('p.block', 0, hike.desc), hike.url && h('p.block', 0, h('a', { href: hike.url, target: '_blank', rel: 'noopener noreferrer' }, 'Site officiel du sentier')));
  const no = viewNo; offlineBox(hike, off, back); autoBase(m.pts[0]);
  if (!hike.prof) try { hike.prof = await profile(hike); if (hike.kept) await Hikes.put(hike); } catch { if (no === viewNo) ch.replaceChildren(h('p.soft', 0, 'Relief indisponible pour le moment.')); return; }
  if (no !== viewNo) return; fx.replaceChildren(facts(hike, m)); describe(); ch.replaceChildren(chart(hike, m));
}
function offlineBox(hike, box, back) {
  const live = () => box.isConnected, redraw = () => live() && offlineBox(hike, box, back);
  const del = hike.kept && h('button.btn.bad', { onclick: async () => { if (!confirm(`Supprimer « ${hike.name} » et sa carte de cet appareil ?`)) return; await removeHike(hike); toast('Rando supprimée.'); back(); } }, 'Supprimer');
  if (job && job.id === hike.id) { box.replaceChildren(job.el); return; }
  if (hike.kind === 'track') { box.replaceChildren(del || ''); return; }
  if (hike.offline) {
    const o = hike.offline;
    box.replaceChildren(h(o.failed ? 'p.warn' : 'p.ok', 0, o.failed ? `Téléchargement incomplet : ${o.failed} morceaux de carte manquent.` : o.map ? `Disponible sans connexion, carte IGN comprise.` : hike.around ? 'Disponible sans connexion : tracé, chemins et cours d\'eau autour. L\'IGN n\'a pas de carte détaillée ici.' : 'Seul le tracé est disponible sans connexion : pas de carte détaillée ici.'),
      hike.around ? '' : h('p.soft', 0, 'Points d\'eau et refuges pas encore récupérés : le serveur gratuit est souvent saturé.'),
      h('div.row', 0, (o.failed || !hike.around) && h('button.btn', { onclick: () => download(hike, box, back) }, 'Compléter'), del));
    return;
  }
  const n = tilesFor(hike).length;
  box.replaceChildren(h('button.btn.dark.wide', { onclick: () => download(hike, box, back) }, 'Télécharger pour le mode sans connexion'),
    h('p.soft', { style: 'margin-top:8px' }, `Jusqu'à environ ${mo(n * 38000)}. À faire avant de partir, de préférence en Wi-Fi.`), del ? h('div.row', 0, del) : '');
}
async function download(hike, box, back) {
  if (job) return toast('Un téléchargement est déjà en cours.');
  if (!navigator.onLine) return toast('Il faut Internet pour télécharger la carte.');
  const ac = new AbortController(), bar = h('progress', { max: 1, value: 0, 'aria-label': 'Téléchargement' }), txt = h('p.soft', 0, 'Préparation…');
  job = { id: hike.id, el: h('div', 0, txt, bar, h('button.btn.block', { onclick: () => ac.abort() }, 'Annuler')) }; box.replaceChildren(job.el);
  try {
    navigator.storage?.persist?.().catch(() => { });
    if (!hike.prof) hike.prof = await profile(hike).catch(() => null);
    const ign = await ignCovers(measure(hike.segs).pts[0]);
    hike.kept = true; hike.date ||= Date.now(); await Hikes.put(hike);
    const near = hike.around ? null : surroundings(hike, !ign).catch(() => null);
    const r = ign ? await saveTiles(tilesFor(hike), (d, n) => { bar.value = d / n; txt.textContent = `Carte : ${fr(d)} sur ${fr(n)}`; }, ac.signal) : { failed: 0, bytes: 0 };
    if (ac.signal.aborted) throw new DOMException('', 'AbortError');
    hike.offline = { map: ign, failed: r.failed, bytes: (hike.offline?.bytes || 0) + r.bytes }; await Hikes.put(hike);
    if (near) { txt.textContent = 'Points d\'eau, abris et refuges…'; bar.removeAttribute('value'); const a = await Promise.race([near, new Promise(s => ac.signal.addEventListener('abort', () => s(null)))]); if (a) hike.around = a; }
    await Hikes.put(hike);
    toast(r.failed ? 'Téléchargement incomplet.' : ign || hike.around ? 'C\'est prêt : cette rando marche sans connexion.' : 'Seul le tracé a pu être enregistré.');
  } catch (e) { toast(e.name === 'AbortError' ? 'Téléchargement annulé.' : 'Téléchargement interrompu : ' + (e.message || 'réseau indisponible') + '.'); }
  job = null; if (box.isConnected) { offlineBox(hike, box, back); drawRoute(hike, false); }
}
async function removeHike(hike) {
  await Hikes.del(hike.id); if (hike.kind === 'track') return;
  const keep = new Set((await Hikes.all()).filter(x => x.kind !== 'track').flatMap(tilesFor)), c = await caches.open(TILES);
  await pool(tilesFor(hike).filter(u => !keep.has(u)), 20, u => c.delete(u));
  delete hike.kept; delete hike.offline; delete hike.around;
}
function exportGPX(hike) {
  const a = h('a', { href: URL.createObjectURL(new Blob([toGPX(hike)], { type: 'application/gpx+xml' })), download: hike.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim().slice(0, 60) + '.gpx' });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/* ---------- mes randos ---------- */
async function saved() {
  const no = ++viewNo, all = (await Hikes.all()).sort((a, b) => b.date - a.date); if (no !== viewNo || tab !== 'saved') return;
  const est = await navigator.storage?.estimate?.().catch(() => null); if (no !== viewNo) return;
  const item = x => { const m = measure(x.segs); return h('li', 0, h('button', { style: 'grid-template-columns:1fr auto', onclick: () => detail(x, () => go('saved')) }, h('span', 0, h('b', 0, x.name), h('small', 0, x.kind === 'track' ? new Date(x.date).toLocaleDateString('fr-FR') + ', ' + dur(x.took / 3600000) : x.offline && !x.offline.failed ? 'Disponible sans connexion' : 'Carte non téléchargée')), h('span.km', 0, km(m.total)))); };
  const plan = all.filter(x => x.kind !== 'track'), done = all.filter(x => x.kind === 'track');
  render(h('button.btn.wide', { onclick: () => $('#file').click() }, 'Importer un fichier GPX'),
    h('h2.block', 0, 'À faire'), plan.length ? h('ul.list', 0, plan.map(item)) : h('p.soft', 0, 'Aucune rando enregistrée. Ouvre un sentier dans « Explorer » et télécharge-le.'),
    done.length ? [h('h2.block', 0, 'Randos faites'), h('ul.list', 0, done.map(item))] : null,
    est && all.length ? h('p.soft.block', 0, `Espace utilisé : ${mo(est.usage)}.`) : null, versionLine());
}
$('#file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const x = fromGPX(await f.text(), f.name.replace(/\.gpx$/i, '')); x.kept = true; x.date = Date.now(); await Hikes.put(x); detail(x, () => go('saved')); } catch (err) { toast(err.message); }
};

/* ---------- créer ---------- */
const mk = { pts: [], legs: [], busy: false };
function create() {
  draft.clearLayers(); const segs = mk.legs.length ? [mk.legs.flatMap((l, i) => i ? l.slice(1) : l)] : [], m = measure(segs);
  if (segs.length) { L.polyline(segs, { color: '#fff', weight: 9, interactive: false }).addTo(draft); L.polyline(segs, { color: '#d6005c', weight: 5, interactive: false }).addTo(draft); }
  mk.pts.forEach((p, i) => L.circleMarker(p, { radius: 7, color: '#fff', weight: 3, fillColor: i ? '#d6005c' : '#1b1f1e', fillOpacity: 1, interactive: false }).addTo(draft));
  const c = segs.length ? climb(segs[0].map(p => p[2])) : null, nm = h('input', { type: 'text', placeholder: 'Nom du parcours', 'aria-label': 'Nom du parcours', value: mk.name || '', oninput: e => mk.name = e.target.value });
  render(h('h1', 0, 'Trace ton parcours'), h('p.soft', { style: 'margin-top:6px' }, mk.busy ? 'Calcul du chemin…' : !mk.pts.length ? 'Touche la carte pour placer le départ, puis les étapes. Le tracé suit les chemins existants.' : mk.pts.length === 1 ? 'Touche la carte pour placer l\'étape suivante.' : 'Continue d\'ajouter des étapes, ou enregistre.'),
    c && facts({ prof: c }, m),
    mk.pts.length ? h('div.row', 0, h('button.btn', { disabled: mk.busy, onclick: () => { mk.pts.pop(); mk.legs.pop(); create(); } }, 'Annuler le dernier point'), mk.pts.length > 1 && h('button.btn', { disabled: mk.busy, onclick: () => addPoint(mk.pts[0]) }, 'Revenir au départ')) : h('button.btn', { onclick: async () => { try { const p = me ? me.ll : await locate(); map.setView(p, 15); addPoint(p); } catch { } } }, 'Partir de ma position'),
    c && h('div.block', 0, nm, h('button.btn.main.wide', { style: 'margin-top:8px', disabled: mk.busy, onclick: async () => {
      const x = { id: 'moi-' + Date.now(), kind: 'moi', name: nm.value.trim() || 'Mon parcours', segs, kept: true, date: Date.now() };
      await Hikes.put(x); Object.assign(mk, { pts: [], legs: [], name: '' }); draft.clearLayers(); detail(x, () => go('saved'));
    } }, 'Enregistrer le parcours')));
}
async function addPoint(p) {
  if (mk.busy) return; if (!mk.pts.length) { mk.pts.push(p); return create(); }
  mk.busy = true; create();
  const from = mk.pts[mk.pts.length - 1], wait = () => new Promise(r => setTimeout(r, 1200));
  try { mk.legs.push(await routeOnPaths(from, p).catch(async () => { await wait(); return routeOnPaths(from, p); })); mk.pts.push(p); } catch { toast(navigator.onLine ? 'Aucun chemin trouvé jusqu\'à ce point.' : 'Il faut Internet pour tracer un parcours.'); }
  mk.busy = false; if (tab === 'create') create();
}
map.on('click', e => { toggleLayers(false); if (tab === 'create' && !nav && view.querySelector('h1')?.textContent === 'Trace ton parcours') addPoint([e.latlng.lat, e.latlng.lng]); });

/* ---------- boussole ---------- */
const compass = { h: null, bad: false, no: false, asked: false }; let aiming = 0;
const canAsk = () => typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function';
function onTurn(e) {
  let a = null; // iOS donne le cap directement ; ailleurs, seul un angle absolu (repéré sur le nord) est utilisable
  if (typeof e.webkitCompassHeading === 'number') { compass.bad = e.webkitCompassAccuracy < 0; if (!compass.bad) a = e.webkitCompassHeading; }
  else if (e.absolute && e.alpha != null) a = 360 - e.alpha;
  if (a == null) return;
  a += screen.orientation?.angle ?? window.orientation ?? 0; // téléphone tenu en largeur
  compass.h = compass.h == null ? (a + 360) % 360 : (compass.h + turn(compass.h, a) * .25 + 360) % 360;
  if (!aiming) aiming = requestAnimationFrame(() => { aiming = 0; aim(); });
}
const TURNS = ['deviceorientationabsolute', 'deviceorientation'];
function listenCompass() { for (const k of TURNS) { removeEventListener(k, onTurn); addEventListener(k, onTurn); } }
/* À appeler pendant un appui : l'iPhone n'affiche sa demande d'autorisation qu'à ce moment-là. */
async function askCompass(again) {
  if (!canAsk() || compass.h != null || (compass.asked && !again)) return;
  compass.asked = true;
  try {
    compass.no = await DeviceOrientationEvent.requestPermission() !== 'granted';
    if (!compass.no) listenCompass(); else if (again) toast('Boussole refusée. Ferme complètement Balise, rouvre-la, puis accepte l\'accès aux mouvements.');
  } catch { compass.asked = false; }
  aim();
}
listenCompass();
const ROSE = ['le nord', 'le nord-est', 'l\'est', 'le sud-est', 'le sud', 'le sud-ouest', 'l\'ouest', 'le nord-ouest'], toward = b => ROSE[Math.round(b / 45) % 8];
/* Compare la direction où l'on regarde (boussole, sinon direction de marche) avec celle du tracé. */
function aim() {
  const walk = nav && me ? heading(nav.track, me.ll) : null, dir = compass.h ?? me?.now ?? (walk ? (Math.atan2(walk[0], walk[1]) / rad + 360) % 360 : me?.course ?? null);
  const i = meMark?.getElement()?.querySelector('i'); let st = '';
  if (nav?.dial) {
    const { box, arrow, title, sub, ask } = nav.dial; box.hidden = nav.goal == null; ask.hidden = !(canAsk() && compass.h == null && !compass.bad);
    if (nav.goal != null) {
      const rel = dir == null ? null : turn(dir, nav.goal), w = Math.abs(rel), was = nav.side, k = (s, lim) => lim + (was === s ? 8 : 0); // marge : évite que le texte clignote
      const side = nav.side = rel == null ? '' : w <= k('ok', 35) ? 'ok' : w <= (was === 'bad' ? 112 : 120) ? 'turn' : 'bad'; st = side;
      box.className = 'dial dir-' + side; arrow.style.transform = `rotate(${rel ?? nav.goal}deg)`;
      const off = nav.off > 1, right = rel > 0 ? 'droite' : 'gauche';
      title.textContent = side === 'ok' ? off ? 'Le sentier est devant toi' : nav.wrong ? 'C\'est par là, tout droit' : 'Bon sens, tout droit' : side === 'turn' ? 'Tourne à ' + right : side === 'bad' ? 'Mauvais sens, demi-tour' : 'Va vers ' + toward(nav.goal);
      sub.textContent = compass.bad ? 'Boussole à calibrer : dessine un 8 avec le téléphone.' : compass.h != null ? `${off ? 'Sentier' : 'Suite du sentier'} vers ${toward(nav.goal)}` : dir != null ? 'D\'après ta marche, sans boussole.' : 'Avance un peu pour orienter la flèche.';
    }
  }
  if (i) { i.className = dir == null ? 'no' : 'dir-' + st; i.style.transform = `rotate(${(dir || 0) + map.getBearing()}deg)`; }
  if (headUp && compass.h != null && !map.touchGestures?._gesture && !map._animatingZoom && Math.abs(turn(-compass.h, map.getBearing())) > 1.5) setMapTurn(-compass.h);
}
/* Suit le même tracé dans l'autre sens, sans toucher à la rando enregistrée. */
const setTurn = () => { const i = turnIndex(nav.hike); nav.turnAt = i == null ? null : nav.m.cum[i]; nav.dest = nav.hike.kind === 'calc' ? (nav.hike.title || nav.hike.name).split(' depuis ')[0] : 'bout du sentier'; };
function turnBack() {
  if (nav.at == null || !me) return toast('Attends d\'être localisé sur le sentier.');
  const t = nav.m.total; nav.hike = reversed(nav.hike, t); nav.m = measure(nav.hike.segs); nav.home = !nav.home; setTurn();
  nav.at = nav.peak = t - nav.at; nav.wrong = false; drawRoute(nav.hike, false);
  const c = hikeProf(nav.hike) ? chart(nav.hike, nav.m) : null; if (nav.chart && c) nav.chart.replaceWith(c); nav.chart = c;
  persistNav(); navStep({ latitude: me.ll[0], longitude: me.ll[1], accuracy: me.acc, altitude: me.alt }, me.t); aim();
}

/* ---------- suivi GPS ---------- */
let lock = null; async function wake() { try { if (nav && document.visibilityState === 'visible') lock = await navigator.wakeLock?.request('screen'); } catch { } }
document.addEventListener('visibilitychange', () => { if (nav) { wake(); persistNav(); } });
let audio; function beep() { try { navigator.vibrate?.([300, 150, 300]); const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = 880; g.gain.value = .2; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + .4); } catch { } }
const persistNav = () => nav && State.set('nav', { hike: nav.hike, track: nav.track, at: nav.at, t0: nav.t0, home: nav.home });
async function startNav(hike, back, old) {
  if (!navigator.geolocation) return toast('Ce navigateur ne donne pas accès au GPS.');
  try { audio ||= new AudioContext(); audio.resume(); } catch { }
  askCompass(); over.clearLayers(); drawRoute(hike, false);
  nav = { hike, back, m: measure(hike.segs), track: old?.track || [], at: old?.at ?? null, t0: old?.t0 || Date.now(), off: 0, since: 0, peak: old?.at ?? null, home: old?.home || false }; setTurn();
  nav.line = L.polyline(nav.track.map(p => p.slice(0, 2)), { color: '#0b62d6', weight: 4, interactive: false }).addTo(over);
  $('#tabs').hidden = true; setSize('nav'); setFollow(true); wake(); startWatch(); persistNav(); navView(); if (me && Date.now() - me.t < 15000) navStep({ latitude: me.ll[0], longitude: me.ll[1], accuracy: me.acc, altitude: me.alt }, me.t);
}
function navView() {
  const d = k => h('div', 0, h('dt', 0, k), nav[k] = h('dd', 0, '–')); nav.msg = h('div', { role: 'alert' }, h('p.soft', 0, 'Recherche du signal GPS…'));
  nav.chart = hikeProf(nav.hike) && chart(nav.hike, nav.m);
  const face = h('div.face'); face.innerHTML = '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 5 39 41 24 33 9 41Z"/></svg>';
  const title = h('b'), sub = h('span'), ask = h('button.btn.wide', { hidden: true, style: 'margin-bottom:12px', onclick: () => askCompass(true) }, 'Activer la boussole');
  nav.dial = { box: h('div.dial', { hidden: true }, face, h('div', 0, title, sub)), arrow: face.firstChild, title, sub, ask };
  nav.leg = h('p.leg', { hidden: true }); nav.back = h('button.btn.wide', { style: 'margin-bottom:10px', onclick: turnBack }, 'Rentrer au départ');
  render(nav.msg, nav.dial.box, ask, nav.leg, h('h2', 0, nav.hike.name), h('dl.big', 0, d('Restant'), d('Montée restante'), d('Parcouru'), d('Temps')),
    nav.back, h('button.btn.dark.wide', { onclick: stopNav }, 'Terminer'), nav.chart,
    h('p.soft.block', 0, 'Garde l\'écran allumé : un navigateur coupe le GPS quand le téléphone est verrouillé. Une batterie externe est utile.'));
  nav.tick = setInterval(() => { nav.Temps.textContent = dur((Date.now() - nav.t0) / 3600000); }, 5000); nav.Temps.textContent = dur((Date.now() - nav.t0) / 3600000);
  nav.Parcouru.textContent = km(lineLen(nav.track));
}
const hikeProf = x => x.prof && x.prof.pr.length > 1;
function navStep(c, t) {
  const p = [c.latitude, c.longitude], say = (s, cls = 'p.soft') => nav.msg.replaceChildren(h(cls, 0, s));
  if (c.accuracy > 60) return say(`Signal GPS faible (± ${fr(c.accuracy)} m)…`);
  const last = nav.track[nav.track.length - 1];
  if (!last || dist(last, p) > Math.max(6, c.accuracy * .4)) {
    nav.track.push([p[0], p[1], c.altitude == null ? null : Math.round(c.altitude), t]); nav.line.addLatLng(p); if (nav.track.length % 5 === 0) persistNav();
    nav.Parcouru.textContent = km(lineLen(nav.track));
  }
  const r = project(nav.m, p, nav.at, heading(nav.track, p)); if (!r) return;
  if (r.off > 50 + c.accuracy * .5) {
    nav.off++; if (nav.off < 2) return;
    if (Date.now() - nav.since > 30000) { beep(); nav.since = Date.now(); }
    nav.goal = bearing(p, pointAt(nav.m, r.at));
    return say(`Tu es à ${km(r.off)} du sentier. Il est vers ${toward(nav.goal)}.`, 'p.alert');
  }
  nav.off = 0; nav.since = 0; nav.at = r.at; const left = nav.m.total - r.at;
  nav.Restant.textContent = km(left); if (hikeProf(nav.hike)) nav['Montée restante'].textContent = '+' + fr(climbPr(nav.hike.prof.pr.filter(q => q[0] >= r.at)).up) + ' m';
  nav.chart && nav.chart.at(r.at);
  const T = nav.turnAt, coming = T != null ? r.at > T : nav.home || nav.hike.shape === 'retour'; // sur le chemin du retour ?
  nav.leg.hidden = left < 40; nav.leg.textContent = T != null && Math.abs(r.at - T) < 30 ? `${nav.dest} : tu y es. Le retour commence ici.` : coming ? `Retour : ${km(left)} jusqu'au départ` : `Aller : ${km((T ?? nav.m.total) - r.at)} jusqu'à l'arrivée (${nav.dest})`;
  nav.back.textContent = coming ? 'Repartir dans l\'autre sens' : 'Rentrer au départ'; nav.back.classList.toggle('main', left < 40 && !coming);
  if (left < 40) { nav.goal = null; nav.wrong = false; return say(coming || T != null ? 'Arrivée !' : 'Arrivée ! Touche « Rentrer au départ » pour suivre le retour.', 'p.ok'); }
  nav.goal = routeBearing(nav.m, p, r.at);
  // On recule sur le tracé : `peak` est le point le plus avancé, puis le plus reculé une fois l'alerte donnée.
  if (nav.peak == null) nav.peak = r.at;
  if (!nav.wrong) { nav.peak = Math.max(nav.peak, r.at); if (nav.peak - r.at > Math.max(40, c.accuracy * 1.5)) { nav.wrong = true; nav.peak = r.at; beep(); } }
  else { nav.peak = Math.min(nav.peak, r.at); if (r.at - nav.peak > 20) { nav.wrong = false; nav.peak = r.at; } }
  if (!nav.wrong) return nav.msg.replaceChildren();
  if (!nav.msg.querySelector('button')) nav.msg.replaceChildren(h('p.alert', 0, 'Tu marches dans le mauvais sens du tracé.'), h('button.btn.wide', { style: 'margin-bottom:10px', onclick: turnBack }, 'Suivre dans l\'autre sens'));
}
async function stopNav() {
  if (!confirm('Terminer cette rando ?')) return;
  const n = nav; clearInterval(n.tick); nav = null; aim(); lock?.release?.().catch(() => { }); setFollow(false); $('#tabs').hidden = false; if (watch != null) { navigator.geolocation.clearWatch(watch); watch = null; }
  await State.del('nav'); over.clearLayers();
  if (lineLen(n.track) < 100) { toast('Trajet trop court pour être gardé.'); return detail(n.hike, n.back); }
  const zs = n.track.map(p => p[2]), x = { id: 'track-' + n.t0, kind: 'track', name: n.hike.name, segs: [n.track.map(p => p[2] == null ? (zs[0] == null ? [p[0], p[1], undefined, p[3]] : [p[0], p[1], zs.find(z => z != null), p[3]]) : p)], date: n.t0, took: Date.now() - n.t0, kept: true };
  await Hikes.put(x); toast('Rando enregistrée dans « Mes randos ».'); go('saved');
}

/* ---------- mises à jour ---------- */
/* La nouvelle version s'installe seule. Si on n'a encore rien fait, la page se recharge ; sinon un bandeau le propose. */
let reg = null;
async function updates() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  const known = !!navigator.serviceWorker.controller; let used = false;
  addEventListener('pointerdown', () => { used = true; }, { once: true });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!known) return; if (!used && !nav && !job) location.reload(); else $('#update').hidden = false; });
  $('#update').onclick = () => { if (job) return toast('Attends la fin du téléchargement.'); location.reload(); };
  try { reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }); } catch { return; }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => { }); });
}
async function checkUpdate(e) {
  const b = e.currentTarget; if (!navigator.onLine) return toast('Il faut Internet pour chercher une mise à jour.');
  b.disabled = true; b.textContent = 'Vérification…';
  try { await reg.update(); toast(reg.installing || reg.waiting ? 'Nouvelle version trouvée, installation…' : 'Tu as la dernière version.'); } catch { toast('Vérification impossible pour le moment.'); }
  b.disabled = false; b.textContent = 'Chercher une mise à jour';
}
const versionLine = () => h('p.soft.block', 0, `Balise, version ${VERSION}. `, h('button.link', { onclick: checkUpdate }, 'Chercher une mise à jour'));

/* ---------- démarrage ---------- */
(async () => {
  updates();
  const old = await State.get('nav').catch(() => null);
  go(navigator.onLine ? 'explore' : 'saved');
  if (old) { startNav(old.hike, () => go('saved'), old); toast('Rando en cours reprise.'); return; }
  try { if ((await navigator.permissions.query({ name: 'geolocation' })).state === 'granted') { const p = await locate(); if (navigator.onLine && !ex.center && !ex.open && !nav && tab === 'explore') runSearch(p, 'ta position'); } } catch { }
})();
