'use strict';
/* ---------- géométrie : les points sont [lat, lon, altitude?] ---------- */
const R = 6371008.8, rad = Math.PI / 180;
function dist(a, b) {
  const x = (b[1] - a[1]) * rad * Math.cos((a[0] + b[0]) / 2 * rad), y = (b[0] - a[0]) * rad;
  return Math.hypot(x, y) * R;
}
const lineLen = p => { let s = 0; for (let i = 1; i < p.length; i++) s += dist(p[i - 1], p[i]); return s; };
const toMerc = (lat, lon) => [lon * 20037508.34 / 180, Math.log(Math.tan((90 + lat) * rad / 2)) / rad * 20037508.34 / 180];
const fromMerc = ([x, y]) => [Math.atan(Math.exp(y / 20037508.34 * Math.PI)) * 360 / Math.PI - 90, x / 20037508.34 * 180];

/* Met bout à bout les tronçons OSM. Un trou > 30 m ouvre un nouveau segment. */
function stitch(ways) {
  const segs = []; let cur = null;
  ways.forEach((w, i) => {
    if (w.length < 2) return;
    const a = w[0], b = w[w.length - 1];
    if (cur) {
      let e = cur[cur.length - 1];
      if (cur.one && Math.min(dist(e, a), dist(e, b)) > 30 && Math.min(dist(cur[0], a), dist(cur[0], b)) <= 30) { cur.reverse(); e = cur[cur.length - 1]; }
      const da = dist(e, a), db = dist(e, b);
      if (Math.min(da, db) <= 30) { cur.push(...(da <= db ? w : [...w].reverse()).slice(1)); cur.one = false; return; }
    }
    cur = [...w]; cur.one = true; segs.push(cur);
  });
  return segs.map(s => [...s]);
}
const flip = segs => [...segs].reverse().map(s => [...s].reverse());
/* Distances cumulées ; les trous entre segments ne comptent pas. */
function measure(segs) {
  const pts = [], cum = [], seg = []; let d = 0;
  segs.forEach((s, k) => s.forEach((p, i) => { if (i) d += dist(s[i - 1], p); pts.push(p); cum.push(d); seg.push(k); }));
  return { pts, cum, seg, total: d };
}
function pointAt(m, d) {
  let lo = 0, hi = m.cum.length - 1;
  while (lo < hi) { const c = (lo + hi) >> 1; m.cum[c] < d ? lo = c + 1 : hi = c; }
  if (!lo) return m.pts[0];
  const a = m.pts[lo - 1], b = m.pts[lo], l = m.cum[lo] - m.cum[lo - 1], t = l ? (d - m.cum[lo - 1]) / l : 0;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
/* Cap de a vers b, en degrés depuis le nord. */
const bearing = (a, b) => (Math.atan2((b[1] - a[1]) * Math.cos(a[0] * rad), b[0] - a[0]) / rad + 360) % 360;
/* Écart signé entre deux caps, de -180 (gauche) à 180 (droite). */
const turn = (from, to) => ((to - from) % 360 + 540) % 360 - 180;
/* Cap à suivre depuis p : vise le tracé un peu plus loin ; dans un lacet serré, prend la direction du tracé. */
function routeBearing(m, p, at, ahead = 30) {
  const end = Math.min(m.total, at + ahead), g = pointAt(m, end);
  return dist(p, g) >= 12 ? bearing(p, g) : bearing(pointAt(m, Math.max(0, Math.min(at, m.total - 15))), pointAt(m, Math.min(m.total, at + 15)));
}
/* Sens de marche : direction depuis le dernier point du trajet situé à 15 m ou plus. */
function heading(track, p) {
  for (let i = track.length - 1; i >= 0 && i > track.length - 40; i--) {
    const q = track[i], d = dist(q, p); if (d >= 15) return [(p[1] - q[1]) * Math.cos(p[0] * rad) * rad * R / d, (p[0] - q[0]) * rad * R / d];
  }
  return null;
}
/* Projection sur le tracé. `last` = avancement précédent : départage les boucles et allers-retours. */
function project(m, p, last, dir) {
  const k = Math.cos(p[0] * rad) * rad * R, q = rad * R, c = []; let best = Infinity;
  for (let i = 1; i < m.pts.length; i++) {
    if (m.seg[i] !== m.seg[i - 1]) continue;
    const a = m.pts[i - 1], b = m.pts[i], ax = (a[1] - p[1]) * k, ay = (a[0] - p[0]) * q, bx = (b[1] - a[1]) * k, by = (b[0] - a[0]) * q;
    const l = bx * bx + by * by, t = l ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / l)) : 0;
    const off = Math.hypot(ax + bx * t, ay + by * t);
    if (off < best) best = off;
    const back = dir && l && (bx * dir[0] + by * dir[1]) / Math.sqrt(l) < -.3;
    c.push([off, m.cum[i - 1] + (m.cum[i] - m.cum[i - 1]) * t, back]);
  }
  let r = null, score = Infinity;
  for (const [off, at, back] of c) {
    if (off > best + 20) continue;
    const s = last == null ? off + at : (at < last ? 3 * (last - at) : at - last) + off + (back ? 150 : 0);
    if (s < score) { score = s; r = { off, at }; }
  }
  return r;
}
/* Dénivelé avec un seuil de 5 m pour ignorer le bruit du relief. */
function climb(eles) {
  let up = 0, down = 0, ref = null;
  for (const e of eles) {
    if (e == null) continue;
    if (ref == null) { ref = e; continue; }
    if (e - ref >= 5) { up += e - ref; ref = e; } else if (ref - e >= 5) { down += ref - e; ref = e; }
  }
  return { up: Math.round(up), down: Math.round(down) };
}
/* pr = [distance, altitude, n° de segment] : les sauts entre segments ne sont pas du dénivelé. */
function climbPr(pr) {
  const by = {}; for (const q of pr) (by[q[2]] ||= []).push(q[1]);
  return Object.values(by).map(climb).reduce((a, b) => ({ up: a.up + b.up, down: a.down + b.down }), { up: 0, down: 0 });
}
function hikeTime(len, up, down) { const h = len / 4000, v = up / 300 + down / 500; return Math.max(h, v) + Math.min(h, v) / 2; }
function effort(len, up, down) { const e = len / 1000 + up / 100 + down / 300; return e < 9 ? 'Facile' : e < 18 ? 'Moyen' : e < 28 ? 'Soutenu' : 'Difficile'; }

/* ---------- réseau ---------- */
async function getJSON(url, opt = {}, ms = 20000) {
  const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function pool(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}
const WMT = 'https://hiking.waymarkedtrails.org/api/v1';
const symbolURL = id => `${WMT}/symbols/id/${encodeURIComponent(id)}.svg`;
/* L'API plafonne à 100 résultats : on redécoupe la zone quand on touche la limite. */
async function listRoutes(b, depth = 0) {
  const r = (await getJSON(`${WMT}/list/by_area?bbox=${b.map(Math.round)}&limit=100`)).results;
  if (r.length < 100 || depth > 1) return r;
  const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2, seen = new Map();
  for (const q of [[b[0], b[1], mx, my], [mx, b[1], b[2], my], [b[0], my, mx, b[3]], [mx, my, b[2], b[3]]])
    for (const x of await listRoutes(q, depth + 1)) seen.set(x.id, x);
  return [...seen.values()];
}
async function searchArea(center, radius) {
  const [x, y] = toMerc(...center), s = radius * 1.35 / Math.cos(center[0] * rad), b = [x - s, y - s, x + s, y + s];
  // NDS = simples tronçons du réseau de poteaux, sans itinéraire à suivre
  const routes = (await listRoutes(b)).filter(r => r.group !== 'NDS' && (r.name || r.ref || r.itinerary));
  const out = [];
  const chunks = []; for (let i = 0; i < routes.length; i += 50) chunks.push(routes.slice(i, i + 50));
  await pool(chunks, 2, async ch => {
    const g = await getJSON(`${WMT}/list/segments?bbox=${b.map(Math.round)}&relations=${ch.map(r => r.id)}`);
    for (const f of g.features) {
      const r = ch.find(c => c.id === f.id); if (!r || !f.geometry) continue;
      const raw = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
      const cut = raw.some(l => l.some(p => p[0] < b[0] + 5 || p[1] < b[1] + 5 || p[0] > b[2] - 5 || p[1] > b[3] - 5));
      const lines = raw.map(l => l.map(fromMerc));
      let near = Infinity; for (const l of lines) { const m = measure([l]), pr = project(m, center); if (pr && pr.off < near) near = pr.off; }
      if (near > radius) continue;
      // tracé simplifié par le serveur : environ 10 % plus court que le réel
      const len = lines.reduce((t, l) => t + lineLen(l), 0) * 1.1;
      if (!cut && len < 300) continue; // relation OSM à peine commencée
      out.push({ id: r.id, name: r.name || (r.itinerary ? r.itinerary.join(' – ') : r.ref), ref: r.ref, group: r.group, symbol: r.symbol_id, lines, near, cut, len });
    }
  });
  return out.sort((a, b) => a.near - b.near);
}
async function loadRoute(id) {
  const d = await getJSON(`${WMT}/details/relation/${id}`, {}, 60000), ways = [];
  (function walk(n) {
    if (n.geometry) { ways.push(n.geometry.coordinates.map(fromMerc)); return; }
    for (const c of n.forward || n.ways || n.main || []) walk(c);
  })(d.route);
  const segs = stitch(ways);
  if (!segs.length) throw new Error('Tracé vide');
  const t = d.tags || {};
  return {
    id: 'osm-' + id, name: d.name || (d.itinerary ? d.itinerary.join(' – ') : d.ref) || 'Sentier balisé', ref: d.ref, symbol: d.symbol_id, kind: 'osm',
    desc: t['description:fr'] || t.description || '', url: /^https?:\/\//.test(d.url || '') ? d.url : '', segs
  };
}
/* Altitudes : IGN en France, Open-Meteo ailleurs. */
async function altitudes(P) {
  const get = async ign => {
    const z = [], size = ign ? 140 : 100;
    for (let i = 0; i < P.length; i += size) {
      const c = P.slice(i, i + size), la = c.map(p => p[0].toFixed(5)), lo = c.map(p => p[1].toFixed(5));
      const v = ign ? (await getJSON(`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=${lo.join('|')}&lat=${la.join('|')}&resource=ign_rge_alti_wld&delimiter=|&zonly=true`)).elevations
        : (await getJSON(`https://api.open-meteo.com/v1/elevation?latitude=${la}&longitude=${lo}`)).elevation;
      if (v.some(e => e < -500)) throw new Error('hors couverture');
      z.push(...v);
    }
    return z;
  };
  try { return await get(true); } catch { return get(false); }
}
async function profile(h) {
  const m = measure(h.segs), n = Math.max(2, Math.min(400, Math.ceil(m.total / 40)));
  if (m.pts.every(p => p[2] != null)) {
    const step = Math.max(1, Math.floor(m.pts.length / 600)), pr = [];
    for (let i = 0; i < m.pts.length; i += step) pr.push([m.cum[i], m.pts[i][2], m.seg[i]]);
    return { pr, ...climbPr(m.pts.map((p, i) => [0, p[2], m.seg[i]])) };
  }
  const ds = Array.from({ length: n }, (_, i) => m.total * i / (n - 1)), z = await altitudes(ds.map(d => pointAt(m, d)));
  let j = 0; const pr = ds.map((d, i) => { while (j < m.cum.length - 1 && m.cum[j] < d) j++; return [d, Math.round(z[i]), m.seg[j]]; });
  return { pr, ...climbPr(pr) };
}
async function routeOnPaths(a, b, full, prof = 'hiking-mountain', alt = 0, avoid = '') {
  const g = await getJSON(`https://brouter.de/brouter?lonlats=${a[1].toFixed(6)},${a[0].toFixed(6)}|${b[1].toFixed(6)},${b[0].toFixed(6)}&profile=${prof}&alternativeidx=${alt}&format=geojson${avoid && '&nogos=' + avoid}`);
  const l = g.features[0].geometry.coordinates.map(c => [c[1], c[0], c[2]]);
  if (l.length < 2) throw new Error('trop court');
  return full ? { l, sac: hardest(g.features[0].properties.messages) } : l;
}
/* Cotation la plus haute rencontrée (T1 à T6), d'après les tags OSM du tracé. */
const SAC = ['hiking', 'mountain_hiking', 'demanding_mountain_hiking', 'alpine_hiking', 'demanding_alpine_hiking', 'difficult_alpine_hiking'];
const hardest = rows => Math.max(0, ...(rows || []).map(r => { const m = /sac_scale=(\w+)/.exec(r.join(' ')); return m ? SAC.indexOf(m[1]) + 1 : 0; }));

/* ---------- lieux et destinations ---------- */
const KINDS = {
  lac: ['Lac', ['water:lake', 'natural:water', 'water:pond', 'water:reservoir']], sommet: ['Sommet', ['natural:peak', 'natural:volcano']], refuge: ['Refuge ou cabane', ['tourism:alpine_hut', 'tourism:wilderness_hut']],
  col: ['Col', ['natural:saddle', 'mountain_pass:yes']], cascade: ['Cascade', ['waterway:waterfall']], vue: ['Point de vue', ['tourism:viewpoint']]
};
const kindOf = (k, v) => Object.keys(KINDS).find(n => KINDS[n][1].includes(`${k}:${v}`)) || (['water', 'natural', 'mountain_pass'].includes(k) ? 'autre' : null);
/* Nominatim (OSM, monde) : une requête par seconde au plus, c'est sa règle d'usage. */
let nomQ = Promise.resolve();
function nominatim(params) {
  const run = nomQ.then(() => getJSON('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ format: 'jsonv2', 'accept-language': 'fr', ...params }), {}, 12000));
  nomQ = run.catch(() => { }).then(() => new Promise(r => setTimeout(r, 1050)));
  return run.then(l => l.map(x => ({ name: x.name || '', p: [+x.lat, +x.lon], kind: kindOf(x.category, x.type), type: x.type, where: x.display_name.split(', ').slice(x.name ? 1 : 0).join(', ') })));
}
/* Moteur IGN : tolère les fautes de frappe. */
async function ignSearch(q, near) {
  const j = await getJSON('https://data.geopf.fr/geocodage/search?' + new URLSearchParams({ q, index: 'poi', limit: 6, ...(near ? { lat: near[0].toFixed(2), lon: near[1].toFixed(2) } : {}) }), {}, 12000);
  return j.features.map(f => {
    const p = f.properties, c = (p.category || []).join(' '), g = f.geometry.coordinates;
    const kind = /lac|retenue|plan d'eau/.test(c) ? 'lac' : /sommet|pic|volcan/.test(c) ? 'sommet' : /refuge|abri/.test(c) ? 'refuge' : /\bcol\b/.test(c) ? 'col' : /cascade/.test(c) ? 'cascade' : /point de vue/.test(c) ? 'vue' : /détail orographique|\bbaie\b/.test(c) ? 'autre' : null; // plateau, gorge, crête, calanque
    return { name: p.toponym || (p.name || [''])[0], p: [g[1], g[0]], kind, where: (p.city || []).slice(0, 1).join() };
  }).filter(x => x.name);
}
/* Ressemblance entre ce qui est tapé et un nom de lieu : 1 = tous les mots y sont, 0 = aucun. Une ou deux lettres d'écart sont permises. */
const words = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').split(/[^a-z0-9]+/).filter(w => w && !/^(l|d|le|la|les|de|du|des|a|au|aux|en|et|sur|sous)$/.test(w));
function typo(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) row = row.reduce((r, _, k) => { r.push(k ? Math.min(row[k] + 1, r[k - 1] + 1, row[k - 1] + (a[i - 1] === b[k - 1] ? 0 : 1)) : i); return r; }, []);
  return row[b.length];
}
function alike(q, x) {
  const Q = words(q), N = words(x.name), W = words(x.where || ''); if (!Q.length) return 0;
  const best = (w, l) => Math.max(0, ...l.map(n => n === w ? 1 : typo(w, n) <= (w.length > 6 ? 2 : w.length > 3 ? 1 : 0) ? .85 : 0));
  if (!Q.some(w => best(w, N))) return 0; // la commune seule ne suffit pas
  return Q.reduce((t, w) => t + Math.max(best(w, N), best(w, W) * .8), 0) / Q.length;
}
/* OpenStreetMap et l'IGN ensemble, classés par ressemblance. `sure` : assez clair pour ouvrir le lieu sans demander. */
async function findPlace(q, near) {
  const r = await lookup(q, near), cut = q.replace(/(^|\s)([dl])(?=[aeiouyhéèêâî]\S{3})/gi, "$1$2'"); // « demparis » : apostrophe oubliée
  if (cut === q || (r[0] && r[0].fit >= .75)) return r;
  const r2 = await lookup(cut, near).catch(() => []); return r2[0] && r2[0].fit >= .75 ? r2 : r;
}
async function lookup(q, near) {
  let failed = 0; const miss = () => { failed++; return []; };
  const [osm, a, b] = await Promise.all([nominatim({ limit: 6, q }).catch(miss), ignSearch(q).catch(miss), near ? ignSearch(q, near).catch(() => []) : []]);
  if (failed > 1 && !b.length) throw new Error('recherche indisponible');
  const Q = words(q).join(' ');
  let r = [...osm, ...a, ...b].map((x, i) => { const y = { ...x, name: x.name || (x.where || '').split(',')[0] }; y.fit = alike(q, y); y.exact = words(y.name).join(' ') === Q; y.rank = y.fit + (y.kind ? .2 : 0) + (y.exact ? .2 : 0) + (i < osm.length ? .05 : 0) - i * .001; return y; });
  const top = Math.max(0, ...r.map(x => x.fit));
  // un nom qui ressemble vraiment écarte les autres ; sinon on garde les réponses d'OpenStreetMap, qui connaît les surnoms et les noms étrangers
  r = r.filter((x, i) => top >= .75 ? x.fit >= Math.max(.6, top - .2) : i < osm.length || x.fit >= .5).sort((x, y) => y.rank - x.rank);
  // le même lieu apparaît souvent plusieurs fois (le lac et son poteau) : on garde la vraie destination
  const same = (x, y) => words(x.name).join(' ') === words(y.name).join(' ') && dist(x.p, y.p) < (x.kind && y.kind && x.kind !== 'autre' && y.kind !== 'autre' ? 2000 : 6000);
  r = r.filter((x, i) => !r.slice(0, i).some(y => same(x, y))).slice(0, 8);
  r.sure = !!r.length && r[0].fit >= .75 && (r.length === 1 || r[0].exact && !!r[0].kind && words(q).length > 1 && !r.slice(1).some(x => x.exact));
  return r;
}
/* IGN BD TOPO : rapide et complet en France. Vide ailleurs. */
async function ign(type, filter, c, radius) {
  const dy = radius / 111195, dx = dy / Math.cos(c[0] * rad), box = [c[0] - dy, c[1] - dx, c[0] + dy, c[1] + dx].map(v => v.toFixed(5));
  const j = await getJSON('https://data.geopf.fr/wfs?' + new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'BDTOPO_V3:' + type, OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:4326', COUNT: 1000, CQL_FILTER: `BBOX(geometrie,${box}) AND ${filter}` }));
  return j.features.filter(f => f.geometry).map(f => {
    let g = f.geometry.coordinates; while (Array.isArray(g[0]) && Array.isArray(g[0][0])) g = g[0];
    if (!Array.isArray(g[0])) g = [g];
    const n = g.length, p = [g.reduce((t, q) => t + q[1], 0) / n, g.reduce((t, q) => t + q[0], 0) / n], name = f.properties.toponyme || '';
    return { name: name.charAt(0).toUpperCase() + name.slice(1), nature: f.properties.nature, detail: f.properties.nature_detaillee || '', weight: +f.properties.importance || 5, p, d: dist(p, c) };
  }).filter(x => x.d <= radius);
}
const around = (q, c, radius) => {
  const dy = radius / 111195, dx = dy / Math.cos(c[0] * rad);
  return nominatim({ q, limit: 40, bounded: 1, viewbox: [c[1] - dx, c[0] + dy, c[1] + dx, c[0] - dy].map(v => v.toFixed(4)) }).then(l => l.map(x => ({ ...x, d: dist(x.p, c) })).filter(x => x.d <= radius));
};
async function destinations(center, radius) {
  const NAT = { Sommet: 'sommet', Pic: 'sommet', Volcan: 'sommet', Col: 'col', Refuge: 'refuge', 'Abri de montagne': 'refuge', 'Point de vue': 'vue', Cascade: 'cascade' }, named = ' AND toponyme IS NOT NULL';
  const jobs = [['plan_d_eau', "nature IN ('Lac','Retenue','Retenue-barrage')"], ['detail_orographique', "nature IN ('Sommet','Col','Pic','Volcan')"], ['zone_d_activite_ou_d_interet', "nature IN ('Refuge','Abri de montagne','Point de vue')"], ['detail_hydrographique', "nature='Cascade'"]];
  const got = await Promise.all(jobs.map(([t, q]) => ign(t, q + named, center, radius).catch(() => null)));
  let out = got.flatMap(l => l || []).map(x => ({ ...x, kind: NAT[x.nature] || 'lac' })), ok = got.some(Boolean);
  if (out.length < 3) for (const q of ['lake', 'peak', 'alpine hut', 'waterfall'])
    try { out.push(...(await around(q, center, radius)).filter(x => KINDS[x.kind])); ok = true; } catch { }
  if (!ok) throw new Error('lieux indisponibles');
  out = out.filter(x => x.name && x.d <= radius).sort((a, b) => a.d - b.d);
  return out.filter((x, i) => !out.slice(0, i).some(y => y.name.toLowerCase() === x.name.toLowerCase() && dist(x.p, y.p) < 800));
}
/* Départs possibles : parkings IGN et OSM réunis ; à défaut villages et gares.
   On garde ceux qui promettent la marche la moins fatigante, en couvrant tous les versants. */
const within = (ms, p) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('trop lent')), ms))]);
async function trailheads(p, R0 = 9000) {
  const bad = /priv|crèche|école|client|résident|hôpital|mairie/i, none = () => [], ask = (t, q) => retry(() => ign(t, q, p, R0), 2).catch(none);
  const [park, osm, lieux, hab, cols] = await Promise.all([ask('equipement_de_transport', "nature='Parking'"), within(6000, around('parking', p, R0)).catch(none), ask('lieu_dit_non_habite', "nature='Lieu-dit non habité'"), ask('zone_d_habitation', 'toponyme IS NOT NULL'), ask('detail_orographique', "nature='Col' AND toponyme IS NOT NULL")]);
  let all = [...park, ...osm].filter(x => !bad.test(x.name));
  for (const q of ['village', 'station']) if (all.length < 3) all.push(...(await around(q, p, R0).catch(none)).filter(x => !bad.test(x.name)));
  if (all.length < 3 && R0 < 14000) return trailheads(p, 14000);
  if (!all.length) throw new Error('départs indisponibles');
  // un seul parking par groupe de voisins, de préférence nommé ou signalé comme touristique
  const worth = x => (x.name ? 2 : 0) + (/touristique/i.test(x.detail) ? 1 : 0), lots = [];
  for (const x of all.sort((a, b) => worth(b) - worth(a) || a.d - b.d)) if (!lots.some(y => dist(x.p, y.p) < 350)) lots.push(x);
  const near = lots.sort((a, b) => a.d - b.d).slice(0, 120), z = await within(8000, altitudes([p, ...near.map(x => x.p)])).catch(() => null);
  near.forEach((x, i) => { x.z = z && z[i + 1]; x.guess = x.d * 2.2 + (z ? Math.abs(z[0] - x.z) * 4 : 0) - (worth(x) ? 600 : 0); x.side = Math.floor(bearing(p, x.p) / 45); });
  const kept = []; near.sort((a, b) => a.guess - b.guess);
  for (const max of [2, 99]) for (const x of near) if (kept.length < 10 && !kept.some(y => dist(x.p, y.p) < 600) && kept.filter(y => y.side === x.side).length < max) kept.push(x);
  const names = [...hab, ...lieux, ...cols.filter(x => x.weight < 4)].filter(x => x.name && x.nature !== 'Bois' && x.nature !== 'Ruines');
  for (const x of kept) {
    const n = x.name ? null : names.map(y => [dist(y.p, x.p), y.weight, y.name]).filter(y => y[0] < 1500).map(y => [(y[0] + 150) * 1.4 ** y[1], 0, y[2]]).sort((a, b) => a[0] - b[0])[0]; // proche, mais surtout connu (note de l'IGN)
    x.name = x.name || (n ? n[2] : (x.where || '').split(',')[0] || 'un parking') + ' (parking)';
  }
  for (const x of kept) x.label = x.z != null && kept.some(y => y !== x && y.name === x.name) ? x.name.replace(/\)$/, `, ${Math.round(x.z)} m)`) : x.name;
  return kept.map(x => ({ name: x.label, p: x.p, d: x.d }));
}
/* Départ choisi par son nom : le lieu de ce nom le plus proche de la destination. */
async function startNamed(q, dest) {
  for (const t of new Set([q, q.replace(/^(la|le|les|l['’])\s*/i, '')])) {
    const l = [...await around(t, dest.p, 16000).catch(() => []), ...await ignSearch(t, dest.p).catch(() => [])].map(x => ({ ...x, d: dist(x.p, dest.p) })).filter(x => x.name && x.d < 16000 && x.d > 200);
    const w = s => s.normalize('NFD').replace(/[^a-z ]/gi, '').toLowerCase().replace(/^(la|le|les|l) ?\b/, '').trim(), n = w(t);
    const rank = x => { const m = w(x.name); return m === n ? 0 : m.startsWith(n) ? 1 : m.includes(n) ? 2 : 3; }; // le nom exact d'abord
    if (l.length) return l.sort((a, b) => rank(a) - rank(b) || a.d - b.d)[0];
  }
  return null;
}
async function retry(fn, n = 3) { for (let i = 1; ; i++) try { return await fn(i); } catch (e) { if (i >= n) throw e; await new Promise(r => setTimeout(r, 900 * i)); } }
async function wayTo(dest, start, alt = 0, tries = 3) {
  let spare = false; // le profil de secours ne transmet pas la cotation des sentiers
  const { l, sac } = await (alt ? routeOnPaths(start.p, dest.p, true, undefined, alt) : retry(i => { spare = i > 2; return routeOnPaths(start.p, dest.p, true, spare ? 'trekking' : undefined); }, tries)), len = lineLen(l), gap = dist(l[l.length - 1], dest.p);
  // centre d'un grand lac : le chemin s'arrête à la rive
  if (gap > (dest.kind === 'autre' ? 1500 : dest.kind === 'lac' ? 800 : 250) || len < 300 || len > 16000) return null;
  const short = dest.kind === 'sommet' && gap > 40; // le chemin s'arrête sous le sommet
  const seg = [...l, ...[...l].reverse().slice(1)], c = climb(seg.map(p => p[2])), key = [...start.p, ...dest.p].map(v => v.toFixed(4)).join('_') + (alt ? '_v' + alt : '');
  return { id: 'vers-' + key, kind: 'calc', ar: true, sac: spare ? null : sac, gap, short, name: `${dest.name} depuis ${start.name}${alt ? ', variante' : ''}`, from: start.name + (alt ? ', variante' : ''), start, alt, segs: [seg], len: len * 2, up: c.up, down: c.down, cost: len + c.up * 8 + (short ? 5000 : 0) };
}
async function waysTo(dest, starts, onFound) {
  const out = []; let failed = 0;
  out.starts = starts; for (const s of starts) s.state = 'calcul'; onFound(out);
  await pool(starts, 2, async s => { try { const w = await wayTo(dest, s); s.state = w ? 'ok' : 'loin'; if (w) { out.push(w); out.sort((a, b) => a.cost - b.cost); } } catch { failed++; s.state = 'raté'; } onFound(out); });
  if (!out.length && failed) throw new Error('calcul indisponible');
  // les trajets passés par le profil de secours sont moins bons : on retente une fois le vrai calcul
  await pool(out.filter(w => w.sac === null).slice(0, 4), 2, async w => {
    const v = await wayTo(dest, w.start, 0, 1).catch(() => null);
    if (v) { out[out.indexOf(w)] = v; out.sort((a, b) => a.cost - b.cost); onFound(out); }
  });
  return out;
}

/* ---------- aller, retour, boucle ---------- */
const SHAPES = { ar: 'Aller-retour', boucle: 'Boucle', aller: 'Aller seul', retour: 'Retour seul' };
const shapeOf = h => h.shape || (h.ar ? 'ar' : 'aller');
/* Rang du point où le retour commence, ou null pour un aller simple. */
const turnIndex = h => h.segs.length > 1 ? null : shapeOf(h) === 'ar' ? Math.ceil(h.segs[0].length / 2) - 1 : shapeOf(h) === 'boucle' ? h.turn : null;
function outward(h) {
  const s = h.segs[0], t = turnIndex(h), k = shapeOf(h);
  return k === 'ar' ? s.slice(0, t + 1) : k === 'retour' ? [...s].reverse() : k === 'boucle' ? h.rev ? s.slice(t).reverse() : s.slice(0, t + 1) : s;
}
/* Autre chemin pour rentrer : on interdit un bout de l'aller et on garde le retour le plus différent, sans trop rallonger. */
async function otherWay(out) {
  const m = measure([out]), r = Math.round(Math.max(100, Math.min(400, m.total * .05))), a = out[out.length - 1], b = out[0], found = [];
  const ring = f => { const p = pointAt(m, m.total * f); return `${p[1].toFixed(6)},${p[0].toFixed(6)},${r}`; };
  await pool([[0, ring(.5)], [0, ring(.7)], [0, ring(.3)], [1, '']], 2, async ([alt, avoid]) => {
    try {
      const { l, sac } = await routeOnPaths(a, b, true, undefined, alt, avoid), len = lineLen(l), s = l.filter((_, i) => i % 4 === 0), same = s.filter(p => project(m, p).off < 40).length / s.length;
      if (same < .6 && len < m.total * 2.5 && dist(l[l.length - 1], b) < 300) found.push({ l, sac, score: same + Math.max(0, len / m.total - 1) * .35 });
    } catch { }
  });
  return found.sort((x, y) => x.score - y.score)[0] || null;
}
/* Même rando sous une autre forme. Chaque forme s'enregistre à part. */
async function reshape(h, shape) {
  const go = outward(h), base = h.base || h.id, first = h.firstShape || shapeOf(h), title = h.title || h.name;
  const x = { ...h, base, firstShape: first, title, shape, ar: shape === 'ar', rev: false, turn: null, id: shape === first ? base : base + '~' + shape, name: title + (shape === first ? '' : { ar: ' (aller-retour)', aller: ' (aller)', retour: ' (retour)', boucle: ' (boucle)' }[shape]), sac: h.sacGo !== undefined ? h.sacGo : h.sac, prof: null };
  x.sacGo = x.sac; for (const k of ['kept', 'offline', 'around', 'date']) delete x[k];
  if (shape === 'boucle') {
    const back = await otherWay(go); if (!back) return null;
    x.segs = [[...go, ...back.l.slice(1)]]; x.turn = go.length - 1; if (x.sac !== undefined && x.sac !== null) x.sac = Math.max(x.sac, back.sac);
  } else x.segs = [shape === 'ar' ? [...go, ...[...go].reverse().slice(1)] : shape === 'retour' ? [...go].reverse() : [...go]];
  return x;
}
/* Tracé parcouru à l'envers. */
const reversed = (h, total) => ({ ...h, segs: flip(h.segs), prof: flipProf(h.prof, total), turn: h.turn == null ? h.turn : h.segs[0].length - 1 - h.turn, rev: !h.rev });
const flipProf = (p, total) => p && { pr: p.pr.map(q => [total - q[0], q[1], -q[2]]).reverse(), up: p.down, down: p.up };
/* Autres chemins depuis les mêmes départs : gardés s'ils diffèrent sur au moins un quart du trajet. */
async function variants(dest, ways, onFound) {
  const out = Object.assign([...ways], { starts: ways.starts }), half = w => w.segs[0].slice(0, Math.ceil(w.segs[0].length / 2)), jobs = ways.filter(w => !w.alt).slice(0, 3).flatMap(w => [[w, 1], [w, 2]]);
  await pool(jobs, 2, async ([w, alt]) => {
    const v = await wayTo(dest, w.start, alt).catch(() => null); if (!v || v.cost > w.cost * 1.7) return;
    const pts = half(v), fresh = out.filter(o => dist(o.start.p, w.start.p) < 50).every(o => { const m = measure([half(o)]), some = pts.filter((_, i) => i % 5 === 0); return some.filter(p => project(m, p).off > 60).length > some.length / 4; });
    if (fresh && !out.some(o => o.id === v.id)) { out.push(v); out.sort((a, b) => a.cost - b.cost); onFound(out); }
  });
  return out;
}

/* Points d'eau, abris, sommets ; et les chemins eux-mêmes là où l'IGN n'a pas de carte. */
async function surroundings(h, withPaths) {
  const m = measure(h.segs), n = Math.min(120, Math.max(2, Math.ceil(m.total / 400)));
  const line = Array.from({ length: n }, (_, i) => pointAt(m, m.total * i / (n - 1)).slice(0, 2).map(v => v.toFixed(5))).join(',');
  const q = `[out:json][timeout:40];(node(around:350,${line})[amenity~"^(drinking_water|shelter)$"];node(around:350,${line})[natural~"^(spring|peak|saddle)$"];nwr(around:350,${line})[tourism~"^(alpine_hut|wilderness_hut)$"];);out center tags;`
    + (withPaths ? `way(around:900,${line})[highway];out geom tags;way(around:900,${line})[waterway~"^(river|stream)$"];out geom tags;` : '');
  let err;
  for (const u of ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const j = await getJSON(u, { method: 'POST', body: new URLSearchParams({ data: q }) }, 25000);
      if (j.remark && /error/i.test(j.remark)) throw new Error(j.remark);
      const pois = [], paths = [];
      for (const e of j.elements) {
        const t = e.tags || {};
        if (e.geometry) { paths.push([t.waterway ? 'w' : /path|footway|track|steps|bridleway/.test(t.highway) ? 'p' : 'r', e.geometry.map(g => [+g.lat.toFixed(5), +g.lon.toFixed(5)])]); continue; }
        const c = e.center || e, k = t.amenity === 'drinking_water' ? 'eau' : t.natural === 'spring' ? 'source' : t.natural === 'peak' ? 'sommet' : t.natural === 'saddle' ? 'col' : t.amenity === 'shelter' ? 'abri' : 'refuge';
        pois.push({ k, n: t.name || '', e: t.ele || '', p: [c.lat, c.lon] });
      }
      return { pois, paths };
    } catch (e) { err = e; }
  }
  throw err;
}

/* ---------- cartes hors connexion ---------- */
const IGN = (z, x, y) => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&FORMAT=image/png&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}`;
const TILES = 'balise-tuiles';
const tileXY = (p, z) => { const n = 2 ** z, l = p[0] * rad; return [Math.floor((p[1] + 180) / 360 * n), Math.floor((1 - Math.log(Math.tan(l) + 1 / Math.cos(l)) / Math.PI) / 2 * n)]; };
const ignCovers = async p => { const r = await fetch(IGN(15, ...tileXY(p, 15)), { signal: AbortSignal.timeout(12000) }); if (r.status !== 404 && !r.ok) throw new Error('IGN ' + r.status); return r.ok; };
function tilesFor(h) {
  const m = measure(h.segs), set = new Set(), n = Math.max(2, Math.ceil(m.total / 150));
  const P = [...m.pts, ...Array.from({ length: n }, (_, i) => pointAt(m, m.total * i / (n - 1)))];
  for (let z = 9; z <= 16; z++) for (const p of P) { const [x, y] = tileXY(p, z); for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) set.add(IGN(z, x + i, y + j)); }
  return [...set];
}
/* Renvoie le nombre de tuiles échouées et le poids ajouté. 404 = hors couverture, pas une erreur. */
async function saveTiles(urls, onStep, signal) {
  const c = await caches.open(TILES); let done = 0, failed = 0, bytes = 0;
  await pool(urls, 6, async u => {
    if (signal.aborted) return;
    try {
      if (!await c.match(u)) {
        let r; for (let k = 0; k < 3; k++) {
          try { r = await fetch(u, { signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]) }); if (r.ok || r.status === 404) break; } catch (e) { if (signal.aborted) return; r = null; }
          await new Promise(s => setTimeout(s, 600 * (k + 1)));
        }
        if (r && r.ok) { const b = await r.blob(); bytes += b.size; await c.put(u, new Response(b, { headers: { 'Content-Type': b.type } })); }
        else if (!r || r.status !== 404) failed++;
      }
    } catch (e) { if (e.name === 'QuotaExceededError') throw new Error('Plus assez de place sur l\'appareil'); failed++; }
    onStep(++done, urls.length);
  });
  return { failed, bytes };
}
/* Fond IGN : tuile enregistrée d'abord, sinon réseau, sinon agrandissement d'une tuile parente. */
const IgnLayer = L.GridLayer.extend({
  createTile(co, done) {
    const el = L.DomUtil.create('div', 'tile'), put = (src, k, blob) => {
      const im = new Image(), f = 2 ** k; im.alt = '';
      im.style.cssText = `width:${256 * f}px;height:${256 * f}px;left:${-256 * (co.x % f)}px;top:${-256 * (co.y % f)}px`;
      return new Promise((ok, no) => { im.onload = () => { el.replaceChildren(im); if (blob) URL.revokeObjectURL(src); ok(); }; im.onerror = no; im.src = src; });
    };
    (async () => {
      const c = await caches.open(TILES);
      for (let k = 0; k <= 7 && co.z - k >= 0; k++) {
        const r = await c.match(IGN(co.z - k, co.x >> k, co.y >> k));
        if (r) { await put(URL.createObjectURL(await r.blob()), k, true); if (!k) return; break; }
      }
      if (navigator.onLine) await put(IGN(co.z, co.x, co.y), 0).catch(() => new Promise(r => setTimeout(r, 1200)).then(() => put(IGN(co.z, co.x, co.y), 0))).catch(() => {});
    })().catch(() => {}).finally(() => done(null, el));
    return el;
  }
});

/* ---------- stockage ---------- */
const db = new Promise((ok, no) => { const r = indexedDB.open('balise', 1); r.onupgradeneeded = () => { r.result.createObjectStore('hikes', { keyPath: 'id' }); r.result.createObjectStore('state'); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function store(name, mode, fn) { const d = await db; return new Promise((ok, no) => { const t = d.transaction(name, mode), q = fn(t.objectStore(name)); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); }
const Hikes = { all: () => store('hikes', 'readonly', s => s.getAll()), get: id => store('hikes', 'readonly', s => s.get(id)), put: h => store('hikes', 'readwrite', s => s.put(h)), del: id => store('hikes', 'readwrite', s => s.delete(id)) };
const State = { get: k => store('state', 'readonly', s => s.get(k)), set: (k, v) => store('state', 'readwrite', s => s.put(v, k)), del: k => store('state', 'readwrite', s => s.delete(k)) };

/* ---------- GPX ---------- */
const xml = s => String(s).replace(/[<>&"']/g, c => `&#${c.charCodeAt(0)};`);
function toGPX(h) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Balise" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${xml(h.name)}</name>${h.segs.map(s => '<trkseg>' + s.map(p => `<trkpt lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}">${p[2] != null ? `<ele>${p[2]}</ele>` : ''}${p[3] ? `<time>${new Date(p[3]).toISOString()}</time>` : ''}</trkpt>`).join('') + '</trkseg>').join('')}</trk></gpx>`;
}
function fromGPX(text, fallback) {
  const d = new DOMParser().parseFromString(text, 'application/xml'); if (d.querySelector('parsererror')) throw new Error('Fichier GPX illisible');
  const T = (n, t) => [...n.getElementsByTagNameNS('*', t)];
  const read = (n, t) => T(n, t).map(p => { const e = T(p, 'ele')[0], v = e ? parseFloat(e.textContent) : NaN, q = [+p.getAttribute('lat'), +p.getAttribute('lon')]; if (!isNaN(v)) q.push(v); return q; }).filter(p => isFinite(p[0]) && isFinite(p[1]));
  let segs = T(d, 'trkseg').map(s => read(s, 'trkpt')); if (!segs.length) segs = T(d, 'rte').map(s => read(s, 'rtept'));
  segs = segs.filter(s => s.length > 1); if (!segs.length) throw new Error('Ce GPX ne contient aucun tracé');
  const holder = T(d, 'trk')[0] || T(d, 'rte')[0], nm = holder && [...holder.children].find(c => c.localName === 'name');
  return { id: 'gpx-' + Date.now(), kind: 'gpx', name: (nm && nm.textContent.trim()) || fallback, segs };
}
