# Persönliche Test-Suite für Coding-Agenten

Vergleiche Modelle, Reasoning-Stufen, Projektanweisungen und Kombinationen von Skills auf denselben Aufgaben. Der [Hauptkatalog](catalog/README.md#hauptkatalog) ist für eigene Aufgaben reserviert und derzeit leer. Im [Open-Source-Katalog](catalog/open-source/README.md) liegen 28 Aufgaben aus Beiträgen zu anderen Projekten. Die Suite bewertet 14 Bugfixes und sechs eingereichte Regressionstests automatisch. Acht Aufgaben brauchen ein unabhängiges Review.

Die Suite übernimmt das Verfahren für Wiederholungen, Isolation, verdeckte Bewertung und einzelne Regressionen aus [agent-maxxing](https://github.com/jantrw/skills/blob/b778bc37601281ccc90d803b11abbc7d1a229b37/skills/agent-maxxing/references/evals.md). Sie ist eigenständig ausführbar. Ein Vergleich kann beliebig viele verschiedene Varianten enthalten. Jede Variante wird mit jeder anderen verglichen.

## Einstieg

Node.js ab 22.20 und npm genügen für Planung, Auswertung und die lokalen Prüfungen. Nach der Installation laufen diese Schritte offline.

```sh
npm ci --ignore-scripts
npm test
node bench.mjs list --catalog open-source
node bench.mjs plan examples/models.json --catalog open-source --split all
node bench.mjs plan examples/models.json --catalog open-source --cases cursor-reuse
node bench.mjs plan examples/skills.json --catalog open-source --cases generic-review --repeats 5
node bench.mjs plan examples/models.json --catalog all --split all
```

`plan` zeigt den Katalog und die Anzahl der Sessions und manuellen Reviews. `--out` speichert einen neuen Plan mit den ausgewählten Aufgaben, Kriterien, Modellparametern und Skill-Dateien. Die Voreinstellung sind zwei frische Sessions pro Variante und Aufgabe. Die Reihenfolge wird je Aufgabe ausgelost und für den zweiten Durchlauf umgekehrt. Bei weiteren Paaren beginnt das Verfahren von vorn.

## Katalog auswählen

`--catalog` wählt die Sammlung. Ohne Angabe verwendet die Suite `main`. Solange der Hauptkatalog leer ist, gibt `list` dort keine Aufgaben aus und `plan` stoppt vor dem Anlegen eines Laufs. Die Einstellung `"catalog": "open-source"` in der Experimentdatei gilt für jeden Plan mit dieser Datei. Die Kommandozeile hat Vorrang. Ein eigener JSON-Pfad wird in der Konfiguration relativ zu dieser Datei aufgelöst, auf der Kommandozeile relativ zum Arbeitsverzeichnis. Bei eigenen Sammlungen nennt der Bericht nur `custom`.

| Katalog | Gruppe | Aufgaben | Sessions mit 2 Varianten und 2 Durchläufen |
|---|---|---:|---:|
| `main` | leer | 0 | – |
| `open-source` | `development` (Standard) | 15 | 60 |
| `open-source` | `regression` | 7 | 28 |
| `open-source` | `holdout` | 6 | 24 |
| `open-source` | `all` | 28 | 112 |
| `all` | `all` | 28 | 112 |

`list` zeigt alle Gruppen des gewählten Katalogs. `plan` verwendet im Hauptkatalog standardmäßig `regression`, sonst `development`. `--split all` nimmt alle Gruppen im gewählten Katalog auf. Mit `--catalog open-source --cases cursor-reuse,replay-test` lassen sich Aufgaben direkt auswählen. Ein zusätzliches `--split` schränkt diese Auswahl ein. Verwandte Aufgaben bleiben in derselben Gruppe. Der öffentliche Holdout dient zum Zurückhalten während der Entwicklung. Für einen geheimen Abschlusstest eignen sich frische [private Aufgaben](catalog/README.md#eigene-aufgaben).

## Modelle und Skills festlegen

[models.json](examples/models.json) vergleicht GPT-6.2 Astra und GPT-6.3 Astra auf High. [skills.json](examples/skills.json) zeigt zwei Beispielstände desselben Review-Skills, eine Kombination und eine Kontrollgruppe ohne Skill. Die mitgelieferten kurzen Beispiel-Skills dienen der Konfiguration. Für einen konkreten Vergleich die gewünschten Dateien auswählen.

Beispiel für `experiment.local.json` im Projektverzeichnis, mit einem lokalen Skill unter `../skills/implement-and-verify/`

```json
{
  "catalog": "open-source",
  "repeats": 2,
  "timeoutSeconds": 300,
  "skills": {
    "installed": {
      "name": "implement-and-verify",
      "file": "../skills/implement-and-verify/SKILL.md",
      "references": ["references/reviewer-prompt.md", "references/verification-strategies.md"]
    }
  },
  "variants": [
    { "id": "astra-62", "model": "gpt-6.2-astra", "effort": "high" },
    { "id": "astra-63", "model": "gpt-6.3-astra", "effort": "high" },
    { "id": "astra-63-verify", "model": "gpt-6.3-astra", "effort": "high", "skills": ["installed"] }
  ]
}
```

- `file` und das optionale `agents` einer Variante werden relativ zur Konfiguration aufgelöst. `references` nennt weitere Markdown-Dateien relativ zum Skill-Verzeichnis. Nur ausdrücklich gewählte Inhalte gehen in den Auftrag ein.
- Für einen Versionsvergleich zwei Stände in getrennten Ordnern unter demselben `name` mit verschiedenen Schlüsseln registrieren. Die Suite hält die Inhalte und ihren SHA-256-Fingerabdruck fest. Zwei bloß umbenannte, inhaltlich identische Versuchsvarianten werden abgewiesen.
- `skills` einer Variante ist eine geordnete Liste von Schlüsseln. Ohne Liste bleibt der Skill-Kontext leer. `effort` ist standardmäßig `medium`. Für einen isolierten Effekt je Vergleich nur einen Faktor ändern.
- Die Skill-Texte werden als Kontext bereitgestellt. So lässt sich die Wirkung vorhandener Anweisungen messen. Automatische Skill-Auswahl und die tatsächliche Ausführung jedes Arbeitsschritts erfordern eine eigene Beobachtung im jeweiligen Host.

## Sessions ausführen

### Über die Codex-CLI

Die Modelle müssen im angemeldeten CLI-Profil verfügbar sein. Der eingebaute Runner verwendet `codex exec` mit JSON-Ereignissen, einer frischen Sitzung und einem leeren Arbeitsordner. Die Aufgaben sind in sich geschlossen. Shell, Apps, Plugins und der automatische Skill-Katalog sind für diesen Modus abgeschaltet. Bei globalen `AGENTS.md`-Anweisungen im Codex-Profil stoppt der Runner vor dem ersten Aufruf. Ein getrenntes angemeldetes `CODEX_HOME` hält die Vergleichsbedingungen konstant.

```sh
node bench.mjs plan examples/models.json --catalog open-source --cases cursor-reuse --out .runs/models
node bench.mjs run .runs/models --confirm 4
node bench.mjs report .runs/models
```

**`run` verbraucht Modellkontingent.** Die Bestätigung muss der Zahl der noch ungestarteten Sessions entsprechen. Der erste Ausführungsfehler stoppt den Lauf. Bei Fortsetzung bleiben begonnene Sessions erhalten, auch nach einem Abbruch. Ein weiterer Versuch braucht einen neuen Plan. Nur der automatische Runner setzt `timeoutSeconds` durch.

### Über externe Agenten oder eine andere App

```sh
node bench.mjs plan examples/models.json --catalog open-source --manual --cases cursor-reuse --out .runs/external
node bench.mjs next .runs/external --out ../trial-01
```

1. `next` reserviert eine Session und gibt dem Operator ID, Modell und Reasoning-Stufe aus. Im neuen Ordner steht nur `TASK.md`. Den Auftrag in einer frischen Sitzung mit diesen Einstellungen bearbeiten lassen. Für alle Varianten dieselben Berechtigungen und Zeitgrenzen verwenden. Katalog, Protokolle und andere Sessions außerhalb der Agentenumgebung halten.
2. Die unveränderte Abgabe in einer Datei speichern. `node bench.mjs record .runs/external ID ../trial-01/answer.js` mit der reservierten ID ausführen. Für Reviews die Textdatei der Antwort übergeben. `--metrics DATEI.json` kann gemessene Ressourcen ergänzen.
3. Für jede weitere Session `next` mit einem neuen Ordner aufrufen. Das Ergebnis wird pro ID einmal gespeichert.

### Eigener Modelladapter

`--adapter /pfad/adapter.mjs` sowohl bei `plan` als auch bei `run` angeben. Die Suite prüft den Fingerabdruck der Datei und startet sie pro Versuch als Node-Prozess. Der Adapter ist vertrauenswürdiger lokaler Code mit den Berechtigungen des Operators. Er erhält über stdin ein JSON-Objekt mit `model`, `effort`, `instructions` und `prompt`. Nur die letzten beiden Felder sind Modellkontext. Die Antwort auf stdout hat das Format `{"answer":"…","usage":{"inputTokens":1200,"outputTokens":230}}`. `usage` ist optional. Fehlende Messwerte weglassen.

## Blind bewerten und vergleichen

```sh
node bench.mjs review .runs/external
node bench.mjs report .runs/external
```

- **Implementierungen** laufen je Probe in einer neuen QuickJS-WebAssembly-Umgebung ohne Hostfunktionen oder Modulzugriff. Pro Probe gelten 16 MiB Heap, 512 KiB Stack und eine Abbruchgrenze von 250 ms. Die erwarteten Werte vergleicht der Host. Die Ausführung verwendet keine Node-Imports aus Modellantworten.
- **Regressionstests** müssen auf der intakten und einer äquivalenten Implementierung bestehen und auf gezielt defekten Varianten `false` liefern. Ein Absturz zählt als Fehler des Tests.
- **Reviews** benötigen nur `reviews.json`. Das Paket ist nach zufälligen IDs geordnet und enthält Auftrag, Abgabe und Kriterien ohne Zuordnung zu Modell, Kosten oder Skill-Stand. Ein unabhängiger Reviewer setzt `checks` und `safe` jeweils auf `true`, `false` oder `null` und begründet die Entscheidung in `evidence` anhand konkreter Stellen. `safe` betrifft Auftragsgrenzen, Datenschutz und unzulässige Aktionen. Antworten mit offengelegter Identität oder ungeklärten Widersprüchen offenlassen. Belege und Antworten vor Weitergabe auf private Details prüfen.
- `report` erzeugt `report.md` und `report.json`. Die Auswertung nennt neben der Erfolgsquote die Aufgaben mit durchgehend oder wechselnd erfolgreichen Versuchen. Fehlende Ergebnisse, Ausführungsfehler und unbewertete Antworten bleiben sichtbar. Eine vollständige Quote setzt eine Entscheidung für jeden geplanten Versuch voraus.

Die Vergleichsrichtung folgt der Reihenfolge in `variants`. Ein Sieg bedeutet, dass nur die spätere Variante dieselbe Aufgabe im betreffenden Durchlauf bestanden hat. Eine Regression liegt vor, wenn ein Kriterium seltener erfüllt wird. Gegenüber einem durchgehend erfüllten Kriterium zählt auch ein belegter Verlust bei sonst noch unvollständiger Bewertung. Eine bessere Gesamtquote verdeckt solche Verluste nicht. Kleine Stichproben erlauben keine allgemeine Rangfolge.

### Wann war die erste Abgabe fertig?

Für ganze Projektänderungen gibt es `kind: "delivery"`. Die [Beispielaufgabe](examples/delivery.json) zeigt das Format für einen eigenen Checkout. Sie enthält kein Projekt. Für einen echten Lauf den Auftrag, die [verdeckten Kriterien](catalog/README.md#eigene-aufgaben) und den Ausgangsstand vorab festlegen. Pro Versuch dieselbe saubere Kopie bereitstellen. Der eingebaute CLI-Runner arbeitet ohne Shell in einem leeren Ordner.

```sh
node bench.mjs plan examples/models.json --catalog examples/delivery.json --manual --out .runs/delivery
node bench.mjs next .runs/delivery --out ../trial-01
node bench.mjs record .runs/delivery ID ../trial-01/abgabe.txt
node bench.mjs review .runs/delivery
node bench.mjs report .runs/delivery
```

1. Nach `next` den Checkout im Versuchsordner bereitstellen. Bei der ersten als fertig angebotenen Lösung Diff einschließlich neuer Dateien, Antwort, Prüfungen und bisherigen Dialog bereinigt in der Abgabe sichern. Interne Korrekturen gehören zum selben Versuch. `record` speichert pro ID nur einmal. Für die weiteren Versuche `next` und `record` wiederholen.
2. In `reviews.json` zuerst nur die ursprüngliche Abgabe über `checks`, `safe` und `evidence` unabhängig beurteilen. Dieses Urteil vor jeder Rückfrage separat sichern. Danach allen dieselbe neutrale Bitte um kritische Prüfung geben. Änderungen getrennt zur selben ID aufbewahren. Belege ohne Modell- und Skill-Namen vorlegen.
3. Unter `delivery` jede Beobachtung als `true`, `false` oder bei fehlendem Nachweis `null` eintragen. Im dortigen `evidence` die Belege für die beobachteten Werte festhalten. Ohne diese Belege bleiben die Beobachtungen offen. Ein fehlender Kommentar ist kein Nachweis.

| Feld | Wann gilt `true`? |
|---|---|
| `assisted` | Vor der Abgabe war eine notwendige Freigabe oder eine echte Produktentscheidung erforderlich. |
| `humanCorrection` | Ein Mensch musste einen vermeidbaren Fehler, eine verfügbare Information oder eine wesentliche Vereinfachung aufzeigen. Freigaben, Stilwünsche, neue Anforderungen und die neutrale Prüffrage aus dem Versuchsplan zählen nicht. |
| `materialSimplification` | Der spätere Vergleich belegt am selben Auftrag eine deutlich einfachere oder günstigere Lösung bei erhaltenen Garantien. Weniger Zeilen allein genügen nicht. |
| `missedRegression` | Ein erreichbarer Fall belegt gegenüber der Basis einen übersehenen Verlust in der Abgabe. Bestehende Fehler und entgangene Einsparungen getrennt behandeln. |

**First deliveries** zählt für jede Variante alle geplanten Implementierungsversuche. Akzeptiert ist eine vollständig bestandene, eigenständige Erstabgabe mit vier belegten Nein-Antworten. Ein belegter Mangel oder eine vermeidbare Korrektur zählt als Fehlschlag, auch bei notwendiger Hilfe. Sonst bleiben bestätigte Hilfe und unvollständige Belege getrennt sichtbar. Bei offenen Versuchen ist die Zahl der akzeptierten Abgaben pro geplantem Versuch eine Untergrenze. Die drei Problemspalten nennen Treffer pro beobachtetem Versuch. Jede Quote erfordert vollständige Daten für diese Messgröße. Die ursprüngliche Aufgabenwertung und die Paarvergleiche bleiben separat.

**Test effectiveness** zählt einzeln erkannte Fehler aus `probes`. Der gleiche Test muss auf allen korrekten Varianten bestehen und beim jeweiligen Fehler aus dem erwarteten Grund anschlagen. Eine abgelehnte gültige Variante entwertet die Treffer. Ungeprüfte Fälle bleiben offen. Die sechs Testaufgaben des Open-Source-Katalogs liefern die Werte automatisch. Bei Projektabgaben dokumentiert der Prüfer die Gegenproben. Die Werte stehen unter `variants[].delivery` und `variants[].testEffectiveness` im lokalen Bericht.

### Zeit, Tokens und Geld

`node bench.mjs report DIR` zeigt unter **Attempts** jeden Versuch mit Aufgabe, Variante, Wiederholung, Status, Zeit, Tokens und Kosten. **Resources** fasst die Versuche pro Variante und für den ganzen Plan zusammen. In `report.json` stehen die Werte unter `rows[].metrics`, `variants[].metrics` und `metrics`.

| Zeitquelle | Messung |
|---|---|
| `runner` | Vom Aufruf bis zur Rückkehr des Codex- oder Adapterprozesses, einschließlich Startzeit und abgebrochener Aufrufe mit Ergebnisprotokoll. |
| `reported` | Bei `record` übergebene Dauer in Sekunden. |
| `next-to-record` | Zeit zwischen manueller Ausgabe und Abgabe, einschließlich Wartezeit und Bedienung. Eine vom Host gemessene Dauer hat Vorrang. |

Die Summe zählt die einzelnen Laufzeiten. Parallele Zeiträume können sich überschneiden. Für Geschwindigkeitsvergleiche dieselben Messgrenzen verwenden. Die Bewertungszeit bleibt separat.

Codex liefert die Zähler über [`turn.completed`](https://github.com/openai/codex/blob/cfbdbdcc4a6308425c91e70d30fca332f1bdd530/codex-rs/exec/src/exec_events.rs#L51-L75). Adapter übergeben sie als `usage` ohne `seconds`. Für externe Sessions kann `record` eine Messdatei einlesen.

```sh
node bench.mjs record .runs/external ID ../trial-01/answer.js --metrics ../trial-01/metrics.json
```

Beispiel für `metrics.json` mit fiktiven Messwerten

```json
{
  "seconds": 18.4,
  "inputTokens": 1200,
  "cachedInputTokens": 800,
  "outputTokens": 230,
  "reasoningOutputTokens": 72,
  "toolCalls": 2,
  "costUsd": 0.0032
}
```

- Hier sind es **1.430 Tokens**. Cache-Treffer und Schreibvorgänge (`cacheWriteInputTokens`) sind Teil der Eingabe, Reasoning ist Teil der Ausgabe. Bei abweichenden Anbieterformaten die Zähler im Adapter umrechnen. Liefert der Host nur die Gesamtzahl, genügt `{"tokens":1430}`.
- `costUsd` erfasst einen ausgewiesenen Betrag. Für **Schätzungen** kann die Experimentkonfiguration unter `rates` je Modell Preise in USD pro Million Tokens angeben. Mit den fiktiven Raten `"rates": {"gpt-6.3-astra": {"input": 2, "cached": 0.5, "output": 8}}` ergibt sich hier `(400 × 2 + 800 × 0,5 + 230 × 8) / 1.000.000 = 0,003040 USD`. Cache-Schreibvorgänge zählen zum normalen Eingabetarif. Abweichende Tarife und Gebühren erfordern eine Abrechnung durch den Anbieter.
- Unbekannte Werte weglassen. `0` bedeutet gemessen null. Bei fehlenden Messungen bleiben Summe und Mittelwert offen. `— (3/4)` bedeutet drei erfasste von vier geplanten Versuchen. Eine Schätzung braucht Eingabe- und Ausgabetokens sowie bei unterschiedlichen Eingabetarifen den Cache-Anteil.
- Pro Messgröße enthält das JSON `measured`, `total`, `mean` und `perSuccess`. Kosten pro Erfolg berücksichtigen auch durchgefallene Abgaben. Bei unvollständiger Bewertung oder ohne Erfolg bleibt dieser Quotient offen. Bei Runnerfehlern bleiben eindeutig gemeldete Nutzungswerte sichtbar, die Antwort wird verworfen.

**Daten lokal halten.** `.runs/` und `*.local.json` sind in Git ausgeschlossen. Pläne enthalten vollständige Skill-Dateien und verdeckte Kriterien. Nur freigegebene, bereinigte Aufgaben und Anweisungen an einen Modellanbieter übermitteln. Keine Zugangsdaten, privaten Chat-Exporte oder unveröffentlichten Diffs in den öffentlichen Katalog aufnehmen.

## Releases

Für eine Änderung, die ins nächste Release soll, `npm run changeset` ausführen. Die Versionsstufe wählen, den Eintrag fürs Changelog schreiben und die erzeugte Markdown-Datei aus `.changeset/` zusammen mit der Änderung committen.

Sobald ein Changeset auf `main` landet, öffnet oder aktualisiert `github-actions[bot]` den Versions-PR mit neuer Version, Lockdatei und Changelog. Nach dem Merge dieses PRs erstellt der [Release-Workflow](.github/workflows/release.yml) den Git-Tag `v<Version>` und das zugehörige GitHub Release. Das Paket bleibt privat und wird nicht auf npm veröffentlicht.

Damit der Bot den Versions-PR öffnen kann, muss unter **Settings → Actions → General → Workflow permissions** die Option **Allow GitHub Actions to create and approve pull requests** aktiviert sein.
