// Kit test: run with `node skills/clearspec/build/test.mjs` (no npm install needed; it uses the shipped bundle).
// Compiles test/kit (every component) and the three examples through scripts/mockup/oui.mjs and renders them.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const skill = path.join(here, '..');
const oui = path.join(skill, 'scripts/mockup/oui.mjs');
const { compile } = await import(pathToFileURL(oui).href);

const copy = (from) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oui-'));
  fs.cpSync(path.join(from, 'src'), path.join(dir, 'src'), { recursive: true });
  return dir;
};

// 1. every component parses and converts
const kit = compile(path.join(here, 'test/kit'));
assert.deepEqual(kit.errors, [], kit.errors.join('\n'));
const json = JSON.stringify(kit.screens);
const libSrc = fs.readFileSync(path.join(here, 'lib.mjs'), 'utf8');
const names = [...libSrc.matchAll(/^C\('([A-Za-z]+)'/gm)].map((m) => m[1]);
const used = fs.readFileSync(path.join(here, 'test/kit/src/SCR-kit.oui'), 'utf8') + fs.readFileSync(path.join(here, 'test/kit/src/app.oui'), 'utf8');
for (const n of names) assert.ok(new RegExp(`\\b${n}\\(`).test(used), `test/kit does not use ${n}`);
assert.ok(json.includes('"type":"matrix"') && json.includes('"type":"timegrid"') && json.includes('"type":"board"'));
assert.equal(kit.app.nav.length, 2);
assert.deepEqual(Object.keys(kit.screens.find((s) => s.id === 'SCR-kit').states), ['default', 'dialog', 'toast']);

// 2. errors are reported, not thrown
const bad = fs.mkdtempSync(path.join(os.tmpdir(), 'oui-bad-'));
fs.mkdirSync(path.join(bad, 'src'));
fs.writeFileSync(path.join(bad, 'src/SCR-bad.oui'), 'root = Screen("Bad", [Text(), Nope("x"), missing])\nunused = Text("u")\n');
const b = compile(bad);
for (const want of ['missing required', 'Nope', 'missing', 'unused']) assert.ok(b.errors.some((e) => e.includes(want)), `no error mentioning ${want}:\n${b.errors.join('\n')}`);

// 3. full render: kit + examples, 0 errors, html written, scripts stripped from Html()
for (const src of [path.join(here, 'test/kit'), path.join(skill, 'assets/mockup/examples')]) {
  const dir = copy(src);
  const r = spawnSync(process.execPath, [oui, dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(/0 errors/.test(r.stdout), r.stdout);
  const index = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
  for (const f of fs.readdirSync(dir).filter((x) => /^SCR-.*\.html$/.test(x))) assert.ok(index.includes(`href="${f}"`), `index.html does not link ${f}`);
  assert.ok(fs.existsSync(path.join(dir, 'compare.html')), 'no compare page');
  if (src.endsWith('kit')) {
    const html = fs.readFileSync(path.join(dir, 'SCR-kit.html'), 'utf8');
    const raw = html.slice(html.indexOf('class="htm"'), html.indexOf('class="htm"') + 200);
    assert.ok(!/<script|onclick|javascript:/.test(raw), `Html() not cleaned: ${raw}`);
  }
}
// 4. more than 5 nav items draw a sidebar (and a drawer on mobile); up to 5 draw a top bar and a mobile tab bar
{
  const dir = copy(path.join(here, 'test/kit'));
  const navs = ['A', 'B', 'C', 'D', 'E', 'F'].map((l, i) => `Nav("${l}", "${i % 2 ? 'SCR-bare' : 'SCR-kit'}", "home", "${i < 3 ? 'Mine' : 'Team'}")`).join(', ');
  fs.writeFileSync(path.join(dir, 'src/app.oui'), `root = App("Six", [${navs}], "Sam Lee")
`);
  const r = spawnSync(process.execPath, [oui, dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const html = fs.readFileSync(path.join(dir, 'SCR-kit.html'), 'utf8');
  assert.ok(html.includes('class="shell side"') && html.includes('class="sidenav"') && html.includes('data-menu'), 'no sidebar for 6 nav items');
  assert.ok((html.match(/class="sg-t"/g) || []).length === 2 && html.includes('>Team<'), 'nav groups are not drawn');
}
console.log(`mockup kit: ok (${names.length} components, errors reported, kit + examples render)`);
