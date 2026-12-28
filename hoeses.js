/*
 * hoeses.js – hóesés, ami megül az elemek tetején, és hógolyóvá görgethető.
 * Használat: töltsd be ezt a fájlt a body végén, majd hívd meg:
 *   Hoeses.start({ elemek: '.kartya' });
 * Az egér a hó fölött elhúzva szétszórja a havat. Lenyomva húzva (telefonon ujjal) golyót görget belőle.
 * A kész golyó megfogva tovább görgethető, felfelé húzva vagy rákattintva felemelhető.
 * Három egymásra rakva hóember lesz, magasról leejtve szétesik.
 * Havazás ki/be (a már lehullott hó megmarad): Hoeses.havazas(true / false);
 * Leállítás: Hoeses.stop();
 */
(function () {
  'use strict';
  const ALAP = {
    elemek: '[data-ho]', // CSS-szelektor: min gyűljön a hó
    pelyhek: 140,        // egyszerre hulló pelyhek száma
    sebesseg: 1,         // esés sebessége
    maxHo: 18,           // legnagyobb hóvastagság (px)
    gyulas: 1,           // milyen gyorsan gyűlik
    kezdoHo: 0,          // induló hóvastagság (px)
    maxGolyo: 28,        // hógolyó legnagyobb sugara (px)
    toresMagassag: 45,   // ennél magasabbról (px) leejtve szétesik
    tiltott: 'button, a, input, select, textarea, dialog', // ezekre kattintva nem fogja meg a golyót
    zIndex: 9999
  };
  const OSZLOP = 3;      // a hótakaró felbontása (px)
  let o, vaszon, c, W, H, pelyhek, halmok, golyok, szilank, kez, raf = 0, elozo;
  let fut = false;       // el van-e indítva
  let havazik = true;    // hullik-e most a hó
  let suru = 0;          // a pelyhek láthatósága (0..1), ezzel tűnik elő és halványul el
  const rnd = (a, b) => a + Math.random() * (b - a);

  function meretez() {
    const d = Math.min(window.devicePixelRatio || 1, 2);
    W = document.documentElement.clientWidth;
    H = window.innerHeight;
    vaszon.width = W * d; vaszon.height = H * d;
    vaszon.style.width = W + 'px'; vaszon.style.height = H + 'px';
    c.setTransform(d, 0, 0, d, 0, 0);
  }

  function ujPehely(p, barhol) {
    p.x = rnd(-20, W + 20); p.y = barhol ? rnd(-H, H) : rnd(-40, -5);
    p.r = rnd(1, 3); p.v = rnd(35, 75) * (0.6 + p.r / 4); p.f = rnd(0, 6.3);
    return p;
  }

  // Az elemek helyét képkockánként olvassuk, így görgetéskor is a helyén marad a hó.
  function halmokFrissit() {
    const most = new Set(document.querySelectorAll(o.elemek));
    for (const el of halmok.keys()) if (!most.has(el)) halmok.delete(el);
    for (const el of most) {
      const b = el.getBoundingClientRect();
      const n = Math.max(2, Math.ceil(b.width / OSZLOP) + 1);
      let p = halmok.get(el);
      if (!p || p.h.length !== n) {
        const regi = p && p.h;
        const h = new Float32Array(n);
        for (let i = 0; i < n; i++)
          h[i] = regi ? regi[Math.floor(i * regi.length / n)] : o.kezdoHo * rnd(0.8, 1.1);
        if (!p) { p = { r: 0 }; halmok.set(el, p); }
        p.h = h;
        p.r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, b.width / 2, b.height / 2);
      }
      // Átméretezéskor a rajta álló golyók vele mozdulnak
      if (p.w && (p.x !== b.left || p.w !== b.width))
        for (const g of golyok) if (g.halom === p) g.x = b.left + (g.x - p.x) * b.width / p.w;
      p.x = b.left; p.y = b.top; p.w = b.width;
      p.lathato = b.width > 0 && b.top > -60 && b.top < H + 60;
    }
  }

  // Lekerekített saroknál a hó követi az ívet.
  function perem(p, x) {
    const t = Math.min(x, p.w - x);
    if (t >= p.r) return 0;
    const k = p.r - Math.max(0, t);
    return p.r - Math.sqrt(Math.max(0, p.r * p.r - k * k));
  }
  const oszlop = (p, x) => Math.max(0, Math.min(p.h.length - 1, Math.round((x - p.x) / OSZLOP)));
  const felszin = (p, x) => p.y + perem(p, x - p.x) - p.h[oszlop(p, x)];

  function rarak(p, x, menny, szel) {
    const k = oszlop(p, x);
    for (let i = -szel; i <= szel; i++) {
      const j = k + i;
      if (j < 0 || j >= p.h.length) continue;
      const max = o.maxHo * Math.min(1, 0.25 + Math.min(j, p.h.length - 1 - j) / 8);
      p.h[j] = Math.min(Math.max(max, p.h[j]), p.h[j] + menny * (1 - Math.abs(i) / (szel + 1)));
    }
  }

  function simit(p, dt) { // a meredek hófalak lassan megcsúsznak
    const h = p.h, k = Math.min(0.4, dt * 6);
    for (let i = 1; i < h.length; i++) {
      const d = h[i] - h[i - 1];
      if (Math.abs(d) > 1.6) { const m = (d - Math.sign(d) * 1.6) * k / 2; h[i] -= m; h[i - 1] += m; }
    }
  }

  // ---- Hógolyók ----
  // Egy golyó: { x, lab (az alja), r: [sugarak alulról felfelé], halom (amin áll, vagy null, ha esik) }
  // Egymásra rakva egy közös elem lesz belőlük: r-ben 2, majd 3 sugár. A 3 golyós a hóember.
  function kozepek(g) {
    const k = [g.lab - g.r[0] * 0.95];
    for (let i = 1; i < g.r.length; i++) k.push(k[i - 1] - (g.r[i - 1] + g.r[i]) * 0.85);
    return k;
  }
  const teteje = g => kozepek(g).pop() - g.r[g.r.length - 1];

  function szetesik(g) {
    kozepek(g).forEach((y, k) => {
      const r = g.r[k];
      for (let i = 0; i < 8 + r; i++)
        szilank.push({ x: g.x + rnd(-r, r) * 0.6, y: y, vx: rnd(-110, 110), vy: rnd(-170, -20), r: rnd(1, 1 + r / 5), t: 1 });
    });
    golyok.delete(g);
  }

  function raall(g, p) { // megáll a hó tetején
    g.halom = p; g.vx = g.vy = 0;
    g.all = p.h[oszlop(p, g.x)]; // ilyen magasan áll; az utána hulló hó már körülötte gyűlik
  }

  function rarakGolyot(g, t) { // g-t a t tetejére teszi
    t.r = t.r.concat(g.r);
    if (t.all === undefined) t.all = t.halom.h[oszlop(t.halom, t.x)];
    golyok.delete(g);
    if (t.r.length === 3) { // kész a hóember: a golyók felveszik a végleges arányukat
      // Legfeljebb akkora, hogy a feje is kiférjen a képernyő tetejéig
      const R = Math.max(12, Math.min(Math.max.apply(null, t.r), (t.lab - 4) / 4.2));
      t.cel = [R, R * 0.76, R * 0.58];
      t.arc = 0;
    }
  }

  function golyoItt(x, y, tures) {
    for (const g of [...golyok].reverse()) {
      const k = kozepek(g);
      for (let i = k.length - 1; i >= 0; i--)
        if (g.r[i] >= 3 && Math.hypot(x - g.x, y - k[i]) <= g.r[i] + tures) return { g: g, i: i };
    }
    return null;
  }

  function felemel(t, e) {
    let g = t.g;
    if (g.r.length === 2 && t.i === 1) { // két golyóból csak a felsőt veszi le
      g = { x: g.x, lab: kozepek(g)[1] + g.r[1] * 0.95, r: [g.r.pop()], vx: 0, vy: 0 };
      golyok.add(g);
    }
    g.halom = null; g.all = undefined; g.vx = g.vy = 0;
    const eger = e.pointerType === 'mouse';
    const gorgetesbol = kez.golyo === g;
    kez.golyo = kez.lent = null;
    kez.fogott = g; kez.ragad = false;
    kez.dx = g.x - e.clientX;
    kez.dy = g.lab - e.clientY - (eger || gorgetesbol ? 0 : 28); // telefonon az ujj fölött legyen
    kez.dyCel = gorgetesbol ? (eger ? g.r[0] : -14) : kez.dy;    // görgetésből felemelve finoman az egérhez húzódik
    kez.x0 = e.clientX; kez.y0 = e.clientY; kez.t0 = e.timeStamp;
    ebreszt();
  }

  function elejt() {
    const g = kez.fogott;
    kez.fogott = null; kez.ragad = false; kez.x = null;
    document.body.style.cursor = '';
    if (!g) return;
    g.vx = g.vy = 0; g.tol = g.lab;
    // Másik golyóhoz érintve a tetejére kerül
    for (const t of golyok)
      if (t !== g && t.halom && t.halom.lathato && t.r.length + g.r.length <= 3 &&
          Math.abs(t.x - g.x) < t.r[0] + g.r[0] * 0.6 && g.lab >= teteje(t) && teteje(g) < t.lab) { rarakGolyot(g, t); return; }
    // Kicsit a hó felszíne alatt elengedve is a tetejére áll
    for (const p of halmok.values())
      if (p.lathato && g.x >= p.x && g.x <= p.x + p.w) {
        const m = g.lab - felszin(p, g.x);
        if (m >= 0 && m < g.r[0] * 2 + 14) { raall(g, p); return; }
      }
  }

  function lenyom(e) {
    if (!e.isPrimary || e.button !== 0) return;
    kez.nyel = false;
    const tiltott = e.target.closest && e.target.closest(o.tiltott);
    if (kez.fogott) { elejt(); kez.nyel = !tiltott; return; } // kattintással felvett golyó letétele
    if (tiltott) return;
    const x = e.clientX, y = e.clientY;
    const t = golyoItt(x, y, e.pointerType === 'mouse' ? 4 : 12);
    kez.x0 = x; kez.y0 = y; kez.t0 = e.timeStamp;
    if (t) {
      kez.nyel = true;
      if (t.g.r.length > 1 || !t.g.halom) { felemel(t, e); return; }
      kez.lent = t.g.halom; kez.golyo = t.g; kez.dx = t.g.x - x; // egy golyó: tovább görgethető
      kez.rajta = true;
      return;
    }
    const p = halomItt(x, y, x);
    if (p) { kez.lent = p; kez.dx = 0; kez.rajta = false; kez.gx = x; }
  }
  function felenged(e) {
    if (!e.isPrimary) return;
    // Rövid kattintás: a golyó az egéren marad a következő kattintásig
    const kattintas = e.type === 'pointerup' && e.pointerType === 'mouse' && e.timeStamp - kez.t0 < 300 &&
                      Math.hypot(e.clientX - kez.x0, e.clientY - kez.y0) < 6;
    if (kez.fogott) {
      if (kattintas) kez.ragad = true; else elejt();
    } else if (kez.golyo && kez.rajta && kattintas) {
      felemel({ g: kez.golyo, i: 0 }, e);
      kez.dyCel = kez.dy;
      kez.ragad = true;
    }
    elenged();
    if (e.pointerType !== 'mouse') egerKi();
  }
  // Amíg golyót fogunk, ne jelöljön ki szöveget, ne görgessen, és ne kattintson a mögötte lévő elemre
  function megallit(e) { if ((kez.fogott || kez.golyo || (e.type === 'mousedown' && (kez.nyel || kez.lent))) && e.cancelable) e.preventDefault(); }
  function kattint(e) {
    if (!kez.nyel || e.detail === 0) return;
    kez.nyel = false; e.preventDefault(); e.stopPropagation();
  }

  // Melyik hótakarót érinti az egér az ex..x szakaszon?
  function halomItt(x, y, ex) {
    for (const q of halmok.values())
      if (q.lathato && y > q.y - o.maxHo - 10 && y < q.y + 14 &&
          Math.max(x, ex) >= q.x && Math.min(x, ex) <= q.x + q.w) return q;
    return null;
  }

  function egerMozog(e) {
    if (!e.isPrimary) return;
    const x = e.clientX, y = e.clientY, eger = e.pointerType === 'mouse';
    if (kez.fogott) {
      kez.dy += (kez.dyCel - kez.dy) * 0.25;
      kez.fogott.x = x + kez.dx; kez.fogott.lab = y + kez.dy;
      document.body.style.cursor = 'grabbing';
      return;
    }
    if (eger && e.buttons === 0 && kez.lent) elenged(); // az ablakon kívül engedte fel
    if (kez.lent) { gorget(x, y, e); return; }
    const ex = kez.x === null ? x : kez.x;
    kez.x = x;
    if (!eger) return;
    document.body.style.cursor = golyoItt(x, y, 4) ? 'grab' : '';
    if (x !== ex && e.buttons === 0) { const p = halomItt(x, y, ex); if (p) szor(p, ex, x); }
  }

  // Lenyomva húzás: az útba eső hó a golyóra tapad, amíg el nem éri a legnagyobb méretét
  function gorget(x, y, e) {
    const p = kez.lent;
    let g = kez.golyo;
    if (!g) {
      if (Math.abs(x - kez.gx) < 3) return;
      g = { x: kez.gx, lab: p.y, r: [0], vx: 0, vy: 0, halom: p };
      golyok.add(g); kez.golyo = g; kez.nyel = true;
    }
    const r = g.r[0];
    // Felfelé húzva elemelkedik a hóról
    if (r >= 3 && y < Math.min(g.lab - r * 2, kez.y0) - 14) { felemel({ g: g, i: 0 }, e); return; }
    const ex = g.x, nx = x + kez.dx;
    if (nx === ex || Math.abs(x - kez.x0) < 3 && kez.rajta) return;
    kez.rajta = false;
    g.all = undefined;
    const a = oszlop(p, Math.min(nx, ex) - r * 0.5), b = oszlop(p, Math.max(nx, ex) + r * 0.5);
    const hely = (o.maxGolyo * o.maxGolyo - r * r) * Math.PI / 0.55;
    let ter = 0;
    for (let i = a; i <= b && ter < hely; i++) { const le = Math.max(0, p.h[i] - 1); ter += le * OSZLOP; p.h[i] -= le; }
    g.r[0] = Math.max(r, Math.min(o.maxGolyo, Math.sqrt(r * r + ter * 0.55 / Math.PI)));
    g.vx = Math.max(-160, Math.min(160, (nx - ex) * 25));
    g.x = nx;
    if (nx < p.x || nx > p.x + p.w) elenged(); // legördült a szélén
  }

  // Sima egérhúzás: a hó szétszóródik, és ami visszahull a táblázatra, az ott marad
  function szor(p, ex, x) {
    const a = oszlop(p, Math.min(x, ex)), b = oszlop(p, Math.max(x, ex)), irany = Math.sign(x - ex);
    const ero = Math.min(1, Math.abs(x - ex) / 25);
    for (let i = a; i <= b; i++) {
      const le = Math.max(0, p.h[i] - 0.5) * 0.6;
      if (le < 0.3) continue;
      p.h[i] -= le;
      const db = szilank.length > 500 ? 1 : 2;
      for (let k = 0; k < db; k++)
        szilank.push({ x: p.x + i * OSZLOP, y: p.y - p.h[i] - rnd(2, 5), r: rnd(0.8, 2.2), t: 1, ho: le * OSZLOP / db,
                       vx: irany * rnd(10, 60 + 160 * ero) + rnd(-25, 25), vy: -rnd(40, 110 + 90 * ero) });
    }
  }

  function elenged() { // a görgetett golyó ott marad, ahol elengedték
    const g = kez.golyo; kez.golyo = kez.lent = null; kez.rajta = false;
    if (!g) return;
    if (g.r[0] < 3) golyok.delete(g);
    else if (g.halom && g.x >= g.halom.x && g.x <= g.halom.x + g.halom.w) raall(g, g.halom);
  }
  function egerKi() { elenged(); if (kez.fogott) elejt(); kez.x = null; }

  function lep(dt, ido) {
    suru = Math.max(0, Math.min(1, suru + (havazik ? dt : -dt) / 0.7));
    halmokFrissit();
    const szel = Math.sin(ido / 5000) * 14;
    const lathato = [...halmok.values()].filter(p => p.lathato);

    for (const f of pelyhek) {
      const ey = f.y;
      f.y += f.v * o.sebesseg * dt;
      f.x += (szel + Math.sin(ido / 900 + f.f) * 12) * dt;
      let leert = f.y > H + 5;
      for (const p of lathato) {
        if (f.x < p.x || f.x > p.x + p.w) continue;
        if (!havazik) break;
        const s = felszin(p, f.x);
        if (ey <= s + 2 && f.y >= s) { rarak(p, f.x, f.r * 0.45 * o.gyulas, 4); leert = true; break; }
      }
      if (leert) ujPehely(f);
    }
    for (const p of lathato) simit(p, dt);

    const elo = new Set(halmok.values());
    for (const g of golyok) {
      if (g.cel) {
        g.arc = Math.min(1, g.arc + dt * 3);
        g.r = g.r.map((r, i) => r + (g.cel[i] - r) * Math.min(1, dt * 10));
      }
      if (g === kez.fogott) continue;
      const p = g.halom;
      if (p) {
        if (!elo.has(p)) { if (kez.golyo === g) kez.golyo = kez.lent = null; golyok.delete(g); continue; } // eltűnt az elem
        if (g.x < p.x || g.x > p.x + p.w) { // leesik a szélén
          g.halom = null; g.vy = 0; g.tol = g.lab;
          g.vx = (g.x < p.x ? -1 : 1) * Math.max(40, Math.abs(g.vx));
          if (kez.golyo === g) elenged();
        } else {
          const h = p.h[oszlop(p, g.x)];
          g.lab = p.y + perem(p, g.x - p.x) - (g.all === undefined ? h : Math.min(h, g.all));
        }
        continue;
      }
      const ey = g.lab;
      g.vy += 1100 * dt; g.x += g.vx * dt; g.lab += g.vy * dt;
      let kesz = false;
      for (const t of golyok) { // másik golyó tetejére esik?
        if (t === g || !t.halom || !t.halom.lathato || t.r.length + g.r.length > 3) continue;
        const s = teteje(t);
        if (Math.abs(t.x - g.x) > t.r[t.r.length - 1] + g.r[0] * 0.3 || ey > s + 2 || g.lab < s) continue;
        g.lab = s;
        if (s - g.tol > o.toresMagassag) { rarak(t.halom, g.x, g.r[0] * 0.5, 8); szetesik(g); } else rarakGolyot(g, t);
        kesz = true; break;
      }
      if (!kesz) for (const q of lathato) {
        if (g.x < q.x || g.x > q.x + q.w) continue;
        const s = felszin(q, g.x);
        if (ey > s + 2 || g.lab < s) continue;
        g.lab = s;
        if (s - g.tol > o.toresMagassag) { rarak(q, g.x, g.r[0] * 0.6, Math.ceil(g.r[0] / 2)); szetesik(g); } else raall(g, q);
        kesz = true; break;
      }
      if (!kesz && g.lab >= H) { g.lab = H; szetesik(g); }
    }
    for (const s of szilank) {
      const ey = s.y;
      s.vy += 600 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
      if (!s.ho) { s.t -= dt * 1.4; continue; }
      if (s.y > H + 5) { s.t = 0; continue; }
      if (s.vy > 0) for (const p of lathato) { // a szétszórt hó visszahull a takaróra
        if (s.x < p.x || s.x > p.x + p.w) continue;
        const f = felszin(p, s.x);
        if (ey <= f + 3 && s.y >= f) { rarak(p, s.x, s.ho / 9, 2); s.t = 0; break; }
      }
    }
    szilank = szilank.filter(s => s.t > 0);
  }

  function kor(x, y, r) { c.beginPath(); c.arc(x, y, r, 0, 6.3); c.fill(); }

  function rajzol() {
    c.clearRect(0, 0, W, H);
    c.fillStyle = '#fff';
    if (suru > 0) { c.globalAlpha = suru; for (const f of pelyhek) kor(f.x, f.y, f.r); c.globalAlpha = 1; }

    for (const p of halmok.values()) {
      if (!p.lathato) continue;
      const n = p.h.length, px = i => Math.min(i * OSZLOP, p.w);
      c.beginPath();
      for (let i = 0; i < n; i++) c.lineTo(p.x + px(i), p.y + perem(p, px(i)) - p.h[i]);
      for (let i = n - 1; i >= 0; i--) c.lineTo(p.x + px(i), p.y + perem(p, px(i)) + Math.min(2, p.h[i]));
      c.closePath(); c.fill();
    }
    for (const g of golyok) if (g.r[0] >= 2) golyoRajz(g);
    c.fillStyle = '#fff';
    for (const s of szilank) { c.globalAlpha = Math.max(0, s.t); kor(s.x, s.y, s.r); }
    c.globalAlpha = 1;
  }

  function golyoRajz(g) {
    const k = kozepek(g), x = g.x;
    if (g.cel) { // karok, a test mögött
      const r = g.r[1], y = k[1];
      c.globalAlpha = g.arc; c.strokeStyle = '#6b4a2f'; c.lineWidth = Math.max(1.5, r * 0.13); c.lineCap = 'round';
      c.beginPath();
      for (const i of [-1, 1]) {
        c.moveTo(x + i * r * 0.8, y - r * 0.1); c.lineTo(x + i * r * 1.9, y - r * 0.75);
        c.moveTo(x + i * r * 1.5, y - r * 0.51); c.lineTo(x + i * r * 1.95, y - r * 0.3);
      }
      c.stroke(); c.globalAlpha = 1;
    }
    c.fillStyle = '#fff';
    k.forEach((y, i) => kor(x, y, g.r[i]));
    if (!g.cel) return;
    const f = g.r[2], y = k[2];
    c.globalAlpha = g.arc; c.fillStyle = '#2b2b2b';
    kor(x - f * 0.35, y - f * 0.25, f * 0.13); kor(x + f * 0.35, y - f * 0.25, f * 0.13);          // szemek
    kor(x, k[1] - g.r[1] * 0.3, g.r[1] * 0.1); kor(x, k[1] + g.r[1] * 0.25, g.r[1] * 0.1);       // gombok
    c.fillStyle = '#f08a24';                                                                       // répaorr
    c.beginPath(); c.moveTo(x, y - f * 0.08); c.lineTo(x + f * 0.95, y + f * 0.16); c.lineTo(x, y + f * 0.28); c.closePath(); c.fill();
    c.globalAlpha = 1;
  }

  function kepkocka(t) {
    const dt = Math.min(0.05, (t - elozo) / 1000 || 0); elozo = t;
    lep(dt, t); rajzol();
    // Ha nincs mit mutatni, megáll, hogy ne terhelje az eszközt; görgetéskor újraindul.
    const vanDolga = havazik || suru > 0 || kez.fogott || [...golyok].some(g => !g.halom) || szilank.length ||
                     [...halmok.values()].some(p => p.lathato);
    raf = vanDolga ? requestAnimationFrame(kepkocka) : 0;
  }
  function ebreszt() {
    if (!fut || raf) return;
    elozo = performance.now();
    raf = requestAnimationFrame(kepkocka);
  }

  const FIGYELOK = [
    ['pointerdown', lenyom, { capture: true }],
    ['pointerup', felenged, { capture: true }],
    ['pointercancel', felenged, { capture: true }],
    ['mousedown', megallit, { capture: true }],
    ['touchstart', megallit, { capture: true, passive: false }],
    ['click', kattint, { capture: true }]
  ];

  window.Hoeses = {
    start(beallitas) {
      this.stop();
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return; // akadálymentesség
      o = Object.assign({}, ALAP, beallitas);
      vaszon = document.createElement('canvas');
      vaszon.setAttribute('aria-hidden', 'true');
      vaszon.style.cssText = 'position:fixed;left:0;top:0;pointer-events:none;z-index:' + o.zIndex;
      document.body.appendChild(vaszon);
      c = vaszon.getContext('2d');
      halmok = new Map(); golyok = new Set(); szilank = []; kez = { x: null, golyo: null, lent: null, rajta: false, fogott: null, ragad: false, nyel: false };
      meretez();
      pelyhek = Array.from({ length: o.pelyhek }, () => ujPehely({}, true));
      window.addEventListener('resize', meretez);
      window.addEventListener('pointermove', egerMozog, { passive: true });
      document.documentElement.addEventListener('pointerleave', egerKi);
      for (const [nev, fn, be] of FIGYELOK) window.addEventListener(nev, fn, be);
      window.addEventListener('scroll', ebreszt, { passive: true, capture: true });
      fut = true; suru = 0;
      ebreszt();
    },
    havazas(be) {
      havazik = !!be;
      ebreszt();
    },
    stop() {
      if (!fut) return;
      fut = false;
      cancelAnimationFrame(raf); raf = 0;
      for (const [nev, fn, be] of FIGYELOK) window.removeEventListener(nev, fn, be);
      document.body.style.cursor = '';
      window.removeEventListener('scroll', ebreszt, { capture: true });
      window.removeEventListener('resize', meretez);
      window.removeEventListener('pointermove', egerMozog);
      document.documentElement.removeEventListener('pointerleave', egerKi);
      vaszon.remove();
    }
  };
})();
