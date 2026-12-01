// ================================================================
//  GEM SWAP — PewPlay
//  @bg #1a1030
//  @accent #ff5fa2
//  @files art.js
//  Scambia due gemme vicine per allinearne tre o più. Quattro in fila
//  creano una gemma a raggi, cinque una stella, a L o T una bomba.
// ================================================================
(function () {
  'use strict';
  const { clamp, sfx, store, lerp, easeOut } = PP;
  const A = PP.art;

  const GAME_ID = 'gem-swap';
  const N = 8, TYPES = 6;
  const MODES = [
    { label: 'Moves', desc: '30 moves for the best score' },
    { label: 'Timed', desc: '90 seconds of fast swapping' },
    { label: 'Zen', desc: 'No limits, just relax' },
  ];
  const GEM = [
    { col: '#ff3b5c', shape: 'round' }, { col: '#ff9f1c', shape: 'square' }, { col: '#ffd93b', shape: 'tri' },
    { col: '#35d07f', shape: 'emerald' }, { col: '#3aa8ff', shape: 'diamond' }, { col: '#b45cff', shape: 'hex' },
  ];

  let mode = 0;
  let grid, score, moves, timer, sel, swap, falling, busy, idle, hint, chain, over, shown;
  let geo = {};

  // ── GEMME DISEGNATE (in cache) ──────────────────
  function shapePath(c, shape, r) {
    c.beginPath();
    const poly = (n, rot, rr = r) => { for (let k = 0; k < n; k++) { const a = rot + k * Math.PI * 2 / n; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } c.closePath(); };
    if (shape === 'round') c.arc(0, 0, r * 0.92, 0, Math.PI * 2);
    else if (shape === 'square') c.roundRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6, r * 0.25);
    else if (shape === 'tri') poly(3, -Math.PI / 2, r * 1.02);
    else if (shape === 'emerald') { const a = r * 0.72, b = r * 0.9, k = r * 0.3; c.moveTo(-a + k, -b); c.lineTo(a - k, -b); c.lineTo(a, -b + k); c.lineTo(a, b - k); c.lineTo(a - k, b); c.lineTo(-a + k, b); c.lineTo(-a, b - k); c.lineTo(-a, -b + k); c.closePath(); }
    else if (shape === 'diamond') poly(4, -Math.PI / 2, r * 1.02);
    else poly(6, 0, r * 0.95);
  }
  function gemSprite(t, s) {
    return A.sprite(`gem${t}`, s, s, (c, w) => {
      const g = GEM[t], r = w * 0.4;
      c.translate(w / 2, w / 2);
      c.save(); c.translate(0, w * 0.04); shapePath(c, g.shape, r); c.fillStyle = 'rgba(0,0,0,.35)'; c.filter = 'blur(2px)'; c.fill(); c.restore();
      c.filter = 'none';
      shapePath(c, g.shape, r);
      const grad = c.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
      grad.addColorStop(0, A.shade(g.col, 0.55)); grad.addColorStop(0.45, g.col); grad.addColorStop(1, A.shade(g.col, -0.5));
      c.fillStyle = grad; c.fill();
      c.save(); c.clip();
      // sfaccettature: tavola centrale e spicchi luce/ombra
      c.globalAlpha = 0.5;
      const facets = 8;
      for (let k = 0; k < facets; k++) {
        const a0 = k * Math.PI * 2 / facets, a1 = (k + 1) * Math.PI * 2 / facets;
        c.beginPath(); c.moveTo(Math.cos(a0) * r * 0.42, Math.sin(a0) * r * 0.42); c.lineTo(Math.cos(a0) * r * 1.3, Math.sin(a0) * r * 1.3); c.lineTo(Math.cos(a1) * r * 1.3, Math.sin(a1) * r * 1.3); c.lineTo(Math.cos(a1) * r * 0.42, Math.sin(a1) * r * 0.42); c.closePath();
        const light = Math.cos((a0 + a1) / 2 + 2.3);
        c.fillStyle = light > 0 ? `rgba(255,255,255,${light * 0.35})` : `rgba(0,0,0,${-light * 0.3})`; c.fill();
      }
      c.globalAlpha = 1;
      c.beginPath(); c.arc(0, 0, r * 0.42, 0, Math.PI * 2);
      const tg = c.createLinearGradient(-r * 0.4, -r * 0.4, r * 0.4, r * 0.4); tg.addColorStop(0, A.alpha(A.shade(g.col, 0.6), 0.9)); tg.addColorStop(1, A.alpha(g.col, 0.5));
      c.fillStyle = tg; c.fill();
      c.restore();
      shapePath(c, g.shape, r); c.strokeStyle = A.shade(g.col, -0.55); c.lineWidth = Math.max(1, w * 0.02); c.stroke();
      // scintilla
      c.fillStyle = 'rgba(255,255,255,.9)'; c.beginPath(); c.ellipse(-r * 0.35, -r * 0.42, r * 0.16, r * 0.08, -0.6, 0, Math.PI * 2); c.fill();
    });
  }

  // ── PARTITA ─────────────────────────────────────
  const rnd = () => Math.floor(Math.random() * TYPES);
  function start() {
    grid = [];
    for (let y = 0; y < N; y++) { grid.push([]); for (let x = 0; x < N; x++) { let t; do { t = rnd(); } while ((x > 1 && grid[y][x - 1].t === t && grid[y][x - 2].t === t) || (y > 1 && grid[y - 1][x].t === t && grid[y - 2][x].t === t)); grid[y].push({ t, sp: null, oy: -(N - y) - 2 - Math.random(), vy: 0 }); } }
    score = 0; moves = 30; timer = 90; sel = null; swap = null; busy = false; idle = 0; hint = null; chain = 0; over = false; shown = 0;
    if (!hasMove()) start();
    store.set('played', store.get('played', 0) + 1);
  }
  const at = (x, y) => (x >= 0 && y >= 0 && x < N && y < N ? grid[y][x] : null);

  function findMatches() {
    const runs = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N;) { const t = grid[y][x] && grid[y][x].t; let k = x + 1; while (k < N && grid[y][k] && grid[y][k].t === t && t >= 0) k++; if (k - x >= 3 && t >= 0) runs.push({ cells: Array.from({ length: k - x }, (_, i) => [x + i, y]), dir: 'h' }); x = k; }
    for (let x = 0; x < N; x++) for (let y = 0; y < N;) { const t = grid[y][x] && grid[y][x].t; let k = y + 1; while (k < N && grid[k][x] && grid[k][x].t === t && t >= 0) k++; if (k - y >= 3 && t >= 0) runs.push({ cells: Array.from({ length: k - y }, (_, i) => [x, y + i]), dir: 'v' }); y = k; }
    return runs;
  }
  function hasMove() {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const b = at(x + dx, y + dy); if (!b) continue;
      const a = grid[y][x];
      if (a.t === -1 || b.t === -1) return [[x, y], [x + dx, y + dy]];
      [grid[y][x], grid[y + dy][x + dx]] = [b, a];
      const m = findMatches().length;
      [grid[y][x], grid[y + dy][x + dx]] = [a, b];
      if (m) return [[x, y], [x + dx, y + dy]];
    }
    return null;
  }

  function trySwap(a, b) {
    if (busy || over) return;
    swap = { a, b, t: 0, back: false };
    busy = true; idle = 0; hint = null;
    sfx.tone(440, 0.04, 'sine', 0.06);
  }
  function doSwap(a, b) { const [ax, ay] = a, [bx, by] = b; [grid[ay][ax], grid[by][bx]] = [grid[by][bx], grid[ay][ax]]; }

  function afterSwap() {
    const { a, b } = swap;
    const ga = grid[a[1]][a[0]], gb = grid[b[1]][b[0]];
    // stella: elimina tutte le gemme del colore scambiato
    if (ga.t === -1 || gb.t === -1) {
      const star = ga.t === -1 ? a : b, other = ga.t === -1 ? gb : ga;
      const kill = new Set([star[1] * N + star[0]]);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (grid[y][x].t === other.t || other.t === -1) kill.add(y * N + x);
      swap = null; useMove(); chain = 0;
      PP.shake = 8; sfx.tone(980, 0.3, 'sine', 0.1, 1600);
      return clear(kill, []);
    }
    const m = findMatches();
    if (!m.length) { swap.back = true; swap.t = 0; sfx.tone(200, 0.06, 'square', 0.04); return; }
    swap = null; useMove(); chain = 0;
    resolve([a, b]);
  }
  function useMove() { if (mode === 0) moves--; }

  // risolve le combinazioni, crea le gemme speciali, poi fa cadere
  function resolve(origins) {
    const runs = findMatches();
    if (!runs.length) { busy = false; chain = 0; checkEnd(); if (!hasMove() && !over) shuffle(); return; }
    chain++;
    const kill = new Set(), make = [];
    const byCell = new Map();
    for (const r of runs) for (const [x, y] of r.cells) { const k = y * N + x; byCell.set(k, (byCell.get(k) || []).concat(r)); kill.add(k); }
    // incroci (L/T) → bomba
    for (const [k, rs] of byCell) if (rs.length > 1) make.push({ k, sp: 'bomb', t: grid[(k / N) | 0][k % N].t });
    for (const r of runs) {
      if (r.cells.length < 4 || r.cells.some(([x, y]) => make.some(m => m.k === y * N + x))) continue;
      const o = r.cells.find(([x, y]) => origins && origins.some(([ox, oy]) => ox === x && oy === y)) || r.cells[Math.floor(r.cells.length / 2)];
      make.push({ k: o[1] * N + o[0], sp: r.cells.length >= 5 ? 'star' : r.dir === 'h' ? 'col' : 'row', t: grid[o[1]][o[0]].t });
    }
    clear(kill, make);
  }
  function clear(kill, make) {
    // le speciali coinvolte esplodono
    let grew = true;
    while (grew) {
      grew = false;
      for (const k of [...kill]) {
        const x = k % N, y = (k / N) | 0, g = grid[y][x]; if (!g || !g.sp || g.used) continue;
        g.used = true;
        const add = [];
        if (g.sp === 'row') for (let i = 0; i < N; i++) add.push(y * N + i);
        if (g.sp === 'col') for (let i = 0; i < N; i++) add.push(i * N + x);
        if (g.sp === 'bomb') for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (at(x + dx, y + dy)) add.push((y + dy) * N + x + dx);
        for (const a of add) if (!kill.has(a)) { kill.add(a); grew = true; }
        const p = cellXY(x, y);
        if (g.sp === 'row') PP.burst(p.x, p.y, ['#fff', GEM[Math.max(0, g.t)].col], 30, 600, 3, 0.5, 0);
        else PP.burst(p.x, p.y, ['#fff', '#ffd166'], 30, 380, 4, 0.6, 0);
        sfx.tone(700, 0.15, 'sawtooth', 0.06, 300); PP.shake = 6;
      }
    }
    const made = new Set(make.map(m => m.k));
    let gained = 0;
    for (const k of kill) {
      const x = k % N, y = (k / N) | 0, g = grid[y][x];
      if (made.has(k)) continue;
      const p = cellXY(x, y);
      PP.burst(p.x, p.y, [g.t >= 0 ? GEM[g.t].col : '#fff', '#fff'], 7, 180, 3, 0.45, 200);
      grid[y][x] = null; gained += 10;
    }
    for (const m of make) { const x = m.k % N, y = (m.k / N) | 0; grid[y][x] = { t: m.sp === 'star' ? -1 : m.t, sp: m.sp === 'star' ? 'star' : m.sp, oy: 0, vy: 0, pop: 1 }; gained += 30; }
    gained *= chain || 1;
    score += gained;
    if (gained) { const anyK = [...kill][0]; const p = cellXY(anyK % N, (anyK / N) | 0); PP.floatText(`+${gained}${chain > 1 ? ` ×${chain}` : ''}`, p.x, p.y, chain > 2 ? '#ffd166' : '#fff', 18 + Math.min(10, chain * 2)); }
    sfx.tone(520 + chain * 70, 0.08, 'triangle', 0.09);
    // gravità
    for (let x = 0; x < N; x++) {
      let w = N - 1;
      for (let y = N - 1; y >= 0; y--) if (grid[y][x]) { if (w !== y) { grid[w][x] = grid[y][x]; grid[w][x].oy = (grid[w][x].oy || 0) - (w - y); grid[w][x].vy = 0; grid[y][x] = null; } w--; }
      for (let y = w, k = 1; y >= 0; y--, k++) grid[y][x] = { t: rnd(), sp: null, oy: -(w + 1) - k * 0.15, vy: 0 };
    }
    falling = true;
  }
  function shuffle() {
    const all = grid.flat();
    do { PP.shuffle(all); for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) grid[y][x] = all[y * N + x]; } while (findMatches().length || !hasMove());
    PP.floatText('Shuffle!', PP.W / 2, geo.by + geo.size / 2, '#fff', 26);
  }
  function checkEnd() {
    if ((mode === 0 && moves <= 0) || (mode === 1 && timer <= 0)) {
      over = true;
      const key = `best-${mode}`, b = store.get(key, 0), rec = score > b;
      if (rec) store.set(key, score);
      if (rec) sfx.win(); else sfx.lose();
      PP.game.overDelay = 600;
      PP.result({ title: mode === 0 ? 'Out of moves' : 'Time!', score, record: rec && b > 0, best: Math.max(b, score) });
    }
  }

  // ── GEOMETRIA ───────────────────────────────────
  function layout() {
    const W = PP.W, H = PP.H, top = 62;
    const size = Math.min(W - 20, H - top - 16, 680);
    geo = { W, H, size, bx: (W - size) / 2, by: top + (H - top - 16 - size) / 2, c: size / N };
  }
  const cellXY = (x, y) => ({ x: geo.bx + (x + 0.5) * geo.c, y: geo.by + (y + 0.5) * geo.c });

  function draw(ctx, W, H) {
    layout();
    const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#2a1450'); bg.addColorStop(1, '#0c0a24');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.save(); ctx.globalAlpha = 0.18; ctx.fillStyle = A.pat(ctx, 'clouds', { seed: 11, scale: 2 }); ctx.fillRect(0, 0, W, H); ctx.restore();
    for (let k = 0; k < 40; k++) { const x = (k * 197.3) % W, y = (k * 131.7) % H, tw = 0.5 + 0.5 * Math.sin(PP.time * 2 + k); ctx.fillStyle = `rgba(255,255,255,${0.15 + tw * 0.4})`; ctx.fillRect(x, y, 1.6, 1.6); }
    A.vignette(ctx, W, H, 0.5);
    const { bx, by, size, c } = geo;
    // vassoio in velluto con cornice dorata
    A.drop(ctx, 30, 10, 0.6, () => { ctx.fillStyle = '#c99a3c'; ctx.beginPath(); ctx.roundRect(bx - 10, by - 10, size + 20, size + 20, 18); ctx.fill(); });
    const fr = ctx.createLinearGradient(bx, by - 10, bx, by + size + 10); fr.addColorStop(0, '#f3d27a'); fr.addColorStop(0.5, '#b07a22'); fr.addColorStop(1, '#f0c867');
    ctx.fillStyle = fr; ctx.beginPath(); ctx.roundRect(bx - 10, by - 10, size + 20, size + 20, 18); ctx.fill();
    ctx.save(); ctx.beginPath(); ctx.roundRect(bx, by, size, size, 10); ctx.clip();
    ctx.fillStyle = '#26123f'; ctx.fillRect(bx, by, size, size);
    ctx.fillStyle = A.pat(ctx, 'felt', { color: '#2d1550', scale: 0.5 }); ctx.fillRect(bx, by, size, size);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if ((x + y) % 2) { ctx.fillStyle = 'rgba(255,255,255,.04)'; ctx.fillRect(bx + x * c, by + y * c, c, c); }
    const ig = ctx.createLinearGradient(0, by, 0, by + 24); ig.addColorStop(0, 'rgba(0,0,0,.5)'); ig.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = ig; ctx.fillRect(bx, by, size, 24);
    if (grid) {
      const s = Math.round(c);
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const g = grid[y][x]; if (!g) continue;
        let px = x, py = y + (g.oy || 0);
        if (swap) {
          const k = easeOut(clamp(swap.t, 0, 1)), [ax, ay] = swap.a, [bx2, by2] = swap.b;
          const f = swap.back ? 1 - k : k;
          if (x === ax && y === ay) { px = lerp(ax, bx2, swap.back ? 1 - f : f); py = lerp(ay, by2, swap.back ? 1 - f : f); }
          else if (x === bx2 && y === by2) { px = lerp(bx2, ax, swap.back ? 1 - f : f); py = lerp(by2, ay, swap.back ? 1 - f : f); }
        }
        const p = { x: bx + (px + 0.5) * c, y: by + (py + 0.5) * c };
        if (p.y < by - c) continue;
        const isSel = sel && sel[0] === x && sel[1] === y, isHint = hint && hint.some(([hx, hy]) => hx === x && hy === y) && Math.sin(PP.time * 6) > 0;
        const sc = (isSel ? 1.08 + Math.sin(PP.time * 8) * 0.04 : 1) * (g.pop ? 1 + g.pop * 0.3 : 1);
        if (isSel || isHint) A.glow(ctx, p.x, p.y, c * 0.7, '#ffffff', 0.35);
        if (g.t === -1) drawStar(ctx, p.x, p.y, c * 0.42);
        else { ctx.save(); ctx.translate(p.x, p.y); ctx.scale(sc, sc); ctx.drawImage(gemSprite(g.t, s), -s / 2, -s / 2, s, s); ctx.restore(); }
        if (g.sp === 'row' || g.sp === 'col') { ctx.save(); ctx.translate(p.x, p.y); if (g.sp === 'col') ctx.rotate(Math.PI / 2); ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = c * 0.05; for (const d of [-1, 1]) { ctx.beginPath(); ctx.moveTo(-c * 0.32, d * c * 0.1); ctx.lineTo(c * 0.32, d * c * 0.1); ctx.stroke(); } ctx.restore(); }
        if (g.sp === 'bomb') { A.glow(ctx, p.x, p.y, c * 0.55, '#ffd166', 0.35 + 0.2 * Math.sin(PP.time * 6)); ctx.strokeStyle = 'rgba(255,240,200,.9)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(p.x, p.y, c * 0.36, 0, Math.PI * 2); ctx.stroke(); }
      }
    }
    ctx.restore();
    PP.drawFx();
    // intestazione
    PP.text(`${shown}`, 14, 26, 26, '#fff', 'left', 900);
    const sub = mode === 0 ? `${Math.max(0, moves)} moves left` : mode === 1 ? `${Math.ceil(Math.max(0, timer))} seconds left` : 'Zen mode';
    PP.text(`${sub} · best ${store.get(`best-${mode}`, 0)}`, 14, 48, 11.5, 'rgba(255,255,255,.72)', 'left', 650);
    if (mode !== 2 && grid) {
      const bw = Math.min(200, W - 260), k = mode === 0 ? moves / 30 : timer / 90;
      if (bw > 60) { const x = W - 110 - bw; ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.beginPath(); ctx.roundRect(x, 24, bw, 10, 5); ctx.fill(); ctx.fillStyle = k < 0.2 ? '#ff5f5f' : '#ff5fa2'; ctx.beginPath(); ctx.roundRect(x, 24, Math.max(6, bw * clamp(k, 0, 1)), 10, 5); ctx.fill(); }
    }
    A.grain(ctx, W, H, 0.035);
  }
  function drawStar(ctx, x, y, r) {
    ctx.save(); ctx.translate(x, y); ctx.rotate(PP.time * 1.5);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.2);
    g.addColorStop(0, '#fff'); g.addColorStop(0.5, '#ffe28a'); g.addColorStop(1, '#ff7ad9');
    ctx.fillStyle = g; ctx.beginPath();
    for (let k = 0; k < 10; k++) { const a = k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r * 1.05; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    ctx.closePath(); ctx.fill(); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    A.glow(ctx, x, y, r * 2, '#ffd1f0', 0.4);
  }

  // ── INPUT ───────────────────────────────────────
  let down = null;
  function cellAt(p) { const x = Math.floor((p.x - geo.bx) / geo.c), y = Math.floor((p.y - geo.by) / geo.c); return x >= 0 && y >= 0 && x < N && y < N ? [x, y] : null; }
  function pointerDown(p) {
    if (!grid || busy || over) return;
    const c = cellAt(p); if (!c) { sel = null; return; }
    down = { c, x: p.x, y: p.y };
    if (sel && Math.abs(sel[0] - c[0]) + Math.abs(sel[1] - c[1]) === 1) { trySwap(sel, c); sel = null; down = null; return; }
    sel = c; sfx.tone(600, 0.02, 'sine', 0.04);
  }
  function pointerMove(p) {
    if (!down || busy) return;
    const dx = p.x - down.x, dy = p.y - down.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > geo.c * 0.4) {
      const d = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      const t = [down.c[0] + d[0], down.c[1] + d[1]];
      if (at(...t)) { trySwap(down.c, t); sel = null; }
      down = null;
    }
  }
  function pointerUp() { down = null; }

  function update(dt) {
    if (!grid) return;
    shown += (score - shown) * Math.min(1, dt * 10);
    if (Math.abs(score - shown) < 1) shown = score;
    shown = Math.round(shown);
    if (mode === 1 && !over && grid) { timer -= dt; if (timer <= 0 && !busy) checkEnd(); }
    for (const row of grid) for (const g of row) if (g && g.pop) g.pop = Math.max(0, g.pop - dt * 4);
    if (swap) { swap.t += dt * 5; if (swap.t >= 1) { if (swap.back) { doSwap(swap.a, swap.b); swap = null; busy = false; } else { doSwap(swap.a, swap.b); swap.t = 1; afterSwap(); } } return; }
    // caduta
    let moving = false;
    for (const row of grid) for (const g of row) if (g && g.oy < 0) { g.vy += dt * 38; g.oy = Math.min(0, g.oy + g.vy * dt); if (g.oy === 0) g.vy = 0; else moving = true; }
    if (falling && !moving) { falling = false; sfx.tone(260, 0.03, 'triangle', 0.04); resolve(null); }
    if (!busy && !over) { idle += dt; if (idle > 5 && !hint) hint = hasMove(); }
  }
  // all'inizio cadono tutte: il primo "resolve" non deve contare
  const _start = start;

  function demo(n) {
    start();
    for (const row of grid) for (const g of row) g.oy = 0;
    if (n) { score = shown = [0, 1840, 5260, 640][n]; moves = [30, 17, 6, 25][n]; timer = 52; grid[3][4].sp = 'row'; grid[5][2].sp = 'bomb'; if (n === 2) grid[2][6] = { t: -1, sp: 'star', oy: 0, vy: 0 }; }
    if (n === 3) sel = [3, 3];
    falling = false; busy = false;
  }

  function icon(c, S) {
    const bg = c.createLinearGradient(0, 0, S, S); bg.addColorStop(0, '#2a1450'); bg.addColorStop(1, '#0c0a24'); c.fillStyle = bg; c.fillRect(0, 0, S, S);
    const s = S * 0.36;
    const P = [[0.3, 0.3, 0], [0.7, 0.3, 4], [0.3, 0.7, 3], [0.7, 0.7, 5]];
    for (const [x, y, t] of P) c.drawImage(gemSprite(t, Math.round(s)), S * x - s / 2, S * y - s / 2, s, s);
    drawStar(c, S * 0.5, S * 0.5, S * 0.12);
  }

  PP.run({
    id: GAME_ID,
    title: 'Gem Swap',
    intro: 'Swap two neighbouring gems to line up three or more of a kind.\nMatch four or five, or make an L or T shape, to create powerful special gems.',
    stats: () => [{ label: 'Best', value: store.get(`best-${mode}`, 0), hi: true }, { label: 'Games', value: store.get('played', 0) }],
    choices: () => [{ label: 'Mode', style: 'cards', value: mode, options: MODES, onChange: i => { mode = i; store.set('mode', i); PP.showMain(); } }],
    pauseText: () => `${score} points`,
    init() { mode = store.get('mode', 0); },
    start() { _start(); falling = true; busy = true; chain = 0; },
    update, draw, pointerDown, pointerMove, pointerUp, demo, icon,
  });
})();
