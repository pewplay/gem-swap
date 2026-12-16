/* Gem Swap - swap neighbouring gems to line up three or more.
 * PewPlay original, revised 14/12/2026: common pp-start/pp-panel shell,
 * jeweller's tray: ivory and deep teal velvet with a gold frame (dark teal in dark theme), symbol on every gem
 * (toggle L), keyboard cursor (arrows + Enter, then an arrow to swap),
 * hint button beside the original idle hint, aria-live announcements
 * and reduced-motion support. Board, modes, specials and scoring keep
 * their original numbers, so saved bests stay comparable; the Zen best
 * is now saved too (before it was shown but never stored).
 * Plain JavaScript, no dependencies. All art is drawn with the canvas
 * API and every sound is synthesized with Web Audio.
 */
(function () {
  'use strict';

  var GAME_ID = 'gem-swap';
  var FONT = 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", "Nunito", "Trebuchet MS", system-ui, sans-serif';
  var TAU = Math.PI * 2;
  var REDUCED = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  function isLight() { return document.documentElement.getAttribute('data-theme') === 'light'; }
  function announce(msg) {
    var el = document.getElementById('sr-status');
    if (el) el.textContent = msg;
  }

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */
  var store = {
    get: function (k, d) {
      try { var v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; }
    },
    set: function (k, v) {
      try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ }
    }
  };
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function easeOut(t) { return 1 - Math.pow(1 - t, 3); }
  function shade(hex, k) {
    var n = parseInt(hex.slice(1), 16);
    var r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    if (k >= 0) { r += (255 - r) * k; g += (255 - g) * k; b += (255 - b) * k; }
    else { r *= 1 + k; g *= 1 + k; b *= 1 + k; }
    return 'rgb(' + Math.round(r) + ',' + Math.round(g) + ',' + Math.round(b) + ')';
  }
  function alpha(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  /* ------------------------------------------------------------------ */
  /* Audio (synthesized, only after a gesture)                           */
  /* ------------------------------------------------------------------ */
  var ac = null, master = null, muted = store.get('muted', false);
  function ensureAudio() {
    if (ac) { if (ac.state === 'suspended') ac.resume().catch(function () {}); return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    } catch (e) { ac = null; }
  }
  function tone(freq, dur, type, vol, to, delay) {
    if (!ac || muted) return;
    dur = dur || 0.12; type = type || 'sine'; vol = vol || 0.3; delay = delay || 0;
    var t = ac.currentTime + delay;
    var o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function chord(freqs, dur, type, vol, gap) {
    freqs.forEach(function (f, i) { tone(f, dur, type, vol, null, i * gap); });
  }

  /* ------------------------------------------------------------------ */
  /* Board: original numbers (8x8, 6 kinds, Moves 30 / Timed 90 / Zen)  */
  /* ------------------------------------------------------------------ */
  var N = 8, TYPES = 6;
  var MODES = [
    { label: 'Moves', desc: '30 moves for the best score' },
    { label: 'Timed', desc: '90 seconds of fast swapping' },
    { label: 'Zen', desc: 'No limits, just relax' }
  ];
  /* Every colour also has its own cut and symbol, never colour alone. */
  var GEM = [
    { col: '#ff3b5c', shape: 'round',   sym: '●', name: 'ruby circle' },
    { col: '#ff9f1c', shape: 'square',  sym: '■', name: 'amber square' },
    { col: '#ffd93b', shape: 'tri',     sym: '▲', name: 'topaz triangle' },
    { col: '#35d07f', shape: 'emerald', sym: '◆', name: 'emerald' },
    { col: '#3aa8ff', shape: 'diamond', sym: '✚', name: 'sapphire diamond' },
    { col: '#b45cff', shape: 'hex',     sym: '☾', name: 'amethyst hexagon' }
  ];

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var W = 0, H = 0, dpr = 1, geo = {};
  var state = 'menu'; /* menu | play | pause | over */
  var mode = store.get('mode', 0);
  var symbols = store.get('symbols', true);
  var grid = null, score = 0, shown = 0, moves = 30, timer = 90;
  var sel = null, cursor = [3, 3], cursorOn = false;
  var swap = null, falling = false, busy = false, idle = 0, hint = null;
  var chain = 0, over = false, speed = 1, time = 0, shake = 0;
  var parts = [], floats = [];

  function layout() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = Math.max(1, canvas.clientWidth);
    H = Math.max(1, canvas.clientHeight);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    var top = W <= 640 ? 152 : (H <= 520 ? 94 : 112);
    var size = Math.min(W - 36, H - top - 26, 660);
    geo = { size: size, bx: (W - size) / 2, by: top + (H - top - 16 - size) / 2, c: size / N };
  }
  function cellXY(x, y) { return { x: geo.bx + (x + 0.5) * geo.c, y: geo.by + (y + 0.5) * geo.c }; }

  /* ------------------------------------------------------------------ */
  /* Gem sprites (cached, original faceted look)                         */
  /* ------------------------------------------------------------------ */
  function shapePath(c, shape, r) {
    c.beginPath();
    function poly(n, rot, rr) {
      for (var k = 0; k < n; k++) {
        var a = rot + k * TAU / n;
        if (k === 0) c.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      c.closePath();
    }
    if (shape === 'round') c.arc(0, 0, r * 0.92, 0, TAU);
    else if (shape === 'square') c.roundRect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6, r * 0.25);
    else if (shape === 'tri') poly(3, -Math.PI / 2, r * 1.02);
    else if (shape === 'emerald') {
      var a = r * 0.72, b = r * 0.9, k = r * 0.3;
      c.moveTo(-a + k, -b); c.lineTo(a - k, -b); c.lineTo(a, -b + k); c.lineTo(a, b - k);
      c.lineTo(a - k, b); c.lineTo(-a + k, b); c.lineTo(-a, b - k); c.lineTo(-a, -b + k);
      c.closePath();
    }
    else if (shape === 'diamond') poly(4, -Math.PI / 2, r * 1.02);
    else poly(6, 0, r * 0.95);
  }
  var spriteCache = {};
  function gemSprite(t, s) {
    var key = t + '@' + s + '@' + dpr + (symbols ? 's' : '');
    if (spriteCache[key]) return spriteCache[key];
    var cv = document.createElement('canvas');
    cv.width = cv.height = Math.ceil(s * dpr);
    var c = cv.getContext('2d');
    c.scale(dpr, dpr);
    var g = GEM[t], r = s * 0.4;
    c.translate(s / 2, s / 2);
    c.save(); c.translate(0, s * 0.04); shapePath(c, g.shape, r);
    c.fillStyle = 'rgba(0,0,0,.35)'; c.filter = 'blur(2px)'; c.fill(); c.restore();
    c.filter = 'none';
    shapePath(c, g.shape, r);
    var grad = c.createRadialGradient(-r * 0.3, -r * 0.4, r * 0.1, 0, 0, r * 1.1);
    grad.addColorStop(0, shade(g.col, 0.55));
    grad.addColorStop(0.45, g.col);
    grad.addColorStop(1, shade(g.col, -0.5));
    c.fillStyle = grad; c.fill();
    c.save(); c.clip();
    c.globalAlpha = 0.5;
    for (var k = 0; k < 8; k++) {
      var a0 = k * TAU / 8, a1 = (k + 1) * TAU / 8;
      c.beginPath();
      c.moveTo(Math.cos(a0) * r * 0.42, Math.sin(a0) * r * 0.42);
      c.lineTo(Math.cos(a0) * r * 1.3, Math.sin(a0) * r * 1.3);
      c.lineTo(Math.cos(a1) * r * 1.3, Math.sin(a1) * r * 1.3);
      c.lineTo(Math.cos(a1) * r * 0.42, Math.sin(a1) * r * 0.42);
      c.closePath();
      var light = Math.cos((a0 + a1) / 2 + 2.3);
      c.fillStyle = light > 0 ? 'rgba(255,255,255,' + light * 0.35 + ')' : 'rgba(0,0,0,' + -light * 0.3 + ')';
      c.fill();
    }
    c.globalAlpha = 1;
    c.beginPath(); c.arc(0, 0, r * 0.42, 0, TAU);
    var tg = c.createLinearGradient(-r * 0.4, -r * 0.4, r * 0.4, r * 0.4);
    tg.addColorStop(0, shade(g.col, 0.6)); tg.addColorStop(1, g.col);
    c.globalAlpha = 0.75; c.fillStyle = tg; c.fill(); c.globalAlpha = 1;
    c.restore();
    shapePath(c, g.shape, r);
    c.strokeStyle = shade(g.col, -0.55);
    c.lineWidth = Math.max(1, s * 0.02); c.stroke();
    c.fillStyle = 'rgba(255,255,255,.9)';
    c.beginPath(); c.ellipse(-r * 0.35, -r * 0.42, r * 0.16, r * 0.08, -0.6, 0, TAU); c.fill();
    if (symbols) {
      c.font = '800 ' + Math.round(s * 0.3) + 'px ' + FONT;
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.lineWidth = Math.max(2, s * 0.05);
      c.strokeStyle = 'rgba(0,0,0,.45)';
      c.strokeText(g.sym, 0, s * 0.02);
      c.fillStyle = 'rgba(255,255,255,.95)';
      c.fillText(g.sym, 0, s * 0.02);
    }
    spriteCache[key] = cv;
    return cv;
  }
  function glow(x, y, r, color, a) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, alpha(color, a)); g.addColorStop(1, alpha(color, 0));
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    ctx.restore();
  }
  function burst(x, y, colors, n, spd, size, life, grav) {
    if (REDUCED) n = Math.ceil(n / 3);
    for (var i = 0; i < n; i++) {
      var a = Math.random() * TAU, v = spd * (0.3 + Math.random() * 0.7);
      parts.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - spd * 0.25,
        col: colors[(Math.random() * colors.length) | 0], s: size * (0.6 + Math.random() * 0.8),
        t: 0, life: life * (0.7 + Math.random() * 0.6), grav: grav || 0 });
    }
  }
  function floatText(str, x, y, color, size) {
    floats.push({ str: str, x: x, y: y, color: color, size: size, t: 0 });
  }

  /* ------------------------------------------------------------------ */
  /* Game logic (original)                                               */
  /* ------------------------------------------------------------------ */
  function rnd() { return Math.floor(Math.random() * TYPES); }
  function at(x, y) { return (x >= 0 && y >= 0 && x < N && y < N && grid) ? grid[y][x] : null; }

  function start() {
    grid = [];
    for (var y = 0; y < N; y++) {
      grid.push([]);
      for (var x = 0; x < N; x++) {
        var t;
        do { t = rnd(); } while ((x > 1 && grid[y][x - 1].t === t && grid[y][x - 2].t === t) ||
                                 (y > 1 && grid[y - 1][x].t === t && grid[y - 2][x].t === t));
        grid[y].push({ t: t, sp: null, oy: -(N - y) - 2 - Math.random(), vy: 0 });
      }
    }
    score = 0; shown = 0; moves = 30; timer = 90;
    sel = null; swap = null; idle = 0; hint = null; chain = 0; over = false;
    parts = []; floats = []; shake = 0;
    if (!hasMove()) { start(); return; }
    falling = true; busy = true;
    store.set('played', store.get('played', 0) + 1);
  }

  function findMatches() {
    var runs = [], x, y, k, t;
    for (y = 0; y < N; y++) for (x = 0; x < N;) {
      t = grid[y][x] && grid[y][x].t; k = x + 1;
      while (k < N && grid[y][k] && grid[y][k].t === t && t >= 0) k++;
      if (k - x >= 3 && t >= 0) runs.push({ cells: range(k - x).map(function (i) { return [x + i, y]; }), dir: 'h' });
      x = k;
    }
    for (x = 0; x < N; x++) for (y = 0; y < N;) {
      t = grid[y][x] && grid[y][x].t; k = y + 1;
      while (k < N && grid[k][x] && grid[k][x].t === t && t >= 0) k++;
      if (k - y >= 3 && t >= 0) runs.push({ cells: range(k - y).map(function (i) { return [x, y + i]; }), dir: 'v' });
      y = k;
    }
    return runs;
  }
  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }

  function hasMove() {
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) {
      var dirs = [[1, 0], [0, 1]];
      for (var d = 0; d < 2; d++) {
        var dx = dirs[d][0], dy = dirs[d][1];
        var b = at(x + dx, y + dy); if (!b) continue;
        var a = grid[y][x];
        if (a.t === -1 || b.t === -1) return [[x, y], [x + dx, y + dy]];
        grid[y][x] = b; grid[y + dy][x + dx] = a;
        var m = findMatches().length;
        grid[y][x] = a; grid[y + dy][x + dx] = b;
        if (m) return [[x, y], [x + dx, y + dy]];
      }
    }
    return null;
  }

  function trySwap(a, b) {
    if (busy || over || state !== 'play') return false;
    swap = { a: a, b: b, t: 0, back: false };
    busy = true; idle = 0; hint = null;
    tone(440, 0.04, 'sine', 0.06);
    return true;
  }
  function doSwap(a, b) {
    var tmp = grid[a[1]][a[0]];
    grid[a[1]][a[0]] = grid[b[1]][b[0]];
    grid[b[1]][b[0]] = tmp;
  }
  function afterSwap() {
    var a = swap.a, b = swap.b;
    var ga = grid[a[1]][a[0]], gb = grid[b[1]][b[0]];
    if (ga.t === -1 || gb.t === -1) {
      var star = ga.t === -1 ? a : b, other = ga.t === -1 ? gb : ga;
      var kill = {};
      kill[star[1] * N + star[0]] = true;
      for (var y = 0; y < N; y++) for (var x = 0; x < N; x++)
        if (grid[y][x].t === other.t || other.t === -1) kill[y * N + x] = true;
      swap = null; useMove(); chain = 0;
      if (!REDUCED) shake = 8;
      tone(980, 0.3, 'sine', 0.1, 1600);
      announce(other.t === -1 ? 'Rainbow star clears the whole board!' :
        'Rainbow star clears every ' + GEM[other.t].name + '!');
      return clear(kill, []);
    }
    var m = findMatches();
    if (!m.length) {
      swap.back = true; swap.t = 0;
      tone(200, 0.06, 'square', 0.04);
      announce('No line there, the gems swap back.');
      return;
    }
    swap = null; useMove(); chain = 0;
    resolve([a, b]);
  }
  function useMove() { if (mode === 0) moves--; }

  function resolve(origins) {
    var runs = findMatches();
    if (!runs.length) {
      busy = false; chain = 0;
      checkEnd();
      if (!hasMove() && !over) shuffleBoard();
      refreshHud();
      return;
    }
    chain++;
    var kill = {}, make = [], byCell = {};
    runs.forEach(function (r) {
      r.cells.forEach(function (cell) {
        var k = cell[1] * N + cell[0];
        (byCell[k] = byCell[k] || []).push(r);
        kill[k] = true;
      });
    });
    Object.keys(byCell).forEach(function (k) {
      if (byCell[k].length > 1) make.push({ k: +k, sp: 'bomb', t: grid[(k / N) | 0][k % N].t });
    });
    runs.forEach(function (r) {
      if (r.cells.length < 4) return;
      if (r.cells.some(function (cell) { return make.some(function (m) { return m.k === cell[1] * N + cell[0]; }); })) return;
      var o = null;
      r.cells.forEach(function (cell) {
        if (origins && origins.some(function (oo) { return oo[0] === cell[0] && oo[1] === cell[1]; })) o = cell;
      });
      if (!o) o = r.cells[Math.floor(r.cells.length / 2)];
      make.push({ k: o[1] * N + o[0],
        sp: r.cells.length >= 5 ? 'star' : (r.dir === 'h' ? 'col' : 'row'),
        t: grid[o[1]][o[0]].t });
    });
    if (make.length) {
      var kinds = make.map(function (m) {
        return m.sp === 'star' ? 'rainbow star' : m.sp === 'bomb' ? 'bomb gem' : 'striped gem';
      });
      announce('You created a ' + kinds.join(' and a ') + '!');
    } else if (chain > 1) announce('Chain x' + chain + '!');
    clear(kill, make);
  }

  function clear(kill, make) {
    var grew = true;
    while (grew) {
      grew = false;
      Object.keys(kill).forEach(function (ks) {
        var k = +ks, x = k % N, y = (k / N) | 0, g = grid[y][x];
        if (!g || !g.sp || g.used) return;
        g.used = true;
        var add = [], i, dx, dy;
        if (g.sp === 'row') for (i = 0; i < N; i++) add.push(y * N + i);
        if (g.sp === 'col') for (i = 0; i < N; i++) add.push(i * N + x);
        if (g.sp === 'bomb') for (dy = -1; dy <= 1; dy++) for (dx = -1; dx <= 1; dx++)
          if (at(x + dx, y + dy)) add.push((y + dy) * N + x + dx);
        add.forEach(function (a) { if (!kill[a]) { kill[a] = true; grew = true; } });
        var p = cellXY(x, y);
        if (g.sp === 'row' || g.sp === 'col')
          burst(p.x, p.y, ['#ffffff', GEM[Math.max(0, g.t)].col], 30, 600, 3, 0.5, 0);
        else burst(p.x, p.y, ['#ffffff', '#ffd166'], 30, 380, 4, 0.6, 0);
        tone(700, 0.15, 'sawtooth', 0.06, 300);
        if (!REDUCED) shake = 6;
      });
    }
    var made = {};
    make.forEach(function (m) { made[m.k] = true; });
    var gained = 0;
    Object.keys(kill).forEach(function (ks) {
      var k = +ks, x = k % N, y = (k / N) | 0, g = grid[y][x];
      if (made[k] || !g) return;
      var p = cellXY(x, y);
      burst(p.x, p.y, [g.t >= 0 ? GEM[g.t].col : '#ffffff', '#ffffff'], 7, 180, 3, 0.45, 200);
      grid[y][x] = null;
      gained += 10;
    });
    make.forEach(function (m) {
      var x = m.k % N, y = (m.k / N) | 0;
      grid[y][x] = { t: m.sp === 'star' ? -1 : m.t, sp: m.sp, oy: 0, vy: 0, pop: 1 };
      gained += 30;
    });
    gained *= chain || 1;
    score += gained;
    if (mode === 2 && score > store.get('best-2', 0)) store.set('best-2', score);
    if (gained) {
      var anyK = +Object.keys(kill)[0];
      var p2 = cellXY(anyK % N, (anyK / N) | 0);
      floatText('+' + gained + (chain > 1 ? ' ×' + chain : ''), p2.x, p2.y,
        chain > 2 ? '#ffd166' : (isLight() ? '#5b21b6' : '#ffffff'),
        18 + Math.min(10, chain * 2));
    }
    tone(520 + chain * 70, 0.08, 'triangle', 0.09);
    for (var x2 = 0; x2 < N; x2++) {
      var w = N - 1;
      for (var y2 = N - 1; y2 >= 0; y2--) {
        if (grid[y2][x2]) {
          if (w !== y2) {
            grid[w][x2] = grid[y2][x2];
            grid[w][x2].oy = (grid[w][x2].oy || 0) - (w - y2);
            grid[w][x2].vy = 0;
            grid[y2][x2] = null;
          }
          w--;
        }
      }
      for (var y3 = w, kk = 1; y3 >= 0; y3--, kk++)
        grid[y3][x2] = { t: rnd(), sp: null, oy: -(w + 1) - kk * 0.15, vy: 0 };
    }
    falling = true;
    refreshHud();
  }

  function shuffleBoard() {
    var all = [];
    grid.forEach(function (row) { row.forEach(function (g) { all.push(g); }); });
    var tries = 0;
    do {
      for (var i = all.length - 1; i > 0; i--) {
        var j = Math.floor(Math.random() * (i + 1));
        var tmp = all[i]; all[i] = all[j]; all[j] = tmp;
      }
      for (var y = 0; y < N; y++) for (var x = 0; x < N; x++) grid[y][x] = all[y * N + x];
    } while ((findMatches().length || !hasMove()) && ++tries < 200);
    if (findMatches().length || !hasMove()) { start(); return; }
    floatText('Shuffle!', W / 2, geo.by + geo.size / 2, isLight() ? '#5b21b6' : '#ffffff', 26);
    announce('No moves left, the board shuffles.');
  }

  function checkEnd() {
    if (over) return;
    if ((mode === 0 && moves <= 0) || (mode === 1 && timer <= 0)) {
      over = true;
      var key = 'best-' + mode, b = store.get(key, 0), rec = score > b;
      if (rec) store.set(key, score);
      if (rec) chord([523, 659, 784, 1047], 0.35, 'triangle', 0.18, 0.09);
      else chord([392, 330, 262], 0.4, 'sawtooth', 0.1, 0.12);
      announce((mode === 0 ? 'Out of moves. ' : 'Time up. ') + score + ' points.' +
        (rec && b > 0 ? ' New best!' : ''));
      setTimeout(function () { showOver(rec, Math.max(b, score)); }, REDUCED ? 60 : 600);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Drawing                                                             */
  /* ------------------------------------------------------------------ */
  function drawStar(x, y, r) {
    ctx.save();
    ctx.translate(x, y);
    if (!REDUCED) ctx.rotate(time * 1.5);
    var g = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 1.2);
    g.addColorStop(0, '#ffffff'); g.addColorStop(0.5, '#ffe28a'); g.addColorStop(1, '#ff7ad9');
    ctx.fillStyle = g;
    ctx.beginPath();
    for (var k = 0; k < 10; k++) {
      var a = k * Math.PI / 5, rr = k % 2 ? r * 0.45 : r * 1.05;
      if (k === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
      else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.restore();
    glow(x, y, r * 2, '#ffd1f0', 0.4);
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var light = isLight();
    var bg = ctx.createLinearGradient(0, 0, W, H);
    if (light) { bg.addColorStop(0, '#faf3df'); bg.addColorStop(0.55, '#f3e9d2'); bg.addColorStop(1, '#e8d9b8'); }
    else { bg.addColorStop(0, '#0b2e2c'); bg.addColorStop(0.55, '#0e3a36'); bg.addColorStop(1, '#07211f'); }
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    // diamond lattice on the jeweller's cloth + tiny sparkles
    ctx.strokeStyle = light ? 'rgba(146,110,40,.13)' : 'rgba(232,193,90,.10)';
    ctx.lineWidth = 1;
    var step = 56;
    ctx.beginPath();
    for (var lx = -H; lx < W + H; lx += step) {
      ctx.moveTo(lx, 0); ctx.lineTo(lx + H, H);
      ctx.moveTo(lx, 0); ctx.lineTo(lx - H, H);
    }
    ctx.stroke();
    for (var k = 0; k < 40; k++) {
      var sx = (k * 197.3) % W, sy = (k * 131.7) % H;
      var tw = REDUCED ? 0.6 : 0.5 + 0.5 * Math.sin(time * 2 + k);
      ctx.fillStyle = light ? 'rgba(146,110,40,' + (0.12 + tw * 0.25) + ')'
                            : 'rgba(255,240,200,' + (0.15 + tw * 0.4) + ')';
      ctx.fillRect(sx, sy, 1.8, 1.8);
    }
    var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) * 0.62);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, light ? 'rgba(120,86,30,.16)' : 'rgba(0,0,0,.45)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);

    if (!grid) return;
    // loose gems resting on the cloth in wide side spaces
    if (W - geo.size > 340) {
      var loose = [[0.09, 0.34, 0], [0.13, 0.58, 3], [0.08, 0.8, 4], [0.91, 0.34, 5], [0.87, 0.58, 2], [0.92, 0.8, 1]];
      for (var li = 0; li < loose.length; li++) {
        var ls = Math.round(Math.min(96, (W - geo.size) / 3.4));
        ctx.save(); ctx.globalAlpha = 0.9;
        ctx.drawImage(gemSprite(loose[li][2], ls), W * loose[li][0] - ls / 2, H * loose[li][1] - ls / 2, ls, ls);
        ctx.restore();
      }
    }
    ctx.save();
    if (shake > 0 && !REDUCED)
      ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    var bx = geo.bx, by = geo.by, size = geo.size, c = geo.c;
    ctx.save();
    ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#c99a3c';
    ctx.beginPath(); ctx.roundRect(bx - 10, by - 10, size + 20, size + 20, 18); ctx.fill();
    ctx.restore();
    var fr = ctx.createLinearGradient(bx, by - 10, bx, by + size + 10);
    fr.addColorStop(0, '#f3d27a'); fr.addColorStop(0.5, '#b07a22'); fr.addColorStop(1, '#f0c867');
    ctx.fillStyle = fr;
    ctx.beginPath(); ctx.roundRect(bx - 10, by - 10, size + 20, size + 20, 18); ctx.fill();
    ctx.save();
    ctx.beginPath(); ctx.roundRect(bx, by, size, size, 10); ctx.clip();
    ctx.fillStyle = light ? '#11635b' : '#0a3f3a';
    ctx.fillRect(bx, by, size, size);
    for (var y = 0; y < N; y++) for (var x = 0; x < N; x++)
      if ((x + y) % 2) {
        ctx.fillStyle = 'rgba(255,255,255,.055)';
        ctx.fillRect(bx + x * c, by + y * c, c, c);
      }
    var ig = ctx.createLinearGradient(0, by, 0, by + 24);
    ig.addColorStop(0, 'rgba(0,0,0,.35)'); ig.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = ig; ctx.fillRect(bx, by, size, 24);

    var s = Math.round(c);
    for (y = 0; y < N; y++) for (x = 0; x < N; x++) {
      var g = grid[y][x]; if (!g) continue;
      var px = x, py = y + (g.oy || 0);
      if (swap) {
        var kk = easeOut(clamp(swap.t, 0, 1));
        var f = swap.back ? 1 - kk : kk;
        var ax = swap.a[0], ay = swap.a[1], bx2 = swap.b[0], by2 = swap.b[1];
        if (x === ax && y === ay) { px = lerp(ax, bx2, f); py = lerp(ay, by2, f); }
        else if (x === bx2 && y === by2) { px = lerp(bx2, ax, f); py = lerp(by2, ay, f); }
      }
      var p = { x: bx + (px + 0.5) * c, y: by + (py + 0.5) * c };
      if (p.y < by - c) continue;
      var isSel = sel && sel[0] === x && sel[1] === y;
      var isHint = hint && hint.some(function (h) { return h[0] === x && h[1] === y; }) &&
        (REDUCED || Math.sin(time * 6) > 0);
      var sc = (isSel && !REDUCED ? 1.08 + Math.sin(time * 8) * 0.04 : isSel ? 1.1 : 1) *
        (g.pop ? 1 + g.pop * 0.3 : 1);
      if (isSel || isHint) glow(p.x, p.y, c * 0.7, '#ffe28a', 0.4);
      if (g.t === -1) drawStar(p.x, p.y, c * 0.42);
      else {
        ctx.save(); ctx.translate(p.x, p.y); ctx.scale(sc, sc);
        ctx.drawImage(gemSprite(g.t, s), -s / 2, -s / 2, s, s);
        ctx.restore();
      }
      if (g.sp === 'row' || g.sp === 'col') {
        ctx.save(); ctx.translate(p.x, p.y);
        if (g.sp === 'col') ctx.rotate(Math.PI / 2);
        ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = c * 0.05;
        [-1, 1].forEach(function (d) {
          ctx.beginPath();
          ctx.moveTo(-c * 0.32, d * c * 0.1); ctx.lineTo(c * 0.32, d * c * 0.1);
          ctx.stroke();
        });
        ctx.restore();
      }
      if (g.sp === 'bomb') {
        glow(p.x, p.y, c * 0.55, '#ffd166', 0.35 + (REDUCED ? 0 : 0.2 * Math.sin(time * 6)));
        ctx.strokeStyle = 'rgba(255,240,200,.9)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(p.x, p.y, c * 0.36, 0, TAU); ctx.stroke();
      }
    }
    if (cursorOn && state === 'play') {
      ctx.strokeStyle = '#f3d27a';
      ctx.lineWidth = 3;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.roundRect(bx + cursor[0] * c + 2, by + cursor[1] * c + 2, c - 4, c - 4, 8);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    parts.forEach(function (pt) {
      ctx.globalAlpha = clamp(1 - pt.t / pt.life, 0, 1);
      ctx.fillStyle = pt.col;
      ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.s, 0, TAU); ctx.fill();
    });
    ctx.globalAlpha = 1;
    floats.forEach(function (fl) {
      ctx.globalAlpha = clamp(1 - fl.t / 0.9, 0, 1);
      ctx.font = '900 ' + fl.size + 'px ' + FONT;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = fl.color;
      ctx.fillText(fl.str, fl.x, fl.y - fl.t * 46);
    });
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Update                                                              */
  /* ------------------------------------------------------------------ */
  function update(dt) {
    time += dt;
    shake = Math.max(0, shake - dt * 30);
    parts = parts.filter(function (pt) {
      pt.t += dt;
      pt.vy += pt.grav * dt;
      pt.x += pt.vx * dt; pt.y += pt.vy * dt;
      return pt.t < pt.life;
    });
    floats = floats.filter(function (fl) { fl.t += dt; return fl.t < 0.9; });
    if (!grid || state !== 'play') return;
    shown += (score - shown) * Math.min(1, dt * 10);
    if (Math.abs(score - shown) < 1) shown = score;
    shown = Math.round(shown);
    if (mode === 1 && !over) {
      timer -= dt;
      if (timer <= 0 && !busy) { timer = 0; checkEnd(); }
      refreshHud();
    }
    grid.forEach(function (row) {
      row.forEach(function (g) { if (g && g.pop) g.pop = Math.max(0, g.pop - dt * 4); });
    });
    if (swap) {
      swap.t += dt * 5;
      if (swap.t >= 1) {
        if (swap.back) { doSwap(swap.a, swap.b); swap = null; busy = false; }
        else { doSwap(swap.a, swap.b); swap.t = 1; afterSwap(); }
      }
      return;
    }
    var moving = false;
    grid.forEach(function (row) {
      row.forEach(function (g) {
        if (g && g.oy < 0) {
          g.vy += dt * 38;
          g.oy = Math.min(0, g.oy + g.vy * dt);
          if (g.oy === 0) g.vy = 0; else moving = true;
        }
      });
    });
    if (falling && !moving) {
      falling = false;
      tone(260, 0.03, 'triangle', 0.04);
      resolve(null);
    }
    if (!busy && !over) {
      idle += dt;
      if (idle > 5 && !hint) hint = hasMove();
    }
    syncScore();
  }

  /* ------------------------------------------------------------------ */
  /* Input                                                               */
  /* ------------------------------------------------------------------ */
  var down = null;
  function cellAt(p) {
    var x = Math.floor((p.x - geo.bx) / geo.c), y = Math.floor((p.y - geo.by) / geo.c);
    return x >= 0 && y >= 0 && x < N && y < N ? [x, y] : null;
  }
  function pointerPos(e) {
    var r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }
  canvas.addEventListener('pointerdown', function (e) {
    ensureAudio();
    if (state !== 'play' || !grid || busy || over) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* older browser */ }
    var p = pointerPos(e), c = cellAt(p);
    cursorOn = false;
    if (!c) { sel = null; return; }
    down = { c: c, x: p.x, y: p.y };
    if (sel && Math.abs(sel[0] - c[0]) + Math.abs(sel[1] - c[1]) === 1) {
      trySwap(sel, c); sel = null; down = null; return;
    }
    sel = c;
    tone(600, 0.02, 'sine', 0.04);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!down || busy || state !== 'play') return;
    var p = pointerPos(e);
    var dx = p.x - down.x, dy = p.y - down.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) > geo.c * 0.4) {
      var d = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
      var t = [down.c[0] + d[0], down.c[1] + d[1]];
      if (at(t[0], t[1])) { trySwap(down.c, t); sel = null; }
      down = null;
    }
  });
  function pointerEnd() { down = null; }
  canvas.addEventListener('pointerup', pointerEnd);
  canvas.addEventListener('pointercancel', pointerEnd);
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  function showHint() {
    if (state !== 'play' || busy || over) return;
    hint = hasMove();
    idle = 0;
    if (hint) {
      var g = grid[hint[0][1]][hint[0][0]];
      announce('Hint: swap the ' + (g.t === -1 ? 'rainbow star' : GEM[g.t].name) + ' highlighted.');
      tone(880, 0.08, 'sine', 0.06);
    }
  }

  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'm' || k === 'M') { toggleSound(); return; }
    if (state === 'play') {
      if (k === 'Escape' && fsElement()) return; // Esc esce dal fullscreen, niente pausa
      if (k === 'Escape' || k === 'p' || k === 'P') { pauseGame(); e.preventDefault(); return; }
      if (k === 'h' || k === 'H') { showHint(); return; }
      if (k === 'l' || k === 'L') { toggleSymbols(); return; }
      var dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (dirs[k]) {
        e.preventDefault();
        ensureAudio();
        cursorOn = true;
        if (sel && !busy && !over) {
          var t = [sel[0] + dirs[k][0], sel[1] + dirs[k][1]];
          if (at(t[0], t[1])) {
            cursor = t.slice();
            trySwap(sel, t);
            sel = null;
            return;
          }
        }
        cursor = [clamp(cursor[0] + dirs[k][0], 0, N - 1), clamp(cursor[1] + dirs[k][1], 0, N - 1)];
        return;
      }
      if (k === 'Enter' || k === ' ') {
        e.preventDefault();
        ensureAudio();
        cursorOn = true;
        if (busy || over) return;
        if (sel && Math.abs(sel[0] - cursor[0]) + Math.abs(sel[1] - cursor[1]) === 1) {
          trySwap(sel, cursor.slice()); sel = null; return;
        }
        sel = cursor.slice();
        var g = grid[sel[1]][sel[0]];
        announce('Picked the ' + (g.t === -1 ? 'rainbow star' : GEM[g.t].name) +
          '. Press an arrow key to swap it that way.');
        tone(600, 0.02, 'sine', 0.04);
      }
    } else if (state === 'pause' && (k === 'Escape' || k === 'p' || k === 'P')) {
      if (k === 'Escape' && fsElement()) return;
      resumeGame(); e.preventDefault();
    }
  });

  /* ------------------------------------------------------------------ */
  /* Shell wiring                                                        */
  /* ------------------------------------------------------------------ */
  var $ = function (id) { return document.getElementById(id); };
  var ui = {
    start: $('start'), hud: $('hud'), overlay: $('overlay'),
    score: $('score'), bestLine: $('bestLine'), limit: $('limit'),
    bar: document.querySelector('.bar'), barFill: $('barFill'),
    record: $('record'), ovTitle: $('ov-title'), ovName: $('ov-name'),
    ovText: $('ov-text'), ovPrimary: $('ov-primary'), ovSecondary: $('ov-secondary'),
    btnPause: $('btn-pause'), btnSound: $('btn-sound'),
    btnHint: $('btn-hint'), btnSymbols: $('btn-symbols'),
    btnFs: $('btn-fullscreen'),
    hudModeName: $('hud-mode-name'), hudModeSub: $('hud-mode-sub'),
    sbSideLabel: $('sb-side-label')
  };
  var btnFs = ui.btnFs;
  var MODE_SUB = ['30 swaps, best score', '90 seconds, fast swapping', 'No limits, just relax'];
  function paintMode() {
    ui.hudModeName.textContent = MODES[mode].label;
    ui.hudModeSub.textContent = MODE_SUB[mode];
    ui.sbSideLabel.textContent = mode === 0 ? 'MOVES' : mode === 1 ? 'SECONDS' : 'ZEN';
  }
  var lastShown = -1;
  function syncScore() {
    if (shown !== lastShown) {
      ui.score.textContent = shown;
      lastShown = shown;
      if (!REDUCED) {
        var chip = ui.score.parentNode;
        chip.classList.remove('pop'); void chip.offsetWidth; chip.classList.add('pop');
      }
    }
  }
  function refreshHud() {
    ui.bestLine.textContent = 'Best ' + store.get('best-' + mode, 0);
    var frac = 1;
    paintMode();
    if (mode === 0) { ui.limit.textContent = Math.max(0, moves); frac = moves / 30; }
    else if (mode === 1) { ui.limit.textContent = Math.ceil(Math.max(0, timer)); frac = timer / 90; }
    else ui.limit.textContent = '\u221e';
    ui.limit.classList.toggle('low', mode !== 2 && frac < 0.2);
    ui.bar.classList.toggle('hidden', mode === 2);
    ui.bar.classList.toggle('low', mode !== 2 && frac < 0.2);
    ui.barFill.style.width = Math.round(clamp(frac, 0, 1) * 100) + '%';
    syncScore();
  }
  function refreshRecord() {
    ui.record.textContent =
      'Best — Moves ' + store.get('best-0', 0) +
      ' · Timed ' + store.get('best-1', 0) +
      ' · Zen ' + store.get('best-2', 0) +
      ' · Games ' + store.get('played', 0);
  }
  function showStart() {
    state = 'menu';
    ui.start.classList.remove('hidden');
    ui.overlay.classList.add('hidden');
    ui.hud.classList.add('hidden');
    ui.btnPause.classList.add('hidden');
    ui.btnHint.classList.add('hidden');
    ui.btnSymbols.classList.add('hidden');
    refreshRecord();
  }
  function startGame(m) {
    ensureAudio();
    mode = m;
    store.set('mode', m);
    start();
    state = 'play';
    ui.start.classList.add('hidden');
    ui.overlay.classList.add('hidden');
    ui.hud.classList.remove('hidden');
    ui.btnPause.classList.remove('hidden');
    ui.btnHint.classList.remove('hidden');
    ui.btnSymbols.classList.remove('hidden');
    lastShown = -1;
    refreshHud();
    announce(MODES[m].label + ' mode. ' + MODES[m].desc + '.');
  }
  function pauseGame() {
    if (state !== 'play') return;
    state = 'pause';
    ui.ovTitle.textContent = MODES[mode].label;
    ui.ovName.textContent = 'Paused';
    ui.ovText.textContent = score + ' points' +
      (mode === 0 ? ' · ' + Math.max(0, moves) + ' moves left' :
       mode === 1 ? ' · ' + Math.ceil(Math.max(0, timer)) + ' seconds left' : ' · Zen mode');
    ui.ovPrimary.textContent = 'Resume';
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
  }
  function resumeGame() {
    if (state !== 'pause') return;
    state = 'play';
    ui.overlay.classList.add('hidden');
  }
  function showOver(rec, best) {
    state = 'over';
    ui.ovTitle.textContent = MODES[mode].label;
    ui.ovName.textContent = mode === 0 ? 'Out of moves' : 'Time!';
    ui.ovText.textContent = score + ' points' +
      (rec && best === score && score > 0 ? ' — new best!' : ' · best ' + best);
    ui.ovPrimary.textContent = 'Play again';
    ui.overlay.classList.remove('hidden');
    ui.ovPrimary.focus();
    refreshHud();
  }
  function toggleSound() {
    ensureAudio();
    muted = !muted;
    store.set('muted', muted);
    if (master) master.gain.value = muted ? 0 : 0.5;
    ui.btnSound.setAttribute('aria-pressed', String(!muted));
    ui.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
    if (!muted) tone(660, 0.05, 'square', 0.08);
  }
  function toggleSymbols() {
    symbols = !symbols;
    store.set('symbols', symbols);
    spriteCache = {};
    ui.btnSymbols.setAttribute('aria-pressed', String(symbols));
    announce(symbols ? 'Symbols on gems on.' : 'Symbols on gems off.');
  }
  function tapButton(btn, fn) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      ensureAudio();
      tone(660, 0.05, 'square', 0.08);
      fn();
    });
  }
  tapButton($('btn-moves'), function () { startGame(0); });
  tapButton($('btn-timed'), function () { startGame(1); });
  tapButton($('btn-zen'), function () { startGame(2); });
  tapButton(ui.ovPrimary, function () {
    if (state === 'pause') resumeGame();
    else if (state === 'over') startGame(mode);
  });
  tapButton(ui.ovSecondary, function () { showStart(); });
  tapButton(ui.btnPause, function () { pauseGame(); });
  tapButton(ui.btnHint, function () { showHint(); });
  tapButton(ui.btnSymbols, function () { toggleSymbols(); });
  ui.btnSound.addEventListener('click', function (e) { e.stopPropagation(); toggleSound(); });

  // fullscreen: pulsante rosso dentro il gioco, anche in menu; nascosto
  // se non supportato (Safari iPhone) o se la richiesta viene rifiutata.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  function toggleFs() {
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        var el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  }
  tapButton(btnFs, toggleFs);
  ui.btnSound.setAttribute('aria-pressed', String(!muted));
  ui.btnSound.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on');
  ui.btnSymbols.setAttribute('aria-pressed', String(symbols));

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state === 'play') pauseGame();
  });
  window.addEventListener('blur', function () {
    if (state === 'play') pauseGame();
  });
  window.addEventListener('resize', layout);
  window.addEventListener('orientationchange', function () { setTimeout(layout, 120); });

  /* ------------------------------------------------------------------ */
  /* Demo arrangements for screenshots + test hooks                      */
  /* ------------------------------------------------------------------ */
  function arrange(n) {
    mode = [0, 0, 1, 2][n] || 0;
    start();
    grid.forEach(function (row) { row.forEach(function (g) { g.oy = 0; g.vy = 0; }); });
    falling = false; busy = false; over = false;
    state = 'play';
    ui.start.classList.add('hidden');
    ui.overlay.classList.add('hidden');
    ui.hud.classList.remove('hidden');
    ui.btnPause.classList.remove('hidden');
    ui.btnHint.classList.remove('hidden');
    ui.btnSymbols.classList.remove('hidden');
    if (n) {
      score = shown = [0, 1840, 5260, 640][n];
      moves = [30, 17, 6, 25][n];
      timer = 52;
      grid[3][4].sp = 'row';
      grid[5][2].sp = 'bomb';
      if (n === 2) grid[2][6] = { t: -1, sp: 'star', oy: 0, vy: 0 };
    }
    if (n === 3) sel = [3, 3];
    lastShown = -1;
    refreshHud();
  }
  window.__gemSwap = {
    state: function () {
      return { state: state, mode: mode, score: score, moves: moves,
        timer: Math.round(timer * 10) / 10, busy: busy, over: over,
        chain: chain, sel: sel, hint: hint, cursor: cursor,
        specials: grid ? grid.flat().filter(function (g) { return g && g.sp; }).length : 0 };
    },
    board: function () {
      return grid ? grid.map(function (row) {
        return row.map(function (g) { return g ? g.t : null; });
      }) : null;
    },
    specials: function () {
      return grid ? grid.map(function (row) {
        return row.map(function (g) { return g ? g.sp : null; });
      }) : null;
    },
    geo: function () { return { bx: geo.bx, by: geo.by, c: geo.c, size: geo.size }; },
    hintMove: function () { return hasMove(); },
    swap: function (a, b) { return trySwap(a, b); },
    setBoard: function (rows) {
      grid = rows.map(function (row) {
        return row.map(function (t) { return { t: t, sp: null, oy: 0, vy: 0 }; });
      });
      falling = false; busy = false; over = false; swap = null; sel = null; hint = null;
    },
    setMode: function (m, sc, mv, tm) {
      mode = m;
      if (sc !== undefined) score = shown = sc;
      if (mv !== undefined) moves = mv;
      if (tm !== undefined) timer = tm;
      refreshHud();
    },
    setSpeed: function (s) { speed = s; },
    arrange: arrange,
    startGame: startGame
  };

  layout();
  /* Menu backdrop: a settled board behind the start screen. */
  mode = clamp(store.get('mode', 0), 0, 2);
  start();
  grid.forEach(function (row) { row.forEach(function (g) { g.oy = 0; g.vy = 0; }); });
  falling = false; busy = false;
  store.set('played', Math.max(0, store.get('played', 0) - 1));
  showStart();

  var last = performance.now();
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000) * speed;
    last = now;
    if (state !== 'pause') update(dt);
    draw();
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
