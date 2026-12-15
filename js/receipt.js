// receipt.js — reine Rechen-Engine für die Kostenaufteilung. Keine UI, kein
// Storage, keine API — komplett unit-getestet. Alle Beträge sind CENT-Ganzzahlen
// (nie Floats), damit die Aufteilung auf den Cent genau aufgeht.
//
// Datenmodell eines Bons:
//   { id, store, date: 'YYYY-MM-DD', createdAt, status: 'draft'|'final',
//     items: [{ id, name, qty, priceCents, categoryId,
//               split: { p1: 50, p2: 50 },      // Prozent je Person, Summe 100
//               kind: 'normal'|'deposit'|'deposit_return' }] }
//
// Regeln (siehe README/CLAUDE.md):
// - "teilen"  = Position ist exakt gleichmäßig auf ALLE Personen verteilt
//               (bei 2 Personen: 50/50). Die Teilen-Summe ist pro Person identisch.
// - "einzeln" = alles andere (100/0, 70/30, ...): jeder Anteil wandert in die
//               einzeln-Spalte der jeweiligen Person.
// - Pfand-Kauf und Pfand-Rückgabe (kind deposit/deposit_return) werden IMMER
//   gleichmäßig geteilt und zählen zur Pfand-Kategorie (Einkaufen) — die
//   Rückgabe als negativer Betrag.
// - Artikelrabatte sind bereits im priceCents der Position eingerechnet und
//   folgen damit automatisch deren Aufteilung.

// ── Geld-Helfer ───────────────────────────────────────────────────────────────
export function toCents(euro) {
  const n = typeof euro === 'string' ? parseFloat(euro.replace(',', '.')) : euro;
  if (!isFinite(n)) return 0;
  return Math.round(n * 100);
}

export function formatCents(cents, { sign = false } = {}) {
  const c = Math.round(cents) || 0;
  const abs = Math.abs(c);
  const s = `${Math.floor(abs / 100)},${String(abs % 100).padStart(2, '0')} €`;
  if (c < 0) return `-${s}`;
  return sign && c > 0 ? `+${s}` : s;
}

// ── Aufteilung ────────────────────────────────────────────────────────────────
// Gleichmäßiger Split über alle Personen (z.B. {p1:50, p2:50}).
export function evenSplit(personIds) {
  const n = personIds.length;
  const base = Math.floor(100 / n);
  const split = {};
  personIds.forEach((pid, i) => { split[pid] = base + (i < 100 - base * n ? 1 : 0); });
  return split;
}

// Ist der Split exakt gleichmäßig über ALLE Personen? (→ Zeile "teilen")
export function isEvenSplit(split, personIds) {
  if (!split) return false;
  const even = evenSplit(personIds);
  return personIds.every((pid) => (split[pid] || 0) === even[pid]);
}

// Split normalisieren: Summe auf 100 zwingen. Fehlt eine Person im Eingabe-
// Objekt komplett, bekommt SIE den Rest ({p1:70} → {p1:70, p2:30}); sonst
// landet die Differenz bei der ersten Person mit Anteil > 0.
export function normalizeSplit(split, personIds) {
  const out = {};
  personIds.forEach((pid) => { out[pid] = Math.max(0, Math.round(split?.[pid] || 0)); });
  const sum = personIds.reduce((a, pid) => a + out[pid], 0);
  if (sum === 0) return evenSplit(personIds);
  if (sum !== 100) {
    const missing = personIds.find((pid) => !(pid in (split || {})));
    const carrier = (sum < 100 && missing) || personIds.find((pid) => out[pid] > 0) || personIds[0];
    out[carrier] += 100 - sum;
    if (out[carrier] < 0) return evenSplit(personIds); // absurde Eingabe → 50/50
  }
  return out;
}

// Freie Slider-Werte (beliebige Summen, z.B. 60/60/30) proportional auf exakt
// 100 % skalieren — für den Prozent-Editor mit einem Slider je Person.
// Rundung per größtem Rest, deterministisch (Personen-Reihenfolge als Tiebreak).
export function proportionalSplit(raw, personIds) {
  const vals = personIds.map((pid) => Math.max(0, Number(raw?.[pid]) || 0));
  const sum = vals.reduce((a, b) => a + b, 0);
  if (sum <= 0) return evenSplit(personIds);
  const exact = vals.map((v) => (v / sum) * 100);
  const out = {};
  let assigned = 0;
  personIds.forEach((pid, i) => { out[pid] = Math.floor(exact[i]); assigned += out[pid]; });
  let rest = 100 - assigned;
  const order = personIds
    .map((pid, i) => ({ pid, frac: exact[i] - Math.floor(exact[i]) }))
    .sort((a, b) => b.frac - a.frac || personIds.indexOf(a.pid) - personIds.indexOf(b.pid));
  for (let i = 0; rest > 0; i++, rest--) out[order[i % order.length].pid] += 1;
  return out;
}

// Slider-Bewegung im Prozent-Editor: eine Person wird auf `value` gesetzt,
// GESPERRTE Personen (locked[pid]) behalten ihren Wert, die übrigen OFFENEN
// teilen sich den Rest zu 100 proportional zu ihren bisherigen Werten (standen
// alle Offenen auf 0, gleichmäßig). Der bewegte Wert wird geklemmt, damit die
// gesperrten Werte immer Platz haben; sind ALLE übrigen gesperrt, nimmt der
// bewegte Regler zwangsweise exakt den Rest. So summieren die Regler nach jeder
// Bewegung sichtbar auf exakt 100 % — bei 2 Personen springt der andere Regler
// direkt auf das Komplement (20 → 80). Rundung per größtem Rest, deterministisch.
export function rebalanceSplit(pcts, changedPid, value, personIds, locked = {}) {
  if (!personIds.includes(changedPid)) return proportionalSplit(pcts, personIds);
  const lockedIds = personIds.filter((pid) => pid !== changedPid && locked[pid]);
  const lockedSum = lockedIds.reduce((a, pid) => a + Math.max(0, Math.round(Number(pcts?.[pid]) || 0)), 0);
  const others = personIds.filter((pid) => pid !== changedPid && !locked[pid]);
  const out = {};
  lockedIds.forEach((pid) => { out[pid] = Math.max(0, Math.round(Number(pcts?.[pid]) || 0)); });
  if (!others.length) {
    out[changedPid] = Math.max(0, 100 - lockedSum); // letzter offener Regler = Rest
    return out;
  }
  const v = Math.min(Math.max(0, 100 - lockedSum), Math.max(0, Math.round(Number(value) || 0)));
  out[changedPid] = v;
  const rest = 100 - lockedSum - v;
  const prev = others.map((pid) => Math.max(0, Number(pcts?.[pid]) || 0));
  const prevSum = prev.reduce((a, b) => a + b, 0);
  const weights = prevSum > 0 ? prev : others.map(() => 1);
  const wSum = prevSum > 0 ? prevSum : others.length;
  const exact = weights.map((w) => (rest * w) / wSum);
  let assigned = 0;
  others.forEach((pid, i) => { out[pid] = Math.floor(exact[i]); assigned += out[pid]; });
  const order = others
    .map((pid, i) => ({ pid, frac: exact[i] - Math.floor(exact[i]), i }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let i = 0; assigned < rest; i++, assigned++) out[order[i % order.length].pid] += 1;
  return out;
}

// Betrag EXAKT gleichmäßig auf alle Beteiligten — ohne Umweg über Prozente.
// Nötig, weil evenSplit bei 3 Personen 34/33/33 liefert: 9,00 € würden darüber
// zu 3,06/2,97/2,97 statt 3,00/3,00/3,00. "teilen" verspricht aber identische
// Beträge, also wird hier direkt durch die Köpfe geteilt (Restcents
// deterministisch an die vorderen Personen, Vorzeichen folgt dem Betrag).
export function splitEvenly(amountCents, personIds) {
  const total = Math.round(amountCents) || 0;
  const n = personIds.length;
  if (!n) return {};
  const base = Math.trunc(total / n);
  const rest = total - base * n;
  const step = rest >= 0 ? 1 : -1;
  const out = {};
  personIds.forEach((pid, i) => { out[pid] = base + (i < Math.abs(rest) ? step : 0); });
  return out;
}

// Cent-genaue Aufteilung eines Betrags nach Prozent-Split. Rundungs-Restcents
// werden deterministisch in Personen-Reihenfolge verteilt (größter Rest zuerst,
// bei Gleichstand frühere Person) — die Summe der Anteile ist IMMER der Betrag.
export function splitAmount(amountCents, split, personIds) {
  const total = Math.round(amountCents) || 0;
  const raw = personIds.map((pid) => ({ pid, exact: (total * (split[pid] || 0)) / 100 }));
  const out = {};
  let assigned = 0;
  raw.forEach((r) => {
    // trunc statt floor, damit negative Beträge (Pfand-Rückgabe) symmetrisch
    // aufgeteilt werden (-100 → -50/-50, nicht -51/-49).
    out[r.pid] = Math.trunc(r.exact);
    assigned += out[r.pid];
  });
  let rest = total - assigned; // kann negativ sein (bei negativen Beträgen)
  const order = raw
    .map((r) => ({ pid: r.pid, frac: Math.abs(r.exact - Math.trunc(r.exact)) }))
    .sort((a, b) => b.frac - a.frac || personIds.indexOf(a.pid) - personIds.indexOf(b.pid));
  const step = rest > 0 ? 1 : -1;
  for (let i = 0; rest !== 0 && i < order.length * 2; i++) {
    out[order[i % order.length].pid] += step;
    rest -= step;
  }
  return out;
}

// ── Beteiligte eines Bons ────────────────────────────────────────────────────
// Personen können als GAST geführt werden (`person.optional`). Gäste zählen nur
// bei Bons mit, die sie ausdrücklich führen (`receipt.participantIds`) — sonst
// würde ein einmal angelegter Gast jede spätere Abrechnung mit einer leeren
// Spalte aufblähen. Ohne `participantIds` (Altbestand) gilt die feste Besetzung.
//
// „NUR GEZIELT" (`person.explicitOnly`, z.B. ein Haustier): diese Person ist an
// JEDEM Bon verfügbar, bekommt aber nur, was ihr ausdrücklich zugeordnet wird
// („nur Loki" oder per %-Editor). Beim Teilen und bei Pfand/Leergut zählt sie
// NIE mit — „teilen" heißt gleichmäßig über die übrigen (`shareIds`). In den
// Auswertungen erscheint ihre Spalte nur, wenn sie wirklich etwas bekommen hat.
export function receiptPersonIds(receipt, settings) {
  const persons = settings?.persons || [];
  const all = persons.map((p) => p.id);
  if (!all.length) return [];
  const explicit = new Set(persons.filter((p) => p.explicitOnly).map((p) => p.id));
  const regular = all.filter((pid) => !explicit.has(pid));
  const listed = Array.isArray(receipt?.participantIds)
    ? receipt.participantIds.filter((pid) => regular.includes(pid))
    : null;
  let base;
  if (listed && listed.length) base = listed;
  else {
    const fixed = persons.filter((p) => !p.optional && !p.explicitOnly).map((p) => p.id);
    base = fixed.length ? fixed : regular;
  }
  // Reihenfolge immer aus den Einstellungen — die Restcent-Verteilung hängt daran.
  return all.filter((pid) => base.includes(pid) || explicit.has(pid));
}

// Wer beim „teilen" (und bei Pfand/Leergut) mitzählt: alle Beteiligten außer
// den „nur gezielt"-Personen. Bleibt niemand übrig, zählen alle.
export function shareIds(personIds, settings) {
  const explicit = new Set((settings?.persons || []).filter((p) => p.explicitOnly).map((p) => p.id));
  const out = personIds.filter((pid) => !explicit.has(pid));
  return out.length ? out : personIds;
}

// Die feste Besetzung (alle Nicht-Gäste) — Startbesetzung jedes neuen Bons
// (inkl. der immer verfügbaren „nur gezielt"-Personen).
export function defaultParticipantIds(settings) {
  return receiptPersonIds(null, settings);
}

// Besetzung eines Bons ändern: gleichmäßig geteilte Positionen bleiben
// gleichmäßig geteilt (jetzt über die neue Runde), alles andere wird nur auf
// die neue Besetzung normalisiert — ein hinzukommender Gast startet dort bei 0 %.
export function reassignSplits(items, oldIds, newIds, settings = null) {
  const oldShare = shareIds(oldIds, settings);
  const newShare = shareIds(newIds, settings);
  return (items || []).map((item) => ({
    ...item,
    split: isEvenSplit(item.split, oldShare)
      ? normalizeSplit(evenSplit(newShare), newIds)
      : normalizeSplit(item.split, newIds),
  }));
}

// ── Umsatzsteuer (Netto-Bons) ────────────────────────────────────────────────
// Großhandels-Bons (METRO & Co.) drucken NETTO-Preise; die Steuer kommt erst
// am Bon-Ende drauf, je Position über ein Kürzel hinter dem Artikel. Führt ein
// Bon `netPrices`, ist `item.priceCents` der NETTO-Betrag und `item.vatRate`
// der Satz in Prozent — gerechnet, angezeigt und geteilt wird immer BRUTTO.
export const VAT_RATES = [0, 7, 19];

export function grossCents(netCents, vatRate) {
  const net = Math.round(netCents) || 0;
  const rate = Number(vatRate) || 0;
  if (!rate) return net;
  return Math.round(net * (1 + rate / 100));
}

// Brutto je Position eines Netto-Bons. METRO & Co. rechnen die Steuer auf die
// NETTO-SUMME je Satz und runden einmal — nicht je Position. Würde jede Position
// einzeln aufgeschlagen und gerundet, läge die Summe schnell 1 Cent neben dem
// Bon. Darum: je Satz Ziel = round(Σnetto × (1+Satz)), verteilt per größtem Rest
// auf die exakten Brutto-Anteile der Positionen. Liefert ein Array parallel zu
// receipt.items (bei Brutto-Bons einfach die effektiven Preise).
export function itemGrossCents(receipt, settings) {
  const personIds = receiptPersonIds(receipt, settings);
  const items = receipt?.items || [];
  const nets = items.map((raw) => effectiveItem(raw, settings, personIds).priceCents);
  if (!receipt?.netPrices) return nets;
  const out = nets.slice();
  const groups = new Map();
  items.forEach((raw, i) => {
    const rate = Number(raw.vatRate) || 0;
    if (!groups.has(rate)) groups.set(rate, []);
    groups.get(rate).push(i);
  });
  groups.forEach((idx, rate) => {
    if (!rate) return;
    const keys = idx.map(String);
    const exact = Object.fromEntries(idx.map((i) => [String(i), nets[i] * (1 + rate / 100)]));
    const netSum = idx.reduce((a, i) => a + nets[i], 0);
    const shares = roundToTotal(exact, keys, Math.round(netSum * (1 + rate / 100)));
    idx.forEach((i) => { out[i] = shares[String(i)]; });
  });
  return out;
}

// Effektive Positionen eines ganzen Bons (Pfandregeln + Brutto je Satz verteilt).
function effectiveItems(receipt, settings, personIds) {
  const gross = itemGrossCents(receipt, settings);
  return (receipt.items || []).map((raw, i) => ({
    ...effectiveItem(raw, settings, personIds),
    priceCents: gross[i],
  }));
}

// Netto/Steuer/Brutto eines ganzen Bons, zusätzlich je Steuersatz aufgeschlüsselt
// (zum Abgleich mit dem Steuerblock am Ende des Bons).
export function vatTotals(receipt, settings) {
  const personIds = receiptPersonIds(receipt, settings);
  const out = { netCents: 0, vatCents: 0, grossCents: 0, byRate: {} };
  if (!receipt?.netPrices) return out;
  const gross = itemGrossCents(receipt, settings);
  (receipt.items || []).forEach((raw, i) => {
    // effectiveItem OHNE Steuer aufrufen, damit nur die Vorzeichen-/Pfandregeln greifen
    const net = effectiveItem(raw, settings, personIds).priceCents;
    const rate = Number(raw.vatRate) || 0;
    out.netCents += net;
    out.grossCents += gross[i];
    out.vatCents += gross[i] - net;
    const b = out.byRate[rate] || (out.byRate[rate] = { netCents: 0, vatCents: 0 });
    b.netCents += net;
    b.vatCents += gross[i] - net;
  });
  return out;
}

// ── Effektive Position ────────────────────────────────────────────────────────
// Wendet die Pfand-Zwangsregeln an: Pfand & Leergut → gleichmäßiger Split über
// alle TEILENDEN Personen (nie „nur gezielt") + Pfand-Kategorie. Rückgabe-
// Beträge werden negativ gezwungen.
export function effectiveItem(item, settings, personIds = defaultParticipantIds(settings), netPrices = false) {
  const isDeposit = item.kind === 'deposit' || item.kind === 'deposit_return';
  let priceCents = Math.round(item.priceCents) || 0;
  if (item.kind === 'deposit_return' && priceCents > 0) priceCents = -priceCents;
  if (netPrices) priceCents = grossCents(priceCents, item.vatRate);
  return {
    ...item,
    priceCents,
    categoryId: isDeposit ? settings.depositCategoryId : item.categoryId,
    split: isDeposit
      ? normalizeSplit(evenSplit(shareIds(personIds, settings)), personIds)
      : normalizeSplit(item.split, personIds),
  };
}

// ── Auswertung eines Bons ─────────────────────────────────────────────────────
// Liefert die Übersichts-Tabelle:
// {
//   rows: [{ categoryId, name, sharedTotal, sharedPer: {pid}, single: {pid}, total }],
//   personTotals: {pid}, sharedGrandPer: {pid}, grandTotal
// }
// Gerechnet wird UNGERUNDET: die Anteile jeder Position werden exakt (Bruchteile
// von Cents) aufsummiert und erst die fertige Summe auf Cent gerundet. Sonst
// bekäme bei 6 × 0,99 € geteilt jede Position den Restcent an dieselbe Person
// (6 Cent Schieflage); so bleibt die Abweichung zwischen Personen ≤ 1 Cent.

// Rauschen aus Float-Divisionen (z.B. 100/3) wegschneiden, damit Gleichstände
// beim Runden als Gleichstände erkannt werden.
const snap = (x) => Math.round(x * 1e6) / 1e6;

// Exakte Werte {pid: Cent-Bruchteile} kaufmännisch auf ganze Cents runden, so
// dass sie EXAKT `total` ergeben (größter Rest, Gleichstand → Personen-Reihenfolge).
export function roundToTotal(exact, personIds, total) {
  const out = {};
  let assigned = 0;
  const fr = personIds.map((pid, i) => {
    const x = snap(exact[pid] || 0);
    out[pid] = Math.floor(x);
    assigned += out[pid];
    return { pid, frac: snap(x - Math.floor(x)), i };
  });
  let rest = Math.round(total) - assigned;
  const order = fr.sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (let i = 0; rest > 0 && order.length; i++, rest--) out[order[i % order.length].pid] += 1;
  for (let i = order.length - 1; rest < 0 && order.length; i--, rest++) {
    out[order[((i % order.length) + order.length) % order.length].pid] -= 1;
  }
  return out;
}

// Exakter Anteil (ungerundet, in Cents) jeder Person an einer Position.
function exactShares(priceCents, split, personIds, even) {
  const out = {};
  personIds.forEach((pid) => {
    out[pid] = even ? priceCents / personIds.length : (priceCents * (split[pid] || 0)) / 100;
  });
  return out;
}

function emptyExact(settings, personIds) {
  const zero = () => Object.fromEntries(personIds.map((pid) => [pid, 0]));
  const byCat = new Map();
  (settings.categories || []).forEach((c) => byCat.set(c.id, {
    categoryId: c.id,
    name: c.name,
    sharedTotal: 0,
    sharedPer: zero(),
    single: zero(),
    total: 0,
    // Artikelnamen der Kategorie (dedupliziert) — die UI zeigt sie z.B. bei
    // "Sonstiges" in Klammern an, damit klar ist, was da drinsteckt.
    itemNames: [],
    // Je Position eine Zeile {name, cents, count} (Gesamtpreis brutto, nicht je
    // Person) — für die Artikelliste mit Preisen unter "Sonstiges".
    itemList: [],
  }));
  return { byCat, personTotals: zero(), grandTotal: 0 };
}

// Ungerundete Auswertung eines Bons in ein (ggf. gemeinsames) Akkumulat addieren.
function accumulateExact(acc, receipt, settings) {
  const personIds = receiptPersonIds(receipt, settings);
  const { byCat } = acc;
  // Unbekannte Kategorie-IDs (z.B. gelöschte Kategorie) → Standard-Kategorie
  const fallbackId = byCat.has(settings.defaultCategoryId)
    ? settings.defaultCategoryId
    : settings.categories[0]?.id;
  effectiveItems(receipt, settings, personIds).forEach((item) => {
    const row = byCat.get(byCat.has(item.categoryId) ? item.categoryId : fallbackId);
    if (!row) return;
    acc.grandTotal += item.priceCents;
    const name = String(item.name || '').trim();
    if (name && !row.itemNames.includes(name)) row.itemNames.push(name);
    row.itemList.push({ name: name || 'Ohne Namen', cents: item.priceCents, count: 1 });
    // Gleichmäßig = über die TEILENDEN dieses Bons (jeder Bon mit seiner
    // Besetzung; „nur gezielt"-Personen zählen nie mit).
    const share = shareIds(personIds, settings);
    const even = isEvenSplit(item.split, share);
    const shares = even
      ? exactShares(item.priceCents, item.split, share, true)
      : exactShares(item.priceCents, item.split, personIds, false);
    personIds.forEach((pid) => { shares[pid] = shares[pid] || 0; });
    personIds.forEach((pid) => { acc.personTotals[pid] = (acc.personTotals[pid] || 0) + shares[pid]; });
    if (even) {
      row.sharedTotal += item.priceCents;
      personIds.forEach((pid) => { row.sharedPer[pid] = (row.sharedPer[pid] || 0) + shares[pid]; });
    } else {
      personIds.forEach((pid) => { row.single[pid] = (row.single[pid] || 0) + shares[pid]; });
    }
    row.total += item.priceCents;
  });
}

// Erst hier wird gerundet: jede Tabellenzelle-Gruppe summiert exakt auf ihre
// (ganzzahlige) Cent-Summe, die Personen-Gesamtsummen exakt auf grandTotal.
function roundExact(acc, allIds, settings) {
  // „nur gezielt"-Personen ohne einen einzigen Cent bekommen keine leere Spalte.
  const explicit = new Set((settings?.persons || []).filter((p) => p.explicitOnly).map((p) => p.id));
  const personIds = allIds.filter((pid) => !explicit.has(pid)
    || snap(acc.personTotals[pid] || 0) !== 0
    || [...acc.byCat.values()].some((r) => snap(r.single[pid] || 0) !== 0));
  const rows = [...acc.byCat.values()]
    .filter((r) => r.total !== 0 || r.sharedTotal !== 0 || personIds.some((pid) => snap(r.single[pid] || 0) !== 0))
    .map((r) => ({
      ...r,
      sharedPer: roundToTotal(r.sharedPer, personIds, r.sharedTotal),
      single: roundToTotal(r.single, personIds, r.total - r.sharedTotal),
    }));
  const personTotals = roundToTotal(acc.personTotals, personIds, acc.grandTotal);
  const sharedGrandPer = Object.fromEntries(
    personIds.map((pid) => [pid, rows.reduce((a, r) => a + r.sharedPer[pid], 0)])
  );
  return { rows, personTotals, sharedGrandPer, grandTotal: acc.grandTotal, personIds };
}

export function receiptSummary(receipt, settings) {
  const personIds = receiptPersonIds(receipt, settings);
  const acc = emptyExact(settings, personIds);
  accumulateExact(acc, receipt, settings);
  return roundExact(acc, personIds, settings);
}

// Summe der Positionsbeträge (zur Plausibilitätsprüfung gegen den Bon-Gesamtbetrag).
export function itemsTotal(receipt, settings) {
  const personIds = receiptPersonIds(receipt, settings);
  return effectiveItems(receipt, settings, personIds).reduce((a, item) => a + item.priceCents, 0);
}

// ── Monats-Übersicht ──────────────────────────────────────────────────────────
// Aggregiert alle FINALEN Bons eines Monats ('YYYY-MM') zu derselben
// Tabellenstruktur wie receiptSummary. Auch hier wird UNGERUNDET über alle Bons
// summiert und erst am Ende gerundet — sonst summierten sich die Rundungen der
// einzelnen Bons wieder auf. Folge: die Monatswerte können um 1–2 Cent von der
// Summe der (gerundeten) Einzel-Bons abweichen; die Monatswerte sind genauer.
export function monthSummary(receipts, settings, yearMonth) {
  const list = receipts.filter(
    (r) => r.status === 'final' && (r.date || '').startsWith(yearMonth)
  );
  // Spalten = nur Personen, die diesen Monat auch wirklich beteiligt waren.
  // Ein Gast, der einmal dabei war, taucht im Monat auf, in allen anderen nicht.
  const order = (settings.persons || []).map((p) => p.id);
  const involved = new Set();
  list.forEach((r) => receiptPersonIds(r, settings).forEach((pid) => involved.add(pid)));
  const seen = order.filter((pid) => involved.has(pid));
  const personIds = seen.length ? seen : defaultParticipantIds(settings);

  // JEDER Bon wird mit SEINER Besetzung ausgewertet und erst danach aufaddiert —
  // sonst würde ein 50:50-Bon in einem Monat mit Gast fälschlich als "einzeln"
  // gelten, weil der Gast dort 0 % hätte.
  const acc = emptyExact(settings, personIds);
  list.forEach((r) => accumulateExact(acc, r, settings));
  const out = roundExact(acc, personIds, settings);
  // Im Monat gleichnamige Artikel zusammenfassen („2× Blume"), sonst wird die
  // Liste über viele Bons zu lang.
  out.rows = out.rows.map((r) => ({ ...r, itemList: mergeItemList(r.itemList) }));
  return { ...out, receiptCount: list.length };
}

// Gleichnamige Einträge (Groß-/Kleinschreibung egal) zusammenfassen: Anzahl und
// Summe addieren, Reihenfolge des ersten Auftretens bleibt.
export function mergeItemList(list) {
  const byKey = new Map();
  (list || []).forEach((e) => {
    const key = e.name.toLowerCase();
    const hit = byKey.get(key);
    if (hit) { hit.count += e.count || 1; hit.cents += e.cents; }
    else byKey.set(key, { name: e.name, cents: e.cents, count: e.count || 1 });
  });
  return [...byKey.values()];
}

// ── Eigene Buchhaltung ───────────────────────────────────────────────────────
// `receipt.booked` merkt sich, ob der Bon schon im separaten Ausgaben-System
// des Nutzers gelandet ist — rein ein Merker, der nichts berechnet.
export function unbookedCount(receipts) {
  return (receipts || []).filter((r) => !r?.booked).length;
}

// Wer den Bon bezahlt hat (`receipt.paidBy`) — reine Zusatzinformation für die
// eigene Abrechnung. Sie fließt in KEINE Aufteilung ein: wer zahlt, hat damit
// nichts zu tun, wem die Positionen zugeordnet werden. Standard ist die erste
// Person aus den Einstellungen; eine gelöschte Person fällt darauf zurück.
export function payerId(receipt, settings) {
  // „nur gezielt"-Personen (Haustier) zahlen nie.
  const persons = settings?.persons || [];
  const payers = persons.filter((p) => !p.explicitOnly);
  const all = (payers.length ? payers : persons).map((p) => p.id);
  if (!all.length) return null;
  return all.includes(receipt?.paidBy) ? receipt.paidBy : all[0];
}

// Wie viel jede Person ausgelegt hat (Bon-Summe, nicht ihr Anteil) — damit sich
// „wer liegt wie weit vorne" ohne Taschenrechner ablesen lässt.
export function paidTotals(receipts, settings) {
  const totals = {};
  for (const pid of (settings?.persons || []).map((p) => p.id)) totals[pid] = 0;
  for (const r of receipts || []) {
    const pid = payerId(r, settings);
    if (pid == null) continue;
    totals[pid] = (totals[pid] || 0) + (r.totalCents || itemsTotal(r, settings));
  }
  return totals;
}

// Umsortieren (Bon-Verlauf, Personen): Eintrag `id` an Position `toIndex`
// (gezählt OHNE den Eintrag selbst) schieben. Liefert bei unveränderter Position
// dieselbe Liste zurück, damit Drag-Bewegungen ohne Wechsel nichts neu rendern.
export function moveById(list, id, toIndex) {
  const from = list.findIndex((r) => r.id === id);
  if (from < 0) return list;
  const to = Math.max(0, Math.min(list.length - 1, Math.trunc(toIndex) || 0));
  if (to === from) return list;
  const next = list.slice();
  const [r] = next.splice(from, 1);
  next.splice(to, 0, r);
  return next;
}

export const moveReceipt = moveById;

// Einkaufszeitpunkt als sortierbarer Schlüssel: Datum + Uhrzeit (falls vom
// Bon bekannt). Ohne Uhrzeit gilt der Bon innerhalb des Tages als früheste;
// ohne gültiges Datum landet er ganz hinten.
export function purchaseKey(r) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r?.date || '')) return '';
  return r.date + 'T' + (/^\d{2}:\d{2}$/.test(r?.time || '') ? r.time : '');
}

// a vor b? (<0) — neuester Einkauf zuerst, Gleichstand → zuletzt angelegt zuerst.
export function comparePurchase(a, b) {
  return purchaseKey(b).localeCompare(purchaseKey(a)) || (b?.createdAt || 0) - (a?.createdAt || 0);
}

export function sortByPurchaseDate(list) {
  return (list || []).slice().sort(comparePurchase);
}

// Die Bon-Reihenfolge ist EINE Liste (Verlauf = Startseite). Neue Bons und
// Bons mit geändertem Datum/Uhrzeit werden hier chronologisch einsortiert:
// vor den ersten Bon, der älter ist. Manuell verschobene übrige Bons bleiben
// unangetastet.
export function placeByPurchase(list, id) {
  const r = (list || []).find((x) => x.id === id);
  if (!r) return list;
  const rest = list.filter((x) => x.id !== id);
  // <= 0: bei Gleichstand (gleicher Zeitpunkt) vor die anderen — ein neuer Bon
  // landet also vorne, wie bisher.
  const i = rest.findIndex((x) => comparePurchase(r, x) <= 0);
  const at = i < 0 ? rest.length : i;
  rest.splice(at, 0, r);
  return rest.every((x, k) => x === list[k]) ? list : rest;
}

// Was hängt außerhalb der sichtbaren `visible` Bons noch offen herum?
// drafts = nicht abgeschlossen, unbooked = noch nicht eingetragen.
export function hiddenOpen(sorted, visible) {
  const rest = (sorted || []).slice(visible);
  return {
    drafts: rest.filter((r) => r.status === 'draft').length,
    unbooked: rest.filter((r) => !r.booked).length,
  };
}

// Monatsschlüssel eines Bons ('YYYY-MM'); fällt auf createdAt zurück.
export function receiptMonth(receipt) {
  if (/^\d{4}-\d{2}/.test(receipt.date || '')) return receipt.date.slice(0, 7);
  return new Date(receipt.createdAt || Date.now()).toISOString().slice(0, 7);
}
