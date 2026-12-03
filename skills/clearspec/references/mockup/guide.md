# UI mockups: how to write them

Mockups are polished, product-quality screens written in **OpenUI Lang** with the clearspec kit. `language.md` (next to this file) has the syntax and every component signature; read it once before writing. Worked examples (a KPI dashboard, a trip-planner form with hotel cards, a week time grid, a kanban planner, a month attendance matrix) are in `${CLAUDE_SKILL_DIR}/assets/mockup/examples/src/`.

## Files

```
.scratch/<slug>/mockups/
  src/app.oui              root = App("Name", [Nav("Label", "SCR-id"), ...], "User name", "user sub-line")
  src/SCR-<name>.oui       root = Screen(...)   one per screen; the file name is the screen id
  specs/  *.html  index.html                     generated: never edit
```

Render after every change:

```
node ${CLAUDE_SKILL_DIR}/scripts/mockup/oui.mjs .scratch/<slug>/mockups
```

It prints `ERROR` lines (syntax, unknown component, missing arg, unused or undefined name, bad link) and `warn ... lint:` lines (layout rules below). Fix all errors; fix lint warnings unless you have a reason. `index.html` is the compare page the developer reviews.

## A screen

```
root = Screen("Attendance report", [head, filters, grid], ["FR-9"], [loading], ["Cell = worked / expected"])
head = Heading("Attendance report", 1, "December 2026", [Segmented(["Grid", "Table"], 0), Button("Export")])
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
| Week or day schedule, bookings, shifts | `TimeGrid` + `Event` |
| Month view, leave calendar | `Month` + `DayEvent` |
| Kanban, pipeline, per-person planner | `Board` + `Column` + `BoardCard` |
| Trends and breakdowns | `Chart` (bar, line, area, hbar, pie, donut, gauge) + `Series` |
| Wizards, history, chat | `Steps`, `Timeline` + `Entry`, `Message` |
| Anything else | `Html("<div class=\"card\">…</div>")`: raw HTML with kit classes, no scripts. Keep it to the part the kit cannot draw. |

**Compact cell text** (Matrix cells, matrix/timegrid column headers, `aside`, legend): `"a|b"` = two lines; first character `!` = alert, `~` = muted, `*` = strong, `#` = filled. Legend items are `"sample = meaning"`. A 31-day × 12-person matrix is 12 short rows of strings, not 372 components.

## Design rules

- **The main job is visible without scrolling** (about 700px on desktop). Title and primary action share one row: `Heading(text, 1, sub, actions)`. The subtitle is one short line; rules and limits go to `notes`.
- **One primary button per screen.** Others are `secondary` or `ghost`; destructive ones `danger` and last.
- A `Card` gets a title; a description only if needed, under 6 words. A single field in a card gets a `width` (`"320px"`). No full-width button inside a card. A field label never repeats its card title.
- Make it look like a real product: real names, realistic numbers with units, a delta on every KPI that has a comparison, icons on KPI labels and key buttons.
- State is a `Badge` tone, not a sentence. Secondary text is `muted`. One level-1 heading per screen.
- Small facts sit next to what they describe (`aside` on a matrix row, a badge on a card). An empty state is one sentence and one action.
- Do not invent screens or features the spec does not need. Do not pick colors, fonts or density: the kit has one look (Polished by default, Wireframe on a toggle) and the developer picks density. Express meaning with tones (`success`, `danger`, `warning`, `info`) and `delta`, never with raw colors. Use the same people, numbers and dates on every screen. Anything undecided is `[TBD]`.
