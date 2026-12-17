# TASK-94 JOB2 fix report

## Change made
A large relic group now has an open and close button when it is the first source in a Preview item drawer. The same shared display code handles first-source and alternative groups. Groups start closed, matching the existing alternatives. Existing translated labels and the stored Common, Uncommon, and Rare tiers are reused. No game facts or player files were changed. The shared group control is used in both positions. Files: src/preview/acquisition/PreviewAcquisitionDrawer.jsx:115; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:194; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:232.

The three briefs were read in order, followed by TASK94_REPORT.md. The existing modified AGENT_REPORT.md and the earlier investigation are being preserved. No Git or GitHub writes, app build, deployment, or interaction with the running app is allowed.

## Tests run with pass/fail counts
Before the change, the named scratch drawer check failed once: Lex Prime Blueprint, Barrel, and Receiver hid Axi A2. Aklex Prime Link showed it. The three named relic test files gave 9 passed cases and 1 failed case. The failed case reported exactly 401 tier disagreements. Evidence: scratchpad/task94/job2-drawers-before.log:1; scratchpad/task94/job2-relics-before.log:1.

After the change, the permanent screen checks passed 2 cases with 0 failures. They check the four exact Axi A2 labels, closed-by-default groups, repeated open and close actions, reset when switching items, the small ungrouped list, and an alternative group. Evidence: tests/mock-ipc/relic-group-drawer.vt.jsx:1; scratchpad/task94/job2-permanent-after.log:1.

The required scratch drawer check passed 1 case with 0 failures. All four drawers visibly show Axi A2 with Rare, Uncommon, Common, and Common respectively. The complete Aklex Prime Link drawer text is identical before and after the change. The three large groups contain 43, 45, and 43 rows. No browser error events were recorded. Evidence: scratchpad/task94/job2-drawers-after.log:1; scratchpad/task94/job2-drawer-evidence-before.json:1; scratchpad/task94/job2-drawer-evidence-after.json:1.

The existing acquisition and drawer checks passed 11 cases and failed 1 case. The failure flags an existing Prime Sets file under a rule about where relic lists may be created. That file is identical to its checked-in version. The rule matches neither the original nor the fixed drawer. No repair was attempted. The separate named Wiki drawer check passed 1 case. Evidence: scratchpad/task94/job2-existing-after.log:1; scratchpad/task94/job2-existing-wiki-after.log:1; scratchpad/task94/job2-preservation.json:1; tests/acquisition-model/p63-single-source.test.mjs:126; src/lib/primeSets.js:10.

The final three named relic files gave 9 passed cases and 1 failed case. The failure still reports exactly 401 tier disagreements, unchanged from before the fix. Examples still include Forma in Lith V8 and Ayatan Amber Star in Requiem relics. The failure has been kept and the acquisition resolver has not been changed. Evidence: scratchpad/task94/job2-relics-before.log:1; scratchpad/task94/job2-relics-after.log:1.

The after-change checks total **24 passed cases and 2 failed cases**. There were no skipped cases in these selected runs.

| Named test file | Passed | Failed |
| --- | ---: | ---: |
| scratchpad/task94/drawers.vt.jsx | 1 | 0 |
| tests/mock-ipc/relic-group-drawer.vt.jsx | 2 | 0 |
| tests/ui/p42-prime-drawer-ssr.test.mjs | 4 | 0 |
| tests/ui/p55-blueprint-box.test.mjs | 2 | 0 |
| tests/acquisition-model/p63-single-source.test.mjs | 5 | 1 |
| tests/wiki-audit/audit.test.mjs, only the named real drawer proof | 1 | 0 |
| tests/relics/relicEntry.test.mjs | 5 | 0 |
| tests/relics/p60-relic-code.test.mjs | 4 | 0 |
| tests/relics/relicRarityMatchesDe.test.mjs | 0 | 1 |

The existing P42 check compared 5,074 prepared drawer rows across 750 Prime parts with DE and found no wrong tiers. The model checks found no differences across 1,109 Prime targets, 1,206 recipe components, and the catalog reward comparison. These are checks against the saved data, not a fresh online game-data check. Evidence: scratchpad/task94/job2-existing-after.log:1.

Each test command has a 180-second limit and low scheduling priority, uses named files, and has no standard input. Screen checks use one worker. The exact after-change commands are saved with the evidence. File: scratchpad/task94/job2-commands.txt:1.

## The 401 consumers
The failed rarity test reads the earlier item-acquisition answer, meaning the list of places returned before the drawer prepares its display. That answer normalizes relic rows without the DE tier lookup. The wrapper returns those rows, and the test checks them directly. This explains why the failed test can disagree with the final drawers. Files: src/lib/acquisitionInfo.js:2209; src/lib/acquisitionInfo.js:792; scripts/item-completeness.mjs:234; tests/relics/relicRarityMatchesDe.test.mjs:50.

The yes/no column asks whether the visible display uses those earlier relic tiers directly, without replacing them or applying the DE tier lookup. No requested display was found to do that. This is a code trace, not a live test of every screen.

| Display or consumer | Uses the earlier tier directly? | Evidence and effect |
| --- | --- | --- |
| Relics reward cards | No | Owned rewards are read from the export reward pool; catalog rewards use the relic parser. The screen reads these reward tiers. Files: src/lib/inventoryParser.js:3260; src/lib/inventoryParser.js:3280; src/lib/relicParser.js:247; src/lib/relicParser.js:260; src/screens/Relics.jsx:91; src/screens/Relics.jsx:529. |
| Relics acquisition drawer | No | The screen passes an earlier answer to the common drawer. Both drawer versions replace relic rows and apply the DE tier lookup before showing them. Files: src/screens/Relics.jsx:230; src/screens/Relics.jsx:603; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:93; src/components/AcquisitionDrawer.jsx:251. |
| Inventory acquisition drawer | No | The earlier answer is passed to those same prepared displays. Ingredient and blueprint rows have their own DE-backed preparation. Files: src/screens/Inventory.jsx:1005; src/screens/Inventory.jsx:1877; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:93; src/components/AcquisitionDrawer.jsx:251; src/components/BlueprintAcquisitionBox.jsx:49; src/components/BlueprintAcquisitionBox.jsx:59. |
| Inventory source tooltip, meaning the small information box shown over an item | No | Relic labels use the exact DE item-to-relic model. The older fallback also supplies the DE tier lookup. Files: src/screens/Inventory.jsx:1764; src/lib/acquisitionModel/tooltipRelicRows.js:15; src/lib/acquisitionModel/buildItemAcquisition.js:121. |
| Farming relic recommendations | No | Relic relationships and tiers come from the DE model. The catalog supplies chances for that tier. The visible list prints those chances, rather than the earlier rarity label. Files: src/lib/farmingTargets/relicPlaces.js:95; src/lib/farmingTargets/relicPlaces.js:106; src/screens/FarmingTargets.jsx:77. |
| Farming acquisition drawer | No | Its earlier answer passes through the same prepared drawer. The older Farming list shows progress and opens that drawer. Files: src/screens/FarmingTargets.jsx:352; src/screens/FarmingTargets.jsx:400; src/screens/FarmingTargets.jsx:480. |
| Prime Sets part tooltip | No | Part relic labels come from the DE model. The older drop list is used only for enemy labels in this tooltip. Files: src/components/PrimeSetCard.jsx:63; src/components/PrimeSetCard.jsx:74; src/lib/acquisitionModel/tooltipRelicRows.js:15. |
| Prime Sets acquisition drawer | No | It opens through the Inventory drawer path described above. Files: src/components/PrimeSetCard.jsx:30; src/screens/Inventory.jsx:1005; src/screens/Inventory.jsx:1877. |
| Prime Sets vault filter | No | It reads older drop-index relic names to determine vault status, but never reads or displays their rarity. This is the file flagged by the additional existing guard failure. Files: src/lib/primeSets.js:10; src/lib/primeSetParts.js:24. |
| Relic reward overlay, meaning the small window shown over the game | No | Its messages carry rewards read by the relic parser from export reward pools. It does not call the earlier acquisition resolver. Files: src/contexts/MonitoringContext.jsx:1080; src/contexts/MonitoringContext.jsx:1107; src/components/overlays/RelicRewardOverlay.jsx:104; src/lib/relicParser.js:247. |
| Relic picker overlay | No | Recommendations use owned inventory relic rewards, whose tiers come from the export reward pool. Files: src/contexts/MonitoringContext.jsx:1253; src/contexts/MonitoringContext.jsx:1261; src/components/overlays/RelicPickerOverlay.jsx:44; src/lib/inventoryParser.js:3280. |
| Mods and Cosmetics acquisition drawers | No | These are the other screen callers of the earlier resolver. They also use the shared prepared drawers. Files: src/screens/Mods.jsx:218; src/screens/Mods.jsx:526; src/screens/Cosmetics.jsx:359; src/screens/Cosmetics.jsx:539. |
| Settings acquisition coverage report | No tier display | It reads the earlier sources only to count entries with no known route. It exports item names, not rarity labels. Files: src/screens/Settings.jsx:542; src/lib/acquisitionAudit.js:204; src/lib/acquisitionAudit.js:245. |

The item model can also read older answers while collecting routes and crafting ingredients, but its displayed relic facts prefer the DE reward lookup. If export data is absent, the fallback can retain earlier tiers. These checks used the saved DE export and do not prove behavior without that data. Files: src/lib/acquisitionModel/buildItemAcquisition.js:121; src/lib/acquisitionModel/buildItemAcquisition.js:138; src/lib/acquisitionModel/deRelicTruth.js:46.

## What was not proved
The actual running app, a new binary, screen layout, real desktop commands, network requests, images, and navigation from Inventory to these drawers were not tested. The checks draw the actual drawer in a fake browser with saved player data and fake desktop answers. The alternative-group check adds one clearly marked test-only route to place the real relic group under alternatives. It does not claim that route exists in the game.

The headless check left these desktop commands unanswered: plugin:updater|check, log_terminal, start_log_scanner, fetch_url, relay_event, plugin:http|fetch, plugin:http|fetch_send, and ensure_card_images. No claim is made for those features. Evidence: scratchpad/task94/job2-drawer-evidence-after.json:1.

The 401 earlier-result tier disagreements and the separate Prime Sets guard failure remain outside this fix. No app build, deployment, Git write, GitHub write, or interaction with the running app occurred. The root AGENT_REPORT.md and TASK94_REPORT.md have the same saved hashes as before work started. Evidence: scratchpad/task94/job2-preservation.json:1.
