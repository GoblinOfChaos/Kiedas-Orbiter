# TASK-12 language change and Reload UI check

## Run 1

Stopped after the first test batch because the new tests encountered unexpected test setup problems. The brief says, "Stop and report exact findings. Do not try fixes." No fixes or second run were attempted. This task is incomplete.

One new test file was added with the three requested cases. No app files were changed. No build, deployment, git write, GitHub write, visible window, or browser was used. The owner's Preview app was not started or stopped. Existing unrelated work was preserved.

The two language-change cases failed before clicking a language button. The new test looked for a Preview-only marker, while the test command did not enable Preview mode. Their results do not show whether language changes reload successfully, and no language-change wait time was measured.

The Reload UI case observed one reload request while a separate request was still waiting for an answer. The test observed this after 2211 milliseconds. However, the case failed its final check because the fake browser reported unavailable sound support. This is a limited observation, not a passing test or proof that the real app recovers.

The batch also reported three errors from the test connection used to stand in for the app's background half. These are test setup failures, not evidence of the reported "Couldn't find callback id" error in the deployed app.

The actual output included:

```text
 × tests/mock-ipc/language-reload.vt.jsx > Settings: a language change must reload when check_exports does not answer 8346ms
   → the requested Settings button must exist: expected undefined to be truthy
 × tests/mock-ipc/language-reload.vt.jsx > Settings: a language change reloads when check_exports fails 8586ms
   → the requested Settings button must exist: expected undefined to be truthy
[language-reload Reload UI] waitedMs=2211 reloadCalls=1 pendingAtReload=["get_platform_info"]
 × tests/mock-ipc/language-reload.vt.jsx > Settings: confirmed Reload UI reloads with another command still pending 10670ms
   → expected [ Array(1) ] to deeply equal []
```

The last failure showed this captured sound error:

```text
TypeError: (window.AudioContext || window.webkitAudioContext) is not a constructor
```

The three additional errors were:

```text
TypeError: Cannot read properties of undefined (reading 'transformCallback')
TypeError: window.__TAURI_INTERNALS__.transformCallback is not a function
TypeError: window.__TAURI_INTERNALS__.transformCallback is not a function
```

The final output and exit result were:

```text
 Test Files  1 failed (1)
      Tests  3 failed (3)
     Errors  3 errors
   Start at  17:00:58
   Duration  28.22s (tests 98%, environment 2%)
exit code: 1
```

No "Couldn't find callback id" message was observed in this fake-answer batch. Neither a real reload nor a stuck full-screen loading screen was tested successfully. The reload call was counted rather than performed, as required for the fake-answer tests.

Part 2 was not started because of the stop instruction. The new named real-app check was not added. There is no real-app command output, no repeated language/reload result, no deployed app log search, and no build-stamp comparison. Whether the deployed build matches the latest code remains unknown. The three repeated hidden checks and both language cases remain unproven.

The only test command run was:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center/tests/mock-ipc
SCREENS=Settings timeout 178 nice -n 19 npx vitest run language-reload --reporter=verbose < /dev/null
```

Files added:

- `tests/mock-ipc/language-reload.vt.jsx`
- `TASK12_REPORT.md`

Existing unrelated work left in place:

- `AGENT_REPORT.md`
- `tests/acquisition-model/p63-single-source.test.mjs`
- `TASK94_FIX_REPORT.md`
- `TASK94_REPORT.md`
- `scratchpad/task94/`

## Run 2

The second-run brief authorizes fixing the three test setup problems and running both parts. The fake-answer work is complete. The real-app run was blocked by the container environment. The first-run findings above are preserved.

The test now enables Preview mode before importing the screens, installs a silent sound stand-in, and initializes the fake desktop connection before importing providers. The installed Tauri mock supplies the callback registration function; the test checks it exists. Each case records its observation time and the requests waiting when reload was called.

The slow-answer case now reaches the real language handler. It found a product failure, not a setup failure: after 4036 milliseconds, reload had not been called and the language loading screen remained visible while the request was still waiting. No app fix will be attempted. As the second-run brief explicitly requires, the other cases and the real-app batch will still run.

```text
[language-reload no answer] waitedMs=4036 reloadCalls=0 loadingOverlay=true pendingNow=["check_exports"] pendingAtReload=null
 × tests/mock-ipc/language-reload.vt.jsx > Settings: a language change must reload when check_exports does not answer 13075ms
   → language change must reload despite the unanswered check_exports: expected "vi.fn()" to be called 1 times, but got 0 times
```

The complete fake-answer batch finished with one failed test and two passing tests. The sound and callback setup errors from Run 1 did not recur. The failed-export message below was deliberately supplied by the test.

```text
[language-reload failed reply] waitedMs=2218 reloadCalls=1 loadingOverlay=true reloadAfterMs=15 pendingAtReload=[]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change reloads when check_exports fails 11061ms
[language-reload Reload UI] waitedMs=2204 reloadCalls=1 reloadAfterMs=1505 pendingAtReload=["get_platform_info"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: confirmed Reload UI reloads with another command still pending 11219ms
 Test Files  1 failed (1)
      Tests  1 failed | 2 passed (3)
   Start at  17:13:54
   Duration  35.90s (tests 99%, environment 1%)
exit code: 1
```

The failed-reply case still shows the loading screen in the fake browser because reload is counted rather than performed. That case proves the reload request, not recovery after a real reload. There was no callback-id warning in this batch. The slow-answer failure is limited to the 4036 millisecond observation window. Reading the handler explains the result: it waits for the export request before entering the reload function, so that function's 1500 millisecond wait limit has not started. No app code was changed.

Command run:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center/tests/mock-ipc
SCREENS=Settings timeout 178 nice -n 19 npx vitest run language-reload --mode preview --reporter=verbose < /dev/null
```

The named hidden check has been added. It changes language and presses Reload UI in three rounds, checks for a new document and working Settings after each, and searches new app log entries and the driver output for callback-id messages. Reload UI receives an automated yes answer in the throwaway document. It stops on the first failed recovery and saves the observations. The JavaScript and shell syntax checks both exited 0. The one authorized real-app batch was attempted once, with the result below.

The real-app command exited 1 before entering the container or starting the check. The exact output was:

```text
Failed to obtain podman configuration: set sticky bit on: chmod /run/user/1000/libpod: read-only file system
Create it now, out of image registry.fedoraproject.org/fedora-toolbox:latest? [Y/n]:
exit code: 1
```

The command had no input, so no affirmative answer was supplied to that prompt. No retry or environment repair was attempted. There are no real-app pass/fail lines because the check never started. This was not the wrapper's refusal because Preview was already open.

Command attempted exactly once:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center
distrobox enter kiedas-orbiter -- bash -lc "cd ~/kiedas-orbiter/.preview-work/stage4-command-center && nice -n 19 timeout 470 scripts/headless/real-app-check.sh language-reload" < /dev/null
```

What is known: a deliberately unanswered export request left the fake screen loading for at least 4036 milliseconds, with no reload. A deliberately rejected request called reload. Confirmed Reload UI called reload while another request was pending.

What is still unknown: whether the deployed app shows the callback-id warning, whether its loading screen clears after each of six real reloads, and whether its build stamp matches the latest source. The current source commit is 600f45e24a9500aea63af666563190e2153255f7. No deployed build stamp was read. The new hidden check has passed syntax checks only; its runtime behavior has not been verified. No game data was invented or changed, and the owner's Preview app was not started or stopped. No app fix, build, deployment, git write, GitHub write, visible browser, or visible window was performed.

Only the allowed test, named-check scripts, and this report were edited in Run 2. Existing unrelated changes were left in place.

Files and evidence:

- Updated test: `tests/mock-ipc/language-reload.vt.jsx`
- New named check: `scripts/headless/real-app-check.mjs`
- Updated check list: `scripts/headless/real-app-check.sh`
- This report: `TASK12_REPORT.md`
- Full fake-answer output: `/tmp/task12-run2-mock.log`
- Full blocked real-app output: `/tmp/task12-run2-real.log`

## Run 3 (fix)

The fix brief authorizes changes to both language-change paths. Both now wait up to 30 seconds for the language data check. If there is no answer, they write the requested warning and continue to reload. The timer is cleared when the check answers or fails. A failed check still proceeds to reload. The saved language and the arguments sent to the check are unchanged.

The unanswered-request test now advances a pretend clock. It checks that reload has not happened before 30 seconds, that the exact warning appears at 30 seconds, and that reload is called once after the existing reload function's additional 1.5 second wait. The other two requested cases are kept.

All three requested tests passed in one batch, with exit code 0. The pretend clock reached 30000 milliseconds before the warning appeared and 31500 milliseconds before the one reload request. The extra 1500 milliseconds comes from the existing reload function waiting for the unanswered request. That function was not changed. The failed check requested reload after 16 milliseconds. Confirmed Reload UI requested reload after 1511 milliseconds while `get_platform_info` was still waiting for an answer.

The real output lines were:

```text
Language data check timed out after 30 s; reloading anyway
[language-reload no answer] fakeTimeMs=31500 warningAfterMs=30000 reloadCalls=1 reloadAfterMs=31500 loadingOverlay=true pendingNow=["check_exports"] pendingAtReload=["check_exports"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change must reload when check_exports does not answer 8742ms
[language-reload failed reply] waitedMs=2220 reloadCalls=1 loadingOverlay=true reloadAfterMs=16 pendingAtReload=[]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change reloads when check_exports fails 11688ms
[language-reload Reload UI] waitedMs=2208 reloadCalls=1 reloadAfterMs=1511 pendingAtReload=["get_platform_info"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: confirmed Reload UI reloads with another command still pending 11704ms
 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  17:20:14
   Duration  32.76s (tests 98%, environment 1%)
exit code: 0
```

The failed-check message was deliberate: `Failed to switch game language: Error: TASK12 deliberate check_exports failure`. The test runner also printed a configuration warning about using oxc instead of esbuild. No configuration changes were attempted. No callback-id message was seen in this output. The loading screen is still present in the fake browser because the test counts reload requests instead of actually reloading the page. These results prove the reload requests, not real screen recovery.

The existing named App check also passed, with exit code 0. It checks where the first-setup screen sits inside the app, not the first-setup language-change behavior. Its actual output was:

```text
✔ tests/app/errorBoundaryPlacement.test.mjs (79.848861ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 91.531886
exit code: 0
```

Commands run, once each:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center/tests/mock-ipc
SCREENS=Settings timeout 178 nice -n 19 npx vitest run language-reload --mode preview --reporter=verbose < /dev/null
```

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center
timeout 178 nice -n 19 node --test tests/app/errorBoundaryPlacement.test.mjs < /dev/null
```

The real app was not rebuilt or redeployed in this job, so the deployed app still has the old behavior. No real-app check was run. A counted reload in the fake browser cannot prove that a real loading screen clears, or that the real app avoids callback-id warnings. The first-setup language change was changed but was not directly exercised by an existing test. Successful checks that answer before the limit and removal of their timers were reviewed in the change, not separately tested in this run. No visible window was opened, and the owner's Preview app was not started or stopped. No git write or GitHub write was performed.

Final checks found no changes to the contents of the 55 existing unrelated files recorded before editing. The final list of changed files contains only the four allowed files in addition to the existing work. `git diff --check` exited 0.

Files changed in this run:

- `src/App.jsx:174-189`, only the first-setup language-change function, 12 added lines and 1 removed line.
- `src/screens/Settings.jsx:1128-1143`, only the language picker action, 12 added lines and 1 removed line.
- `tests/mock-ipc/language-reload.vt.jsx:39` and `:77-99`, the unanswered-request case and clock cleanup. The other two cases were kept.
- `TASK12_REPORT.md`, this added section. Earlier runs are preserved.

Existing named App check: `tests/app/errorBoundaryPlacement.test.mjs`.

Full output: `/tmp/task12-run3-mock.log` and `/tmp/task12-run3-app.log`.

## Run 4

The limit-adjustment brief authorizes raising the language data wait limit from 30 seconds to 120 seconds in both language-change handlers. Only those two limits and their warning messages were changed in the app. The warning now reads `Language data check timed out after 120 s; reloading anyway`.

The existing slow-answer test uses a pretend clock. It now checks that there is no warning or reload at 119999 milliseconds, that the warning appears at 120000 milliseconds, and that reload follows at 121500 milliseconds after the existing reload function's additional 1500 millisecond wait. The other two test cases are unchanged.

No build or deployment is part of this job. As described in the assigned brief, the deployed app still has the 30 s limit until rebuilt. No real-app check will be run.

All three tests passed in the single allowed batch, with exit code 0. The real output lines were:

```text
Language data check timed out after 120 s; reloading anyway
[language-reload no answer] fakeTimeMs=121500 warningAfterMs=120000 reloadCalls=1 reloadAfterMs=121500 loadingOverlay=true pendingNow=["check_exports"] pendingAtReload=["check_exports"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change must reload when check_exports does not answer 9276ms
[language-reload failed reply] waitedMs=2216 reloadCalls=1 loadingOverlay=true reloadAfterMs=13 pendingAtReload=[]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change reloads when check_exports fails 11758ms
[language-reload Reload UI] waitedMs=2201 reloadCalls=1 reloadAfterMs=1509 pendingAtReload=["get_platform_info"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: confirmed Reload UI reloads with another command still pending 11712ms
 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  17:30:28
   Duration  33.38s (tests 98%, environment 1%)
exit code: 0
```

The failure message `Failed to switch game language: Error: TASK12 deliberate check_exports failure` was expected and deliberately supplied by the failed-answer test. The runner repeated its existing configuration warning about using oxc instead of esbuild. No configuration changes were made.

No callback-id message was seen in the test output. The loading screen remains visible in the fake browser because reload is counted instead of performed. These tests prove the reload requests and the Settings wait limit. They do not prove recovery after a real reload or the absence of callback-id warnings in the deployed app. The first-setup handler's limit and warning were changed but its behavior was not directly tested in this batch.

The only test command run was:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center/tests/mock-ipc
SCREENS=Settings timeout 178 nice -n 19 npx vitest run language-reload --mode preview --reporter=verbose < /dev/null
```

No real-app check, build, deployment, git write, GitHub write, visible window, or browser was used. The owner's Preview app was not started or stopped.

Comparison with the saved starting state confirmed that only the four allowed files changed, all 32 existing unrelated files kept their contents, and the earlier report remained intact. No new changed or untracked paths appeared. `git diff --check` exited 0.

Files and evidence:

- `src/App.jsx:181` and `:183`: the first-setup warning and wait limit.
- `src/screens/Settings.jsx:1135` and `:1137`: the Settings warning and wait limit.
- `tests/mock-ipc/language-reload.vt.jsx:81`, `:86`, `:93`, and `:99`: the pretend-clock advance, warning, recorded time, and reload-time expectation.
- `TASK12_REPORT.md`: only this Run 4 section was added. Earlier runs are preserved.
- Full test output: `/tmp/task12-run4-mock.log`.

## Run 5

This job adds a record of the requests still waiting for an answer when reload is called. Each tracked request now keeps its command name. The reload record includes those names, the time spent in the reload function, and its existing wait limit. It is written at info level. When requests remain, the same details also go to the console warning output. One attempt to send queued logs is started without waiting for it before reload.

The existing wait limit, request answers, and waiting steps are unchanged. The Reload UI test now checks that both the saved log event and console warning name `get_platform_info`, and that the warning comes before the reload call.

All three language and reload cases passed in one run, with exit code 0. The new record named `check_exports` after 1500 milliseconds in the pretend-clock case. In the Reload UI case, it named `get_platform_info` after 1507 milliseconds. The reload was called after 1508 milliseconds. The test confirmed that exactly one info-level reload record was sent to the fake log receiver with the expected command name, elapsed time, and 1500 millisecond limit. It also confirmed that the console warning contained the same details and came before reload.

Actual output lines:

```text
reload.pending { pending: [ 'check_exports' ], waited_ms: 1500, timeout_ms: 1500 }
[language-reload no answer] fakeTimeMs=121500 warningAfterMs=120000 reloadCalls=1 reloadAfterMs=121500 loadingOverlay=true pendingNow=["check_exports"] pendingAtReload=["check_exports"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change must reload when check_exports does not answer 7647ms
[language-reload failed reply] waitedMs=2214 reloadCalls=1 loadingOverlay=true reloadAfterMs=9 pendingAtReload=[]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: a language change reloads when check_exports fails 9734ms
reload.pending { pending: [ 'get_platform_info' ], waited_ms: 1507, timeout_ms: 1500 }
[language-reload Reload UI] waitedMs=2204 reloadCalls=1 reloadAfterMs=1508 pendingAtReload=["get_platform_info"]
 ✓ tests/mock-ipc/language-reload.vt.jsx > Settings: confirmed Reload UI reloads with another command still pending 9739ms
 Test Files  1 passed (1)
      Tests  3 passed (3)
   Start at  18:55:56
   Duration  27.67s (tests 98%, environment 2%)
exit code: 0
```

The existing named check that reads the logging code also passed, with exit code 0. It checks safe cleanup of screen work and the logging code's cleanup function. It does not directly test the new reload record. Its actual output was:

```text
✔ tests/ui/effect-cleanup.test.mjs (116.288785ms)
ℹ tests 1
ℹ suites 0
ℹ pass 1
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 123.627227
exit code: 0
```

Commands run once each:

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center/tests/mock-ipc
SCREENS=Settings timeout 178 nice -n 19 npx vitest run language-reload --mode preview --reporter=verbose < /dev/null
```

```bash
cd /home/jedwards/kiedas-orbiter/.preview-work/stage4-command-center
timeout 180 nice -n 19 node --test tests/ui/effect-cleanup.test.mjs < /dev/null
```

The failed-answer message was deliberately supplied by the test: `Failed to switch game language: Error: TASK12 deliberate check_exports failure`. The runner repeated the previously recorded warning about oxc taking precedence over esbuild. No configuration changes were made.

No callback-id error was seen in these outputs. Reload is counted rather than performed in these tests, so the visible loading screen in the fake page does not prove a stuck screen after a real reload. No real-app check, build, deployment, Git write, GitHub write, visible browser, or visible window was used. The owner's Preview app was not started or stopped. The installed app does not have this logging until rebuilt.

Still unproven: recovery after a real reload, whether the installed app produces callback-id warnings, and whether a final queued log record reaches disk before the page closes. The final send attempt deliberately does not delay reload. A pending log-delivery request is named `structured_log_batch` in the code, but that pending-request case was not separately exercised.

The saved comparison confirmed that all 34 existing unrelated files kept their contents and the earlier report remained intact. The only newly changed path was the allowed logging file. Only the three allowed files were edited in this run. `git diff --check` exited 0.

Files and evidence:

- `src/lib/logging/logger.js:69-75`: optional request label kept on the tracked promise, the object representing its eventual answer.
- `src/lib/logging/logger.js:90` and `:185-186`: log delivery and regular commands supply their names.
- `src/lib/logging/logger.js:192-193` and `:211-218`: elapsed time, pending names, info event, console warning, and one send attempt without waiting. The reload call is at line 219.
- `tests/mock-ipc/language-reload.vt.jsx:133` and `:147-157`: checks for the saved record, its contents, and the console warning before reload.
- `TASK12_REPORT.md:264`: only this Run 5 section was added; Runs 1 through 4 are preserved.
- Existing named check: `tests/ui/effect-cleanup.test.mjs`.
- Full outputs: `/tmp/task12-run5-mock.log` and `/tmp/task12-run5-logger.log`.
