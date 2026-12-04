// Bundled into scripts/mockup/oui.mjs. Turns OpenUI Lang mockups into screen-spec JSON, then renders them.
// Usage: node oui.mjs <mockupsDir> [--no-render]
//   <mockupsDir>/src/app.oui        root = App(...)         (optional)
//   <mockupsDir>/src/SCR-*.oui      root = Screen(...)      one file per screen; the file name is the screen id
// Writes <mockupsDir>/specs/{app.json,screens/*.json}, then runs ../wireframe/compare.mjs <mockupsDir> --flat,
// which writes <mockupsDir>/SCR-*.html, the screen list index.html and the density compare page compare.html.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createParser } from '@openuidev/lang-core';
import { library, toJson } from './lib.mjs';

delete process.env.OPENUI_RUNTIME_TELEMETRY_ENABLED; // lang-core telemetry is opt-in; keep it off

export function compile(dir) {
  const src = path.join(dir, 'src');
  const errors = [];
  const schema = library.toJSONSchema();
  const parse = (file, rootType) => {
    const text = fs.readFileSync(file, 'utf8');
    const r = createParser(schema, rootType).parse(text);
    const name = path.basename(file);
    for (const e of r.meta.errors || []) errors.push(`${name}: ${e.statementId ? `${e.statementId}: ` : ''}${e.message}`);
    for (const u of r.meta.unresolved || []) errors.push(`${name}: "${u}" is used but never defined`);
    for (const o of r.meta.orphaned || []) errors.push(`${name}: "${o}" is defined but not used (typo, or missing from a list?)`);
    if (r.meta.incomplete) errors.push(`${name}: incomplete input (unclosed bracket or string?)`);
    if (!r.root) errors.push(`${name}: no "root = ${rootType}(...)" statement`);
    else if (r.root.typeName !== rootType) errors.push(`${name}: root must be ${rootType}(...), found ${r.root.typeName}`);
    const errs = [];
    const json = r.root ? toJson(r.root, errs, name) : null;
    errs.forEach((e) => errors.push(e));
    return json;
  };

  let app = null;
  const appFile = path.join(src, 'app.oui');
  if (fs.existsSync(appFile)) {
    const a = parse(appFile, 'App');
    if (a) app = { name: a.name, ...(a.user ? { user: { name: a.user, sub: a.userSub } } : {}), nav: (a.nav || []).filter(Boolean).map((x) => ({ label: x.label, screen: x.screen, ...(x.icon ? { icon: x.icon } : {}), ...(x.group ? { group: x.group } : {}) })) };
  }
  const files = fs.existsSync(src) ? fs.readdirSync(src).filter((f) => /^SCR-.*\.oui$/.test(f)).sort() : [];
  if (!files.length) errors.push(`no screens: put SCR-<name>.oui files in ${src}`);
  const screens = [];
  for (const f of files) {
    const s = parse(path.join(src, f), 'Screen');
    if (!s) continue;
    const id = f.replace(/\.oui$/, '');
    const sc = { id, title: s.title, serves: s.serves || [], edge: s.edge, notes: s.notes, shell: s.shell, layout: s.layout, activeNav: s.activeNav, body: s.body };
    if (s.states?.length) {
      sc.states = { default: { label: 'Default' } };
      for (const st of s.states.filter(Boolean)) {
        if (!st.key || st.key === 'default') { errors.push(`${f}: State needs a key other than "default"`); continue; }
        sc.states[st.key] = Object.fromEntries(Object.entries({ label: st.label, body: st.body ?? undefined, overlay: st.overlay, notes: st.notes }).filter(([, v]) => v != null));
      }
    }
    screens.push(JSON.parse(JSON.stringify(sc)));
  }
  return { app, screens, errors };
}

function main() {
  const argv = process.argv.slice(2);
  const dir = argv.find((a) => !a.startsWith('--'));
  if (!dir) {
    console.error('usage: node oui.mjs <mockupsDir> [--no-render]');
    process.exit(2);
  }
  const { app, screens, errors } = compile(dir);
  const specs = path.join(dir, 'specs');
  fs.mkdirSync(path.join(specs, 'screens'), { recursive: true });
  if (app) fs.writeFileSync(path.join(specs, 'app.json'), JSON.stringify(app, null, 1));
  const keep = new Set();
  for (const sc of screens) {
    fs.writeFileSync(path.join(specs, 'screens', `${sc.id}.json`), JSON.stringify(sc, null, 1));
    keep.add(`${sc.id}.json`);
  }
  for (const f of fs.readdirSync(path.join(specs, 'screens'))) if (!keep.has(f)) fs.unlinkSync(path.join(specs, 'screens', f));
  errors.forEach((e) => console.log(`ERROR ${e}`));
  console.log(`oui: ${screens.length} screens parsed | ${errors.length} errors`);
  if (argv.includes('--no-render')) process.exit(errors.length ? 1 : 0);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const r = spawnSync(process.execPath, [path.join(here, '../wireframe/compare.mjs'), dir, '--flat'], { stdio: 'inherit' });
  process.exit(errors.length || r.status ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
