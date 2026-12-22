// Auto-generiert von build.js — nicht manuell bearbeiten!
export const BUILD      = '0.37';
export const BUILD_HASH = '0cc273e';

export const CHANGELOG = [
  {
    "version": "0.37",
    "date": "22.12.2026",
    "changes": [
      "- Pro Bon lassen sich jetzt bis zu 20 Aufnahmen auf einmal auswählen (vorher 8)."
    ]
  },
  {
    "version": "0.36",
    "date": "18.12.2026",
    "changes": [
      "- Behoben: Bon nur zum Ansehen bearbeitet und ohne Änderung zurück → er wurde trotzdem zum Entwurf. Jetzt bleibt er abgeschlossen; nur echte Änderungen lassen einen Entwurf zurück.",
      "- Behoben: Das leere Uhrzeit-Feld war auf dem iPhone breiter/höher als seine Zelle und überdeckte den Gesamtbetrag."
    ]
  },
  {
    "version": "0.35",
    "date": "17.12.2026",
    "changes": [
      "- Bon bearbeiten: Datum, Uhrzeit, Geschäft und Gesamtbetrag stehen jetzt sauber in einem 2×2-Raster – das Uhrzeit-Feld überdeckt das Datum nicht mehr."
    ]
  },
  {
    "version": "0.34",
    "date": "15.12.2026",
    "changes": [
      "- Startseite und Verlauf haben jetzt dieselbe Reihenfolge: was du im Verlauf verschiebst, gilt auch für „Letzte Bons\". Neue Bons sortieren sich nach Einkaufsdatum UND Uhrzeit ein – die KI liest die Uhrzeit vom Bon, im Bon lässt sie sich neben dem Datum anpassen."
    ]
  },
  {
    "version": "0.33",
    "date": "02.12.2026",
    "changes": [
      "- „Letzte Bons\" auf der Startseite sind jetzt nach Einkaufsdatum sortiert (neueste zuerst). Liegt ein Entwurf oder ein noch nicht eingetragener Bon außerhalb der fünf sichtbaren, erscheint darüber eine Warnung – ein Tipp öffnet den Verlauf."
    ]
  },
  {
    "version": "0.32",
    "date": "01.12.2026",
    "changes": [
      "- Neu: Personen-Modus „nur gezielt\" (z. B. für Loki, den Hund) – in den Einstellungen neben „immer dabei\" und „Gast\". So eine Person ist an jedem Bon wählbar („nur Loki\" oder per %-Editor), zählt aber nie beim Teilen, bei Pfand/Leergut oder Gesamtrabatten mit und kann nicht bezahlen. Ihre Spalte erscheint nur, wenn ihr wirklich etwas zugeordnet ist. Beim Umstellen werden bisher geteilte Positionen automatisch ohne sie neu verteilt."
    ]
  },
  {
    "version": "0.31",
    "date": "23.11.2026",
    "changes": [
      "- Behoben: Der Prozent-Editor zeigte auch Gäste, die an dem Bon gar nicht beteiligt sind – jetzt erscheinen dort nur die Personen, die unter „Dabei:\" aktiv sind."
    ]
  },
  {
    "version": "0.30",
    "date": "23.11.2026",
    "changes": [
      "- Behoben: Eine später angelegte Person, die „immer\" dabei ist, ließ sich an ältere Bons nicht anhängen. Über „Dabei:\" lässt sich jetzt an jedem Bon jede Person zu- oder abwählen.",
      "- Neu: Die Reihenfolge der Personen lässt sich in den Einstellungen per Griff verschieben – sie bestimmt die Spaltenreihenfolge in allen Tabellen."
    ]
  },
  {
    "version": "0.29",
    "date": "07.11.2026",
    "changes": [
      "- Sonstiges: unter „Sonstiges gesamt\" steht jetzt jeder Artikel in einer eigenen kleinen Zeile mit seinem Gesamtpreis; in der Monatsübersicht werden gleiche Artikel zusammengefasst (z. B. „2× Blume\")."
    ]
  },
  {
    "version": "0.28",
    "date": "07.11.2026",
    "changes": [
      "- Neu: Ist auf dem Bon kein Kaufdatum zu erkennen, trägt die App das heutige Datum ein und zeigt im Bon einen gelben Hinweis, bis du das Datum prüfst bzw. änderst.",
      "- Neu: Im ganzen Verlauf lässt sich die Reihenfolge der Bons über den Griff links per Ziehen ändern.",
      "- Bon-Listen mit festen Spalten: alle Zeilen sind gleich hoch, Betrag und KI-Kosten stehen rechts bündig untereinander, der Zahler in einer eigenen Spalte – nichts bricht mehr um."
    ]
  },
  {
    "version": "0.27",
    "date": "06.11.2026",
    "changes": [
      "- Behoben: Netto-Bons (METRO) lagen in der Summe teils 1 Cent neben dem Bon – die MwSt. wird jetzt wie auf dem Bon je Steuersatz auf die Netto-Summe gerechnet statt je Position gerundet.",
      "- Bon-Liste: die KI-Kosten brechen nicht mehr mitten in der Zahl um („15,4 | ¢\")."
    ]
  },
  {
    "version": "0.26",
    "date": "04.11.2026",
    "changes": [
      "- Aufteilung rechnet jetzt ungerundet und rundet erst die Summe: bei vielen geteilten Positionen mit ungeradem Cent-Betrag (z. B. 6 × 0,99 €) bekommt nicht mehr immer dieselbe Person den Restcent – Unterschied höchstens 1 Cent."
    ]
  },
  {
    "version": "0.25",
    "date": "02.11.2026",
    "changes": [
      "- Behoben: Zwischen der letzten Bon-Zeile und „Ganzer Verlauf\" auf der Startseite fehlte der Abstand."
    ]
  },
  {
    "version": "0.24",
    "date": "02.11.2026",
    "changes": [
      "- Neu: je Bon lässt sich festhalten, wer bezahlt hat (Standard Tom) — als Chip in den Bon-Listen, in der Auswertung und als „Ausgelegt\"-Zeile in der Monatsübersicht. Reine Information, die Aufteilung bleibt unberührt."
    ]
  },
  {
    "version": "0.23",
    "date": "02.11.2026",
    "changes": [
      "Neuer Merker „schon eingetragen\": mit einem Tipp auf den Haken rechts an der Bon-Zeile hakst du ab, dass du den Bon in dein eigenes Ausgaben-System übertragen hast — auch nachträglich und ohne den Bon zu öffnen",
      "Bon-Listen zeigen den Stand auf einen Blick: grüner Streifen = eingetragen, roter Streifen = steht noch aus; auf der Startseite steht dazu, wie viele noch offen sind"
    ]
  },
  {
    "version": "0.22",
    "date": "28.10.2026",
    "changes": [
      "Positionskarten überarbeitet: lange Artikelnamen werden jetzt umgebrochen und sind komplett lesbar statt nach drei Wörtern abgeschnitten",
      "Deutlich kompakteres UI — schlankere Karten, kleinere Kategorie-Auswahl, weniger Rahmen und Abstände: es passen rund ein Drittel mehr Positionen auf den Bildschirm",
      "Pfand wird jetzt direkt in der Kategorie-Auswahl gesetzt, und die Hinweis-Zeile erscheint nur noch, wenn es an der Position wirklich etwas zu sehen gibt"
    ]
  },
  {
    "version": "0.21",
    "date": "22.10.2026",
    "changes": [
      "Startseite aufgeräumt: die Namen unter dem Titel sind weg und „Letzte Bons\" zeigt nur noch die fünf neuesten — alles Weitere steckt hinter „Ganzer Verlauf\", damit man nicht mehr ewig scrollen muss"
    ]
  },
  {
    "version": "0.20",
    "date": "22.10.2026",
    "changes": [
      "Modellauswahl kommt jetzt live von der Claude-API: neue Modelle (Opus 5.5 & Co.) erscheinen ohne App-Update, veraltete werden als solche markiert. Der Abruf ist kostenlos und läuft einmal täglich automatisch, per „Liste aktualisieren\" auch sofort",
      "Neben jedem Modell steht die Kostenprognose pro Bon — gerechnet aus den Token-Verbräuchen deiner bisherigen Analysen, bevorzugt denen mit genau diesem Modell",
      "Guthaben-Einstellungen sind kürzer und klar getrennt: „Aufgeladen\" für einen neuen Stand, „Zahl stimmt nicht\" für die rückwirkende Korrektur"
    ]
  },
  {
    "version": "0.19",
    "date": "22.10.2026",
    "changes": [
      "Netto-Bons (METRO & Co.): pro Bon zwischen „brutto\" und „netto + MwSt.\" umschaltbar. Im Netto-Modus steht an jeder Position der erkannte Steuersatz (7 %, 19 % oder was sonst auf dem Bon steht, direkt änderbar) plus netto → brutto; gerechnet und geteilt wird immer brutto",
      "Die KI erkennt Netto-Bons am Steuerblock und am Kürzel hinter der Artikelzeile selbst und trägt den Satz je Position ein; in der Bon-Kopfzeile steht Netto · MwSt. · Brutto zum Abgleich"
    ]
  },
  {
    "version": "0.18",
    "date": "22.10.2026",
    "changes": [
      "Gäste: neue Personen werden als Gast angelegt und tauchen nur in den Bons auf, bei denen du sie über „Dabei:\" dazuschaltest — keine leeren Spalten mehr in jeder Abrechnung. In den Einstellungen lässt sich jede Person zwischen „Gast\" und „immer dabei\" umstellen",
      "Monatsübersicht zeigt einen Gast nur in den Monaten, in denen er wirklich beteiligt war",
      "„teilen\" ergibt jetzt auch bei drei und mehr Personen exakt gleiche Beträge (9,00 € sind 3× 3,00 € statt 3,06/2,97/2,97)"
    ]
  },
  {
    "version": "0.17",
    "date": "10.08.2026",
    "changes": [
      "Die gelernte Guthaben-Kalibrierung bleibt jetzt auch nach einer Aufladung erhalten (vorher setzte „Setzen\" sie zurück) — sie gilt für neue Bons, die Kostenschätzung vor jeder Analyse und jeden weiteren Abzug; über „zurücksetzen\" lässt sie sich bewusst verwerfen"
    ]
  },
  {
    "version": "0.16",
    "date": "10.08.2026",
    "changes": [
      "Guthaben lässt sich jetzt manuell korrigieren: echten Stand aus der Console eintragen, die App rechnet rückwärts, wie weit ihre Schätzung danebenlag, und korrigiert die KI-Kosten aller bisherigen Bons mit — die Summe führt danach exakt auf den eingetragenen Wert zurück"
    ]
  },
  {
    "version": "0.15",
    "date": "03.08.2026",
    "changes": [
      "Bons lassen sich jetzt direkt aus anderen Apps teilen: Grocery Share taucht in der Teilen-Ansicht auf (Android/Chrome — iOS unterstützt das leider systemseitig noch nicht) und öffnet den geteilten Bon direkt im Kosten-Bestätigungsdialog",
      "Auch „Öffnen mit Grocery Share\" für Bilder und PDFs wird unterstützt"
    ]
  },
  {
    "version": "0.14",
    "date": "21.07.2026",
    "changes": [
      "Button-Zeile im Bon-Review repariert: Speichern in voller Breite, darunter Verwerfen und Löschen — nichts ragt mehr aus dem Bildschirm"
    ]
  },
  {
    "version": "0.13",
    "date": "21.07.2026",
    "changes": [
      "„Verwerfen\" steht jetzt bei JEDEM Bon unten neben Speichern: bei bearbeiteten Bons stellt es den alten Stand wieder her, bei neuen Entwürfen löscht es den Entwurf, und hängen gebliebene Entwürfe werden wieder abgeschlossen"
    ]
  },
  {
    "version": "0.12",
    "date": "21.07.2026",
    "changes": [
      "Prozent-Editor: Regler lassen sich per Schloss sperren — gesperrte Werte bleiben stehen, nur die offenen gleichen sich ab, der letzte offene nimmt automatisch den Rest"
    ]
  },
  {
    "version": "0.11",
    "date": "21.07.2026",
    "changes": [
      "Bearbeiten ohne Risiko: beim Bearbeiten eines ausgewerteten Bons gibt es jetzt „Verwerfen\" — der Bon springt unverändert zur Auswertung zurück",
      "Prozent-Editor: bewegt man einen Regler, gleichen sich die übrigen sofort sichtbar ab (zusammen immer 100 %)"
    ]
  },
  {
    "version": "0.10",
    "date": "21.07.2026",
    "changes": [
      "Startseite aufgeräumt: der Untertitel zeigt nur noch die Personen (Erklärsatz entfernt)"
    ]
  },
  {
    "version": "0.9",
    "date": "21.07.2026",
    "changes": [
      "Original-Fotos/PDFs werden jetzt lokal am Bon gespeichert: „Original ansehen\" im Review und in der Auswertung zeigt jederzeit die Originaldateien zum Nachprüfen",
      "Die Original-Dateien sind im JSON-Backup enthalten (Export/Import) — die Sicherungsdatei wird dadurch entsprechend größer"
    ]
  },
  {
    "version": "0.8",
    "date": "21.07.2026",
    "changes": [
      "Beliebig viele Personen: in den Einstellungen (oder per KI-Chat) Personen hinzufügen und entfernen — Tom & Tara bleiben der Standard",
      "Prozent-Editor mit einem Slider je Person: jede Person lässt sich an jeder Position frei prozentual beteiligen (Regler werden automatisch auf 100 % skaliert)",
      "„teilen\" heißt bei mehr als zwei Personen: exakt gleichmäßig auf alle — auch Pfand und Leergut"
    ]
  },
  {
    "version": "0.7",
    "date": "21.07.2026",
    "changes": [
      "Einen Bon über mehrere Fotos/Seiten einscannen: beim Upload einfach mehrere Dateien auswählen — die KI führt alles zu einem Bon zusammen und erkennt überlappende Positionen an den Übergängen"
    ]
  },
  {
    "version": "0.6",
    "date": "21.07.2026",
    "changes": [
      "Datumsfeld im Bon-Formular passt sich jetzt sauber ins Layout ein (ragte vorher aus dem Bildschirm)",
      "Bearbeiten eines ausgewerteten Bons speichert nur noch lokal („Änderungen speichern\") — komplett kostenlos, keine neue KI-Analyse",
      "Jede KI-Analyse muss jetzt explizit bestätigt werden, mit Kostenschätzung aus deinen letzten Analysen",
      "Neuer Button „Neu analysieren\" am Bon (mit Warnhinweis) für den seltenen Fall, dass die KI wirklich nochmal ranmuss",
      "Kostenhinweis im KI-Chat ergänzt"
    ]
  },
  {
    "version": "0.5",
    "date": "21.07.2026",
    "changes": [
      "Rabatte werden konsequenter erkannt: Positionsrabatte fließen in den Artikelpreis ein und werden als „inkl. … Rabatt\" an der Position angezeigt; Gesamtrabatte werden als eigene Position geführt",
      "Auswertung mit Zwischensummen: je Kategorie zusätzlich eine „… gesamt\"-Zeile; bei Sonstiges stehen die Artikelnamen in Klammern dabei",
      "Gelernte Regeln matchen jetzt unscharf (z.B. „Puddingprotein\" trifft „Proteinpudding\") statt nur bei exaktem Wortlaut",
      "Regeln merken sich alle bisherigen Zuordnungen als Wahrscheinlichkeit (z.B. 81 % nur Tom) — die häufigste wird vorausgewählt und die Verteilung als Begründung an der Position angezeigt"
    ]
  },
  {
    "version": "0.4",
    "date": "21.07.2026",
    "changes": [
      "Startseite zeigt das verbleibende API-Guthaben (in den Einstellungen setzbar) und schätzt anhand der letzten Analysen, für wie viele Bons es noch reicht"
    ]
  },
  {
    "version": "0.3",
    "date": "21.07.2026",
    "changes": [
      "Jeder per KI analysierte Bon zeigt jetzt die API-Kosten der Analyse (in Bon-Liste, Auswertung und als Monatssumme)"
    ]
  },
  {
    "version": "0.2",
    "date": "21.07.2026",
    "changes": [
      "Einstellungen-Icon durch ein echtes Zahnrad ersetzt (sah vorher aus wie eine Sonne)"
    ]
  },
  {
    "version": "0.1",
    "date": "21.07.2026",
    "changes": [
      "Erste Version: Bon-Foto/PDF-Analyse per Claude-KI (Positionen, Rabatte, Pfand, Leergut)",
      "Zuordnung pro Position: Tom / Tara / 50:50 / beliebige Prozente, Kategorien wählbar",
      "Auswertungstabelle pro Bon und Monat (einzeln/teilen je Kategorie), kopierbar für Excel",
      "Mitlernende Zuordnung: bestätigte Bons werden zu Regeln, die künftige Bons vorbelegen",
      "KI-Assistent mit Text- und Spracheingabe zum Live-Umkonfigurieren (Personen, Kategorien, Regeln)",
      "PWA mit Offline-Shell, Homescreen-Installation, Update-Mechanik und JSON-Backup"
    ]
  }
];
