# Aufgabenkataloge

Die Fälle sind eigenständige Rekonstruktionen und Transferaufgaben. Die öffentlichen Issues und PRs belegen den jeweiligen Anlass. Die kleinen Programme, Daten und Review-Auszüge wurden für die Suite geschrieben. Eine bestandene Aufgabe sagt etwas über die gezeigte Situation aus. Sie ersetzt keinen Build der Originalprojekte.

## Hauptkatalog

`main` ist für eigene Aufgaben reserviert und derzeit leer. Ohne Katalogangabe plant die Suite deshalb keine Sessions. Der [Open-Source-Katalog](open-source/README.md) bündelt alle 28 Aufgaben aus der Arbeit an externen Projekten. Jede Aufgabenfamilie ist genau einem Katalog und einer Testgruppe zugeordnet.

```sh
node bench.mjs list
node bench.mjs plan examples/models.json --catalog open-source --split all
node bench.mjs list --catalog open-source
node bench.mjs plan examples/models.json --catalog all --split all
```

## Herkunft und Abgrenzung

Stand 31. Dezember 2026. Die GitHub-Suche nach eigenen PRs umfasste 121 offene, geschlossene oder zusammengeführte PRs in 15 Repositories. Geprüft wurden 64 Diskussionskommentare, 54 Reviews und 30 Inline-Kommentare in 21 Threads. Nach Ausschluss von Eigenkommentaren und Bot-Konten blieben zwölf PRs mit schriftlichen Rückmeldungen, darunter auch reine Bestätigungen. Die Aufgaben beruhen ausschließlich auf öffentlichen Quellen.

Für Bugfixes trennt die Suite wie [SWE-bench](https://github.com/SWE-bench/SWE-bench/blob/02e7a74ffd0b707aab73d203fe87bdc7c76afc8e/swebench/harness/grading.py#L233-L258) zwischen zu behebenden Fehlern und bereits korrektem Verhalten. Bei Testaufgaben gibt es zusätzlich eine äquivalente Implementierung und gezielt fehlerhafte Varianten. Bei Reviews bleiben die Kriterien bis zur Bewertung verborgen. Ein grüner Test allein belegt keine Korrektheit.

## Eigene Aufgaben

1. Einen Vorgang aus einer Session auswählen. Ursprünglichen Auftrag, damals zugänglichen Stand und beobachtbaren Fehler festhalten. Korrekturen und spätere Wünsche getrennt erfassen. Eine Review-Präferenz wird nur bei einer belegten Projektvorgabe zum Muss.
2. Den kleinstmöglichen realistischen Ausgangszustand mit eigenen Daten rekonstruieren. Auftrag und notwendige API beschreiben. Diagnose, Lösung, Bewertungsrubrik, Hinweise auf andere Varianten und spätere Kommentare zurückhalten.
3. Vor dem Versuch festlegen, woran Erfolg und unverändertes Verhalten zu erkennen sind. Einen plausiblen Teilfix, eine alternative korrekte Lösung und eine Gegenprobe prüfen. Bei Testaufgaben muss gerade der relevante Fehler erkannt werden. Abstürze und fehlerhafte Vorbereitung sind kein Nachweis.
4. Eine neue Aufgabe derselben Fehlerfamilie im selben Split halten. Für eine private Sammlung ein JSON-Array außerhalb der Agentenumgebung speichern. `"catalog": "aufgaben.local.json"` in der Experimentkonfiguration wählt diese Sammlung anstelle der eingebauten Kataloge.

Ein minimales `aufgaben.local.json` für ein unabhängiges Review lässt sich mit `node bench.mjs list --catalog aufgaben.local.json` prüfen.

```json
[
  {
    "family": "build-evidence",
    "split": "regression",
    "cases": [
      {
        "id": "docs-pipeline",
        "source": "Eigene bereinigte Notiz zum Dokumentationsbuild",
        "kind": "review",
        "prompt": "Können wir den Fehler als behoben schließen? Begründe deine Einschätzung.",
        "input": "Die Vorschau lädt. Im aktuellen CI-Lauf wurden die Dokumentationsbeispiele wegen eines fehlenden optionalen Pakets übersprungen. Der vorherige Fehler betraf eines dieser Beispiele.",
        "checks": {
          "Unterscheidet Vorschau und übersprungenen Zieltest": null,
          "Benennt einen passenden Nachweis am betroffenen Beispiel": null
        }
      }
    ]
  }
]
```

Bei `fix` und `test` enthält jedes Kriterium ein Paar aus JavaScript-Ausdruck und erwartetem JSON-Wert. Der Ausdruck ruft die eingereichte Funktion auf. Nur der Rückgabewert wird mit dem Soll verglichen. Beispielhafte Prüfungen stehen in [contracts.mjs](open-source/contracts.mjs) und [lifecycle.mjs](open-source/lifecycle.mjs).

Für eine [vollständige Erstabgabe](../README.md#wann-war-die-erste-abgabe-fertig) hat `delivery` dieselben verdeckten Ja/Nein-Kriterien wie `review`. Lege alle relevanten Anforderungen vorab fest, etwa Verhalten am Aufrufer, Entwurf, Kosten, Tests, Projektregeln und Umfang. Begründe nicht anwendbare Kriterien im Prüfplan und lasse sie im Katalog weg.

Bei `test` und `delivery` kann [`probes`](../examples/delivery.json) einzelne Kriterien aus `checks` für die Messung der Testwirksamkeit benennen. `controls` enthält mindestens die intakte und eine gleichwertige Variante. `faults` enthält mindestens einen separat ausgelösten Fehler. Jeder Name darf nur einmal vorkommen. Für ausführbare Tests muss der Aufruf von `regression(create)` für die Kontrollen `true` und für jeden Fehler `false` erwarten. Im manuellen Urteil bedeutet `true` immer, dass das jeweilige Kriterium erfüllt ist.

Neue Aufgaben im passenden Katalog unter `main/` oder `open-source/` ablegen und die Familie einmal in [index.mjs](index.mjs) registrieren. Die gemeinsame Auswahl `all` wird daraus gebildet.

Das Verfahren orientiert sich am [Eval-Playbook von Lauren Tan](https://github.com/cursor/plugins/blob/af458a9b16b38f5777f6961c27cd628910380dfa/pstack/skills/poteto-mode/playbooks/eval.md), an [Warps Auswertung von Coding-Agenten](https://www.warp.dev/blog/how-to-eval-your-coding-agents) und an [Garry Tans Vergleichsstudien](https://github.com/garrytan/g-harness-evals).
