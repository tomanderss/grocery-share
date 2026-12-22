// claude.js — Anbindung an die Claude-API (direkt aus dem Browser, raw fetch —
// kein SDK/Bundler in dieser App). Der API-Key kommt aus den Einstellungen und
// verlässt das Gerät nur Richtung api.anthropic.com. Der Header
// 'anthropic-dangerous-direct-browser-access' schaltet CORS für Browser-Aufrufe
// frei (bewusste Entscheidung: private Einzelnutzer-App mit eigenem Key).
//
// Zwei Funktionen:
//   analyzeReceipt(...)  — Bon-Bild/PDF → strukturierte Positionsliste
//   assistantChat(...)   — Konfigurations-Chat → { reply, actions[] }
// Beide nutzen Structured Outputs (output_config.format json_schema), damit die
// Antwort garantiert parsebares JSON ist.

import { log } from './debuglog.js';
import { predictRule, ruleDistributionLabel } from './rules.js';

const API_URL = 'https://api.anthropic.com/v1/messages';
const MODELS_URL = 'https://api.anthropic.com/v1/models?limit=1000';

// Verfügbare Modelle beim Anbieter abfragen — damit ein neu erschienenes Modell
// ohne App-Update auswählbar ist. Kostet nichts (kein Token-Verbrauch).
// Wirft nie: schlägt der Abruf fehl, bleibt die eingebaute Liste stehen.
export async function listModels(apiKey) {
  if (!apiKey) return null;
  const t0 = Date.now();
  try {
    const res = await fetch(MODELS_URL, {
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
    });
    if (!res.ok) {
      log('api', `models http ${res.status}`, { tookMs: Date.now() - t0 });
      return null;
    }
    const json = await res.json();
    log('api', 'models fetched', { tookMs: Date.now() - t0, count: json?.data?.length || 0 });
    return json?.data || [];
  } catch (e) {
    log('api', 'models fetch failed', { message: e?.message });
    return null;
  }
}

async function callClaude({ apiKey, body }) {
  const t0 = Date.now();
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });
  } catch (e) {
    log('api', 'network error', { message: e?.message });
    throw new Error('Keine Verbindung zur Claude-API. Bist du online?');
  }
  const tookMs = Date.now() - t0;
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch {}
    log('api', `http ${res.status}`, { tookMs, detail: detail.slice(0, 200) });
    if (res.status === 401) throw new Error('API-Key ungültig. Bitte in den Einstellungen prüfen.');
    if (res.status === 429) throw new Error('Rate-Limit erreicht. Bitte kurz warten und erneut versuchen.');
    if (res.status === 529) throw new Error('Claude-API ist gerade überlastet. Bitte gleich nochmal versuchen.');
    throw new Error(`Claude-API-Fehler (${res.status}). ${detail}`.trim());
  }
  const data = await res.json();
  log('api', 'ok', {
    tookMs,
    model: data.model,
    in: data.usage?.input_tokens,
    out: data.usage?.output_tokens,
    stop: data.stop_reason,
  });
  if (data.stop_reason === 'refusal') {
    throw new Error('Claude hat die Anfrage abgelehnt. Bitte anderes Bild versuchen.');
  }
  const text = (data.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
  if (data.stop_reason === 'max_tokens') {
    log('api', 'truncated at max_tokens');
  }
  try {
    return {
      data: JSON.parse(text),
      // Token-Verbrauch fürs Kosten-Tracking (js/cost.js); model = tatsächlich
      // benutztes Modell laut API-Antwort.
      usage: {
        model: data.model,
        inputTokens: data.usage?.input_tokens || 0,
        outputTokens: data.usage?.output_tokens || 0,
      },
    };
  } catch (e) {
    log('api', 'json parse failed', { head: text.slice(0, 120) });
    throw new Error('Antwort der KI war nicht lesbar. Bitte erneut versuchen.');
  }
}

// ── Bon-Analyse ───────────────────────────────────────────────────────────────
function extractionSchema(settings) {
  const categoryIds = settings.categories.map((c) => c.id);
  const assignments = ['shared', 'unknown', ...settings.persons.map((p) => p.id)];
  return {
    type: 'object',
    additionalProperties: false,
    required: ['store', 'date', 'time', 'total', 'items', 'notes', 'netPrices'],
    properties: {
      store: { type: 'string', description: 'Name des Geschäfts, z.B. REWE, EDEKA, Rossmann, ALDI. Leer wenn unlesbar.' },
      date: { type: 'string', description: 'Kaufdatum als YYYY-MM-DD, leer wenn unlesbar.' },
      time: { type: 'string', description: 'Uhrzeit des Einkaufs als HH:MM (24 h), leer wenn nicht auf dem Bon.' },
      total: { type: 'number', description: 'Zu zahlender Gesamtbetrag des Bons in Euro (nach allen Rabatten und Pfand).' },
      notes: { type: 'string', description: 'Kurzer Hinweis auf Unklarheiten (unleserliche Zeilen etc.), sonst leer.' },
      netPrices: {
        type: 'boolean',
        description: 'true, wenn die Artikelpreise auf dem Bon NETTO (ohne MwSt.) gedruckt sind und die Steuer erst am Bon-Ende aufgeschlagen wird — typisch für Großhandel wie METRO. false bei normalen Endkunden-Bons (REWE, EDEKA, ALDI, Rossmann …).',
      },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'qty', 'totalPrice', 'discount', 'vatRate', 'kind', 'categoryId', 'assignment'],
          properties: {
            name: { type: 'string', description: 'Artikelname wie auf dem Bon (lesbar aufbereitet).' },
            qty: { type: 'number', description: 'Menge/Stückzahl, 1 wenn nicht angegeben.' },
            totalPrice: { type: 'number', description: 'Gesamtpreis dieser Position in Euro NACH Artikelrabatt. Negativ bei Leergut/Pfandrückgabe und Gutschriften.' },
            discount: { type: 'number', description: 'Artikelrabatt in Euro, der bereits in totalPrice eingerechnet ist (positive Zahl). 0 wenn kein Rabatt auf diese Position.' },
            vatRate: { type: 'number', description: 'Umsatzsteuersatz dieser Position in Prozent (z.B. 7 oder 19). Nur bei netPrices=true füllen — sonst immer 0.' },
            kind: {
              type: 'string',
              enum: ['normal', 'deposit', 'deposit_return'],
              description: 'deposit = Pfand beim Kauf (z.B. "PFAND 0,25"), deposit_return = Pfandrückgabe/Leergut, sonst normal.',
            },
            categoryId: { type: 'string', enum: categoryIds },
            assignment: {
              type: 'string',
              enum: assignments,
              description: 'Vermutete Zuordnung: shared = beide teilen 50/50, Personen-ID wenn eindeutig einer Person zuzuordnen, unknown wenn unklar.',
            },
          },
        },
      },
    },
  };
}

function extractionPrompt(settings, ruleLines, fileCount = 1) {
  const cats = settings.categories.map((c) => `- ${c.id}: ${c.name}`).join('\n');
  const persons = settings.persons.map((p) => (p.explicitOnly
    ? `- ${p.id}: ${p.name} — NUR GEZIELT: ausschließlich Artikel, die eindeutig nur für ${p.name} sind (z.B. Tierfutter, Leckerlis, Tierbedarf). Bei „shared" zählt ${p.name} nie mit; im Zweifel NICHT ${p.name}.`
    : `- ${p.id}: ${p.name}`)).join('\n');
  const rules = ruleLines.length
    ? `\nBisher gelernte Zuordnungen (Produkt → Kategorie, Aufteilung). Nutze sie, um auch ähnliche neue Produkte im selben Stil zuzuordnen:\n${ruleLines.map((l) => `- ${l}`).join('\n')}`
    : '';
  const multiPage = fileCount > 1 ? `
MEHRTEILIGER BON — alle ${fileCount} Aufnahmen zeigen EINEN einzigen Bon (in Reihenfolge fotografiert, z.B. ein langer Bon in Abschnitten):
- Die Aufnahmen können sich am Übergang ÜBERLAPPEN: das Ende einer Aufnahme zeigt oft dieselben Zeilen wie der Anfang der nächsten. Prüfe jeden Übergang genau — identische Zeilen (gleicher Artikel, gleicher Preis, gleiche Reihenfolge) sind DIESELBE Position und kommen nur EINMAL in die Liste.
- Eine am Rand abgeschnittene Zeile steht meist vollständig auf der Nachbar-Aufnahme — nutze die besser lesbare Version.
- Ergebnis ist EINE fortlaufende Positionsliste und EIN Gesamtbetrag (steht üblicherweise nur auf der letzten Aufnahme).
` : '';
  return `Du analysierst einen deutschen Kassenbon (typisch REWE, EDEKA, Rossmann, ALDI, dm, Lidl).
${multiPage}
Extrahiere ALLE Positionen einzeln und vollständig:
- NETTO-BONS (Großhandel, z.B. METRO): Prüfe zuerst, ob die Artikelpreise NETTO gedruckt sind — Indizien: ein Steuerblock am Bon-Ende ("Netto", "MwSt", "USt", "Steuer", Aufteilung nach Sätzen), ein Kürzel/Suffix hinter jeder Artikelzeile (z.B. "A", "B", "1", "2", "*") plus eine Legende, die diesem Kürzel einen Prozentsatz zuordnet. Dann netPrices=true setzen, in totalPrice den NETTO-Betrag übernehmen (genau wie gedruckt, NICHT selbst hochrechnen) und je Position über das Kürzel den passenden Satz in vatRate eintragen (z.B. 7 oder 19). Steht kein Kürzel an einer Zeile, leite den Satz aus der Warenart ab (Lebensmittel meist 7, Non-Food meist 19) und vermerke das knapp in notes.
- Bei normalen Endkunden-Bons (Preise sind bereits Brutto): netPrices=false und vatRate immer 0 — auch wenn unten ein Steuerausweis steht.
- RABATTE — bei JEDER Position konsequent prüfen, nie eine überspringen: Gehe den Bon Zeile für Zeile durch. Jede Abzugszeile ("Rabatt", "RABATT", "AKTION", "Coupon", "Preisvorteil", "Treue", ein negativer Betrag o.ä.) direkt unter oder neben einem Artikel gehört zu GENAU diesem Artikel: rechne sie in dessen totalPrice ein (Preis NACH Rabatt) UND trage den Rabattbetrag als positives discount-Feld dieser Position ein. Rabattzeilen sind NIE eine eigene Position.
- Nur wenn ein Rabatt eindeutig für den GESAMTEN Einkauf gilt (z.B. "5% auf alles", Mitarbeiterrabatt, Coupon ohne Artikelbezug am Bon-Ende): lege dafür eine eigene Position an (Name z.B. "Gesamtrabatt 5%", negativer totalPrice, discount 0, kind normal, assignment shared).
- Pfand beim Kauf ("PFAND", "+PFAND 0,25") ist eine EIGENE Position mit kind=deposit (positiver Betrag).
- Pfandrückgabe/Leergut ("LEERGUT", "PFANDBON", negative Beträge) ist eine eigene Position mit kind=deposit_return (negativer Betrag).
- Gewichtsartikel (z.B. "0,486 kg x 2,99 €/kg") als eine Position mit dem Endpreis.
- Mehrfachpositionen ("2 x 1,29") als eine Position mit qty und Gesamtpreis.
- Die Summe aller totalPrice-Werte muss dem Bon-Gesamtbetrag entsprechen. Prüfe das; wenn es nicht aufgeht, beschreibe das Problem kurz in notes.

Kategorien (wähle die passendste je Position):
${cats}
Getränke (auch Säfte, Limo, Bier, Wein) gehören in die Getränke-Kategorie, falls vorhanden. Duschgel, Zahnpasta, Putzmittel, Küchenrolle etc. in Drogerie/Haushalt. Blumen, Geschenke, Zeitschriften und andere Einmalkäufe in Sonstiges. Alle normalen Lebensmittel in Einkaufen.

Personen:
${persons}
${rules}
Wenn du keine belastbare Vermutung zur Person hast: assignment=shared für typische gemeinsame Lebensmittel, sonst unknown.`;
}

// files: [{ base64, mediaType }, ...] — Bilder als image-Blocks, PDFs als
// document-Blocks. MEHRERE Dateien = mehrere Seiten/Fotos DESSELBEN Bons, die
// zu einer Positionsliste zusammengeführt werden (Überlapp-Deduplizierung
// passiert im Prompt). Rückgabe: { data, usage } (usage → Kosten-Tracking).
export async function analyzeReceipt({ settings, files, ruleLines }) {
  const blocks = files.flatMap((file, i) => {
    const source = { type: 'base64', media_type: file.mediaType, data: file.base64 };
    const block = file.mediaType === 'application/pdf'
      ? { type: 'document', source }
      : { type: 'image', source };
    return files.length > 1
      ? [{ type: 'text', text: `Aufnahme ${i + 1} von ${files.length}:` }, block]
      : [block];
  });
  const task = files.length > 1
    ? `Diese ${files.length} Aufnahmen zeigen EINEN EINZIGEN Kassenbon (mehrere Seiten/Abschnitte, in Reihenfolge fotografiert). Führe sie zu EINER Positionsliste zusammen.`
    : 'Analysiere diesen Kassenbon.';
  log('api', 'analyzeReceipt start', { model: settings.model, files: files.length });
  return callClaude({
    apiKey: settings.apiKey,
    body: {
      model: settings.model,
      // sehr lange Bons (viele Aufnahmen) brauchen mehr Platz für die Positionsliste
      max_tokens: files.length > 8 ? 32000 : 16000,
      system: extractionPrompt(settings, ruleLines, files.length),
      output_config: { format: { type: 'json_schema', schema: extractionSchema(settings) } },
      messages: [{
        role: 'user',
        content: [...blocks, { type: 'text', text: task }],
      }],
    },
  });
}

// ── Assistent-Chat ────────────────────────────────────────────────────────────
// Der Assistent kann die App-Konfiguration LIVE ändern: er antwortet mit reply
// (Anzeige) + actions (werden von app.js angewandt). Alle Felder sind required
// mit null-Union, damit das Schema Structured-Outputs-kompatibel bleibt.
function chatSchema(settings) {
  const categoryIds = settings.categories.map((c) => c.id);
  const personIds = settings.persons.map((p) => p.id);
  return {
    type: 'object',
    additionalProperties: false,
    required: ['reply', 'actions'],
    properties: {
      reply: { type: 'string', description: 'Antwort an den Nutzer, Deutsch, kurz und freundlich.' },
      actions: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['type', 'personId', 'name', 'categoryId', 'productName', 'split'],
          properties: {
            type: {
              type: 'string',
              enum: ['rename_person', 'add_person', 'remove_person', 'add_category', 'rename_category', 'remove_category', 'set_rule', 'remove_rule', 'set_default_category'],
            },
            personId: { anyOf: [{ type: 'string', enum: personIds }, { type: 'null' }] },
            name: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'Neuer Name (Person/Kategorie).' },
            categoryId: { anyOf: [{ type: 'string' }, { type: 'null' }], description: `Kategorie-ID. Bestehend: ${categoryIds.join(', ')} — bei add_category eine neue kurze ID aus Kleinbuchstaben.` },
            productName: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'Produktname für set_rule/remove_rule.' },
            split: {
              anyOf: [
                {
                  type: 'object',
                  additionalProperties: false,
                  required: personIds,
                  properties: Object.fromEntries(personIds.map((pid) => [pid, { type: 'number' }])),
                },
                { type: 'null' },
              ],
              description: 'Aufteilung in Prozent je Personen-ID (Summe 100), für set_rule.',
            },
          },
        },
      },
    },
  };
}

function chatSystemPrompt(settings, rules) {
  const persons = settings.persons.map((p) => `${p.id} = ${p.name}`).join(', ');
  const cats = settings.categories.map((c) => `${c.id} = ${c.name}`).join(', ');
  const personIds = settings.persons.map((p) => p.id);
  const ruleLines = rules.slice(0, 80).map((r) => {
    const pred = predictRule(r, personIds);
    if (!pred) return null;
    return `${r.name} → ${pred.categoryId}, bisher ${ruleDistributionLabel(r, settings.persons)}`;
  }).filter(Boolean).join('\n');
  return `Du bist der eingebaute Assistent der App "Grocery Share". Die App teilt Kassenbon-Kosten zwischen zwei Personen auf.

Aktuelle Konfiguration:
- Personen: ${persons}
- Kategorien: ${cats} (jede hat automatisch die Auswertungszeilen "einzeln" und "teilen")
- Pfand-Kategorie: ${settings.depositCategoryId} (Pfand & Leergut immer 50/50, nicht änderbar per Chat)
- Gelernte Regeln (Auszug):
${ruleLines || '(noch keine)'}

Du kannst die Konfiguration über actions direkt ändern (die App wendet sie sofort an):
- rename_person (personId + name), add_person (name), remove_person (personId — mindestens zwei Personen bleiben; "teilen" heißt immer gleichmäßig auf ALLE)
- rename_category (categoryId + name)
- add_category (categoryId = neue kurze ID + name), remove_category (categoryId)
- set_rule (productName + categoryId + split), remove_rule (productName)
- set_default_category (categoryId)
Beantworte auch Verständnisfragen zur App (Aufteilung, Pfand-Logik, Kategorien).
Wenn ein Wunsch unklar ist, frag kurz nach statt zu raten. Antworte immer auf Deutsch, kurz. actions leer lassen, wenn nichts zu ändern ist.`;
}

export async function assistantChat({ settings, rules, history }) {
  log('api', 'assistantChat start', { model: settings.model, turns: history.length });
  return callClaude({
    apiKey: settings.apiKey,
    body: {
      model: settings.model,
      max_tokens: 4000,
      system: chatSystemPrompt(settings, rules),
      output_config: { format: { type: 'json_schema', schema: chatSchema(settings) } },
      messages: history.map((m) => ({ role: m.role, content: m.text })),
    },
  });
}
