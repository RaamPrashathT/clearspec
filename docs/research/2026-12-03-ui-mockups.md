# Research: generating complex UI mockups cheaply

Question: clearspec's wireframe kit (closed JSON component list) cannot draw screens like a week time-grid, a kanban board, or a month attendance matrix. Building one kit component per complex widget does not scale. What do others do, and what should clearspec do?

## The three target screens

| Screen | What it really is |
|---|---|
| Bulk entry (week calendar) | **Time grid**: 7 day columns × 24 hour rows; blocks placed by start/end time; banner, toolbar, per-day add buttons; weekend and today styling. |
| Planner | **Board**: one column per person; cards with title, status badge, date, ID; add button per column. |
| Attendance report | **Matrix**: rows = people (name + sub-line + count), columns = days (number + weekday); each cell two short values; weekend and exception shading. |

All three are **data laid out by a pattern**. The pattern is small (grid, board, matrix); the size comes from repeated data. That is the key to making them cheap.

## What exists

### 1. Catalog-constrained generative UI (structured output)
- **Vercel json-render**: the AI emits JSON limited to a Zod-typed component catalog; "AI can only use components you define in the catalog". Ships a prebuilt shadcn catalog. <https://github.com/vercel-labs/json-render>
- **Google A2UI** (v1.0): agents send declarative JSON referencing a trusted component catalog; renderers in React, Angular, Lit, Flutter. A component not in a catalog is an error, **no fallback**. Catalogs can be mixed and negotiated inline. <https://a2ui.org/specification/v1.0-a2ui/>
- **Thesys C1**: normalized component-tree JSON.
- Takeaway: this is what clearspec does today. Industry answer to "missing component" is "extend the catalog", which is the scaling problem you named.

### 2. Compact UI languages instead of JSON
- **OpenUI Lang**: line-oriented DSL; data passed as arrays (`Col("Name", names)`), components referenced by name. Their benchmark (GPT-5.2, tiktoken, 7 scenarios) measured **47–53% fewer tokens** than YAML, json-render and C1 JSON in total; up to 67% on forms. <https://www.openui.com/docs/openui-lang/benchmarks>
- Their stated reason: JSON repeats keys (`type`, `props`, `children`) on every node; a real programming language "gives the LLM too much rope"; a small DSL sits between. <https://www.openui.com/blog/stop-making-ai-write-json>
- Independent format studies agree on direction: Markdown/YAML-like formats use ~34–38% fewer tokens than JSON for nested data. <https://www.improvingagents.com/blog/best-nested-data-format/>
- Caveat: numbers are on OpenAI tokenizers, not Claude's; the direction holds, the exact % will differ.

### 3. Free-form HTML/code (design agents)
- **Claude Design** (Anthropic Labs, Apr 2026), **Google Stitch** (Mar 2026 update, exports `DESIGN.md`), v0: generate real HTML/React, so any layout is possible, including calendars. Reviews report one-shot multi-screen output including a monthly calendar view. <https://engincanveske.substack.com/p/i-tried-both-claude-design-and-google>
- **Matt Pocock `prototype` (UI branch)**: 3 radically different variants as real components on the app's own route, switched by `?variant=`. Best fidelity, highest cost, needs an app to host it.
- Takeaway: free-form code solves "anything", at a higher token cost per screen and with less consistency.

### 4. Visual feedback loops
- Rendering the output, screenshotting it, and having a vision model critique it improves frontend generation: **up to +17.8% over three refinement cycles** on WebDev Arena requests. <https://arxiv.org/abs/2604.05839>
- Same finding in UI2Code^N (iterative visual optimization) and "Coding with Eyes" (visual feedback for GUI code). <https://arxiv.org/html/2511.08195v4>, <https://arxiv.org/html/2604.19750v1>
- Takeaway: one render-and-look pass catches the broken layouts that a JSON validator cannot.

## Options for clearspec

| Option | Covers the 3 screens | Tokens | Consistency |
|---|---|---|---|
| A. Keep JSON kit, add one component per widget | Only those built | Low | High |
| B. Free-form HTML per screen | Yes, anything | Highest | Low |
| C. **Pattern primitives + compact DSL + HTML escape hatch** | Yes | Low for common, medium for rare | High |

## Recommendation: option C, in three tiers

1. **Common screens: compact DSL instead of JSON.** Same kit, line-oriented syntax like OpenUI Lang, data as arrays. Expect roughly half the output tokens of today's JSON specs.
2. **Data patterns, not widgets.** Add ~3 generic primitives parameterized by data:
   - `matrix(rows, cols, cells)`: attendance report, rosters, timesheets, permission grids, pricing tables.
   - `timegrid(days, hours, blocks)`: week calendar, room booking, shift schedules.
   - `board(columns, cards)`: planner, kanban, pipelines.
   Each takes data arrays and a small cell/card template, so a 31-day × 12-person matrix is one line of headers plus 12 short rows, not 372 nodes. This answers "we can't build every complicated thing": we build patterns, not things; these three cover most business-app screens.
3. **Escape hatch for the rare rest: an `html` region.** Raw HTML using the kit's CSS classes (grayscale tokens), optionally with a short inline loop to stamp out repeated cells. Rendered in the same page, so the rest of the screen stays in the DSL.
4. **One look pass.** After rendering, screenshot each screen (headless browser, already a dependency candidate) and have the agent check it once against the spec; cap at 1–2 passes for token cost.

Later, as a plug-in alongside the conductor: Pocock's `prototype` UI branch for projects that already have an app to host real variants.

## Deep dive: OpenUI (requested for "almost all UIs", not just the three screens)

Facts (checked 2026-12-03 on <https://github.com/thesysdev/openui>):
- **Who / licence:** Thesys (makers of C1). MIT. ~16.5k stars, pushed to today. They ran a JSON generative-UI SDK in production since March 2025 and replaced it with OpenUI Lang.
- **Pieces:**
  - `@openuidev/lang-core`: the parser, system-prompt generator and expression evaluator. **No React dependency**, so it can feed our own renderer.
  - `@openuidev/react-lang` + `@openuidev/react-ui`: the React renderer and the default library.
  - `@openuidev/browser-bundle`: one script plus one stylesheet; can be vendored locally for offline pages.
  - Also a CLI, Vue/Svelte/Angular renderers, and an `a2ui` bridge.
- **The language:** one assignment per line (`root = Stack([...])`), forward references, data as arrays, `$variables` for state, `Query`/`Mutation`/`Action` for behaviour. Their benchmark: about half the tokens of JSON formats.
- **Prompt from library:** `library.prompt()` writes the system prompt from the component definitions (Zod props and descriptions). Adding a component updates the prompt automatically, so there is no hand-maintained `kit.md`.
- **Custom components:** `defineComponent({ name, description, props: zod, component })` plus `createLibrary`. Their advice: flat props, descriptive names, small libraries.
- **Default library (~55 components):**
  - Forms: Input, Select, DatePicker, Slider, radio, checkbox and switch groups, Form.
  - Data: Table, EditableTable, Charts, MetricIndicator, EntityList, ListBlock.
  - Layout: Stack, Card, Tabs, Accordion, Modal, Steps, Carousel, Separator.
  - Content: Text, Markdown, Callout, CodeBlock, Image and gallery, Tag.

What it does **not** solve:
- **No complex patterns either.** There is no calendar or time grid, no board, and no day matrix. You still have to add those yourself with `defineComponent`.
- **No app chrome.** The default library is built for cards inside a chat. There is no app shell, top nav, sidebar or page header, which every full-screen mockup needs.
- **Built for live UI.** It is designed to stream into a running React app with real data. Clearspec needs static, offline, reviewable screens with named states.

How clearspec could use it (best fit first):
1. **Language + parser only.** Adopt OpenUI Lang as the spec format and parse with `lang-core`. Describe our grayscale kit as an OpenUI library so `prompt()` writes the agent's instructions, and keep our own static HTML renderer. This gets the token savings and the auto-generated prompt without React, while keeping our look and offline pages.
2. **Full OpenUI stack.** Use the vendored browser-bundle with a custom library (app shell plus patterns). Screens become interactive, with state and actions. The cost is a React runtime in every mockup page, and the chat-card look has to be reworked into app screens.
3. **Not at all.** Borrow only the idea: a line DSL with array data.

Coverage for "almost all UIs" comes from the combination, not from any catalog alone:
- **Common screens:** catalog components.
- **Complex screens:** about 3 data patterns (`matrix`, `timegrid`, `board`).
- **Everything else:** an HTML escape hatch.

OpenUI improves the first layer (cheaper, self-documenting). It does not replace the other two.

## Open questions before building
- Keep JSON as the input format for backward compatibility, or move fully to the DSL?
- Which headless browser for the look pass (Playwright adds a ~100 MB download on the developer's machine)?
- Should the `html` escape hatch be allowed in the first cut, or only the three patterns?
