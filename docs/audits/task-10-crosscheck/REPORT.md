# TASK-10: item list cross-check (2026-11-14)

Method: exact item-path matching between three lists. (1) Game truth: Digital Extremes' own export files in the saved data folder. (2) The app's own catalog, built by the same code the tests use. (3) Second opinion: the community WFCD lists in the installed @wfcd/items package. Script: `crosscheck.mjs` in this folder (read-only; run `PREVIEW_DATA_DIR=<data folder> node docs/audits/task-10-crosscheck/crosscheck.mjs`). Two helpers did this independently; this report keeps the parts that were checked against the raw files.

## Results

| Group | Game list | App | Community list | Finding |
|---|---:|---:|---:|---|
| Gear | 180 | 184 | 184 | The 4 extra items are the Specter Regiments (Cosmic, Force, Phase, Vapor). They ARE in the game's files, but under the resources table, not the gear table (checked: ExportResources.json holds all four paths). So nothing is extra or missing; it is a filing difference. |
| Skins | 4,433 | 4,310 | 6,669 | 123 game skins are not shown by the app. The five examples checked were base helmets the app hides on purpose. The other ~118 were NOT checked one by one. The community list is much bigger because it mixes in ship decorations and other non-skins. |
| Sigils | 337 | 337 | 337 | Identical. |
| Glyphs | 1,728 | 1,687 | 1,721 | 41 glyphs in the game's files are not in the app (for example Community Citrine, Aztecross, Ironmouse). Two of them are clan sigils with "glyph" in the name, and one is a placeholder. CORRECTION 2026-11-14 (second): the Cosmetics screen hides 245 of the app 1,687 glyphs (the excludeFromCodex mark); the earlier figure of 1,551 was counted on the raw file, not the app data. Refreshing the bundled copy adds 34, 33 of them marked hidden. Follow-up work: TASK-123. These are NOT shown to be genuinely missing. Not yet checked: whether the game's own files flag the 41 as hidden. |
| Rivens | none | player's own only | none | No fixed list exists anywhere to compare. |
| Syndicates | 40 | 40 | none | Identical. |
| Nightwave | 25 | 25 | none | Identical (180 reward rows are 25 unique items). |
| K-Drive | 51 | 51 | none | Identical. |
| Necramech | 57 | 57 | none | Identical. |
| Amps | 24 | 24 | none | Identical. Focus schools: no list exists in the game's export tables. |

## The old "8 versus 4" Gear counts
The earlier scratch report is gone, so 8 cannot be re-measured. A fresh count gives 4 items that the community list files under Gear and the game files under resources. Treat 4 as the figure, and read it as "filed differently", not "missing".

## What is not proven
- Only the first 5 of the 123 hidden skins were looked at.
- The 41 glyph difference is computed from the app's catalog code path, not from looking at the Cosmetics screen.
- Focus schools: only checked by name search in the compared tables.
- The second helper's run compared against the player's inventory instead of the app catalog, so its Skins count (195) and "not compared" groups were not used.

## Suggested follow-up (not done)
Do not refresh the glyph list yet: 33 of the 34 newer community glyphs are flagged hidden and the screen hides them on purpose. Ask the owner whether hidden glyphs should be shown (marked as unobtainable) before any change.
