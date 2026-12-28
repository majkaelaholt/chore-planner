# Household — Home Upkeep

A low-pressure desktop and iPhone PWA that remembers when chores were done and offers flexible timing guidance. Open it when you want to clean or log something, not to meet a daily quota.

## v2.0
- Home shows recent accomplishments, routines within their usual rhythm, and a few optional ideas.
- Chores lists actual last completion, suggested date, frequency and effort; search, filter, sort, edit, pause or log a routine on any past date.
- Everyday habits (one-day intervals) default to optional tracking. They never appear in regular suggestions unless explicitly included.
- I want to clean suggests tasks within selected hands-on time and energy, without automatically scheduling anything.
- Accomplishments supports 7/14/30-day and all-time views, date corrections, custom accomplishments and undo for newly created logs. Old skipped records remain archived.
- No Today checklist, calendar, backlog, auto-generated plan, or daily quota. Sunday trash and specific calendar recurrences remain calendar-based.
- Existing storage key, backup format and Supabase sync remain compatible; full history stays intact. Old planned occurrences are ignored, not deleted. No import is necessary when updating the same hosted app. Back up first, upload all changed files, then refresh every device before logging. Do not use an older app version concurrently.
- PWA cache bumped to `household-v2-0`.

The following entries describe historical releases, not current workflows.

## v1.38
- Today shows compact checklists rather than large cards. Daily Essentials are grouped with live completion progress, expanded by default for easy checking; collapse them any time.
- Other chores remain separate, with multiple laundry items grouped into an expandable checklist. Individual completion and replan actions remain available.
- Shortened the Reset Today strip and stopped routine daily items alone from triggering a piled-up warning. Timing is shown when different from the usual today target.
- No data schema, recurrence, history or sync changes. PWA cache bumped to `household-v1-38`.

## v1.37
- Daily recurring chores automatically appear in a collapsed Daily Essentials group in Week view; expand to see individual cards, completion and action buttons, or drag/replan.
- Two-week and month views show one compact daily row; selecting it opens the relevant week with that group expanded.
- Daily upkeep is treated as the baseline for workload labels; additional work determines Light, Normal or Busy. Laundry grouping remains unchanged.
- Forecast cards use dashed outlines instead of repeating “Forecast” and the date already shown in the calendar column.
- Data schema and sync are unchanged; existing history is preserved. For weekly towels, import the revised new-home backup only if no newer progress exists, or edit the current Wash Towels recurrence to every 1 week.
- PWA cache bumped to `household-v1-37`.

## v1.36
- Extra Energy `Bring back today` is now tentative catch-up: it does not move completion-based future forecasts just because you intend to catch up.
- A tentative catch-up only re-anchors future recurrence after a real completion is logged.
- `Remove from plan` becomes `Return to skipped` for tentative catch-ups, restoring the original skipped state without changing future dates.
- Re-skipping a tentative catch-up also restores the original skipped state without cadence drift.
- PWA cache bumped to `household-v1-36`.

## v1.35

- Fixed Week-view Laundry groups so the expand/collapse control truly hides and restores the individual laundry cards.
- Day load labels now use effort weight rather than raw card count. A clustered laundry lane counts lightly; 1 Medium + 2 Quick chores reads Normal, not Busy.
- Extra Energy now prioritizes unresolved skipped chores before doing future chores early. Old skips are excluded when a later completion or newer active occurrence already supersedes them (for example, daily litter skips).
- Added a Catch up filter to Extra Energy. Choosing a skipped suggestion restores that occurrence and moves it to today.
- PWA cache bumped to `household-v1-35`.

## v1.34

- Week Planner now groups two or more same-day Laundry-category items into one compact `🧺 Laundry` card. Expand the group to see, drag, complete, move, skip, or edit each item individually.
- A laundry-heavy day now counts its laundry cluster as one visual planning lane for the day header, so several washer loads no longer make an otherwise-light day read as `Busy`. When laundry is the main work on an otherwise light day, the header says `Laundry day`.
- 2-Week and Month views also compress multiple same-day laundry items into one `Laundry ×N` row; tapping it opens that week for individual planning.
- This is display-only grouping: recurrence, completion, history, effort, and Supabase data remain separate per chore. No state-schema or Supabase migration is required.
- PWA cache bumped to `household-v1-34`.

## v1.33
- Fixed **Remove from plan** when a chore's routine has been edited since the stored occurrence was created. The current routine date now wins over an obsolete `originalDue`, so old cards can fall away to the new forecast instead of immediately reappearing.
- Chore editor schedule changes now clear an older hidden **Next due** override unless the user explicitly edits Next due during the same edit session. Changing Start date/recurrence can no longer silently preserve an obsolete one-cycle date.
- Added a load-time repair for impossible overrides that fall before the chore's current Start date, plus removal of nonterminal stored occurrences that fall before that Start date. Completed/skipped history is preserved.
- This specifically repairs cases like **Change Filters** having Start date Nov. 1 while an old Oct. 22 override/active card remained.
- PWA cache bumped to `household-v1-33`; no Supabase table migration is required.

## v1.32
- Planner weeks now run **Monday → Sunday** everywhere, so Saturday and Sunday sit next to each other in Week view and chores can be dragged directly between them.
- 2-Week and Month views use the same Monday-first calendar layout for consistency.
- Weekly/monthly-weekday selectors in the chore editor are also displayed Monday-first; the stored weekday values are unchanged, so Sunday-fixed chores such as trash remain Sunday chores.
- No chore dates, recurrence values, history, or Supabase state are migrated or rewritten by this update; only the calendar's week boundary/display changes.
- PWA cache bumped to `household-v1-32`.

## v1.31
- Fixed **Undo skip / restore cycle** so it completes cleanly instead of throwing after partially changing the skipped occurrence.
- Restored planner cards now immediately lose their skipped styling and become normal active cards again.
- Restored active cards are draggable/re-plannable again in Week view, and their right-click / long-hold menu returns to the normal active actions.
- The skipped History entry is removed and the chore-level skip/satisfied bookkeeping is recalculated before saving, so the fix persists after reload and across Supabase sync.
- PWA cache bumped to `household-v1-31`; no Supabase or state-schema migration is required.

## v1.30
- Skipped Planner cards are no longer dead ends. Right-click on desktop or press-and-hold on mobile to **Undo skip / restore cycle** or **Edit chore setup**.
- Undoing a skip removes that skipped History entry, restores the occurrence to the active schedule, and recalculates the chore's skip/satisfied markers so the recurrence does not stay artificially advanced.
- History is now actionable instead of read-only. Each editable row has a visible **Edit** button; right-click and press-and-hold work too.
- Completed History entries open **Edit completion** plus **Edit chore setup**. Skipped History entries open **Undo skip / restore cycle** plus **Edit chore setup**.
- Older History rows whose original occurrence is no longer stored still open the chore editor when the underlying chore exists; orphaned history remains safely read-only.
- Covered-by-later-completion rows cannot be restored as separate chore debt, but their chore setup can still be edited.
- PWA cache bumped to `household-v1-30`; no Supabase or state-schema migration is required.

## v1.29
- Upgraded cloud sync for regular use across **three or more devices**. Each cloud state now carries an internal monotonically increasing revision plus the ID/name of the device that wrote it.
- Automatic writes use an optimistic-concurrency check against the exact cloud row version the device just read. If another device wins the race first, the stale device cannot silently overwrite the newer revision.
- Faster 12-second foreground reconciliation plus launch/focus/visibility/online checks reduce the window where an open device can remain stale.
- Added a per-device local name (for example **Work PC**, **Home PC**, **iPhone**) in Settings. The name is not shared as a setting; it is attached only to that device's cloud writes for troubleshooting.
- Added an always-visible mobile sync pill showing **Synced • time**, **Saving…**, or **Sync needs attention**. Tapping it opens Settings.
- Settings now shows the last successful sync time, cloud revision, and last writing device.
- Genuine simultaneous edits are still never silently discarded: if two different devices both changed before reconciling, Household pauses and asks for one manual Push/Pull decision.
- No Supabase table migration is required; revision metadata lives inside the existing JSON state. Stored state schema bumped to `2.6`; PWA cache bumped to `household-v1-29`.

## v1.28
- Hardened automatic Supabase sync after finding two race conditions that could make a local edit look synced when it was not.
- Local edits made while a cloud request is already running are now **queued** instead of being silently skipped.
- Cloud writes now record the fingerprint of the exact payload that was actually sent. If the state changes during an in-flight request, the newer state remains pending and is automatically sent in a second pass rather than being incorrectly marked synced.
- Failed automatic saves now retry with backoff instead of waiting for a manual Push or another unrelated app event.
- Added a 30-second foreground cloud check so another device's changes can arrive even when focus/visibility events are unreliable.
- Added a best-effort `keepalive` flush when the app is backgrounded/page-hidden, which especially helps iPhone/PWA use when the OS suspends timers quickly.
- Reconciliation now recognizes when local and cloud data are already identical, preventing a false conflict after a background keepalive write completes without its response handler finishing.
- Manual Push/Pull remain as recovery controls for genuine two-device conflicts, not as a normal syncing requirement.
- No state-schema migration is required; PWA cache bumped to `household-v1-28`.

## v1.27
- Added optional **automatic Supabase sync**. Every app change still saves to localStorage immediately, then cloud save is debounced briefly so several quick edits become one write.
- Household now checks Supabase when the app opens, regains focus, comes back online, or returns from the background. If the cloud changed and this device did not, the newer cloud state loads automatically.
- Added safe cross-device conflict handling: if both local and cloud changed since the last successful sync, auto-sync pauses and asks for a one-time manual **Push now** or **Pull now** instead of silently overwriting either copy.
- Existing Push/Pull controls remain as recovery/manual override controls, and Settings now shows live sync status.
- Added a one-time safe bootstrap for existing installs: if an upgraded device's local state differs from the existing cloud row and there is no prior v1.27 sync marker, Household will not guess which copy is correct. Push or Pull once, then automatic sync takes over.
- Bumped stored state schema to `2.5` and PWA cache to `household-v1-27`.

## v1.26
- Removed chore ownership/assignment from the visible app. Chores are household tasks rather than Mak / Ty / Either responsibilities.
- Removed person selection from recurring chores, one-off chores, replanning, batch editing, filters, Settings, and completion logging/editing. Existing legacy assignee fields remain harmlessly compatible with older backups but no longer affect behavior.
- Planner colors now represent **Effort** instead of ownership: soft green = Quick, warm beige = Medium, dusty rose = Bigger. Auto effort uses its inferred effective level.
- Week, 2-Week, and Month planner legends now explain effort colors; planned vs forecast styling still remains separate.
- Today, Overview, and History no longer display who a chore belongs to or who completed it.
- One-off chores now ask for Effort instead of an assignee so they participate correctly in calendar color and capacity logic.
- Bumped stored state schema to `2.4` and PWA cache to `household-v1-26`.

## v1.25
- Fixed cross-device completion-day drift around UTC date boundaries. Older records that only stored `completedAt` now recover their calendar day using the device's local timezone instead of slicing the UTC timestamp.
- State migration backfills `completedDate` on legacy completed instances and matching History rows so a cloud pull becomes stable after normalization.
- Today, Planner, completion editing, and historical calendar placement now all use the same local completion-date helper.
- Bumped stored state schema to `2.3` and PWA cache to `household-v1-25`.


## v1.24
- Replaced the external `supabase-js` CDN dependency with direct Supabase REST calls for cloud Push/Pull, reducing iPhone/PWA failure points.
- Cloud requests now use the project publishable key through the `apikey` header and provide clearer timeout/network error messages.
- Service worker now handles only same-origin app files; Supabase/API/CDN requests are no longer intercepted or accidentally replaced by the offline HTML fallback.
- Service worker uses `skipWaiting()` / `clients.claim()` so an updated PWA takes control more reliably after deployment.
- Bumped the PWA cache to `household-v1-24`.

## v1.23

- Completed Planner cards now use the color of the **person who actually completed the chore**, not the person it had been assigned to.
- Added **Edit completion** to right-click / press-and-hold actions for completed Planner cards. You can correct both **who did it** and **the completion date** without changing the chore setup.
- Correcting the date moves the completed card to the real day and re-anchors future completion-based interval targets when the corrected completion is the latest one. Fixed/calendar routines keep their calendar rhythm.
- Correcting who did it also updates History and lets future automatic Either assignments alternate from the real person who completed it.
- **Mark done on…** now defaults to the card's planned date when that date is in the past, reducing accidental “done today” entries when logging a forgotten completion from the Planner.
- Historical completion seeding now checks the stored local completion date first, avoiding duplicate/incorrect day placement around UTC date boundaries.
- Bumped the PWA cache to `household-v1-23`.

## v1.22

- Added **Remove from plan** to Planner quick actions for recurring occurrences that were explicitly planned/moved. Future targets return to an outlined forecast; if the target has already arrived, the extra plan is removed but the chore remains honestly due at its routine target. Later completion-based forecasts are re-anchored to the routine target rather than the abandoned plan.
- Reorganized the chore editor into calmer **Chore / Rhythm / Planning** sections.
- Moved Grace, completion behavior, and date meaning into a collapsed **Flexibility & behavior** section with a short summary.
- Calendar-based recurrences no longer show the irrelevant disabled “After completion” control.
- Moved Tags/Notes and schedule repair into separate collapsed sections.
- Chore editor now has its own scrollable body with a persistent header/footer so Save is always reachable.
- Bumped the PWA cache to `household-v1-22`.

## v1.21

- Removed the visible `•••` buttons from Planner cards to reduce calendar clutter.
- Desktop planner actions now use **right-click** on active cards; right-clicking a forecast opens its planning dialog.
- Touch/mobile planner actions now use **press and hold** on a card. Active cards open the quick-action menu; forecast cards open Plan occurrence.
- Added touch-callout suppression on planner cards so iPhone long-press opens the app action sheet instead of the browser callout.
- Updated Planner guidance to explain right-click / press-and-hold interaction.
- Bumped the PWA cache to `household-v1-21`.

## v1.20
- Added **Effort** directly to the Chores list so Auto / Quick / Medium / Bigger settings are visible before batch editing.
- Auto effort shows its current inferred level (for example **Auto → Medium**) while still making it clear the chore is set to Auto.
- Added an **Effort filter** so chores can be narrowed to Auto, Quick, Medium, or Bigger, then selected and batch edited.
- Added Effort sorting to the desktop table and Sort menu, and Effort badges to mobile chore cards.
- Bumped the PWA cache to `household-v1-20`.

## v1.19
- Cleanup release after the planner/recovery overhaul.
- Mobile **More** is now a real menu with **History** and **Settings**; History is no longer inaccessible from the phone navigation.
- Removed the duplicate permanent **Reset Today** side card. Today now uses one contextual Reset entry point that is available whenever chores need attention.
- **I have energy for more** now pulls from the same existing planned/forecast occurrences as Planner instead of creating its own parallel occurrence logic. Suggestions use **Move to today**.
- Added optional per-chore **Effort: Auto / Quick / Medium / Bigger**. Reset Today and Extra Energy share this value; Auto keeps the existing lightweight heuristic. Batch edit can change Effort too.
- Moved **Next target / due override** and manually seeded **Starting history** into **Advanced schedule correction** so normal replanning stays in Planner.
- Standardized the visible wording on **Skip this cycle**.
- Removed development-only preview/test HTML files from the release package.
- Bumped the PWA cache to `household-v1-19`.

## v1.18
- Reset Today now makes **Keep today** an actual plan for today, so Today and Planner show the same active date.
- Skipping retires only the current occurrence; future recurrence forecasts/plans remain visible.
- Planner cards now have a shared quick-action menu: **Done today**, **Mark done on…**, **Move / re-plan**, **Skip this cycle**, and **Edit chore**.
- Desktop: right-click any active planner card. Touch/mobile: use the existing `•••` / card action to open the same menu.
- Planner cards use target/due wording from the chore instead of labeling every moved date as a hard due date.
- Bumped the PWA cache to `household-v1-18`.

## v1.17

- Added **Choose a different date** when marking a chore complete. Normal completion still defaults to today, while forgotten completions can be logged on the day they actually happened.
- Backdated completions appear on their real calendar/history date and drive recurrence from that real completion date when they are the newest completion for the chore.
- Logging an older forgotten completion cannot rewind a newer routine that has already been completed since.
- **Reset Today now treats Mak, Ty, and Either chores equally** when calculating Bare minimum / Light day / Catch-up plans. Assignment remains visible, but no unfinished chore is automatically protected just because it belongs to Ty.
- Today’s remaining count is once again a single household count rather than splitting Mak/Either from Ty.
- Bumped the PWA cache to `household-v1-17`.

## v1.16

- Rebuilt **Reset Today** on phones as a full-width bottom sheet instead of a cramped desktop-style dialog.
- The recovery plan now uses **one vertical scroll**; the plan list no longer has its own nested scroll area on mobile.
- Recovery action controls are full-width on phones. When **Move** is selected, its date field stacks underneath so iOS date inputs cannot overflow the card.
- Hidden Move dates no longer reserve empty space beside Keep/Skip actions.
- The recovery footer stays visible with a sticky, safe-area-aware **Never mind / Apply recovery plan** bar.
- Added mobile overflow guards so Reset Today cannot make the page scroll side-to-side.
- Bumped the PWA cache to `household-v1-16`.

## v1.15

- Added **🪫 Reset today** for the days when the backlog is bigger than your actual capacity.
- Capacity levels: **Bare minimum**, **Light day**, and **Help me catch up**. The app proposes a recovery plan before changing anything.
- Recovery plans split chores into **Keep today / Move / Skip this cycle**, and every suggestion can be changed before applying it.
- Bare-minimum planning deliberately favors a **small win**; v1.17 later changed capacity planning so all unfinished household chores count equally regardless of assignee.
- **Essential chores are never auto-suggested for skipping**; they can still be manually skipped when real life calls for it.
- Added **Skip this cycle** under a planned chore's ••• menu. Skipping is recorded separately from completion.
- Completion-based skips advance to the next target without pretending the skipped chore was done; fixed/calendar rhythms stay anchored to their normal next occurrence.
- Household Overview understands **Skipped this cycle** as a neutral state: it does not reset freshness, but it also stops demanding that missed cycle until the next target.
- Added a **Date meaning** setting per chore: **Target day — flexible** or **Fixed / calendar-dependent**. This lets routines stay concrete without treating every target date like a hard rule.
- Today now collapses multiple missed occurrences of the same recurring chore into the current occurrence, so missed housework does not become duplicate chore debt. Completing the chore once covers earlier missed cycles up through that day.
- v1.15 briefly separated Today counts by assignee; v1.17 returned this to one household count so assignment does not imply a chore can be ignored when it is still unfinished.
- **Quick win** suggestions now use a lightweight effort heuristic (and optional `quick`/`easy`/`small win` tags) rather than only importance.
- Bumped the PWA cache to `household-v1-15`.

## v1.14

- Removed **Balance planned chores** from the Planner. Planned dates now stay entirely under your direct control unless the normal recurrence/reflow logic changes them.
- Bumped the PWA cache to `household-v1-14`.

## v1.13

- Reworked the planner around three separate dates: **Due** (routine rhythm), **Planned** (your current intention), and **Completed** (what actually happened).
- A chore can now correctly say **Planned tomorrow · Due Sunday** instead of making those dates compete.
- Completion-based routines reflow future **planned** occurrences when an earlier plan is moved or actually completed early/late.
- Unpinned plans preserve their relative adjustment from the due date; **📌 pinned** plans stay on their exact calendar date.
- Missed chores stay attached to their original planned date while still surfacing in Today; the app no longer rewrites the plan date just to carry them forward.
- Manually entered **Last completed** dates now appear as subdued completed items on the calendar, even when there was no prior app history.
- Planner card shading now represents assignment instead of importance: muted pink for Mak, muted blue for Ty, and neutral beige for Either.
- Completed calendar items appear on the date they were actually completed.
- Bumped the PWA cache to `household-v1-13`.

## v1.12

- Forecasted recurring chores now automatically become planned when their due day arrives.
- If the app is first opened after the due day, that forecast is promoted into Today while preserving its original due date for grace/overdue status.
- Manually moving or assigning a forecast still plans it early and continues to anchor later completion-based forecasts.
- Removed the remaining automatic whole-week planning dependency; Week, 2 Weeks, and Month now all rely on the same continuous forecast/plan model.

## v1.11

- Fixed calendar-based routines skipping their first Start-date occurrence when an older completion existed.
- Added a one-time repair for v1.10 forecast moves where the next occurrence was moved backward onto the missing first occurrence.
- Clarified Start date vs Next due override wording in the chore editor.
- Bumped the PWA cache to `household-v1-11`.

## v1.10

- Added **Default person** to Chores → Batch edit, with Mak / Ty / Either options.
- Batch person changes update the chore default and routine-generated upcoming plans, while preserving occurrences that were explicitly moved/planned.
- Bumped the PWA cache to `household-v1-10`.

## v1.9

- Planner weeks now run **Sunday through Saturday** in Week, 2 Weeks, and Month views.
- Planner chore cards are softly shaded by importance: Essential, Regular, and Low stakes.
- Scheduled vs forecast styling is still preserved, so importance color does not hide whether a chore is actually planned.
- Added an importance-color key to the Planner legend.
- Bumped the PWA cache to `household-v1-9`.

## v1.8

- Reworked Planner into one **continuous schedule** shared by Week / 2 Weeks / Month.
- Week view now shows outlined forecast occurrences too; you no longer have to press Auto-plan just to see what is coming.
- Removed the **Auto-plan week** button.
- Moving a forecast turns only that occurrence into a solid plan. For completion-based chores, the planned date becomes the temporary anchor for later forecasts.
- If the chore is actually completed early or late, later forecasts — and any future planned occurrences for that chore — shift by the same difference.
- Forecast cards can be dragged on desktop or opened with ••• to pick a date/person.
- Upgrading from v1.7 drops untouched future-week rows created by the old Auto-plan button so they do not override the new forecast; manually moved/snoozed plans are preserved.
- Bumped the PWA cache to `household-v1-8`.

## v1.7

- 2-week and month forecasts now project the **full future rhythm** for completion-based chores, not just the next known due date.
- Forecast chains assume each projected occurrence is completed on its due date.
- Completing a completion-based chore early or late automatically shifts all later forecast occurrences from the real completion date.
- Fixed/calendar-based routines remain anchored to their schedule.
- One-cycle Next due overrides are respected while future fixed-interval forecasts return to the underlying anchor.
- Updated the planner explanation so forecast cards are clearly predictions, not commitments.
- Bumped the PWA cache to `household-v1-7`.

## v1.6

- Replaced the odd outline-house Overview glyph with a normal 🏡 icon.
- Planner now has **Week / 2 Weeks / Month** view switching on the same page.
- Week remains the detailed drag-and-drop planning view.
- 2-week and month views provide a compact calendar forecast for seeing how occasional chores line up ahead of time.
- Zoomed-out views distinguish **solid planned chores** from **outlined due-date forecasts**.
- Tapping a day in 2-week/month view jumps directly into that week for detailed planning.
- Zoomed-out forecasts project later completion-based occurrences by assuming each projected chore is completed on its due date; real completion dates automatically re-anchor later forecasts.
- Bumped the PWA cache to `household-v1-6`.

## v1.5

- Added a calm **Household Overview** with freshness/deterioration bars.
- Essential chores are shown by default; all chores are available only when intentionally expanded.
- Added category-level maintenance status summaries and expandable chore details.
- Overview status follows each chore's actual due date and grace window, with no visible percentages, scores, or streaks.

## What it does

- **Today view** shows the current occurrence of each chore that needs attention, without stacking duplicate missed cycles. A recovery mode can deliberately make the day lighter.
- **Household Overview** visualizes maintenance freshness for Essential chores by default, with an optional all-chore view and category statuses.
- **Planner** has Week / 2 Weeks / Month views that all show the same continuous schedule. Solid cards are explicit plans; outlined cards are forecasts. Due dates stay tied to the routine while planned dates can move independently, and completion-based plans reflow when reality changes.
- **Grace windows by importance** keep low-stakes chores from becoming fake emergencies.
- **Recurring + one-off chores** in the same weekly planner.
- **Flexible recurrence**: every X days/weeks/months, a specific weekday, a specific day of the month, or patterns like the first Sunday of each month.
- **Editable Start date + Next due date** for each recurring chore, including one-cycle next-date overrides.
- **Fixed, completion-based, or ask-each-time recurrence** behavior for interval-based chores.
- **Missed-plan logic** keeps the original planned date intact, treats target days as flexible when appropriate, and lets you move or intentionally skip a cycle without pretending it was completed.
- **Capacity mode** offers Bare minimum / Light day / Catch-up recovery plans, including small wins, rescheduling, and intentional skips. Per-chore effort can be Auto, Quick, Medium, or Bigger.
- **Extra Energy mode** reveals at most three optional existing Planner occurrences and lets you move one into today.
- **History** records completions and intentional skipped cycles separately.
- **Local-first storage** plus JSON export/import.
- **Optional Supabase backup** using a single JSON row.
- Installable as a **PWA** on iPhone/desktop.

## GitHub Pages

This project has no build step.

1. Create a GitHub repository.
2. Upload the contents of this folder to the repo root.
3. In GitHub: **Settings → Pages**.
4. Set source to **Deploy from a branch** and choose `main` / root.
5. Open the Pages URL in Safari on iPhone and use **Share → Add to Home Screen**.

## Files

- `index.html` — app layout and dialogs
- `styles.css` — responsive desktop/mobile styling
- `app.js` — scheduling, recurrence, history, local storage, and Supabase sync
- `manifest.webmanifest` — PWA metadata
- `service-worker.js` — basic offline cache
- `icons/` — app icons
- `SUPABASE_SETUP.md` — optional cloud backup instructions

## Scheduling model

Every recurring chore has:

- a recurrence rule (for example every 7 days, every Sunday, monthly on the 1st, or the 1st Sunday of the month)
- an editable start date / schedule anchor
- an editable next due date
- an importance level
- a grace window based on importance
- a schedule behavior
- a **date meaning**: flexible target or truly fixed/calendar-dependent date

The planner shows recurring chores continuously without requiring a generation step. Each occurrence can have a routine target/due date, a planned date, and eventually an actual completion date. Forecasts land on expected routine dates. Planning an occurrence creates a temporary completion assumption; later unpinned plans follow that assumption. When the chore is actually completed, reality takes over and the future chain reflows. Pin an occurrence when a specific calendar date must not move.

## Default chore library

The built-in defaults are a household chore library. Chores are not assigned to a person; the planner tracks when they need attention and how much effort they take.

In **Settings → Backup & reset**, **Set current setup as default** saves the current chore configuration as the new reset baseline. It saves chore names, categories, recurrence rules, schedule flexibility, effort, start/next dates, importance, tags, and notes; it intentionally does not save completion history or the current weekly plan. Resetting preserves app settings and Supabase credentials.

The starter schedule does **not** fabricate completion history. It seeds first due dates across sensible upcoming days; once a chore is completed, its normal recurrence takes over.

## v1.4
- Added editable **Start date** and **Next due** fields to recurring chores.
- Added calendar recurrence rules: specific weekday, day-of-month, and nth/last weekday of the month.
- Calendar rules support intervals too, such as every 2 weeks on Sunday or every 2 months on the 1st.
- Editing a recurrence/date removes the stale open instance for that chore and replans it from the new schedule.
- Added **Set current setup as default** so Reset can restore the user's customized chore configuration instead of only the built-in list.
- Custom defaults are included in JSON/Supabase state backups and survive Reset.
- Bumped the PWA cache to `household-v1-4`.

## v1.3
- Upgraded the Chores library into a sortable, filterable management view.
- Added filters for category, importance, default person, tag, due status, and search.
- Added sortable table headers plus a Sort dropdown for mobile/tablet-friendly control.
- Added multi-select with Select all shown / Clear selection.
- Added batch editing for category, importance, and tags (add, replace, remove, or clear).
- Added batch delete while preserving completion history.
- Added optional comma-separated tags to individual chores and tag filtering/search.
- Bumped the PWA cache to `household-v1-3`.

## v1.2
- Replaced all sample chores with Mak + Ty's 23 household chores.
- Added estimated recurrence, category, importance, and schedule behavior defaults.
- All default recurring chores are assigned to **Either**.
- Reset now restores the household default chore library while preserving app/Supabase settings.
- Removed fabricated starter completion dates; default chores begin with `Never` as their last completion.
- Bumped the PWA cache to `household-v1-2`.

## v1.1
- Hardened Supabase push/pull backup handling.
- Push now verifies the backup row before reporting success.
- Pull handles a missing sync ID gracefully instead of using a strict single-row coercion.
- Bumped the PWA cache so GitHub Pages/mobile installs receive the updated JavaScript.
