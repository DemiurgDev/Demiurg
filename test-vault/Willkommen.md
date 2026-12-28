# Test vault

This vault belongs to the Demiurg repository and exists only for plugin development (milestone M13). It is never
the owner's real vault.

- The world: `Welten/Beispiel.world` (360×180, synthetic noise terrain, three regions; made with
  `npm run -s world -- new test-vault/Welten/Beispiel.world --size 180 --terrain noise --regions 3 --seed 7 --preset earth`).
- One note per region in `Länder/`, each claiming its country through the property `demiurg-region`
  (used from M14 on).
- Install the plugin here with `npm run -s plugin:copy` (builds, then copies into `.obsidian/plugins/demiurg/`).
  Open the globe with the ribbon icon or the command "Demiurg: Globus öffnen".
- Links (M14): opening a country note turns the globe to it (setting "Globus folgt der Notiz"); a click on a country
  on the globe opens its note, or offers "Notiz anlegen" when there is none. A link to the globe:
  [Region 2 auf dem Globus](obsidian://demiurg?region=region-2).
