// The clearspec mockup kit as an OpenUI library. Each component has an OpenUI signature (Zod props, in positional
// order) and a toJson that turns a parsed node into the screen-spec JSON that scripts/wireframe/render.mjs draws.
// Prop names match the JSON field names, so most components need no toJson of their own.
import { z } from 'zod';
import { defineComponent, createLibrary } from '@openuidev/lang-core';

const N = z.any(); // any component (children, actions)
const S = z.string();
const B = z.boolean().optional();
const n = z.number().optional();
const o = (t) => t.optional();
const TONE = z.enum(['neutral', 'solid', 'outline', 'dashed', 'success', 'danger', 'warning', 'info']).optional();
const CELL_TONE = z.enum(['muted', 'alert', 'strong', 'fill']).optional();

const defs = [];
const C = (name, description, shape, toJson) => defs.push({ name, description, shape, toJson });

/* screen + app */
C('Screen', 'one screen (file SCR-<name>.oui, statement `root`). body is the default state', {
  title: S, body: z.array(N), serves: o(z.array(S)), states: o(z.array(N)), notes: o(z.array(S)), edge: o(z.array(S)),
  shell: o(z.enum(['app', 'none'])), layout: o(z.enum(['normal', 'wide'])), activeNav: o(S),
});
C('State', 'another state of the screen. body null = same body as default; overlay = dialog/toast drawn on top', {
  key: S, label: S, body: o(z.array(N).nullable()), overlay: o(N), notes: o(z.array(S)),
});
C('App', 'app shell for every screen (file app.oui): name, nav, signed-in user. Up to 5 Nav items draw a top bar (a bottom tab bar on mobile); more than 5 draw a sidebar (a menu drawer on mobile)', {
  name: S, nav: z.array(N), user: o(S), userSub: o(S),
});
C('Nav', 'nav item linking to a screen id; icon is shown in the sidebar and the mobile tab bar; group = sidebar section label ("My work", "Team"): items with the same group sit together under it', { label: S, screen: S, icon: o(S), group: o(S) });

/* layout */
C('Stack', 'vertical stack; gap in 4px steps, snapped to 4/8/16/32/48px (default 4 = 16px; 2 = 8px inside a group, 8 = 32px between sections)', { children: z.array(N), gap: n, align: o(z.enum(['start', 'center', 'end', 'stretch'])) });
C('Row', 'horizontal row; justify "between" for toolbars; gap in 4px steps (default 2 = 8px)', {
  children: z.array(N), gap: n, align: o(z.enum(['start', 'center', 'end', 'stretch'])), justify: o(z.enum(['start', 'center', 'end', 'between'])), wrap: B,
});
C('Grid', 'responsive grid; cols on desktop (tablet 2, mobile 1); gap in 4px steps (default 4 = 16px)', { children: z.array(N), cols: n, gap: n });
C('Split', 'two panes: a fixed side column and a main column (master-detail, settings, mail)', {
  side: z.array(N), main: z.array(N), sideWidth: o(S), sideRight: B,
});
C('Divider', 'horizontal rule', {});
C('Spacer', 'vertical space in 4px steps, snapped to 4/8/16/32/48px', { size: n });

/* text */
C('Heading', 'page or section heading; actions sit on the right', {
  text: S, level: o(z.union([z.literal(1), z.literal(2), z.literal(3)])), sub: o(S), actions: o(z.array(N)),
});
C('Text', 'paragraph', { text: S, muted: B, size: o(z.enum(['sm', 'lg'])), strong: B });
C('Link', 'text link; to = screen id', { label: S, to: o(S), external: B });
C('Icon', 'icon by name', { name: S, size: n });

/* controls */
C('Button', 'button; to = screen id it opens', {
  label: S, variant: o(z.enum(['primary', 'secondary', 'ghost', 'danger'])), icon: o(S), to: o(S), size: o(z.enum(['sm', 'md', 'lg'])), iconRight: o(S), disabled: B, full: B,
});
C('IconButton', 'icon-only button', { icon: S, variant: o(z.enum(['primary', 'secondary', 'ghost', 'danger'])), to: o(S), size: o(z.enum(['sm', 'md', 'lg'])) }, (p) => ({ type: 'button', icon: p.icon, variant: p.variant || 'ghost', to: p.to, size: p.size }));
C('Input', 'text field', {
  label: S, placeholder: o(S), value: o(S), icon: o(S), help: o(S), error: o(S), required: B, inputType: o(S), suffix: o(S), width: o(S), disabled: B,
});
C('Textarea', 'multi-line field', { label: S, placeholder: o(S), value: o(S), rows: n, help: o(S), error: o(S) });
C('Select', 'dropdown field', { label: S, options: z.array(S), value: o(S), help: o(S), error: o(S), width: o(S), disabled: B });
C('Checkbox', 'checkbox', { label: S, checked: B, help: o(S), disabled: B });
C('Radio', 'radio option; same name = one group', { label: S, name: o(S), checked: B, help: o(S) });
C('Toggle', 'switch', { label: S, on: B, help: o(S) });
C('Segmented', 'segmented control (view switch like Grid | Table, Week | Month); active = index', { items: z.array(S), active: n, icon: o(z.array(S)) });
C('Dropdown', 'menu button; items are MenuItem; open shows the menu', {
  label: o(S), items: z.array(N), icon: o(S), variant: o(z.enum(['primary', 'secondary', 'ghost'])), open: B, align: o(z.enum(['start', 'end'])),
});
C('MenuItem', 'menu entry; label "-" = divider', { label: S, icon: o(S), danger: B, hint: o(S), checked: B }, (p) => (p.label === '-' ? { divider: true } : strip(p)));

/* display */
C('Badge', 'small status label; only for a real status the user acts on (no NEW/BETA decoration)', { label: S, tone: TONE, icon: o(S) });
C('Avatar', 'initials avatar', { name: S, size: o(z.enum(['sm', 'md', 'lg'])) });
C('AvatarGroup', 'overlapping avatars', { names: z.array(S), max: n, size: o(z.enum(['sm', 'md', 'lg'])) }, (p) => ({ type: 'avatar-group', ...strip(p) }));
C('Person', 'avatar + name + sub-line', { name: S, sub: o(S), size: o(z.enum(['sm', 'md', 'lg'])) });
C('Card', 'card with optional title bar, actions and footer', {
  title: o(S), children: o(z.array(N)), description: o(S), actions: o(z.array(N)), footer: o(z.array(N)), flush: B, emphasis: B,
});
C('Accordion', 'collapsible sections', { items: z.array(N) });
C('Section', 'one accordion section', { title: S, children: z.array(N), open: B });
C('Tabs', 'tab bar; items are Tab', { items: z.array(N) });
C('Tab', 'one tab', { label: S, active: B, badge: o(z.union([S, z.number()])) });
C('Alert', 'inline message or banner', { text: S, tone: o(z.enum(['info', 'success', 'warning', 'danger'])), title: o(S) });
C('Empty', 'empty state', { title: S, text: o(S), icon: o(S), action: o(N) });
C('Stat', 'metric tile (KPI). delta like "+8.1%" shows a chip; arrow follows its sign, colour follows trend (up = good/green, down = bad/red, flat = grey; default from the sign); icon sits before the label', { label: S, value: z.union([S, z.number()]), hint: o(S), delta: o(S), trend: o(z.enum(['up', 'down', 'flat'])), icon: o(S) });
C('Kpis', 'one container holding Stat tiles separated by space (dashboard header row)', { items: z.array(N) });
C('Meter', 'labelled progress bar, e.g. budget vs actual; text "$316K of $516K" overrides the numbers shown', { label: S, value: z.number(), max: n, text: o(S) });
C('Chips', 'selectable pills (interests, filters); selected = indexes', { items: z.array(S), selected: o(z.array(z.number())), label: o(S), icons: o(z.array(S)) });
C('Choices', 'selectable option cards with an icon each (plan, room type); selected = indexes', { items: z.array(S), selected: o(z.array(z.number())), label: o(S), icons: o(z.array(S)) });
C('Slider', 'range slider; give to for a two-handle range', { label: S, min: z.number(), max: z.number(), from: z.number(), to: n, prefix: o(S), suffix: o(S) });
C('Stepper', 'number field with - and + buttons', { label: S, value: z.union([S, z.number()]), help: o(S) });
C('TagInput', 'field holding removable tags (cities, people, labels)', { label: S, tags: z.array(S), placeholder: o(S) }, (p) => ({ type: 'tag-input', ...strip(p) }));
C('MediaCard', 'image card with a floating caption (hotel, product, listing): title, sub-line, price, corner tag, action button', { title: S, sub: o(S), price: o(S), tag: o(S), action: o(N), height: o(S) }, (p, cv) => ({ type: 'media', ...strip({ ...p, action: cv(p.action) }) }));
C('SectionTitle', 'grey band that names a section of a long page', { text: S, actions: o(z.array(N)) }, (p, cv) => ({ type: 'section-title', ...strip({ ...p, actions: cv(p.actions) }) }));
C('Skeleton', 'loading placeholder lines', { lines: n });
C('Progress', 'progress bar', { value: z.number(), max: n, label: o(S) });
C('Image', 'image placeholder box', { label: o(S), ratio: o(S), height: o(S) });
C('Dialog', 'modal dialog (use as a State overlay)', { title: S, children: o(z.array(N)), actions: o(z.array(N)), description: o(S) });
C('Toast', 'toast message (use as a State overlay)', { text: S, icon: o(S) });

/* data */
C('Table', 'data table; rows are arrays of cells (text or a component) in column order', {
  columns: z.array(N), rows: z.array(z.array(N)), title: o(S), search: o(z.union([z.boolean(), S])), actions: o(z.array(N)), selectable: B, rowActions: B, footer: o(S), pager: B, emptyText: o(S),
}, (p, cv) => {
  const cols = (p.columns || []).map((c, i) => (typeof c === 'string' ? { key: `c${i}`, label: c } : { key: `c${i}`, ...cv(c) }));
  const rows = (p.rows || []).map((r) => Object.fromEntries((r || []).map((v, i) => [`c${i}`, cv(v)])));
  const toolbar = p.title || p.search || p.actions ? { title: p.title, search: p.search, actions: cv(p.actions) } : undefined;
  return strip({ type: 'table', columns: cols, rows, toolbar, selectable: p.selectable, rowActions: p.rowActions, footer: p.footer, pager: p.pager, emptyText: p.emptyText });
});
C('Col', 'table column (a plain string also works)', { label: S, align: o(z.enum(['left', 'center', 'right'])), width: o(S) }, (p) => strip(p));
C('List', 'list of rows (inbox, people, files, settings); items are Item; rows are separated by space, dividers: true adds lines', { items: z.array(N), title: o(S), dividers: B });
C('Item', 'list row: optional avatar name, title, sub-line, right-side meta and badge', {
  title: S, sub: o(S), meta: o(S), avatar: o(S), icon: o(S), badge: o(S), tone: TONE, to: o(S), active: B,
}, (p) => strip(p));
C('Details', 'label/value pairs; pairs = [["Label","Value"], ...]', { pairs: z.array(z.array(N)), cols: n });
C('Steps', 'wizard progress; current = index of the active step', { items: z.array(S), current: n });
C('Timeline', 'vertical activity feed; items are Entry', { items: z.array(N) });
C('Entry', 'timeline entry', { title: S, time: o(S), text: o(S), tone: o(z.enum(['neutral', 'strong', 'muted'])) }, (p) => strip(p));
C('Pagination', 'page controls', { page: z.number(), pages: z.number() });
C('Message', 'chat bubble', { author: S, text: S, time: o(S), mine: B });
C('NavList', 'vertical nav (side menu); active = index; items may be "Label|count"', { items: z.array(S), active: n, title: o(S) }, (p) => ({ type: 'navlist', ...strip(p) }));

/* patterns: big screens from small data */
C('Matrix', 'rows x columns grid (roles x permissions, plans x features, stock per store, availability, hours per person). Cell text: "a|b" = two lines, prefix "!" = alert, "~" = muted, "*" = strong, "#" = filled. cols use the same rules ("1|Mon"). shade/today are column indexes. More than 14 cols draw compact (a 31-day month fits). heat = the value of a full cell (e.g. 8): number cells are shaded by value, a heatmap. edit = cells are fields the user types into (bulk entry: hours, counts, prices); "~" cells stay text. A col named "Total" is bold and never a field', {
  cols: z.array(S), rows: z.array(N), corner: o(S), shade: o(z.array(z.number())), today: n, legend: o(z.array(S)), heat: n, edit: B,
});
C('MatrixRow', 'one matrix row: label, cells (strings or components), sub-line under the label, aside (e.g. a count; same prefixes)', {
  label: S, cells: z.array(N), sub: o(S), aside: o(S), avatar: B,
}, (p, cv) => strip({ label: p.label, cells: cv(p.cells), sub: p.sub, aside: p.aside, avatar: p.avatar }));
C('TimeGrid', 'week/day calendar: day columns, hour rows, events placed by time. days use "a|b" two-line headers; shade/today are day indexes; add = show + per day', {
  days: z.array(S), events: z.array(N), start: n, end: n, today: n, shade: o(z.array(z.number())), add: B, rowHeight: n,
}, (p, cv) => ({ type: 'timegrid', ...strip({ ...p, events: cv(p.events) }) }));
C('Event', 'timegrid event: day index, "HH:MM" start and end', { day: z.number(), start: S, end: S, title: S, sub: o(S), tone: o(z.enum(['neutral', 'strong', 'muted', 'alert'])) }, (p) => strip(p));
C('Board', 'kanban / pipeline / planner: columns of cards', { columns: z.array(N) });
C('Column', 'board column: title, cards, sub-line; avatar = show title as a person; add = add-button label', {
  title: S, cards: z.array(N), sub: o(S), avatar: B, add: o(S), count: n,
}, (p, cv) => strip({ ...p, cards: cv(p.cards) }));
C('BoardCard', 'board card: title, meta lines (date, id, owner), badge text and tone', {
  title: S, meta: o(z.array(S)), badge: o(S), tone: TONE, avatar: o(S),
}, (p) => strip(p));
C('Month', 'month calendar. first = weekday index of day 1 (0 = first column); days = days in month; events are DayEvent', {
  title: S, first: z.number(), days: z.number(), events: o(z.array(N)), today: n, weekdays: o(z.array(S)), shade: o(z.array(z.number())),
}, (p, cv) => ({ type: 'month', ...strip({ ...p, events: cv(p.events) }) }));
C('DayEvent', 'month calendar entry', { day: z.number(), label: S, tone: o(z.enum(['neutral', 'strong', 'muted', 'alert'])) }, (p) => strip(p));
C('Chart', 'chart; series are Series. pie/donut/gauge use the first series, one value per label; center = "big|small" text inside a donut or gauge', { kind: z.enum(['bar', 'line', 'area', 'pie', 'donut', 'gauge', 'hbar']), labels: z.array(S), series: z.array(N), height: n, title: o(S), center: o(S) }, (p, cv) => ({ type: 'chart', ...strip({ ...p, series: cv(p.series) }) }));
C('Series', 'one chart series', { name: S, values: z.array(z.number()) }, (p) => strip(p));
C('Html', 'escape hatch: raw HTML for anything the kit cannot draw. Use kit classes (card, btn, badge, row, stack) and no scripts', { html: S });

const strip = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null));
const kebab = (s) => s.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();

export const COMPONENTS = defs.map((d) => defineComponent({ name: d.name, description: d.description, props: z.object(d.shape), component: null }));
export const library = createLibrary({ root: 'Screen', components: COMPONENTS });
const BY = Object.fromEntries(defs.map((d) => [d.name, d]));
export const NAMES = defs.map((d) => d.name);

// ElementNode tree -> render.mjs JSON. errs collects messages.
export function toJson(node, errs = [], where = 'root') {
  const cv = (v, w = where) => {
    if (v == null) return v;
    if (Array.isArray(v)) return v.map((x, i) => cv(x, `${w}[${i}]`));
    if (typeof v !== 'object') return v;
    if (v.type === 'element') {
      const d = BY[v.typeName];
      if (!d) { errs.push(`${w}: unknown component ${v.typeName}`); return null; }
      return d.toJson ? d.toJson(v.props || {}, (x) => cv(x, `${w}.${v.typeName}`)) : { type: kebab(v.typeName), ...strip(cv(v.props || {}, `${w}.${v.typeName}`)) };
    }
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cv(x, `${w}.${k}`)]));
  };
  return cv(node);
}
