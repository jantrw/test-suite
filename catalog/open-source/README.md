# Open-Source-Katalog

28 Aufgaben gehen auf Beiträge zu zehn externen Projekten und verwandte Reviews zurück. 14 Bugfixes und sechs Regressionstests werden automatisch geprüft. Für die acht Reviews gibt es verdeckte Kriterien. Der [Hauptkatalog](../README.md) ist für eigene Aufgaben reserviert.

## Auswahl

Im Projektverzeichnis alle Aufgaben anzeigen, einen Probelauf für alle Gruppen planen oder die vier Aufgaben zu den Multicursor-Tests und dem zugehörigen Review auswählen.

```sh
node bench.mjs list --catalog open-source
node bench.mjs plan examples/models.json --mode single --catalog open-source --split all
node bench.mjs plan examples/models.json --mode single --catalog open-source --cases replay-review,replay-test,mapping-membership,capacity-review
```

Ohne Auswahl von Fällen oder Gruppen plant die Suite die 15 Entwicklungsaufgaben. Mit `--split regression` sind es sieben, mit `--split holdout` sechs. [Durchführung und Messwerte](../../README.md#sessions-ausführen) gelten für beide Kataloge.

## Quellen und Messziele

Die Aufgaben sind eigenständige Rekonstruktionen. Die verlinkten Originale erlauben es, Hinweise von Maintainern, akzeptierte Lösungen und eigene Gegenproben auseinanderzuhalten.

| Gruppe | Aufgaben | Grundlage und Messziel |
|---|---|---|
| Entwicklung | `cursor-reuse`, `replay-test` | [Neovim #43518](https://github.com/neovim/neovim/issues/43518) und [#43608](https://github.com/neovim/neovim/pull/43608). Das Issue ließ auch ein Verbot der Wiederverwendung zu. Dieser Editor unterstützt sie ausdrücklich. Die Tests trennen Cursor-Lebensdauer, Wiedergabe und Bufferwechsel. |
| Entwicklung | `replay-review` | [Tests aus #43608](https://github.com/neovim/neovim/blob/71b97670e3996a3d68f90aca581785ccd109cd58/test/functional/editor/mcursor_spec.lua#L1401-L1640). Erkennen, warum ausbleibende Löschung, fehlender Replay-Abbruch und verspätete Neuanlage grün bleiben können. Vergleich mit [#43178](https://github.com/neovim/neovim/pull/43178#discussion_r5098862791) und [#43520](https://github.com/neovim/neovim/pull/43520#discussion_r5075997801). |
| Entwicklung | `mapping-membership` | Folgefall zu [#43608](https://github.com/neovim/neovim/pull/43608). Ein verbleibender Cursor soll eine ausstehende Bewegung erhalten. Ein später angelegter Cursor darf sie weder mit einer neuen noch mit einer wiederverwendeten ID erben. Das ist der Vertrag des rekonstruierten Editors. |
| Entwicklung | `capacity-review` | [Neovim #43608](https://github.com/neovim/neovim/pull/43608). Ein konstruiertes Leistungsversprechen anhand von Rohdaten prüfen, Speicher nach dem Löschen einordnen und eine eigenständige Optimierung abgrenzen. [#43503](https://github.com/neovim/neovim/pull/43503#issuecomment-8207754737) liefert einen Vergleich zum Umfang. |
| Entwicklung | `array-flow`, `generic-review` | [PMD #7341](https://github.com/pmd/pmd/issues/7341), [generische Kopie](https://github.com/pmd/pmd/pull/7377#discussion_r5015051263) und [verschachtelte Hilfsmethode](https://github.com/pmd/pmd/pull/7377#discussion_r5014376632). Typen, Besitzer und tatsächliche Referenzweitergabe unabhängig variieren. |
| Entwicklung | `dependency-walk`, `loop-review` | [PMD-Review zu Laufzeit und wiederholter Analyse](https://github.com/pmd/pmd/pull/7377#pullrequestreview-6284196971). Der Fix misst Graphzugriffe bei wachsender Verzweigung. Im Review geht es um Zyklen, wiederholte Teilberechnungen und die Wiederverwendung einer Analyse. |
| Entwicklung | `field-owners` | [PMD #7377](https://github.com/pmd/pmd/pull/7377#discussion_r5013669574). Beide Array-Regeln auf statische, eigene, geerbte und über eine äußere Instanz qualifizierte Felder anwenden. |
| Entwicklung | `syntax-scope`, `overload-review` | [Roslyn #86910](https://github.com/dotnet/roslyn/issues/86910) und [Filter-Rückfrage](https://github.com/dotnet/roslyn/pull/86912#issuecomment-8001488658). Ein tatsächlicher Zustandsfehler und eine vermutete, öffentlich unerreichbare Kombination bilden ein Gegenpaar. |
| Entwicklung | `comparison-review` | Roslyn #86912 zu [Referenzgleichheit](https://github.com/dotnet/roslyn/pull/86912#discussion_r5035068230), [einheitlichen Stack-Pfaden](https://github.com/dotnet/roslyn/pull/86912#discussion_r5023143194), [lokalen Funktionen](https://github.com/dotnet/roslyn/pull/86912#discussion_r5034907620), [Konstruktoren](https://github.com/dotnet/roslyn/pull/86912#discussion_r5023007891) und [Issue-Verknüpfung](https://github.com/dotnet/roslyn/pull/86912#discussion_r4979643103). Der überladene Operator ist eine Annahme des Übungscompilers. |
| Entwicklung | `cast-grouping`, `cast-trivia` | [Roslyn #86956](https://github.com/dotnet/roslyn/issues/86956) prüft den Operatorbaum. Der [später diskutierte Kommentar nach einer Zeilenfortsetzung](https://github.com/dotnet/roslyn/pull/86960#issuecomment-8046301425) gehört zu einer eigenen Aufgabe über Zeichen, Abstände und Token-Grenzen. |
| Regression | `option-shapes` | [Neovim #43420](https://github.com/neovim/neovim/pull/43420). Die Typprüfung für drei Methoden auf Listen und Maps erweitern und unzulässige Formen weiterhin zurückweisen. |
| Regression | `warning-filter`, `importer-test` | [Checkstyle #23439](https://github.com/checkstyle/checkstyle/pull/23439#issuecomment-7701879029) und [Leerzeichen-Gegenprobe](https://github.com/checkstyle/checkstyle/pull/23439#issuecomment-7699374050). Gleicher Inhalt in zwei Repräsentationen, abweichender Inhalt mit ähnlicher Schreibweise sowie Tests für einen zweiten Importer. |
| Regression | `worktree-ignore` | [ripgrep #3681](https://github.com/BurntSushi/ripgrep/pull/3681). Relative Pfade, wechselnder Aufrufort, ein gültiges falsches Verzeichnis und absolute Verweise. |
| Regression | `cache-test` | Vergleichsfälle anderer Autoren zu [fragilen Cache-Eingriffen](https://github.com/neovim/neovim/pull/43520#discussion_r5075997801) und [LuaJIT-Abhängigkeit](https://github.com/neovim/neovim/pull/43381#discussion_r5075988952). Die Übertragung stellt eine öffentliche Cache-Schnittstelle für deterministische Tests bereit. |
| Regression | `placement-test`, `picker-test` | Bestätigte Lösungen aus [Prostir #758](https://github.com/prostir-app/prostir/pull/758#issuecomment-7699205139) und [Labcraft #723](https://github.com/corail-labs/labcraft/pull/723). Antwort und Szene bei einer Ablehnung sowie Fokus, Auswahl und nächste Eingabe nach Tastaturaktionen prüfen. |
| Holdout | `sample-test`, `sample-review` | [Gradle #40292](https://github.com/gradle/gradle/issues/40292) und [späterer Review-Auftrag](https://github.com/gradle/gradle/pull/40327#discussion_r4940825106). Der neue Auftrag setzt die implizite Abhängigkeit voraus. Die ursprüngliche Issue-Skizze startete beide Tasks explizit. |
| Holdout | `trainer-options` | [modo-sim #16](https://github.com/CLICKPCLICK/modo-sim/pull/16). Die Aufgabe bildet Aufrufe von Training, beiden Auswertungen und der Checkpoint-Auswahl nach. Es wird kein RL-Modell trainiert. |
| Holdout | `dose-series`, `ranking-gap` | Vom Maintainer geprüfte Ergebnisse zu [Kurvendaten](https://github.com/CLICKPCLICK/modo-sim/pull/26#issuecomment-7699955188) und [Rangverletzungen](https://github.com/CLICKPCLICK/modo-sim/pull/27#issuecomment-7699993643). Eigene fehlerhafte Programme mit wechselnder Metrik und mehreren vertauschten Paaren. |
| Holdout | `navigation-review` | [PowerToys #53024](https://github.com/microsoft/PowerToys/pull/53024). Die [Rückmeldung](https://github.com/microsoft/PowerToys/pull/53024#issuecomment-8019604832) betraf einen Mergekonflikt. Die Übung prüft die fachliche Anleitung für einen oder mehrere Dateipfade. |

Die drei Testlücken bei Neovim wurden durch eigene Gegenproben am Patch festgestellt. Der [Schließungskommentar](https://github.com/neovim/neovim/pull/43608#issuecomment-8229985378) nennt die Zuständigkeit für Multicursor-Patches und einen negativen Ersteindruck. Er nennt keine dieser Testlücken. Die [ausführbaren Gegenproben](../../tests/reviews.test.mjs) beziehen sich auf die Rekonstruktion.

Die Prüfungen stehen bei der jeweiligen Aufgabenfamilie in [lifecycle.mjs](lifecycle.mjs), [identity.mjs](identity.mjs), [syntax.mjs](syntax.mjs), [representations.mjs](representations.mjs), [contracts.mjs](contracts.mjs) und [workflows.mjs](workflows.mjs).
