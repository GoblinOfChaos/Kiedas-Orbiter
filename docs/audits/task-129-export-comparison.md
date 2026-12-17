# Task 129: why the app keeps cut-down copies of the game's public export files

Checked 2026-11-18 (downloads at 14:57 to 14:58 PST). Investigation only. Nothing in the app, its code or its data folder was changed.

## CORRECTIONS (2026-11-18, found by a helper while checking)

Two of my earlier counts added up several lists inside one official file and so were wrong:
- Warframes: DE publishes 127 Warframes (not 140) plus a separate list of 13 ability records. The app already holds all 127; the community copy lacks only 2 (Narin and Citrine Prime), which the app already adds. So "13 Warframes still missing in the app" is FALSE. The 13 ability records are not kept by the app at all.
- Weapons: DE's main weapon list has 841 weapons plus a separate list of 143 Railjack weapons. The "147 weapons the community copy lacks" are almost all Railjack weapons, which the app already holds. Every other number in the tables stays as written; the Sortie Rewards file also holds several lists, so its count of 5 is not comparable.
- Recipes and the other files have a single list each, so their counts stand.

## Short answer

The app's main copies do not come from the game maker (DE). Since the first version (2026-03-16) it downloads them from a community website on GitHub called warframe-public-export-plus ("the mirror"), which reshapes DE's files. The app then mixes in DE's own files for some data. Two separate things cut data down:

1. The mirror itself is cut down for some data. Example: the Riven stat lists. DE lists 36 to 38 stats per weapon type, the mirror lists 22 to 24, and the app copy matches the mirror exactly. (Checked on a fresh mirror download, so this is not something the app did.)
2. The app's mixing step (src-tauri/src/de_upgrades.rs) only copies names, descriptions, plain numbers and level stats from DE. It never copies lists. So it cannot repair the Riven stat lists. Nobody wrote down a reason for keeping the mirror as the base; the only note in the code is that it is a convenient English-only copy.

The mirror's own page says it "contains everything missing in Public Export and more". That is true for many things (see the table: it has extra items), but it is not true for everything: it also lacks things DE has.

## Added 2026-11-18 (15:10): the same author's basic export

The same author also keeps a second, plainer copy called warframe-public-export ("the basic export"). Its own page says it contains all of DE's public export files in a clean format and does not change the data, apart from corrections needed to make the files readable. The "plus" mirror is described as the sister project that adds extras.

Fresh download compared with DE's official files from the same day (English):

- Item for item identical in 13 of 14 files: Customs 4836, Drones 6, Flavour 2684, Fusion Bundles 51, Gear 180, Keys 49, Regions 269, Relic/Arcane 3373, Resources 3552, Sentinels 34, Sortie Rewards 5, Upgrades 1809 (including mod sets, avionics, focus), Warframes 140. Nothing missing, nothing extra, no shorter lists.
- All 7 Riven stat lists are complete (36 or 38 each), exactly like DE. This is the data the app is missing.
- Recipes: 1885 items, all with the secret-ingredients list, same count as DE.
- Weapons: same 982 weapons, but 180 differ in one number list (damage per shot). Where DE's file from today has zeros, the basic copy has huge nonsense negative numbers in a few positions. That points to the basic copy holding an older version of that file (it was last updated 2026-10-27, game version 44.1.4), not to an error in DE's data. I have not proven which is older beyond this.
- It carries 15 languages for every file. DE's own server also offers them. The app's data folder today holds English, German, Japanese and Korean copies of the DE files (plus Thai for upgrades only).
- It was updated more recently than the plus mirror: basic 2026-10-27, plus 2026-10-15. DE's server is the freshest (checked 2026-11-18). The basic copy is updated by a manual run, not on a timer.

So the basic export is a clean, complete copy of DE, and the plus mirror is that plus extra items (icons, extra entries, and the 13 files DE does not publish), but with some DE data shortened. The Riven shortening is in the plus mirror only.

## What DE publishes (English, 16 files) and how each compares

Counts are items in each file. "Mirror" is a fresh download. "App" is the copy in the app's data folder now.

| File | DE official | Mirror | App now | What is different |
|---|---|---|---|---|
| Upgrades (mods, Rivens) | 1603 | 1604 | 1608 | Mirror lacks 4 DE items. Riven stat lists short in mirror AND app (7 Riven types: archgun 22 vs 36; melee, pistol, rifle, modular 24 vs 38; shotgun 23 vs 38). Mirror lacks level stats on 1466 items; the app adds them back from DE. |
| Weapons | 982 | 842 | 989 | Mirror lacks 147 DE weapons. App has all of them (filled in from DE). |
| Warframes | 140 | 125 | 127 | Mirror lacks 15. App still lacks 13 of DE's 140. Mirror also lacks 2 "exalted weapon" lists. |
| Customs (cosmetics) | 4836 | 4766 | 4839 | Mirror lacks 73. App has all. 40 items lack a description in both. |
| Flavour (glyph/title text) | 2684 | 2630 | 2691 | Mirror lacks 61. App has all. |
| Resources | 3552 | 3524 | 3578 | Mirror lacks 54. App has all. |
| Recipes | 1885 | 2005 | 2024 | Mirror lacks 19, has 139 extra. Mirror and app both lack the "secret ingredients" list on 1861 recipes. |
| Regions (nodes) | 269 | 354 | 354 | Mirror has extras, but lacks mission-type and faction numbers on all 269 (app has them). |
| Keys | 49 | 578 | 581 | Mirror lacks 3, has many extras. |
| Sentinels | 34 | 38 | 38 | Mirror has 4 extra. Nothing missing. |
| Gear | 180 | 180 | 180 | Same count. |
| Relic/Arcane file | 3373 | no matching file | no matching file | Held under other names; not compared item by item yet. |
| Drones, Fusion Bundles, Sortie Rewards | 6, 51, 5 | none | none | The app holds no copy of these. |

Mirror files with no DE counterpart (not comparable): Arcanes, Avionics, Booster Packs, Bundles, Challenges, Codex, Images, Nightwave, Relics, Rewards, Syndicates, Text Icons, Vendors.

Notes on reading the table: the upgrade counts above are the real item list only (DE's upgrade file also holds mod sets, avionics and focus lists, which are separate). The dropped "uniqueName" field in the raw comparison is not a real loss: the mirror stores that value as the item's key.

## Layering findings (added 2026-11-18, field by field, DE official vs plus mirror)

Checked every item that exists in both, field by field (script: scratchpad/task129/fields.mjs, result: fields-report.json).

What each source is good for:

- DE official (and the basic copy, which matches it): complete lists, real English names and descriptions, level stats on mods, secret ingredients on recipes, mission-type and faction numbers on regions, and every item DE currently publishes. Best base for facts and numbers.
- Plus mirror: adds fields DE does not have. Examples: icon on nearly everything, platinum price, "tradable", "excluded from market", mod "compat" tags and which weapons a mod fits, "introduced at" (update number), weapon behaviours and holster slot, region details (mission type name, faction name, mastery XP, next nodes, rewards, enemy levels), key quest chains, recipe credit costs, warframe variant type, and more. It also has extra items DE lacks (139 recipes, 532 keys, 85 regions, 26 resources, 7 weapons, 7 flavour texts, 3 cosmetics, 4 sentinels, 5 upgrades) and 13 whole files DE does not publish. Best layer on top for these.
- Plus stores names and descriptions as language keys (such as /Lotus/Language/Items/...) instead of text. The app already turns those into text; DE gives the English text directly. For English, DE's text is the one to use.

Where the two disagree on real values (everything else is just text format):

1. Weapon Riven "attenuation" (624 weapons). DE's file has a flat 1.2 on those weapons. Plus has varied numbers (0.65 up to 1.45). The app currently holds DE's flat 1.2. The wiki's Riven page says the game now uses a flat default 1.2x in the stat formula, which matches DE and the app. I did not find a source that says what the plus numbers now mean, so they should not override DE.
2. Warframes health/shield: for 2 items (Pirate, Hydroid Prime) plus has health and shield swapped compared with DE and the basic copy. Not yet checked against the wiki. DE and basic agree with each other, so DE wins.
3. Sell price: 2 resources differ (for example Bronco Prime Barrel 25 in DE, 45 in plus). Not yet checked against the wiki.
4. Weapon damage numbers: 119 weapons differ only by rounding (for example 4.99999 vs 5), harmless. 180 weapons differ for real (the Infested critter antigen items are an example) and these are the same group where the basic copy had the nonsense negative numbers. Cause not found yet.
5. Warframes exalted weapons list: plus has extra entries on 3, shorter on some others.
6. Riven stat lists: plus lists fewer (22 to 24 versus 36 to 38), and has different base drain and level limit on 17 mods. DE wins.

Wiki checks (2026-11-18, wiki.warframe.com data pages and relic pages): Hydroid Prime health 550 and shield 270 (DE right, plus swapped); Hydroid health 365 and shield 270 (DE right, plus swapped); Bronco Prime Barrel 25 ducats (DE right, plus said 45); Nami Skyla Prime Blade 65 ducats (DE right, plus said 100). So DE was right in 4 of 4 checked disagreements. Still open: the 180 weapons with different damage numbers.

Layer order chosen (2026-11-18):
1. DE official files, fetched fresh from DE's server, are the base. For any field DE has, DE's value wins (text, numbers and lists).
2. The plus mirror only ADDS what DE lacks: extra fields on matching items (icon, platinum price, tradable, mod compat tags, introduced-at, behaviours, region details, key chains, recipe credit costs) and extra items.
3. The 13 files DE does not publish stay as they are from the plus mirror.
4. Existing gap fills (the other community list and wiki-verified entries) only for items none of the above have.
Exception: a DE value is only overridden if a primary-source check shows DE is wrong for that field.

Rollout: first slice is the upgrade list (proves the idea on the Riven problem). Other files follow one by one after review.

## What this means

- Most item counts in the app are already complete, because the app fills gaps from DE for weapons, cosmetics, resources and flavour text. That layering already exists, file by file.
- The proven real gaps left in the app: the Riven stat lists (7 items), 13 Warframes, the recipe secret-ingredient lists, 40 cosmetic descriptions, and the Drones, Fusion Bundles and Sortie Rewards files.
- Basing everything on DE (your idea) would need: DE as the starting copy for the 16 files it covers, then layering the mirror's extras (icons, compatible weapons, the 13 mirror-only files, extra items) on top, then the other sources already used (WFCD, wiki). The gap-filling pieces already in the app show the order of layers would need to be decided file by file. To be discussed next.

## What I did not check

- Fields inside items beyond list lengths and field names (for example whether numbers differ in matching items).
- The 13 mirror-only files and the Relic/Arcane file item by item.
- Other languages.

## Reference
Scripts: scratchpad/task129/compare.mjs, fetch-de.sh. Raw comparison: scratchpad/task129/compare-report.json. Downloaded copies: ~/.cache/claude-tmp/task129/de and /exportplus. Mirror page: ep-README.md in the same folder.
