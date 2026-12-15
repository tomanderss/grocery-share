import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  toCents, formatCents, evenSplit, isEvenSplit, normalizeSplit, proportionalSplit, rebalanceSplit,
  splitAmount, effectiveItem, receiptSummary, itemsTotal, monthSummary, receiptMonth,
  receiptPersonIds, defaultParticipantIds, reassignSplits, splitEvenly, unbookedCount,
  payerId, paidTotals, moveReceipt, moveById, mergeItemList, shareIds, sortByPurchaseDate, hiddenOpen, purchaseKey, placeByPurchase,
  grossCents, vatTotals, VAT_RATES, itemGrossCents,
} from '../../js/receipt.js';

const SETTINGS = {
  persons: [{ id: 'p1', name: 'Tom' }, { id: 'p2', name: 'Tara' }],
  categories: [
    { id: 'einkaufen', name: 'Einkaufen' },
    { id: 'getraenke', name: 'Getränke' },
    { id: 'drogerie', name: 'Drogerie' },
    { id: 'sonstiges', name: 'Sonstiges' },
  ],
  depositCategoryId: 'einkaufen',
  defaultCategoryId: 'einkaufen',
};

const item = (over = {}) => ({
  id: 'i1', name: 'Test', qty: 1, priceCents: 100,
  categoryId: 'einkaufen', split: { p1: 50, p2: 50 }, kind: 'normal', ...over,
});

describe('Geld-Helfer', () => {
  test('toCents parst Euro-Zahlen und deutsche Komma-Strings', () => {
    assert.equal(toCents(1.29), 129);
    assert.equal(toCents('1,29'), 129);
    assert.equal(toCents('-0,25'), -25);
    assert.equal(toCents(''), 0);
    assert.equal(toCents('abc'), 0);
    assert.equal(toCents(35), 3500);
  });

  test('formatCents formatiert deutsch, mit Vorzeichen-Option', () => {
    assert.equal(formatCents(129), '1,29 €');
    assert.equal(formatCents(-25), '-0,25 €');
    assert.equal(formatCents(5), '0,05 €');
    assert.equal(formatCents(129, { sign: true }), '+1,29 €');
  });
});

describe('Splits', () => {
  test('evenSplit für zwei Personen ist 50/50', () => {
    assert.deepEqual(evenSplit(['p1', 'p2']), { p1: 50, p2: 50 });
  });

  test('isEvenSplit erkennt exakt gleichmäßige Aufteilung', () => {
    assert.equal(isEvenSplit({ p1: 50, p2: 50 }, ['p1', 'p2']), true);
    assert.equal(isEvenSplit({ p1: 70, p2: 30 }, ['p1', 'p2']), false);
    assert.equal(isEvenSplit({ p1: 100, p2: 0 }, ['p1', 'p2']), false);
    assert.equal(isEvenSplit(null, ['p1', 'p2']), false);
  });

  test('normalizeSplit füllt fehlende Personen und zwingt Summe 100', () => {
    // Fehlende Person bekommt den Rest — nicht die vorhandene aufgerundet
    assert.deepEqual(normalizeSplit({ p1: 70 }, ['p1', 'p2']), { p1: 70, p2: 30 });
    assert.deepEqual(normalizeSplit({ p1: 70, p2: 0 }, ['p1', 'p2']), { p1: 100, p2: 0 });
    assert.deepEqual(normalizeSplit({ p1: 60, p2: 60 }, ['p1', 'p2']), { p1: 40, p2: 60 });
    assert.deepEqual(normalizeSplit({}, ['p1', 'p2']), { p1: 50, p2: 50 });
    assert.deepEqual(normalizeSplit(null, ['p1', 'p2']), { p1: 50, p2: 50 });
  });

  test('splitAmount teilt auf den Cent genau auf', () => {
    assert.deepEqual(splitAmount(100, { p1: 50, p2: 50 }, ['p1', 'p2']), { p1: 50, p2: 50 });
    // 1,01 € 50/50 → Restcent geht deterministisch an die erste Person
    const odd = splitAmount(101, { p1: 50, p2: 50 }, ['p1', 'p2']);
    assert.equal(odd.p1 + odd.p2, 101);
    assert.deepEqual(odd, { p1: 51, p2: 50 });
    // 70/30
    assert.deepEqual(splitAmount(1000, { p1: 70, p2: 30 }, ['p1', 'p2']), { p1: 700, p2: 300 });
    // 100/0
    assert.deepEqual(splitAmount(999, { p1: 100, p2: 0 }, ['p1', 'p2']), { p1: 999, p2: 0 });
  });

  test('splitAmount bleibt bei negativen Beträgen (Pfand-Rückgabe) exakt', () => {
    assert.deepEqual(splitAmount(-2000, { p1: 50, p2: 50 }, ['p1', 'p2']), { p1: -1000, p2: -1000 });
    const odd = splitAmount(-101, { p1: 50, p2: 50 }, ['p1', 'p2']);
    assert.equal(odd.p1 + odd.p2, -101);
  });
});

describe('effectiveItem (Pfand-Zwangsregeln)', () => {
  test('Pfand-Kauf wird 50/50 in die Pfand-Kategorie gezwungen', () => {
    const e = effectiveItem(item({ kind: 'deposit', categoryId: 'getraenke', split: { p1: 100, p2: 0 }, priceCents: 25 }), SETTINGS);
    assert.equal(e.categoryId, 'einkaufen');
    assert.deepEqual(e.split, { p1: 50, p2: 50 });
    assert.equal(e.priceCents, 25);
  });

  test('Pfand-Rückgabe wird negativ gezwungen und 50/50 geteilt', () => {
    const e = effectiveItem(item({ kind: 'deposit_return', priceCents: 2000 }), SETTINGS);
    assert.equal(e.priceCents, -2000);
    assert.deepEqual(e.split, { p1: 50, p2: 50 });
    assert.equal(e.categoryId, 'einkaufen');
  });

  test('normale Positionen behalten Kategorie und Split', () => {
    const e = effectiveItem(item({ categoryId: 'drogerie', split: { p1: 70, p2: 30 } }), SETTINGS);
    assert.equal(e.categoryId, 'drogerie');
    assert.deepEqual(e.split, { p1: 70, p2: 30 });
  });
});

describe('receiptSummary — das Beispiel aus der Spezifikation', () => {
  test('35 € geteilt → 17,50 € pro Person in der teilen-Zeile', () => {
    const r = { items: [item({ priceCents: 3500 })] };
    const s = receiptSummary(r, SETTINGS);
    const row = s.rows.find((x) => x.categoryId === 'einkaufen');
    assert.equal(row.sharedTotal, 3500);
    assert.deepEqual(row.sharedPer, { p1: 1750, p2: 1750 });
    assert.deepEqual(s.personTotals, { p1: 1750, p2: 1750 });
  });

  test('gemischter Bon: einzeln, teilen, 70/30, Pfand und Leergut', () => {
    const r = {
      items: [
        item({ id: 'a', name: 'Brot', priceCents: 300, split: { p1: 50, p2: 50 } }),
        item({ id: 'b', name: 'Toms Chips', priceCents: 200, split: { p1: 100, p2: 0 } }),
        item({ id: 'c', name: 'Taras Saft', priceCents: 400, categoryId: 'getraenke', split: { p1: 0, p2: 100 } }),
        item({ id: 'd', name: 'Wein 70/30', priceCents: 1000, categoryId: 'getraenke', split: { p1: 70, p2: 30 } }),
        item({ id: 'e', name: 'Pfand Dosen', priceCents: 600, kind: 'deposit', split: { p1: 0, p2: 100 } }),
        item({ id: 'f', name: 'Leergut', priceCents: -200, kind: 'deposit_return' }),
      ],
    };
    const s = receiptSummary(r, SETTINGS);
    const eink = s.rows.find((x) => x.categoryId === 'einkaufen');
    const getr = s.rows.find((x) => x.categoryId === 'getraenke');

    // Einkaufen teilen: Brot 300 + Pfand 600 - Leergut 200 = 700 → 350 je Person
    assert.equal(eink.sharedTotal, 700);
    assert.deepEqual(eink.sharedPer, { p1: 350, p2: 350 });
    // Einkaufen einzeln: nur Toms Chips
    assert.deepEqual(eink.single, { p1: 200, p2: 0 });
    // Getränke einzeln: Saft komplett Tara, Wein 70/30 → p1 700, p2 300+400
    assert.deepEqual(getr.single, { p1: 700, p2: 700 });
    assert.equal(getr.sharedTotal, 0);
    // Personensummen decken den Gesamtbetrag exakt ab
    assert.equal(s.grandTotal, 300 + 200 + 400 + 1000 + 600 - 200);
    assert.equal(s.personTotals.p1 + s.personTotals.p2, s.grandTotal);
    assert.deepEqual(s.personTotals, { p1: 350 + 200 + 700, p2: 350 + 700 });
  });

  test('rows sammeln die Artikelnamen (dedupliziert) für die Anzeige', () => {
    const r = {
      items: [
        item({ name: 'Blume', categoryId: 'sonstiges', split: { p1: 100, p2: 0 } }),
        item({ id: 'i2', name: 'Geschenk', categoryId: 'sonstiges' }),
        item({ id: 'i3', name: 'Blume', categoryId: 'sonstiges' }),
      ],
    };
    const s = receiptSummary(r, SETTINGS);
    const row = s.rows.find((x) => x.categoryId === 'sonstiges');
    assert.deepEqual(row.itemNames, ['Blume', 'Geschenk']);
    // je Position eine Zeile mit Gesamtpreis (nicht dedupliziert, nicht je Person)
    assert.deepEqual(row.itemList, [
      { name: 'Blume', cents: 100, count: 1 },
      { name: 'Geschenk', cents: 100, count: 1 },
      { name: 'Blume', cents: 100, count: 1 },
    ]);
    // Kategorie-Zwischensumme = einzeln + teilen je Person
    assert.equal(row.single.p1 + row.sharedPer.p1 + row.single.p2 + row.sharedPer.p2, row.total);
  });

  test('unbekannte Kategorie fällt auf die Standard-Kategorie zurück', () => {
    const r = { items: [item({ categoryId: 'geloescht' })] };
    const s = receiptSummary(r, SETTINGS);
    assert.equal(s.rows.length, 1);
    assert.equal(s.rows[0].categoryId, 'einkaufen');
  });

  test('itemsTotal summiert effektive Positionsbeträge', () => {
    const r = { items: [item({ priceCents: 100 }), item({ id: 'i2', priceCents: 2000, kind: 'deposit_return' })] };
    assert.equal(itemsTotal(r, SETTINGS), 100 - 2000);
  });
});

describe('beliebig viele Personen', () => {
  const PIDS3 = ['p1', 'p2', 'p3'];
  const S3 = {
    ...SETTINGS,
    persons: [{ id: 'p1', name: 'Tom' }, { id: 'p2', name: 'Tara' }, { id: 'p3', name: 'Lisa' }],
  };

  test('evenSplit verteilt 100 % deterministisch auf N Personen', () => {
    assert.deepEqual(evenSplit(PIDS3), { p1: 34, p2: 33, p3: 33 });
    assert.deepEqual(evenSplit(['a', 'b', 'c', 'd', 'e']), { a: 20, b: 20, c: 20, d: 20, e: 20 });
  });

  test('isEvenSplit erkennt nur die kanonische Gleichverteilung', () => {
    assert.equal(isEvenSplit({ p1: 34, p2: 33, p3: 33 }, PIDS3), true);
    assert.equal(isEvenSplit({ p1: 40, p2: 30, p3: 30 }, PIDS3), false);
  });

  test('splitAmount bleibt bei drei Personen cent-genau', () => {
    const shares = splitAmount(1000, { p1: 34, p2: 33, p3: 33 }, PIDS3);
    assert.equal(shares.p1 + shares.p2 + shares.p3, 1000);
    assert.deepEqual(splitAmount(300, { p1: 50, p2: 30, p3: 20 }, PIDS3), { p1: 150, p2: 90, p3: 60 });
  });

  test('proportionalSplit skaliert freie Slider-Werte auf exakt 100', () => {
    assert.deepEqual(proportionalSplit({ p1: 50, p2: 50, p3: 0 }, PIDS3), { p1: 50, p2: 50, p3: 0 });
    // 60/60/30 → 40/40/20
    assert.deepEqual(proportionalSplit({ p1: 60, p2: 60, p3: 30 }, PIDS3), { p1: 40, p2: 40, p3: 20 });
    // Drittel: Summe muss exakt 100 sein
    const thirds = proportionalSplit({ p1: 10, p2: 10, p3: 10 }, PIDS3);
    assert.equal(thirds.p1 + thirds.p2 + thirds.p3, 100);
    // alles 0 → Gleichverteilung
    assert.deepEqual(proportionalSplit({}, PIDS3), evenSplit(PIDS3));
  });

  test('rebalanceSplit: bewegter Regler setzt, die übrigen gleichen sich ab', () => {
    // 2 Personen: der andere springt aufs Komplement
    assert.deepEqual(rebalanceSplit({ p1: 50, p2: 50 }, 'p1', 20, ['p1', 'p2']), { p1: 20, p2: 80 });
    assert.deepEqual(rebalanceSplit({ p1: 20, p2: 80 }, 'p2', 100, ['p1', 'p2']), { p1: 0, p2: 100 });
    // 3 Personen: Rest proportional zu den bisherigen Werten der Übrigen
    assert.deepEqual(rebalanceSplit({ p1: 34, p2: 33, p3: 33 }, 'p1', 50, PIDS3), { p1: 50, p2: 25, p3: 25 });
    assert.deepEqual(rebalanceSplit({ p1: 20, p2: 60, p3: 20 }, 'p1', 60, PIDS3), { p1: 60, p2: 30, p3: 10 });
    // Übrige stehen alle auf 0 → Rest gleichmäßig verteilen
    assert.deepEqual(rebalanceSplit({ p1: 100, p2: 0, p3: 0 }, 'p1', 40, PIDS3), { p1: 40, p2: 30, p3: 30 });
    // Summe ist nach jeder Bewegung exakt 100
    const moved = rebalanceSplit({ p1: 33, p2: 33, p3: 34 }, 'p2', 45, PIDS3);
    assert.equal(moved.p1 + moved.p2 + moved.p3, 100);
    assert.equal(moved.p2, 45);
    // Werte werden auf 0..100 geklemmt, Strings (Slider-Events) werden verstanden
    assert.deepEqual(rebalanceSplit({ p1: 50, p2: 50 }, 'p1', '120', ['p1', 'p2']), { p1: 100, p2: 0 });
    assert.deepEqual(rebalanceSplit({ p1: 50, p2: 50 }, 'p1', -5, ['p1', 'p2']), { p1: 0, p2: 100 });
  });

  test('rebalanceSplit mit Schloss: gesperrte Werte bleiben stehen', () => {
    // p2 gesperrt: p1 → 60 nimmt den Rest NUR von p3
    assert.deepEqual(
      rebalanceSplit({ p1: 40, p2: 30, p3: 30 }, 'p1', 60, PIDS3, { p2: true }),
      { p1: 60, p2: 30, p3: 10 }
    );
    // bewegter Wert wird geklemmt, damit gesperrte Werte Platz behalten
    assert.deepEqual(
      rebalanceSplit({ p1: 40, p2: 30, p3: 30 }, 'p1', 90, PIDS3, { p2: true }),
      { p1: 70, p2: 30, p3: 0 }
    );
    // alle übrigen gesperrt → der letzte offene Regler nimmt zwangsweise den Rest
    assert.deepEqual(
      rebalanceSplit({ p1: 40, p2: 30, p3: 30 }, 'p1', 5, PIDS3, { p2: true, p3: true }),
      { p1: 40, p2: 30, p3: 30 }
    );
    // Summe ist auch mit Schloss immer exakt 100
    const moved = rebalanceSplit({ p1: 33, p2: 33, p3: 34 }, 'p3', 50, PIDS3, { p1: true });
    assert.equal(moved.p1 + moved.p2 + moved.p3, 100);
    assert.equal(moved.p1, 33);
    assert.equal(moved.p3, 50);
  });

  test('receiptSummary: teilen-Zeile für alle drei, einzeln je Anteil', () => {
    const r = {
      items: [
        item({ priceCents: 3000 /* geteilt */, split: { p1: 34, p2: 33, p3: 33 } }),
        item({ id: 'b', priceCents: 900, split: { p1: 50, p2: 30, p3: 20 } }),
      ],
    };
    const s = receiptSummary(r, S3);
    const row = s.rows.find((x) => x.categoryId === 'einkaufen');
    assert.equal(row.sharedTotal, 3000);
    assert.deepEqual(row.single, { p1: 450, p2: 270, p3: 180 });
    assert.equal(s.personTotals.p1 + s.personTotals.p2 + s.personTotals.p3, 3900);
  });

  test('Pfand wird auf alle Personen gleichmäßig gezwungen', () => {
    const e = effectiveItem(item({ kind: 'deposit', priceCents: 100, split: { p1: 100 } }), S3);
    assert.deepEqual(e.split, { p1: 34, p2: 33, p3: 33 });
  });
});

describe('monthSummary', () => {
  const receipts = [
    { status: 'final', date: '2026-07-03', items: [item({ priceCents: 1000 })] },
    { status: 'final', date: '2026-07-21', items: [item({ priceCents: 500, split: { p1: 100, p2: 0 } })] },
    { status: 'draft', date: '2026-07-10', items: [item({ priceCents: 99999 })] }, // Entwürfe zählen nicht
    { status: 'final', date: '2026-06-30', items: [item({ priceCents: 77777 })] }, // anderer Monat
  ];

  test('aggregiert nur finale Bons des Monats', () => {
    const s = monthSummary(receipts, SETTINGS, '2026-07');
    assert.equal(s.receiptCount, 2);
    assert.equal(s.grandTotal, 1500);
    assert.deepEqual(s.personTotals, { p1: 1000, p2: 500 });
  });

  test('receiptMonth nutzt das Datum, sonst createdAt', () => {
    assert.equal(receiptMonth({ date: '2026-07-21' }), '2026-07');
    assert.equal(receiptMonth({ date: '', createdAt: Date.UTC(2026, 0, 15) }), '2026-01');
  });
});

describe('Gäste (optionale Personen)', () => {
  // Tom & Tara fest, Tjure als Gast
  const SG = {
    ...SETTINGS,
    persons: [
      { id: 'p1', name: 'Tom' },
      { id: 'p2', name: 'Tara' },
      { id: 'p3', name: 'Tjure', optional: true },
    ],
  };

  test('ohne Angabe zählt nur die feste Besetzung — Gäste bleiben draußen', () => {
    assert.deepEqual(defaultParticipantIds(SG), ['p1', 'p2']);
    assert.deepEqual(receiptPersonIds({ items: [] }, SG), ['p1', 'p2']);
    assert.deepEqual(receiptPersonIds(null, SG), ['p1', 'p2']);
    // Altbestand ohne participantIds verhält sich wie bisher
    assert.deepEqual(receiptPersonIds({ date: '2026-01-01' }, SETTINGS), ['p1', 'p2']);
  });

  test('ein Bon kann den Gast ausdrücklich führen; Reihenfolge bleibt stabil', () => {
    assert.deepEqual(receiptPersonIds({ participantIds: ['p3', 'p1'] }, SG), ['p1', 'p3']);
    // gelöschte Personen werden ausgefiltert
    assert.deepEqual(receiptPersonIds({ participantIds: ['p1', 'p9'] }, SG), ['p1']);
    // leere Liste → feste Besetzung statt niemand
    assert.deepEqual(receiptPersonIds({ participantIds: [] }, SG), ['p1', 'p2']);
  });

  test('sind alle Gäste, fällt die Besetzung auf alle zurück (nie leer)', () => {
    const allGuests = { ...SETTINGS, persons: [{ id: 'p1', name: 'A', optional: true }, { id: 'p2', name: 'B', optional: true }] };
    assert.deepEqual(defaultParticipantIds(allGuests), ['p1', 'p2']);
  });

  test('Auswertung zeigt nur die beteiligten Spalten', () => {
    const ohne = receiptSummary({ items: [item({ priceCents: 1000 })] }, SG);
    assert.deepEqual(ohne.personIds, ['p1', 'p2']);
    assert.equal(ohne.personTotals.p3, undefined);        // keine leere Gast-Spalte
    assert.equal(ohne.personTotals.p1, 500);

    const mit = receiptSummary(
      { participantIds: ['p1', 'p2', 'p3'], items: [item({ priceCents: 900, split: { p1: 34, p2: 33, p3: 33 } })] },
      SG
    );
    assert.deepEqual(mit.personIds, ['p1', 'p2', 'p3']);
    assert.equal(mit.personTotals.p1 + mit.personTotals.p2 + mit.personTotals.p3, 900);
  });

  test('Monat: Gast-Spalte nur, wenn er in dem Monat dabei war', () => {
    const receipts = [
      { status: 'final', date: '2026-03-02', items: [item({ priceCents: 1000 })] },
      { status: 'final', date: '2026-04-05', participantIds: ['p1', 'p2', 'p3'],
        items: [item({ priceCents: 900, split: { p1: 34, p2: 33, p3: 33 } })] },
    ];
    assert.deepEqual(monthSummary(receipts, SG, '2026-03').personIds, ['p1', 'p2']);
    assert.deepEqual(monthSummary(receipts, SG, '2026-04').personIds, ['p1', 'p2', 'p3']);
    // leerer Monat → feste Besetzung als Kopfzeile
    assert.deepEqual(monthSummary(receipts, SG, '2026-05').personIds, ['p1', 'p2']);
  });

  test('Monat mischt Bons mit unterschiedlicher Besetzung korrekt', () => {
    const receipts = [
      // 50:50 geteilt — muss "teilen" bleiben, auch wenn im Monat ein Gast vorkommt
      { status: 'final', date: '2026-04-01', items: [item({ priceCents: 1000 })] },
      { status: 'final', date: '2026-04-05', participantIds: ['p1', 'p2', 'p3'],
        items: [item({ id: 'b', priceCents: 900, split: { p1: 100, p2: 0, p3: 0 } })] },
    ];
    const m = monthSummary(receipts, SG, '2026-04');
    const row = m.rows.find((r) => r.categoryId === 'einkaufen');
    assert.equal(row.sharedTotal, 1000);                  // der 50:50-Bon zählt als geteilt
    assert.equal(row.sharedPer.p3, 0);                    // der Gast war dort nicht dabei
    assert.equal(row.single.p1, 900);                     // der Solo-Posten als einzeln
    assert.equal(m.personTotals.p1, 500 + 900);
    assert.equal(m.personTotals.p2, 500);
    assert.equal(m.personTotals.p3, 0);
    assert.equal(m.grandTotal, 1900);
  });

  test('reassignSplits: geteilt bleibt geteilt, Rest wird normalisiert', () => {
    const items = [
      item({ id: 'a', split: { p1: 50, p2: 50 } }),       // geteilt
      item({ id: 'b', split: { p1: 100, p2: 0 } }),       // nur Tom
    ];
    const out = reassignSplits(items, ['p1', 'p2'], ['p1', 'p2', 'p3']);
    assert.deepEqual(out[0].split, evenSplit(['p1', 'p2', 'p3'])); // jetzt zu dritt geteilt
    assert.deepEqual(out[1].split, { p1: 100, p2: 0, p3: 0 });     // bleibt bei Tom
    // Gast wieder raus
    const back = reassignSplits(out, ['p1', 'p2', 'p3'], ['p1', 'p2']);
    assert.deepEqual(back[0].split, { p1: 50, p2: 50 });
    assert.equal(back[1].split.p1 + back[1].split.p2, 100);
  });

  test('Pfand wird auf die Beteiligten des Bons geteilt, nicht auf alle', () => {
    const eff = effectiveItem(item({ kind: 'deposit', priceCents: 25 }), SG, ['p1', 'p2', 'p3']);
    assert.deepEqual(eff.split, evenSplit(['p1', 'p2', 'p3']));
    const eff2 = effectiveItem(item({ kind: 'deposit', priceCents: 25 }), SG);
    assert.deepEqual(eff2.split, { p1: 50, p2: 50 });
  });
});

describe('„teilen" ergibt identische Beträge', () => {
  test('splitEvenly teilt ohne Prozent-Umweg (3 Personen, 9,00 €)', () => {
    assert.deepEqual(splitEvenly(900, ['p1', 'p2', 'p3']), { p1: 300, p2: 300, p3: 300 });
    // Restcents deterministisch nach vorn
    assert.deepEqual(splitEvenly(1000, ['p1', 'p2', 'p3']), { p1: 334, p2: 333, p3: 333 });
    // negative Beträge (Leergut) symmetrisch
    assert.deepEqual(splitEvenly(-900, ['p1', 'p2', 'p3']), { p1: -300, p2: -300, p3: -300 });
    assert.deepEqual(splitEvenly(-101, ['p1', 'p2']), { p1: -51, p2: -50 });
    assert.deepEqual(splitEvenly(100, []), {});
  });

  test('Auswertung: geteilt heißt bei drei Personen wirklich je ein Drittel', () => {
    const S3 = {
      ...SETTINGS,
      persons: [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }, { id: 'p3', name: 'C' }],
    };
    const s = receiptSummary({ items: [item({ priceCents: 900, split: { p1: 34, p2: 33, p3: 33 } })] }, S3);
    // früher 306/297/297 — der Prozent-Umweg verzerrte die „teilen"-Zeile
    assert.deepEqual(s.personTotals, { p1: 300, p2: 300, p3: 300 });
    const row = s.rows.find((r) => r.categoryId === 'einkaufen');
    assert.deepEqual(row.sharedPer, { p1: 300, p2: 300, p3: 300 });
    assert.equal(row.sharedTotal, 900);
  });
});

describe('Netto-Bons (MwSt. wird aufgeschlagen)', () => {
  test('grossCents schlägt den Satz auf, 0 lässt den Betrag unberührt', () => {
    assert.equal(grossCents(1000, 19), 1190);
    assert.equal(grossCents(1000, 7), 1070);
    assert.equal(grossCents(1000, 0), 1000);
    assert.equal(grossCents(1000, null), 1000);
    assert.equal(grossCents(420, 19), 500);          // 4,20 → 5,00 (kaufmännisch)
    assert.equal(grossCents(-1000, 19), -1190);      // Leergut bleibt negativ
    assert.deepEqual(VAT_RATES, [0, 7, 19]);
  });

  test('effectiveItem rechnet nur bei netPrices hoch', () => {
    const it = item({ priceCents: 1000, vatRate: 19 });
    assert.equal(effectiveItem(it, SETTINGS, ['p1', 'p2']).priceCents, 1000);        // Brutto-Bon
    assert.equal(effectiveItem(it, SETTINGS, ['p1', 'p2'], true).priceCents, 1190);  // Netto-Bon
  });

  test('Auswertung und Positionssumme rechnen brutto', () => {
    const r = {
      netPrices: true,
      items: [
        item({ id: 'a', priceCents: 1000, vatRate: 19 }),              // → 11,90
        item({ id: 'b', priceCents: 1000, vatRate: 7 }),               // → 10,70
        item({ id: 'c', priceCents: 500, vatRate: 0 }),                // → 5,00 (kein Satz)
      ],
    };
    assert.equal(itemsTotal(r, SETTINGS), 1190 + 1070 + 500);
    const s = receiptSummary(r, SETTINGS);
    assert.equal(s.grandTotal, 2760);
    assert.equal(s.personTotals.p1, 1380);
    assert.equal(s.personTotals.p2, 1380);
    // derselbe Bon ohne Netto-Schalter bleibt bei den gedruckten Beträgen
    assert.equal(receiptSummary({ ...r, netPrices: false }, SETTINGS).grandTotal, 2500);
  });

  test('vatTotals schlüsselt nach Satz auf (Abgleich mit dem Steuerblock)', () => {
    const r = {
      netPrices: true,
      items: [
        item({ id: 'a', priceCents: 1000, vatRate: 19 }),
        item({ id: 'b', priceCents: 2000, vatRate: 7 }),
        item({ id: 'c', priceCents: 500, vatRate: 19 }),
      ],
    };
    const v = vatTotals(r, SETTINGS);
    assert.equal(v.netCents, 3500);
    assert.equal(v.grossCents, 1190 + 2140 + 595);
    assert.equal(v.vatCents, v.grossCents - v.netCents);
    assert.equal(v.byRate[19].netCents, 1500);
    assert.equal(v.byRate[7].netCents, 2000);
    assert.equal(v.byRate[7].vatCents, 140);
    // Brutto-Bon: keine Aufschlüsselung
    assert.deepEqual(vatTotals({ items: r.items }, SETTINGS).byRate, {});
  });

  test('Pfand im Netto-Bon folgt seinem eigenen Satz', () => {
    const r = {
      netPrices: true,
      items: [item({ kind: 'deposit', priceCents: 25, vatRate: 19 })],
    };
    assert.equal(itemsTotal(r, SETTINGS), 30); // 0,25 netto → 0,30 brutto
    const leergut = { netPrices: true, items: [item({ kind: 'deposit_return', priceCents: 25, vatRate: 19 })] };
    assert.equal(itemsTotal(leergut, SETTINGS), -30); // Vorzeichen vor der Steuer
  });
});

describe('Eigene Buchhaltung (Merker)', () => {
  test('unbookedCount zählt die noch nicht eingetragenen Bons', () => {
    assert.equal(unbookedCount([{ booked: true }, { booked: false }, {}]), 2);
    assert.equal(unbookedCount([{ booked: true }, { booked: true }]), 0);
    assert.equal(unbookedCount([]), 0);
    assert.equal(unbookedCount(null), 0);
    assert.equal(unbookedCount([null, undefined]), 2); // defensiv: kaputte Einträge gelten als offen
  });
});

describe('Wer hat bezahlt (reine Information)', () => {
  test('payerId: Standard ist die erste Person', () => {
    assert.equal(payerId({}, SETTINGS), 'p1');
    assert.equal(payerId(null, SETTINGS), 'p1');
  });

  test('payerId nimmt den gesetzten Zahler', () => {
    assert.equal(payerId({ paidBy: 'p2' }, SETTINGS), 'p2');
  });

  test('payerId fällt bei gelöschter Person auf die erste zurück', () => {
    assert.equal(payerId({ paidBy: 'p9' }, SETTINGS), 'p1');
  });

  test('payerId ohne Personen ist null', () => {
    assert.equal(payerId({ paidBy: 'p1' }, { persons: [] }), null);
  });

  test('der Zahler ändert die Aufteilung NICHT', () => {
    const base = { items: [item({ priceCents: 1000, split: { p1: 50, p2: 50 } })] };
    const a = receiptSummary({ ...base, paidBy: 'p1' }, SETTINGS);
    const b = receiptSummary({ ...base, paidBy: 'p2' }, SETTINGS);
    assert.deepEqual(a.personTotals, b.personTotals);
    assert.deepEqual(a.personTotals, { p1: 500, p2: 500 });
  });

  test('paidTotals summiert, wer wie viel ausgelegt hat', () => {
    const totals = paidTotals([
      { paidBy: 'p1', totalCents: 1000, items: [] },
      { paidBy: 'p2', totalCents: 2500, items: [] },
      { totalCents: 500, items: [] }, // ohne Angabe → Standard p1
    ], SETTINGS);
    assert.deepEqual(totals, { p1: 1500, p2: 2500 });
  });

  test('paidTotals nimmt ohne Bon-Summe die Positionen', () => {
    const totals = paidTotals([
      { paidBy: 'p2', items: [item({ priceCents: 349 }), item({ id: 'i2', priceCents: 151 })] },
    ], SETTINGS);
    assert.deepEqual(totals, { p1: 0, p2: 500 });
  });

  test('paidTotals ist mit leerer Liste neutral', () => {
    assert.deepEqual(paidTotals([], SETTINGS), { p1: 0, p2: 0 });
    assert.deepEqual(paidTotals(null, SETTINGS), { p1: 0, p2: 0 });
  });
});

describe('Ungerundet rechnen, erst am Ende runden', () => {
  test('6 × 0,99 € geteilt: keine Restcent-Schieflage pro Position', () => {
    const items = Array.from({ length: 6 }, (_, i) => item({ id: `i${i}`, priceCents: 99 }));
    const s = receiptSummary({ items }, SETTINGS);
    // früher 300/294 — jeder Restcent ging an Tom
    assert.deepEqual(s.personTotals, { p1: 297, p2: 297 });
    assert.deepEqual(s.rows[0].sharedPer, { p1: 297, p2: 297 });
  });

  test('ungerade Summe: maximal 1 Cent Unterschied, Summe bleibt exakt', () => {
    const items = Array.from({ length: 5 }, (_, i) => item({ id: `i${i}`, priceCents: 99 }));
    const s = receiptSummary({ items }, SETTINGS);
    assert.equal(s.personTotals.p1 + s.personTotals.p2, 495);
    assert.ok(Math.abs(s.personTotals.p1 - s.personTotals.p2) <= 1);
  });

  test('ungerade Prozent-Splits summieren exakt über viele Positionen', () => {
    const items = Array.from({ length: 10 }, (_, i) => item({ id: `i${i}`, priceCents: 101, split: { p1: 70, p2: 30 } }));
    const s = receiptSummary({ items }, SETTINGS);
    assert.deepEqual(s.personTotals, { p1: 707, p2: 303 });
  });

  test('Monat summiert ungerundet über alle Bons', () => {
    const bon = (id) => ({ id, status: 'final', date: '2026-05-0' + id, items: [item({ priceCents: 99 })] });
    const m = monthSummary([bon('1'), bon('2'), bon('3'), bon('4')], SETTINGS, '2026-05');
    // 4 Bons à 0,99 € — einzeln gerundet wären es 200/196
    assert.deepEqual(m.personTotals, { p1: 198, p2: 198 });
  });
});

describe('Netto-Bons: Steuer je Satz auf die Netto-Summe (wie METRO)', () => {
  test('3 × 0,10 € netto zu 7 %: 0,32 € (exakt 0,321) statt 3 × 0,11 € = 0,33 €', () => {
    const r = { netPrices: true, items: [0, 1, 2].map((i) => item({ id: `i${i}`, priceCents: 10, vatRate: 7 })) };
    assert.equal(itemsTotal(r, SETTINGS), 32);
    assert.equal(itemGrossCents(r, SETTINGS).reduce((a, b) => a + b, 0), 32);
    assert.equal(vatTotals(r, SETTINGS).grossCents, 32);
    assert.equal(receiptSummary(r, SETTINGS).grandTotal, 32);
  });

  test('Sätze werden getrennt gerundet, Brutto-Bons bleiben unberührt', () => {
    const r = {
      netPrices: true,
      items: [
        item({ id: 'a', priceCents: 10, vatRate: 7 }), item({ id: 'b', priceCents: 10, vatRate: 7 }),
        item({ id: 'c', priceCents: 1000, vatRate: 19 }), item({ id: 'd', priceCents: 500, vatRate: 0 }),
      ],
    };
    assert.deepEqual(itemGrossCents(r, SETTINGS), [11, 10, 1190, 500]);
    assert.deepEqual(itemGrossCents({ ...r, netPrices: false }, SETTINGS), [10, 10, 1000, 500]);
  });
});

describe('moveReceipt (Verlauf umsortieren)', () => {
  const L = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  test('verschiebt an die Zielposition, Original bleibt unverändert', () => {
    assert.deepEqual(moveReceipt(L, 'a', 2).map((r) => r.id), ['b', 'c', 'a']);
    assert.deepEqual(moveReceipt(L, 'c', 0).map((r) => r.id), ['c', 'a', 'b']);
    assert.deepEqual(L.map((r) => r.id), ['a', 'b', 'c']);
  });
  test('moveById ist dieselbe Logik (auch für Personen)', () => {
    assert.equal(moveById, moveReceipt);
    assert.deepEqual(moveById([{ id: 'p1' }, { id: 'p2' }], 'p1', 1).map((p) => p.id), ['p2', 'p1']);
  });
  test('gleiche Position / unbekannte ID → dieselbe Liste', () => {
    assert.equal(moveReceipt(L, 'b', 1), L);
    assert.equal(moveReceipt(L, 'x', 0), L);
    assert.deepEqual(moveReceipt(L, 'a', 99).map((r) => r.id), ['b', 'c', 'a']);
  });
});

describe('Artikelliste mit Preisen (Sonstiges)', () => {
  test('mergeItemList fasst gleichnamige Artikel zusammen', () => {
    assert.deepEqual(mergeItemList([
      { name: 'Blume', cents: 349, count: 1 }, { name: 'Karte', cents: 199, count: 1 }, { name: 'blume', cents: 349, count: 1 },
    ]), [{ name: 'Blume', cents: 698, count: 2 }, { name: 'Karte', cents: 199, count: 1 }]);
  });

  test('Monat: Liste über alle Bons, gleichnamige zusammengefasst, Netto-Bon brutto', () => {
    const bon = (id, extra = {}) => ({ id, status: 'final', date: '2026-05-0' + id,
      items: [item({ name: 'Blume', categoryId: 'sonstiges', priceCents: 300 })], ...extra });
    const m = monthSummary([bon('1'), bon('2', { netPrices: true, items: [item({ name: 'Vase', categoryId: 'sonstiges', priceCents: 1000, vatRate: 19 })] }), bon('3')], SETTINGS, '2026-05');
    const row = m.rows.find((r) => r.categoryId === 'sonstiges');
    assert.deepEqual(row.itemList, [{ name: 'Blume', cents: 600, count: 2 }, { name: 'Vase', cents: 1190, count: 1 }]);
  });
});

describe('„nur gezielt" (explicitOnly, z.B. Haustier)', () => {
  const S = { ...SETTINGS, persons: [{ id: 'p1', name: 'Tom' }, { id: 'p2', name: 'Tara' }, { id: 'dog', name: 'Loki', explicitOnly: true }] };

  test('ist an jedem Bon verfügbar, zählt beim Teilen aber nie mit', () => {
    assert.deepEqual(receiptPersonIds({}, S), ['p1', 'p2', 'dog']);
    assert.deepEqual(receiptPersonIds({ participantIds: ['p1', 'p2'] }, S), ['p1', 'p2', 'dog']);
    assert.deepEqual(shareIds(['p1', 'p2', 'dog'], S), ['p1', 'p2']);
  });

  test('geteilt + Pfand nur auf die Teilenden, Loki nur mit expliziter Zuordnung', () => {
    const r = { items: [
      item({ id: 'a', priceCents: 300, split: { p1: 50, p2: 50, dog: 0 } }),
      item({ id: 'b', priceCents: 25, kind: 'deposit' }),
      item({ id: 'c', priceCents: 500, split: { p1: 0, p2: 0, dog: 100 } }),
    ] };
    const s = receiptSummary(r, S);
    assert.deepEqual(s.personIds, ['p1', 'p2', 'dog']);
    assert.equal(s.personTotals.dog, 500);
    assert.equal(s.personTotals.p1 + s.personTotals.p2, 325);
    const row = s.rows.find((x) => x.categoryId === 'einkaufen');
    assert.equal(row.sharedPer.dog, 0);
    assert.equal(row.single.dog, 500);
  });

  test('ohne Zuordnung keine leere Loki-Spalte (Bon und Monat)', () => {
    const r = { id: 'x', status: 'final', date: '2026-12-01', items: [item({ priceCents: 300 })] };
    assert.deepEqual(receiptSummary(r, S).personIds, ['p1', 'p2']);
    assert.deepEqual(monthSummary([r], S, '2026-12').personIds, ['p1', 'p2']);
  });

  test('reassignSplits hält Loki aus „teilen" heraus, Zahler ist nie Loki', () => {
    const items = [item({ split: { p1: 50, p2: 50 } })];
    const out = reassignSplits(items, ['p1', 'p2'], ['p1', 'p2', 'dog'], S);
    assert.deepEqual(out[0].split, { p1: 50, p2: 50, dog: 0 });
    const S2 = { ...S, persons: [S.persons[2], S.persons[0], S.persons[1]] };
    assert.equal(payerId({}, S2), 'p1');
  });
});

describe('Letzte Bons nach Einkaufsdatum', () => {
  const L = [
    { id: 'a', date: '2026-11-02', createdAt: 5 },
    { id: 'b', date: '2026-11-06', createdAt: 1 },
    { id: 'c', date: '2026-11-02', createdAt: 9 },
    { id: 'd', date: '', createdAt: 99 },
  ];
  test('neuestes Kaufdatum zuerst, gleicher Tag → zuletzt angelegt zuerst, ohne Datum ans Ende', () => {
    assert.deepEqual(sortByPurchaseDate(L).map((r) => r.id), ['b', 'c', 'a', 'd']);
    assert.deepEqual(L.map((r) => r.id), ['a', 'b', 'c', 'd']); // Original unverändert
  });
  test('hiddenOpen zählt nur, was außerhalb der sichtbaren liegt', () => {
    const list = [
      { status: 'final', booked: true }, { status: 'draft', booked: false },
      { status: 'final', booked: false }, { status: 'draft', booked: false }, { status: 'final', booked: true },
    ];
    assert.deepEqual(hiddenOpen(list, 2), { drafts: 1, unbooked: 2 });
    assert.deepEqual(hiddenOpen(list, 5), { drafts: 0, unbooked: 0 });
  });
});

describe('Reihenfolge nach Datum + Uhrzeit', () => {
  test('purchaseKey: Uhrzeit zählt, ohne Uhrzeit früheste des Tages, ohne Datum ganz hinten', () => {
    assert.equal(purchaseKey({ date: '2026-12-01', time: '14:05' }), '2026-12-01T14:05');
    assert.equal(purchaseKey({ date: '2026-12-01' }), '2026-12-01T');
    assert.equal(purchaseKey({ date: '' }), '');
    const L = [
      { id: 'a', date: '2026-12-01', time: '09:00', createdAt: 9 },
      { id: 'b', date: '2026-12-01', time: '18:30', createdAt: 1 },
      { id: 'c', date: '2026-12-01', createdAt: 5 },
    ];
    assert.deepEqual(sortByPurchaseDate(L).map((r) => r.id), ['b', 'a', 'c']);
  });

  test('placeByPurchase sortiert einen Bon ein, ohne manuelle Reihenfolge der übrigen anzutasten', () => {
    // manuell: alt vor neu vertauscht
    const L = [
      { id: 'x', date: '2026-12-02', createdAt: 1 },
      { id: 'y', date: '2026-12-05', createdAt: 2 },
      { id: 'n', date: '2026-12-03', time: '10:00', createdAt: 3 },
    ];
    const out = placeByPurchase(L, 'n');
    assert.deepEqual(out.map((r) => r.id), ['n', 'x', 'y']); // vor den ersten älteren
    const same = [{ id: 'a', date: '2026-12-05' }, { id: 'b', date: '2026-12-01' }];
    assert.equal(placeByPurchase(same, 'a'), same); // schon richtig → dieselbe Liste
    assert.deepEqual(placeByPurchase(same, 'zz'), same);
  });
});
