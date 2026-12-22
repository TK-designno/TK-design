const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const { createPageEdits, catalog, checkValue, PAGES } = require('../server/page-edits');
const services = require('../js/service-content');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'translations.js'), 'utf8');
const translations = Function('return (' + source.match(/=\s*([\s\S]*?)\s*;\s*$/)[1] + ')')();
const IMG = 'https://hub.tk-design.no/api/public/blog-image/img_' + 'a'.repeat(32);

function fakeDb(initial) {
  const store = { doc: initial, fail: false };
  const ref = { get: async () => { if (store.fail) throw new Error('nede'); return { data: () => store.doc }; } };
  return { store, collection: () => ({ doc: () => ref }), runTransaction: fn => fn({ get: r => r.get(), set: (_, d) => { store.doc = d; } }) };
}
const make = (db, extra = {}) => createPageEdits({ root, readTranslations: () => translations, services, readSeo: async () => () => ({ title: 'T', description: 'D' }), getDb: () => db, log() {}, ...extra });

test('every page lists its texts, pictures and Google fields with the original value', () => {
  const { pages, fields } = catalog({ root, translations, services });
  assert.equal(pages.length, PAGES.length);
  for (const p of pages) assert.ok(p.keys.length > 20, p.path);
  assert.equal(fields['t:no:hero.title_2'].value, translations.no.hero.title_2);
  assert.equal(fields['t:en:hero.title_2'].value, translations.en.hero.title_2);
  assert.equal(fields['i:home.hero:src'].value, '/img/banner/hero-light-waves.jpg');
  assert.ok(fields['i:project.kudos:src'].pages.length >= 2);
  assert.equal(fields['s:no:seo.title'].value, services.no.seo.title);
  assert.deepEqual(fields['s:no:seo.title'].pages, ['/seo']);
  assert.ok(pages[0].sections.some(s => s.id === 'pricing' && s.label === 'Priser'));
});

test('a text keeps only the HTML the original has', () => {
  const orange = { type: 'text', value: 'Fra <span class="hero-title-highlight">idé</span>' };
  assert.equal(checkValue(orange, ' Til <span class="hero-title-highlight">mål</span> '), 'Til <span class="hero-title-highlight">mål</span>');
  for (const bad of ['<script>x</script>', '<span onclick="x">a</span>', '<img src=x onerror=y>', 'a < b', '']) assert.throws(() => checkValue(orange, bad), { status: 400 }, bad);
  const phone = { type: 'text', value: '<a href="tel:+4793094615">930 94 615</a>' };
  assert.ok(checkValue(phone, '<a href="tel:+4711111111">111 11 111</a>'));
  assert.throws(() => checkValue(phone, '<a href="javascript:alert(1)">x</a>'), { status: 400 });
  assert.throws(() => checkValue({ type: 'text', plain: true, value: 'x' }, '<strong>x</strong>'), { status: 400 });
  assert.ok(checkValue({ type: 'src' }, IMG));
  for (const bad of ['https://evil.no/x.png', '/img/../server.js', 'javascript:x', '/img/../x.png']) assert.throws(() => checkValue({ type: 'src' }, bad), { status: 400 }, bad);
});

test('saving replaces the published edits, refuses an old revision and unknown fields', async () => {
  const db = fakeDb(); const edits = make(db);
  const out = await edits.save({ revision: 0, values: { 't:no:hero.title_2': 'NY', 't:no:finnes.ikke': 'x' } });
  assert.equal(out.revision, 1); assert.deepEqual(out.ignored, ['t:no:finnes.ikke']);
  assert.deepEqual(db.store.doc.values, { 't:no:hero.title_2': 'NY' });
  await assert.rejects(edits.save({ revision: 0, values: {} }), { status: 409 });
  await assert.rejects(edits.save({ revision: 1, values: { 't:no:hero.title_2': '<b onclick=x>' } }), e => e.status === 400 && e.field === 't:no:hero.title_2');
  assert.equal((await edits.list()).values['t:no:hero.title_2'], 'NY');
  assert.equal(edits.translationsWith(translations, db.store.doc.values).no.hero.title_2, 'NY');
  assert.notEqual(translations.no.hero.title_2, 'NY');
});

test('if the store is down the last known edits stay', async () => {
  let t = 1e6; const db = fakeDb({ values: { 't:no:hero.title_2': 'NY' }, revision: 3 }); const edits = make(db, { clock: () => t });
  assert.equal((await edits.current()).revision, 3);
  db.store.fail = true; t += 60000;
  assert.equal((await edits.current()).values['t:no:hero.title_2'], 'NY');
});

test('pictures, hidden sections, a fresh translations.js and the Hub preview', () => {
  const edits = make(fakeDb());
  const html = '<html><head><link rel="preload" as="image" href="/img/a.jpg" fetchpriority="high"><script src="https://hub.tk-design.no/api/consent/x.js"></script></head><body><section data-hub-section="blog"></section><img data-hub-img="k" src="/img/a.jpg" alt="Gammel"><script src="translations.js?v=14"></script></body></html>';
  const state = { revision: 7, values: { 'i:k:src': IMG, 'i:k:alt': 'Ny "tekst"', 'h:index.html:blog': 'true', 'h:app.html:annet': 'true' } };
  const live = edits.apply(html, state, { file: 'index.html', edit: false, lang: 'no' });
  assert.match(live, new RegExp(`<img data-hub-img="k" src="${IMG}" alt="Ny &quot;tekst&quot;">`));
  assert.match(live, new RegExp(`as="image" href="${IMG}"`));
  assert.match(live, /\[data-hub-section="blog"\]\{display:none!important\}/);
  assert.doesNotMatch(live, /annet|site-edit/);
  assert.match(live, /translations\.js\?v=14-7/);
  const edit = edits.apply(html, state, { file: 'index.html', edit: true, lang: 'en' });
  assert.match(edit, /site-edit\.js/); assert.match(edit, /__HUB_EDIT_LANG__="en"/);
  assert.doesNotMatch(edit, /api\/consent|display:none!important/);
  assert.equal(edits.apply(html, { revision: 0, values: {} }, { file: 'index.html', edit: false, lang: 'no' }), html);
});

test('the site itself: closed without the key, and the preview is not indexed', async () => {
  const app = require('../server');
  const server = app.listen(0); await new Promise(r => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(base + '/api/hub-pages')).status, 401);
    assert.equal((await fetch(base + '/api/hub-pages', { method: 'PUT', body: '{}' })).status, 401);
    const normal = await (await fetch(base + '/')).text();
    assert.doesNotMatch(normal, /site-edit\.js|__HUB_EDIT/);
    const preview = await fetch(base + '/?hub-edit=1&hub-lang=en');
    assert.equal(preview.headers.get('x-robots-tag'), 'noindex');
    const body = await preview.text();
    assert.match(body, /<html lang="en"/); assert.match(body, /site-edit\.js/);
    for (const p of PAGES) assert.equal((await fetch(base + p.path)).status, 200, p.path);
    assert.match(await (await fetch(base + '/js/service-content.js')).text(), /SERVICE_DETAILS_CONTENT/);
    assert.match(await (await fetch(base + '/ki-forordninger')).text(), /<title>KI-forordningen og norsk næringsliv \| TK-design<\/title>/);
  } finally { await new Promise(r => server.close(r)); }
});

test('texts written only in the HTML can be edited, and the product feed follows the prices', async () => {
  const { fields } = catalog({ root, translations, services });
  assert.equal(fields['c:home.price-1'].value, '7 000');
  assert.equal(fields['c:app.prosjektet-ditt-i-lomma'].value, 'Prosjektet ditt, <span class="hero-title-highlight">i lomma</span>');
  assert.ok(Object.keys(fields).filter(k => k.startsWith('c:app.')).length > 25);
  // The HTML is cut at the first closing tag, so a marked element must not hold another of its own kind.
  for (const f of new Set(PAGES.map(p => p.file))) {
    const html = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of html.matchAll(/<([a-z0-9]+)\b[^>]*data-hub-copy="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)) assert.ok(!new RegExp('<' + m[1] + '\\b').test(m[3]), f + ' ' + m[2]);
    const ids = [...html.matchAll(/data-hub-copy="([^"]+)"/g)].map(m => m[1]);
    assert.equal(new Set(ids).size, ids.length, f);
  }
  const edits = make(fakeDb({ revision: 3, values: { 'c:home.price-1': '8 000', 'c:app.hva-koster-den': 'Pris & vilkår' } }));
  await edits.list();
  const { values } = await edits.current();
  assert.match(edits.apply(fs.readFileSync(path.join(root, 'app.html'), 'utf8'), { values, revision: 3 }, { file: 'app.html' }), />Pris &amp; vilkår<\/summary>/);
  const { buildItems } = require('../server/chatgpt-products');
  const feed = JSON.stringify(buildItems(await edits.readable(fs.readFileSync(path.join(root, 'index.html'), 'utf8'))));
  assert.match(feed, /8000/); assert.doesNotMatch(feed, /"7000/);
});

test('every page that can be edited is part of the Vercel function', () => {
  const files = JSON.parse(fs.readFileSync(path.join(root, '../vercel.json'), 'utf8')).builds[0].config.includeFiles;
  for (const p of PAGES) assert.ok(files.includes('legacy_html/' + p.file), p.file);
});
