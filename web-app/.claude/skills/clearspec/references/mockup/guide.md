# UI mockups: how to write them

Mockups are polished, product-quality screens written in **OpenUI Lang** with the clearspec kit. `language.md` (next to this file) has the syntax and every component signature; read it once before writing. Worked examples are in `${CLAUDE_SKILL_DIR}/assets/mockup/examples/src/`: a finance dashboard, a store's order list, a sales pipeline board, a clinic's appointment week, a trip-planner form, a weekly entry grid, a team planner and a month heatmap. **They show how to use components, not what to build.** They come from unrelated domains on purpose. Take the screens, roles, terms and data from the spec you are drawing, never from an example.

## Files

```
.scratch/<slug>/mockups/
  src/app.oui              root = App("Name", [Nav("Label", "SCR-id", "icon"), ...], "User name", "user sub-line")
  src/SCR-<name>.oui       root = Screen(...)   one per screen; the file name is the screen id
  specs/  SCR-*.html                             generated: never edit
  index.html               every screen as a thumbnail with its states; compare.html: each screen at 3 densities
```

Render after every change:

```
node ${CLAUDE_SKILL_DIR}/scripts/mockup/oui.mjs .scratch/<slug>/mockups
```

It prints `ERROR` lines (syntax, unknown component, unknown icon, missing arg, unused or undefined name, bad link) and `warn ... lint:` lines (layout rules below). **Do not stop while any `ERROR` is left**: an error can leave a screen unrendered or stale. Fix lint warnings unless you have a reason. Icon names are listed at the end of `language.md`; use no others. The developer reviews `index.html` (the screen list); it links to `compare.html`.

The app shell follows the nav: up to 5 `Nav` items draw a top bar on desktop and tablet and a bottom tab bar on mobile; more than 5 draw a sidebar, which becomes a menu drawer on mobile. Give every `Nav` an icon; the sidebar and the tab bar show it. With more than 5, give each `Nav` a `group` so the sidebar has sections: what everyone does (`"My work"`) first, then what only some roles do (`"Team"`, `"Admin"`). Name in `notes` which roles see each group; the app has one nav, so a role's screens must not depend on links it cannot see.

## A screen

```
root = Screen("Orders", [head, filters, table], ["FR-9"], [loading], ["Paid orders ship within 2 days"])
head = Heading("Orders", 1, "128 open", [Segmented(["List", "Board"], 0), Button("Export")])
loading = State("loading", "Loading", [head, Card(null, [Skeleton(6)])])
```

- `Screen(title, body, serves, states, notes, edge, shell, layout, activeNav)`. `serves` lists the spec's requirement or story ids. `layout "wide"` for big data screens; `shell "none"` for sign-in style pages with no app bar.
- **States** reuse statements. `State(key, label, body)` replaces the body; `State(key, label, null, overlay)` keeps the body and draws a `Dialog` or `Toast` on top. Give each screen the states the spec implies: empty, loading, error, a confirmation dialog, a success toast.
- Name every reused part once (`head`, `filters`) and list it; arguments are positional, so skip trailing ones and use `null` to skip a middle one.

## Pick the right building block

| Screen has | Use |
|---|---|
| Forms, settings, detail pages | `Card`, `Input`, `Select`, `Checkbox`, `Toggle`, `Details`; richer inputs: `TagInput`, `Stepper`, `Slider`, `Chips`, `Choices` |
| Dashboards | `Kpis` of `Stat` (with `delta` and `icon`), `Meter` lists, `Chart`, `SectionTitle` |
| Catalogs, listings, recommendations | `MediaCard` in a `Grid` |
| Lists of records | `Table` (rows are arrays in column order) or `List` + `Item` |
| Master-detail, mail, settings with side menu | `Split(side, main)` + `NavList` or `List` |
| People × days, roles × permissions, plans × features | `Matrix` + `MatrixRow` |
| Week or day schedule: bookings, appointments, shifts, classes | `TimeGrid` + `Event` |
| Month view: events, time off, deadlines, availability | `Month` + `DayEvent` |
| A number per thing per day (sales per store, usage per customer, hours per person) | `Matrix` with `heat` (the value of a full cell, e.g. `8`) and a `Total` col; one thing = one row. 31 days fit without scrolling |
| Bulk entry in a grid (hours, stock counts, prices) | `Matrix` with `edit: true`, one row per item, a `Total` col; cells that cannot be edited as `~` |
| Kanban, sales pipeline, order stages, per-person planner | `Board` + `Column` + `BoardCard` |
| Trends and breakdowns | `Chart` (bar, line, area, hbar, pie, donut, gauge) + `Series` |
| Wizards, history, chat | `Steps`, `Timeline` + `Entry`, `Message` |
| Anything else | `Html("<div class=\"card\">…</div>")`: raw HTML with kit classes, no scripts. Keep it to the part the kit cannot draw. |

**Compact cell text** (Matrix cells, matrix/timegrid column headers, `aside`, legend): `"a|b"` = two lines; first character `!` = alert, `~` = muted, `*` = strong, `#` = filled. Legend items are `"sample = meaning"`. A 31-day × 12-person matrix is 12 short rows of strings, not 372 components.

## Design rules

- **The main job is visible without scrolling** (about 700px on desktop). Title and primary action share one row: `Heading(text, 1, sub, actions)`. Leave `sub` out unless it carries a fact (a date, a count); rules and limits go to `notes`.
- **One primary button per screen.** Others are `secondary` or `ghost`; destructive ones `danger` and last. Button labels are a verb and a noun: `Approve leave`, not `Submit`.
- A `Card` gets a title and no description unless it says something the title cannot (6 words at most). A single field in a card gets a `width` (`"320px"`). No full-width button inside a card. A field label never repeats its card title.
- Make it look like a real product: real names, realistic non-round numbers with units (`1,284`, not `1,000`), icons on KPI labels and key buttons. A KPI gets a `delta` only when the spec says what it is compared with (last week, a target); never an invented trend.
- **The screen's main action shows its real inputs and its live state.** If the spec says an action needs a ticket, a date or a reason, draw those fields next to it, not a bare button. If the action has a running state (clocked in since 09:02, a draft week, a pending request), draw that state, and give the other state its own `State`.
- **Put each role's main job first.** Order a dashboard by what that role checks most: an approver sees who is waiting and who is working today above their own stats.
- **Say each fact once.** A card title is not repeated by a heading, list title or subtitle inside it. A heading's `sub` never repeats a filter's value. A badge never repeats the text or column next to it (a card in the "Ready" column needs no "Ready" badge). One add action per list, not one per column plus one in the header. No sum line under a table that has a Total column.
- Show a person (avatar, owner name) only when items belong to different people. A role or job title under every name is noise unless the screen is about roles. A legend explains only marks a reader cannot decode; a number of hours needs none.
- State is a `Badge` tone, not a sentence. A badge only marks a real status the user acts on: no `NEW`, `BETA` or `LIVE` decoration. One level-1 heading per screen.
- Small facts sit next to what they describe (`aside` on a matrix row, a badge on a card). An empty state is one sentence and one action.
- Do not invent screens or features the spec does not need. Use the same people, numbers and dates on every screen. Anything undecided is `[TBD]`.

## Standards (the kit applies these; do not fight them)

The kit already draws everything below. Your job is not to break it, mostly inside `Html()` and size props.

- **Group by space, not by boxes.** 8px inside a group (`gap` 2), 16px between items (`gap` 4, the default), 32px between sections (`gap` 8). A reader finds each group without a single divider. Never put a `Card` inside a `Card`; use `SectionTitle` or space. `List` rows have no lines unless `dividers: true`.
- **Sizes divide by 8.** `width`, `height`, `sideWidth`, chart `height` and `rowHeight` are multiples of 8 (`320px`, `224px`, `304px`). Gaps are snapped to 4, 8, 16, 32 or 48px.
- **Numbers are digits**, in tabular mono (JetBrains Mono) and right-aligned in tables: `3 days`, never `three days`. Write `…`, not `...`, and an en dash for ranges (`3–7 Dec`).
- **No emoji**: use an icon name. Unicode symbols such as `★`, `→` and `·` are fine.
- **Colour means something.** One blue accent for the primary action, links, selection and today; tones for status. No black, no gradients, no raw colours. In `Html()`, use `var(--ink)`, `var(--mute)`, `var(--accent)`, `var(--line)` and the kit's classes.
- Fonts, radii, shadows and density are the kit's job. Do not set them.

The renderer's lint checks these: off-grid sizes, emoji, `...`, spelled-out numbers, decorative badges, a card inside a card, black, gradients or off-grid px inside `Html()`, a card title repeated inside it, a subtitle repeating a filter, a badge repeating its board column, a wide number grid without `heat`, mixed `8` / `8h` cells, and more than 5 nav items without groups.
