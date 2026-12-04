#!/usr/bin/env node
// Wireframe renderer v1: screen specs (JSON) -> self-contained HTML files. No dependencies.
// Usage: node render.mjs <specsDir> <outDir> [--app <app.json>] [--no-kit] [--density dense|standard|roomy]
// A screen spec may set "density"; otherwise --density (default standard) applies.
//   <specsDir>/app.json            optional: { name, user:{name,sub}, nav:[{label,screen}] }
//   <specsDir>/screens/*.json      one file per screen
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const CSS = fs.readFileSync(path.join(here, '../../assets/wireframe/kit.css'), 'utf8');
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, v && !v.startsWith('--') ? 2 : 1); return v && !v.startsWith('--') ? v : true; };
const APP_PATH = flag('--app');
const NO_KIT = flag('--no-kit') === true;
const DENSITIES = ['dense', 'standard', 'roomy'];
const THEME = (() => { const t = flag('--look'); return t === 'wire' ? 'wire' : 'polished'; })();
const DEFAULT_DENSITY = (() => { const d = flag('--density'); return typeof d === 'string' && DENSITIES.includes(d) ? d : 'standard'; })();
const [specsDir = 'specs', outDir = 'mockups'] = argv;

const errors = [];
const warnings = [];
const err = (m) => { if (!errors.includes(m)) errors.push(m); };
const warn = (m) => { if (!warnings.includes(m)) warnings.push(m); };
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
let uidN = 0;
const uid = () => `f${++uidN}`;
const oneOf = (v, list, p, what) => {
  if (list.includes(v)) return v;
  err(`${p}: ${what} "${v}" is not one of ${list.join(', ')}`);
  return list[0];
};

/* ---------- icons ---------- */
const ICONS = {
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
  'external-link': '<path d="M14 4h6v6"/><path d="M20 4l-9.5 9.5"/><path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  copy: '<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.2"/><path d="M15.5 8.5V6.2A2.2 2.2 0 0 0 13.3 4H6.2A2.2 2.2 0 0 0 4 6.2v7.1a2.2 2.2 0 0 0 2.2 2.2h2.3"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  minus: '<path d="M6 12h12"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  'chevron-down': '<path d="M6 9l6 6 6-6"/>',
  'chevron-up': '<path d="M6 15l6-6 6 6"/>',
  'chevron-left': '<path d="M15 6l-6 6 6 6"/>',
  'chevron-right': '<path d="M9 6l6 6-6 6"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  user: '<circle cx="12" cy="8" r="3.8"/><path d="M4.5 20c.6-3.8 3.8-5.8 7.5-5.8s6.9 2 7.5 5.8"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  trash: '<path d="M4 7h16M10 7V4.5h4V7M6.5 7l.8 12.5h9.4L17.5 7"/>',
  edit: '<path d="M4 20l1-4L16 5a2.1 2.1 0 0 1 3 3L8 19z"/>',
  more: '<circle cx="5.5" cy="12" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="18.5" cy="12" r="1.1"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5M12 8v.1"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.1"/>',
  calendar: '<rect x="4" y="5.5" width="16" height="14.5" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
  'arrow-right': '<path d="M5 12h14M13 6l6 6-6 6"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  image: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
  mail: '<rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M4 7.5l8 6 8-6"/>',
  lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  'trend-up': '<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  'trend-down': '<path d="M3 7l6 6 4-4 8 8"/><path d="M15 17h6v-6"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5"/><path d="M5 19.5h14"/>',
  upload: '<path d="M12 16V5M7 9.5l5-5 5 5"/><path d="M5 19.5h14"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>',
  dollar: '<path d="M12 3v18"/><path d="M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3.2c0 4.3 9 2.3 9 6.6 0 1.9-2 3.2-4.5 3.2s-4.5-1.3-4.5-3"/>',
  building: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M9 8h2M13 8h2M9 12h2M13 12h2M10 20.5v-4h4v4"/>',
  home: '<path d="M4 11l8-6.5 8 6.5"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/>',
  users: '<circle cx="9" cy="8.5" r="3.3"/><path d="M3 19.5c.5-3.3 3-5 6-5s5.5 1.7 6 5"/><path d="M15.5 5.5a3.2 3.2 0 0 1 0 6.2M17.5 14.6c1.8.7 3 2.3 3.4 4.9"/>',
  chart: '<path d="M4 20V4"/><path d="M4 20h16"/><rect x="7.5" y="11" width="3" height="6" rx=".8"/><rect x="12.5" y="7" width="3" height="10" rx=".8"/><rect x="17.5" y="13" width="2.5" height="4" rx=".8"/>',
  pie: '<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12z"/><path d="M15 3.8A8.5 8.5 0 0 1 20.2 9H15z"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  bell: '<path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 3.5 5.5 3.5 8.5s-1 5.9-3.5 8.5c-2.5-2.6-3.5-5.5-3.5-8.5s1-5.9 3.5-8.5z"/>',
  file: '<path d="M14 3.5H7.5A1.5 1.5 0 0 0 6 5v14a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 18 19V7.5z"/><path d="M14 3.5v4h4"/>',
  star: '<path d="M12 4l2.5 5.2 5.6.7-4.1 3.9 1 5.6L12 16.7l-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  heart: '<path d="M12 19.5s-7.5-4.4-7.5-9.7A4.3 4.3 0 0 1 12 7.4a4.3 4.3 0 0 1 7.5 2.4c0 5.3-7.5 9.7-7.5 9.7z"/>',
  'map-pin': '<path d="M12 20.5s-6.5-5.6-6.5-10.5a6.5 6.5 0 0 1 13 0c0 4.9-6.5 10.5-6.5 10.5z"/><circle cx="12" cy="10" r="2.3"/>',
  sun: '<circle cx="12" cy="12" r="3.8"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/>',
  wifi: '<path d="M3.5 9.5a12 12 0 0 1 17 0M6.5 12.7a7.7 7.7 0 0 1 11 0M9.5 15.8a3.4 3.4 0 0 1 5 0"/><circle cx="12" cy="19" r=".8"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  share: '<circle cx="6" cy="12" r="2.3"/><circle cx="17.5" cy="6" r="2.3"/><circle cx="17.5" cy="18" r="2.3"/><path d="M8 11l7.5-4M8 13l7.5 4"/>',
  briefcase: '<rect x="3.5" y="7" width="17" height="12.5" rx="2"/><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17"/>',
  bed: '<path d="M3.5 19V6.5M3.5 15h17V19M20.5 15v-3a3 3 0 0 0-3-3H11v6"/><circle cx="7.3" cy="11.3" r="1.8"/>',
  plane: '<path d="M10.5 13.5L4 11l1.5-1.5 7 1 4-4.5c1-1 2.6-1.3 3-.9s.1 2-.9 3L14 12l1 7-1.5 1.5-2.5-6.5-3 2.5v2.5L6.5 20l-1-3-3-1L4 14.5h2.5z"/>',
  tag: '<path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1l8 8a1.5 1.5 0 0 1 0 2.1l-6.5 6.5a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.4"/>',
  square: '<rect x="4.5" y="4.5" width="15" height="15" rx="3"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  tablet: '<rect x="4" y="2" width="16" height="20" rx="2.5"/><path d="M11 18h2"/>',
  monitor: '<rect x="2" y="4" width="20" height="13" rx="2.5"/><path d="M8 21h8M12 17v4"/>',
  sliders: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  zap: '<path d="M13 3L5 13.5h6L10 21l8-10.5h-6z"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  pause: '<path d="M8.5 5.5v13M15.5 5.5v13"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  send: '<path d="M20.5 3.5L10 14"/><path d="M20.5 3.5L14 20.5l-4-6.5-6.5-4z"/>',
  inbox: '<path d="M4 13.5l2.5-8h11l2.5 8V19a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 19z"/><path d="M4 13.5h4.5l1 2h5l1-2H20"/>',
  shield: '<path d="M12 3.5l7 2.5v5.5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/>',
  'shield-check': '<path d="M12 3.5l7 2.5v5.5c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  table: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M4 9.5h16M4 14.5h16M10 9.5v10"/>',
  kanban: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M9.5 4.5v15M14.5 4.5v15"/>',
  list: '<path d="M9 7h11M9 12h11M9 17h11"/><path d="M4.5 7h.1M4.5 12h.1M4.5 17h.1"/>',
  'check-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.4 2.4 4.6-4.8"/>',
  'x-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6"/>',
  'clipboard-check': '<rect x="5" y="5" width="14" height="15.5" rx="2"/><path d="M9 3.5h6v3H9z"/><path d="M9 13l2 2 4-4"/>',
  timer: '<circle cx="12" cy="13.5" r="7"/><path d="M12 10v3.5l2 1.5M10 3.5h4"/>',
  'log-in': '<path d="M14 4.5h4A1.5 1.5 0 0 1 19.5 6v12a1.5 1.5 0 0 1-1.5 1.5h-4"/><path d="M4 12h10M10 8l4 4-4 4"/>',
  'log-out': '<path d="M10 4.5H6A1.5 1.5 0 0 0 4.5 6v12A1.5 1.5 0 0 0 6 19.5h4"/><path d="M10 12h10M16 8l4 4-4 4"/>',
  folder: '<path d="M4 7a1.5 1.5 0 0 1 1.5-1.5h4l2 2h7A1.5 1.5 0 0 1 20 9v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18z"/>',
  archive: '<rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5"/><path d="M5 9v9.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V9M10 13h4"/>',
  flag: '<path d="M5.5 20.5V4.5"/><path d="M5.5 5h11.5l-2.5 4 2.5 4H5.5"/>',
  activity: '<path d="M3.5 12h4l2.5-6.5 4 13 2.5-6.5h4"/>',
  umbrella: '<path d="M3.5 12a8.5 8.5 0 0 1 17 0z"/><path d="M12 12v6a2 2 0 0 1-4 0"/>',
  thermometer: '<path d="M14 14.5V5a2 2 0 0 0-4 0v9.5a4 4 0 1 0 4 0z"/>',
  coffee: '<path d="M5 9h11v5.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5z"/><path d="M16 10.5h1.5a2.5 2.5 0 0 1 0 5H16M8.5 3.5v2.5M12 3.5v2.5"/>',
  'user-plus': '<circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.5 3.1-5.5 6-5.5s5.4 2 6 5.5"/><path d="M18.5 8v6M15.5 11h6"/>',
  'user-check': '<circle cx="9.5" cy="8" r="3.5"/><path d="M3.5 19.5c.6-3.5 3.1-5.5 6-5.5s5.4 2 6 5.5"/><path d="M15.5 11l2 2 4-4"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8.5-8.5M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  layout: '<rect x="4" y="4.5" width="16" height="15" rx="2"/><path d="M4 9.5h16M9.5 9.5v10"/>',
  history: '<path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/><path d="M12 8v4l3 2"/>',
  repeat: '<path d="M17 3.5l3 3-3 3"/><path d="M4 11.5V10a3.5 3.5 0 0 1 3.5-3.5H20M7 20.5l-3-3 3-3"/><path d="M20 12.5V14a3.5 3.5 0 0 1-3.5 3.5H4"/>',
  'help-circle': '<circle cx="12" cy="12" r="8.5"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.4M12 16.5v.1"/>',
  'message-square': '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v10a1.5 1.5 0 0 1-1.5 1.5H9l-5 3.5z"/>',
  dot: '<circle cx="12" cy="12" r="3"/>',
};
/* names agents reach for (Lucide, Heroicons, Material) mapped to the kit's drawing */
const ICON_ALIAS = { 'layout-grid': 'grid', 'grid-3x3': 'grid', columns: 'kanban', board: 'kanban', 'square-kanban': 'kanban', sheet: 'table', spreadsheet: 'table', 'list-checks': 'clipboard-check', approval: 'check-circle', 'circle-check': 'check-circle', 'check-square': 'check-circle', 'circle-x': 'x-circle', close: 'x', cancel: 'x-circle', shield_check: 'shield-check', permissions: 'shield', role: 'shield', 'calendar-days': 'calendar', 'calendar-check': 'calendar', date: 'calendar', time: 'clock', 'clock-in': 'log-in', 'clock-out': 'log-out', 'sign-in': 'log-in', 'sign-out': 'log-out', logout: 'log-out', login: 'log-in', people: 'users', team: 'users', group: 'users', person: 'user', profile: 'user', dashboard: 'home', house: 'home', gear: 'settings', cog: 'settings', delete: 'trash', 'trash-2': 'trash', pencil: 'edit', 'edit-2': 'edit', 'more-horizontal': 'more', ellipsis: 'more', 'alert-triangle': 'alert', warning: 'alert', 'alert-circle': 'info', export: 'download', import: 'upload', 'file-text': 'file', document: 'file', 'bar-chart': 'chart', 'bar-chart-2': 'chart', analytics: 'chart', 'pie-chart': 'pie', notification: 'bell', message: 'message-square', chat: 'message-square', 'paper-plane': 'send', submit: 'send', start: 'play', 'play-circle': 'play', 'arrow-up-right': 'trend-up', leave: 'umbrella', vacation: 'umbrella', sick: 'thermometer', 'heart-pulse': 'thermometer', break: 'coffee', task: 'clipboard-check', ticket: 'tag', tickets: 'tag', label: 'tag', work: 'briefcase', job: 'briefcase', location: 'map-pin', pin: 'map-pin', reload: 'refresh', 'rotate-cw': 'refresh', sync: 'repeat', help: 'help-circle', question: 'help-circle', 'user-add': 'user-plus' };
export const ICON_NAMES = Object.keys(ICONS);
const ico = (name, size = 16, p = '') => {
  if (!ICONS[name] && ICON_ALIAS[name]) name = ICON_ALIAS[name];
  if (!ICONS[name]) {
    err(`${p}: unknown icon "${name}" (known: ${ICON_NAMES.join(', ')})`);
    name = 'dot'; // still draw something, so the layout keeps its shape
  }
  const z = isz(size);
  return `<svg class="ic" width="${z}" height="${z}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${z > 16 ? 1.5 : 1.75}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
};

/* ---------- node rendering ---------- */
let SCREEN_IDS = null; // null = don't validate links (gallery)
const href = (to, p) => {
  if (!to) return null;
  if (SCREEN_IDS && !SCREEN_IDS.has(to)) err(`${p}: "to" points at unknown screen "${to}"`);
  return `${to}.html`;
};
const AL = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch', between: 'space-between' };
const sty = (o) => Object.entries(o).filter(([, v]) => v != null).map(([k, v]) => `${k}:${v}`).join(';');
// spacing scale: gaps are given in 4px steps and snapped to 0/4/8/16/32/48, then mapped to tokens so density can scale them
const SCALE = [0, 4, 8, 16, 32, 48];
const snapPx = (px) => SCALE.reduce((a, b) => (Math.abs(b - px) < Math.abs(a - px) || (Math.abs(b - px) === Math.abs(a - px) && b > a) ? b : a), 0);
const gp = (steps) => { const px = snapPx((Number(steps) || 0) * 4); return px ? `var(--s${px})` : '0px'; };
const gap = (steps) => `--gp:${gp(steps)}`;
const ICON_SIZES = [16, 24, 32];
const isz = (s) => ICON_SIZES.reduce((a, b) => (Math.abs(b - s) < Math.abs(a - s) ? b : a), 16);
const NUM_RE = /^[\s(+\-−$€£¥₹]*\d[\d,.:/\s]*(%|[a-zA-Z]{0,3}|\/[a-z]{1,5})?\)?$/;
const isNum = (v) => (typeof v === 'number') || (typeof v === 'string' && v.length < 24 && NUM_RE.test(v.trim()));
const numWrap = (v, html) => (isNum(v) ? `<span class="num">${html}</span>` : html);

function R(n, p) {
  if (n == null) return '';
  if (typeof n === 'string' || typeof n === 'number') return esc(n);
  if (Array.isArray(n)) return n.map((c, i) => R(c, `${p}[${i}]`)).join('');
  const f = T[n.type];
  if (!f) {
    err(`${p}: unknown type "${n.type}". Known: ${Object.keys(T).join(', ')}`);
    return `<div class="alert danger">unknown type: ${esc(n.type)}</div>`;
  }
  return f(n, `${p}(${n.type})`);
}
const kids = (n, p) => R(n.children || [], `${p}.children`);
const need = (n, p, ...keys) => keys.forEach((k) => n[k] == null && err(`${p}: missing "${k}"`));

const field = (n, ctl, id) =>
  `<div class="field"${n.width ? ` style="max-width:${esc(n.width)}"` : ''}>${n.label ? `<label class="lbl" for="${id}">${esc(n.label)}${n.required ? '<span class="req">*</span>' : ''}</label>` : ''}${ctl}${
    n.error ? `<div class="help err">${ico('alert', 14)}${esc(n.error)}</div>` : n.help ? `<div class="help">${esc(n.help)}</div>` : ''
  }</div>`;

const initials = (name) => String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const hash = (s) => [...String(s)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const avatar = (name, size = 'md') => `<span class="av t${hash(name) % 3} ${size === 'md' ? '' : size}" title="${esc(name)}">${esc(initials(name))}</span>`;

const GLYPH = { done: 'check', backfilled: 'check', missed: 'minus' };
const STATUSES = ['done', 'backfilled', 'missed', 'todo', 'future'];
const cell = (s, p, today) => {
  oneOf(s, STATUSES, p, 'cell status');
  return `<span class="cell ${s}${today ? ' today' : ''}">${GLYPH[s] ? ico(GLYPH[s], 15) : ''}</span>`;
};
const LEGEND = { done: 'On time', backfilled: 'Back-filled', missed: 'Missed', todo: 'Not yet ticked', future: 'Not yet due' };

const T = {
  /* layout */
  stack: (n, p) => `<div class="stack" style="${sty({ '--gp': gp(n.gap ?? 4), 'align-items': AL[n.align] })}">${kids(n, p)}</div>`,
  row: (n, p) => `<div class="row${n.wrap ? ' wrap' : ''}" style="${sty({ '--gp': gp(n.gap ?? 2), 'align-items': AL[n.align], 'justify-content': AL[n.justify] })}">${kids(n, p)}</div>`,
  grid: (n, p) => {
    const c = typeof n.cols === 'number' ? { mobile: 1, tablet: Math.min(n.cols, 2), desktop: n.cols } : { mobile: 1, tablet: 2, desktop: 3, ...(n.cols || {}) };
    return `<div class="grid" style="--cm:${c.mobile};--ct:${c.tablet};--cd:${c.desktop};${gap(n.gap ?? 4)}">${kids(n, p)}</div>`;
  },
  divider: () => '<hr class="div">',
  spacer: (n) => `<div style="height:${gp(n.size ?? 4)}"></div>`,

  /* text */
  heading: (n, p) => {
    need(n, p, 'text');
    const l = oneOf(String(n.level || 1), ['1', '2', '3'], p, 'level');
    const h = `<h${l} class="h${l}">${esc(n.text)}</h${l}>${n.sub ? `<p class="sub">${esc(n.sub)}</p>` : ''}`;
    return n.actions ? `<div class="ph"><div>${h}</div><div class="row" style="--gp:var(--s8)">${R(n.actions, `${p}.actions`)}</div></div>` : `<div>${h}</div>`;
  },
  text: (n, p) => {
    need(n, p, 'text');
    return `<p class="tx${n.muted ? ' muted' : ''}${n.size ? ` ${oneOf(n.size, ['sm', 'lg'], p, 'size')}` : ''}${n.strong ? ' strong' : ''}">${esc(n.text)}</p>`;
  },
  link: (n, p) => {
    need(n, p, 'label');
    return `<a class="link" href="${href(n.to, p) || '#'}">${esc(n.label)}${n.external ? ico('external-link', 14, p) : ''}</a>`;
  },
  icon: (n, p) => ico(n.name, n.size || 16, p),

  /* controls */
  button: (n, p) => {
    if (!n.label && !n.icon) err(`${p}: needs "label" or "icon"`);
    const v = oneOf(n.variant || 'secondary', ['primary', 'secondary', 'ghost', 'danger'], p, 'variant');
    const sz = oneOf(n.size || 'md', ['sm', 'md', 'lg'], p, 'size');
    const inner = `${n.icon ? ico(n.icon, 16, p) : ''}${n.label ? `<span>${esc(n.label)}</span>` : ''}${n.iconRight ? ico(n.iconRight, 16, p) : ''}`;
    const cls = `btn btn-${v} btn-${sz}${n.label ? '' : ' btn-icon'}${n.full ? ' btn-full' : ''}`;
    const h = href(n.to, p);
    const aria = n.label ? '' : ` aria-label="${esc(n.icon)}"`;
    return h ? `<a class="${cls}" href="${h}"${aria}>${inner}</a>` : `<button type="button" class="${cls}"${n.disabled ? ' disabled' : ''}${aria}>${inner}</button>`;
  },
  input: (n, p) => {
    const id = uid();
    // date and time fields draw as the product's own picker field: one icon, a readable value, no browser chrome
    const PICK = { date: ['calendar', 'Pick a date'], time: ['clock', 'Pick a time'], 'datetime-local': ['calendar', 'Pick a date and time'], month: ['calendar', 'Pick a month'], week: ['calendar', 'Pick a week'] };
    const pk = PICK[n.inputType];
    if (pk) n = { ...n, inputType: 'text', icon: n.icon || pk[0], placeholder: n.placeholder || pk[1] };
    const ctl = `<div class="ctl${n.error ? ' bad' : ''}${n.disabled ? ' dis' : ''}">${n.icon ? ico(n.icon, 16, p) : ''}<input id="${id}" type="${esc(n.inputType || 'text')}" placeholder="${esc(n.placeholder)}" value="${esc(n.value)}"${n.disabled ? ' disabled' : ''}>${n.suffix ? `<span class="sfx">${esc(n.suffix)}</span>` : ''}${
      n.iconRight ? `<button type="button" class="ib" aria-label="${esc(n.iconRight)}">${ico(n.iconRight, 16, p)}</button>` : ''
    }</div>`;
    return field(n, ctl, id);
  },
  textarea: (n, p) => {
    const id = uid();
    return field(n, `<div class="ctl area${n.error ? ' bad' : ''}"><textarea id="${id}" rows="${n.rows || 3}" placeholder="${esc(n.placeholder)}">${esc(n.value)}</textarea></div>`, id);
  },
  select: (n, p) => {
    const id = uid();
    const opts = (n.options || []).map((o) => (typeof o === 'string' ? { label: o, value: o } : { value: o.label, ...o }));
    if (!opts.length) err(`${p}: needs "options"`);
    const ctl = `<div class="ctl${n.error ? ' bad' : ''}${n.disabled ? ' dis' : ''}"><select id="${id}"${n.disabled ? ' disabled' : ''}>${opts.map((o) => `<option${(n.value ?? opts[0]?.value) === o.value ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${ico('chevron-down', 16, p)}</div>`;
    return field(n, ctl, id);
  },
  checkbox: (n, p) => {
    need(n, p, 'label');
    return `<label class="chk${n.emphasis ? ' em' : ''}"><input type="checkbox"${n.checked ? ' checked' : ''}${n.indeterminate ? ' class="indet"' : ''}${n.disabled ? ' disabled' : ''}><span><b>${esc(n.label)}</b>${n.help ? `<small>${esc(n.help)}</small>` : ''}</span></label>`;
  },
  radio: (n, p) => {
    need(n, p, 'label');
    return `<label class="chk"><input type="radio" name="${esc(n.name || 'r')}"${n.checked ? ' checked' : ''}${n.disabled ? ' disabled' : ''}><span><b>${esc(n.label)}</b>${n.help ? `<small>${esc(n.help)}</small>` : ''}</span></label>`;
  },
  toggle: (n, p) => {
    need(n, p, 'label');
    return `<label class="chk"><input type="checkbox" class="sw"${n.on ? ' checked' : ''}><span><b>${esc(n.label)}</b>${n.help ? `<small>${esc(n.help)}</small>` : ''}</span></label>`;
  },
  dropdown: (n, p) => {
    const items = (n.items || []).map((it) => (it.divider ? '<hr>' : `<div class="mi${it.danger ? ' danger' : ''}">${it.icon ? ico(it.icon, 16, p) : '<span class="ic0"></span>'}<span>${esc(it.label)}</span>${it.checked ? ico('check', 16, p) : ''}${it.hint ? `<kbd>${esc(it.hint)}</kbd>` : ''}</div>`)).join('');
    if (!items) err(`${p}: needs "items"`);
    const trigger = R({ type: 'button', label: n.label, icon: n.icon, variant: n.variant || 'secondary', size: n.size, iconRight: n.label ? 'chevron-down' : undefined }, p);
    return `<div class="dd${n.reserve ? ' reserve' : ''}"><div data-dd>${trigger}</div><div class="menu${n.align === 'end' ? ' end' : ''}"${n.open ? '' : ' hidden'}>${items}</div></div>`;
  },

  /* display */
  badge: (n, p) => {
    need(n, p, 'label');
    const t = oneOf(n.tone || 'neutral', ['neutral', 'solid', 'outline', 'dashed', 'success', 'danger', 'warning', 'info'], p, 'tone');
    return `<span class="badge ${t}">${n.icon ? ico(n.icon, 12, p) : ''}${esc(n.label)}</span>`;
  },
  avatar: (n, p) => (need(n, p, 'name'), avatar(n.name, oneOf(n.size || 'md', ['sm', 'md', 'lg'], p, 'size'))),
  'avatar-group': (n, p) => {
    const names = n.names || [];
    const max = n.max ?? 4;
    return `<span class="avg">${names.slice(0, max).map((x) => avatar(x, n.size || 'md')).join('')}${names.length > max ? `<span class="av ${n.size && n.size !== 'md' ? n.size : ''}">+${names.length - max}</span>` : ''}</span>`;
  },
  person: (n, p) => (need(n, p, 'name'), `<div class="person">${avatar(n.name, n.size || 'md')}<div class="pn"><b>${esc(n.name)}</b>${n.sub ? `<span>${esc(n.sub)}</span>` : ''}</div></div>`),
  card: (n, p) => {
    const head = n.title || n.description || n.actions
      ? `<div class="card-h"><div>${n.title ? `<div class="card-t">${esc(n.title)}</div>` : ''}${n.description ? `<div class="card-d">${esc(n.description)}</div>` : ''}</div>${n.actions ? `<div class="row" style="--gp:var(--s8)">${R(n.actions, `${p}.actions`)}</div>` : ''}</div>` : '';
    const body = n.children ? `<div class="card-b"><div class="stack" style="${gap(n.gap ?? 4)}">${kids(n, p)}</div></div>` : '';
    const foot = n.footer ? `<div class="card-f">${R(n.footer, `${p}.footer`)}</div>` : '';
    return `<section class="card${n.flush ? ' flush' : ''}${n.emphasis ? ' em' : ''}">${head}${body}${foot}</section>`;
  },
  accordion: (n, p) => {
    const items = n.items || [];
    if (!items.length) err(`${p}: needs "items"`);
    return `<div class="acc">${items.map((it, i) => `<details${it.open ? ' open' : ''}><summary><span>${esc(it.title)}</span>${ico('chevron-down', 18, p)}</summary><div class="acc-b"><div class="stack" style="--gp:var(--s16)">${R(it.children || [], `${p}.items[${i}].children`)}</div></div></details>`).join('')}</div>`;
  },
  tabs: (n, p) => `<div class="tabs">${(n.items || []).map((t) => `<span class="tab${t.active ? ' on' : ''}">${esc(t.label)}${t.badge != null ? R({ type: 'badge', label: String(t.badge) }, p) : ''}</span>`).join('')}</div>`,
  alert: (n, p) => {
    const t = oneOf(n.tone || 'info', ['info', 'success', 'warning', 'danger'], p, 'tone');
    const ic = { info: 'info', success: 'check', warning: 'alert', danger: 'alert' }[t];
    return `<div class="alert ${t}" role="alert">${ico(ic, 18, p)}<div>${n.title ? `<b>${esc(n.title)}</b>` : ''}${n.text ? `<p>${esc(n.text)}</p>` : ''}</div></div>`;
  },
  empty: (n, p) => (need(n, p, 'title'), `<div class="empty"><span class="eic">${ico(n.icon || 'image', 22, p)}</span><b>${esc(n.title)}</b>${n.text ? `<p>${esc(n.text)}</p>` : ''}${n.action ? R(n.action, `${p}.action`) : ''}</div>`),
  stat: (n, p) => {
    need(n, p, 'label', 'value');
    const neg = String(n.delta || '').trim().startsWith('-');
    const tr = n.trend || (neg ? 'down' : 'up'); // trend = colour: up good, down bad; the arrow follows the sign
    const delta = n.delta ? `<span class="delta ${tr === 'up' ? '' : tr}">${tr === 'flat' ? '' : ico(neg ? 'trend-down' : 'trend-up', 12, p)}${esc(n.delta)}</span>` : '';
    const label = `<span class="slr">${n.icon ? `<span class="si">${ico(n.icon, 13, p)}</span>` : ''}<span class="sl">${esc(n.label)}</span></span>`;
    return `<div class="stat">${label}<span class="sr"><span class="sv">${esc(n.value)}</span>${delta}</span>${n.hint ? `<span class="sh">${esc(n.hint)}</span>` : ''}</div>`;
  },
  kpis: (n, p) => `<div class="kpis" style="--kn:${(n.items || []).length || 1}">${R(n.items || [], `${p}.items`)}</div>`,
  meter: (n, p) => {
    need(n, p, 'label', 'value');
    const max = n.max ?? 100, pct = Math.max(0, Math.min(100, (n.value / (max || 1)) * 100));
    const shown = n.text ? String(n.text).split(' of ') : [String(n.value), String(max)];
    return `<div class="meter${n.value > max ? ' over' : ''}"><div class="meter-h"><span>${esc(n.label)}</span><b>${esc(shown[0])}${shown[1] != null ? ` <small>of</small> ${esc(shown[1])}` : ''}</b></div><div class="meter-t"><i style="width:${pct.toFixed(1)}%"></i></div></div>`;
  },
  chips: (n, p) => { const on = new Set(n.selected || []); return `<div class="field">${n.label ? `<span class="lbl">${esc(n.label)}</span>` : ''}<div class="chips">${(n.items || []).map((t, i) => `<span class="chip${on.has(i) ? ' on' : ''}">${on.has(i) ? ico('check', 14, p) : n.icons?.[i] ? ico(n.icons[i], 14, p) : ''}${esc(t)}</span>`).join('')}</div></div>`; },
  choices: (n, p) => { const on = new Set(n.selected || []); return `<div class="field">${n.label ? `<span class="lbl">${esc(n.label)}</span>` : ''}<div class="choices">${(n.items || []).map((t, i) => `<div class="choice${on.has(i) ? ' on' : ''}">${ico(n.icons?.[i] || 'square', 16, p)}<b>${esc(t)}</b></div>`).join('')}</div></div>`; },
  slider: (n, p) => {
    const min = n.min ?? 0, max = n.max ?? 100, a = n.from ?? min, b = n.to;
    const pos = (v) => ((v - min) / ((max - min) || 1)) * 100;
    const f = (v) => `${n.prefix || ''}${Number(v).toLocaleString('en-US')}${n.suffix || ''}`;
    const fill = b != null ? `left:${pos(a)}%;width:${pos(b) - pos(a)}%` : `left:0;width:${pos(a)}%`;
    return `<div class="slider"><div class="slider-h"><span>${esc(n.label)}</span><span>${esc(b != null ? `${f(a)} – ${f(b)}` : f(a))}</span></div><div class="slider-t"><i style="${fill}"></i>${b != null ? `<b style="left:${pos(a)}%"></b><b style="left:${pos(b)}%"></b>` : `<b style="left:${pos(a)}%"></b>`}</div><div class="slider-f"><span>${esc(f(min))}</span><span>${esc(f(max))}</span></div></div>`;
  },
  stepper: (n, p) => `<div class="stepper">${field(n, `<div class="ctl"><span>${esc(n.value ?? 0)}</span><i>${ico('minus', 16, p)}${ico('plus', 16, p)}</i></div>`, uid())}</div>`,
  'tag-input': (n, p) => `<div class="tagin">${field(n, `<div class="ctl">${(n.tags || []).map((t) => `<span class="tag-x">${esc(t)}${ico('x', 13, p)}</span>`).join('')}<input placeholder="${esc(n.placeholder || '')}"></div>`, uid())}</div>`,
  media: (n, p) => `<article class="media" style="${n.height ? `min-height:${esc(n.height)}` : ''}"><div class="media-ph">${ico('image', 28, p)}</div>${n.tag ? `<div class="media-tag">${R({ type: 'badge', label: n.tag }, p)}</div>` : ''}<div class="media-b"><b>${esc(n.title)}</b>${n.sub ? `<span>${esc(n.sub)}</span>` : ''}${n.price ? `<span class="media-p">${esc(n.price)}</span>` : ''}${n.action ? R(n.action, `${p}.action`) : ''}</div></article>`,
  'section-title': (n, p) => `<div class="section-t"><span>${esc(n.text)}</span>${n.actions ? `<div class="row" style="--gp:var(--s8)">${R(n.actions, `${p}.actions`)}</div>` : ''}</div>`,
  skeleton: (n) => `<div class="sk">${'<i></i>'.repeat(n.lines || 3)}</div>`,
  progress: (n, p) => {
    const pct = Math.max(0, Math.min(100, Math.round(((n.value ?? 0) / (n.max ?? 100)) * 100)));
    return `<div class="prog">${n.label ? `<div class="pl"><span>${esc(n.label)}</span><span>${pct}%</span></div>` : ''}<div class="pt"><i style="width:${pct}%"></i></div></div>`;
  },
  'status-strip': (n, p) => `<span class="strip">${(n.cells || []).map((c, i) => cell(c, `${p}.cells[${i}]`, n.today === i)).join('')}</span>`,
  'status-grid': (n, p) => {
    const days = n.days || ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
    const rows = n.rows || [];
    const hasMeta = rows.some((r) => r.meta);
    const head = `<div class="sg-head"><span class="sg-spacer"></span>${days.map((d) => `<span>${esc(d)}</span>`).join('')}<span class="sg-spacer2"></span></div>`;
    const body = rows.map((r, ri) => `<div class="sg-row"><div class="sg-lab"><div class="sg-top"><b>${esc(r.label)}</b>${r.aside ? `<span class="sg-aside">${esc(r.aside)}</span>` : ''}</div>${r.sub ? `<span class="sg-sub">${esc(r.sub)}</span>` : ''}</div>${(r.cells || []).map((c, i) => cell(c, `${p}.rows[${ri}].cells[${i}]`, n.today === i)).join('')}${r.meta ? `<div class="sg-meta">${R(r.meta, `${p}.rows[${ri}].meta`)}</div>` : hasMeta ? '<div></div>' : ''}</div>`).join('');
    const legend = n.legend ? `<div class="legend">${STATUSES.map((s) => `<span>${cell(s, p)}${LEGEND[s]}</span>`).join('')}</div>` : '';
    const emph = hasMeta && JSON.stringify(rows.map((r) => r.meta)).includes('"emphasis":true');
    return `<div class="sg" style="${hasMeta ? `--meta:${n.metaWidth || (emph ? '250px' : '150px')}` : ''}">${head}${body}${legend}</div>`;
  },
  table: (n, p) => {
    const cols = n.columns || [];
    if (!cols.length) err(`${p}: needs "columns"`);
    const rows = n.rows || [];
    const al = (c) => (c.align === 'right' ? ' r num' : c.align === 'center' ? ' c' : '');
    const head = `<tr>${n.selectable ? '<th class="selc"><label class="chk"><input type="checkbox"></label></th>' : ''}${cols.map((c) => `<th class="${al(c).trim()}"${c.width ? ` style="width:${esc(c.width)}"` : ''}>${esc(c.label)}</th>`).join('')}${n.rowActions ? '<th class="actc"></th>' : ''}</tr>`;
    const cellHtml = (v, pp) => (v == null || v === '' ? '<span class="mute">&mdash;</span>' : numWrap(v, R(v, pp)));
    const body = rows.length
      ? rows.map((r, ri) => `<tr${r._selected ? ' class="sel"' : ''}>${n.selectable ? `<td class="selc"><label class="chk"><input type="checkbox"${r._selected ? ' checked' : ''}></label></td>` : ''}${cols.map((c, ci) => `<td class="${(al(c) + (ci === 0 ? ' first' : '')).trim()}" data-label="${esc(c.label)}">${cellHtml(r[c.key], `${p}.rows[${ri}].${c.key}`)}</td>`).join('')}${n.rowActions ? `<td class="actc">${R({ type: 'button', icon: 'more', variant: 'ghost', size: 'sm' }, p)}</td>` : ''}</tr>`).join('')
      : `<tr><td colspan="${cols.length + (n.selectable ? 1 : 0) + (n.rowActions ? 1 : 0)}" class="c">${esc(n.emptyText || 'No rows')}</td></tr>`;
    const tb = n.toolbar
      ? `<div class="tb"><div>${n.toolbar.title ? `<div class="card-t">${esc(n.toolbar.title)}</div>` : ''}</div><div class="tb-r">${n.toolbar.search ? R({ type: 'input', icon: 'search', placeholder: n.toolbar.search === true ? 'Search' : n.toolbar.search }, p) : ''}${R(n.toolbar.actions || [], `${p}.toolbar.actions`)}</div></div>` : '';
    const foot = n.footer ? `<div class="tf"><span>${esc(n.footer)}</span>${n.pager ? `<div class="row" style="--gp:var(--s4)">${R([{ type: 'button', icon: 'chevron-left', variant: 'ghost', size: 'sm' }, { type: 'button', icon: 'chevron-right', variant: 'ghost', size: 'sm' }], p)}</div>` : ''}</div>` : '';
    return `<div class="tbl-wrap">${tb}<div class="tbl-scroll"><table class="tbl"><thead>${head}</thead><tbody>${body}</tbody></table></div>${foot}</div>`;
  },
  dialog: (n, p) => {
    need(n, p, 'title');
    const d = `<div class="dialog${n.static ? ' static' : ''}" role="dialog" aria-label="${esc(n.title)}"><div class="dlg-h"><div><div class="dlg-t">${esc(n.title)}</div>${n.description ? `<div class="dlg-d">${esc(n.description)}</div>` : ''}</div>${R({ type: 'button', icon: 'x', variant: 'ghost', size: 'sm' }, p)}</div>${n.children ? `<div class="dlg-b"><div class="stack" style="--gp:var(--s16)">${kids(n, p)}</div></div>` : ''}${n.actions ? `<div class="dlg-f">${R(n.actions, `${p}.actions`)}</div>` : ''}</div>`;
    return n.static ? d : `<div class="scrim">${d}</div>`;
  },
  toast: (n, p) => (need(n, p, 'text'), `<div class="toast">${ico(n.icon || 'check', 16, p)}${esc(n.text)}</div>`),

  /* more layout + display */
  split: (n, p) => `<div class="split${n.sideRight ? ' rt' : ''}" style="--sw:${esc(n.sideWidth || '256px')}"><aside class="split-s stack" style="--gp:var(--s8)">${R(n.side || [], `${p}.side`)}</aside><div class="split-m stack" style="--gp:var(--s16)">${R(n.main || [], `${p}.main`)}</div></div>`,
  segmented: (n, p) => `<div class="segc" role="group">${(n.items || []).map((t, i) => `<button type="button" class="${i === (n.active ?? 0) ? 'on' : ''}">${n.icon?.[i] ? ico(n.icon[i], 15, p) : ''}${esc(t)}</button>`).join('')}</div>`,
  navlist: (n, p) => `<nav class="navl">${n.title ? `<div class="navl-t">${esc(n.title)}</div>` : ''}${(n.items || []).map((t, i) => { const [l, c] = String(t).split('|'); return `<a class="navl-i${i === n.active ? ' on' : ''}" href="#"><span>${esc(l)}</span>${c ? `<span class="navl-c">${esc(c)}</span>` : ''}</a>`; }).join('')}</nav>`,
  list: (n, p) => `<div class="lst${n.dividers === true ? ' dv' : ''}">${n.title ? `<div class="lst-t">${esc(n.title)}</div>` : ''}${(n.items || []).map((it, i) => {
    const h = href(it.to, `${p}.items[${i}]`);
    const lead = it.avatar ? avatar(it.avatar) : it.icon ? `<span class="lst-ic">${ico(it.icon, 16, p)}</span>` : '';
    const inner = `${lead}<div class="lst-m"><b>${esc(it.title)}</b>${it.sub ? `<span>${esc(it.sub)}</span>` : ''}</div>${it.badge ? R({ type: 'badge', label: it.badge, tone: it.tone }, p) : ''}${it.meta ? `<span class="lst-meta">${numWrap(it.meta, esc(it.meta))}</span>` : ''}`;
    return h ? `<a class="lst-i${it.active ? ' on' : ''}" href="${h}">${inner}</a>` : `<div class="lst-i${it.active ? ' on' : ''}">${inner}</div>`;
  }).join('')}</div>`,
  details: (n, p) => `<dl class="dl" style="--dc:${n.cols || 2}">${(n.pairs || []).map((pr, i) => `<div><dt>${R(pr[0], `${p}.pairs[${i}]`)}</dt><dd>${numWrap(pr[1], R(pr[1] ?? '', `${p}.pairs[${i}]`))}</dd></div>`).join('')}</dl>`,
  steps: (n, p) => `<ol class="steps">${(n.items || []).map((t, i) => { const c = n.current ?? 0; const s = i < c ? 'done' : i === c ? 'on' : ''; return `<li class="${s}"><span class="sn">${i < c ? ico('check', 14, p) : i + 1}</span><span>${esc(t)}</span></li>`; }).join('')}</ol>`,
  timeline: (n, p) => `<ol class="tl">${(n.items || []).map((e) => `<li class="${esc(e.tone || '')}"><i></i><div><div class="tl-h"><b>${esc(e.title)}</b>${e.time ? `<span>${esc(e.time)}</span>` : ''}</div>${e.text ? `<p>${esc(e.text)}</p>` : ''}</div></li>`).join('')}</ol>`,
  pagination: (n, p) => {
    const pages = Math.max(1, n.pages || 1), cur = Math.min(Math.max(1, n.page || 1), pages);
    const set = [...new Set([1, cur - 1, cur, cur + 1, pages].filter((x) => x >= 1 && x <= pages))].sort((a, b) => a - b);
    const out = [];
    set.forEach((x, i) => { if (i && x - set[i - 1] > 1) out.push('<span class="pg-gap">…</span>'); out.push(`<span class="pg${x === cur ? ' on' : ''}">${x}</span>`); });
    return `<div class="pgn">${R({ type: 'button', icon: 'chevron-left', variant: 'ghost', size: 'sm' }, p)}${out.join('')}${R({ type: 'button', icon: 'chevron-right', variant: 'ghost', size: 'sm' }, p)}</div>`;
  },
  message: (n, p) => `<div class="msg${n.mine ? ' me' : ''}">${n.mine ? '' : avatar(n.author, 'sm')}<div><div class="msg-h"><b>${esc(n.author)}</b>${n.time ? `<span>${esc(n.time)}</span>` : ''}</div><div class="msg-b">${esc(n.text)}</div></div></div>`,
  image: (n, p) => `<div class="img" style="${sty({ 'aspect-ratio': n.height ? null : esc(n.ratio || '16/9'), height: n.height ? esc(n.height) : null })}">${ico('image', 22, p)}${n.label ? `<span>${esc(n.label)}</span>` : ''}</div>`,
  html: (n, p) => (need(n, p, 'html'), `<div class="htm">${cleanHtml(n.html)}</div>`),

  /* patterns */
  matrix: (n, p) => {
    const cols = n.cols || [];
    const rows = n.rows || [];
    if (!cols.length) err(`${p}: needs "cols"`);
    const shade = new Set(n.shade || []);
    const compact = cols.length > 14;
    const heat = Number(n.heat) > 0 ? Number(n.heat) : 0;
    const isTot = (i) => /^\*?(total|sum)\b/i.test(String(cols[i] ?? ''));
    const cc = (i, extra = '') => [shade.has(i) ? 'sh' : '', n.today === i ? 'td' : '', isTot(i) ? 'tot' : '', extra].filter(Boolean).join(' ');
    // heat: band 1-4 from the number in the cell ("7.5h", "#8"); 0 = no number
    const band = (v) => { const m = /^[#*]?(\d+(?:\.\d+)?)/.exec(String(v)); if (!m) return 0; const x = +m[1]; return x <= 0 ? 0 : Math.min(4, Math.max(1, Math.ceil((x / heat) * 4))); };
    const cell = (v, i, w) => {
      if (v != null && typeof v === 'object') return `<td class="${cc(i)}">${R(v, w)}</td>`;
      const t = v == null ? '' : String(v);
      if (heat && !isTot(i)) {
        const b = t && t[0] !== '~' && t[0] !== '!' ? band(t) : 0;
        const txt = b ? t.replace(/^[#*]/, '') : t;
        return `<td class="${cc(i)}">${txt ? `<span class="hc${b ? ` h${b}` : ''}">${mxText(txt, w)}</span>` : ''}</td>`;
      }
      if (n.edit && !isTot(i) && t[0] !== '~') {
        const bad = t[0] === '!';
        const txt = bad ? t.slice(1) : t.replace(/^[#*]/, '');
        return `<td class="${cc(i)}"><span class="mx-in${bad ? ' bad' : ''}">${txt ? (bad ? esc(txt) : numWrap(txt, esc(txt))) : ''}</span></td>`;
      }
      return `<td class="${cc(i)}">${t === '' ? '' : mxText(t, w)}</td>`;
    };
    const head = `<tr><th class="mx-corner">${esc(n.corner || '')}</th>${cols.map((c, i) => `<th class="${cc(i)}">${mxText(c, p)}</th>`).join('')}</tr>`;
    const body = rows.map((r, ri) => {
      if ((r.cells || []).length !== cols.length) warn(`${p}.rows[${ri}]: ${(r.cells || []).length} cells for ${cols.length} cols`);
      return `<tr><th class="mx-rh"><div class="mx-rl">${r.avatar ? avatar(r.label, 'sm') : ''}<div class="mx-rn"><b>${esc(r.label)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ''}</div>${r.aside ? `<span class="mx-as">${mxText(r.aside, p)}</span>` : ''}</div></th>${cols.map((_, i) => cell((r.cells || [])[i], i, `${p}.rows[${ri}].cells[${i}]`)).join('')}</tr>`;
    }).join('');
    const ramp = heat ? `<span class="mx-ramp"><em>0</em>${[1, 2, 3, 4].map((b) => `<i class="hc h${b}"></i>`).join('')}<em class="num">${esc(heat)}+</em></span>` : '';
    const legend = n.legend?.length || ramp ? `<div class="mx-lg">${ramp}${(n.legend || []).map((l) => { const [k, ...m] = String(l).split(' = '); return `<span>${mxText(k, p)}${m.length ? `<em>${esc(m.join(' = '))}</em>` : ''}</span>`; }).join('')}</div>` : '';
    return `<div class="mx-wrap${compact ? ' cp' : ''}${heat ? ' heat' : ''}${n.edit ? ' ed' : ''}"${compact ? ` style="--mxn:${cols.length}"` : ''}><div class="mx-scroll"><table class="mx"><thead>${head}</thead><tbody>${body}</tbody></table></div>${legend}</div>`;
  },
  timegrid: (n, p) => {
    const days = n.days || [];
    if (!days.length) err(`${p}: needs "days"`);
    const s = n.start ?? 0, e = n.end ?? 24, rh = Math.max(32, Math.round((n.rowHeight || 48) / 8) * 8);
    const shade = new Set(n.shade || []);
    const hm = (t, w) => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(t)); if (!m) { err(`${w}: time "${t}" must be HH:MM`); return s; } return +m[1] + +m[2] / 60; };
    const hours = Array.from({ length: e - s }, (_, i) => s + i);
    const head = `<div class="tg-h"><div class="tg-gut"></div>${days.map((d, i) => `<div class="tg-d${shade.has(i) ? ' sh' : ''}${n.today === i ? ' td' : ''}"><div>${mxText(d, p)}</div>${n.add ? R({ type: 'button', icon: 'plus', variant: 'ghost', size: 'sm' }, p) : ''}</div>`).join('')}</div>`;
    const gut = `<div class="tg-gut">${hours.map((h) => `<span style="height:${rh}px">${String(h).padStart(2, '0')}:00</span>`).join('')}</div>`;
    const cols = days.map((_, di) => {
      const evs = (n.events || []).filter((ev) => ev.day === di).map((ev, k) => {
        const w = `${p}.events(day ${di} #${k})`;
        const a = Math.max(s, hm(ev.start, w)), b = Math.min(e, hm(ev.end, w));
        if (b <= a) { warn(`${w}: ends before it starts or outside ${s}:00–${e}:00`); return ''; }
        return `<div class="tg-ev ${esc(ev.tone || '')}" style="top:${(a - s) * rh + 2}px;height:${(b - a) * rh - 4}px"><b>${esc(ev.title)}</b><span>${esc(ev.start)} – ${esc(ev.end)}${ev.sub ? ` · ${esc(ev.sub)}` : ''}</span></div>`;
      }).join('');
      return `<div class="tg-c${shade.has(di) ? ' sh' : ''}${n.today === di ? ' td' : ''}" style="height:${hours.length * rh}px">${evs}</div>`;
    }).join('');
    (n.events || []).forEach((ev, k) => { if (!(ev.day >= 0 && ev.day < days.length)) err(`${p}.events[${k}]: day ${ev.day} is outside 0–${days.length - 1}`); });
    return `<div class="tg" style="--tgn:${days.length};--rh:${rh}px">${head}<div class="tg-b">${gut}${cols}</div></div>`;
  },
  board: (n, p) => `<div class="bd">${(n.columns || []).map((c, ci) => {
    const cards = c.cards || [];
    const title = c.avatar ? `<div class="person">${avatar(c.title, 'sm')}<div class="pn"><b>${esc(c.title)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</div></div>` : `<div class="pn"><b>${esc(c.title)}</b>${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</div>`;
    return `<section class="bd-c"><div class="bd-h">${title}<span class="bd-n">${esc(c.count ?? cards.length)}</span></div>${c.add ? `<button type="button" class="bd-add">${ico('plus', 14, p)}${esc(c.add)}</button>` : ''}<div class="bd-l">${cards.map((k) => `<article class="bd-k"><div class="bd-kt"><b>${esc(k.title)}</b>${k.avatar ? avatar(k.avatar, 'sm') : ''}</div>${k.badge ? R({ type: 'badge', label: k.badge, tone: k.tone || 'outline' }, `${p}.columns[${ci}]`) : ''}${(k.meta || []).length ? `<div class="bd-km">${k.meta.map((m) => `<span>${esc(m)}</span>`).join('')}</div>` : ''}</article>`).join('')}</div></section>`;
  }).join('')}</div>`,
  month: (n, p) => {
    const wd = n.weekdays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const shade = new Set(n.shade || [5, 6]);
    const first = ((n.first ?? 0) % 7 + 7) % 7, days = n.days || 30;
    const cells = [];
    for (let i = 0; i < first; i++) cells.push(`<div class="mo-d out${shade.has(i) ? ' sh' : ''}"></div>`);
    for (let d = 1; d <= days; d++) {
      const col = (first + d - 1) % 7;
      const evs = (n.events || []).filter((x) => x.day === d);
      cells.push(`<div class="mo-d${shade.has(col) ? ' sh' : ''}${n.today === d ? ' td' : ''}"><span class="mo-n">${d}</span>${evs.slice(0, 3).map((x) => `<span class="mo-e ${esc(x.tone || '')}">${esc(x.label)}</span>`).join('')}${evs.length > 3 ? `<span class="mo-more">+${evs.length - 3} more</span>` : ''}</div>`);
    }
    while (cells.length % 7) cells.push(`<div class="mo-d out${shade.has(cells.length % 7) ? ' sh' : ''}"></div>`);
    return `<div class="mo">${n.title ? `<div class="mo-t">${esc(n.title)}</div>` : ''}<div class="mo-g">${wd.map((w) => `<div class="mo-w">${esc(w)}</div>`).join('')}${cells.join('')}</div></div>`;
  },
  chart: (n, p) => chart(n, p),
};

/* cell text mini-format for matrix/timegrid headers: "a|b" = two lines; first char ! alert, ~ muted, * strong, # filled */
function mxText(s, p) {
  if (s != null && typeof s === 'object') return R(s, p);
  let t = String(s ?? '');
  let tone = '';
  const m = { '!': 'al', '~': 'mu', '*': 'st', '#': 'fi' }[t[0]];
  if (m && t.length > 1) { tone = m; t = t.slice(1); }
  const [a, b] = t.split('|');
  return `<span class="mxt${tone ? ` ${tone}` : ''}">${b != null ? `<b>${numWrap(a, esc(a))}</b><small>${esc(b)}</small>` : numWrap(a, esc(a))}</span>`;
}

function cleanHtml(h) {
  return String(h)
    .replace(/<\s*(script|style|iframe|object|template|noscript)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*\/?\s*(script|style|iframe|object|embed|link|meta|base|template|noscript)\b[^>]*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src|action)\s*=\s*("|')\s*javascript:[^"']*\2/gi, '$1="#"');
}

const COL = (i) => `var(--c${i % 6})`;
function chart(n, p) {
  const labels = n.labels || [];
  const series = (n.series || []).filter(Boolean);
  if (!series.length) err(`${p}: needs "series"`);
  const round = n.kind === 'pie' || n.kind === 'donut' || n.kind === 'gauge';
  const legendItems = round ? labels : series.length > 1 ? series.map((s) => s.name) : [];
  const vals0 = series[0]?.values || [];
  const tot0 = vals0.reduce((a, b) => a + b, 0) || 1;
  const legend = legendItems.length
    ? `<div class="ch-lg">${legendItems.map((l, i) => `<span><i style="background:${COL(i)}"></i>${esc(l)}${round ? ` <em>${Math.round((vals0[i] || 0) / tot0 * 100)}%</em>` : ''}</span>`).join('')}</div>` : '';
  const head = n.title || legendItems.length && !round ? `<div class="ch-h">${n.title ? `<div class="card-t">${esc(n.title)}</div>` : '<span></span>'}${!round ? legend : ''}</div>` : '';
  const mid = n.center ? `<div class="ch-mid">${String(n.center).split('|').map((x, i) => (i ? `<span>${esc(x)}</span>` : `<b>${esc(x)}</b>`)).join('')}</div>` : '';
  if (round) {
    const H = Math.round((n.height || 200) / 8) * 8, cx = H / 2, r = H / 2 - 10, sw = n.kind === 'pie' ? r : r * 0.24;
    const rr = n.kind === 'pie' ? r / 2 : r - sw / 2;
    const span = n.kind === 'gauge' ? Math.PI : Math.PI * 2, start = n.kind === 'gauge' ? Math.PI : -Math.PI / 2;
    const C = 2 * Math.PI * rr * (span / (Math.PI * 2));
    let off = 0;
    const gap = n.kind === 'pie' ? 0 : 3;
    const arcs = vals0.map((v, i) => {
      const len = Math.max(0, (v / tot0) * C - gap);
      const a = `<circle cx="${cx}" cy="${cx}" r="${rr}" fill="none" style="stroke:${COL(i)}" stroke-width="${sw}" stroke-dasharray="${len} ${2 * Math.PI * rr}" stroke-dashoffset="${-off}" transform="rotate(${(start * 180) / Math.PI} ${cx} ${cx})"${n.kind === 'pie' ? '' : ' stroke-linecap="butt"'}/>`;
      off += (v / tot0) * C;
      return a;
    }).join('');
    const track = n.kind === 'pie' ? '' : `<circle cx="${cx}" cy="${cx}" r="${rr}" fill="none" stroke="var(--fill-2)" stroke-width="${sw}" stroke-dasharray="${C} ${2 * Math.PI * rr}" transform="rotate(${(start * 180) / Math.PI} ${cx} ${cx})"/>`;
    const vh = n.kind === 'gauge' ? cx + 6 : H;
    return `<figure class="ch">${n.title ? `<div class="card-t">${esc(n.title)}</div>` : ''}<div class="ch-pie"><div class="ch-c${n.kind === 'gauge' ? ' gauge' : ''}" style="width:${H}px;height:${vh}px"><svg viewBox="0 0 ${H} ${vh}" width="${H}" height="${vh}">${track}${arcs}</svg>${mid}</div>${legend}</div></figure>`;
  }
  const H = Math.round((n.height || 224) / 8) * 8, W = 640, pad = { l: 44, r: 8, t: 10, b: 26 };
  const all = series.flatMap((s) => s.values || []);
  const max = Math.max(1, ...all);
  const nice = (() => { const e = 10 ** Math.floor(Math.log10(max)); const m = max / e; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * e; })();
  const fmt = (v) => (v >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : v >= 1e3 ? `${+(v / 1e3).toFixed(1)}K` : `${+v.toFixed(2)}`);
  const iw = W - pad.l - pad.r, ih = H - pad.t - pad.b;
  if (n.kind === 'hbar') {
    const rowH = 32, HH = labels.length * rowH + 8, lw = 112;
    const bars = labels.map((l, i) => series.map((s, si) => { const w = ((s.values?.[i] || 0) / nice) * (W - lw - 50); const h = 16 / series.length; return `<rect x="${lw}" y="${i * rowH + 8 + si * h}" width="${Math.max(2, w)}" height="${h}" rx="3" style="fill:${COL(si)}"/>`; }).join('') + `<text x="${lw - 8}" y="${i * rowH + 20}" text-anchor="end">${esc(l)}</text><text x="${lw + ((series[0].values?.[i] || 0) / nice) * (W - lw - 50) + 6}" y="${i * rowH + 20}" class="v">${fmt(series[0].values?.[i] || 0)}</text>`).join('');
    return `<figure class="ch">${head}<svg viewBox="0 0 ${W} ${HH}" class="ch-svg">${bars}</svg></figure>`;
  }
  const grid = [0, 0.25, 0.5, 0.75, 1].map((f) => { const y = pad.t + ih * (1 - f); return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" stroke="var(--line-2)"${f ? ' stroke-dasharray="3 4"' : ''}/><text x="${pad.l - 8}" y="${y + 4}" text-anchor="end" class="n">${fmt(nice * f)}</text>`; }).join('');
  const step = iw / Math.max(1, labels.length);
  const every = Math.ceil(labels.length / 12);
  const xl = labels.map((l, i) => (i % every ? '' : `<text x="${pad.l + step * i + step / 2}" y="${H - 6}" text-anchor="middle">${esc(l)}</text>`)).join('');
  let svg = '';
  if (n.kind === 'bar') {
    const bw = Math.min(22, (step * 0.62) / series.length);
    const g0 = (step - bw * series.length - 3 * (series.length - 1)) / 2;
    svg = series.map((s, si) => (s.values || []).map((v, i) => { const h = Math.max(1, (v / nice) * ih); return `<rect x="${pad.l + step * i + g0 + si * (bw + 3)}" y="${pad.t + ih - h}" width="${bw}" height="${h}" rx="${Math.min(4, bw / 3)}" style="fill:${COL(si)}"/>`; }).join('')).join('');
  } else {
    svg = series.map((s, si) => {
      const pts = (s.values || []).map((v, i) => [pad.l + step * i + step / 2, pad.t + ih - (v / nice) * ih]);
      const d = pts.map((q, i) => `${i ? 'L' : 'M'}${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(' ');
      const gid = `g${uid()}`;
      const area = n.kind === 'area' && pts.length ? `<defs><linearGradient id="${gid}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" style="stop-color:${COL(si)}" stop-opacity=".22"/><stop offset="1" style="stop-color:${COL(si)}" stop-opacity="0"/></linearGradient></defs><path d="${d} L${pts.at(-1)[0]},${pad.t + ih} L${pts[0][0]},${pad.t + ih} Z" fill="url(#${gid})"/>` : '';
      const last = pts.at(-1);
      return `${area}<path d="${d}" fill="none" style="stroke:${COL(si)}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${last ? `<circle cx="${last[0]}" cy="${last[1]}" r="3.5" style="fill:${COL(si)}" stroke="#fff" stroke-width="2"/>` : ''}`;
    }).join('');
  }
  return `<figure class="ch">${head}<svg viewBox="0 0 ${W} ${H}" class="ch-svg">${grid}${svg}${xl}</svg></figure>`;
}

/* ---------- screens ---------- */
const VPS = [['mobile', 'Mobile'], ['tablet', 'Tablet'], ['desktop', 'Desktop']];

// App shell. Up to 5 nav items: top bar (desktop, tablet) and a bottom tab bar (mobile).
// More than 5: sidebar (desktop, tablet) and a menu drawer (mobile). Layout switches by the frame's width.
function shell(app, sc, p, content) {
  const active = sc.activeNav || sc.id;
  const items = app.nav || [];
  const side = items.length > 5;
  const link = (i, cls) => `<a class="${cls}${i.screen === active ? ' on' : ''}" href="${href(i.screen, `app.json nav "${i.label}"`)}"${i.screen === active ? ' aria-current="page"' : ''}>${i.icon ? ico(i.icon, cls === 'tb-i' ? 24 : 16, `app.json nav "${i.label}"`) : ''}<span>${esc(i.label)}</span></a>`;
  const brand = `<div class="brand"><span class="logo" aria-hidden="true">${esc((app.name || 'A').trim()[0].toUpperCase())}</span><span>${esc(app.name || 'App')}</span></div>`;
  const user = app.user ? `<div class="user">${avatar(app.user.name, 'sm')}<span class="un"><b>${esc(app.user.name)}</b>${app.user.sub ? `<small>${esc(app.user.sub)}</small>` : ''}</span></div>` : '';
  // sidebar sections: consecutive items with the same group sit under one label
  const groups = [];
  for (const i of items) { const g = i.group || ''; if (!groups.length || groups.at(-1).g !== g) groups.push({ g, items: [] }); groups.at(-1).items.push(i); }
  const sideNav = groups.map(({ g, items: gi }) => `<div class="sg">${g ? `<div class="sg-t">${esc(g)}</div>` : ''}${gi.map((i) => link(i, 'sl')).join('')}</div>`).join('');
  const menu = side ? `<button type="button" class="menu-btn" data-menu aria-label="Menu" aria-expanded="false">${ico('menu', 24)}</button>` : '';
  const top = `<header class="appbar">${menu}${brand}${side ? '' : `<nav class="topnav">${items.map((i) => link(i, 'nl')).join('')}</nav>`}${user}</header>`;
  const sidebar = side ? `<aside class="sidenav">${brand}<nav>${sideNav}</nav>${user}</aside><div class="nav-scrim" data-menu></div>` : '';
  const tabbar = !side && items.length > 1 ? `<nav class="tabbar${items.some((i) => i.icon) ? '' : ' txt'}">${items.map((i) => link(i, 'tb-i')).join('')}</nav>` : '';
  return `<div class="shell ${side ? 'side' : 'top'}">${sidebar}<div class="shell-m">${top}${content}${tabbar}</div></div>`;
}

/* screen order (app nav first, then the rest) for the index and the previous / next links */
let ORDER = [];
function pager(id) {
  const i = ORDER.indexOf(id);
  if (i < 0 || ORDER.length < 2) return '';
  const a = (j, icon, l) => (j >= 0 && j < ORDER.length ? `<a href="${ORDER[j]}.html" aria-label="${l}: ${esc(ORDER[j])}" title="${l}">${ico(icon, 16)}</a>` : `<span aria-hidden="true">${ico(icon, 16)}</span>`);
  return `<span class="m-pg">${a(i - 1, 'chevron-left', 'Previous')}<span class="num">${i + 1}/${ORDER.length}</span>${a(i + 1, 'chevron-right', 'Next')}</span>`;
}

/* index.html: every screen as a live thumbnail, its states and requirement ids; links to the density compare page */
function renderIndex(list, app) {
  const stateCount = list.reduce((a, s) => a + Math.max(1, Object.keys(s.states || {}).length), 0);
  const cards = list.map((s) => {
    const keys = Object.keys(s.states || {});
    const states = keys.length > 1 ? `<div class="ix-states">${keys.map((k) => `<a href="${s.id}.html?state=${encodeURIComponent(k)}">${esc(s.states[k].label || k)}</a>`).join('')}</div>` : '';
    const tags = (s.serves || []).map((x) => `<span class="tag">${esc(x)}</span>`).join('');
    return `<article class="ix-card"><a class="ix-thumb" href="${s.id}.html" tabindex="-1" aria-hidden="true"><iframe src="${s.id}.html?embed=1" loading="lazy" scrolling="no" tabindex="-1" title="${esc(s.title)}"></iframe></a><div class="ix-b"><h2><a href="${s.id}.html">${esc(s.title)}</a></h2><div class="ix-m"><span class="mid">${esc(s.id)}</span>${tags}</div>${states}</div></article>`;
  }).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(app.name || 'Mockups')} · Screens</title><style>${CSS}</style></head>
<body data-theme="${THEME}" data-density="${DEFAULT_DENSITY}">
<main class="ix"><header class="ix-h"><div><div class="brand"><span class="logo"></span><span>${esc(app.name || 'App')}</span></div><h1>Screens</h1><p><span class="num">${list.length}</span> screens · <span class="num">${stateCount}</span> states</p></div><a class="btn btn-secondary" href="compare.html">Compare densities</a></header>
<div class="ix-grid">${cards}</div></main>
<script>(()=>{const f=()=>document.querySelectorAll('.ix-thumb').forEach(t=>t.style.setProperty('--s',t.clientWidth/1200));addEventListener('resize',f);f()})();</script>
</body></html>`;
}

function renderScreen(sc, app) {
  const p = sc.id;
  const density = DENSITIES.includes(sc.density) ? sc.density : DEFAULT_DENSITY;
  if (sc.density && !DENSITIES.includes(sc.density)) err(`${p}: density "${sc.density}" is not one of ${DENSITIES.join(', ')}`);
  const states = sc.states && Object.keys(sc.states).length ? sc.states : { default: { label: 'Default' } };
  const keys = Object.keys(states);
  const def = sc.default && states[sc.default] ? sc.default : keys[0];
  if (sc.default && !states[sc.default]) err(`${p}: "default" state "${sc.default}" does not exist`);
  if (!sc.serves?.length && sc.id !== '_kit') warn(`${p}: "serves" is empty (list the FR ids this screen covers)`);
  const bare = sc.shell === 'none';
  const hid = (k) => (k === def ? '' : ' hidden');
  const main = keys.map((k) => {
    const s = states[k];
    const body = s.body ?? sc.body;
    if (body == null) warn(`${p}.states.${k}: no body (state or screen level)`);
    return `<section class="state" data-state="${esc(k)}"${hid(k)}>${R(body || [], `${p}.states.${k}.body`)}</section>`;
  }).join('');
  const overlays = keys.filter((k) => states[k].overlay).map((k) => `<div class="ov" data-state="${esc(k)}"${hid(k)}>${R(states[k].overlay, `${p}.states.${k}.overlay`)}</div>`).join('');
  const tags = [...(sc.serves || []).map((x) => `<span class="tag">${esc(x)}</span>`), ...(sc.edge || []).map((x) => `<span class="tag ec">${esc(x)}</span>`)].join('');
  const stateBtns = keys.length > 1 ? `<div class="fab-g" role="group" aria-label="State">${keys.map((k) => `<button type="button" data-s="${esc(k)}" aria-pressed="${k === def}">${esc(states[k].label || k)}</button>`).join('')}</div><span class="fab-sep"></span>` : '';
  const viewBtns = `<div class="fab-g" role="group" aria-label="View">${[['mobile', 'phone', 'Mobile'], ['tablet', 'tablet', 'Tablet'], ['desktop', 'monitor', 'Desktop']].map(([k, icon, l]) => `<button type="button" class="fab-i" data-v="${k}" aria-pressed="${k === 'desktop'}" aria-label="${l}" title="${l}">${ico(icon, 16)}</button>`).join('')}</div>`;
  const content = `<main class="content${bare && sc.layout !== 'wide' ? ' center' : ''}">${main}</main>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(sc.title)} · ${esc(app.name || 'Wireframe')}</title><style>${CSS}</style></head>
<body data-vp="desktop" data-density="${density}" data-theme="${THEME}">
<div class="page">
<div class="meta"><a class="m-back" href="index.html">${ico('chevron-left', 16)}All screens</a><span class="mid">${esc(sc.id)}</span><h1>${esc(sc.title)}</h1><div class="tags">${tags}</div>${pager(sc.id)}</div>
<div class="stage"><div class="frame">${bare ? content : shell(app, sc, p, content)}${overlays}</div></div>
</div>
<div class="fab" data-corner="br"><div class="fab-strip" id="fab-strip">${stateBtns}${viewBtns}</div><button type="button" class="fab-btn" aria-label="Preview controls" aria-expanded="false" aria-controls="fab-strip">${ico('sliders', 24)}</button></div>
<script>${CLIENT_JS}</script>
</body></html>`;
}

const CLIENT_JS = `(()=>{const $=(s)=>[...document.querySelectorAll(s)],q=new URLSearchParams(location.search),b=document.body,DS=['dense','standard','roomy'];
const report=()=>{if(window.parent===window)return;const f=document.querySelector('.frame');if(f)parent.postMessage({wfh:Math.round(f.offsetHeight)},'*')};
const sync=()=>{if(b.classList.contains('embed'))return;const u=new URLSearchParams();const s=$('[data-s][aria-pressed="true"]')[0];if(s)u.set('state',s.dataset.s);u.set('view',b.dataset.vp);u.set('density',b.dataset.density);u.set('look',b.dataset.theme);history.replaceState(null,'','?'+u)};
const press=(sel,val,attr)=>$(sel).forEach(x=>x.setAttribute('aria-pressed',String(x.dataset[attr]===val)));
const setState=(k)=>{$('[data-state]').forEach(e=>e.hidden=e.dataset.state!==k);press('[data-s]',k,'s');$('.dd .menu').forEach(m=>m.hidden=true);report()};
const setView=(v)=>{b.dataset.vp=v;press('[data-v]',v,'v');report()};
const setTheme=(t)=>{if(!['polished','wire'].includes(t))return;b.dataset.theme=t;report()};
const setDensity=(d)=>{if(!DS.includes(d))return;b.dataset.density=d;press('[data-d]',d,'d');report()};
document.addEventListener('click',e=>{const mb=e.target.closest('[data-menu]');if(mb){const sh=document.querySelector('.shell'),o=!sh.classList.contains('menu-open');sh.classList.toggle('menu-open',o);$('.menu-btn').forEach(x=>x.setAttribute('aria-expanded',String(o)));return}
 const t=e.target.closest('button,[data-dd]');
 if(t&&t.dataset.s){setState(t.dataset.s);sync();return}
 if(t&&t.dataset.v){setView(t.dataset.v);sync();return}
 const d=e.target.closest('[data-dd]');$('.dd .menu').forEach(m=>{if(d&&m.previousElementSibling===d)m.hidden=!m.hidden;else m.hidden=true});});
/* preview controls: tap the circle to open the strip; drag it to any corner (it snaps and remembers) */
const fab=document.querySelector('.fab'),fb=fab&&fab.querySelector('.fab-btn');
if(fab){try{const c=localStorage.getItem('cs-fab');if(/^[tb][lr]$/.test(c||''))fab.dataset.corner=c}catch(e){}
 const open=(o)=>{fab.classList.toggle('open',o);fb.setAttribute('aria-expanded',String(o))};
 let st=null;
 fb.addEventListener('pointerdown',e=>{st={x:e.clientX,y:e.clientY,moved:false};try{fb.setPointerCapture(e.pointerId)}catch(_){}});
 fb.addEventListener('pointermove',e=>{if(!st)return;const dx=e.clientX-st.x,dy=e.clientY-st.y;if(!st.moved&&Math.hypot(dx,dy)<6)return;st.moved=true;fab.classList.add('drag');fab.style.transform='translate('+dx+'px,'+dy+'px)'});
 fb.addEventListener('pointerup',e=>{if(!st)return;const m=st.moved;st=null;if(!m){open(!fab.classList.contains('open'));return}
  const a=fab.getBoundingClientRect();const c=(e.clientY<innerHeight/2?'t':'b')+(e.clientX<innerWidth/2?'l':'r');
  fab.classList.remove('drag');fab.style.transform='';fab.dataset.corner=c;try{localStorage.setItem('cs-fab',c)}catch(_){}
  const z=fab.getBoundingClientRect();fab.style.transition='none';fab.style.transform='translate('+(a.left-z.left)+'px,'+(a.top-z.top)+'px)';fab.offsetWidth;fab.style.transition='';fab.style.transform=''});
 fb.addEventListener('pointercancel',()=>{st=null;fab.classList.remove('drag');fab.style.transform=''});
 document.addEventListener('keydown',e=>{if(e.key==='Escape')open(false)})}
addEventListener('message',e=>{const d=e.data;if(!d||!d.wf)return;if(d.embed)b.classList.add('embed');if(d.view)setView(d.view);if(d.density)setDensity(d.density);if(d.theme)setTheme(d.theme);if(d.state&&$('[data-state="'+d.state+'"]').length)setState(d.state);report()});
if(q.get('embed'))b.classList.add('embed');const s=q.get('state');if(s&&$('[data-state="'+s+'"]').length)setState(s);if(['mobile','tablet','desktop'].includes(q.get('view')))setView(q.get('view'));setDensity(q.get('density'));if(q.get('look'))setTheme(q.get('look'));
})();`;



/* ---------- design lint: objective layout rules, so the AI fixes them before a human sees them ---------- */
const FIELD = new Set(['input', 'select', 'textarea']);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
const wordCount = (s) => String(s || '').trim().split(/s+/).filter(Boolean).length;
const kidsOf = (n) => [...(n.children || []), ...(n.side || []), ...(n.main || []), ...(n.actions || []), ...(n.footer || []), ...(n.items || []).flatMap((i) => i.children || []), ...(n.rows && n.type === 'status-grid' ? n.rows.map((r) => r.meta).filter(Boolean) : [])];
function walk(n, f, ctx = {}) {
  if (Array.isArray(n)) return n.forEach((x) => walk(x, f, ctx));
  if (!n || typeof n !== 'object' || !n.type) return;
  f(n, ctx);
  let c = ctx;
  if (n.type === 'card') c = { ...ctx, card: n };
  if (n.type === 'grid') c = { ...ctx, gridCols: typeof n.cols === 'number' ? n.cols : n.cols?.desktop ?? 3 };
  kidsOf(n).forEach((x) => walk(x, f, c));
}
function est(n) {
  if (Array.isArray(n)) return n.reduce((a, x) => a + est(x) + 16, 0);
  if (!n || typeof n !== 'object') return 0;
  switch (n.type) {
    case 'heading': return 40 + (n.sub ? 22 : 0);
    case 'card': return (n.title ? 44 : 0) + (n.description ? 20 : 0) + 30 + est(n.children || []) + (n.footer ? 52 : 0);
    case 'stack': return est(n.children || []);
    case 'row': return Math.max(36, ...(n.children || []).map(est));
    case 'grid': {
      const cols = typeof n.cols === 'number' ? n.cols : n.cols?.desktop ?? 3;
      const k = n.children || [];
      let t = 0;
      for (let i = 0; i < k.length; i += cols) t += Math.max(0, ...k.slice(i, i + cols).map(est)) + 16;
      return t;
    }
    case 'status-grid': return 24 + (n.rows || []).length * 52 + (n.legend ? 28 : 0);
    case 'table': return (n.toolbar ? 60 : 0) + 42 + (n.rows || []).length * 56 + (n.footer ? 40 : 0);
    case 'stat': return 78;
    case 'input': case 'select': return 68;
    case 'textarea': return 120;
    case 'checkbox': case 'radio': case 'toggle': return n.emphasis ? 44 : 26;
    case 'button': return 40;
    case 'alert': return 66;
    case 'empty': return 190;
    case 'tabs': return 44;
    case 'accordion': return (n.items || []).length * 52;
    case 'skeleton': return 80;
    case 'split': return Math.max(est(n.side || []), est(n.main || []));
    case 'matrix': return 70 + (n.rows || []).length * 46 + (n.legend ? 30 : 0);
    case 'timegrid': return 60 + ((n.end ?? 24) - (n.start ?? 0)) * (n.rowHeight || 44);
    case 'board': return 120 + Math.max(0, ...(n.columns || []).map((c) => (c.cards || []).length)) * 96;
    case 'month': return 80 + Math.ceil(((n.first ?? 0) + (n.days || 30)) / 7) * 104;
    case 'chart': return (n.height || 220) + 50;
    case 'list': return (n.items || []).length * 56;
    case 'html': return 200;
    case 'kpis': return 96;
    case 'meter': return 34;
    case 'slider': return 70;
    case 'choices': return 110;
    case 'chips': return 70;
    case 'media': return 260;
    default: return 26;
  }
}
/* the kit's visual standards (guide.md "Standards"): grid sizes, no emoji, no decorative badges, digits not words, no box in a box */
const EMOJI = /(?![©®™↔-↙★☆])\p{Extended_Pictographic}/u;
const NUM_WORD = /\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred)\b(?!-)/i;
const FAKE_BADGE = /^(new|beta|live|hot|trending)!?$/i;
const SIZE_KEYS = new Set(['width', 'height', 'sideWidth', 'metaWidth']);
const GRID_PX = new Set([0, 1, 2, 4, 8, 16, 32, 48]);
function lintStandards(n, ctx, where) {
  const at = `${where}: lint: ${n.type}`;
  for (const [key, v] of Object.entries(n)) {
    if (key === 'html' || key === 'type') continue;
    const strs = typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
    for (const s of strs) {
      if (EMOJI.test(s)) err(`${at}.${key} "${s}" has an emoji; use an icon name instead`);
      if (s.includes('...')) warn(`${at}.${key} "${s}" uses "..."; write the ellipsis character …`);
    }
    if (SIZE_KEYS.has(key) && typeof v === 'string') {
      const m = /^(\d+(?:\.\d+)?)px$/.exec(v.trim());
      if (m && +m[1] % 8) err(`${at}.${key} "${v}" is off the 8px grid; use ${Math.round(+m[1] / 8) * 8}px`);
    }
    if ((key === 'height' || key === 'rowHeight') && typeof v === 'number' && v % 8) warn(`${at}.${key} ${v} is off the 8px grid; it renders as ${Math.round(v / 8) * 8}`);
  }
  for (const key of ['text', 'label', 'title', 'value']) if (typeof n[key] === 'string' && NUM_WORD.test(n[key])) warn(`${at}.${key} "${n[key]}" spells a number; write digits (3 days, not three days)`);
  if (n.type === 'badge' && FAKE_BADGE.test(String(n.label || '').trim())) warn(`${at} "${n.label}" is decoration; keep a badge only for a real status the user acts on`);
  if (n.type === 'card' && ctx.card) warn(`${at} "${n.title || ''}" sits inside card "${ctx.card.title || ''}"; one box is enough: group with space or a SectionTitle`);
  if (n.type === 'html') {
    const h = String(n.html || '');
    if (EMOJI.test(h)) err(`${at} has an emoji; use the kit's icons or plain text`);
    if (/#0{3}\b|#0{6}\b|:\s*black\b|rgb\(\s*0\s*,\s*0\s*,\s*0\s*\)/i.test(h)) warn(`${at} uses black; use var(--ink) for text and var(--accent) for emphasis`);
    if (/gradient\(/i.test(h)) warn(`${at} uses a gradient; use a flat token colour`);
    const off = [...h.matchAll(/(?:margin|padding|gap|width|height|top|left|right|bottom|radius)[^;"']*?(\d+(?:\.\d+)?)px/gi)].map((m) => +m[1]).filter((x) => !GRID_PX.has(x) && x % 8);
    if (off.length) warn(`${at} has off-grid sizes (${[...new Set(off)].join(', ')}px); spacing is 4/8/16/32/48 and sizes divide by 8`);
  }
}
/* the same fact said twice, and grids that should use the kit's heat or edit modes */
function lintSaidTwice(n, where) {
  const at = `${where}: lint: ${n.type}`;
  if (n.type === 'card' && n.title) {
    const first = (n.children || [])[0];
    const inner = first && (first.type === 'heading' || first.type === 'section-title' ? first.text : ['list', 'table', 'chart', 'month'].includes(first.type) ? first.title : null);
    if (inner) warn(`${at} "${n.title}" opens with a ${first.type} titled "${inner}"; the card title already names it, drop one`);
  }
  if (n.type === 'board') for (const c of n.columns || []) for (const k of c.cards || []) {
    if (k.badge && norm(k.badge) === norm(c.title)) warn(`${at}: card "${k.title}" has badge "${k.badge}", the same as its column; drop the badge`);
  }
  if (n.type === 'matrix') {
    const cells = (n.rows || []).flatMap((r) => (r.cells || []).filter((v) => typeof v === 'string' && v !== ''));
    const nums = cells.map((v) => /^[#*]?(\d+(?:\.\d+)?)(h)?$/.exec(v)).filter(Boolean);
    if ((n.cols || []).length > 14 && !n.heat && !n.edit && nums.length > cells.length / 2) warn(`${at} has ${(n.cols || []).length} columns of numbers; set heat (the value of a full cell, e.g. 8) to draw it as a heatmap`);
    if (nums.some((m) => m[2]) && nums.some((m) => !m[2])) warn(`${at} mixes "8" and "8h" in its cells; write every number the same way`);
  }
}
function lintScreen(sc) {
  if (sc.id === '_kit') return;
  const states = sc.states || {};
  const firstKey = sc.default || Object.keys(states)[0];
  const bodies = new Map();
  if (sc.body) bodies.set('screen', sc.body);
  for (const [k, s] of Object.entries(states)) if (s.body) bodies.set(k, s.body);
  const bare = sc.shell === 'none';
  for (const [k, body] of bodies) {
    const where = `${sc.id}.${k}`;
    let primaries = 0;
    const values = [];
    walk(body, (n, ctx) => {
      if (n.type === 'button' && n.variant === 'primary') primaries++;
      if (n.type === 'button' && n.full && ctx.card && !bare) err(`${where}: lint: full-width button inside card "${ctx.card.title || ''}"; put the action in the card's "actions" or drop "full"`);
      if (FIELD.has(n.type) && ctx.card && norm(n.label) && norm(n.label) === norm(ctx.card.title)) err(`${where}: lint: field label "${n.label}" repeats its card title; use a shorter label`);
      if (n.type === 'status-grid' && ctx.gridCols > 1) err(`${where}: lint: status-grid inside a multi-column grid is too narrow; use one full-width card per series`);
      if (n.type === 'card') {
        if (n.description && (norm(n.description) === norm(n.title) || wordCount(n.description) > 6)) warn(`${where}: lint: card "${n.title}" description should be at most 6 words and not repeat the title`);
        if (!bare) {
          const fields = [];
          const types = new Set();
          walk(n.children || [], (m) => { types.add(m.type); if (FIELD.has(m.type)) fields.push(m); });
          const plain = !["status-grid", "table", "accordion", "grid", "card", "tabs", "empty", "person", "stat"].some((t) => types.has(t));
          if (plain && fields.length === 1 && !fields[0].width) err(`${where}: lint: card "${n.title || ''}" has a single field; set "width" on it (for example "320px")`);
        }
      }
      if (n.type === 'heading' && n.sub && wordCount(n.sub) > 10) warn(`${where}: lint: heading subtitle is ${wordCount(n.sub)} words; keep it to one short line (rules go in notes)`);
      if (n.type === 'heading' && n.sub) values.push({ sub: n.sub });
      if ((n.type === 'select' || n.type === 'input') && n.value) values.push({ value: n.value });
      lintSaidTwice(n, where);
      lintStandards(n, ctx, where);
    });
    for (const s of values.filter((x) => x.sub)) if (values.some((x) => x.value && norm(x.value) === norm(s.sub))) warn(`${where}: lint: heading subtitle "${s.sub}" repeats a filter's value; drop the subtitle`);
    if (primaries > 1) warn(`${where}: lint: ${primaries} primary buttons; keep one primary per screen, the rest secondary`);
    if ((k === 'screen' || k === firstKey) && est(body) > 1500) warn(`${where}: lint: page is about ${est(body)}px tall; compact it or move detail into tabs or an accordion`);
  }
}

/* ---------- main ---------- */
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    err(`${f}: ${e.message}`);
    return null;
  }
};

const appFile = typeof APP_PATH === 'string' ? APP_PATH : path.join(specsDir, 'app.json');
const app = fs.existsSync(appFile) ? readJson(appFile) || {} : { name: 'App' };
const screensDir = path.join(specsDir, 'screens');
const files = fs.existsSync(screensDir) ? fs.readdirSync(screensDir).filter((f) => f.endsWith('.json')).sort() : [];
if (!files.length) err(`no screen specs found in ${screensDir}`);
const screens = files.map((f) => ({ f, sc: readJson(path.join(screensDir, f)) })).filter((x) => x.sc);
SCREEN_IDS = new Set(screens.map((x) => x.sc.id));
for (const { f, sc } of screens) {
  if (!/^SCR-[a-z0-9]+(-[a-z0-9]+)*$/.test(sc.id || '')) err(`${f}: id "${sc.id}" must look like SCR-kebab-name`);
  if (!sc.title) err(`${f}: missing "title"`);
}
const dupes = screens.map((x) => x.sc.id).filter((id, i, a) => a.indexOf(id) !== i);
dupes.forEach((d) => err(`duplicate screen id ${d}`));

for (const { sc } of screens) lintScreen(sc);
if ((app.nav || []).length > 5 && !app.nav.some((i) => i.group)) warn(`app: lint: ${app.nav.length} nav items in one flat list; give each Nav a group ("My work", "Team") so the sidebar has sections`);
fs.mkdirSync(outDir, { recursive: true });
const written = new Set();
const write = (name, html) => {
  fs.writeFileSync(path.join(outDir, name), html);
  written.add(name);
};
ORDER = [...new Set([...(app.nav || []).map((i) => i.screen).filter((id) => SCREEN_IDS.has(id)), ...screens.map((x) => x.sc.id)])];
for (const { sc } of screens) write(`${sc.id}.html`, renderScreen(sc, app));
write('index.html', renderIndex(ORDER.map((id) => screens.find((x) => x.sc.id === id).sc), app));

// component gallery, rendered with link validation off
const gallery = readJson(path.join(here, '../../assets/wireframe/gallery.json'));
if (gallery && !NO_KIT) {
  const saved = SCREEN_IDS;
  SCREEN_IDS = null;
  write('_kit.html', renderScreen(gallery, { name: 'Wireframe kit' }));
  SCREEN_IDS = saved;
}

// remove stale generated pages so the file set always equals the specs
for (const f of fs.readdirSync(outDir)) {
  if (written.has(f)) continue;
  if (/^(SCR-[a-z0-9-]+|_kit)\.html$/.test(f)) fs.unlinkSync(path.join(outDir, f));
}

const stateCount = screens.reduce((a, x) => a + Math.max(1, Object.keys(x.sc.states || {}).length), 0);
warnings.forEach((w) => console.log(`warn  ${w}`));
errors.forEach((e) => console.log(`ERROR ${e}`));
console.log(`render: ${screens.length} screens, ${stateCount} states -> ${outDir}/ | ${errors.length} errors, ${warnings.length} warnings`);
process.exit(errors.length ? 1 : 0);
