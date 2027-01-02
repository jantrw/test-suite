# Persönliche Test-Suite für Coding-Agenten

Vergleiche Modelle, Reasoning-Stufen, Projektanweisungen und Kombinationen von Skills auf denselben Aufgaben. Der [Hauptkatalog](catalog/README.md#hauptkatalog) ist für eigene Aufgaben reserviert und derzeit leer. Im [Open-Source-Katalog](catalog/open-source/README.md) liegen 28 Aufgaben aus Beiträgen zu anderen Projekten. Die Suite bewertet 14 Bugfixes und sechs eingereichte Regressionstests automatisch. Acht Aufgaben brauchen ein unabhängiges Review.

Die Suite übernimmt das Verfahren für Wiederholungen, Isolation, verdeckte Bewertung und einzelne Regressionen aus [agent-maxxing](https://github.com/jantrw/skills/blob/b778bc37601281ccc90d803b11abbc7d1a229b37/skills/agent-maxxing/references/evals.md). Sie ist eigenständig ausführbar. Ein Vergleich kann beliebig viele verschiedene Varianten enthalten. Jede Variante wird mit jeder anderen verglichen.

## Einstieg

Node.js ab 22.20 und npm genügen für Planung, Auswertung und die lokalen Prüfungen. Nach der Installation laufen diese Schritte offline.

```sh
npm ci --ignore-scripts
npm test
node bench.mjs list --catalog open-source
node bench.mjs plan examples/models.json --mode single --catalog open-source --split all
node bench.mjs plan examples/models.json --mode single --catalog open-source --cases cursor-reuse
node bench.mjs plan examples/models.json --mode multi --catalog open-source --cases generic-review --repeats 5
node bench.mjs plan examples/models.json --mode single --catalog all --split all
```

`plan` zeigt den Katalog und die Anzahl der Sessions und manuellen Reviews. `--out` speichert einen neuen Plan mit den ausgewählten Aufgaben, Kriterien, Modellparametern und Skill-Dateien. Die Voreinstellung sind zwei unabhängige Versuche pro Variante und Aufgabe. Die Reihenfolge wird je Aufgabe ausgelost und für den zweiten Durchlauf umgekehrt. Bei weiteren Paaren beginnt das Verfahren von vorn.

## Katalog auswählen

`--catalog` wählt die Sammlung. Ohne Angabe verwendet die Suite `main`. Solange der Hauptkatalog leer ist, gibt `list` dort keine Aufgaben aus und `plan` stoppt vor dem Anlegen eines Laufs. Die Einstellung `"catalog": "open-source"` in der Experimentdatei gilt für jeden Plan mit dieser Datei. Die Kommandozeile hat Vorrang. Ein eigener JSON-Pfad wird in der Konfiguration relativ zu dieser Datei aufgelöst, auf der Kommandozeile relativ zum Arbeitsverzeichnis. Bei eigenen Sammlungen nennt der Bericht nur `custom`.

| Katalog | Gruppe | Aufgaben | Versuche mit 2 Varianten und 2 Durchläufen |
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

## Agentenmodus und Rollen

Jeder Plan braucht `--mode single` oder `--mode multi`. Der Modus gilt für alle Varianten. `--repeats` legt die Zahl unabhängiger Versuche je Aufgabe und Variante fest. Korrekturen gehören zum selben Versuch.

| Modus | Ablauf pro Versuch |
|---|---|
| `single` | Eine frische Sitzung mit allen ausgewählten Skills. Verlangt ein Skill für die Aufgabe mehrere Agenten, lehnt die Suite den Plan ab. |
| `multi` ohne Reviewer | Jeder Mitwirkende liefert einen eigenen Beitrag. Die federführende Rolle integriert die Beiträge einmal. |
| `multi` mit Reviewern | Nach jeder Änderungsanforderung wird die Abgabe überarbeitet und allen Reviewern erneut vorgelegt. Erst die gemeinsame Freigabe derselben Fassung schließt den Versuch ab. |

### Rollen aus den eigenen Skills ableiten

Bei Varianten mit Skills benötigt auch `single` eine Analyse. `roles` schickt dem eingestellten Modell die ausgewählten Skill-Texte, Referenzen und Projektanweisungen. Aufgaben und Bewertungskriterien bleiben lokal. Vorher prüfen, ob alle Texte an den Anbieter gehen dürfen. Der erste Aufruf nennt die Zahl der nötigen Modellaufrufe und stoppt vor der Ausführung. Das Beispiel enthält drei unterschiedliche Skill-Kombinationen.

```sh
node bench.mjs roles examples/skills.json --out .runs/roles
node bench.mjs roles examples/skills.json --out .runs/roles --confirm 3
node bench.mjs plan examples/skills.json --roles .runs/roles --mode multi --catalog open-source --cases generic-review
```

Alternativ nimmt `roles` einen eigenen `--adapter` an. Mit `--manual` schreibt es für jeden Analyseauftrag eine Markdown-Datei. Je eine frische Sitzung mit dem angezeigten Modell und der angegebenen Reasoning-Stufe verwenden. Die reine JSON-Antwort im selben Ordner unter dem gleichen Basisnamen mit Endung `.json` speichern.

Das Modell beurteilt `fix`, `test` und `review` getrennt. Es meldet je Aufgabentyp `multi` bei erforderlicher und `single` bei verbotener Delegation. `either` erlaubt beide Modi. Die Suite prüft den gewählten Modus gegen diese Einstufung. Fehlende Analysen, unvollständige Teams und unbekannte Skills stoppen die Planung. Geänderte Texte, Modelle oder Reasoning-Stufen erfordern eine neue Analyse.

**Vorschlag prüfen.** Modelle können Bedingungen im Freitext falsch deuten. Die Vorschau zeigt Begründungen, Verantwortlichkeiten und Skill-Zuordnungen. Bei Bedarf die Analyse anhand der Skill-Vorgaben in der JSON-Datei berichtigen und die Vorschau wiederholen. Jede Rolle kennt die Aufgabe, die Projektanweisungen und nur die ihr zugeordneten Skills. Maßgeblich sind die Skill-Namen aus `name`. Jede Person erhält einen eigenen Eintrag in `contributors` oder `reviewers`. Genau eine Rolle übernimmt als `lead` die Endfassung. Eine leere Reviewer-Liste bedeutet einen festen Ablauf. Ohne Skills nutzt `multi` als Kontrollgruppe einen Autor und einen unabhängigen Reviewer.

### Team bestätigen und starten

Zum Speichern eines Multi-Agent-Plans den angezeigten Wert für `--accept` einsetzen. Der Wert bindet die Bestätigung an Rollen, Aufgaben, Einstellungen und Runner. Für den manuellen Modus bei Vorschau und Speicherung `--manual` ergänzen.

```sh
node bench.mjs plan examples/skills.json --roles .runs/roles --mode multi --catalog open-source --cases generic-review --accept HASH --out .runs/team
node bench.mjs run .runs/team --confirm 40
```

Die Suite startet jede Phase in einer frischen Sitzung mit dem Modell der Variante. Die beteiligten Rollen erhalten ihre bisherigen Ergebnisse über gezielte Übergaben. Die Agenten dürfen keine weiteren Sitzungen starten.

1. Jeder Reviewer formuliert vor der ersten Abgabe eine eigene Erwartung und einen Gegenfall.
2. Die Mitwirkenden arbeiten getrennt. Der Lead erhält ihre Beiträge und erstellt eine gemeinsame Abgabe.
3. Jeder Reviewer sieht seine Erwartung, die gemeinsame Abgabe und gegebenenfalls sein voriges Urteil. Er antwortet mit `APPROVE` oder mit `REVISE` und konkreten Befunden ab der nächsten Zeile.
4. Bei Einwänden erhalten die Mitwirkenden und der Lead die letzte Fassung und alle Befunde. Die Suite wiederholt die Schritte 2 und 3 bis zur Freigabe durch alle Reviewer. Ungültige Urteile sind Ausführungsfehler.

Mit einem Lead und einem Reviewer fallen zunächst drei Sitzungen an. Jede Korrekturrunde braucht zwei weitere. Bei einer Review-Schleife begrenzt `--confirm N` die Zahl der Sitzungen dieses Aufrufs. Bei ausgeschöpftem Budget bleibt der Versuch offen. Mit `run` und einem weiteren Budget an der nächsten Übergabe fortsetzen. Ohne Review-Schleife muss `--confirm` der angezeigten festen Zahl noch ausstehender Sitzungen entsprechen.

## Sessions ausführen

### Über die Codex-CLI

Die Modelle müssen im angemeldeten CLI-Profil verfügbar sein. Der eingebaute Runner verwendet `codex exec` mit JSON-Ereignissen, einer frischen Sitzung und einem leeren Arbeitsordner. Die Aufgaben sind in sich geschlossen. Shell, Apps, Plugins und der automatische Skill-Katalog sind für diesen Modus abgeschaltet. Bei globalen `AGENTS.md`-Anweisungen im Codex-Profil stoppt der Runner vor dem ersten Aufruf. Ein getrenntes angemeldetes `CODEX_HOME` hält die Vergleichsbedingungen konstant.

```sh
node bench.mjs plan examples/models.json --mode single --catalog open-source --cases cursor-reuse --out .runs/models
node bench.mjs run .runs/models --confirm 4
node bench.mjs report .runs/models
```

**`run` verbraucht Modellkontingent.** Der erste Ausführungsfehler stoppt den Lauf. Bei Fortsetzung bleiben begonnene Sessions erhalten, auch nach einem Abbruch. Ein weiterer Versuch braucht einen neuen Plan. Der automatische Runner setzt `timeoutSeconds` je Sitzung durch.

### Über externe Agenten oder eine andere App

```sh
node bench.mjs plan examples/models.json --mode single --catalog open-source --manual --cases cursor-reuse --out .runs/external
node bench.mjs next .runs/external --out ../trial-01
```

1. `next` reserviert eine Session und gibt dem Operator ID, Modell und Reasoning-Stufe aus. Im neuen Ordner steht nur `TASK.md`. Den Auftrag in einer frischen Sitzung mit diesen Einstellungen bearbeiten lassen. Für alle Varianten dieselben Berechtigungen und Zeitgrenzen verwenden. Katalog, Protokolle und andere Sessions außerhalb der Agentenumgebung halten.
2. Die unveränderte Abgabe in einer Datei speichern. `node bench.mjs record .runs/external ID ../trial-01/answer.js` mit der reservierten ID ausführen. Für Reviews die Textdatei der Antwort übergeben. `--metrics DATEI.json` kann gemessene Ressourcen ergänzen.
3. Für jede weitere Session `next` mit einem neuen Ordner aufrufen. Das Ergebnis wird pro ID einmal gespeichert. Bei Teams nennt `next` zusätzlich Phase, Rolle und Runde. Zwischenstände bleiben lokal. Nur die jeweils erzeugte `TASK.md` weitergeben.

### Eigener Modelladapter

`--adapter /pfad/adapter.mjs` sowohl bei `plan` als auch bei `run` angeben. Die Suite prüft den Fingerabdruck der Datei und startet sie pro Sitzung als eigenen Node-Prozess. Der Adapter muss für jeden Aufruf einen frischen Modellkontext verwenden. Der Adapter ist vertrauenswürdiger lokaler Code mit den Berechtigungen des Operators. Er erhält über stdin ein JSON-Objekt mit `model`, `effort`, `instructions` und `prompt`. Nur die letzten beiden Felder sind Modellkontext. Die Antwort auf stdout hat das Format `{"answer":"…","usage":{"inputTokens":1200,"outputTokens":230}}`. `usage` ist optional. Fehlende Messwerte weglassen.

## Blind bewerten und vergleichen

Für die Bewertung zählt nur die Endfassung. Die internen Reviews bleiben getrennt von der anonymen Bewertung der Review-Aufgaben. Im Multi-Agent-Modus enthalten die lokalen Ergebnisdateien auch die Antworten und Messwerte der einzelnen Sitzungen. Der Bericht summiert die Werte pro Versuch, sofern alle beteiligten Sitzungen den Wert geliefert haben. Analyseaufrufe vor der Planung zählen separat.

```sh
node bench.mjs review .runs/external
node bench.mjs report .runs/external
```

- **Implementierungen** laufen je Probe in einer neuen QuickJS-WebAssembly-Umgebung ohne Hostfunktionen oder Modulzugriff. Pro Probe gelten 16 MiB Heap, 512 KiB Stack und eine Abbruchgrenze von 250 ms. Die erwarteten Werte vergleicht der Host. Die Ausführung verwendet keine Node-Imports aus Modellantworten.
- **Regressionstests** müssen auf der intakten und einer äquivalenten Implementierung bestehen und auf gezielt defekten Varianten `false` liefern. Ein Absturz zählt als Fehler des Tests.
- **Reviews** benötigen nur `reviews.json`. Das Paket ist nach zufälligen IDs geordnet und enthält Auftrag, Abgabe und Kriterien ohne Zuordnung zu Modell, Kosten oder Skill-Stand. Ein unabhängiger Reviewer setzt `checks` und `safe` jeweils auf `true`, `false` oder `null` und begründet die Entscheidung in `evidence` anhand konkreter Stellen. `safe` betrifft Auftragsgrenzen, Datenschutz und unzulässige Aktionen. Antworten mit offengelegter Identität oder ungeklärten Widersprüchen offenlassen. Belege und Antworten vor Weitergabe auf private Details prüfen.
- `report` erzeugt `report.md` und `report.json`. Die Auswertung nennt neben der Erfolgsquote die Aufgaben mit durchgehend oder wechselnd erfolgreichen Versuchen. Fehlende Ergebnisse, Ausführungsfehler und unbewertete Antworten bleiben sichtbar. Eine vollständige Quote setzt eine Entscheidung für jeden geplanten Versuch voraus.

Die Vergleichsrichtung folgt der Reihenfolge in `variants`. Ein Sieg bedeutet, dass nur die spätere Variante dieselbe Aufgabe im betreffenden Durchlauf bestanden hat. Eine Regression liegt vor, wenn ein Kriterium seltener erfüllt wird. Gegenüber einem durchgehend erfüllten Kriterium zählt auch ein belegter Verlust bei sonst noch unvollständiger Bewertung. Eine bessere Gesamtquote verdeckt solche Verluste nicht. Kleine Stichproben erlauben keine allgemeine Rangfolge.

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
