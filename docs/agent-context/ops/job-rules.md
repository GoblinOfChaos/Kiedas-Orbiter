# Job rules (read before every background job, test run, or status report)

1. Scope: one narrow task per job, with named files. Never "every item in the app".
2. Launch: always add `< /dev/null` to the launch command, or the job waits forever on input.
3. Tests: every test run uses `timeout 180`. Never a whole folder or the whole suite. Named files only. Farming tests are run by name whenever the job touches Farming Targets or relic places code. Known failures (missing wiki fixture in acquisitionText; Rahn Prism in vendorPlaces) are reported, not hidden.
4. Who edits: in this chat, plan first and wait for the user's confirmation before any change (AGENTS.md rule 2). Only helpers and background jobs, after the user has approved the plan, start editing at once with no approval requests and no stopping after planning (their briefs say so).
5. First check: read the job log within 2 minutes of launch. Stop the job if the log is not growing or repeats the same line.
6. Reporting: read the log before saying a job is progressing. Quote the log size and the last line.
7. Public text: commit messages and GitHub posts state facts only. No tool or provider names, no references to people.
8. PLAIN EVERYDAY ENGLISH IN EVERY REPLY, NO EXCEPTIONS. The user is not a programmer. Every message to the user (answers, plans, status reports, questions, summaries) uses ordinary words, whatever the topic or context. No programming terms (boundary, provider, unmount, nesting, listener, hook, refactor, state, render, and similar) unless explained in the same sentence. Say what the user would see in the app and what the change does for them; file names and line numbers go last, as a reference only.
9. THE USER KNOWS NO CODING AT ALL (told many times over months). Never ask them to choose a tool, method or technical option, or to explain a technical thing. You decide and state it in one plain sentence. Questions to them are only about what they want to see in the app, permission for spending or system-wide changes (say what and why in plain words), or a yes/no on an outcome. Once they approve a goal, keep going through all its steps without stopping to ask "shall I continue?".
