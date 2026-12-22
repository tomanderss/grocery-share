// app.js — die Vue-3-App (ein großes reactive state, Screens: home, review,
// summary, month, chat, settings). Architektur wie coop-number-sums: kein
// Bundler, ESM direkt im Browser, Template als String.

import { createApp, reactive, computed } from './vue.esm-browser.prod.js';
import { CLAUDE_MODELS, CHAT_HISTORY_LIMIT, HOME_RECEIPTS } from './config.js';
import {
  loadSettings, saveSettings, loadReceipts, saveReceipts, loadRules, saveRules,
  loadChat, saveChat, loadCredit, saveCredit, loadModelCatalog, saveModelCatalog,
  collectExportData, parseImportData,
  applyImport, newId,
} from './storage.js';
import {
  formatCents, toCents, evenSplit, normalizeSplit, isEvenSplit, proportionalSplit, rebalanceSplit,
  receiptSummary, monthSummary, itemsTotal, receiptMonth, moveById, placeByPurchase, hiddenOpen,
  receiptPersonIds, shareIds, defaultParticipantIds, reassignSplits, unbookedCount, payerId, paidTotals,
  VAT_RATES, grossCents, vatTotals, itemGrossCents,
} from './receipt.js';
import {
  applyRules, learnFromReceipt, rulesForPrompt, normalizeKey, normalizeRules,
  splitKeyOf, predictRule, ruleDistributionLabel,
} from './rules.js';
import {
  costUsd, formatCost, formatUsd, totalApiCostUsd,
  remainingCreditUsd, avgAnalysisCostUsd, estimateReceiptsLeft,
  reconcileCredit, calibratedUsd, costFactor, predictReceiptCostUsd, priceFor,
} from './cost.js';
import { analyzeReceipt, assistantChat, listModels } from './claude.js';
import {
  saveAttachments, getAttachments, deleteAttachmentsFor,
  getAllAttachments, replaceAllAttachments, clearAttachments,
} from './attachments.js';
import { mergeModels, catalogIsFresh } from './models.js';
import { icon } from './icons.js';
import { log, exportLogText, clearLog } from './debuglog.js';
import { BUILD, CHANGELOG } from './buildinfo.js';

// ── Globale Fehlerdiagnose ────────────────────────────────────────────────────
window.addEventListener('error', (e) => log('error', e.message, { src: e.filename, line: e.lineno }));
window.addEventListener('unhandledrejection', (e) => log('error', `unhandled: ${e.reason?.message || e.reason}`));

const state = reactive({
  screen: 'home',
  settings: loadSettings(),
  receipts: loadReceipts(),
  rules: loadRules(),
  chat: loadChat(),
  credit: loadCredit(),
  modelCatalog: loadModelCatalog(), // { models, fetchedAt } aus GET /v1/models
  modelsLoading: false,
  creditInput: '',
  creditCorrection: '', // manueller Ist-Stand für die Rückwärts-Korrektur
  build: BUILD,
  changelog: CHANGELOG,
  monthKey: new Date().toISOString().slice(0, 7),
  dragId: null, // Bon, der gerade im Verlauf gezogen wird
  currentId: null,
  analyzing: false,
  analyzeError: '',
  analyzeConfirm: null,  // { prepared, forReceiptId, estText } — Kosten-Bestätigung vor JEDEM KI-Aufruf

  chatInput: '',
  chatBusy: false,
  listening: false,
  toast: null,
  confirmDialog: null,   // { text, onYes }
  splitEditor: null,     // { itemId, pcts: {pid: n} } — ein Slider je Person
  viewer: null,          // { items: [{id, base64, mediaType, page}] } — Original-Ansicht
  whatsNewOpen: false,
  updateReady: false,
  settingsOpen: { ki: false, personen: false, kategorien: false, regeln: false, daten: false, info: false },
  newCategoryName: '',
  newPersonName: '',
});

// Alte Regel-Form (bis v0.4: nur letzter Split) auf die Statistik-Form migrieren.
state.rules = normalizeRules(state.rules, state.settings.persons.map((p) => p.id));
saveRules(state.rules);

// ── Persistenz (automatisch bei Änderung) ────────────────────────────────────
function persistReceipts() { saveReceipts(state.receipts); }
function persistSettings() { saveSettings(JSON.parse(JSON.stringify(state.settings))); }
function persistRules() { saveRules(state.rules); }

// ── Helfer ────────────────────────────────────────────────────────────────────
const personIds = () => state.settings.persons.map((p) => p.id);
const personName = (pid) => state.settings.persons.find((p) => p.id === pid)?.name || pid;
const categoryName = (cid) => state.settings.categories.find((c) => c.id === cid)?.name || cid;
const fmt = (c, opts) => formatCents(c, opts);

function toast(text, kind = 'ok') {
  state.toast = { text, kind };
  clearTimeout(toast._t);
  toast._t = setTimeout(() => { state.toast = null; }, 3200);
}

function confirmAction(text, onYes) { state.confirmDialog = { text, onYes }; }

// Jeden KI-Verbrauch vom Guthaben-Anker abziehen (Analysen UND Chat).
function trackSpend(usd) {
  if (!usd || usd <= 0) return;
  state.credit.spentUsd = (state.credit.spentUsd || 0) + usd;
  saveCredit(JSON.parse(JSON.stringify(state.credit)));
}

// Guthaben-Anker aus den Einstellungen setzen (Stand aus der Anthropic Console).
// Die gelernte Kalibrierung bleibt BESTEHEN: sie beschreibt, wie genau die
// Listenpreis-Rechnung ist, und das ändert sich durch eine Aufladung nicht.
function setCreditAnchor() {
  const v = parseFloat(String(state.creditInput).replace(',', '.'));
  if (!isFinite(v) || v < 0) { toast('Bitte einen Betrag in Dollar eingeben, z.B. 5 oder 4,50', 'warn'); return; }
  state.credit = { anchorUsd: v, anchorAt: Date.now(), spentUsd: 0, costFactor: costFactor(state.credit) };
  saveCredit(JSON.parse(JSON.stringify(state.credit)));
  state.creditInput = '';
  log('app', 'credit anchor set', { anchorUsd: v });
  toast(`Guthaben auf ${formatUsd(v)} gesetzt — die App zählt ab jetzt mit`);
}

// Manuelle Korrektur: der echte Stand aus der Console wird eingetragen, die App
// rechnet rückwärts, wie stark ihre Listenpreis-Schätzung danebenlag, und legt
// den Faktor über ALLE Bon-Kosten — die Summe passt danach exakt zum Eingegebenen.
function correctCredit() {
  const v = parseFloat(String(state.creditCorrection).replace(',', '.'));
  if (!isFinite(v) || v < 0) { toast('Bitte den echten Stand in Dollar eingeben, z.B. 3,80', 'warn'); return; }
  const res = reconcileCredit(state.credit, v);
  if (!res) return;
  state.credit = res.credit;
  saveCredit(JSON.parse(JSON.stringify(state.credit)));
  state.creditCorrection = '';
  log('app', 'credit corrected', { mode: res.mode, factor: Math.round(res.factor * 1000) / 1000 });
  toast(res.mode === 'factor'
    ? `Korrigiert — bisherige Bons sind um Faktor ${res.factor.toLocaleString('de-DE', { maximumFractionDigits: 2 })} nachgerechnet`
    : `Guthaben auf ${formatUsd(v)} gesetzt (nichts nachzurechnen)`);
}

// Kalibrierung verwerfen und wieder mit den reinen Listenpreisen rechnen.
function resetCostFactor() {
  confirmAction('Kalibrierung zurücksetzen? Die Bon-Kosten zeigen dann wieder die reinen Listenpreise.', () => {
    state.credit = { ...state.credit, costFactor: 1 };
    saveCredit(JSON.parse(JSON.stringify(state.credit)));
    log('app', 'cost factor reset');
    toast('Kalibrierung zurückgesetzt — es gelten wieder die Listenpreise');
  });
}

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
}

// ── Bons ──────────────────────────────────────────────────────────────────────
function currentReceipt() {
  return state.receipts.find((r) => r.id === state.currentId) || null;
}

function newDraft({ store = '', date = '', time = '', dateMissing = false, totalCents = 0, items = [], notes = '', apiCost = null, participantIds = null, netPrices = false, paidBy = null } = {}) {
  const r = {
    id: newId('bon'),
    store,
    date: date || new Date().toISOString().slice(0, 10),
    time: /^\d{2}:\d{2}$/.test(time) ? time : '', // Uhrzeit vom Bon, sortiert mit
    // true = Kaufdatum war auf dem Bon nicht lesbar, „heute" ist nur ein Platzhalter
    ...(dateMissing ? { dateMissing: true } : {}),
    createdAt: Date.now(),
    status: 'draft',
    totalCents,
    notes,
    apiCost, // { usd, model, inputTokens, outputTokens } der KI-Analyse, sonst null
    // Wer an DIESEM Bon beteiligt ist. Standard = feste Besetzung (ohne Gäste).
    participantIds: participantIds || defaultParticipantIds(state.settings),
    // Netto-Bon (Großhandel): priceCents sind NETTO, vatRate je Position schlägt auf.
    netPrices,
    // Wer ausgelegt hat — reine Information, ändert nichts an der Aufteilung.
    paidBy: paidBy || payerId(null, state.settings),
    items,
  };
  state.receipts.unshift(r);
  repositionReceipt(r.id);
  return r;
}

// Bon chronologisch (Datum + Uhrzeit) in die eine Bon-Liste einsortieren.
function repositionReceipt(id) {
  const next = placeByPurchase(state.receipts, id);
  if (next !== state.receipts) state.receipts = next;
  persistReceipts();
}

function addManualReceipt() {
  const r = newDraft({});
  state.currentId = r.id;
  state.screen = 'review';
  addItem();
}

// Beteiligte des gerade offenen Bons (Gäste nur, wenn der Bon sie führt).
// Alles, was an EINEM Bon rechnet, muss hierüber gehen — personIds() ist die
// vollständige Personenliste und gehört nur in die Einstellungen.
function activePids() {
  return receiptPersonIds(currentReceipt(), state.settings);
}

// Wer am offenen Bon beim „teilen"/Pfand mitzählt (ohne „nur gezielt").
function sharePids() {
  return shareIds(activePids(), state.settings);
}

// „teilen"-Split über die Teilenden, „nur gezielt"-Personen explizit mit 0 %.
function sharedSplit(pids = activePids()) {
  return normalizeSplit(evenSplit(shareIds(pids, state.settings)), pids);
}


// Personen-Objekte der Beteiligten (Reihenfolge wie in den Einstellungen) —
// z.B. für den Prozent-Editor, der sonst auch nicht beteiligte Gäste zeigt.
function activePersons() {
  const pids = activePids();
  return state.settings.persons.filter((p) => pids.includes(p.id));
}

function addItem() {
  const r = currentReceipt();
  if (!r) return;
  r.items.push({
    id: newId('pos'),
    name: '',
    qty: 1,
    priceCents: 0,
    priceInput: '',
    categoryId: state.settings.defaultCategoryId,
    split: sharedSplit(),
    kind: 'normal',
    needsReview: false,
  });
  persistReceipts();
}

function removeItem(item) {
  const r = currentReceipt();
  if (!r) return;
  r.items = r.items.filter((i) => i.id !== item.id);
  persistReceipts();
}

function deleteReceipt(r) {
  confirmAction(`Bon „${r.store || 'ohne Namen'}“ vom ${formatDate(r.date)} wirklich löschen?`, () => {
    state.receipts = state.receipts.filter((x) => x.id !== r.id);
    if (state.currentId === r.id) { state.currentId = null; state.screen = 'home'; }
    persistReceipts();
    deleteAttachmentsFor(r.id); // Original-Dateien mit aufräumen
    toast('Bon gelöscht');
  });
}

// ── Eigene Buchhaltung ──────────────────────────────────────────────────────
// Reiner Merker: „habe ich diesen Bon schon in mein Ausgaben-System übertragen?"
// Wird nirgends verrechnet, steuert nur die Markierung in den Bon-Listen.
// Datum von Hand gesetzt → der „nicht erkennbar"-Hinweis hat sich erledigt.
// Datum/Uhrzeit von Hand gesetzt → „nicht erkennbar"-Hinweis erledigt, Bon
// rutscht an seine chronologische Stelle.
function onDateInput() {
  const r = currentReceipt();
  if (!r) return;
  delete r.dateMissing;
  repositionReceipt(r.id);
}

function toggleBooked(r) {
  r.booked = !r.booked;
  if (r.booked) r.bookedAt = Date.now(); else delete r.bookedAt;
  persistReceipts();
  log('bon', 'booked toggled', { booked: r.booked });
  toast(r.booked ? 'Als eingetragen abgehakt' : 'Haken entfernt — Bon gilt wieder als offen');
}

function bookedLabel(r) {
  if (!r?.booked) return 'Noch nicht eingetragen — tippen zum Abhaken';
  const at = r.bookedAt ? new Date(r.bookedAt).toISOString().slice(0, 10) : '';
  return at ? `Eingetragen am ${formatDate(at)} — tippen zum Zurücknehmen` : 'Eingetragen — tippen zum Zurücknehmen';
}

// ── Wer hat bezahlt ─────────────────────────────────────────────────────────
// Ebenfalls rein informativ: die Aufteilung bleibt davon völlig unberührt,
// der Nutzer sieht nur, wer den Einkauf ausgelegt hat.
function payerOf(r) {
  return payerId(r, state.settings);
}

function payerName(r) {
  return personName(payerOf(r));
}

function setPayer(r, pid) {
  if (!r || r.paidBy === pid) return;
  r.paidBy = pid;
  persistReceipts();
  log('bon', 'payer set');
}

// „Ausgelegt" je Person über eine Bon-Liste — nur als Info unter der Auswertung.
function paidRows(receipts) {
  const totals = paidTotals(receipts, state.settings);
  return personIds()
    .filter((pid) => totals[pid])
    .map((pid) => ({ pid, name: personName(pid), cents: totals[pid] }));
}

function openReceipt(r) {
  state.currentId = r.id;
  state.screen = r.status === 'final' ? 'summary' : 'review';
}

function finalizeReceipt() {
  const r = currentReceipt();
  if (!r) return;
  r.items = r.items.filter((i) => (i.name || '').trim() || i.priceCents);
  r.items.forEach((i) => {
    i.split = normalizeSplit(i.split, activePids());
    i.needsReview = false;
  });
  r.status = 'final';
  if (state.settings.learningEnabled) {
    // Beim ERSTEN Abschluss lernen alle Positionen; beim erneuten Speichern nur
    // die manuell angefassten (sonst zählt jedes Speichern die Statistik hoch).
    const learnItems = r.wasFinal ? r.items.filter((i) => i.touched) : r.items;
    if (learnItems.length) {
      state.rules = learnFromReceipt(state.rules, { items: learnItems }, Date.now(), activePids(), undefined, sharePids());
      persistRules();
    }
  }
  r.items.forEach((i) => { i.touched = false; });
  delete r.editBackup; // Speichern macht die Sicherungskopie überflüssig
  persistReceipts();
  log('bon', 'finalized', { items: r.items.length, store: r.store, wasFinal: !!r.wasFinal });
  state.screen = 'summary';
  toast(r.wasFinal ? 'Änderungen lokal gespeichert — keine KI-Kosten' : 'Bon abgeschlossen — Zuordnungen gelernt');
}

// Was „Bearbeiten" sichert und „Verwerfen" wiederherstellt — und woran beim
// Verlassen erkannt wird, ob überhaupt etwas geändert wurde.
function editSnapshot(r) {
  return {
    store: r.store, date: r.date, time: r.time || '', totalCents: r.totalCents, notes: r.notes,
    paidBy: r.paidBy, participantIds: r.participantIds, netPrices: !!r.netPrices,
    items: (r.items || []).map(({ touched, ...rest }) => rest),
  };
}

// Review verlassen (Zurück): wurde ein abgeschlossener Bon nur geöffnet und
// nichts geändert, wird er still wieder abgeschlossen — kein Phantom-Entwurf.
function closeReviewIfUnchanged() {
  const r = currentReceipt();
  if (!r || r.status !== 'draft' || !r.wasFinal || !r.editBackup) return;
  const same = JSON.stringify(editSnapshot(r)) === JSON.stringify(editSnapshot({ ...r, ...r.editBackup }));
  if (!same) return;
  delete r.editBackup;
  r.status = 'final';
  r.items.forEach((i) => { i.touched = false; });
  persistReceipts();
  log('bon', 'edit closed unchanged', { store: r.store });
}

function reopenReceipt() {
  const r = currentReceipt();
  if (!r) return;
  // Sicherungskopie für „Verwerfen" — überlebt auch einen App-Neustart mitten
  // in der Bearbeitung. apiCost/attachmentCount bleiben bewusst außen vor
  // (ausgegebenes Guthaben und angehängte Originale sind nicht rückholbar).
  r.editBackup = JSON.parse(JSON.stringify(editSnapshot(r)));
  r.status = 'draft';
  r.wasFinal = true; // UI zeigt dann „Änderungen speichern" statt „Abschließen"
  persistReceipts();
  state.screen = 'review';
}

// „Verwerfen" ist immer da und macht je nach Lage das Richtige:
// - Sicherungskopie vorhanden → Stand von vor der Bearbeitung wiederherstellen.
// - früher mal abgeschlossen, aber keine Kopie (Bearbeitung vor dem Update
//   begonnen) → Bon einfach wieder abschließen, damit er nicht als Entwurf hängt.
// - ganz neuer Entwurf → verwerfen heißt löschen.
function discardChanges() {
  const r = currentReceipt();
  if (!r) return;
  if (r.editBackup) {
    confirmAction('Änderungen verwerfen? Der Bon bleibt, wie er vor der Bearbeitung war.', () => {
      Object.assign(r, JSON.parse(JSON.stringify(r.editBackup)));
      delete r.editBackup;
      r.status = 'final';
      persistReceipts();
      log('bon', 'edit discarded', { store: r.store });
      state.screen = 'summary';
      toast('Änderungen verworfen');
    });
  } else if (r.wasFinal) {
    confirmAction('Keine Sicherungskopie vorhanden — der Bon wird mit dem aktuellen Stand wieder abgeschlossen. OK?', () => {
      r.status = 'final';
      persistReceipts();
      log('bon', 'edit closed without backup', { store: r.store });
      state.screen = 'summary';
      toast('Bon wieder abgeschlossen');
    });
  } else {
    confirmAction('Entwurf verwerfen? Der Bon wird gelöscht.', () => {
      state.receipts = state.receipts.filter((x) => x.id !== r.id);
      state.currentId = null;
      persistReceipts();
      deleteAttachmentsFor(r.id);
      log('bon', 'draft discarded', { store: r.store });
      state.screen = 'home';
      toast('Entwurf verworfen');
    });
  }
}

// Der Artikelname liegt in einem textarea (damit lange Namen umbrechen und
// vollständig lesbar sind) — eingefügte Zeilenumbrüche fliegen wieder raus.
function onNameInput(item) {
  item.name = String(item.name || '').replace(/\s*\n+\s*/g, ' ').trim();
  persistReceipts();
}

// Preis-Eingabe: die UI hält den Rohtext (priceInput), Cents werden daraus geparst.
function onPriceInput(item) {
  item.priceCents = toCents(item.priceInput);
  persistReceipts();
}
function onTotalInput(r, ev) {
  r.totalCents = toCents(ev.target.value);
  persistReceipts();
}

// Split-Schnellwahl: 'shared' | pid | 'custom'
function setQuickSplit(item, mode) {
  const pids = activePids();
  if (mode === 'shared') item.split = sharedSplit(pids);
  else if (pids.includes(mode)) item.split = Object.fromEntries(pids.map((pid) => [pid, pid === mode ? 100 : 0]));
  else {
    state.splitEditor = {
      itemId: item.id,
      // beim Öffnen auf Summe 100 normalisieren, damit die Regler stimmig stehen
      pcts: proportionalSplit(item.split, pids),
      locked: {}, // pid → true: Wert steht fest, nur offene Regler gleichen sich ab
    };
    return;
  }
  item.needsReview = false;
  item.touched = true; // fließt beim nächsten Speichern ins Lernen ein
  persistReceipts();
}

// Wert der Kategorie-Auswahl, der „das ist Pfand" bedeutet (keine echte Kategorie).
const DEPOSIT_PICK = '__pfand';

function pickCategory(item, value) {
  if (value === DEPOSIT_PICK) { setKind(item, 'deposit'); return; }
  if (item.kind !== 'normal') setKind(item, 'normal');
  item.categoryId = value;
  item.touched = true;
  persistReceipts();
}

// Hat die Position überhaupt etwas zu melden? Sonst entfällt die Badge-Zeile
// komplett — das spart bei unauffälligen Positionen eine ganze Zeile.
function hasBadges(item) {
  return item.kind !== 'normal'
    || splitMode(item) === 'custom'
    || !!item.discountCents
    || !!currentReceipt()?.netPrices
    || !!item.fromRule
    || !!item.needsReview;
}

function splitMode(item) {
  const pids = activePids();
  if (isEvenSplit(item.split, sharePids())) return 'shared';
  const solo = pids.find((pid) => (item.split[pid] || 0) === 100);
  return solo || 'custom';
}

function splitLabel(item) {
  const pids = activePids();
  const mode = splitMode(item);
  if (mode === 'shared') return sharePids().length === 2 ? 'geteilt 50 : 50' : 'gleichmäßig geteilt';
  if (pids.includes(mode)) return `nur ${personName(mode)}`;
  return pids.filter((pid) => (item.split[pid] || 0) > 0)
    .map((pid) => `${personName(pid)} ${item.split[pid]}%`).join(' / ');
}

// Ein Regler wird bewegt → die übrigen gleichen sich sofort sichtbar ab, sodass
// die Summe immer exakt 100 % ist (bei 2 Personen springt der andere direkt
// auf das Komplement). Rechnung liegt in receipt.js (rebalanceSplit).
function onSplitSlider(pid, ev) {
  const ed = state.splitEditor;
  if (!ed) return;
  ed.pcts = rebalanceSplit(ed.pcts, pid, ev.target.value, activePids(), ed.locked);
  // geklemmte Eingabe (gesperrte Werte brauchen Platz) sofort im DOM spiegeln,
  // sonst bleibt der Browser-Slider optisch über dem Maximum stehen
  ev.target.value = ed.pcts[pid];
}

// Schloss je Regler: gesperrte Werte bleiben bei Bewegungen stehen. Der letzte
// offene Regler ist nicht sperrbar — er nimmt automatisch den Rest auf 100 %.
function toggleLock(pid) {
  const ed = state.splitEditor;
  if (!ed) return;
  if (!ed.locked[pid]) {
    const unlocked = activePids().filter((id) => !ed.locked[id]);
    if (unlocked.length <= 1) return;
    ed.locked[pid] = true;
    // sind jetzt alle bis auf einen gesperrt, bekommt der Offene exakt den Rest
    const open = activePids().filter((id) => !ed.locked[id]);
    if (open.length === 1) ed.pcts = rebalanceSplit(ed.pcts, open[0], ed.pcts[open[0]], activePids(), ed.locked);
  } else {
    delete ed.locked[pid];
  }
}

// Sicherheitsnetz beim Übernehmen: skaliert auf exakt 100 % (nach
// rebalanceSplit normalerweise schon der Fall).
function editorResult() {
  return proportionalSplit(state.splitEditor?.pcts || {}, activePids());
}

function applySplitEditor() {
  const ed = state.splitEditor;
  const r = currentReceipt();
  if (!ed || !r) return;
  const item = r.items.find((i) => i.id === ed.itemId);
  if (item) {
    item.split = editorResult();
    item.needsReview = false;
    item.touched = true;
    persistReceipts();
  }
  state.splitEditor = null;
}

// ── Modell-Katalog ──────────────────────────────────────────────────────────
// Die verfügbaren Modelle kommen von der API, damit ein neues Modell ohne
// App-Update auftaucht. Der Abruf kostet nichts und läuft still im Hintergrund;
// scheitert er, bleibt der letzte Katalog bzw. die eingebaute Liste stehen.
async function refreshModels({ force = false } = {}) {
  if (state.modelsLoading) return;
  if (!state.settings.apiKey) return;
  if (!force && catalogIsFresh(state.modelCatalog)) return;
  state.modelsLoading = true;
  try {
    const data = await listModels(state.settings.apiKey);
    if (data) {
      state.modelCatalog = { models: mergeModels(CLAUDE_MODELS, data), fetchedAt: Date.now() };
      saveModelCatalog(JSON.parse(JSON.stringify(state.modelCatalog)));
      if (force) toast(`${state.modelCatalog.models.length} Modelle geladen`);
    } else if (force) {
      toast('Modell-Liste konnte nicht geladen werden — es gilt die zuletzt bekannte', 'warn');
    }
  } finally {
    state.modelsLoading = false;
  }
}

// Auswahlliste: abgerufener Katalog, sonst die eingebaute Liste.
function availableModels() {
  const list = state.modelCatalog?.models;
  return list && list.length ? list : CLAUDE_MODELS;
}

// Kostenprognose pro Bon für ein Modell — Basis sind die gemessenen
// Token-Verbräuche der bisherigen Analysen.
function modelForecast(m) {
  return predictReceiptCostUsd(m, state.receipts, state.credit);
}

function modelForecastLabel(m) {
  const f = modelForecast(m);
  if (!f) return 'noch keine Analyse als Basis';
  const basis = f.basis === 'model' ? `aus ${f.count} Analysen mit diesem Modell` : `aus ${f.count} bisherigen Analysen`;
  return `${f.estimated ? 'Preis geschätzt · ' : ''}${basis}`;
}

// ── Umsatzsteuer (Netto-Bons) ───────────────────────────────────────────────
// Umschalter am Bon. Beim Einschalten bekommen Positionen ohne erkannten Satz
// keinen Default aufgedrückt — 0 % ist ehrlicher als ein geratener Aufschlag;
// der Marker an der Position weist darauf hin.
function toggleNetPrices() {
  const r = currentReceipt();
  if (!r) return;
  r.netPrices = !r.netPrices;
  persistReceipts();
  log('bon', 'net prices toggled', { on: r.netPrices });
  toast(r.netPrices
    ? 'Nettopreise: die MwSt. wird je Position aufgeschlagen'
    : 'Zurück zu Bruttopreisen — die Beträge stehen wie eingegeben');
}

function setVatRate(item, rate) {
  item.vatRate = Math.max(0, Number(rate) || 0);
  item.touched = true;
  persistReceipts();
}

// Auswahl je Position: die üblichen Sätze plus den tatsächlich erkannten.
function vatOptions(item) {
  const r = Math.max(0, Number(item?.vatRate) || 0);
  return [...new Set([...VAT_RATES, r])].sort((a, b) => a - b);
}

// ── Personen-Verwaltung ──────────────────────────────────────────────────────
// Neue Personen starten als GAST: sie erscheinen nur in Bons, bei denen sie
// ausdrücklich dazugeschaltet werden — sonst stünde eine dritte Person ab sofort
// in jeder Abrechnung, meist mit 0,00 €.
function addPerson() {
  const name = state.newPersonName.trim();
  if (!name) return;
  state.settings.persons.push({ id: newId('p'), name, optional: true });
  state.newPersonName = '';
  persistSettings();
  toast(`${name} angelegt — als Gast. Pro Bon mit „+ ${name}" dazuschalten.`);
}

// Modus einer Person: 'fixed' (immer dabei) | 'guest' (nur an ausgewählten
// Bons) | 'explicit' (nur gezielt, z.B. Haustier: an jedem Bon wählbar, aber
// NIE beim Teilen oder Pfand — nur, was ihr ausdrücklich zugeordnet wird).
function personMode(p) {
  return p.explicitOnly ? 'explicit' : (p.optional ? 'guest' : 'fixed');
}

const PERSON_MODE_LABEL = { fixed: 'immer dabei', guest: 'Gast', explicit: 'nur gezielt' };

function setPersonMode(p, mode) {
  const prev = personMode(p);
  if (mode === prev) return;
  const fixedAfter = state.settings.persons.filter((x) => (x.id === p.id ? mode : personMode(x)) === 'fixed').length;
  if (fixedAfter < 2) {
    toast('Mindestens zwei Personen müssen „immer dabei" sein', 'warn');
    return;
  }
  // Geteilte Positionen merken, BEVOR sich ändert, wer beim Teilen mitzählt —
  // danach werden sie über die neue Runde der Teilenden umgelegt. So wird z.B.
  // ein Haustier, das bisher beim Teilen mitgezählt hat, aus allen geteilten
  // Positionen herausgenommen.
  const sharedBefore = state.receipts.map((r) => {
    const pids = receiptPersonIds(r, state.settings);
    const share = shareIds(pids, state.settings);
    return r.items.filter((i) => i.kind === 'normal' && isEvenSplit(i.split, share)).map((i) => i.id);
  });
  delete p.optional; delete p.explicitOnly;
  if (mode === 'guest') p.optional = true;
  if (mode === 'explicit') p.explicitOnly = true;
  let moved = 0;
  state.receipts.forEach((r, k) => {
    const pids = receiptPersonIds(r, state.settings);
    const ids = new Set(sharedBefore[k]);
    r.items.forEach((i) => {
      if (!ids.has(i.id)) return;
      const next = sharedSplit(pids);
      if (JSON.stringify(normalizeSplit(i.split, pids)) !== JSON.stringify(next)) moved++;
      i.split = next;
    });
  });
  persistSettings();
  if (moved) persistReceipts();
  log('app', 'person mode changed', { mode, moved });
  toast(`${p.name}: ${PERSON_MODE_LABEL[mode]}` + (moved ? ` — ${moved} geteilte Position(en) neu verteilt` : ''));
}

// Person (Gast ODER fest) für den offenen Bon dazuschalten oder abwählen — so
// lässt sich eine später angelegte feste Person auch an ältere Bons hängen. Gleichmäßig
// geteilte Positionen werden dabei auf die neue Runde umgelegt.
function toggleParticipant(pid) {
  const r = currentReceipt();
  if (!r) return;
  const before = receiptPersonIds(r, state.settings);
  const next = before.includes(pid) ? before.filter((x) => x !== pid) : [...before, pid];
  if (next.length < 1) { toast('Mindestens eine Person muss beteiligt sein', 'warn'); return; }
  const order = state.settings.persons.map((x) => x.id).filter((x) => next.includes(x));
  r.participantIds = order;
  r.items = reassignSplits(r.items, before, receiptPersonIds(r, state.settings), state.settings);
  r.items.forEach((i) => { i.touched = true; });
  persistReceipts();
  log('bon', 'participants changed', { count: order.length });
  toast(before.includes(pid) ? `${personName(pid)} ist raus` : `${personName(pid)} ist dabei`);
}

function removePerson(p) {
  if (state.settings.persons.length <= 2) { toast('Mindestens zwei Personen müssen bleiben', 'warn'); return; }
  confirmAction(`${p.name} entfernen? Anteile von ${p.name} in bestehenden Bons werden beim nächsten Anzeigen auf die übrigen Personen umgelegt.`, () => {
    state.settings.persons = state.settings.persons.filter((x) => x.id !== p.id);
    persistSettings();
    toast(`${p.name} entfernt`);
  });
}

function setKind(item, kind) {
  item.kind = kind;
  if (kind === 'deposit' || kind === 'deposit_return') {
    item.categoryId = state.settings.depositCategoryId;
    item.split = sharedSplit();
    if (kind === 'deposit_return' && item.priceCents > 0) {
      item.priceCents = -item.priceCents;
      item.priceInput = (item.priceCents / 100).toFixed(2).replace('.', ',');
    }
  }
  item.needsReview = false;
  persistReceipts();
}

// ── Analyse (Foto/Datei → Claude) ────────────────────────────────────────────
// Jeder KI-Aufruf kostet Guthaben — deshalb wird NIE direkt analysiert, sondern
// erst ein Bestätigungsdialog mit Kostenschätzung gezeigt (Ø der letzten
// Analysen). forReceiptId gesetzt = bewusste NEU-Analyse eines bestehenden Bons.
const MAX_ANALYZE_FILES = 20;
// Die API nimmt höchstens 32 MB je Anfrage (Base64 zählt voll). Fotos teilen
// sich dieses Budget; PDFs gehen unverändert raus und werden nur geprüft.
const MAX_UPLOAD_CHARS = 30_000_000;

async function onFilePicked(ev, forReceiptId = null) {
  let files = [...(ev.target.files || [])];
  ev.target.value = '';
  if (!files.length) return;
  if (!state.settings.apiKey) {
    toast('Bitte zuerst den Claude-API-Key in den Einstellungen hinterlegen', 'warn');
    state.screen = 'settings';
    state.settingsOpen.ki = true;
    return;
  }
  if (files.length > MAX_ANALYZE_FILES) {
    toast(`Maximal ${MAX_ANALYZE_FILES} Aufnahmen pro Bon — die ersten ${MAX_ANALYZE_FILES} werden verwendet`, 'warn');
    files = files.slice(0, MAX_ANALYZE_FILES);
  }
  try {
    // Nacheinander statt parallel: 20 entpackte Kamerafotos gleichzeitig
    // sprengen auf dem Handy den Speicher.
    const budget = Math.floor(MAX_UPLOAD_CHARS / files.length);
    const preparedList = [];
    for (const f of files) preparedList.push(await prepareFile(f, budget));
    if (preparedList.reduce((a, f) => a + f.base64.length, 0) > MAX_UPLOAD_CHARS) {
      throw new Error('Die Dateien sind zusammen zu groß (max. ca. 22 MB). Bitte weniger oder kleinere PDFs wählen.');
    }
    const avg = calibratedUsd(avgAnalysisCostUsd(state.receipts), state.credit);
    state.analyzeConfirm = {
      preparedList,
      forReceiptId,
      pages: preparedList.length,
      estText: avg > 0
        ? `${formatCost(avg)} (Ø deiner letzten Analysen${preparedList.length > 1 ? '; mehrere Aufnahmen kosten entsprechend mehr' : ''})`
        : 'wenige Cent (je nach Modell und Bon-Länge)',
    };
  } catch (e) {
    toast(e.message || String(e), 'warn');
  }
}

// ── Teilen-Ziel ──────────────────────────────────────────────────────────────
// Der Service Worker legt per Share-Target geteilte Bons im Cache „…-inbox" ab
// und öffnet die App mit ?share=N. Hier werden sie abgeholt und in denselben
// Bestätigungs-Flow gegeben wie ein normaler Upload (kein Auto-Analysieren —
// jeder KI-Aufruf will bestätigt sein).
async function pickUpSharedFiles() {
  const params = new URLSearchParams(location.search);
  if (!params.has('share')) return;
  history.replaceState(null, '', location.pathname); // ?share aus der URL nehmen
  if (!('caches' in window)) return;
  try {
    const cache = await caches.open('grocery-share-inbox');
    const keys = await cache.keys();
    if (!keys.length) return;
    const files = [];
    for (const key of keys) {
      const res = await cache.match(key);
      if (!res) continue;
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get('x-shared-name') || 'bon');
      files.push(new File([blob], name, { type: blob.type || 'application/octet-stream' }));
    }
    await Promise.all(keys.map((k) => cache.delete(k)));
    if (!files.length) return;
    log('bon', 'shared files received', { count: files.length });
    // onFilePicked erwartet ein Event-artiges Objekt mit target.files
    await onFilePicked({ target: { files, value: '' } });
  } catch (e) {
    log('error', 'share pickup failed', { message: String(e) });
  }
}

// „Öffnen mit Grocery Share" (file_handlers, Desktop/Android): das System
// übergibt die Datei-Handles hier statt per POST.
function acceptLaunchFiles() {
  if (!('launchQueue' in window)) return;
  window.launchQueue.setConsumer(async (params) => {
    if (!params?.files?.length) return;
    try {
      const files = await Promise.all(params.files.map((h) => h.getFile()));
      log('bon', 'launch files received', { count: files.length });
      await onFilePicked({ target: { files, value: '' } });
    } catch (e) {
      log('error', 'launch handoff failed', { message: String(e) });
    }
  });
}

async function confirmAnalyze() {
  const job = state.analyzeConfirm;
  state.analyzeConfirm = null;
  if (!job) return;
  state.analyzing = true;
  state.analyzeError = '';
  try {
    const { data: result, usage } = await analyzeReceipt({
      settings: state.settings,
      files: job.preparedList,
      ruleLines: rulesForPrompt(state.rules, state.settings.persons, state.settings.categories),
    });
    const apiCost = usage
      ? { usd: costUsd(usage.model, usage.inputTokens, usage.outputTokens), ...usage }
      : null;
    let r;
    if (job.forReceiptId) {
      // Neu-Analyse: bestehenden Bon ersetzen, Kosten pro Bon KUMULIEREN.
      r = state.receipts.find((x) => x.id === job.forReceiptId);
      if (!r) return;
      r.netPrices = !!result.netPrices;
      r.items = itemsFromAnalysis(result, receiptPersonIds(r, state.settings));
      if (result.store) r.store = result.store;
      if (/^\d{4}-\d{2}-\d{2}$/.test(result.date || '')) r.date = result.date;
      if (/^\d{2}:\d{2}$/.test(result.time || '')) r.time = result.time;
      r.totalCents = toCents(result.total);
      r.notes = result.notes || '';
      if (apiCost) {
        r.apiCost = {
          ...apiCost,
          usd: (r.apiCost?.usd || 0) + apiCost.usd,
          inputTokens: (r.apiCost?.inputTokens || 0) + apiCost.inputTokens,
          outputTokens: (r.apiCost?.outputTokens || 0) + apiCost.outputTokens,
        };
      }
      r.status = 'draft';
      repositionReceipt(r.id);
    } else {
      r = buildDraftFromAnalysis(result, usage);
    }
    trackSpend(apiCost?.usd);
    // Original-Dateien zum Bon sichern (IndexedDB) — fürs spätere Nachschauen.
    const saved = await saveAttachments(r.id, job.preparedList);
    if (saved) {
      r.attachmentCount = (r.attachmentCount || 0) + saved;
      persistReceipts();
    }
    state.currentId = r.id;
    state.screen = 'review';
    log('bon', job.forReceiptId ? 'reanalyzed' : 'analyzed', { items: r.items.length, store: r.store });
    toast(`${r.items.length} Positionen erkannt — bitte prüfen`);
  } catch (e) {
    state.analyzeError = e.message || String(e);
    log('error', 'analyze failed', { message: state.analyzeError });
    toast(state.analyzeError, 'warn');
  } finally {
    state.analyzing = false;
  }
}

// Bilder clientseitig verkleinern (max. 2000px Kante, JPEG) — spart Tokens und
// umgeht das 5-MB-Limit der API; PDFs unverändert als Dokument senden.
// maxChars: Base64-Budget dieses Bildes — nur wenn es überschritten wird, sinken
// schrittweise Qualität und zuletzt Auflösung.
async function prepareFile(file, maxChars = Infinity) {
  if (file.type === 'application/pdf') {
    return { base64: await fileToBase64(file), mediaType: 'application/pdf' };
  }
  if (!/^image\//.test(file.type)) {
    throw new Error('Bitte ein Foto (JPG/PNG/HEIC via Kamera) oder PDF auswählen.');
  }
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  let base64 = '';
  for (const [maxEdge, quality] of [[2000, 0.88], [2000, 0.75], [2000, 0.6], [1600, 0.6], [1200, 0.6]]) {
    const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    base64 = canvas.toDataURL('image/jpeg', quality).split(',')[1];
    if (base64.length <= maxChars) break;
  }
  canvas.width = canvas.height = 0; // Speicher sofort freigeben (iOS)
  return { base64, mediaType: 'image/jpeg' };
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = () => reject(new Error('Datei konnte nicht gelesen werden.'));
    fr.readAsDataURL(file);
  });
}

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bild konnte nicht geladen werden (Format nicht unterstützt?).')); };
    img.src = url;
  });
}

// Positionsliste aus einem Analyse-Ergebnis bauen (inkl. Regel-Anwendung) —
// genutzt für neue Bons UND für die Neu-Analyse bestehender Bons.
function itemsFromAnalysis(result, pids = defaultParticipantIds(state.settings)) {
  let items = (result.items || []).map((it) => {
    let split = sharedSplit(pids);
    let needsReview = false;
    if (pids.includes(it.assignment)) {
      split = Object.fromEntries(pids.map((pid) => [pid, pid === it.assignment ? 100 : 0]));
    } else if (it.assignment === 'unknown') {
      needsReview = true;
    }
    const priceCents = toCents(it.totalPrice);
    return {
      id: newId('pos'),
      name: it.name || '',
      qty: it.qty || 1,
      priceCents,
      priceInput: (priceCents / 100).toFixed(2).replace('.', ','),
      discountCents: Math.max(0, toCents(it.discount)), // bereits in priceCents eingerechnet
      vatRate: Math.max(0, Number(it.vatRate) || 0), // nur bei Netto-Bons relevant

      categoryId: state.settings.categories.some((c) => c.id === it.categoryId)
        ? it.categoryId : state.settings.defaultCategoryId,
      split,
      kind: ['deposit', 'deposit_return'].includes(it.kind) ? it.kind : 'normal',
      needsReview,
      fromRule: false,
    };
  });
  // Gelernte Regeln schlagen die KI-Vorschläge (unscharfes Matching + häufigste
  // Zuordnung; ruleInfo trägt die Begründung in die Review-Ansicht).
  return applyRules(items, state.rules, pids, state.settings.persons, shareIds(pids, state.settings))
    .map((i) => (i.fromRule ? { ...i, needsReview: false } : i));
}

function buildDraftFromAnalysis(result, usage = null) {
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(result.date || '');
  if (!dateOk) log('bon', 'date missing on receipt, using today');
  return newDraft({
    store: result.store || '',
    date: dateOk ? result.date : new Date().toISOString().slice(0, 10),
    time: result.time || '',
    // Datum nicht auf dem Bon erkennbar → heute eingetragen, Review weist darauf hin
    dateMissing: !dateOk,
    totalCents: toCents(result.total),
    notes: result.notes || '',
    netPrices: !!result.netPrices, // Großhandels-Bon: Preise sind netto
    apiCost: usage
      ? { usd: costUsd(usage.model, usage.inputTokens, usage.outputTokens), ...usage }
      : null,
    items: itemsFromAnalysis(result),
  });
}

// ── Übersichten / Export ─────────────────────────────────────────────────────
function summaryFor(r) { return receiptSummary(r, state.settings); }
function monthFor(key) { return monthSummary(state.receipts, state.settings, key); }

function receiptsOfMonth(key) {
  return state.receipts.filter((r) => receiptMonth(r) === key);
}

function shiftMonth(delta) {
  const [y, m] = state.monthKey.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  state.monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
}

// Kurzform für die Bon-Zeilen (06.11.26) — hält die Spalten schmal und fest.
function formatDateShort(iso) {
  const full = formatDate(iso);
  return /^\d{2}\.\d{2}\.\d{4}$/.test(full) ? full.slice(0, 6) + full.slice(8) : full;
}

function formatDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso || '')) return iso || '—';
  const [y, m, d] = iso.split('-');
  return `${d}.${m}.${y}`;
}

// „2× Blume" bei zusammengefassten Einträgen (Monat), sonst nur der Name.
function itemLabel(e) { return (e.count > 1 ? `${e.count}× ` : '') + e.name; }

// Tabelle als Text (Tab-getrennt, für Excel/Numbers) in die Zwischenablage.
function summaryToTSV(summary, title) {
  const pids = summary.personIds || personIds();
  const euro = (c) => (c / 100).toFixed(2).replace('.', ',');
  const lines = [[title, ...pids.map(personName)].join('\t')];
  summary.rows.forEach((row) => {
    if (pids.some((pid) => row.single[pid] !== 0)) {
      lines.push([`${row.name} einzeln`, ...pids.map((pid) => euro(row.single[pid]))].join('\t'));
    }
    if (row.sharedTotal !== 0) {
      lines.push([`${row.name} teilen`, ...pids.map((pid) => euro(row.sharedPer[pid]))].join('\t'));
    }
    const cat = state.settings.categories.find((c) => c.id === row.categoryId);
    const names = (cat?.listItems || row.categoryId === 'sonstiges') && row.itemList.length
      ? ` (${row.itemList.map((e) => `${itemLabel(e)} ${euro(e.cents)} €`).join(', ')})` : '';
    lines.push([`${row.name} gesamt${names}`, ...pids.map((pid) => euro(row.single[pid] + row.sharedPer[pid]))].join('\t'));
  });
  lines.push(['Gesamt', ...pids.map((pid) => euro(summary.personTotals[pid]))].join('\t'));
  return lines.join('\n');
}

async function copySummary(summary, title) {
  try {
    await navigator.clipboard.writeText(summaryToTSV(summary, title));
    toast('Tabelle kopiert — direkt in Excel/Numbers einfügbar');
  } catch {
    toast('Kopieren nicht möglich (Browser-Rechte?)', 'warn');
  }
}

// ── KI-Chat ───────────────────────────────────────────────────────────────────
async function sendChat() {
  const text = state.chatInput.trim();
  if (!text || state.chatBusy) return;
  if (!state.settings.apiKey) {
    toast('Bitte zuerst den Claude-API-Key in den Einstellungen hinterlegen', 'warn');
    return;
  }
  state.chatInput = '';
  state.chat.push({ role: 'user', text, ts: Date.now() });
  saveChat(state.chat);
  state.chatBusy = true;
  try {
    const history = state.chat.slice(-CHAT_HISTORY_LIMIT).map((m) => ({ role: m.role, text: m.text }));
    const { data: res, usage } = await assistantChat({ settings: state.settings, rules: state.rules, history });
    trackSpend(costUsd(usage.model, usage.inputTokens, usage.outputTokens));
    const applied = (res.actions || []).map(applyAssistantAction).filter(Boolean);
    state.chat.push({ role: 'assistant', text: res.reply, actions: applied, ts: Date.now() });
    saveChat(state.chat);
  } catch (e) {
    state.chat.push({ role: 'assistant', text: `⚠︎ ${e.message}`, actions: [], ts: Date.now() });
    saveChat(state.chat);
  } finally {
    state.chatBusy = false;
    queueMicrotask(scrollChat);
  }
}

function scrollChat() {
  const el = document.querySelector('.chat-log');
  if (el) el.scrollTop = el.scrollHeight;
}

// Wendet eine Assistent-Aktion an; Rückgabe = menschenlesbare Beschreibung
// (im Chat als Chip angezeigt) oder null wenn ungültig.
function applyAssistantAction(a) {
  try {
    const pids = personIds();
    switch (a.type) {
      case 'rename_person': {
        const p = state.settings.persons.find((x) => x.id === a.personId);
        if (!p || !a.name) return null;
        const old = p.name;
        p.name = a.name.trim();
        persistSettings();
        return `Person „${old}“ heißt jetzt „${p.name}“`;
      }
      case 'add_person': {
        if (!a.name) return null;
        state.settings.persons.push({ id: newId('p'), name: a.name.trim() });
        persistSettings();
        return `Person „${a.name.trim()}“ hinzugefügt`;
      }
      case 'remove_person': {
        const p = state.settings.persons.find((x) => x.id === a.personId);
        if (!p || state.settings.persons.length <= 2) return null;
        state.settings.persons = state.settings.persons.filter((x) => x.id !== p.id);
        persistSettings();
        return `Person „${p.name}“ entfernt`;
      }
      case 'rename_category': {
        const c = state.settings.categories.find((x) => x.id === a.categoryId);
        if (!c || !a.name) return null;
        const old = c.name;
        c.name = a.name.trim();
        persistSettings();
        return `Kategorie „${old}“ heißt jetzt „${c.name}“`;
      }
      case 'add_category': {
        if (!a.name) return null;
        const id = (a.categoryId || a.name).toLowerCase().replace(/[^a-zäöüß]/g, '').slice(0, 24) || newId('cat');
        if (state.settings.categories.some((c) => c.id === id)) return null;
        state.settings.categories.push({ id, name: a.name.trim(), icon: 'cart' });
        persistSettings();
        return `Kategorie „${a.name.trim()}“ angelegt`;
      }
      case 'remove_category': {
        const c = state.settings.categories.find((x) => x.id === a.categoryId);
        if (!c || state.settings.categories.length <= 1) return null;
        if (c.id === state.settings.depositCategoryId) return null; // Pfand-Kategorie ist geschützt
        state.settings.categories = state.settings.categories.filter((x) => x.id !== c.id);
        if (state.settings.defaultCategoryId === c.id) state.settings.defaultCategoryId = state.settings.categories[0].id;
        persistSettings();
        return `Kategorie „${c.name}“ entfernt`;
      }
      case 'set_default_category': {
        if (!state.settings.categories.some((c) => c.id === a.categoryId)) return null;
        state.settings.defaultCategoryId = a.categoryId;
        persistSettings();
        return `Standard-Kategorie: ${categoryName(a.categoryId)}`;
      }
      case 'set_rule': {
        if (!a.productName || !a.split) return null;
        const catId = state.settings.categories.some((c) => c.id === a.categoryId)
          ? a.categoryId : state.settings.defaultCategoryId;
        const split = normalizeSplit(a.split, pids);
        const key = normalizeKey(a.productName);
        const splitKey = splitKeyOf(split, pids);
        const idx = state.rules.findIndex((r) => r.key === key);
        // Explizite Nutzer-Anweisung dominiert die bisherige Statistik: der
        // gewünschte Split bekommt mehr Gewicht als alle Beobachtungen zusammen.
        const weight = (idx >= 0 ? state.rules[idx].count || 0 : 0) + 1;
        const rule = {
          key,
          name: a.productName,
          categoryStats: { [catId]: weight },
          splitStats: { [splitKey]: weight },
          count: weight,
          updatedAt: Date.now(),
        };
        if (idx >= 0) state.rules[idx] = rule; else state.rules.push(rule);
        persistRules();
        const parts = pids.filter((pid) => split[pid] > 0).map((pid) => `${personName(pid)} ${split[pid]}%`).join(' / ');
        return `Regel: ${a.productName} → ${categoryName(catId)}, ${parts}`;
      }
      case 'remove_rule': {
        const key = normalizeKey(a.productName || '');
        const before = state.rules.length;
        state.rules = state.rules.filter((r) => r.key !== key);
        if (state.rules.length === before) return null;
        persistRules();
        return `Regel für „${a.productName}“ entfernt`;
      }
      default: return null;
    }
  } catch (e) {
    log('error', 'action failed', { type: a?.type, message: e?.message });
    return null;
  }
}

// Spracheingabe (Web Speech API, de-DE). Auf iOS-Safari ab 14.5 verfügbar.
let recognition = null;
function toggleVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { toast('Spracheingabe wird von diesem Browser nicht unterstützt', 'warn'); return; }
  if (state.listening) { recognition?.stop(); return; }
  recognition = new SR();
  recognition.lang = 'de-DE';
  recognition.interimResults = true;
  recognition.continuous = false;
  const base = state.chatInput;
  recognition.onresult = (ev) => {
    let text = '';
    for (const res of ev.results) text += res[0].transcript;
    state.chatInput = (base ? base + ' ' : '') + text;
  };
  recognition.onend = () => { state.listening = false; };
  recognition.onerror = (ev) => { state.listening = false; if (ev.error !== 'aborted') toast('Spracheingabe fehlgeschlagen', 'warn'); };
  state.listening = true;
  recognition.start();
}

// ── Einstellungen: Personen / Kategorien / Regeln / Daten ────────────────────
function addCategory() {
  const name = state.newCategoryName.trim();
  if (!name) return;
  const id = name.toLowerCase().replace(/[^a-zäöüß]/g, '').slice(0, 24) || newId('cat');
  if (state.settings.categories.some((c) => c.id === id)) { toast('Kategorie existiert schon', 'warn'); return; }
  state.settings.categories.push({ id, name, icon: 'cart' });
  state.newCategoryName = '';
  persistSettings();
  toast(`Kategorie „${name}“ angelegt`);
}

function removeCategory(c) {
  if (c.id === state.settings.depositCategoryId) { toast('Die Pfand-Kategorie kann nicht gelöscht werden', 'warn'); return; }
  if (state.settings.categories.length <= 1) return;
  confirmAction(`Kategorie „${c.name}“ löschen? Bestehende Positionen fallen auf „${categoryName(state.settings.defaultCategoryId)}“ zurück.`, () => {
    state.settings.categories = state.settings.categories.filter((x) => x.id !== c.id);
    if (state.settings.defaultCategoryId === c.id) state.settings.defaultCategoryId = state.settings.categories[0].id;
    persistSettings();
  });
}

function deleteRule(rule) {
  state.rules = state.rules.filter((r) => r.key !== rule.key);
  persistRules();
}

async function exportBackup() {
  const attachments = await getAllAttachments();
  const data = collectExportData(
    JSON.parse(JSON.stringify(state.settings)),
    JSON.parse(JSON.stringify(state.receipts)),
    JSON.parse(JSON.stringify(state.rules)),
    JSON.parse(JSON.stringify(state.credit)),
    attachments,
  );
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `grocery-share-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`Sicherung heruntergeladen — inkl. ${attachments.length} Original-Datei(en) und API-Key!`);
}

async function importBackup(ev) {
  const file = ev.target.files?.[0];
  ev.target.value = '';
  if (!file) return;
  try {
    const data = parseImportData(await file.text());
    confirmAction(`Sicherung mit ${data.receipts.length} Bons, ${data.rules.length} Regeln und ${data.attachments.length} Original-Datei(en) einspielen? Die aktuellen Daten werden ersetzt.`, async () => {
      applyImport(data);
      await replaceAllAttachments(data.attachments);
      state.settings = data.settings;
      state.receipts = data.receipts;
      state.rules = data.rules;
      state.credit = data.credit;
      applyTheme();
      toast('Sicherung eingespielt');
    });
  } catch (e) {
    toast(e.message, 'warn');
  }
}

function wipeAll() {
  confirmAction('Wirklich ALLE Bons, Original-Dateien, Regeln und Einstellungen löschen?', async () => {
    localStorage.removeItem('gs_settings');
    localStorage.removeItem('gs_receipts');
    localStorage.removeItem('gs_rules');
    localStorage.removeItem('gs_chat');
    localStorage.removeItem('gs_credit');
    localStorage.removeItem('gs_models');
    await clearAttachments();
    location.reload();
  });
}

// ── Original-Ansicht (gespeicherte Bon-Fotos/PDFs) ───────────────────────────
async function openOriginals(r) {
  const items = await getAttachments(r.id);
  if (!items.length) {
    toast('Zu diesem Bon sind keine Original-Dateien gespeichert (manuell angelegt oder vor v0.9 analysiert)', 'warn');
    return;
  }
  state.viewer = { items };
}

// PDFs im neuen Tab öffnen (data-URLs blockieren manche Browser → Blob-URL).
function openPdf(item) {
  const bytes = Uint8Array.from(atob(item.base64), (c) => c.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  window.open(url, '_blank');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

function exportDebugLog() {
  const blob = new Blob([exportLogText(BUILD)], { type: 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'grocery-share-diagnose.txt';
  a.click();
  URL.revokeObjectURL(a.href);
}

// ── Update-Mechanismus (wie coop-number-sums, vereinfacht) ───────────────────
let swRegistration = null;
async function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  try {
    swRegistration = await navigator.serviceWorker.register('./sw.js');
    swRegistration.addEventListener('updatefound', () => {
      const worker = swRegistration.installing;
      worker?.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          state.updateReady = true;
        }
      });
    });
    log('sw', 'registered');
  } catch (e) {
    log('sw', 'register failed', { message: e?.message });
  }
}

async function checkForUpdate() {
  if (!swRegistration) return toast('Kein Service Worker aktiv', 'warn');
  await swRegistration.update();
  if (swRegistration.waiting) state.updateReady = true;
  else toast('App ist aktuell ✓');
}

function restartForUpdate() {
  const waiting = swRegistration?.waiting;
  if (!waiting) return location.reload();
  waiting.postMessage('SKIP_WAITING');
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
}

// „Was ist neu"-Hinweis nach Updates.
const seenKey = 'gs_seen_version';
function maybeShowWhatsNew() {
  const seen = localStorage.getItem(seenKey);
  if (seen && seen !== BUILD) state.whatsNewOpen = true;
  localStorage.setItem(seenKey, BUILD);
}

// ── Bon-Zeile (Startseite, Verlauf, Monat) ───────────────────────────────────
// Feste Spalten, immer zweizeilig, nie umbrechend: Name / Datum · Positionen
// (bei Entwürfen „Entwurf") | Zahler-Chip | fest breit Betrag / KI-Kosten (Platzhalter, wenn
// keine) — alle Pillen gleich hoch, die Werte stehen bündig untereinander.
// Mit drag=true bekommt die Zeile links einen Griff zum Umsortieren.
function receiptRow(src, drag) {
  return `
        <div v-for="r in ${src}" :key="r.id" class="receipt-row card"
             :class="[r.booked ? 'booked' : 'unbooked', { dragging: state.dragId === r.id }]" :data-id="r.id">
          ${drag ? `<span class="rr-grip" title="Ziehen zum Umsortieren" aria-label="Ziehen zum Umsortieren"
                @pointerdown="startDrag($event, r)" v-html="ic('grip', 18)"></span>` : ''}
          <button class="rr-open" @click="openReceipt(r)">
            <div class="rr-main">
              <div class="rr-store"><span class="rr-name">{{ r.store || 'Ohne Namen' }}</span></div>
              <div class="rr-date">{{ formatDateShort(r.date) }} · <span v-if="r.status === 'draft'" class="rr-draft">Entwurf</span><template v-else>{{ r.items.length }} Pos.</template></div>
            </div>
            <span class="chip chip-payer rr-payer" :title="'Bezahlt von ' + payerName(r)"><span v-html="ic('wallet', 12)"></span>{{ payerName(r) }}</span>
            <div class="rr-side">
              <div class="rr-total">{{ fmt(r.totalCents || summaryFor(r).grandTotal) }}</div>
              <div class="rr-api">{{ r.apiCost ? 'KI ' + apiCost(r.apiCost.usd) : ' ' }}</div>
            </div>
          </button>
          <button class="rr-book" :class="{ on: r.booked }" @click="toggleBooked(r)"
                  :title="bookedLabel(r)" :aria-label="bookedLabel(r)" v-html="ic('check', 15)"></button>
        </div>`;
}

// ── Verlauf per Drag & Drop umsortieren ─────────────────────────────────────
// Pointer-Events statt HTML5-DnD (das kann iOS-Safari per Touch nicht). Der Griff
// fängt den Pointer; beim Bewegen wird live umsortiert (Ziel = Anzahl der übrigen
// Zeilen, deren Mitte über dem Finger liegt), am Rand scrollt die Seite mit.
// Generisches Umsortieren per Griff: `rowSel` sind die Zeilen im nächsten
// `listSel`-Container (jede mit data-id), get/set lesen/schreiben die Liste.
function dragReorder(e, id, { listSel, rowSel, get, set, done }) {
  e.preventDefault();
  const grip = e.currentTarget;
  grip.setPointerCapture?.(e.pointerId);
  state.dragId = id;
  const list = grip.closest(listSel);
  const onMove = (ev) => {
    const y = ev.clientY;
    if (y < 70) window.scrollBy(0, -14);
    else if (y > window.innerHeight - 70) window.scrollBy(0, 14);
    const rows = [...list.querySelectorAll(rowSel)].filter((el) => el.dataset.id !== id);
    const to = rows.filter((el) => { const b = el.getBoundingClientRect(); return b.top + b.height / 2 < y; }).length;
    const cur = get();
    const next = moveById(cur, id, to);
    if (next !== cur) set(next);
  };
  const onUp = () => {
    grip.removeEventListener('pointermove', onMove);
    grip.removeEventListener('pointerup', onUp);
    grip.removeEventListener('pointercancel', onUp);
    state.dragId = null;
    done();
  };
  grip.addEventListener('pointermove', onMove);
  grip.addEventListener('pointerup', onUp);
  grip.addEventListener('pointercancel', onUp);
}

function startDrag(e, r) {
  dragReorder(e, r.id, {
    listSel: '.receipt-list', rowSel: '.receipt-row',
    get: () => state.receipts, set: (v) => { state.receipts = v; },
    done: () => { persistReceipts(); log('bon', 'order changed by drag'); },
  });
}

// Personen-Reihenfolge = Spaltenreihenfolge in allen Tabellen (und Reihenfolge
// der Chips im Review).
function startPersonDrag(e, p) {
  // Bons ohne gespeicherten Zahler zeigen die ERSTE Person als Zahler. Damit das
  // Umsortieren dort nicht still den Zahler wechselt, wird er vorher festgeschrieben.
  const firstBefore = state.settings.persons[0]?.id;
  dragReorder(e, p.id, {
    listSel: '.person-list', rowSel: '.person-row',
    get: () => state.settings.persons, set: (v) => { state.settings.persons = v; },
    done: () => {
      if (state.settings.persons[0]?.id !== firstBefore) {
        const all = state.settings.persons.map((x) => x.id);
        let pinned = 0;
        state.receipts.forEach((r) => { if (!all.includes(r.paidBy)) { r.paidBy = firstBefore; pinned++; } });
        if (pinned) persistReceipts();
      }
      persistSettings();
      log('app', 'person order changed');
    },
  });
}

// ── App ───────────────────────────────────────────────────────────────────────
const app = createApp({
  setup() {
    const receipt = computed(currentReceipt);
    const summary = computed(() => (receipt.value ? summaryFor(receipt.value) : null));
    // Netto/Steuer/Brutto des offenen Bons — nur bei Netto-Bons befüllt
    const vat = computed(() => (receipt.value ? vatTotals(receipt.value, state.settings) : null));
    // Brutto je Position, je Steuersatz auf die Netto-Summe gerundet (wie der Bon)
    const itemGross = computed(() => (receipt.value ? itemGrossCents(receipt.value, state.settings) : []));
    const month = computed(() => monthFor(state.monthKey));
    // Startseite: nach Einkaufsdatum; offene Bons jenseits der sichtbaren 5 melden
    // Startseite = die ersten Bons DERSELBEN Liste wie der Verlauf — manuelles
    // Verschieben dort wirkt also auch hier; neue Bons sortieren sich per
    // Datum + Uhrzeit ein (placeByPurchase).
    const recentReceipts = computed(() => state.receipts.slice(0, HOME_RECEIPTS));
    const hiddenOpenInfo = computed(() => hiddenOpen(state.receipts, HOME_RECEIPTS));
    const monthReceipts = computed(() => receiptsOfMonth(state.monthKey));
    // Wer im Monat wie viel ausgelegt hat — nur die abgeschlossenen Bons, damit
    // es zur Tabelle darüber passt. Reine Information, keine Verrechnung.
    const monthPaid = computed(() => paidRows(monthReceipts.value.filter((r) => r.status === 'final')));
    const totalsDiff = computed(() => {
      const r = receipt.value;
      if (!r || !r.totalCents) return 0;
      return itemsTotal(r, state.settings) - r.totalCents;
    });
    const reviewCount = computed(() => receipt.value?.items.filter((i) => i.needsReview).length || 0);
    const sortedRules = computed(() => [...state.rules].sort((a, b) => b.updatedAt - a.updatedAt));
    const creditLeft = computed(() => remainingCreditUsd(state.credit));
    // Ø-Kosten kalibriert, damit die Bon-Schätzung zum korrigierten Guthaben passt
    const bonsLeft = computed(() => estimateReceiptsLeft(
      creditLeft.value, calibratedUsd(avgAnalysisCostUsd(state.receipts), state.credit)));
    // Alle angezeigten KI-Kosten laufen hierdurch: roher Listenpreis × Kalibrierung
    const apiCost = (rawUsd) => formatCost(calibratedUsd(rawUsd, state.credit));

    return {
      state,
      models: CLAUDE_MODELS,
      receipt, summary, month, recentReceipts, hiddenOpenInfo, monthReceipts, monthPaid, totalsDiff, reviewCount, sortedRules,
      creditLeft, bonsLeft, apiCost,
      ic: (name, size) => icon(name, { size }),
      fmt, personName, categoryName, formatDate, formatDateShort, itemLabel, monthLabel, formatCost, formatUsd, totalApiCostUsd,
      costFactor: () => costFactor(state.credit),
      setCreditAnchor, correctCredit, resetCostFactor,
      personIds,
      go: (screen) => {
        if (state.screen === 'review' && screen !== 'review') closeReviewIfUnchanged();
        state.screen = screen;
        if (screen === 'chat') queueMicrotask(scrollChat);
      },
      addManualReceipt, onFilePicked, confirmAnalyze, openReceipt, deleteReceipt, startDrag, startPersonDrag, onDateInput,
      openOriginals, openPdf,
      addItem, removeItem, onPriceInput, onNameInput, onTotalInput, setQuickSplit, splitMode, splitLabel,
      applySplitEditor, editorResult, onSplitSlider, toggleLock, setKind, pickCategory, hasBadges, DEPOSIT_PICK, finalizeReceipt, reopenReceipt, discardChanges,
      addPerson, removePerson, setPersonMode, personMode, toggleParticipant,
      toggleNetPrices, setVatRate, vatOptions, grossCents, vat, itemGross,
      availableModels, refreshModels, modelForecast, modelForecastLabel,
      HOME_RECEIPTS,
      activePids, activePersons, sharePids,
      summaryFor, copySummary, summaryToTSV, shiftMonth,
      toggleBooked, bookedLabel, unbookedCount,
      payerOf, payerName, setPayer,
      sendChat, toggleVoice,
      persistSettings, persistReceipts, applyTheme,
      addCategory, removeCategory, deleteRule,
      exportBackup, importBackup, wipeAll, exportDebugLog,
      checkForUpdate, restartForUpdate,
      confirmYes: () => { const d = state.confirmDialog; state.confirmDialog = null; d?.onYes?.(); },
      ruleLabel: (r) => ruleDistributionLabel(r, state.settings.persons),
      ruleCatName: (r) => categoryName(predictRule(r, personIds())?.categoryId),
      // (splitPreview des alten Zwei-Personen-Editors ist durch editorResult ersetzt)
      // Artikelnamen in der Auswertung nur für Sammel-Kategorien (Sonstiges).
      showNames: (row) => {
        const c = state.settings.categories.find((x) => x.id === row.categoryId);
        return !!(c?.listItems || row.categoryId === 'sonstiges') && row.itemList.length > 0;
      },
      kindLabel: (k) => (k === 'deposit' ? 'Pfand' : k === 'deposit_return' ? 'Leergut' : ''),
    };
  },
  template: `
  <div class="app">
    <!-- ═══ Kopfzeile ═══ -->
    <header class="topbar" v-if="state.screen !== 'home'">
      <button class="iconbtn" @click="go(state.screen === 'summary' || state.screen === 'review' ? 'home' : 'home')" v-html="ic('back')" aria-label="Zurück"></button>
      <div class="topbar-title">
        <template v-if="state.screen === 'review'">Bon prüfen</template>
        <template v-else-if="state.screen === 'summary'">Auswertung</template>
        <template v-else-if="state.screen === 'month'">Monatsübersicht</template>
        <template v-else-if="state.screen === 'history'">Alle Bons</template>
        <template v-else-if="state.screen === 'chat'">KI-Assistent</template>
        <template v-else-if="state.screen === 'settings'">Einstellungen</template>
      </div>
      <div style="width:40px"></div>
    </header>

    <!-- ═══ HOME ═══ -->
    <main v-if="state.screen === 'home'" class="screen home">
      <div class="home-head">
        <h1 class="app-title">Grocery Share</h1>
        <button class="iconbtn" @click="go('settings')" v-html="ic('settings')" aria-label="Einstellungen"></button>
      </div>

      <div class="upload-card card">
        <label class="btn btn-primary btn-big upload-btn" :class="{ disabled: state.analyzing }">
          <span v-html="ic('camera')"></span>
          <span>{{ state.analyzing ? 'Analysiere Bon …' : 'Bon fotografieren / hochladen' }}</span>
          <input type="file" accept="image/*,application/pdf" multiple @change="onFilePicked" :disabled="state.analyzing" hidden>
        </label>
        <div v-if="state.analyzing" class="analyze-progress"><div class="bar"></div></div>
        <div class="upload-hint">JPG, PNG oder PDF — die KI liest alle Positionen aus und schlägt die Aufteilung vor. Langer Bon? Mehrere Fotos auswählen: sie werden zu EINEM Bon zusammengeführt.</div>
        <button class="btn btn-ghost" @click="addManualReceipt"><span v-html="ic('edit', 18)"></span> Bon manuell anlegen</button>
      </div>

      <button v-if="creditLeft !== null" class="credit-card card" :class="{ low: creditLeft < 1 }"
              @click="go('settings'); state.settingsOpen.ki = true">
        <span v-html="ic('wallet', 22)"></span>
        <span class="cc-main">Guthaben ≈ {{ formatUsd(creditLeft) }}</span>
        <span class="cc-est mut" v-if="bonsLeft !== null">reicht für ca. {{ bonsLeft.toLocaleString('de-DE') }} Bons</span>
        <span class="cc-est mut" v-else>Schätzung folgt nach der ersten Bon-Analyse</span>
      </button>

      <div class="home-actions">
        <button class="tile" @click="go('month')">
          <span v-html="ic('table', 26)"></span><span>Monats­übersicht</span>
        </button>
        <button class="tile" @click="go('chat')">
          <span v-html="ic('sparkle', 26)"></span><span>KI-Assistent</span>
        </button>
      </div>

      <button v-if="hiddenOpenInfo.drafts || hiddenOpenInfo.unbooked" class="ai-note warn hidden-open" @click="go('history')">
        <span v-html="ic('warn', 16)"></span>
        <span>Außerhalb der letzten {{ HOME_RECEIPTS }}:
          <template v-if="hiddenOpenInfo.drafts">{{ hiddenOpenInfo.drafts }} {{ hiddenOpenInfo.drafts === 1 ? 'Entwurf' : 'Entwürfe' }}</template><template v-if="hiddenOpenInfo.drafts && hiddenOpenInfo.unbooked"> · </template><template v-if="hiddenOpenInfo.unbooked">{{ hiddenOpenInfo.unbooked }} noch nicht eingetragen</template>
          — im Verlauf ansehen</span>
      </button>
      <h2 class="section-title" v-if="state.receipts.length">
        Letzte Bons
        <span v-if="unbookedCount(state.receipts)" class="section-note">{{ unbookedCount(state.receipts) }} noch einzutragen</span>
        <span v-else class="section-note ok">alle eingetragen</span>
      </h2>
      <div class="receipt-list">
${receiptRow('recentReceipts', false)}
      </div>
      <button v-if="state.receipts.length > HOME_RECEIPTS" class="btn btn-ghost wide" @click="go('history')">
        <span v-html="ic('receipt', 18)"></span> Ganzer Verlauf ({{ state.receipts.length }} Bons)
      </button>
      <div v-if="!state.receipts.length" class="empty-hint">Noch keine Bons. Fotografier den ersten! 🧾</div>

      <footer class="home-footer">
        <button class="version" @click="checkForUpdate">v{{ state.build }}</button>
      </footer>
    </main>

    <!-- ═══ VERLAUF (alle Bons) ═══ -->
    <main v-else-if="state.screen === 'history'" class="screen history">
      <div class="receipt-list">
${receiptRow('state.receipts', true)}
      </div>
      <div v-if="!state.receipts.length" class="empty-hint">Noch keine Bons. Fotografier den ersten! 🧾</div>
    </main>

    <!-- ═══ REVIEW (Bon prüfen) ═══ -->
    <main v-else-if="state.screen === 'review' && receipt" class="screen review">
      <div class="card review-meta">
        <!-- Raster 2×2: Geschäft | Datum / Uhrzeit | Bon-Gesamtbetrag — jedes Feld
             in eigener Zelle, damit native Datum-/Uhrzeit-Felder (iOS) sich nicht
             gegenseitig überdecken. -->
        <div class="meta-row">
          <label>Geschäft<input v-model="receipt.store" @change="persistReceipts" placeholder="z.B. REWE"></label>
          <label>Datum<input type="date" v-model="receipt.date" :class="{ 'input-warn': receipt.dateMissing }" @change="onDateInput"></label>
        </div>
        <div class="meta-row">
          <label>Uhrzeit<input type="time" v-model="receipt.time" @change="onDateInput"></label>
          <label>Bon-Gesamtbetrag
            <input inputmode="decimal" :value="receipt.totalCents ? (receipt.totalCents / 100).toFixed(2).replace('.', ',') : ''"
                   @change="onTotalInput(receipt, $event)" placeholder="0,00">
          </label>
        </div>
        <div class="meta-check" :class="{ ok: totalsDiff === 0 && receipt.totalCents, bad: totalsDiff !== 0 && receipt.totalCents }">
          <template v-if="!receipt.totalCents">Summe der Positionen: {{ fmt(summary.grandTotal) }}</template>
          <template v-else-if="totalsDiff === 0"><span v-html="ic('check', 16)"></span> Positionen stimmen mit dem Bon überein</template>
          <template v-else><span v-html="ic('warn', 16)"></span> Differenz {{ fmt(totalsDiff, { sign: true }) }} zu den Positionen</template>
        </div>
        <div class="who-row price-mode">
          <span class="who-label">Preise:</span>
          <button class="chip chip-btn" :class="{ active: !receipt.netPrices }" @click="receipt.netPrices && toggleNetPrices()">brutto</button>
          <button class="chip chip-btn" :class="{ active: receipt.netPrices }" @click="!receipt.netPrices && toggleNetPrices()">netto + MwSt.</button>
          <span v-if="receipt.netPrices && vat" class="mut vat-sum">
            Netto {{ fmt(vat.netCents) }} · MwSt. {{ fmt(vat.vatCents) }} · Brutto {{ fmt(vat.grossCents) }}
          </span>
        </div>
        <div class="who-row payer-row">
          <span class="who-label">Bezahlt:</span>
          <button v-for="p in state.settings.persons.filter((x) => !x.explicitOnly)" :key="p.id" class="chip chip-btn"
                  :class="{ active: payerOf(receipt) === p.id }" @click="setPayer(receipt, p.id)">{{ p.name }}</button>
        </div>
        <div v-if="state.settings.persons.filter((x) => !x.explicitOnly).length > 2" class="who-row guest-row">
          <span class="who-label">Dabei:</span>
          <button v-for="p in state.settings.persons.filter((x) => !x.explicitOnly)" :key="p.id" class="chip chip-btn"
                  :class="{ active: activePids().includes(p.id), fixed: !p.optional }"
                  @click="toggleParticipant(p.id)">
            <span v-if="!activePids().includes(p.id)">+ </span>{{ p.name }}
          </button>
        </div>
        <button v-if="receipt.attachmentCount" class="btn btn-ghost" @click="openOriginals(receipt)">
          <span v-html="ic('receipt', 18)"></span> Original ansehen ({{ receipt.attachmentCount }})
        </button>
        <div v-if="receipt.notes" class="ai-note"><span v-html="ic('info', 16)"></span> {{ receipt.notes }}</div>
        <div v-if="receipt.dateMissing" class="ai-note warn date-missing"><span v-html="ic('warn', 16)"></span> Kaufdatum auf dem Bon nicht erkennbar — heutiges Datum eingetragen. Bitte prüfen.</div>
        <div v-if="reviewCount" class="ai-note warn"><span v-html="ic('warn', 16)"></span> {{ reviewCount }} Position(en) ohne klare Zuordnung — bitte unten prüfen.</div>
      </div>

      <div class="item-list">
        <div v-for="(item, idx) in receipt.items" :key="item.id" class="card item-card" :class="{ review: item.needsReview, deposit: item.kind !== 'normal' }">
          <div class="item-top">
            <textarea class="item-name" rows="1" v-autogrow v-model="item.name" placeholder="Artikel"
                      @keydown.enter.prevent @change="onNameInput(item)"></textarea>
            <input class="item-price" inputmode="decimal" v-model="item.priceInput" @change="onPriceInput(item)" placeholder="0,00">
            <button class="iconbtn tiny" @click="removeItem(item)" v-html="ic('trash', 16)" aria-label="Position löschen"></button>
          </div>
          <div class="item-controls">
            <!-- Pfand steckt mit in der Kategorie-Auswahl: eine Zeile weniger je
                 Position, und die Zuordnung liegt dort, wo man sie sucht. -->
            <select class="cat-select" :value="item.kind === 'normal' ? item.categoryId : DEPOSIT_PICK"
                    @change="pickCategory(item, $event.target.value)">
              <option v-for="c in state.settings.categories" :key="c.id" :value="c.id">{{ c.name }}</option>
              <option :value="DEPOSIT_PICK">Pfand / Leergut</option>
            </select>
            <div class="split-btns" v-if="item.kind === 'normal'">
              <button v-for="pid in activePids()" :key="pid" :class="{ active: splitMode(item) === pid }" @click="setQuickSplit(item, pid)">{{ personName(pid) }}</button>
              <button :class="{ active: splitMode(item) === 'shared' }" @click="setQuickSplit(item, 'shared')">{{ sharePids().length === 2 ? '50:50' : 'teilen' }}</button>
              <button :class="{ active: splitMode(item) === 'custom' }" @click="setQuickSplit(item, 'custom')">%</button>
            </div>
          </div>
          <div class="item-badges" v-if="hasBadges(item)">
            <span v-if="item.kind !== 'normal'" class="chip chip-accent">{{ kindLabel(item.kind) }} · gleichmäßig · {{ categoryName(state.settings.depositCategoryId) }}</span>
            <!-- Bei den Schnellwahl-Knöpfen sieht man die Aufteilung schon; nur die
                 freie Prozent-Verteilung braucht noch eine eigene Beschriftung. -->
            <span v-else-if="splitMode(item) === 'custom'" class="chip">{{ splitLabel(item) }}</span>
            <span v-if="item.discountCents" class="chip chip-good">−{{ fmt(item.discountCents) }} Rabatt</span>
            <template v-if="receipt.netPrices">
              <span class="chip" :class="item.vatRate ? 'chip-accent' : 'chip-warn'">
                <select class="vat-pick" :value="item.vatRate || 0" @change="setVatRate(item, $event.target.value)">
                  <option v-for="r in vatOptions(item)" :key="r" :value="r">{{ r }} %</option>
                </select>
                MwSt.
              </span>
              <span class="chip chip-good">netto {{ fmt(item.priceCents) }} → brutto {{ fmt(itemGross[idx] ?? grossCents(item.priceCents, item.vatRate)) }}</span>
            </template>
            <span v-if="item.fromRule" class="chip chip-good" title="Aus gelernter Regel">gelernt</span>
            <span v-if="item.needsReview" class="chip chip-warn">prüfen</span>
          </div>
          <div v-if="item.ruleInfo" class="rule-hint">
            <span v-html="ic('bulb', 14)"></span>
            Bisher {{ item.ruleInfo.label }}<template v-if="!item.ruleInfo.exact"> · erkannt als „{{ item.ruleInfo.matchedName }}“</template>
          </div>
        </div>
      </div>

      <button class="btn btn-ghost wide" @click="addItem"><span v-html="ic('plus', 18)"></span> Position hinzufügen</button>

      <div class="review-actions">
        <button class="btn btn-primary btn-big" @click="finalizeReceipt"><span v-html="ic('check', 20)"></span> {{ receipt.wasFinal ? 'Änderungen speichern' : 'Abschließen & auswerten' }}</button>
        <button class="btn btn-ghost" @click="discardChanges">Verwerfen</button>
        <!-- Bei neuen Entwürfen wäre Löschen == Verwerfen, daher nur bei ausgewerteten Bons -->
        <button v-if="receipt.wasFinal" class="btn btn-danger-ghost" @click="deleteReceipt(receipt)">Löschen</button>
      </div>
      <div class="save-hint"><span v-html="ic('info', 15)"></span> Speichern und Auswerten sind kostenlos — alles passiert lokal auf dem Gerät. Nur „Neu analysieren" ruft die KI auf.</div>
      <label class="btn btn-ghost wide reanalyze" :class="{ disabled: state.analyzing }">
        <span v-html="ic('refresh', 18)"></span> {{ state.analyzing ? 'Analysiere …' : 'Neu analysieren (KI, kostenpflichtig) …' }}
        <input type="file" accept="image/*,application/pdf" multiple hidden @change="onFilePicked($event, receipt.id)" :disabled="state.analyzing">
      </label>
    </main>

    <!-- ═══ SUMMARY (Auswertung eines Bons) ═══ -->
    <main v-else-if="state.screen === 'summary' && receipt" class="screen summary">
      <div class="card">
        <div class="sum-head">
          <div>
            <div class="sum-store">{{ receipt.store || 'Ohne Namen' }}</div>
            <div class="sum-date">{{ formatDate(receipt.date) }}<template v-if="receipt.time">, {{ receipt.time }} Uhr</template> · {{ receipt.items.length }} Positionen</div>
            <div class="sum-payer"><span v-html="ic('wallet', 14)"></span> Bezahlt von {{ payerName(receipt) }}</div>
            <div v-if="receipt.apiCost" class="sum-api">KI-Analyse: {{ apiCost(receipt.apiCost.usd) }} <span class="mut">({{ (receipt.apiCost.inputTokens + receipt.apiCost.outputTokens).toLocaleString('de-DE') }} Tokens)</span></div>
          </div>
          <div class="sum-total">{{ fmt(summary.grandTotal) }}</div>
        </div>
        <div class="table-scroll"><table class="sum-table">
          <thead><tr><th></th><th v-for="pid in summary.personIds" :key="pid">{{ personName(pid) }}</th></tr></thead>
          <tbody>
            <template v-for="row in summary.rows" :key="row.categoryId">
              <tr v-if="summary.personIds.some((pid) => row.single[pid] !== 0)">
                <td>{{ row.name }} einzeln</td>
                <td v-for="pid in summary.personIds" :key="pid" class="num">{{ fmt(row.single[pid]) }}</td>
              </tr>
              <tr v-if="row.sharedTotal !== 0">
                <td>{{ row.name }} teilen <span class="mut">({{ fmt(row.sharedTotal) }} gesamt)</span></td>
                <td v-for="pid in summary.personIds" :key="pid" class="num">{{ fmt(row.sharedPer[pid]) }}</td>
              </tr>
              <tr class="cat-total">
                <td>{{ row.name }} gesamt<ul v-if="showNames(row)" class="cat-items"><li v-for="(e, i) in row.itemList" :key="i"><span class="ci-name">{{ itemLabel(e) }}</span><span class="ci-price">{{ fmt(e.cents) }}</span></li></ul></td>
                <td v-for="pid in summary.personIds" :key="pid" class="num">{{ fmt(row.single[pid] + row.sharedPer[pid]) }}</td>
              </tr>
            </template>
          </tbody>
          <tfoot><tr><td>Gesamt pro Person</td><td v-for="pid in summary.personIds" :key="pid" class="num strong">{{ fmt(summary.personTotals[pid]) }}</td></tr></tfoot>
        </table></div>
        <div class="sum-actions">
          <button class="btn btn-ghost" @click="copySummary(summary, (receipt.store || 'Bon') + ' ' + formatDate(receipt.date))"><span v-html="ic('copy', 18)"></span> Tabelle kopieren</button>
          <button class="btn btn-ghost" @click="reopenReceipt"><span v-html="ic('edit', 18)"></span> Bearbeiten</button>
          <button v-if="receipt.attachmentCount" class="btn btn-ghost" @click="openOriginals(receipt)"><span v-html="ic('receipt', 18)"></span> Original ({{ receipt.attachmentCount }})</button>
          <button class="btn btn-ghost book-btn" :class="{ on: receipt.booked }" @click="toggleBooked(receipt)">
            <span v-html="ic('check', 18)"></span> {{ receipt.booked ? 'Eingetragen' : 'Eingetragen?' }}
          </button>
        </div>
      </div>
      <button class="btn btn-primary wide" @click="go('home')">Fertig</button>
    </main>

    <!-- ═══ MONAT ═══ -->
    <main v-else-if="state.screen === 'month'" class="screen month">
      <div class="month-nav">
        <button class="iconbtn" @click="shiftMonth(-1)" v-html="ic('back')" aria-label="Voriger Monat"></button>
        <div class="month-label">{{ monthLabel(state.monthKey) }}</div>
        <button class="iconbtn" @click="shiftMonth(1)" v-html="ic('next')" aria-label="Nächster Monat"></button>
      </div>

      <div class="card" v-if="month.receiptCount">
        <div class="sum-head">
          <div>
            <div class="sum-store">{{ month.receiptCount }} abgeschlossene Bons</div>
            <div v-if="totalApiCostUsd(monthReceipts) > 0" class="sum-api">KI-Kosten im Monat: {{ apiCost(totalApiCostUsd(monthReceipts)) }}</div>
          </div>
          <div class="sum-total">{{ fmt(month.grandTotal) }}</div>
        </div>
        <div class="table-scroll"><table class="sum-table">
          <thead><tr><th></th><th v-for="pid in month.personIds" :key="pid">{{ personName(pid) }}</th></tr></thead>
          <tbody>
            <template v-for="row in month.rows" :key="row.categoryId">
              <tr v-if="month.personIds.some((pid) => row.single[pid] !== 0)">
                <td>{{ row.name }} einzeln</td>
                <td v-for="pid in month.personIds" :key="pid" class="num">{{ fmt(row.single[pid]) }}</td>
              </tr>
              <tr v-if="row.sharedTotal !== 0">
                <td>{{ row.name }} teilen <span class="mut">({{ fmt(row.sharedTotal) }} gesamt)</span></td>
                <td v-for="pid in month.personIds" :key="pid" class="num">{{ fmt(row.sharedPer[pid]) }}</td>
              </tr>
              <tr class="cat-total">
                <td>{{ row.name }} gesamt<ul v-if="showNames(row)" class="cat-items"><li v-for="(e, i) in row.itemList" :key="i"><span class="ci-name">{{ itemLabel(e) }}</span><span class="ci-price">{{ fmt(e.cents) }}</span></li></ul></td>
                <td v-for="pid in month.personIds" :key="pid" class="num">{{ fmt(row.single[pid] + row.sharedPer[pid]) }}</td>
              </tr>
            </template>
          </tbody>
          <tfoot><tr><td>Gesamt pro Person</td><td v-for="pid in month.personIds" :key="pid" class="num strong">{{ fmt(month.personTotals[pid]) }}</td></tr></tfoot>
        </table></div>
        <div v-if="monthPaid.length" class="paid-row">
          <span v-html="ic('wallet', 14)"></span>
          <span>Ausgelegt:</span>
          <span v-for="p in monthPaid" :key="p.pid" class="paid-one">{{ p.name }} <strong>{{ fmt(p.cents) }}</strong></span>
        </div>
        <div class="sum-actions">
          <button class="btn btn-ghost" @click="copySummary(month, 'Monat ' + monthLabel(state.monthKey))"><span v-html="ic('copy', 18)"></span> Tabelle kopieren</button>
        </div>
      </div>
      <div v-else class="empty-hint">Keine abgeschlossenen Bons in diesem Monat.</div>

      <h2 class="section-title" v-if="monthReceipts.length">Bons im {{ monthLabel(state.monthKey) }}</h2>
      <div class="receipt-list">
${receiptRow('monthReceipts', false)}
      </div>
    </main>

    <!-- ═══ CHAT ═══ -->
    <main v-else-if="state.screen === 'chat'" class="screen chat">
      <div class="chat-log">
        <div class="chat-intro card" v-if="!state.chat.length">
          <span v-html="ic('sparkle', 28)"></span>
          <p>Ich bin dein Assistent und kann die App live umkonfigurieren. Sag mir z.B.:</p>
          <ul>
            <li>„Milka-Schokolade gehört ab jetzt immer Tara."</li>
            <li>„Leg eine Kategorie Tierbedarf an."</li>
            <li>„Kaffee teilen wir ab jetzt 70/30, Tom zahlt mehr."</li>
            <li>„Warum wird Pfand 50:50 geteilt?"</li>
          </ul>
        </div>
        <div v-for="(m, i) in state.chat" :key="i" class="chat-msg" :class="m.role">
          <div class="bubble">{{ m.text }}</div>
          <div v-if="m.actions && m.actions.length" class="action-chips">
            <span v-for="(a, j) in m.actions" :key="j" class="chip chip-good">{{ a }}</span>
          </div>
        </div>
        <div v-if="state.chatBusy" class="chat-msg assistant"><div class="bubble typing"><span></span><span></span><span></span></div></div>
      </div>
      <div class="chat-inputbar">
        <button class="iconbtn" :class="{ rec: state.listening }" @click="toggleVoice" v-html="ic('mic')" aria-label="Spracheingabe"></button>
        <input v-model="state.chatInput" @keyup.enter="sendChat" placeholder="Nachricht oder Wunsch …" :disabled="state.chatBusy">
        <button class="iconbtn accent" @click="sendChat" :disabled="state.chatBusy || !state.chatInput.trim()" v-html="ic('send')" aria-label="Senden"></button>
      </div>
      <div class="chat-cost-hint">Jede Nachricht ruft die Claude-API auf und verbraucht etwas Guthaben (deutlich weniger als eine Bon-Analyse).</div>
    </main>

    <!-- ═══ EINSTELLUNGEN ═══ -->
    <main v-else-if="state.screen === 'settings'" class="screen settings">
      <div class="card acc" :class="{ open: state.settingsOpen.ki }">
        <button class="acc-head" @click="state.settingsOpen.ki = !state.settingsOpen.ki"><span v-html="ic('key', 20)"></span> Claude-KI<span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.ki">
          <label>API-Key
            <input type="password" v-model="state.settings.apiKey" @change="persistSettings" placeholder="sk-ant-…" autocomplete="off">
          </label>
          <div class="hint">Der Key wird nur lokal auf diesem Gerät gespeichert und direkt an api.anthropic.com geschickt. Erstellen unter console.anthropic.com → API Keys.</div>
          <div class="model-block">
            <div class="credit-head">Modell
              <button class="linkbtn" @click="refreshModels({ force: true })" :disabled="state.modelsLoading">
                {{ state.modelsLoading ? 'lädt …' : 'Liste aktualisieren' }}
              </button>
            </div>
            <label v-for="m in availableModels()" :key="m.id" class="model-opt" :class="{ active: state.settings.model === m.id }">
              <input type="radio" name="model" :value="m.id" v-model="state.settings.model" @change="persistSettings">
              <span class="mo-main">
                <span class="mo-name">{{ m.name }}<span v-if="m.deprecated" class="chip chip-warn mo-old">veraltet</span></span>
                <span class="mo-sub">{{ modelForecastLabel(m) }}</span>
              </span>
              <span class="mo-cost">{{ modelForecast(m) ? formatCost(modelForecast(m).usd) : '–' }}</span>
            </label>
            <div class="hint">Die Liste kommt direkt von der Claude-API — neue Modelle erscheinen hier ohne App-Update (Abruf ist kostenlos, einmal täglich automatisch). Rechts steht, was ein Bon mit diesem Modell ungefähr kostet: gerechnet aus den Token-Verbräuchen deiner bisherigen Analysen. Preise liefert die API nicht mit; für brandneue Modelle wird über die Modell-Reihe geschätzt und das dazugesagt.</div>
          </div>
          <div class="credit-block">
            <div class="credit-head">Guthaben-Tracking</div>
            <div v-if="creditLeft !== null" class="credit-status">
              Aktuell geschätzt: <b>{{ formatUsd(creditLeft) }}</b>
              <span class="mut"> (seit dem Setzen {{ formatUsd(state.credit.spentUsd * costFactor()) }} verbraucht)</span>
              <div v-if="costFactor() !== 1" class="mut">
                Nachgerechnet mit Faktor {{ costFactor().toLocaleString('de-DE', { maximumFractionDigits: 2 }) }} — alle Bon-Kosten sind entsprechend angepasst, auch künftige.
                <button class="linkbtn" @click="resetCostFactor">zurücksetzen</button>
              </div>
            </div>
            <div class="credit-case">
              <div class="credit-head"><span v-html="ic('plus', 16)"></span> Aufgeladen</div>
              <div class="cat-row">
                <input inputmode="decimal" v-model="state.creditInput" placeholder="Neuer Stand in $" @keyup.enter="setCreditAnchor">
                <button class="btn btn-ghost" @click="setCreditAnchor">Übernehmen</button>
              </div>
              <div class="hint">Zählt ab diesem Stand neu. Auch für den ersten Start.</div>
            </div>
            <div v-if="creditLeft !== null" class="credit-case">
              <div class="credit-head"><span v-html="ic('refresh', 16)"></span> Zahl stimmt nicht</div>
              <div class="cat-row">
                <input inputmode="decimal" v-model="state.creditCorrection" placeholder="Echter Stand in $" @keyup.enter="correctCredit">
                <button class="btn btn-ghost" @click="correctCredit">Korrigieren</button>
              </div>
              <div class="hint">Rechnet rückwärts nach: die Kosten aller bisherigen <b>und künftigen</b> Bons werden angepasst, die Verbrauchshistorie bleibt.</div>
            </div>
            <div class="hint">Stand aus console.anthropic.com ▸ Billing — die API gibt das Guthaben nicht her.</div>
          </div>
        </div>
      </div>

      <div class="card acc" :class="{ open: state.settingsOpen.personen }">
        <button class="acc-head" @click="state.settingsOpen.personen = !state.settingsOpen.personen"><span v-html="ic('users', 20)"></span> Personen<span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.personen">
          <div class="person-list">
          <div v-for="p in state.settings.persons" :key="p.id" class="cat-row person-row" :data-id="p.id"
               :class="{ dragging: state.dragId === p.id }">
            <span class="rr-grip" title="Ziehen zum Umsortieren" aria-label="Ziehen zum Umsortieren"
                  @pointerdown="startPersonDrag($event, p)" v-html="ic('grip', 18)"></span>
            <input v-model="p.name" @change="persistSettings">
            <select class="who-mode" :value="personMode(p)" @change="setPersonMode(p, $event.target.value); $event.target.value = personMode(p)">
              <option value="fixed">immer dabei</option>
              <option value="guest">Gast</option>
              <option value="explicit">nur gezielt</option>
            </select>
            <button class="iconbtn small" @click="removePerson(p)" v-html="ic('trash', 16)" :disabled="state.settings.persons.length <= 2" aria-label="Person entfernen"></button>
          </div>
          </div>
          <div class="cat-row">
            <input v-model="state.newPersonName" placeholder="Neue Person …" @keyup.enter="addPerson">
            <button class="iconbtn small accent" @click="addPerson" v-html="ic('plus', 18)" aria-label="Person hinzufügen"></button>
          </div>
          <div class="hint"><b>nur gezielt</b> (z.B. ein Haustier): an jedem Bon wählbar („nur Loki" oder per %), zählt aber NIE beim Teilen, bei Pfand/Leergut oder Gesamtrabatten mit und kann nicht bezahlen. In der Auswertung erscheint die Spalte nur, wenn sie wirklich etwas bekommen hat.</div>
          <div class="hint"><b>Gast vs. immer:</b> „immer" heißt, die Person ist bei jedem neuen Bon von Anfang an dabei. Ein <b>Gast</b> taucht nirgends auf, bis du ihn an einem Bon über „Dabei:" dazuschaltest. Über „Dabei:" lässt sich an jedem Bon — auch an älteren — jede Person zu- oder abwählen. Die Reihenfolge hier (Griff links) ist die Spaltenreihenfolge in allen Tabellen — so bläht eine selten beteiligte Person die Abrechnung nicht mit leeren Spalten auf. In der Monatsübersicht erscheint ein Gast nur in den Monaten, in denen er wirklich dabei war.</div>
          <div class="hint">„teilen" heißt immer: exakt gleichmäßig auf ALLE am Bon Beteiligten. Pfand und Leergut werden ebenfalls auf alle gleichmäßig verteilt. Über den %-Knopf an jeder Position lässt sich jede Person einzeln prozentual beteiligen.</div>
        </div>
      </div>

      <div class="card acc" :class="{ open: state.settingsOpen.kategorien }">
        <button class="acc-head" @click="state.settingsOpen.kategorien = !state.settingsOpen.kategorien"><span v-html="ic('cart', 20)"></span> Kategorien<span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.kategorien">
          <div v-for="c in state.settings.categories" :key="c.id" class="cat-row">
            <input v-model="c.name" @change="persistSettings">
            <span v-if="c.id === state.settings.depositCategoryId" class="chip" title="Pfand landet hier">Pfand</span>
            <button class="iconbtn small" @click="removeCategory(c)" v-html="ic('trash', 16)" aria-label="Kategorie löschen"></button>
          </div>
          <div class="cat-row">
            <input v-model="state.newCategoryName" placeholder="Neue Kategorie …" @keyup.enter="addCategory">
            <button class="iconbtn small accent" @click="addCategory" v-html="ic('plus', 18)" aria-label="Kategorie hinzufügen"></button>
          </div>
          <div class="hint">Jede Kategorie bekommt in der Auswertung automatisch die Zeilen „einzeln" und „teilen".</div>
        </div>
      </div>

      <div class="card acc" :class="{ open: state.settingsOpen.regeln }">
        <button class="acc-head" @click="state.settingsOpen.regeln = !state.settingsOpen.regeln"><span v-html="ic('bulb', 20)"></span> Gelernte Regeln <span class="chip">{{ state.rules.length }}</span><span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.regeln">
          <label class="switch-row"><span>Mitlernen aktiv</span>
            <input type="checkbox" v-model="state.settings.learningEnabled" @change="persistSettings">
          </label>
          <div v-if="!state.rules.length" class="hint">Noch keine Regeln — sie entstehen beim Abschließen von Bons.</div>
          <div v-for="r in sortedRules.slice(0, 100)" :key="r.key" class="rule-row">
            <div class="rule-main">
              <div class="rule-name">{{ r.name }}</div>
              <div class="rule-detail">{{ ruleCatName(r) }} · {{ ruleLabel(r) }}</div>
            </div>
            <button class="iconbtn small" @click="deleteRule(r)" v-html="ic('trash', 16)" aria-label="Regel löschen"></button>
          </div>
        </div>
      </div>

      <div class="card acc" :class="{ open: state.settingsOpen.daten }">
        <button class="acc-head" @click="state.settingsOpen.daten = !state.settingsOpen.daten"><span v-html="ic('download', 20)"></span> Daten & Darstellung<span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.daten">
          <label class="switch-row"><span>Helles Design</span>
            <input type="checkbox" :checked="state.settings.theme === 'light'"
                   @change="state.settings.theme = $event.target.checked ? 'light' : 'dark'; persistSettings(); applyTheme()">
          </label>
          <div class="btn-row">
            <button class="btn btn-ghost" @click="exportBackup"><span v-html="ic('download', 18)"></span> Sicherung exportieren</button>
            <label class="btn btn-ghost"><span v-html="ic('upload', 18)"></span> Sicherung einspielen
              <input type="file" accept="application/json" @change="importBackup" hidden>
            </label>
          </div>
          <div class="btn-row">
            <button class="btn btn-ghost" @click="exportDebugLog">Diagnoseprotokoll exportieren</button>
            <button class="btn btn-danger-ghost" @click="wipeAll">Alles löschen</button>
          </div>
        </div>
      </div>

      <div class="card acc" :class="{ open: state.settingsOpen.info }">
        <button class="acc-head" @click="state.settingsOpen.info = !state.settingsOpen.info"><span v-html="ic('info', 20)"></span> Version & Changelog<span class="acc-arrow" v-html="ic('next', 16)"></span></button>
        <div class="acc-body" v-if="state.settingsOpen.info">
          <div class="btn-row">
            <button class="btn btn-ghost" @click="checkForUpdate"><span v-html="ic('refresh', 18)"></span> Auf Updates prüfen (v{{ state.build }})</button>
          </div>
          <div v-for="entry in state.changelog.slice(0, 8)" :key="entry.version" class="changelog-entry">
            <div class="cl-version">v{{ entry.version }} <span class="mut">{{ entry.date }}</span></div>
            <ul><li v-for="(ch, i) in entry.changes" :key="i">{{ ch }}</li></ul>
          </div>
        </div>
      </div>
    </main>

    <!-- ═══ Overlays ═══ -->
    <div v-if="state.viewer" class="modal-bg viewer-bg" @click.self="state.viewer = null">
      <div class="modal viewer-modal">
        <div class="viewer-head">
          <h3>Original-Bon</h3>
          <button class="iconbtn small" @click="state.viewer = null" v-html="ic('x', 18)" aria-label="Schließen"></button>
        </div>
        <div class="viewer-body">
          <template v-for="item in state.viewer.items" :key="item.id">
            <div class="viewer-page-label" v-if="state.viewer.items.length > 1">Aufnahme {{ item.page }}</div>
            <img v-if="item.mediaType !== 'application/pdf'" :src="'data:' + item.mediaType + ';base64,' + item.base64" alt="Bon-Foto">
            <button v-else class="btn btn-ghost wide" @click="openPdf(item)"><span v-html="ic('receipt', 18)"></span> PDF öffnen (Aufnahme {{ item.page }})</button>
          </template>
        </div>
      </div>
    </div>

    <div v-if="state.analyzeConfirm" class="modal-bg" @click.self="state.analyzeConfirm = null">
      <div class="modal">
        <h3>KI-Analyse starten?</h3>
        <p v-if="state.analyzeConfirm.pages > 1">{{ state.analyzeConfirm.pages }} Aufnahmen werden zu <b>einem Bon</b> zusammengeführt (Überlappungen an den Übergängen erkennt die KI und zählt sie nur einmal).</p>
        <p>Diese Aktion ruft die Claude-API auf und <b>verbraucht Guthaben</b>: {{ state.analyzeConfirm.estText }}.</p>
        <p v-if="state.analyzeConfirm.forReceiptId" class="reanalyze-warn"><b>Achtung:</b> Die Neu-Analyse ersetzt alle Positionen und Zuordnungen dieses Bons. Einzelne Korrekturen kannst du auch kostenlos direkt in den Positionen machen.</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" @click="state.analyzeConfirm = null">Abbrechen</button>
          <button class="btn btn-primary" @click="confirmAnalyze">Ja, analysieren</button>
        </div>
      </div>
    </div>

    <div v-if="state.splitEditor" class="modal-bg" @click.self="state.splitEditor = null">
      <div class="modal">
        <h3>Aufteilung in Prozent</h3>
        <div v-for="p in activePersons()" :key="p.id" class="split-slider-row" :class="{ locked: state.splitEditor.locked[p.id] }">
          <div class="ssr-head">
            <span>{{ p.name }}</span>
            <span class="ssr-right">
              <b>{{ state.splitEditor.pcts[p.id] }} %</b>
              <button class="iconbtn ssr-lock" :class="{ accent: state.splitEditor.locked[p.id] }" @click="toggleLock(p.id)"
                :title="state.splitEditor.locked[p.id] ? 'Wert entsperren' : 'Wert sperren'"
                v-html="ic(state.splitEditor.locked[p.id] ? 'lock' : 'lockOpen', 17)"></button>
            </span>
          </div>
          <input type="range" min="0" max="100" step="5" :value="state.splitEditor.pcts[p.id]" :disabled="state.splitEditor.locked[p.id]" @input="onSplitSlider(p.id, $event)">
        </div>
        <div class="split-preview">
          {{ activePersons().filter((p) => editorResult()[p.id] > 0).map((p) => p.name + ' ' + editorResult()[p.id] + ' %').join(' / ') }}
          <div class="hint" style="margin-top:4px">Offene Regler gleichen sich automatisch ab — zusammen immer 100 %. Das Schloss friert einen Wert ein; der letzte offene Regler nimmt den Rest.</div>
        </div>
        <div class="modal-actions">
          <button class="btn btn-ghost" @click="state.splitEditor = null">Abbrechen</button>
          <button class="btn btn-primary" @click="applySplitEditor">Übernehmen</button>
        </div>
      </div>
    </div>

    <div v-if="state.confirmDialog" class="modal-bg" @click.self="state.confirmDialog = null">
      <div class="modal">
        <p>{{ state.confirmDialog.text }}</p>
        <div class="modal-actions">
          <button class="btn btn-ghost" @click="state.confirmDialog = null">Abbrechen</button>
          <button class="btn btn-danger" @click="confirmYes">Ja</button>
        </div>
      </div>
    </div>

    <div v-if="state.whatsNewOpen" class="modal-bg" @click.self="state.whatsNewOpen = false">
      <div class="modal">
        <h3>Was ist neu in v{{ state.build }}</h3>
        <ul class="whatsnew-list"><li v-for="(ch, i) in (state.changelog[0]?.changes || [])" :key="i">{{ ch }}</li></ul>
        <div class="modal-actions"><button class="btn btn-primary" @click="state.whatsNewOpen = false">Alles klar</button></div>
      </div>
    </div>

    <div v-if="state.updateReady" class="update-banner">
      <span>Neue Version verfügbar.</span>
      <button class="btn btn-primary" @click="restartForUpdate">Neu starten</button>
    </div>

    <div v-if="state.toast" class="toast" :class="state.toast.kind">{{ state.toast.text }}</div>
  </div>
  `,
});

// Artikelnamen stehen in einem textarea, damit lange Namen umbrechen statt
// abgeschnitten zu werden — die Höhe folgt dem Inhalt.
function fitToContent(el) {
  el.style.height = 'auto';
  // scrollHeight enthält Inhalt + Padding, aber NICHT den Rahmen — bei
  // box-sizing: border-box fehlen sonst genau diese Pixel und die letzte Zeile
  // wird minimal angeschnitten.
  const cs = getComputedStyle(el);
  const border = parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth);
  el.style.height = `${el.scrollHeight + border}px`;
}
app.directive('autogrow', {
  mounted(el) {
    const refit = () => fitToContent(el);
    refit();
    // Beim Einhängen steht der Wert von v-model noch nicht zwingend im DOM und
    // die Schrift ist evtl. noch nicht geladen — nach dem ersten Layout nachmessen.
    requestAnimationFrame(refit);
    el.addEventListener('input', refit);
    // Ändert sich die Breite (Drehen, Tastatur), bricht der Text neu um.
    let lastWidth = el.clientWidth;
    el._autogrowRO = new ResizeObserver(() => {
      if (el.clientWidth === lastWidth) return; // Höhenänderung ist unsere eigene
      lastWidth = el.clientWidth;
      refit();
    });
    el._autogrowRO.observe(el);
  },
  updated(el) { fitToContent(el); },
  unmounted(el) { el._autogrowRO?.disconnect(); },
});

applyTheme();
app.mount('#app');
registerSW();
maybeShowWhatsNew();
pickUpSharedFiles();
acceptLaunchFiles();
refreshModels(); // still im Hintergrund, höchstens einmal täglich
log('app', `start v${BUILD}`);

// Splash ausblenden.
const splash = document.getElementById('splash');
if (splash) {
  splash.classList.add('fade-out');
  setTimeout(() => splash.remove(), 500);
}

// Debug-Hook für E2E-Tests (nur lokal).
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  window.__gs = {
    state,
    newDraft,
    pickUpSharedFiles,
    refreshModels,
    finalizeReceipt,
    reopenReceipt,
    buildDraftFromAnalysis,
    applyAssistantAction,
    attachments: { saveAttachments, getAttachments, getAllAttachments },
  };
}
