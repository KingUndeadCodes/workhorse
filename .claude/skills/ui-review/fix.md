# Changing the UI after a full review

Read this only when something is to be changed. [SKILL.md](SKILL.md) still applies: safety rules, **Set up**, the
browser rules and **Clean up**. For findings see [full.md](full.md); for style critiques see [style.md](style.md).

## Fix findings (only with `--fix`, or when the user asks afterwards)

Report first. These rules hold however the request arrives, including the findings card's **Apply fixes** button, which
sends a request to apply every listed finding with minimal edits:

- **Findings only.** `--fix`, **Apply fixes** and requests like "fix everything" or "fix all of these" mean the findings.
  They never include a suggestion, and don't build one in passing while fixing a finding.
- **Recheck every fix in the throwaway copy.** A request for minimal edits, or not to re-run the review, doesn't remove
  this: rechecking a fix is not another review. Tests alone don't count.

Fix with the smallest change that does it. Then:

1. If the copy was already cleaned up, set it up again (**Set up**). The old steps need the seeded data.
2. The app uses the real source, so app fixes show at once; reload before rechecking. The copy's API does **not**: after
   any change in `server/` or `domain/`, in this order, `preview_stop` the `ui-review-api` preview, run
   `sandbox.mjs sync`, `preview_start` it again, and wait until the app loads data before rechecking.
3. Reproduce each fixed finding's original steps in the copy, at the same width, theme, language and role. If you can't
   recheck one, say so, and don't describe it as verified.
4. Run `npm test` and `npm run check` in `app/`, and `npm test` and `npx tsc --noEmit` in `server/` if you touched it.
5. Call `ReportFindings` again with the same findings, each with an `outcome` (`fixed`, `skipped`, `no_change_needed`),
   before any summary. Update each finding's status in the report file, then **Clean up**.

## Apply suggestions (only when asked for)

Only when the user asks for suggestions in their own words: by number ("apply S2 and S5") or as a group ("apply the
suggestions").

1. **The UI as it is comes first.** Take the findings' statuses from this session or the latest report file. If any is
   still `open` or `skipped`, don't start: list them, say it's better to fix them before building on top, and ask whether
   to do that first or apply the suggestions anyway. Do what the user picks. If they already said to go ahead despite the
   open findings, don't ask again.
2. If it isn't clear which suggestions are meant (no report, or numbers from an older one), ask. For "all of them", say
   which are `L` or need server work, new dependencies or data changes, and confirm those before building them.
3. Check each still applies, since fixes may have changed the screen. Build only what the suggestion says.
4. Recheck in the throwaway copy and run the tests and type checks, as in **Fix findings**. Add or update tests for new behaviour,
   and wording in every language.
5. Mark each `applied` or `declined` in the report file and say what was done. Don't call `ReportFindings` for
   suggestions. Then **Clean up**.
