# Full review

The default mode. [SKILL.md](SKILL.md) comes first: arguments, safety rules, **Set up**, the browser rules and **Clean
up**. Step 1 is **Set up** there.

## Looking hard

- **Try to break it**, using the list at the top of [perspectives.md](perspectives.md), not just the happy path.
- **Finish the job.** Every flow and control the level covers is either actually used or listed as untested with the
  reason. Opening a screen, or running the page checks on it, doesn't count as testing it. Don't drop an area because it
  is awkward to drive (dragging, keyboard moves, menus, editing and deleting in Settings): try another way first.

## Levels

| | low | medium (default) | high |
|---|---|---|---|
| Screens | main screens and core flows | every screen | every screen |
| Perspectives | 1, 2 + automated checks | all 8 | all 8 |
| Widths | 1280, 375 | 1280, 375 | 1440, 1024, 768, 375 |
| Themes | one | both | both |
| Languages | English | English, one long (`ru` or `pt-BR`), one CJK (`ja` or `zh`) | all 8 |
| Roles | owner | owner on every screen; guest and member on the main screens | all four on every screen |
| Failure cases | none | server stopped, one refused save | those plus slow network, each save type refused, reconnecting |
| Findings, at most | 8 | 15 | 30 |
| Suggestions | main screens; speed, feedback, polish | every screen, all lenses | every screen and role, all lenses, plus whole-app ones |
| Suggestions, at most | 8 | 20 | 40 |

## 2. Review

Read [screens.md](screens.md), [perspectives.md](perspectives.md), [suggestions.md](suggestions.md), `docs/ui-style-guide.md`
and `docs/removed-ui.md`, once each. First check the screen list against the code
(`ls app/src/lib/components`, `SETTINGS_TABS` in `app/src/lib/stores/workspace.ts`) and add any screen it lacks.

Say which screens and perspectives you will cover. Then go screen by screen, not perspective by perspective (it means far
less navigating). On each screen:

1. **Check.** `__ui.go(…)` takes you there and returns the page checks' leads. Run `__ui.leads()` again after a change of
   width, theme or language, and `__ui.leads('.drawer')` (or another selector) for an open panel, dialog or sheet.
   Leads are not findings. Look at each before believing it: a deliberate scroller, a decorative element or a muted
   placeholder can trip a check, and it can't judge text over images or gradients.
2. **Look.** Take a screenshot (see **Use the browser cheaply**) and really examine it. The checks can't see
   misalignment, bad hierarchy, confusing wording or a control that looks switched off.
3. **Use it.** Walk the level's perspectives, doing the flows for real: submit, save, delete, cancel, reload and check it
   stuck.
4. **Break it:** go through "Try to break it" for the controls on this screen.
5. **Critique it:** now that it has been used, go through the level's lenses in [suggestions.md](suggestions.md). Count the
   clicks the main tasks took. Note ideas while the experience is fresh.
6. **Check health:** `read_console_messages` (errors) and `read_network_requests` for failed or repeated requests.

Keep a running list of candidates (findings and suggestions apart), and of what you tested and skipped. After each screen, tell the user in a line where
you are.

## 3. Confirm

A finding is something you **reproduced**. For every candidate:

- Reproduce it a second time from a fresh state (reload first).
- Record: steps, what happened, what should happen, width, theme, language, role.
- Rule out your own tools (the tool traps in SKILL.md) and the page checks' limits. If in doubt, measure with
  `__ui.measure`.
- Find the responsible file and line (search for the class name or the translation key's text). Read enough to describe the
  cause; if you can't find it, name the component and say the cause is unconfirmed.
- Merge duplicates: one problem seen on five screens is one finding that names all five.

Drop what doesn't reproduce. If something happened once and might matter, list it in the report under "Seen once", not
as a finding.

Then sort the other list. Put every suggestion through the **finding or suggestion** test in
[suggestions.md](suggestions.md): anything that fails it moves to findings and has to be reproduced like the rest. Check
each remaining suggestion against that file's bar, including that the app doesn't already do it.

## 4. Report

There are two lists, reported separately. **Findings** go in the findings card. **Suggestions** go in their own table and
never in the card.

### Findings

Rank by how much it hurts the people using the app. Severity:

- `important`: blocks or breaks a task, loses or misstates data, locks out keyboard, screen reader or phone users, or
  fails WCAG 2.1 AA on a main flow.
- `pre_existing`: only with target `changed`: a real problem the diff neither caused nor worsened. In every other run,
  grade by impact with the other two.
- `nit`: minor or cosmetic, but still something wrong. An idea for making acceptable UI better is not a `nit`.

Call `ReportFindings` **once**, with `level` set to the level reviewed and at most the level's number of findings, most
severe first (cut from the bottom, and say how many were cut). With no findings, call it with an empty list. Each finding
has:

- `category`: `first-time`, `everyday`, `keyboard-a11y`, `phone`, `visual`, `stress-i18n`, `roles` or `failures`.
- `file` (relative to the repository) and `line`.
- `summary`: two or three short sentences: the problem as a user meets it, where and when, then "Fix:" and the change.
  "Fix:" is what repairs the problem, with no extra improvements folded in; those are suggestions.
- `short_summary`: the claim alone, at most 60 characters.
- `failure_scenario`: the steps to reproduce, with width, theme, language and role, ending in what happens.
- `severity`, as above. Leave `verdict` off.

### Suggestions

**Suggestion** is its own rank, below `nit` and apart from the other three. The findings card has no place for it, so don't
pass suggestions to `ReportFindings` in any form. Rate, number and table them as [suggestions.md](suggestions.md) says.

### The report file and the reply

Write `.ui-review/reports/<YYYY-MM-DD-HHMM>.md`: arguments; the findings with their steps (including any cut) and a
`Status` column (`open`, `fixed`, `skipped`, `no_change_needed`); a **coverage table** of screens against what was tested,
skipped and why; "Seen once"; the few things you would do first; and the `## Suggestions` section. Text only: don't
promise saved screenshots.

Then reply: how many findings and what matters most (without repeating the card), what was **not** tested, the
**Suggestions** table, and the report's path as a link. A short or empty list of either kind is a fine result when it is
honest. Don't pad one, and don't call a partly covered area clean.
