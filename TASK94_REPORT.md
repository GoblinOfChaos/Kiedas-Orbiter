# TASK-94 JOB1 evidence report

Only JOB1 is being investigated. Existing source, tests, player data, and the already modified root AGENT_REPORT.md are preserved. New investigation files are under scratchpad/task94/. No builds, deployments, Git writes, GitHub writes, or interaction with the running app are authorized.

## Missing pair
The current saved DE file has 4,801 distinct relic/reward pairs and 607 different reward items. All 4,801 pairs survive both the old ingredient rows and the model replacement, meaning the newer code that replaces relic rows using exact item paths. No pair is missing, and no tier is wrong after preparing drawer rows and opening grouped rows in the comparison. The old rows contain 4,807 total relic rows, including six outside the truth set; model rows contain exactly 4,801. The four refinement versions repeat rewards, giving 19,208 raw records before duplicates are removed. Evidence: scratchpad/task94/missing-pair.json:1.

The November 3 claim of one missing pair is not reproduced. It is not possible to honestly name that old pair or blame a code line from this current result. The current source file was modified November 9 at 20:44:40 UTC; the comparison ran November 9 at 23:45:31 UTC. No fix has been applied.

## Vault status
The parser explicitly returns false for Axi A2 because it is on the Baro relic list, before checking saved vault fields. The four saved Axi A2 entries have no vaulted, isVaulted, or vaultedAt field. The catalog value is false. This value comes from the code list, not from a current DE vault flag or the saved Wiki supplement. The list comment says it was checked against Wiki data on August 12, 2026. Files: src/lib/relicParser.js:93; src/lib/baroRelics.js:1; scratchpad/task94/missing-pair.json:1.

The saved Wiki supplement marks Aklex Prime and Lex Prime as not vaulted and lists Axi A2 rewards, but those are weapon-level flags. They are not a relic vault flag. Its Axi A2 rewards agree with DE: Aklex Prime Link Rare, Aklex Prime Blueprint Uncommon, Lex Prime Blueprint Uncommon, Lex Prime Barrel and Receiver Common. File: /home/jedwards/.local/share/kiedas-orbiter-preview/data/assets/data/wiki-prime-relic-drops.json:1.

The requested warframe-sources tools are not connected in this session. Launching the configured server through its SDK client closed the connection during initialization. A scratch adapter then called the unchanged server's actual tools in the same process. public_export_get succeeded and returned DE's Axi A2 records, without vault metadata. worldstate_get and both wiki_page_get calls returned "error: fetch failed". Evidence: scratchpad/task94/sources-inprocess.json:1.

The official Wiki's indexed Axi A2 page describes it as a Baro exclusive with rotating availability. Its Relic page expressly distinguishes Baro relics from normally vaulted relics. This supports the app's false value for normal vault status; it does not prove the relic is on sale today. The Axi A2 page lists a Baro sale on October 2, 2026, later than the code comment's August 12 check. Exact Wiki revision freshness could not be verified because direct page/API access failed. Sources: https://wiki.warframe.com/w/Axi_A2 and https://wiki.warframe.com/w/Relic.

The source tool's DE cache provenance says its index was retrieved October 26, 2026. That is older than the November 9 saved DE file's modification time. However, parsing both files gives exactly equal content, with 4,801 pairs and 607 rewards in each. The different byte hashes reflect file formatting. Thus the app copy was written more recently, but no newer DE relic content was established. The source tool's fetched_at is the time it read the cache, not proof of a fresh download. Evidence: scratchpad/task94/source-metadata.json:1.

## Screen check
The real Relics screen passed the ownership check in Preview mode, using the existing mock-ipc kit. This draws the actual screen with saved player files and substitutes answers for the desktop backend. It opens no app window and does not contact the running app.

| Filter | Rendered relic rows | Axi A2 |
| --- | ---: | --- |
| All, the default | 800 | Listed, Intact 2 |
| Owned | 98 | Listed, Intact 2 |
| Unowned | 702 | Absent |

Only the ownership button changed. The saved inventory independently contains two /Lotus/Types/Game/Projections/T4VoidProjectionPBronze relics. The parser groups these as owned Axi A2. The exclusion under Unowned is therefore expected, not a missing catalog entry. The underlying check rejects owned rows under Unowned before applying other filters. Files: src/screens/Relics.jsx:122; scratchpad/task94/screen-evidence.json:1; scratchpad/task94/catalog-counts.json:1.

The player's total is 2,158 individual relic copies, spread across 98 owned relic rows. This copy count is different from the 800 catalog-plus-owned rows. Counts describe this saved account snapshot, not fixed game totals. Evidence: scratchpad/task94/catalog-counts.json:1.

Actual Preview acquisition drawers were also mounted under the same real-data providers. Scratch buttons selected the exact reward paths from Axi A2's real catalog. This proves drawer rendering with real data, but does not prove navigation to those drawers from Inventory.

| Reward drawer | DE tier and prepared row | What the player-facing drawer rendered |
| --- | --- | --- |
| Aklex Prime Link | Rare | Axi A2 (Rare), confirmed |
| Lex Prime Blueprint | Uncommon | A summary of 43 sources; no way to open its child rows |
| Lex Prime Barrel | Common | A summary of 45 sources; no way to open its child rows |
| Lex Prime Receiver | Common | A summary of 43 sources; no way to open its child rows |

This proves a display fault. All three Lex drawers retain the correct Axi A2 row and tier in their prepared data, but the player cannot see them. When there are more than 30 relic rows, preparation replaces them with one group containing all rows. The Preview drawer chooses that group as its first, featured source, then prints only its summary. Expansion buttons exist only for groups in the later alternatives section. These three drawers have no alternatives and no expansion buttons at all. This is not a lost reward pair in the comparison. Files: src/lib/relicSources.js:294; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:110; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:178; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:213; scratchpad/task94/drawer-evidence.json:1.

Both successful screen/filter assertions and drawer checks recorded no browser error events. The fake backend left seven commands unanswered: log_terminal, start_log_scanner, fetch_url, relay_event, plugin:http|fetch, plugin:http|fetch_send, and ensure_card_images. No proof is claimed for scanning, network requests, or image availability. Evidence: scratchpad/task94/screen-evidence.json:1; scratchpad/task94/drawer-evidence.json:1.

## Tests
The exact requested command completed with 2 file-level passes and 1 file-level failure: relicEntry and p60-relic-code passed; relicRarityMatchesDe failed. It reported no reason in the isolated test runner. Command: timeout 180 nice -n 19 node --test --test-concurrency=2 tests/relics/relicRarityMatchesDe.test.mjs tests/relics/relicEntry.test.mjs tests/relics/p60-relic-code.test.mjs < /dev/null. Evidence: scratchpad/task94/relic-tests.log:1.

Running the failed named test with --test-isolation=none exposed its assertion: "401 relic rows disagree with DE". Examples include Ayatan Amber Star in Requiem I through IV and Forma in Lith V8, each showing Uncommon where DE says COMMON. This is a real failed check, but it checks an earlier acquisition result rather than the completed drawer rows checked above. The test reads result.acquisition.result.sources directly, without the drawer's model replacement or DE rarity index. The acquisition resolver normalizes drop sources without that index. No source or test repair was attempted. Files: tests/relics/relicRarityMatchesDe.test.mjs:50; src/lib/acquisitionInfo.js:2209; scratchpad/task94/rarity-inprocess.log:1.

Running the other two named files without isolation exposed all their individual cases: 9 passed, 0 failed. Evidence: scratchpad/task94/entry-code-inprocess.log:1.

The final named UI batch passed the Relics ownership test and failed the drawer visibility test. A follow-up of the named drawer test recorded all four drawers and failed specifically for Lex Prime Blueprint, Barrel, and Receiver. Aklex Prime Link was visible with the correct tier. The follow-up took about 10 seconds. Evidence: scratchpad/task94/ui-final.log:1; scratchpad/task94/drawers-final.log:1.

All test commands used timeout 180, nice -n 19, and disconnected standard input. UI runs used one worker, with named files only. No build was run. Scratch probe setup was adjusted for Preview mode, early fake-backend initialization, and saving evidence to a filesystem path; these adjustments did not change app source or existing tests.

## What was not proved
- The unnamed November 3 missing pair and its original cause were not established. The current full comparison has no missing pair.
- Live WorldState, today's Baro stock, and exact current Wiki revision dates could not be fetched. The Wiki comparison used the official site's search index.
- The running Preview binary, real desktop backend, screen layout, images, and navigation from Inventory to the part drawers were not tested. No build, app launch, app shutdown, or deployment occurred.
- The 401 earlier-result tier disagreements have not been repaired or audited across every other consumer. They do not establish 401 wrong visible drawer labels.
- No fix has been applied for the confirmed grouped-source display fault.

## Suggested next step
Fix the confirmed display fault in a separately authorized change: give a featured source group the same expansion control and child-row rendering already used for alternative groups. Keep its exact stored Axi A2 tiers. Then re-run the named drawer check until all four rewards visibly name Axi A2 with the correct tiers. The scratch evidence already gives a repeatable failing case. Files: scratchpad/task94/drawers.vt.jsx:1; src/preview/acquisition/PreviewAcquisitionDrawer.jsx:167.

Separately decide whether the rarity test is intended to check earlier acquisition results or final drawer labels. If final labels are intended, make it run the actual replacement and DE-tier preparation steps; if earlier results must also be corrected, audit their consumers before changing the resolver. Preserve the current failing assertion until that scope is decided. File: tests/relics/relicRarityMatchesDe.test.mjs:50.

To investigate the historical single omission, obtain the November 3 source/data snapshot or the original comparison script and output. Do not guess a missing item from the current clean pair comparison.
