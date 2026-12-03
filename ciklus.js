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

// ---- 2. Naptár megjelenítése ----
const honapNevek = [
  "Január", "Február", "Március", "Április", "Május", "Június",
  "Július", "Augusztus", "Szeptember", "Október", "November", "December"
];

function renderCalendar(year, month) {
  document.getElementById("month-year").textContent = `${honapNevek[month]} ${year}`;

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

    html += `<td class="${classes}"><span class="day-number">${day}</span>${shift}</td>`;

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
  document.getElementById("calendar").innerHTML = html;
}

// ---- 3. Lapozás ----
let currentYear = new Date().getFullYear();   // mindig a mai év
let currentMonth = new Date().getMonth();     // mindig a mai hónap

function prevMonth() {
  currentMonth--;
  if (currentMonth < 0) {
    currentMonth = 11;
    currentYear--;
  }
  renderCalendar(currentYear, currentMonth);
}

function nextMonth() {
  currentMonth++;
  if (currentMonth > 11) {
    currentMonth = 0;
    currentYear++;
  }
  renderCalendar(currentYear, currentMonth);
}

// ---- 4. Betöltéskor futtatás ----
renderCalendar(currentYear, currentMonth);
