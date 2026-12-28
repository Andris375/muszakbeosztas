// ---- Segédfüggvény: dátum formázása YYYY-MM-DD formátumban ----
function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0'); // +1, mert hónap 0-tól
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ---- 1. Műszak szabály ----
// A ciklus: 6 délután, 2 pihenő, 6 hajnal, 2 pihenő, 6 éjszaka, 2 pihenő = 24 nap
const pattern = [
  ["délután", 6],
  ["pihenőnap", 2],
  ["hajnal", 6],
  ["pihenőnap", 2],
  ["éjszaka", 6],
  ["pihenőnap", 2],
];

// A ciklus hossza napokban (24)
const cycleLength = pattern.reduce((sum, [, days]) => sum + days, 0);

// Viszonyítási pont: ezen a napon volt a ciklus egyik első "délután" napja.
// Ebből számol ki minden más napot, előre és visszafelé is – a naptárban nem jelenik meg.
const START_YEAR = 2025, START_MONTH = 8, START_DAY = 7; // 2025-09-07 (hónap 0-tól!)
const startUTC = Date.UTC(START_YEAR, START_MONTH, START_DAY);

// Bármelyik napra kiszámolja a műszakot – nincs felső vagy alsó határ
function getShift(year, month, day) {
  // UTC-ben számolunk, így a nyári/téli óraátállítás nem zavar bele
  const diffDays = Math.round((Date.UTC(year, month, day) - startUTC) / 86400000);

  // Hányadik nap a cikluson belül (0..23); a kezdés előtti napokra is működik
  let pos = ((diffDays % cycleLength) + cycleLength) % cycleLength;

  for (const [shiftName, days] of pattern) {
    if (pos < days) return shiftName;
    pos -= days;
  }
  return ""; // ide sosem jut el
}

// ---- 2. Egy hónap megjelenítése ----
const honapNevek = [
  "Január", "Február", "Március", "Április", "Május", "Június",
  "Július", "Augusztus", "Szeptember", "Október", "November", "December"
];

// Egy hónap táblázata (ugyanaz a felépítés, mint eddig)
function monthTableHTML(year, month) {
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startDay = firstDay.getDay() === 0 ? 7 : firstDay.getDay();
  const daysInMonth = lastDay.getDate();

  const today = formatDate(new Date()); // mai nap

  let html = "<table><tr>" +
             "<th>H</th><th>K</th><th>Sze</th><th>Cs</th><th>P</th><th>Szo</th><th>V</th>" +
             "</tr><tr>";

  for (let i = 1; i < startDay; i++) {
    html += "<td></td>";
  }

  for (let day = 1; day <= daysInMonth; day++) {
    const currentDate = new Date(year, month, day);
    const dateStr = formatDate(currentDate);
    const shift = getShift(year, month, day);

    let classes = shift;
    if (dateStr === today) classes += " today";

    html += `<td class="${classes}" data-date="${dateStr}" data-shift="${shift}">` +
            `<span class="day-number">${day}</span><span class="shift-name">${shift}</span></td>`;

    const weekday = currentDate.getDay() === 0 ? 7 : currentDate.getDay();
    if (weekday === 7 && day !== daysInMonth) {
      html += "</tr><tr>";
    }
  }

  const lastWeekday = lastDay.getDay() === 0 ? 7 : lastDay.getDay();
  for (let i = lastWeekday; i < 7; i++) {
    html += "<td></td>";
  }

  html += "</tr></table>";
  return html;
}

// Egy hónap blokkja: cím ("2026 December") + táblázat
function createMonth(year, month) {
  const section = document.createElement("section");
  section.className = "month";
  section.dataset.month = month; // a háttérkép (évszak) választásához
  section.innerHTML =
    `<h2 class="month-title">${year} ${honapNevek[month]}</h2>` +
    `<div class="month-grid">${monthTableHTML(year, month)}</div>`;
  // Ha be van lépve, a szabadsag.js megjelöli benne a szabadságokat
  if (typeof decorateMonth === "function") decorateMonth(section);
  return section;
}

// ---- 3. Görgethető, végtelen hónaplista ----
const scroller = document.getElementById("calendar");

const CHUNK = 12;  // ennyi hónapot tölt be egyszerre, ha a lista végéhez közelítünk
const EDGE = 1000; // ennyi pixellel a lista vége előtt már tölti a következőket

// Hónap léptetése (pl. 2026 December + 1 = 2027 Január)
function shiftMonth(ym, n) {
  const d = new Date(ym.y, ym.m + n, 1);
  return { y: d.getFullYear(), m: d.getMonth() };
}

const now = new Date();
let first = { y: now.getFullYear(), m: now.getMonth() }; // legkorábbi betöltött hónap
let last = { y: now.getFullYear(), m: now.getMonth() };  // legkésőbbi betöltött hónap

// Hónapok hozzáadása a lista végére (előre a jövőbe)
function appendMonths(n) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    last = shiftMonth(last, 1);
    frag.appendChild(createMonth(last.y, last.m));
  }
  scroller.appendChild(frag);
}

// Hónapok hozzáadása a lista elejére (vissza a múltba).
// A görgetési helyzetet úgy igazítja, hogy a látott hónap ne ugorjon el.
function prependMonths(n) {
  const frag = document.createDocumentFragment();
  for (let i = 0; i < n; i++) {
    first = shiftMonth(first, -1);
    frag.insertBefore(createMonth(first.y, first.m), frag.firstChild);
  }
  const heightBefore = scroller.scrollHeight;
  scroller.insertBefore(frag, scroller.firstChild);
  scroller.scrollTop += scroller.scrollHeight - heightBefore;
}

// Görgetéskor: ha a lista elejéhez vagy végéhez közel vagyunk, újabb hónapok jönnek
function checkEdges() {
  if (scroller.scrollTop < EDGE) {
    prependMonths(CHUNK);
  }
  if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < EDGE) {
    appendMonths(CHUNK);
  }
}

// ---- 4. Betöltéskor futtatás ----
const currentSection = createMonth(first.y, first.m);
scroller.appendChild(currentSection);
appendMonths(CHUNK * 2);  // 2 év előre
prependMonths(CHUNK);     // 1 év vissza

// Az aktuális hónap legyen felül (gépen a felső sáv alatt)
scroller.scrollTop = currentSection.offsetTop - (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);

scroller.addEventListener("scroll", checkEdges, { passive: true });

// ---- 5. Vissza a mai hónapra gomb ----
const todayButton = document.getElementById("btn-today");

// A görgethető terület látható része (gépen a felső sáv alatti rész)
function visibleArea() {
  const r = scroller.getBoundingClientRect();
  const top = r.top + (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
  return { top, bottom: r.bottom, height: r.bottom - top };
}

// Akkor számít "a mai hónapon vagyunk"-nak, ha az aktuális hónap legalább fele látszik
// (vagy a képernyő legalább felét kitölti)
function updateTodayButton() {
  const area = visibleArea();
  const rect = currentSection.getBoundingClientRect();
  const visible = Math.min(rect.bottom, area.bottom) - Math.max(rect.top, area.top);
  const onCurrentMonth = visible >= Math.min(rect.height, area.height) * 0.5;
  todayButton.disabled = onCurrentMonth;
}

function scrollToCurrentMonth() {
  const target = currentSection.offsetTop - (parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0);
  // Ha nagyon messze vagyunk, előbb a közelébe ugrik, és csak az utolsó szakaszt görgeti simán
  const near = scroller.clientHeight * 1.5;
  if (Math.abs(scroller.scrollTop - target) > near) {
    scroller.scrollTop = target + (scroller.scrollTop > target ? near : -near);
  }
  scroller.scrollTo({ top: target, behavior: "smooth" });
}

todayButton.addEventListener("click", scrollToCurrentMonth);
scroller.addEventListener("scroll", updateTodayButton, { passive: true });
window.addEventListener("resize", updateTodayButton);
updateTodayButton();

// A frissítés gomb kódja az index.html-ben van (lásd ott, miért).

// ---- 6. Évszakos háttérkép: az épp látott hónap szerint vált ----
const HATTERKEPEK = {
  tel: "tel.jpg",           // január, február
  tavasz: "tavasz.jpg",     // március, április, május
  nyar: "nyar.jpg",         // június, július, augusztus
  osz: "osz.jpg",           // szeptember, október, november
  december: "december.jpg", // december
};
window.HATTERKEPEK = Object.values(HATTERKEPEK); // a frissítés gomb ezeket is újratölti

// Hónap (0 = január) -> évszak
function seasonOf(month) {
  if (month === 11) return "december";
  if (month <= 1) return "tel";
  if (month <= 4) return "tavasz";
  if (month <= 7) return "nyar";
  return "osz";
}
const SEASON_ORDER = ["tel", "tavasz", "nyar", "osz", "december"];

// Képek betöltése: mindegyik csak egyszer
const imageLoads = {};
function loadImage(file) {
  if (!imageLoads[file]) {
    const img = new Image();
    imageLoads[file] = new Promise((resolve) => {
      img.onload = img.onerror = () => resolve();
      img.src = file;
    });
  }
  return imageLoads[file];
}

// Hóesés (hoeses.js): a hó csak a decemberi táblázatok tetején gyűlik.
// Hullani csak akkor hullik, amikor december van a képernyőn (lásd showSeason).
const vanHoeses = typeof Hoeses !== "undefined"; // ha a hoeses.js nem töltődik be, a naptár attól még működik
if (vanHoeses) {
  Hoeses.havazas(false);
  Hoeses.start({
    elemek: '.month[data-month="11"] .month-grid', // 11 = december
    pelyhek: window.innerWidth <= 600 ? 60 : 130,
    maxHo: 12,   // ennyi fér el a hónap címe alatt
    kezdoHo: 5,
    gyulas: 2,   // milyen gyorsan gyűlik a hó
    maxGolyo: window.innerWidth <= 600 ? 22 : 28, // a hógolyó legnagyobb sugara (px)
    toresMagassag: 45, // ennél magasabbról (px) leejtve szétesik a golyó
    tiltott: ".admin-bar, dialog, button, a, input", // ezekre kattintva nem fogja meg a golyót
    zIndex: 5,   // a naptár fölött, de a gombok és az oldalsáv alatt
  });
}

// Két egymásra tett háttérréteg: az új kép az előző fölött tűnik elő
const bgLayers = document.querySelectorAll(".bg-layer");
let activeLayer = 0;
let currentSeason = null;
let bgRequest = 0;

function showSeason(season) {
  if (season === currentSeason) return;
  currentSeason = season;
  if (vanHoeses) Hoeses.havazas(season === "december");
  const request = ++bgRequest;
  const file = HATTERKEPEK[season];
  loadImage(file).then(() => {
    if (request !== bgRequest) return; // közben már egy másik évszakhoz görgettünk
    const next = bgLayers[1 - activeLayer];
    next.style.backgroundImage = `url("${file}")`;
    next.classList.add("active");
    bgLayers[activeLayer].classList.remove("active");
    activeLayer = 1 - activeLayer;
    // a szomszédos évszakok képeit előre betölti, hogy görgetéskor gyorsan meglegyenek
    const i = SEASON_ORDER.indexOf(season);
    [SEASON_ORDER[(i + 1) % 5], SEASON_ORDER[(i + 4) % 5]].forEach((s) => loadImage(HATTERKEPEK[s]));
  });
}

// Melyik hónap van a képernyő 45%-ánál? (a hónapok sorrendben vannak, ezért elég felezve keresni)
function updateBackground() {
  const area = visibleArea();
  const y = area.top + area.height * 0.45;
  const sections = scroller.children;
  let lo = 0, hi = sections.length - 1, found = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const r = sections[mid].getBoundingClientRect();
    if (r.bottom <= y) lo = mid + 1;
    else if (r.top > y) hi = mid - 1;
    else { found = sections[mid]; break; }
  }
  if (found) showSeason(seasonOf(Number(found.dataset.month)));
}

let bgFramePending = false;
scroller.addEventListener("scroll", () => {
  if (bgFramePending) return;
  bgFramePending = true;
  requestAnimationFrame(() => { bgFramePending = false; updateBackground(); });
}, { passive: true });
window.addEventListener("resize", updateBackground);
updateBackground();
