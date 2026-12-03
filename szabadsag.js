// =====================================================================
//  Szabadságok – csak bejelentkezve látszanak és csak akkor szerkeszthetők.
//
//  Hogyan védett?
//  - A jelszó sehol nincs eltárolva (a kódban sem). A jelszóból a böngésző
//    kiszámol egy titkosító kulcsot (PBKDF2-SHA256, 600 000 kör).
//  - A szabadságok és a GitHub-kulcs (token) ezzel a kulccsal titkosítva
//    (AES-256-GCM) vannak a repó "adatok.json" fájljában.
//  - Belépés = a fájl visszafejtése a jelszóval. Rossz jelszóval nem sikerül.
//  - Mentéskor a visszafejtett GitHub-kulccsal írja vissza a fájlt a repóba.
// =====================================================================

// ---- Beállítások ----
// Üresen hagyva a GitHub Pages címéből olvassa ki (felhasznalo.github.io/repo-neve).
// Saját domain esetén írd be ide kézzel.
const GITHUB_OWNER = "";
const GITHUB_REPO = "";
const DATA_FILE = "adatok.json";
const PBKDF2_ITERATIONS = 600000;
const COMMIT_MESSAGE = "Frissítés"; // semleges üzenet, a repó előzményeiből ne derüljön ki semmi

// ---- Állapot ----
// Bejelentkezve: { key, salt, iter, token, vacations: Set("YYYY-MM-DD"), sha }
let session = null;

// ---------------------------------------------------------------------
// Segédfüggvények
// ---------------------------------------------------------------------
function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function fromB64(str) {
  const s = atob(str);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

// "2026-12-15" -> "2026. december 15."
function niceDate(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return `${y}. ${honapNevek[m - 1].toLowerCase()} ${d}.`;
}

// ---------------------------------------------------------------------
// Titkosítás (a böngésző beépített Web Crypto API-jával)
// ---------------------------------------------------------------------
async function deriveKey(password, salt, iterations) {
  const base = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,                       // a kulcs nem kiolvasható
    ["encrypt", "decrypt"]);
}

async function encryptPayload(key, salt, iter, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv }, key, new TextEncoder().encode(JSON.stringify(payload)));
  return { v: 1, kdf: "PBKDF2-SHA256", iter, salt: toB64(salt), iv: toB64(iv), data: toB64(data) };
}

async function decryptPayload(key, file) {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(file.iv) }, key, fromB64(file.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ---------------------------------------------------------------------
// GitHub: az adatfájl olvasása és írása (Contents API)
// ---------------------------------------------------------------------
function repoInfo() {
  if (GITHUB_OWNER && GITHUB_REPO) return { owner: GITHUB_OWNER, repo: GITHUB_REPO };
  const host = location.hostname;
  if (!host.endsWith(".github.io")) return null;
  const owner = host.slice(0, -".github.io".length);
  const first = location.pathname.split("/").filter(Boolean)[0];
  const repo = first && !first.includes(".") ? first : host; // felhasznalo.github.io esetén maga a host a repó
  return { owner, repo };
}

function apiUrl() {
  const r = repoInfo();
  return `https://api.github.com/repos/${r.owner}/${r.repo}/contents/${DATA_FILE}`;
}

class GitHubError extends Error {
  constructor(status) { super(`GitHub hiba (${status})`); this.status = status; }
}

// Visszaadja: { file, sha }, vagy null, ha még nincs adatfájl
async function readDataFile(token) {
  const headers = { Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(apiUrl(), { headers, cache: "no-store" });
  if (res.status === 404) return null;
  if (!res.ok) throw new GitHubError(res.status);
  const json = await res.json();
  return { file: JSON.parse(atob(json.content.replace(/\n/g, ""))), sha: json.sha };
}

// Visszaadja az új fájl azonosítóját (sha)
async function writeDataFile(token, fileObj, sha) {
  const body = { message: COMMIT_MESSAGE, content: btoa(JSON.stringify(fileObj, null, 2)) };
  if (sha) body.sha = sha;
  const res = await fetch(apiUrl(), {
    method: "PUT",
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new GitHubError(res.status);
  return (await res.json()).content.sha;
}

// ---------------------------------------------------------------------
// Bejelentkezve maradás: a (nem kiolvasható) kulcs a böngésző IndexedDB-jében
// ---------------------------------------------------------------------
function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("muszakbeosztas", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("kv");
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbRequest(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = fn(db.transaction("kv", mode).objectStore("kv"));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const rememberKey = (key, salt) =>
  dbRequest("readwrite", (s) => s.put({ key, salt }, "session")).catch(() => {});
const recallKey = () =>
  dbRequest("readonly", (s) => s.get("session")).catch(() => null);
const forgetKey = () =>
  dbRequest("readwrite", (s) => s.delete("session")).catch(() => {});

// ---------------------------------------------------------------------
// Bejelentkezés, első beállítás, kijelentkezés
// ---------------------------------------------------------------------
function startSession(key, salt, iter, payload, sha) {
  session = { key, salt, iter, token: payload.token, vacations: new Set(payload.vacations || []), sha };
  updateBar();
  markAll();
}

// Visszaad: "ok", "nincs-fajl" vagy hibát dob ("Hibás jelszó.")
async function login(password) {
  const found = await readDataFile(null);
  if (!found) return "nincs-fajl";
  const { file, sha } = found;
  const salt = fromB64(file.salt);
  const key = await deriveKey(password, salt, file.iter);
  let payload;
  try {
    payload = await decryptPayload(key, file);
  } catch {
    throw new Error("Hibás jelszó.");
  }
  startSession(key, salt, file.iter, payload, sha);
  await rememberKey(key, file.salt);
  return "ok";
}

// Első alkalommal: létrehozza a titkosított adatfájlt a repóban
async function setup(password, token) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const payload = { token, vacations: [] };
  const fileObj = await encryptPayload(key, salt, PBKDF2_ITERATIONS, payload);
  const sha = await writeDataFile(token, fileObj, null);
  startSession(key, salt, PBKDF2_ITERATIONS, payload, sha);
  await rememberKey(key, fileObj.salt);
}

async function logout() {
  session = null;
  await forgetKey();
  updateBar();
  markAll();
  toast("Kijelentkeztél");
}

// Oldalbetöltéskor: ha ezen az eszközön be volt lépve, automatikusan belép
async function restoreSession() {
  if (!repoInfo()) return;
  const saved = await recallKey();
  if (!saved) return;
  try {
    const found = await readDataFile(null);
    if (!found || found.file.salt !== saved.salt) { await forgetKey(); return; }
    const payload = await decryptPayload(saved.key, found.file);
    startSession(saved.key, fromB64(found.file.salt), found.file.iter, payload, found.sha);
  } catch {
    // nem sikerült (pl. nincs internet): kijelentkezett állapotban marad
  }
}

// ---------------------------------------------------------------------
// Mentés: a változtatást (change) mindig a legfrissebb adatokra alkalmazza,
// így ha közben egy másik eszközről is mentettek, abból sem vész el semmi.
// ---------------------------------------------------------------------
async function reloadFromGitHub() {
  const found = await readDataFile(session.token);
  const payload = await decryptPayload(session.key, found.file);
  session.vacations = new Set(payload.vacations || []);
  session.sha = found.sha;
}

async function saveChange(change) {
  let reloaded = false;
  let tokenRenewed = false;
  while (true) {
    change(session.vacations);
    const payload = { token: session.token, vacations: [...session.vacations].sort() };
    const fileObj = await encryptPayload(session.key, session.salt, session.iter, payload);
    try {
      session.sha = await writeDataFile(session.token, fileObj, session.sha);
      markAll();
      return;
    } catch (err) {
      if (err.status === 409 && !reloaded) {
        // közben máshonnan módosult: frissítés, majd újra
        reloaded = true;
        await reloadFromGitHub();
        continue;
      }
      if ([401, 403, 404].includes(err.status) && !tokenRenewed) {
        // lejárt vagy érvénytelen GitHub-kulcs: újat kérünk
        const newToken = await askNewToken();
        if (!newToken) { await reloadFromGitHub().catch(() => {}); markAll(); throw new Error("A mentés megszakadt."); }
        session.token = newToken;
        tokenRenewed = true;
        continue;
      }
      await reloadFromGitHub().catch(() => {});
      markAll();
      throw err;
    }
  }
}

// ---------------------------------------------------------------------
// Megjelenítés a naptárban
// ---------------------------------------------------------------------
function markCell(td) {
  const on = !!session && session.vacations.has(td.dataset.date);
  td.classList.toggle("szabadsag", on);
  td.querySelector(".shift-name").textContent = on ? "szabadság" : td.dataset.shift;
}

function markAll() {
  document.querySelectorAll("#calendar td[data-date]").forEach(markCell);
}

// A ciklus.js hívja meg minden újonnan betöltött hónapra
function decorateMonth(section) {
  if (session) section.querySelectorAll("td[data-date]").forEach(markCell);
}

function updateBar() {
  document.getElementById("btn-login").hidden = !!session;
  document.getElementById("btn-add").hidden = !session;
  document.getElementById("btn-logout").hidden = !session;
  // Gépen az oldalsávban lévő űrlap: csak bejelentkezve látszik
  const sideAdd = document.getElementById("side-add");
  sideAdd.hidden = !session;
  if (session) {
    const from = document.getElementById("side-add-from");
    const to = document.getElementById("side-add-to");
    if (!from.value) from.value = formatDate(new Date());
    if (!to.value) to.value = from.value;
  }
}

let toastTimer = null;
function toast(text) {
  const el = document.getElementById("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2500);
}

// Munkanapok egy időszakon belül (a pihenőnapok nem számítanak szabadságnak)
function workDaysBetween(fromStr, toStr) {
  const [fy, fm, fd] = fromStr.split("-").map(Number);
  const [ty, tm, td] = toStr.split("-").map(Number);
  const d = new Date(fy, fm - 1, fd);
  const end = new Date(ty, tm - 1, td);
  const days = [];
  for (let i = 0; d <= end && i < 400; i++) {
    if (getShift(d.getFullYear(), d.getMonth(), d.getDate()) !== "pihenőnap") days.push(formatDate(d));
    d.setDate(d.getDate() + 1);
  }
  return days;
}

// ---------------------------------------------------------------------
// Párbeszédablakok
// ---------------------------------------------------------------------
function setBusy(form, busy, busyText) {
  const btn = form.querySelector("button[type=submit]");
  if (!btn.dataset.text) btn.dataset.text = btn.textContent;
  btn.disabled = busy;
  btn.textContent = busy ? busyText : btn.dataset.text;
}

function openDialog(id) {
  const dlg = document.getElementById(id);
  dlg.querySelectorAll(".dlg-error").forEach((e) => { e.textContent = ""; });
  dlg.showModal();
  return dlg;
}

// Lejárt kulcs esetén: új kulcsot kér, és visszaadja (vagy null, ha megszakították)
function askNewToken() {
  return new Promise((resolve) => {
    const dlg = openDialog("dlg-token");
    const form = document.getElementById("form-token");
    const input = document.getElementById("token-input");
    input.value = "";
    const done = (value) => {
      form.onsubmit = null;
      dlg.onclose = null;
      if (dlg.open) dlg.close();
      resolve(value);
    };
    form.onsubmit = (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (v) done(v);
    };
    dlg.onclose = () => done(null);
  });
}

function initUi() {
  // Bezárás gombok
  document.querySelectorAll("dialog [data-close]").forEach((btn) =>
    btn.addEventListener("click", () => btn.closest("dialog").close()));

  // Belépés
  document.getElementById("btn-login").addEventListener("click", () => {
    if (!repoInfo()) { toast("A belépés csak a GitHub Pages-en működik."); return; }
    document.getElementById("login-password").value = "";
    openDialog("dlg-login");
  });

  document.getElementById("form-login").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const error = document.getElementById("login-error");
    error.textContent = "";
    setBusy(form, true, "Belépés…");
    try {
      const result = await login(document.getElementById("login-password").value);
      if (result === "nincs-fajl") {
        document.getElementById("dlg-login").close();
        openDialog("dlg-setup");
      } else {
        document.getElementById("dlg-login").close();
        toast("Beléptél");
      }
    } catch (err) {
      error.textContent = err.message === "Hibás jelszó." ? err.message : "Nem sikerült kapcsolódni a GitHubhoz.";
    } finally {
      setBusy(form, false);
    }
  });

  // Első beállítás
  document.getElementById("form-setup").addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target;
    const error = document.getElementById("setup-error");
    const pw = document.getElementById("setup-password").value;
    const pw2 = document.getElementById("setup-password2").value;
    const token = document.getElementById("setup-token").value.trim();
    if (pw.length < 10) { error.textContent = "A jelszó legalább 10 karakter legyen."; return; }
    if (pw !== pw2) { error.textContent = "A két jelszó nem egyezik."; return; }
    setBusy(form, true, "Létrehozás…");
    try {
      await setup(pw, token);
      document.getElementById("dlg-setup").close();
      toast("Kész, beléptél");
    } catch (err) {
      error.textContent = [401, 403, 404].includes(err.status)
        ? "A GitHub-kulcs nem jó, vagy nincs írási joga ehhez a repóhoz."
        : "Nem sikerült létrehozni. Próbáld újra.";
    } finally {
      setBusy(form, false);
    }
  });

  // Kijelentkezés
  document.getElementById("btn-logout").addEventListener("click", logout);

  // Szabadság hozzáadása – ugyanaz a működés két helyen:
  // mobilon a + gombbal megnyíló ablakban, gépen az oldalsávban lévő űrlapon
  function setupAddForm(formId, fromId, toId, errorId, onSaved) {
    const form = document.getElementById(formId);
    const from = document.getElementById(fromId);
    const to = document.getElementById(toId);
    const error = document.getElementById(errorId);
    from.addEventListener("change", () => { if (!to.value || to.value < from.value) to.value = from.value; });

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      error.textContent = "";
      if (to.value < from.value) { error.textContent = "Az utolsó nap nem lehet az első előtt."; return; }
      const days = workDaysBetween(from.value, to.value);
      if (days.length === 0) { error.textContent = "A kiválasztott napok mind pihenőnapok."; return; }
      setBusy(form, true, "Mentés…");
      try {
        await saveChange((set) => days.forEach((d) => set.add(d)));
        onSaved();
        toast(`Mentve: ${days.length} nap szabadság`);
      } catch (err) {
        error.textContent = "Nem sikerült menteni. Próbáld újra.";
      } finally {
        setBusy(form, false);
      }
    });
  }

  // Mobil: + gomb -> ablak
  setupAddForm("form-add", "add-from", "add-to", "add-error",
    () => document.getElementById("dlg-add").close());
  document.getElementById("btn-add").addEventListener("click", () => {
    document.getElementById("add-from").value = document.getElementById("add-to").value = formatDate(new Date());
    openDialog("dlg-add");
  });

  // Gép: űrlap az oldalsávban (mentés után a dátumok maradnak, így könnyű folytatni)
  setupAddForm("side-add", "side-add-from", "side-add-to", "side-add-error", () => {});

  // Szabadság törlése: rákoppintás / kattintás egy szabadságos napra
  document.getElementById("calendar").addEventListener("click", async (e) => {
    const td = e.target.closest("td.szabadsag");
    if (!td || !session) return;
    const date = td.dataset.date;
    if (!confirm(`Törlöd a szabadságot erről a napról?\n${niceDate(date)}`)) return;
    try {
      await saveChange((set) => set.delete(date));
      toast("Szabadság törölve");
    } catch {
      toast("Nem sikerült törölni. Próbáld újra.");
    }
  });

  updateBar();
  restoreSession();
}

initUi();
