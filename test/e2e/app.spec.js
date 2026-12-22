import { test, expect } from '@playwright/test';
import { gotoApp, seedReceipt, item } from './helpers.js';

test.describe('Grundgerüst', () => {
  test('App startet, Home zeigt Upload und Kacheln', async ({ page }) => {
    await gotoApp(page);
    await expect(page.locator('.app-title')).toHaveText('Grocery Share');
    await expect(page.locator('.upload-btn')).toContainText('Bon fotografieren');
    await expect(page.locator('.tile').first()).toContainText('Monats');
  });

  test('Einstellungen: Personen umbenennen wirkt sofort', async ({ page }) => {
    await gotoApp(page);
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Personen' }).click();
    const input = page.locator('.acc-body input').first();
    await input.fill('Thomas');
    await input.blur();
    await page.locator('.topbar .iconbtn').click(); // zurück
    await seedReceipt(page, { store: 'REWE', items: [item()] });
    await expect(page.locator('.split-btns button').first()).toHaveText('Thomas');
  });
});

test.describe('Bon-Workflow (manuell)', () => {
  test('Bon anlegen, Positionen zuordnen, abschließen → korrekte Tabelle', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE', date: '2026-07-20', totalCents: 2200,
      items: [
        item({ name: 'Brot', priceCents: 300, priceInput: '3,00' }),
        item({ name: 'Chips', priceCents: 400, priceInput: '4,00', split: { p1: 100, p2: 0 } }),
        item({ name: 'Wein', priceCents: 1000, priceInput: '10,00', categoryId: 'getraenke', split: { p1: 70, p2: 30 } }),
        item({ name: 'Pfand', priceCents: 500, priceInput: '5,00', kind: 'deposit' }),
      ],
    });

    // Plausibilitätsprüfung: Positionen == Bon-Gesamtbetrag
    await expect(page.locator('.meta-check')).toContainText('stimmen');

    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');

    const table = page.locator('.sum-table');
    // Einkaufen teilen: Brot 3,00 + Pfand 5,00 = 8,00 → 4,00 je Person
    await expect(table).toContainText('Einkaufen teilen');
    // Einzeln-Zeilen vorhanden
    await expect(table).toContainText('Einkaufen einzeln');
    await expect(table).toContainText('Getränke einzeln');
    // Zwischensummen je Kategorie
    await expect(table).toContainText('Einkaufen gesamt');
    await expect(table).toContainText('Getränke gesamt');
    // Personensummen: Tom 4,00 + 4,00 + 7,00 = 15,00 / Tara 4,00 + 3,00 = 7,00
    const foot = table.locator('tfoot td.num');
    await expect(foot.nth(0)).toHaveText('15,00 €');
    await expect(foot.nth(1)).toHaveText('7,00 €');

    // Bearbeiten eines ausgewerteten Bons = kostenloses lokales Speichern
    await page.locator('.sum-actions .btn', { hasText: 'Bearbeiten' }).click();
    await page.waitForSelector('.screen.review');
    await expect(page.locator('.review-actions .btn-primary')).toContainText('Änderungen speichern');
    await expect(page.locator('.save-hint')).toContainText('kostenlos');
    await expect(page.locator('.reanalyze')).toContainText('kostenpflichtig');
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
  });

  test('Sonstiges listet die Artikelnamen, Rabatt und Regel-Begründung sichtbar', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [
        item({ name: 'Blumenstrauß', priceCents: 499, priceInput: '4,99', categoryId: 'sonstiges', split: { p1: 100, p2: 0 } }),
        item({
          name: 'Booster', priceCents: 39, priceInput: '0,39', discountCents: 10,
          ruleInfo: { matchedName: 'Booster Drink', exact: false, confidencePct: 81, label: '81 % nur Tom · 19 % geteilt (16×)' },
          fromRule: true, split: { p1: 100, p2: 0 },
        }),
      ],
    });
    // Review: Rabatt-Chip + Regel-Begründung
    await expect(page.locator('.chip-good', { hasText: 'Rabatt' })).toContainText('−0,10 € Rabatt');
    await expect(page.locator('.rule-hint')).toContainText('81 % nur Tom');
    await expect(page.locator('.rule-hint')).toContainText('erkannt als „Booster Drink“');
    // Auswertung: Sonstiges mit Artikelnamen in Klammern
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table')).toContainText('Sonstiges gesamt');
    await expect(page.locator('.cat-items li').first()).toContainText('Blumenstrauß');
    await expect(page.locator('.cat-items li').first().locator('.ci-price')).toHaveText('4,99 €');
  });

  test('Bearbeiten öffnen und ohne Änderung zurück → kein Entwurf; mit Änderung → Entwurf', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })] });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    const state = () => page.evaluate(() => { const r = window.__gs.state.receipts[0]; return [r.status, 'editBackup' in r]; });

    // nur öffnen, Splits antippen ohne Änderung, zurück
    await page.locator('.sum-actions .btn', { hasText: 'Bearbeiten' }).click();
    await page.waitForSelector('.screen.review');
    await page.locator('.topbar .iconbtn').click();
    await page.waitForSelector('.screen.home');
    expect(await state()).toEqual(['final', false]);
    await expect(page.locator('.home .rr-date')).not.toContainText('Entwurf');

    // mit echter Änderung zurück → bleibt Entwurf
    await page.evaluate(() => { window.__gs.state.currentId = window.__gs.state.receipts[0].id; window.__gs.state.screen = 'summary'; });
    await page.locator('.sum-actions .btn', { hasText: 'Bearbeiten' }).click();
    await page.waitForSelector('.screen.review');
    await page.locator('.item-price').first().fill('4,00');
    await page.locator('.item-price').first().dispatchEvent('change');
    await page.locator('.topbar .iconbtn').click();
    await page.waitForSelector('.screen.home');
    expect(await state()).toEqual(['draft', true]);
  });

  test('Verwerfen stellt den Bon beim Bearbeiten unverändert wieder her', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })],
    });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');

    // Bearbeiten öffnen: Verwerfen stellt hier den alten Stand wieder her
    await page.locator('.sum-actions .btn', { hasText: 'Bearbeiten' }).click();
    await page.waitForSelector('.screen.review');
    const discard = page.locator('.review-actions .btn', { hasText: 'Verwerfen' });
    await expect(discard).toBeVisible();

    // Preis ändern, dann verwerfen (mit Bestätigung)
    await page.locator('.item-price').first().fill('9,99');
    await page.locator('.item-price').first().dispatchEvent('change');
    await discard.click();
    await page.locator('.modal .btn-danger').click();

    // Zurück in der Auswertung mit dem ALTEN Stand, Bon wieder final
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-total')).toHaveText('3,00 €');
    const status = await page.evaluate(() => {
      const r = window.__gs.state.receipts[0];
      return { status: r.status, backup: 'editBackup' in r };
    });
    expect(status).toEqual({ status: 'final', backup: false });
  });

  test('Verwerfen bei neuem Entwurf löscht ihn (Löschen-Button gibt es dort nicht)', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })],
    });
    // Entwurf: Verwerfen sichtbar, separates Löschen nicht (wäre identisch)
    await expect(page.locator('.review-actions .btn', { hasText: 'Verwerfen' })).toBeVisible();
    await expect(page.locator('.review-actions .btn', { hasText: 'Löschen' })).toHaveCount(0);

    await page.locator('.review-actions .btn', { hasText: 'Verwerfen' }).click();
    await page.locator('.modal .btn-danger').click();
    await page.waitForSelector('.screen.home');
    const count = await page.evaluate(() => window.__gs.state.receipts.length);
    expect(count).toBe(0);
  });

  test('Differenz-Warnung bei abweichendem Gesamtbetrag', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'EDEKA', totalCents: 999,
      items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })],
    });
    await expect(page.locator('.meta-check')).toContainText('Differenz');
  });

  test('Pfand-Position zeigt Zwangsregel-Hinweis', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'PFAND', priceCents: 25, priceInput: '0,25', kind: 'deposit' })],
    });
    await expect(page.locator('.item-card .chip-accent')).toContainText('Pfand · gleichmäßig');
  });
});

test.describe('Lernen & Monatsübersicht', () => {
  test('Abschließen lernt Regeln; Monatsübersicht aggregiert finale Bons', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'Rossmann', date: new Date().toISOString().slice(0, 10),
      items: [item({ name: 'Duschgel', priceCents: 250, priceInput: '2,50', categoryId: 'drogerie', split: { p1: 0, p2: 100 } })],
    });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');

    // Regel wurde gelernt
    const ruleCount = await page.evaluate(() => window.__gs.state.rules.length);
    expect(ruleCount).toBe(1);

    // Monatsübersicht zeigt den Bon
    await page.locator('.screen.summary .btn-primary').click();
    await page.locator('.tile', { hasText: 'Monats' }).click();
    await page.waitForSelector('.screen.month');
    await expect(page.locator('.screen.month .sum-table')).toContainText('Drogerie');
    await expect(page.locator('.screen.month')).toContainText('1 abgeschlossene');
  });
});

test.describe('Mehrere Personen', () => {
  test('dritte Person: Split-Buttons, Slider-Editor und Tabellenspalte', async ({ page }) => {
    await gotoApp(page);
    // Lisa in den Einstellungen anlegen und auf „immer dabei" stellen
    // (neue Personen starten als Gast — hier geht es um die feste Besetzung)
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Personen' }).click();
    await page.locator('.acc-body input[placeholder="Neue Person …"]').fill('Lisa');
    await page.locator('.acc-body .iconbtn.accent').click();
    await page.locator('.cat-row .who-mode').nth(2).selectOption('fixed');
    await page.locator('.topbar .iconbtn').click();

    // Bon: Split-Buttons zeigen alle drei Personen + teilen + %
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'Pizza', priceCents: 900, priceInput: '9,00', split: { p1: 34, p2: 33 } })],
    });
    const btns = page.locator('.split-btns button');
    await expect(btns).toHaveCount(5);
    await expect(btns.nth(2)).toHaveText('Lisa');
    await expect(btns.nth(3)).toHaveText('teilen');

    // %-Editor hat einen Slider je Person; bewegt man einen, gleichen sich die
    // übrigen sofort SICHTBAR ab (Summe immer 100)
    await btns.nth(4).click();
    await expect(page.locator('.split-slider-row')).toHaveCount(3);
    await page.locator('.split-slider-row input').first().evaluate((el) => {
      el.value = '20';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('.split-slider-row .ssr-head b').first()).toHaveText('20 %');
    const sliderVals = await page.locator('.split-slider-row input').evaluateAll((els) => els.map((el) => Number(el.value)));
    expect(sliderVals[0]).toBe(20);
    expect(sliderVals[1] + sliderVals[2]).toBe(80);

    // Schloss: gesperrter Wert bleibt stehen, der Slider ist deaktiviert
    await page.locator('.ssr-lock').nth(1).click();
    await expect(page.locator('.split-slider-row input').nth(1)).toBeDisabled();
    const lockedVal = await page.locator('.split-slider-row input').nth(1).evaluate((el) => Number(el.value));
    await page.locator('.split-slider-row input').first().evaluate((el) => {
      el.value = '5';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(page.locator('.split-slider-row .ssr-head b').first()).toHaveText('5 %');
    const afterLock = await page.locator('.split-slider-row input').evaluateAll((els) => els.map((el) => Number(el.value)));
    expect(afterLock[1]).toBe(lockedVal);
    expect(afterLock[0] + afterLock[1] + afterLock[2]).toBe(100);
    await page.locator('.ssr-lock').nth(1).click(); // wieder entsperren
    await page.locator('.modal .btn-primary').click();

    // Auswertung hat drei Personen-Spalten
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table thead th')).toHaveCount(4);
    await expect(page.locator('.sum-table thead')).toContainText('Lisa');
  });
});

test.describe('Original-Dateien', () => {
  const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  test('gespeicherte Bon-Fotos lassen sich im Review und in der Auswertung ansehen', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })],
    });
    // Foto per Debug-Hook anhängen (wie nach einer echten Analyse)
    await page.evaluate(async (png) => {
      const r = window.__gs.state.receipts.find((x) => x.id === window.__gs.state.currentId);
      await window.__gs.attachments.saveAttachments(r.id, [{ base64: png, mediaType: 'image/png' }]);
      r.attachmentCount = 1;
    }, TINY_PNG);

    // Review: Original-Button öffnet den Viewer mit dem Bild
    await page.locator('.review-meta .btn', { hasText: 'Original ansehen' }).click();
    await expect(page.locator('.viewer-modal img')).toBeVisible();
    await page.locator('.viewer-head .iconbtn').click();

    // Auswertung: Original-Button ebenfalls vorhanden
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await page.locator('.sum-actions .btn', { hasText: 'Original' }).click();
    await expect(page.locator('.viewer-modal img')).toBeVisible();
  });
});

test.describe('Teilen-Ziel', () => {
  const TINY_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  test('geteilter Bon landet im Kosten-Bestätigungsdialog statt direkt in der KI', async ({ page }) => {
    await gotoApp(page);
    // API-Key setzen (ohne Key würde der Flow in die Einstellungen leiten)
    await page.evaluate(() => { window.__gs.state.settings.apiKey = 'sk-test'; });

    // Posteingang füllen wie es der Service Worker beim Teilen tut …
    await page.evaluate(async (png) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const cache = await caches.open('grocery-share-inbox');
      await cache.put(new Request('./__shared/0'), new Response(new Blob([bytes], { type: 'image/png' }), {
        headers: { 'content-type': 'image/png', 'x-shared-name': encodeURIComponent('bon.png') },
      }));
    }, TINY_PNG);

    // … und die Abholung anstoßen (im echten Betrieb per ?share=N beim Start)
    await page.evaluate(() => {
      history.replaceState(null, '', location.pathname + '?share=1');
      return window.__gs.pickUpSharedFiles();
    });

    // Bestätigungsdialog mit Kostenhinweis, KI wurde NICHT aufgerufen
    await expect(page.locator('.modal', { hasText: 'verbraucht Guthaben' })).toBeVisible();
    const state = await page.evaluate(async () => ({
      pages: window.__gs.state.analyzeConfirm?.pages,
      analyzing: window.__gs.state.analyzing,
      inbox: (await (await caches.open('grocery-share-inbox')).keys()).length,
      search: location.search,
    }));
    expect(state).toEqual({ pages: 1, analyzing: false, inbox: 0, search: '' });
  });

  test('Service Worker nimmt den POST des Teilen-Ziels an und leitet in die App', async ({ page }) => {
    await gotoApp(page);
    // auf einen aktiven SW warten (nur der fängt den POST ab)
    await page.evaluate(() => navigator.serviceWorker.ready);
    const result = await page.evaluate(async (png) => {
      const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
      const fd = new FormData();
      fd.append('files', new File([bytes], 'kassenbon.pdf', { type: 'application/pdf' }));
      const res = await fetch('./share-target', { method: 'POST', body: fd, redirect: 'manual' });
      const cache = await caches.open('grocery-share-inbox');
      const keys = await cache.keys();
      const stored = keys.length ? await cache.match(keys[0]) : null;
      return {
        redirected: res.type === 'opaqueredirect' || res.redirected || res.status === 303,
        stored: keys.length,
        type: stored?.headers.get('content-type'),
        name: decodeURIComponent(stored?.headers.get('x-shared-name') || ''),
      };
    }, TINY_PNG);
    expect(result).toEqual({ redirected: true, stored: 1, type: 'application/pdf', name: 'kassenbon.pdf' });
  });
});

test.describe('Persistenz', () => {
  test('Bons überleben einen Reload', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'ALDI', items: [item({ name: 'Milch', priceCents: 119, priceInput: '1,19' })] });
    await page.reload();
    await page.waitForSelector('.screen.home');
    await expect(page.locator('.receipt-row').first()).toContainText('ALDI');
  });
});

test.describe('Guthaben', () => {
  test('Guthaben setzen zeigt Karte mit Bon-Schätzung auf der Startseite', async ({ page }) => {
    await gotoApp(page);
    // Zwei analysierte Bons als Schätz-Basis (Ø 0,03 $) seeden
    await seedReceipt(page, { store: 'A', apiCost: { usd: 0.02, model: 'claude-opus-4-8', inputTokens: 1, outputTokens: 1 }, items: [item()] });
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    await seedReceipt(page, { store: 'B', apiCost: { usd: 0.04, model: 'claude-opus-4-8', inputTokens: 1, outputTokens: 1 }, items: [item()] });
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    // Guthaben über die Einstellungen setzen
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    await page.locator('.credit-block input').first().fill('3');
    await page.locator('.credit-case .btn', { hasText: 'Übernehmen' }).click();
    await page.locator('.topbar .iconbtn').click();
    // Karte: 3 $ Rest, Ø 0,03 $ → ca. 100 Bons
    const card = page.locator('.credit-card');
    await expect(card).toContainText('Guthaben ≈ 3,00 $');
    await expect(card).toContainText('ca. 100 Bons');
    // Überlebt Reload (persistiert)
    await page.reload();
    await page.waitForSelector('.screen.home');
    await expect(page.locator('.credit-card')).toContainText('3,00 $');
  });

  test('manuelle Korrektur rechnet die Kosten aller alten Bons nach', async ({ page }) => {
    await gotoApp(page);
    // Bon mit 0,05 $ Analysekosten; Anker 5 $, davon laut Listenpreis 0,05 $ weg
    await seedReceipt(page, {
      store: 'REWE',
      apiCost: { usd: 0.05, model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 100 },
      items: [item()],
    });
    await page.evaluate(() => {
      const s = window.__gs.state;
      s.credit = { anchorUsd: 5, anchorAt: 1, spentUsd: 0.05, costFactor: 1 };
      s.screen = 'home';
    });
    // Bon-Liste zeigt zunächst den Listenpreis
    await expect(page.locator('.rr-api').first()).toContainText('5 ¢');

    // Echter Stand laut Console: 4,90 $ → doppelt so teuer wie geschätzt
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    await page.locator('.credit-case').nth(1).locator('input').fill('4,90');
    await page.locator('.credit-case .btn', { hasText: 'Korrigieren' }).click();

    // Faktor 2 wird angezeigt, Guthaben trifft exakt den eingetragenen Wert
    await expect(page.locator('.credit-status')).toContainText('Faktor 2');
    await expect(page.locator('.credit-status')).toContainText('4,90 $');
    await page.locator('.topbar .iconbtn').click();
    await expect(page.locator('.credit-card')).toContainText('4,90 $');
    // und der alte Bon ist rückwirkend nachgerechnet (5 ¢ → 10 ¢)
    await expect(page.locator('.rr-api').first()).toContainText('10 ¢');

    // Rohwert bleibt unangetastet — die Korrektur ist verlustfrei
    const raw = await page.evaluate(() => ({
      receiptRaw: window.__gs.state.receipts[0].apiCost.usd,
      factor: window.__gs.state.credit.costFactor,
    }));
    expect(raw.receiptRaw).toBe(0.05);
    expect(raw.factor).toBeCloseTo(2, 6); // exakter Quotient, keine gerundete Zahl
  });

  test('gelernte Kalibrierung gilt für neue Bons und überlebt einen neuen Anker', async ({ page }) => {
    await gotoApp(page);
    // Kalibrierung steht bereits (Faktor 2 gelernt)
    await page.evaluate(() => {
      window.__gs.state.credit = { anchorUsd: 5, anchorAt: 1, spentUsd: 0.05, costFactor: 2 };
    });
    // NEUER Bon nach der Korrektur → wird ebenfalls mit Faktor 2 angezeigt
    await seedReceipt(page, {
      store: 'EDEKA',
      apiCost: { usd: 0.03, model: 'claude-opus-4-8', inputTokens: 1000, outputTokens: 100 },
      items: [item()],
    });
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    await expect(page.locator('.rr-api').first()).toContainText('6 ¢'); // 3 ¢ roh × 2

    // Aufladung per „Setzen" — die Kalibrierung darf NICHT verloren gehen
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    await page.locator('.credit-block input').first().fill('20');
    await page.locator('.credit-case .btn', { hasText: 'Übernehmen' }).click();
    await expect(page.locator('.credit-status')).toContainText('Faktor 2');
    expect(await page.evaluate(() => window.__gs.state.credit.costFactor)).toBe(2);

    // ... lässt sich aber bewusst verwerfen
    await page.locator('.credit-status .linkbtn').click();
    await page.locator('.modal .btn-danger').click();
    await expect(page.locator('.credit-status')).not.toContainText('Faktor');
    expect(await page.evaluate(() => window.__gs.state.credit.costFactor)).toBe(1);
    await page.locator('.topbar .iconbtn').click();
    await expect(page.locator('.rr-api').first()).toContainText('3 ¢'); // wieder Listenpreis
  });
});

test.describe('KI-Kosten', () => {
  test('gespeicherte API-Kosten erscheinen in Bon-Liste und Auswertung', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      apiCost: { usd: 0.012, model: 'claude-opus-4-8', inputTokens: 2000, outputTokens: 80 },
      items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })],
    });
    // Auswertung zeigt Kosten + Tokens
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-api')).toContainText('KI-Analyse: ≈ 1,2 ¢');
    await expect(page.locator('.sum-api')).toContainText('Tokens');
    // Bon-Liste auf Home zeigt Kosten
    await page.locator('.screen.summary .btn-primary').click();
    await expect(page.locator('.receipt-row .rr-api').first()).toContainText('KI ≈ 1,2 ¢');
  });
});

test.describe('Gäste', () => {
  // Legt Tjure als Gast an und kehrt auf die Startseite zurück.
  async function addGuest(page, name = 'Tjure') {
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Personen' }).click();
    await page.locator('.acc-body input[placeholder="Neue Person …"]').fill(name);
    await page.locator('.acc-body .iconbtn.accent').click();
    await page.locator('.topbar .iconbtn').click();
  }

  test('ein neuer Gast taucht erst auf, wenn er am Bon dazugeschaltet wird', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page);
    // Gast ist angelegt, aber nicht in der festen Besetzung
    const persons = await page.evaluate(() => window.__gs.state.settings.persons.map((p) => [p.name, !!p.optional]));
    expect(persons).toEqual([['Tom', false], ['Tara', false], ['Tjure', true]]);

    await seedReceipt(page, { store: 'REWE', items: [item({ priceCents: 900, priceInput: '9,00' })] });
    // Review zeigt die Dabei-Zeile; Tjure ist noch draußen
    await expect(page.locator('.who-row.guest-row')).toContainText('Tjure');
    await expect(page.locator('.split-btns button')).toHaveCount(4); // Tom, Tara, teilen, %

    // Auswertung: nur zwei Personen-Spalten, keine leere Gast-Spalte
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table thead th')).toHaveCount(3);
    await expect(page.locator('.sum-table thead')).not.toContainText('Tjure');
  });

  test('dazugeschaltet rechnet der Gast mit und geteilte Posten gehen auf drei', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ priceCents: 900, priceInput: '9,00' })] });

    await page.locator('.who-row.guest-row .chip-btn', { hasText: 'Tjure' }).click();
    // 900 ct geteilt durch drei
    await expect(page.locator('.split-btns button')).toHaveCount(5);
    const split = await page.evaluate(() => window.__gs.state.receipts[0].items[0].split);
    expect(split.p1 + split.p2 + split[Object.keys(split)[2]]).toBe(100);

    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table thead th')).toHaveCount(4);
    await expect(page.locator('.sum-table thead')).toContainText('Tjure');
    const foot = page.locator('.sum-table tfoot td.num');
    await expect(foot.nth(0)).toHaveText('3,00 €');
    await expect(foot.nth(2)).toHaveText('3,00 €');
  });

  test('Monatsübersicht zeigt den Gast nur im Monat seiner Teilnahme', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page);
    const monat = new Date().toISOString().slice(0, 7);
    // Bon ohne Gast, abgeschlossen
    await seedReceipt(page, { store: 'A', items: [item({ priceCents: 600, priceInput: '6,00' })] });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await page.locator('.screen.summary .btn-primary').click();
    await page.locator('.tile', { hasText: 'Monats' }).click();
    await expect(page.locator('.screen.month .sum-table thead')).not.toContainText('Tjure');

    // Zweiter Bon MIT Gast im selben Monat
    await page.locator('.topbar .iconbtn').click();
    await seedReceipt(page, { store: 'B', items: [item({ priceCents: 900, priceInput: '9,00' })] });
    await page.locator('.who-row.guest-row .chip-btn', { hasText: 'Tjure' }).click();
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await page.locator('.screen.summary .btn-primary').click();
    await page.locator('.tile', { hasText: 'Monats' }).click();
    await expect(page.locator('.screen.month .sum-table thead')).toContainText('Tjure');
    // der 50:50-Bon bleibt trotz Gast im Monat eine "teilen"-Zeile
    await expect(page.locator('.screen.month .sum-table')).toContainText('Einkaufen teilen');
    expect(monat).toBeTruthy();
  });

  test('Gast lässt sich in den Einstellungen auf „immer" stellen', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page);
    await page.locator('.home-head .iconbtn').click(); // Akkordeon ist von addGuest noch offen
    const mode = page.locator('.cat-row .who-mode').nth(2);
    await expect(mode).toHaveValue('guest');
    await mode.selectOption('fixed');
    await expect(mode).toHaveValue('fixed');
    await page.locator('.topbar .iconbtn').click();
    // jetzt ist er bei neuen Bons automatisch dabei
    await seedReceipt(page, { store: 'REWE', items: [item()] });
    await expect(page.locator('.split-btns button')).toHaveCount(5);
  });

  test('„nur gezielt" (Haustier): nie beim Teilen/Pfand, nur explizit, Spalte nur wenn nötig', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page, 'Loki');
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.cat-row .who-mode').nth(2).selectOption('explicit');
    await page.locator('.topbar .iconbtn').click();
    await seedReceipt(page, {
      store: 'Fressnapf',
      items: [
        item({ name: 'Brot', priceCents: 300, priceInput: '3,00', split: { p1: 50, p2: 50 } }),
        item({ name: 'Pfand', priceCents: 25, priceInput: '0,25', kind: 'deposit' }),
      ],
    });
    // Loki ist ohne „Dabei" wählbar, teilen bleibt 50:50 zwischen Tom & Tara
    const btns = page.locator('.split-btns').first().locator('button');
    await expect(btns).toHaveText(['Tom', 'Tara', 'Loki', '50:50', '%']);
    await expect(page.locator('.who-row.guest-row')).toHaveCount(0);
    await expect(page.locator('.payer-row')).not.toContainText('Loki');
    // Auswertung ohne Loki-Zuordnung: keine Loki-Spalte
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table thead')).not.toContainText('Loki');
    await expect(page.locator('.sum-table tfoot td.num')).toHaveText(['1,63 €', '1,62 €']);
    // Hundefutter explizit an Loki → Spalte erscheint, Teilen/Pfand bleibt bei Tom & Tara
    await page.evaluate(() => {
      const r = window.__gs.state.receipts[0];
      r.items.push({ id: 'futter', name: 'Hundefutter', qty: 1, priceCents: 500, priceInput: '5,00',
        categoryId: 'einkaufen', split: { p1: 0, p2: 0, [window.__gs.state.settings.persons[2].id]: 100 }, kind: 'normal' });
    });
    await expect(page.locator('.sum-table thead')).toContainText('Loki');
    await expect(page.locator('.sum-table tfoot td.num')).toHaveText(['1,63 €', '1,62 €', '5,00 €']);
  });

  test('%-Editor zeigt nur die am Bon Beteiligten, keine abwesenden Gäste', async ({ page }) => {
    await gotoApp(page);
    await addGuest(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ priceCents: 900, priceInput: '9,00' })] });
    await page.locator('.split-btns button').last().click();
    await expect(page.locator('.split-slider-row')).toHaveCount(2);
    await expect(page.locator('.modal')).not.toContainText('Tjure');
    await page.locator('.modal .btn-ghost').click();
    // dazugeschaltet → erscheint auch im Editor
    await page.locator('.who-row.guest-row .chip-btn', { hasText: 'Tjure' }).click();
    await page.locator('.split-btns button').last().click();
    await expect(page.locator('.split-slider-row')).toHaveCount(3);
    await expect(page.locator('.modal')).toContainText('Tjure');
  });

  test('später fest angelegte Person lässt sich an einen alten Bon hängen', async ({ page }) => {
    await gotoApp(page);
    // alter Bon: nur Tom & Tara beteiligt, schon abgeschlossen
    await seedReceipt(page, { store: 'ALT', items: [item({ priceCents: 900, priceInput: '9,00' })] });
    await page.evaluate(() => { window.__gs.state.receipts[0].status = 'final'; window.__gs.state.screen = 'home'; });
    // neue Person, sofort auf „immer"
    await addGuest(page);
    await page.evaluate(() => { delete window.__gs.state.settings.persons[2].optional; });
    // alter Bon bleibt unverändert …
    await page.evaluate(() => { window.__gs.state.currentId = window.__gs.state.receipts[0].id; window.__gs.state.screen = 'review'; });
    await page.waitForSelector('.screen.review');
    await expect(page.locator('.split-btns button')).toHaveCount(4);
    // … aber die feste Person ist über „Dabei:" zuschaltbar
    const chip = page.locator('.who-row.guest-row .chip-btn', { hasText: 'Tjure' });
    await expect(chip).toBeEnabled();
    await expect(chip).toContainText('+ Tjure');
    await chip.click();
    await expect(page.locator('.split-btns button')).toHaveCount(5);
    // und eine feste Person lässt sich an einem Bon auch abwählen
    await page.locator('.who-row.guest-row .chip-btn', { hasText: 'Tara' }).click();
    await expect(page.locator('.split-btns button')).toHaveCount(4);
  });

  test('Personen per Griff umsortieren ändert die Spaltenreihenfolge', async ({ page }) => {
    await gotoApp(page);
    // Altbestand ohne gespeicherten Zahler → Zahler darf sich durchs Umsortieren nicht ändern
    await page.evaluate(() => { const r = window.__gs.newDraft({ store: 'ALT' }); delete r.paidBy; });
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Personen' }).click();
    const grips = page.locator('.person-row .rr-grip');
    const g = await grips.nth(0).boundingBox();
    const t = await page.locator('.person-row').nth(1).boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, t.y + t.height - 2, { steps: 6 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.__gs.state.settings.persons.map((p) => p.name))).toEqual(['Tara', 'Tom']);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('gs_settings')).persons.map((p) => p.name));
    expect(stored).toEqual(['Tara', 'Tom']);
    expect(await page.evaluate(() => window.__gs.state.receipts.find((r) => r.store === 'ALT').paidBy)).toBe('p1');
    await page.locator('.topbar .iconbtn').click();
    await seedReceipt(page, { store: 'REWE', items: [item()] });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-table thead th').nth(1)).toHaveText(/Tara/i);
  });
});

test.describe('Netto-Bons (MwSt. aufschlagen)', () => {
  test('Umschalten rechnet die Positionen brutto und zeigt den Satz je Position', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'METRO',
      items: [
        item({ name: 'Mehl', priceCents: 1000, priceInput: '10,00', vatRate: 7 }),
        item({ id: 'pos_b', name: 'Spülmittel', priceCents: 1000, priceInput: '10,00', vatRate: 19 }),
      ],
    });
    // Default ist brutto — keine Steuer-Marker
    await expect(page.locator('.item-badges .vat-pick')).toHaveCount(0);
    await expect(page.locator('.meta-check')).toContainText('20,00 €');

    // Auf netto umschalten
    await page.locator('.price-mode .chip-btn', { hasText: 'netto' }).click();
    await expect(page.locator('.item-badges .vat-pick')).toHaveCount(2);
    await expect(page.locator('.item-badges').first()).toContainText('netto 10,00 € → brutto 10,70 €');
    await expect(page.locator('.item-badges').nth(1)).toContainText('brutto 11,90 €');
    await expect(page.locator('.vat-sum')).toContainText('Netto 20,00 €');
    await expect(page.locator('.vat-sum')).toContainText('MwSt. 2,60 €');
    await expect(page.locator('.vat-sum')).toContainText('Brutto 22,60 €');

    // Satz einer Position korrigieren → Summen ziehen nach
    await page.locator('.item-badges .vat-pick').first().selectOption('19');
    await expect(page.locator('.vat-sum')).toContainText('Brutto 23,80 €');

    // Auswertung rechnet mit Brutto
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    await expect(page.locator('.sum-total')).toHaveText('23,80 €');
    const foot = page.locator('.sum-table tfoot td.num');
    await expect(foot.nth(0)).toHaveText('11,90 €');
  });

  test('zurück auf brutto lässt die Beträge wie eingegeben', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'METRO', netPrices: true,
      items: [item({ name: 'Mehl', priceCents: 1000, priceInput: '10,00', vatRate: 19 })],
    });
    await expect(page.locator('.meta-check')).toContainText('11,90 €');
    await page.locator('.price-mode .chip-btn', { hasText: 'brutto' }).click();
    await expect(page.locator('.item-badges .vat-pick')).toHaveCount(0);
    await expect(page.locator('.meta-check')).toContainText('10,00 €');
  });

  test('Position ohne erkannten Satz wird markiert statt geraten', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'METRO', netPrices: true,
      items: [item({ name: 'Unbekannt', priceCents: 1000, priceInput: '10,00' })],
    });
    // 0 % → Warn-Chip, Betrag unverändert (kein stiller Aufschlag)
    await expect(page.locator('.item-badges .chip-warn')).toContainText('MwSt.');
    await expect(page.locator('.item-badges').first()).toContainText('brutto 10,00 €');
  });
});

test.describe('Modellauswahl & Kostenprognose', () => {
  test('Liste zeigt je Modell die Prognose aus der eigenen Historie', async ({ page }) => {
    await gotoApp(page);
    // Eine Analyse als Basis: 1 Mio Input-Tokens mit Opus → 5,00 $ pro Bon
    await seedReceipt(page, {
      store: 'REWE',
      apiCost: { usd: 5, model: 'claude-opus-4-8', inputTokens: 1000000, outputTokens: 0 },
      items: [item()],
    });
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();

    const opus = page.locator('.model-opt', { hasText: 'Opus 4.8' });
    await expect(opus.locator('.mo-cost')).toContainText('5,00 $');
    await expect(opus.locator('.mo-sub')).toContainText('mit diesem Modell');
    // Haiku ist billiger — Prognose zieht nach, Basis ist die Gesamt-Historie
    const haiku = page.locator('.model-opt', { hasText: 'Haiku' });
    await expect(haiku.locator('.mo-cost')).toContainText('1,00 $');
    await expect(haiku.locator('.mo-sub')).toContainText('bisherigen Analysen');
  });

  test('ohne Historie steht keine erfundene Zahl da', async ({ page }) => {
    await gotoApp(page);
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    await expect(page.locator('.model-opt').first().locator('.mo-cost')).toHaveText('–');
    await expect(page.locator('.model-opt').first().locator('.mo-sub')).toContainText('noch keine Analyse');
  });

  test('ein von der API gemeldetes neues Modell ist sofort wählbar', async ({ page }) => {
    await gotoApp(page);
    // Katalog setzen, wie ihn refreshModels nach GET /v1/models ablegen würde
    await page.evaluate(() => {
      window.__gs.state.modelCatalog = {
        fetchedAt: Date.now(),
        models: [
          { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', line: 'opus', createdAt: '2026-09-21T00:00:00Z', deprecated: false },
          { id: 'claude-opus-4-8', name: 'Claude Opus 4.8', line: 'opus', createdAt: '2026-01-01T00:00:00Z', deprecated: true },
        ],
      };
    });
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    const opts = page.locator('.model-opt');
    await expect(opts).toHaveCount(2);
    await expect(opts.first()).toContainText('Claude Opus 5.5');   // neueste zuerst
    await expect(opts.nth(1)).toContainText('veraltet');

    // auswählbar und persistiert
    await opts.first().locator('input').check();
    expect(await page.evaluate(() => window.__gs.state.settings.model)).toBe('claude-opus-5-5');
    await page.reload();
    await page.waitForSelector('.screen.home');
    expect(await page.evaluate(() => window.__gs.state.settings.model)).toBe('claude-opus-5-5');
  });

  test('Guthaben-Einstellungen trennen Aufladen und Korrektur', async ({ page }) => {
    await gotoApp(page);
    await page.locator('.home-head .iconbtn').click();
    await page.locator('.acc-head', { hasText: 'Claude-KI' }).click();
    // Vor dem ersten Anker gibt es nur den Auflade-Fall
    await expect(page.locator('.credit-case')).toHaveCount(1);
    await expect(page.locator('.credit-case').first()).toContainText('Aufgeladen');
    await page.locator('.credit-case input').first().fill('5');
    await page.locator('.credit-case .btn', { hasText: 'Übernehmen' }).click();
    // Danach beide Fälle, klar benannt
    await expect(page.locator('.credit-case')).toHaveCount(2);
    await expect(page.locator('.credit-case').nth(1)).toContainText('Zahl stimmt nicht');
  });
});

test.describe('Startseite & Verlauf', () => {
  // Legt n Bons an und landet wieder auf der Startseite.
  async function seedMany(page, n) {
    await page.evaluate((count) => {
      for (let i = 0; i < count; i++) {
        window.__gs.newDraft({ store: `Markt ${i + 1}`, totalCents: (i + 1) * 100 });
      }
      window.__gs.state.currentId = null;
      window.__gs.state.screen = 'home';
    }, n);
  }

  test('kein Personen-Untertitel mehr im Kopf', async ({ page }) => {
    await gotoApp(page);
    await expect(page.locator('.app-title')).toHaveText('Grocery Share');
    await expect(page.locator('.app-sub')).toHaveCount(0);
  });

  test('Startseite zeigt höchstens fünf Bons', async ({ page }) => {
    await gotoApp(page);
    await seedMany(page, 8);
    await expect(page.locator('.screen.home .receipt-row')).toHaveCount(5);
    // der neueste zuerst
    await expect(page.locator('.screen.home .receipt-row').first()).toContainText('Markt 8');
    await expect(page.locator('.screen.home .btn', { hasText: 'Ganzer Verlauf' })).toContainText('8 Bons');
  });

  test('zwischen letzter Bon-Zeile und Verlaufs-Button bleibt Abstand', async ({ page }) => {
    await gotoApp(page);
    await seedMany(page, 8);
    const last = await page.locator('.screen.home .receipt-row').last().boundingBox();
    const btn = await page.locator('.screen.home .btn', { hasText: 'Ganzer Verlauf' }).boundingBox();
    expect(btn.y - (last.y + last.height)).toBeGreaterThanOrEqual(8);
  });

  test('bei wenigen Bons gibt es keinen Verlaufs-Button', async ({ page }) => {
    await gotoApp(page);
    await seedMany(page, 3);
    await expect(page.locator('.screen.home .receipt-row')).toHaveCount(3);
    await expect(page.locator('.screen.home .btn', { hasText: 'Ganzer Verlauf' })).toHaveCount(0);
  });

  test('der Verlauf zeigt alle Bons und führt in den Bon', async ({ page }) => {
    await gotoApp(page);
    await seedMany(page, 8);
    await page.locator('.screen.home .btn', { hasText: 'Ganzer Verlauf' }).click();
    await page.waitForSelector('.screen.history');
    await expect(page.locator('.topbar-title')).toHaveText('Alle Bons');
    await expect(page.locator('.screen.history .receipt-row')).toHaveCount(8);

    // ein Bon aus dem Verlauf lässt sich öffnen
    await page.locator('.screen.history .receipt-row', { hasText: 'Markt 1' }).click();
    await page.waitForSelector('.screen.review');
    // und der Zurück-Weg führt auf die Startseite
    await page.locator('.topbar .iconbtn').click();
    await page.waitForSelector('.screen.home');
  });
});

test.describe('Positionskarte', () => {
  const LANG = 'Alpenhain Bayerischer Obazda Classic Brotaufstrich 125g';

  test('langer Artikelname ist vollständig lesbar statt abgeschnitten', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ name: LANG, priceCents: 229, priceInput: '2,29' })] });
    const name = page.locator('.item-name').first();
    await expect(name).toHaveValue(LANG);
    // Das Feld wächst auf die Texthöhe — nichts wird weggeschnitten
    const fits = await name.evaluate((el) => el.scrollHeight <= el.clientHeight + 1);
    expect(fits).toBe(true);
    const lines = await name.evaluate((el) => el.clientHeight / parseFloat(getComputedStyle(el).lineHeight));
    expect(lines).toBeGreaterThan(1); // bricht tatsächlich um
  });

  test('wächst beim Tippen mit und bleibt beim Kürzen kompakt', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })] });
    const name = page.locator('.item-name').first();
    const small = await name.evaluate((el) => el.clientHeight);
    await name.fill(LANG);
    const big = await name.evaluate((el) => el.clientHeight);
    expect(big).toBeGreaterThan(small);
    await name.fill('Brot');
    expect(await name.evaluate((el) => el.clientHeight)).toBe(small);
  });

  test('eingefügte Zeilenumbrüche landen nicht im Namen', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })] });
    const name = page.locator('.item-name').first();
    await name.fill('Bio Vollmilch\n3,8% Fett');
    await name.dispatchEvent('change');
    await expect(name).toHaveValue('Bio Vollmilch 3,8% Fett');
  });

  test('Pfand sitzt in der Kategorie-Auswahl — eine Zeile weniger je Position', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ name: 'Brot', priceCents: 300, priceInput: '3,00' })] });
    // Unauffällige Position: gar keine Badge-Zeile
    await expect(page.locator('.item-badges')).toHaveCount(0);

    // Über die Kategorie zu Pfand wechseln
    await page.locator('.cat-select').first().selectOption('__pfand');
    expect(await page.evaluate(() => window.__gs.state.receipts[0].items[0].kind)).toBe('deposit');
    await expect(page.locator('.item-card .chip-accent')).toContainText('Pfand');
    await expect(page.locator('.split-btns')).toHaveCount(0); // Pfand wird immer geteilt

    // und wieder zurück in eine echte Kategorie
    await page.locator('.cat-select').first().selectOption('getraenke');
    const it = await page.evaluate(() => window.__gs.state.receipts[0].items[0]);
    expect([it.kind, it.categoryId]).toEqual(['normal', 'getraenke']);
    await expect(page.locator('.split-btns')).toHaveCount(1);
  });
});

test.describe('Eingetragen-Merker', () => {
  // Legt abgeschlossene Bons an (zwei davon bereits eingetragen).
  async function seedBooked(page) {
    await page.evaluate(() => {
      const mk = (store, cents, booked) => {
        const d = window.__gs.newDraft({ store, totalCents: cents });
        d.status = 'final';
        if (booked) { d.booked = true; d.bookedAt = Date.now(); }
      };
      mk('REWE', 2847, true);
      mk('EDEKA', 1299, false);
      mk('ALDI', 3410, false);
      window.__gs.state.currentId = null;
      window.__gs.state.screen = 'home';
    });
    await page.waitForSelector('.receipt-row');
  }

  test('Bon-Zeilen sind nach Status markiert und zählen den offenen Rest', async ({ page }) => {
    await gotoApp(page);
    await seedBooked(page);
    await expect(page.locator('.receipt-row.booked')).toHaveCount(1);
    await expect(page.locator('.receipt-row.unbooked')).toHaveCount(2);
    await expect(page.locator('.section-note')).toHaveText('2 noch einzutragen');
    // der Haken selbst zeigt den Zustand
    await expect(page.locator('.receipt-row.booked .rr-book')).toHaveClass(/on/);
    await expect(page.locator('.receipt-row.unbooked .rr-book').first()).not.toHaveClass(/on/);
  });

  test('Abhaken direkt aus der Liste, ohne den Bon zu öffnen', async ({ page }) => {
    await gotoApp(page);
    await seedBooked(page);
    const aldi = page.locator('.receipt-row', { hasText: 'ALDI' });
    await expect(aldi).toHaveClass(/unbooked/);
    await aldi.locator('.rr-book').click();
    // Bon bleibt zu, Markierung sitzt
    await expect(page.locator('.screen.home')).toBeVisible();
    await expect(aldi).toHaveClass(/booked/);
    await expect(page.locator('.section-note')).toHaveText('1 noch einzutragen');

    // ... und lässt sich wieder zurücknehmen
    await aldi.locator('.rr-book').click();
    await expect(aldi).toHaveClass(/unbooked/);
    await expect(page.locator('.section-note')).toHaveText('2 noch einzutragen');
  });

  test('Merker überlebt einen Reload und merkt sich das Datum', async ({ page }) => {
    await gotoApp(page);
    await seedBooked(page);
    await page.locator('.receipt-row', { hasText: 'EDEKA' }).locator('.rr-book').click();
    await page.reload();
    await page.waitForSelector('.screen.home');
    await expect(page.locator('.receipt-row', { hasText: 'EDEKA' })).toHaveClass(/booked/);
    const edeka = await page.evaluate(() => window.__gs.state.receipts.find((r) => r.store === 'EDEKA'));
    expect(edeka.booked).toBe(true);
    expect(typeof edeka.bookedAt).toBe('number');
    // Beschriftung nennt das Datum
    await expect(page.locator('.receipt-row', { hasText: 'EDEKA' }).locator('.rr-book'))
      .toHaveAttribute('title', /Eingetragen am \d{2}\.\d{2}\.\d{4}/);
  });

  test('Abhaken geht auch aus der Auswertung heraus', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, { store: 'REWE', items: [item({ priceCents: 300, priceInput: '3,00' })] });
    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    const btn = page.locator('.book-btn');
    await expect(btn).toHaveText('Eingetragen?');
    await btn.click();
    await expect(btn).toHaveText('Eingetragen');
    await expect(btn).toHaveClass(/on/);
    expect(await page.evaluate(() => window.__gs.state.receipts[0].booked)).toBe(true);
  });

  test('alles eingetragen → grüner Hinweis statt Zähler', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const d = window.__gs.newDraft({ store: 'REWE', totalCents: 500 });
      d.status = 'final'; d.booked = true; d.bookedAt = Date.now();
      window.__gs.state.currentId = null;
      window.__gs.state.screen = 'home';
    });
    await page.waitForSelector('.receipt-row');
    await expect(page.locator('.section-note')).toHaveText('alle eingetragen');
    await expect(page.locator('.section-note')).toHaveClass(/ok/);
  });
});

test.describe('Wer hat bezahlt', () => {
  test('Standard ist Tom und steht als Chip in der Bon-Zeile', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const d = window.__gs.newDraft({ store: 'REWE', totalCents: 1000 });
      d.status = 'final';
      window.__gs.state.currentId = null;
      window.__gs.state.screen = 'home';
    });
    await page.waitForSelector('.receipt-row');
    expect(await page.evaluate(() => window.__gs.state.receipts[0].paidBy)).toBe('p1');
    await expect(page.locator('.receipt-row .chip-payer')).toHaveText('Tom');
  });

  test('Zahler umstellen ändert die Aufteilung nicht', async ({ page }) => {
    await gotoApp(page);
    await seedReceipt(page, {
      store: 'REWE',
      items: [item({ name: 'Milch', priceCents: 900, priceInput: '9,00' })],
    });
    const row = page.locator('.who-row.payer-row');
    await expect(row.locator('.chip-btn.active')).toHaveText('Tom');

    await page.locator('.review-actions .btn-primary').click();
    await page.waitForSelector('.screen.summary');
    const before = await page.evaluate(() => window.__gs.state.receipts[0].items[0].split);
    const totals = await page.locator('.sum-table tfoot td.num').allInnerTexts();
    await expect(page.locator('.sum-payer')).toContainText('Bezahlt von Tom');

    // zurück ins Review, Zahler auf Tara
    await page.evaluate(() => { window.__gs.state.screen = 'review'; });
    await page.waitForSelector('.screen.review');
    await row.locator('.chip-btn', { hasText: 'Tara' }).click();
    await expect(row.locator('.chip-btn.active')).toHaveText('Tara');
    expect(await page.evaluate(() => window.__gs.state.receipts[0].paidBy)).toBe('p2');

    // Split und Auswertung bleiben identisch — der Zahler ist nur Information
    expect(await page.evaluate(() => window.__gs.state.receipts[0].items[0].split)).toEqual(before);
    await page.evaluate(() => { window.__gs.state.screen = 'summary'; });
    await page.waitForSelector('.screen.summary');
    expect(await page.locator('.sum-table tfoot td.num').allInnerTexts()).toEqual(totals);
    await expect(page.locator('.sum-payer')).toContainText('Bezahlt von Tara');
  });

  test('Monatsübersicht zeigt, wer wie viel ausgelegt hat', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const mk = (store, cents, paidBy) => {
        const d = window.__gs.newDraft({ store, totalCents: cents, paidBy });
        d.status = 'final';
        d.date = new Date().toISOString().slice(0, 10);
      };
      mk('REWE', 1000, 'p1');
      mk('EDEKA', 2500, 'p2');
      mk('ALDI', 500, 'p1');
      window.__gs.state.currentId = null;
      window.__gs.state.screen = 'month';
    });
    await page.waitForSelector('.screen.month');
    const paid = page.locator('.paid-row');
    await expect(paid).toContainText('Tom 15,00 €');
    await expect(paid).toContainText('Tara 25,00 €');
  });
});


test.describe('Datum nicht erkennbar', () => {
  test('KI ohne Datum → heute eingetragen + Hinweis, verschwindet nach Korrektur', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const r = window.__gs.buildDraftFromAnalysis({ store: 'REWE', date: '', total: 1, items: [], notes: '', netPrices: false });
      window.__gs.state.currentId = r.id;
      window.__gs.state.screen = 'review';
    });
    await page.waitForSelector('.screen.review');
    const today = new Date().toISOString().slice(0, 10);
    await expect(page.locator('input[type=date]')).toHaveValue(today);
    await expect(page.locator('.date-missing')).toContainText('Kaufdatum');
    await page.locator('input[type=date]').fill('2026-11-01');
    await page.locator('input[type=date]').dispatchEvent('change');
    await expect(page.locator('.date-missing')).toHaveCount(0);
    expect(await page.evaluate(() => window.__gs.state.receipts[0].dateMissing)).toBeUndefined();
  });

  test('mit erkanntem Datum kein Hinweis', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const r = window.__gs.buildDraftFromAnalysis({ store: 'REWE', date: '2026-10-30', total: 1, items: [], notes: '', netPrices: false });
      window.__gs.state.currentId = r.id;
      window.__gs.state.screen = 'review';
    });
    await page.waitForSelector('.screen.review');
    await expect(page.locator('.date-missing')).toHaveCount(0);
  });
});

test.describe('Verlauf umsortieren', () => {
  test('Bon per Griff nach unten ziehen ändert die gespeicherte Reihenfolge', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      ['C', 'B', 'A'].forEach((store) => window.__gs.newDraft({ store, date: '2026-11-01' }));
      window.__gs.state.screen = 'history';
    });
    const names = () => page.locator('.history .rr-name').allInnerTexts();
    await expect.poll(names).toEqual(['A', 'B', 'C']);
    const grip = page.locator('.history .rr-grip').first();
    const last = page.locator('.history .receipt-row').nth(2);
    const g = await grip.boundingBox();
    const t = await last.boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, t.y + t.height - 4, { steps: 8 });
    await page.mouse.up();
    await expect.poll(names).toEqual(['B', 'C', 'A']);
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('gs_receipts')).map((r) => r.store));
    expect(stored).toEqual(['B', 'C', 'A']);
  });
});

test.describe('Bon-Zeilen', () => {
  test('alle Zeilen gleich hoch, egal ob mit/ohne KI-Kosten oder Entwurf', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const a = window.__gs.newDraft({ store: 'METRO', totalCents: 127439, apiCost: { usd: 0.154, model: 'x', inputTokens: 1, outputTokens: 1 } });
      a.status = 'final';
      window.__gs.newDraft({ store: 'Fressnapf', totalCents: 3886 });
    });
    const heights = await page.locator('.home .receipt-row').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    expect(new Set(heights).size).toBe(1);
  });
});

test.describe('Startseite: Letzte Bons', () => {
  test('nach Einkaufsdatum sortiert, Warnung für offene Bons außerhalb der letzten fünf', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      const mk = (store, date, fin, booked) => { const r = window.__gs.newDraft({ store, date }); if (fin) r.status = 'final'; r.booked = booked; };
      mk('ALT-OFFEN', '2026-10-01', true, false);   // alt, nicht eingetragen
      mk('ALT-ENTWURF', '2026-10-02', false, true); // alt, Entwurf
      ['2026-11-05', '2026-11-01', '2026-11-04', '2026-11-03', '2026-11-02'].forEach((d, i) => mk('N' + d.slice(8), d, true, true));
    });
    await expect(page.locator('.home .rr-name')).toHaveText(['N05', 'N04', 'N03', 'N02', 'N01']);
    const warn = page.locator('.hidden-open');
    await expect(warn).toContainText('1 Entwurf');
    await expect(warn).toContainText('1 noch nicht eingetragen');
    await warn.click();
    await page.waitForSelector('.screen.history');
  });

  test('keine Warnung, wenn alles Offene sichtbar ist', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => { window.__gs.newDraft({ store: 'X', date: '2026-11-01' }); });
    await expect(page.locator('.home .rr-name')).toHaveText(['X']);
    await expect(page.locator('.hidden-open')).toHaveCount(0);
  });
});

test.describe('Eine Reihenfolge für Startseite und Verlauf', () => {
  test('manuelles Verschieben im Verlauf wirkt auch auf „Letzte Bons"', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      ['2026-11-01', '2026-11-02'].forEach((d) => { const r = window.__gs.newDraft({ store: 'B' + d.slice(8), date: d }); r.status = 'final'; r.booked = true; });
      window.__gs.state.screen = 'history';
    });
    await expect(page.locator('.history .rr-name')).toHaveText(['B02', 'B01']);
    const g = await page.locator('.history .rr-grip').first().boundingBox();
    const t = await page.locator('.history .receipt-row').nth(1).boundingBox();
    await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2, t.y + t.height - 4, { steps: 8 });
    await page.mouse.up();
    await expect(page.locator('.history .rr-name')).toHaveText(['B01', 'B02']);
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    await expect(page.locator('.home .rr-name')).toHaveText(['B01', 'B02']);
  });

  test('gleicher Tag: Uhrzeit entscheidet, Ändern der Uhrzeit sortiert neu ein', async ({ page }) => {
    await gotoApp(page);
    await page.evaluate(() => {
      window.__gs.newDraft({ store: 'Abend', date: '2026-12-01', time: '19:00' });
      window.__gs.newDraft({ store: 'Morgen', date: '2026-12-01', time: '08:00' });
    });
    await expect(page.locator('.home .rr-name')).toHaveText(['Abend', 'Morgen']);
    await page.evaluate(() => {
      const r = window.__gs.state.receipts.find((x) => x.store === 'Morgen');
      window.__gs.state.currentId = r.id; window.__gs.state.screen = 'review';
    });
    await page.waitForSelector('.screen.review');
    await page.locator('input[type=time]').fill('21:15');
    await page.locator('input[type=time]').dispatchEvent('change');
    await page.evaluate(() => { window.__gs.state.screen = 'home'; });
    await expect(page.locator('.home .rr-name')).toHaveText(['Morgen', 'Abend']);
  });
});

test.describe('Viele Aufnahmen', () => {
  test('bis zu 20 Fotos je Bon, zusammen unter dem Upload-Limit', async ({ page }) => {
    test.setTimeout(90000);
    await gotoApp(page);
    await page.evaluate(async () => {
      window.__gs.state.settings.apiKey = 'test';
      // Rauschen komprimiert schlecht → Worst Case für die Dateigröße
      const c = document.createElement('canvas');
      c.width = 1500; c.height = 2000;
      const ctx = c.getContext('2d');
      const d = ctx.createImageData(c.width, c.height);
      for (let i = 0; i < d.data.length; i++) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
      ctx.putImageData(d, 0, 0);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
      const dt = new DataTransfer();
      for (let i = 0; i < 21; i++) dt.items.add(new File([blob], `bon${i}.jpg`, { type: 'image/jpeg' }));
      const input = document.querySelector('.home input[type=file][multiple]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change'));
    });
    await page.waitForFunction(() => !!window.__gs.state.analyzeConfirm, null, { timeout: 60000 });
    const res = await page.evaluate(() => {
      const c = window.__gs.state.analyzeConfirm;
      return { pages: c.pages, chars: c.preparedList.reduce((a, f) => a + f.base64.length, 0) };
    });
    expect(res.pages).toBe(20);
    expect(res.chars).toBeLessThanOrEqual(30_000_000);
  });
});
