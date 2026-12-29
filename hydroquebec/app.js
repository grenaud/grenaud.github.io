/* Quebec grid page, shown in Quebec French. No dependencies. Data: latest.json and history.json from the
   hydroquebec branch (written by .github/hydroquebec/update.py), map.json from
   .github/hydroquebec/build_map.py. All flows are MW, positive = export from Quebec. */
(async () => {
  'use strict';
  const $ = id => document.getElementById(id);
  const DATA = document.querySelector('meta[name=data-base]').content;
  const HQ = 'https://www.hydroquebec.com/data/documents-donnees/donnees-ouvertes/json/';
  const MIN = 60e3, HOUR = 60 * MIN;

  /* ---------- small helpers ---------- */
  const SVG = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}, ...kids) => {
    const e = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    e.append(...kids);
    return e;
  };
  // Quebec French formats: 26 709 MW, 0,17 g/kWh, 10 h 08, 29 déc. (with no-break spaces)
  const NB = '\u00a0';
  const fmt = v => Math.round(v).toLocaleString('fr-CA').replace(/\s/g, NB).replace('-', '−').replace(/^−0$/, '0');
  const mw = v => v == null ? 'n.\u00a0d.' : fmt(v) + NB + 'MW';
  const TZ = 'America/Toronto';
  const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dayFmt = new Intl.DateTimeFormat('fr-CA', { timeZone: TZ, month: 'short', day: 'numeric' });
  const hourOf = t => +timeFmt.format(t).slice(0, 2);
  const clock = t => { const m = timeFmt.format(t).slice(3); return `${hourOf(t)}${NB}h${m === '00' ? '' : NB + m}`; };
  const day = t => dayFmt.format(t).replace(/^1\s/, '1er ').replace(/\s/g, NB);
  const when = t => day(t) === day(Date.now()) ? clock(t) : `${day(t)} à ${clock(t)}`;
  const span = t => `de ${clock(t)} à ${clock(t + HOUR)}`;
  const num = v => typeof v === 'number' && isFinite(v) ? v : null;
  const FLOW = { export: 'Exportation', import: 'Importation', idle: 'Aucun échange' };
  const direction = v => Math.round(v) > 0 ? 'export' : Math.round(v) < 0 ? 'import' : 'idle';
  const getJSON = async (url, ms = 15000) => {
    const r = await fetch(url, { cache: 'no-cache', signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return r.json();
  };

  /* ---------- tooltip ---------- */
  const tip = $('tip');
  const showTip = (x, y, title, rows = []) => {
    tip.replaceChildren(h('b', {}, title), ...rows.map(r => Array.isArray(r)
      ? h('div', {}, h('span', {}, r[0]), h('span', {}, r[1])) : h('span', {}, r)));
    tip.hidden = false;
    const b = tip.getBoundingClientRect();
    tip.style.left = Math.max(6, Math.min(x + 14, innerWidth - b.width - 6)) + 'px';
    tip.style.top = (y + 16 + b.height > innerHeight ? Math.max(6, y - b.height - 12) : y + 16) + 'px';
  };
  const hideTip = () => { tip.hidden = true; };
  const withTip = (el, content) => {
    el.addEventListener('pointermove', e => showTip(e.clientX, e.clientY, ...content()));
    el.addEventListener('pointerleave', hideTip);
    el.addEventListener('focus', () => { const b = el.getBoundingClientRect(); showTip(b.right, b.top, ...content()); });
    el.addEventListener('blur', hideTip);
    return el;
  };
  let focusedAt = 0; // moving the focus can scroll the page; keep the tooltip then
  addEventListener('focusin', () => { focusedAt = performance.now(); }, true);
  addEventListener('scroll', () => { if (performance.now() - focusedAt > 300) hideTip(); }, { passive: true });
  addEventListener('pointerdown', hideTip, true);

  /* ---------- neighbors: provinces and states are treated the same way ----------
     at: crossing in map.json; out: compass heading of an export, in degrees (0 = right, 90 = down);
     box / tiny: label offset from the crossing in pixels, on wide and narrow screens. */
  const TIES = [
    { id: 'maine', name: 'Maine', at: 'necec', out: 75, box: [170, 62], tiny: [58, 14], short: 'ME', limit: 3 },
    { id: 'massachusetts', name: 'Massachusetts', at: 'phase2', out: 90, box: [150, 165], tiny: [44, 62], short: 'MA', limit: 3 },
    { id: 'new_brunswick', name: 'Nouveau-Brunswick', at: 'madawaska', out: 25, box: [124, 10], tiny: [46, 4], short: 'NB', limit: 3 },
    { id: 'new_york', name: 'New York', at: 'chateauguay', out: 110, box: [-175, 30], tiny: [-56, 22], short: 'NY', limit: 3 },
    { id: 'chpe', name: 'Ville de New York', at: 'chpe', out: 95, box: [-150, 222], tiny: [-56, 74], short: 'NY (ville)', limit: 3 },
    { id: 'ontario', name: 'Ontario', at: 'outaouais', out: 215, box: [-165, -55], tiny: [-48, -17], short: 'ON', limit: 5 },
    { id: 'vermont', name: 'Vermont', at: 'highgate', out: 90, box: [-205, 92], tiny: [-74, 48], short: 'VT', limit: 3 },
  ];
  const withheld = t => (latest?.withheld || ['new_brunswick']).includes(t.id);
  const noValue = t => withheld(t) ? 'Non publié ici' : loaded ? 'Aucune donnée' : 'Chargement…';
  const PARTS = { chateauguay: 'Châteauguay', cedars: 'Les Cèdres', 'PQ.AT': 'Outaouais', 'PQ.B5D.B31L': 'Beauharnois', 'PQ.D4Z': 'Rapides-des-Îles',
    'PQ.D5A': 'Masson (D5A)', 'PQ.H4Z': 'Kipawa', 'PQ.H9A': 'Masson (H9A)', 'PQ.P33C': 'Paugan', 'PQ.Q4C': 'Quyon', 'PQ.X2Y': 'Bryson' };
  let latest = null, history = null, loaded = false;

  /* A value and how to show it: fresh, old (shown, but dimmed) or missing. */
  const read = (block, key, maxHours) => {
    const v = num(block?.[key]), t = Date.parse(block?.utc);
    if (v == null || isNaN(t) || Date.now() - t > 24 * HOUR) return { v: null, t: null, old: true };
    return { v, t, old: Date.now() - t > maxHours * HOUR };
  };
  const tieState = t => {
    const block = latest?.ties?.[t.id];
    return { ...read(block, 'mw', t.limit), kind: block?.kind, off: block?.unavailable === true, parts: block?.parts };
  };
  const tieText = (t, st) => st.v == null ? noValue(t)
    : st.off ? 'Hors service' : `${FLOW[direction(st.v)]}${NB}: ${mw(Math.abs(st.v))}${st.old ? ` (${when(st.t)})` : ''}`;
  const signed = v => v == null ? 'n.\u00a0d.' : mw(Math.abs(v)) + (Math.round(v) ? ` (${direction(v) === 'export' ? 'exp.' : 'imp.'})` : '');
  const tieTip = t => {
    const st = tieState(t);
    if (st.v == null) return [`Québec – ${t.name}`, [tieText(t, st)]];
    const rows = [tieText(t, st), `${st.kind === 'scheduled' ? 'Valeur programmée' : 'Valeur mesurée'}, ${when(st.t)}`];
    for (const [k, v] of Object.entries(st.parts || {})) if (num(v) != null && Math.round(v)) rows.push([PARTS[k] || k, signed(v)]);
    return [`Québec – ${t.name}`, rows];
  };

  /* ---------- map ---------- */
  const EMPTY = { view: [-1150, -1235, 2400, 1575], regions: [], lines: [], substations: [], plants: [], ties: {} };
  let noMap = false;
  const map = await getJSON('map.json').catch(() => { noMap = true; return EMPTY; });
  document.querySelector('.stage').classList.toggle('no-map', noMap);
  const svg = $('map'), geo = s('g'), marks = s('g');
  svg.append(geo, marks);
  const placed = []; // [element, x km, y km]
  const place = (el, at) => { placed.push([el, ...at]); marks.append(el); return el; };
  const MINOR = ['Vermont', 'New Hampshire', 'Massachusetts', 'Connecticut', 'Île-du-Prince-Édouard', 'Nouvelle-Écosse', 'Pennsylvanie', 'Nouveau-Brunswick', 'Terre-Neuve-et-Labrador'];
  const LEFT = ['Duvernay', 'Jacques-Cartier']; // substation names that would collide on the right

  /* Icons, drawn around (0, 0), about 20 px wide. Their movement follows the live data, see drawMotion. */
  const p = (cls, d) => s('path', { class: cls, d });
  const ICON = {
    // Arches like those of the Daniel-Johnson dam (Manic-5), with a spillway in the middle.
    hydro: () => s('g', { class: 'i-dam' }, p('wall', 'M-11 -6L11 -6L11 6L-11 6Z'), p('arch', 'M-9.5 6L-9.5 0Q-7 -4.5 -4.5 0L-4.5 6ZM4.5 6L4.5 0Q7 -4.5 9.5 0L9.5 6Z'),
      p('fall', 'M-2.8 -6L2.8 -6L3.6 7L-3.6 7Z'), p('water', 'M-1.3 -5L-1.5 7M1.3 -5L1.5 7'), p('water late', 'M-1.3 -5L-1.5 7M1.3 -5L1.5 7'), p('crest', 'M-12 -8.6L12 -8.6L12 -5.8L-12 -5.8Z'), p('pool', 'M-11 8.4Q-8.2 5.6 -5.5 8.4T0 8.4T5.5 8.4T11 8.4')),
    wind: () => s('g', { class: 'i-turbine' }, p('mast', 'M-1.4 13L-.8 0L.8 0L1.4 13Z'),
      s('g', { class: 'blades' }, ...[0, 120, 240].map(a => s('path', { d: 'M-1 0Q-2.6 -5 0 -11.5Q3 -6 1 0Z', transform: `rotate(${a})` }))), s('circle', { r: 1.8, class: 'hub' })),
    thermal: () => s('g', { class: 'i-gas' }, ...[0, 1, 2].map(i => s('circle', { cx: 5, cy: -10, r: 2.4, class: 'puff', style: `animation-delay:${-i}s` })),
      p('plant', 'M-9 8L-9 -1L-4 2L-4 -1L1 2L2.6 -9L6.4 -9L8 8Z'), p('door', 'M-6 4.6L-3.4 4.6M-1 4.6L1.6 4.6')),
    solar: () => s('g', { class: 'i-solar' }, p('rays', 'M4 -11L4 -13M9 -9L10.6 -10.6M11 -4L13 -4M-1 -9L-2.6 -10.6'), s('circle', { cx: 4, cy: -4, r: 4, class: 'sun' }),
      p('cells', 'M-7 0L6 0L9 8L-10 8ZM-8.5 4L7.5 4M-2.5 0L-3.5 8M2 0L3 8')),
    other: () => s('g', { class: 'i-leaf' }, p('leaf', 'M-7 7Q-9 -7 8 -8Q8 8 -7 7Z'), p('vein', 'M-9 9L3 -3')),
    pylon: () => s('g', { class: 'i-pylon' }, p('', 'M-5 9L-1.4 -9L1.4 -9L5 9M-7 -5L7 -5M-5.5 -1L5.5 -1M-3.6 2L4.4 6M3.6 2L-4.4 6')),
    beaver: () => s('g', { class: 'i-beaver' }, p('tail', 'M-7 5Q-18 1 -19 6Q-18 11 -7 8Z'), p('scales', 'M-16 4L-13 9M-12.5 3.6L-9.5 8M-13 3.6L-16.5 9'), p('fur', 'M-9 9Q-11 -4 0 -5Q3 -11 9 -8Q15 -6 13 0Q11 3 8 3Q9 7 7 9Z'),
      s('circle', { cx: 4.4, cy: -8, r: 1.9, class: 'fur' }), s('circle', { cx: 9, cy: -4.4, r: 1, class: 'eye' }), p('teeth', 'M11 1.6L13.2 .8L13.4 4L11.4 4.4Z')),
    beluga: () => s('g', { class: 'i-beluga' }, p('spout', 'M9 -9Q8 -14 4 -13M9 -9Q10 -14 14 -13'), p('body', 'M-13 1Q-6 -8 6 -8Q16 -8 16 0Q16 5 8 6Q-4 7 -13 1Q-15 5 -20 5Q-18 1 -19 -3Q-15 -3 -13 1Z'),
      p('fin', 'M3 4Q2 10 -3 10Q-2 6 -1 4Z'), s('circle', { cx: 11, cy: -2, r: 1.1, class: 'eye' }), p('smile', 'M11 2Q14 2.6 15.6 .6')),
  };
  const KIND = { hydro: 'Centrale hydroélectrique', wind: 'Secteur de parcs éoliens', solar: 'Centrale solaire', thermal: 'Centrale thermique' };
  const scaled = (el, k) => { el.setAttribute('transform', `scale(${k.toFixed(2)})`); return el; };
  const plantMark = p => scaled(ICON[p.type](), p.type === 'hydro' ? 0.6 + Math.sqrt(p.mw) / 110 : p.type === 'wind' ? 1 : 0.95);
  const icons = new Set(); // everything drawn as a picture
  const crowd = []; // plants, which are nudged apart where they would cover each other

  for (const r of map.regions) geo.append(s('path', { d: r.d, class: r.name === 'Québec' ? 'region home' : 'region' }));
  const cables = [];
  for (const l of [...map.lines].sort((a, b) => (a.kind === 'dc') - (b.kind === 'dc'))) {
    const d = 'M' + l.pts.map(p => p.join(' ')).join('L'), w = l.kind === 'ac' ? 1 + 0.45 * l.circuits : 2.4;
    const pair = [s('path', { d, class: 'line casing', 'stroke-width': w + 2.4 }), s('path', { d, 'stroke-width': w, class: `line ${l.kind}${l.tie === 'chpe' ? ' cable' : ''}` })];
    if (l.tie === 'chpe') cables.push(...pair);
    geo.append(...pair);
  }
  for (const r of map.regions) if (r.at) {
    const home = r.name === 'Québec';
    place(s('text', { class: 'region-name' + (home ? ' home' : MINOR.includes(r.name) ? ' minor' : '') }, r.name), r.at);
  }
  for (const p of map.plants.filter(p => p.type === 'wind')) addPlant(p);
  for (const b of map.substations) {
    place(withTip(s('g', { tabindex: -1 }, s('circle', { r: 3.4, class: 'sub' }), scaled(ICON.pylon(), 0.9), s('circle', { r: 11, class: 'hit' }),
      s('text', LEFT.includes(b.name) ? { x: -10, y: 4, class: 'sub-name', 'text-anchor': 'end' } : { x: 10, y: 4, class: 'sub-name' }, b.name)), () => [b.name, ['Poste électrique']]), b.at);
  }
  for (const p of map.plants.filter(p => p.type !== 'wind')) addPlant(p);
  function addPlant(p) {
    const el = s('g', { tabindex: -1, class: p.type === 'solar' ? 'detail' : '' }, s('circle', { r: 12, class: 'hit' }), plantMark(p));
    icons.add(el);
    if (p.type !== 'solar') crowd.push(el);
    place(withTip(el,
      () => [p.name, [KIND[p.type], ...(p.mw ? [`Puissance installée${NB}: ${p.mw.toLocaleString('fr-CA', { maximumFractionDigits: p.mw < 100 ? 1 : 0 }).replace(/\s/g, NB)}${NB}MW`] : [])]]), p.at);
  }
  // Not power plants, but this is Quebec.
  for (const [icon, at, name, ...text] of [
    ['beaver', [-140, -960], 'Castor', 'Bâtisseur de barrages depuis toujours', 'Puissance installée\u00a0: 0\u00a0MW'],
    ['beluga', [195, -610], 'Béluga du Saint-Laurent', 'Produit surtout des clics et des sifflements', 'Puissance installée\u00a0: 0\u00a0MW']]) {
    if (noMap) continue;
    const el = s('g', { tabindex: -1, class: 'critter' }, s('circle', { r: 16, class: 'hit' }), ICON[icon]());
    icons.add(el);
    place(withTip(el, () => [name, text]), at);
  }
  for (const t of TIES) if (!noMap) {
    t.el = withTip(s('g', { class: 'tie', tabindex: 0, role: 'img' }), () => tieTip(t));
    place(t.el, map.ties[t.at]);
  }

  const drawTies = () => {
    if (noMap) return;
    const W = svg.clientWidth, small = W <= 900;
    for (const t of TIES) {
      const st = tieState(t), dir = st.v == null ? 'idle' : direction(st.v);
      const [dx, dy] = small ? t.tiny : t.box.map(v => v * Math.min(1, W / 1440));
      const arrow = dir === 'idle' ? s('circle', { r: 5, class: 'arrow idle' })
        : s('g', { transform: `rotate(${t.out + (dir === 'import' ? 180 : 0)})` }, s('path', { class: 'arrow push ' + dir, d: 'M-13 -4L2 -4L2 -10L15 0L2 10L2 4L-13 4Z' }));
      const value = small ? `${t.short} ${st.v == null ? 'n.\u00a0d.' : st.off ? 'h.\u00a0s.' : fmt(Math.abs(st.v))}` : tieText(t, st);
      const lines = small ? [s('text', { y: 4, 'text-anchor': 'middle' }, value)]
        : [s('text', { y: -5, 'text-anchor': 'middle', class: 'title' }, `Québec – ${t.name}`), s('text', { y: 13, 'text-anchor': 'middle' }, value)];
      const text = s('g', {}, ...lines), rect = s('rect', { rx: 2 }), box = s('g', { transform: `translate(${dx} ${dy})` }, rect, text);
      t.el.classList.toggle('old', st.v != null && st.old);
      t.el.replaceChildren(s('path', { class: 'leader', d: `M0 0L${dx} ${dy}` }), arrow, box);
      const w = Math.max(...lines.map(l => l.getComputedTextLength())) + (small ? 10 : 20), hh = small ? 20 : 42;
      for (const [k, v] of Object.entries({ x: -w / 2, y: -hh / 2, width: w, height: hh })) rect.setAttribute(k, v);
      t.el.setAttribute('aria-label', `Québec – ${t.name}. ${tieText(t, st)}`);
    }
    for (const c of cables) c.classList.toggle('off', latest?.ties?.chpe?.unavailable === true);
  };

  /* Turbines and water move faster when more power is produced; the chimney only smokes when
     the gas plant runs. Everything stands still for people who ask for less motion (style.css). */
  const drawMotion = () => {
    const wind = read(latest?.production, 'wind', 24).v, hydro = read(latest?.production, 'hydro', 24).v, gas = read(latest?.thermal, 'mw', 10);
    const root = document.documentElement;
    root.style.setProperty('--spin', (wind == null ? 8 : Math.min(18, Math.max(2, 2.5 * 4000 / Math.max(wind, 1)))).toFixed(1) + 's');
    root.style.setProperty('--flow', (hydro == null ? 1.2 : Math.min(3, Math.max(0.5, 24000 / Math.max(hydro, 1)))).toFixed(2) + 's');
    root.classList.toggle('gas-on', !gas.old && gas.v > 0);
  };

  // No movement while the map is scrolled out of view.
  new IntersectionObserver(([e]) => e.target.classList.toggle('still', !e.isIntersecting)).observe(document.querySelector('.stage'));

  /* Zoom and pan. The view is a center in km and a zoom factor; marks keep their pixel size. */
  const WIDE = { x: map.view[0], y: map.view[1], w: map.view[2], h: map.view[3] };
  const NARROW = { x: -900, y: -1235, w: 1575, h: 1575 };
  const MAX = 14;
  let k = 1, cx = 0, cy = 0, K = 1;
  const frame = () => svg.clientWidth <= 700 ? NARROW : WIDE;
  const draw = () => {
    if (noMap) return;
    const f = frame(), W = svg.clientWidth, H = svg.clientHeight;
    K = Math.max(W / f.w, H / f.h) * k;
    const hw = W / 2 / K, hhh = H / 2 / K;
    cx = Math.min(Math.max(cx, f.x + hw), f.x + f.w - hw);
    cy = Math.min(Math.max(cy, f.y + hhh), f.y + f.h - hhh);
    const tx = W / 2 - cx * K, ty = H / 2 - cy * K;
    geo.setAttribute('transform', `translate(${tx} ${ty}) scale(${K})`);
    const at = new Map(placed.map(([el, x, y]) => [el, [x * K + tx, y * K + ty]]));
    const size = W <= 700 ? Math.min(1, 0.6 + k / 10) : 1, gap = 19 * size; // smaller icons on phones, until zoomed in
    for (let round = 0; round < 12; round++) crowd.forEach((a, i) => crowd.slice(i + 1).forEach(b => {
      const p = at.get(a), q = at.get(b), dx = q[0] - p[0], dy = q[1] - p[1], d = Math.hypot(dx, dy);
      if (d >= gap) return;
      const push = (gap - d) / 4, ux = d > 0.5 ? dx / d : 1, uy = d > 0.5 ? dy / d : 0;
      p[0] -= ux * push; p[1] -= uy * push; q[0] += ux * push; q[1] += uy * push;
    }));
    for (const [el, [x, y]] of at) el.setAttribute('transform', `translate(${x.toFixed(1)} ${y.toFixed(1)})${size < 1 && icons.has(el) ? ` scale(${size.toFixed(2)})` : ''}`);
    svg.classList.toggle('zoomed', k > 1);
    svg.classList.toggle('near', K > 1.9);
    $('zoom-in').disabled = k >= MAX;
    $('zoom-out').disabled = $('zoom-reset').disabled = k <= 1;
  };
  const zoomAt = (factor, px = svg.clientWidth / 2, py = svg.clientHeight / 2) => {
    const ox = (px - svg.clientWidth / 2) / K, oy = (py - svg.clientHeight / 2) / K, before = k;
    k = Math.min(MAX, Math.max(1, k * factor));
    cx += ox * (1 - before / k); cy += oy * (1 - before / k);
    draw();
  };
  const reset = () => { const f = frame(); k = 1; cx = f.x + f.w / 2; cy = f.y + f.h / 2; draw(); };
  $('zoom-in').onclick = () => zoomAt(1.8);
  $('zoom-out').onclick = () => zoomAt(1 / 1.8);
  $('zoom-reset').onclick = reset;
  $('zoom-city').onclick = () => { const f = frame(); k = Math.min(MAX, f.w / (svg.clientWidth <= 700 ? 170 : 300)); cx = -415; cy = -185; draw(); };
  svg.addEventListener('wheel', e => { // plain scrolling still scrolls the page
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const b = svg.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY / 250), e.clientX - b.left, e.clientY - b.top);
  }, { passive: false });
  const fingers = new Map();
  svg.addEventListener('pointerdown', e => { if (e.button === 0) fingers.set(e.pointerId, [e.clientX, e.clientY]); });
  addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && !e.buttons) { fingers.delete(e.pointerId); svg.classList.remove('dragging'); }
    const p = fingers.get(e.pointerId);
    if (!p) return;
    const others = [...fingers].filter(([id]) => id !== e.pointerId).map(([, q]) => q);
    if (others.length) {
      const q = others[0], b = svg.getBoundingClientRect(), d = (a, c) => Math.hypot(a[0] - c[0], a[1] - c[1]) || 1;
      zoomAt(d([e.clientX, e.clientY], q) / d(p, q), (e.clientX + q[0]) / 2 - b.left, (e.clientY + q[1]) / 2 - b.top);
    } else if (k > 1) {
      cx -= (e.clientX - p[0]) / K; cy -= (e.clientY - p[1]) / K;
      svg.classList.add('dragging');
      draw();
    }
    fingers.set(e.pointerId, [e.clientX, e.clientY]);
  });
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, e => { fingers.delete(e.pointerId); svg.classList.remove('dragging'); });

  /* ---------- legend ---------- */
  const key = (label, ...kids) => h('li', {}, s('svg', { viewBox: '-14 -10 28 20', 'aria-hidden': 'true' }, ...kids), label);
    $('legend').append(
    key('Centrale hydroélectrique', ICON.hydro()),
    key('Centrale thermique', scaled(ICON.thermal(), 0.9)),
    key('Parcs éoliens', scaled(ICON.wind(), 0.9)),
    key('Poste électrique', s('circle', { r: 4, class: 'sub' })),
    key('Ligne à 735\u00a0kV', s('path', { d: 'M-13 0L13 0', class: 'line ac', 'stroke-width': 3 })),
    key('Ligne à courant continu', s('path', { d: 'M-13 0L13 0', class: 'line dc', 'stroke-width': 2.4 })),
    key('Câble à courant continu', s('path', { d: 'M-13 0L13 0', class: 'line dc cable', 'stroke-width': 2.4 })),
    key('Exportation', s('path', { d: 'M-13 -4L2 -4L2 -10L13 0L2 10L2 4L-13 4Z', class: 'arrow export' })),
    key('Importation', s('path', { d: 'M13 -4L-2 -4L-2 -10L-13 0L-2 10L-2 4L13 4Z', class: 'arrow import' })));

  /* ---------- live numbers ---------- */
  const row = (label, text, cls = '', icon) => h('div', { class: cls }, h('dt', {}, ...(icon ? [s('svg', { viewBox: '-14 -14 28 28', 'aria-hidden': 'true' }, ICON[icon]())] : []), label), h('dd', {}, text));
  const THE = { new_brunswick: 'le Nouveau-Brunswick', maine: 'le Maine', massachusetts: 'le Massachusetts', vermont: 'le Vermont', new_york: 'New York', chpe: 'la ville de New York', ontario: 'l’Ontario' };
  const drawNow = () => {
    const d = read(latest?.demand, 'mw', 1.5), c = read(latest?.emissions, 'g_per_kwh', 9);
    const flows = TIES.filter(t => !withheld(t)).map(tieState);
    const kettles = d.v == null ? '' : (d.v / 1500).toLocaleString('fr-CA', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const net = flows.some(f => f.v == null || f.old) ? null : flows.reduce((a, f) => a + f.v, 0);
    $('now').replaceChildren(
      row(d.t ? `Demande, ${when(d.t)}` : 'Demande', mw(d.v), d.old ? 'old' : ''),
      row(net != null && net < 0 ? 'Importation nette*' : 'Exportation nette*', mw(net == null ? null : Math.abs(net)), net == null ? 'old' : ''),
      row(c.t ? `GES directs, ${when(c.t)}` : 'GES directs', c.v == null ? 'n.\u00a0d.' : c.v.toFixed(2).replace('.', ',') + NB + 'g/kWh', c.old ? 'old' : ''),
      ...(kettles ? [h('p', { class: 'foot' }, `La demande équivaut à ${kettles}${NB}millions de bouilloires de 1${NB}500${NB}W en marche.`)] : []));
    drawMotion();
    const p = latest?.production, total = read(p, 'total', 5);
    const gas = read(latest?.thermal, 'mw', 10);
    $('production-time').textContent = total.t ? `${day(total.t) === day(Date.now()) ? '' : day(total.t) + ', '}${span(total.t)}` : '';
    $('production').replaceChildren(...[['Hydraulique', 'hydro'], ['Éolienne', 'wind'], ['Autres renouvelables', 'other'], ['Solaire', 'solar'], ['Total', 'total']]
      .map(([label, id]) => {
        const v = total.v == null ? null : num(p[id]);
        return row(label, mw(v), (total.old || v == null ? 'old' : '') + (id === 'total' ? ' sum' : ''), id === 'total' ? null : id);
      }), row(gas.t ? `Thermique, ${when(gas.t)}` : 'Thermique', mw(gas.v), gas.old ? 'old' : '', 'thermal'),
      h('p', { class: 'foot' }, `* Sans ${TIES.filter(withheld).map(t => THE[t.id]).join(', ') || 'Terre-Neuve-et-Labrador'}`));

    $('ties').tBodies[0].replaceChildren(...[...TIES, { id: 'labrador', name: 'Terre-Neuve-et-Labrador' }]
      .sort((a, b) => a.name.localeCompare(b.name, 'fr')).map(t => {
        const st = t.id === 'labrador' ? { v: null } : tieState(t);
        const name = { chpe: 'Ville de New York (câble Champlain Hudson)', maine: 'Maine (ligne NECEC)', massachusetts: 'Massachusetts (ligne Phase II)', vermont: 'Vermont (Highgate)' }[t.id] || t.name;
        const cells = st.v == null
          ? [h('td', { class: 'quiet', colspan: matchMedia('(max-width: 480px)').matches ? 3 : 4 }, t.id === 'labrador' ? 'Aucune valeur en direct n’est publiée' : noValue(t))]
          : [h('td', {}, st.off ? 'Hors service' : FLOW[direction(st.v)]), h('td', { class: 'n' }, fmt(Math.abs(st.v))),
            h('td', st.old ? { class: 'quiet' } : {}, when(st.t) + (st.old ? ' (en retard)' : '')), h('td', {}, st.kind === 'scheduled' ? 'Programmée' : 'Mesurée')];
        return h('tr', {}, h('th', { scope: 'row' }, name), ...cells);
      }));

    const made = Date.parse(latest?.generated_at), note = $('notice');
    $('updated').textContent = isNaN(made) ? '–' : when(made);
    note.hidden = !noMap && (!loaded || Date.now() - made < 100 * MIN); // a missing time is never recent
    note.textContent = noMap ? 'La carte n’a pas pu être chargée. Actualisez la page pour réessayer.' : isNaN(made) ? 'Les données sur les échanges n’ont pas pu être chargées. La page réessaie toutes les cinq minutes.'
      : `La mise à jour automatique est en retard. Dernière collecte des échanges${NB}: ${when(made)}.`;
  };

  /* ---------- history charts ---------- */
  const MIX = [['hydro', 'Hydraulique'], ['wind', 'Éolienne'], ['other', 'Autres renouvelables'], ['thermal', 'Thermique']];
  const FLOWS = [['maine', 'Maine'], ['massachusetts', 'Massachusetts'], ['new_york', 'New York'], ['chpe', 'Ville de New York'], ['ontario', 'Ontario'], ['vermont', 'Vermont']];
  const PAD = { l: 54, r: 12, t: 10, b: 26 };
  const niceStep = span => { const p = 10 ** Math.floor(Math.log10(span / 4)); return [1, 2, 2.5, 5, 10].map(m => m * p).find(m => span / m <= 5); };
  const shown = () => {
    const hours = +document.querySelector('input[name=range]:checked').value;
    const flows = FLOWS.filter(([id]) => !withheld({ id }));
    const all = (Array.isArray(history?.utc) ? history.utc : []).map((t, i) => {
      const o = { t: Date.parse(t) };
      for (const id in history) if (id !== 'utc') o[id] = Array.isArray(history[id]) ? num(history[id][i]) : null;
      o.net = flows.length && flows.every(([f]) => o[f] != null) ? flows.reduce((a, [f]) => a + o[f], 0) : null;
      return o;
    });
    const end = all.length ? all[all.length - 1].t : 0;
    return all.filter(o => o.t > end - hours * HOUR);
  };
  const chart = (host, rows, lo, hi, height, paint, tipRows) => {
    const W = host.clientWidth, x0 = rows[0].t, x1 = rows[rows.length - 1].t + HOUR;
    const X = t => PAD.l + (t - x0) / (x1 - x0) * (W - PAD.l - PAD.r);
    const step = niceStep(hi - lo);
    lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
    const Y = v => PAD.t + (hi - v) / (hi - lo) * (height - PAD.t - PAD.b);
    const el = s('svg', { width: W, height, 'aria-hidden': 'true' });
    for (let v = lo; v <= hi + 1e-6; v += step) el.append(s('line', { x1: PAD.l, x2: W - PAD.r, y1: Y(v), y2: Y(v), class: 'grid' }),
      s('text', { x: PAD.l - 8, y: Y(v) + 4, 'text-anchor': 'end' }, fmt(v)));
    const hoursShown = (x1 - x0) / HOUR, room = Math.max(1, Math.floor((W - 60) / 64));
    const every = [1, 2, 3, 6, 12, 24, 48, 96, 168].find(n => hoursShown / n <= room) || 168;
    let days = 0;
    for (const o of rows) {
      const hour = hourOf(o.t);
      if (hour === 0) days++;
      if (every < 24 ? hour % every : hour || (days - 1) % (every / 24)) continue;
      if (X(o.t) > W - 24) continue;
      el.append(s('text', { x: X(o.t), y: height - 8, 'text-anchor': 'middle' }, hour ? clock(o.t) : day(o.t)));
    }
    paint(el, X, Y, W);
    const cross = s('line', { y1: PAD.t, y2: height - PAD.b, class: 'cross', visibility: 'hidden' });
    el.append(cross);
    const readout = e => {
      const t = x0 + (e.clientX - el.getBoundingClientRect().left - PAD.l) / (W - PAD.l - PAD.r) * (x1 - x0);
      const o = rows[Math.min(rows.length - 1, Math.max(0, Math.floor((t - x0) / HOUR)))];
      cross.setAttribute('x1', X(o.t + HOUR / 2)); cross.setAttribute('x2', X(o.t + HOUR / 2)); cross.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, `${day(o.t)}, ${span(o.t)}`, tipRows(o));
    };
    el.addEventListener('pointermove', readout);
    el.addEventListener('pointerdown', readout);
    el.addEventListener('pointerleave', e => { if (e.pointerType === 'touch') return; cross.setAttribute('visibility', 'hidden'); hideTip(); });
    host.replaceChildren(el);
  };
  const runs = (rows, ok) => { // consecutive hours that have data, so gaps stay gaps
    const out = [];
    rows.forEach((o, i) => { if (ok(o)) (i && ok(rows[i - 1]) ? out[out.length - 1] : out[out.push([]) - 1]).push(o); });
    return out;
  };
  const drawHistory = () => {
    const rows = shown();
    if (rows.length < 2) {
      for (const id of ['mix', 'net']) $(id).replaceChildren(h('p', { class: 'empty' }, 'L’historique s’affichera dès que des données auront été recueillies.'));
      $('hours').replaceChildren();
      return;
    }
    const mix = MIX.filter(([id]) => id !== 'thermal' || rows.some(o => o.thermal > 0));
    const css = id => `var(--${id})`;
    $('mix-keys').replaceChildren(...mix.map(([id, n]) => h('li', {}, h('i', { style: `background:${css(id)}` }), n)),
      h('li', {}, h('i', { class: 'stroke', style: 'background:var(--ink)' }), 'Demande'));
    $('net-keys').replaceChildren(...[['export', 'Exportation'], ['import', 'Importation']].map(([id, n]) => h('li', {}, h('i', { style: `background:${css(id)}` }), n)));
    const has = o => o.hydro != null;
    if (!rows.some(o => has(o) || o.demand != null)) $('mix').replaceChildren(h('p', { class: 'empty' }, 'Aucune donnée de production pour cette période.'));
    else chart($('mix'), rows, 0, Math.max(...rows.map(o => Math.max(o.total || 0, o.demand || 0))), 320, (el, X, Y) => {
      for (const run of runs(rows, has)) {
        // Extend to the outer edges of the first and last hour, so that a single hour is visible too.
        const xs = [X(run[0].t), ...run.map(o => X(o.t + HOUR / 2)), X(run[run.length - 1].t + HOUR)], pts = [run[0], ...run, run[run.length - 1]];
        let base = pts.map(() => 0);
        for (const [id] of mix) {
          const top = pts.map((o, i) => base[i] + (o[id] || 0));
          el.append(s('path', { d: 'M' + xs.map((x, i) => `${x} ${Y(top[i])}`).join('L') + 'L' + xs.map((x, i) => `${x} ${Y(base[i])}`).reverse().join('L') + 'Z',
            style: `fill:${css(id)};stroke:#fff;stroke-width:1` }));
          base = top;
        }
      }
      for (const run of runs(rows, o => o.demand != null)) {
        const d = 'M' + run.map(o => `${X(o.t + HOUR / 2)} ${Y(o.demand)}`).join('L');
        el.append(s('path', { d, style: 'fill:none;stroke:#fff;stroke-width:5;stroke-linejoin:round;opacity:.8' }), s('path', { d, style: 'fill:none;stroke:var(--ink);stroke-width:2;stroke-linejoin:round' }));
      }
    }, o => [['Demande', mw(o.demand)], ['Production', mw(o.total)], ...[...MIX, ['solar', 'Solaire']].map(([id, n]) => [n, mw(o[id])])]);
    const nets = rows.map(o => o.net).filter(v => v != null);
    if (nets.length) chart($('net'), rows, Math.min(0, ...nets), Math.max(0, ...nets) || 1, 220, (el, X, Y, W) => {
      for (const o of rows) if (o.net != null) {
        const x = X(o.t), band = X(o.t + HOUR) - x, w = Math.min(24, band - (band > 5 ? 2 : 0));
        el.append(s('rect', { x: x + (band - w) / 2, width: w, y: Y(Math.max(0, o.net)), height: Math.abs(Y(o.net) - Y(0)), style: `fill:${css(o.net < 0 ? 'import' : 'export')}` }));
      }
      el.append(s('line', { x1: PAD.l, x2: W - PAD.r, y1: Y(0), y2: Y(0), class: 'zero' }));
    }, o => [['Solde net', signed(o.net)], ...FLOWS.map(([id, n]) => [n, signed(o[id])])]);
    else $('net').replaceChildren(h('p', { class: 'empty' }, 'Aucune donnée d’échange pour cette période.'));
    const cols = [['demand', 'Demande'], ['total', 'Production'], ...MIX, ['solar', 'Solaire'], ['net', 'Échanges nets'], ...FLOWS];
    $('hours').replaceChildren(h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Début de l’heure'), ...cols.map(([, n]) => h('th', { scope: 'col', class: 'n' }, n)))),
      h('tbody', {}, ...[...rows].reverse().map(o => h('tr', {}, h('th', { scope: 'row' }, `${day(o.t)}, ${clock(o.t)}`),
        ...cols.map(([id]) => h('td', { class: 'n' }, o[id] == null ? 'n.\u00a0d.' : fmt(o[id])))))));
  };
  for (const r of document.querySelectorAll('input[name=range]')) r.addEventListener('change', drawHistory);

  /* ---------- loading ---------- */
  // Hydro-Québec gives Quebec clock times without an offset.
  const quebecTime = text => {
    const guess = Date.parse(text + 'Z');
    const offset = t => Date.parse(new Date(t).toLocaleString('sv-SE', { timeZone: TZ }).replace(' ', 'T') + 'Z') - t;
    return guess - offset(guess - offset(guess));
  };
  // Demand and production can be read straight from Hydro-Québec, so they stay fresh
  // even when the scheduled job is late. The collected values are the fallback.
  const overlay = async () => {
    const [dem, prod] = await Promise.allSettled([getJSON(HQ + 'demande.json'), getJSON(HQ + 'production.json')]);
    const last = (r, id) => r.status === 'fulfilled' && Array.isArray(r.value?.details)
      ? r.value.details.filter(o => num(o?.valeurs?.[id]) > 3000 && quebecTime(o.date) <= Date.now()).pop() : null;
    const newer = (block, t) => !(Date.parse(block?.utc) >= t);
    const d = last(dem, 'demandeTotal'), p = last(prod, 'total');
    if (d && newer(latest.demand, quebecTime(d.date))) latest.demand = { utc: new Date(quebecTime(d.date)).toISOString(), mw: d.valeurs.demandeTotal };
    if (p) {
      const t = Math.floor(quebecTime(p.date) / HOUR) * HOUR, v = p.valeurs;
      const g = prod.value.details.filter(o => num(o?.valeurs?.total) > 3000 && num(o.valeurs.thermique) != null).pop();
      if (g && newer(latest.thermal, quebecTime(g.date) - 30 * MIN)) latest.thermal = { utc: new Date(quebecTime(g.date) - 30 * MIN).toISOString(), mw: g.valeurs.thermique };
      if (newer(latest.production, t)) latest.production = { utc: new Date(t).toISOString(), total: v.total, hydro: v.hydraulique, wind: v.eolien, solar: v.solaire, thermal: v.thermique, other: v.autres };
    }
  };
  const load = async () => {
    const [a, b] = await Promise.allSettled([getJSON(DATA + 'latest.json'), getJSON(DATA + 'history.json')]);
    const before = latest || {};
    if (a.status === 'fulfilled' && a.value && typeof a.value === 'object') latest = a.value;
    if (b.status === 'fulfilled') history = b.value;
    latest ||= {};
    loaded = true;
    // Do not step back to older values that were already replaced by fresher ones.
    for (const id of ['demand', 'production', 'thermal']) if (Date.parse(before[id]?.utc) > (Date.parse(latest[id]?.utc) || 0)) latest[id] = before[id];
    drawNow(); drawTies(); drawHistory();
    await overlay();
    drawNow();
  };

  reset();
  drawNow(); drawTies();
  const stage = document.querySelector('.stage'); // the map is hidden if it could not be loaded
  let width = stage.clientWidth;
  new ResizeObserver(() => {
    if (stage.clientWidth === width) return;
    const narrowBefore = width <= 700;
    width = stage.clientWidth;
    if (narrowBefore !== (width <= 700)) reset(); else draw();
    drawTies(); drawHistory();
  }).observe(stage);
  const refresh = () => load().catch(e => console.error(e)); // one bad reply must not stop the next try
  setInterval(() => { if (!document.hidden) refresh(); }, 5 * MIN);
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) hiddenAt = Date.now(); else if (Date.now() - hiddenAt > 5 * MIN) refresh();
  });
  refresh();
})();
