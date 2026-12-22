'use strict';

// Texts and pictures on the pages, edited in TK-design Hub («Nettsider»).
//
// The code keeps the original texts (translations.js, js/service-content.js and the HTML). Hub sends only what is
// changed, as one flat map, and the site puts it on top when a page is served:
//   t:<no|en>:<key>          a text in translations.js (data-i18n="<key>")
//   s:<no|en>:<service>.<p>  a text on a service page (js/service-content.js), e.g. s:no:seo.features.0.title
//   i:<key>:src | :alt       a picture marked data-hub-img="<key>"
//   g:<path>:title | :description   the title and description Google shows
//   h:<file>:<section>       'true' hides a section marked data-hub-section="<section>"
// If the store cannot be read, the last known edits (or the original texts) are shown; a page never fails because of this.
const fs = require('node:fs');
const path = require('node:path');
const { authorized } = require('../js/hub-blog');

const HUB = 'https://hub.tk-design.no';
const LANGS = ['no', 'en'];
const PAGES = [
  { path: '/', file: 'index.html', title: 'Forside' },
  { path: '/webdesign', file: 'service-details.html', title: 'Webdesign', service: 'web_dev' },
  { path: '/seo', file: 'service-details.html', title: 'SEO', service: 'seo' },
  { path: '/sosiale-medier', file: 'service-details.html', title: 'Sosiale medier', service: 'digital_marketing' },
  { path: '/support-og-vedlikehold', file: 'service-details.html', title: 'Support og vedlikehold', service: 'support' },
  { path: '/nettside-for-regnskapsbyra', file: 'service-details.html', title: 'Nettsider for regnskapsbyråer', service: 'regnskap' },
  { path: '/portefolje', file: 'portefolje.html', title: 'Portefølje' },
  { path: '/app', file: 'app.html', title: 'Kundeappen' },
  { path: '/contact', file: 'contact.html', title: 'Kontakt' },
  { path: '/blog', file: 'blog.html', title: 'Blogg' },
  { path: '/ki-forordninger', file: 'ki-forordninger.html', title: 'KI-forordningen' },
  { path: '/privacy', file: 'privacy.html', title: 'Personvern' },
  { path: '/accessibility', file: 'accessibility.html', title: 'Tilgjengelighet' },
];
// Service texts that are shown on the page, in the order they appear there.
const SERVICE_FIELDS = ['bannerTitle', 'summary', 'spotlightList.0', 'spotlightList.1', 'spotlightList.2', 'tag', 'title', 'lead', 'body', 'casesTitle',
  'features.0.title', 'features.0.desc', 'features.1.title', 'features.1.desc', 'features.2.title', 'features.2.desc', 'deliverablesTitle', 'priceTag'];
const MAX = { text: 5000, title: 120, description: 320, alt: 300, src: 500 };
const TTL = 15000, READ_TIMEOUT = 2500;
const fail = (status, message) => Object.assign(new Error(message), { status });

const at = (obj, dotted) => dotted.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
function put(obj, dotted, value) {
  const keys = dotted.split('.'), last = keys.pop();
  const target = keys.reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), obj);
  if (target && typeof target === 'object' && Object.prototype.hasOwnProperty.call(target, last)) target[last] = value;
}
const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '="([^"]*)"')); return m ? m[1] : ''; };
const decode = v => String(v).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const escapeAttr = v => String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const setAttr = (tag, name, value) => new RegExp('\\s' + name + '="').test(tag)
  ? tag.replace(new RegExp('(\\s' + name + '=")[^"]*(")'), (_, a, b) => a + escapeAttr(value) + b)
  : tag.replace(/\s*\/?>$/, end => ' ' + name + '="' + escapeAttr(value) + '"' + end);

/** Texts that are only written in the HTML (no translation): <tag data-hub-copy="id">…</tag>. The tag never holds another of its own kind. */
const COPY = /(<([a-z][a-z0-9]*)\b[^>]*\bdata-hub-copy="([\w.-]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi;
const copyText = html => html.replace(/&nbsp;/g, '\u00a0').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/[ \t\r\n]+/g, ' ').trim();
const copyHtml = value => value.replace(/&/g, '&amp;');

/** Every field that can be edited, per page, with the original value from the code. */
function catalog({ root, translations, services, seo = () => ({}) }) {
  const fields = {}, pages = [];
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(root, page.file), 'utf8');
    const keys = [], sections = [];
    const add = (key, field) => { if (!fields[key]) fields[key] = { ...field, pages: [] }; if (!fields[key].pages.includes(page.path)) fields[key].pages.push(page.path); if (!keys.includes(key)) keys.push(key); };
    // The menu and the footer are on every page: `pages` on the field tells Hub that a text is shared.
    let section = '', inService = false;
    const copies = Object.fromEntries([...html.matchAll(COPY)].map(m => [m[3], copyText(m[4])]));
    for (const m of html.matchAll(/<([a-z][a-z0-9]*)\b[^>]*>/gi)) {
      const tag = m[0];
      const id = attr(tag, 'data-hub-section');
      const label = decode(attr(tag, 'data-hub-label'));
      if (label) section = label;
      if (id) {
        const key = `h:${page.file}:${id}`;
        sections.push({ id, label: label || id, key });
        add(key, { type: 'hidden', section, value: '' });
      } else if (/^<(header|footer|main)\b/i.test(tag)) section = /^<header/i.test(tag) ? 'Meny' : /^<footer/i.test(tag) ? 'Bunntekst' : '';
      if (page.service && !inService && /\bid="serviceEyebrow"/.test(tag)) {
        inService = true;
        for (const f of SERVICE_FIELDS.concat(deliverables(services, page.service), ['ctaText'])) for (const lang of LANGS) {
          const value = at(services[lang]?.[page.service], f);
          if (typeof value === 'string' && value) add(`s:${lang}:${page.service}.${f}`, { type: 'text', plain: true, lang, section: 'Innhold', value });
        }
      }
      const placeholder = attr(tag, 'data-i18n-placeholder'), i18n = attr(tag, 'data-i18n') || placeholder;
      if (i18n) for (const lang of LANGS) {
        const value = at(translations[lang], i18n);
        if (typeof value === 'string' && value) add(`t:${lang}:${i18n}`, { type: 'text', ...(placeholder ? { plain: true } : {}), lang, section, value });
      }
      const copy = attr(tag, 'data-hub-copy');
      if (copies[copy]) add(`c:${copy}`, { type: 'text', section, value: copies[copy] });
      const img = attr(tag, 'data-hub-img');
      if (img) {
        add(`i:${img}:src`, { type: 'src', section, value: decode(attr(tag, 'src')) });
        add(`i:${img}:alt`, { type: 'alt', section, value: decode(attr(tag, 'alt')) });
      }
    }
    const meta = seo(page) || {};
    add(`g:${page.path}:title`, { type: 'title', section: 'Google', value: meta.title || '' });
    add(`g:${page.path}:description`, { type: 'description', section: 'Google', value: meta.description || '' });
    pages.push({ path: page.path, title: page.title, file: page.file, keys, sections });
  }
  return { pages, fields };
}
function deliverables(services, key) {
  const list = services.no?.[key]?.deliverables || [];
  return list.flatMap((_, i) => [`deliverables.${i}.title`, `deliverables.${i}.desc`]);
}

const TAG = /<[^>]*>/g;
/** A text may only hold the tags the original has (the orange words, links), simple bold/line break, and phone links. */
function checkText(value, original, plain) {
  if (plain && /[<>]/.test(value)) throw fail(400, 'Tegnene < og > kan ikke brukes i denne teksten.');
  const known = new Set(String(original).match(TAG) || []);
  const rest = value.replace(TAG, tag => {
    if (known.has(tag) || /^<(?:br|\/?strong|\/?em)>$/.test(tag) || (known.has('</a>') && /^<a href="tel:\+?\d{5,15}">$/.test(tag))) return '';
    throw fail(400, 'Teksten kan ikke ha HTML-koden ' + tag.slice(0, 60));
  });
  if (/</.test(rest)) throw fail(400, 'Tegnet < kan ikke brukes i teksten.');
}
function checkValue(field, value) {
  if (typeof value !== 'string') throw fail(400, 'Ugyldig verdi.');
  if (field.type === 'hidden') { if (value !== 'true') throw fail(400, 'Ugyldig verdi.'); return value; }
  const v = value.trim();
  if (v.length > MAX[field.type]) throw fail(400, `Teksten er for lang (maks ${MAX[field.type]} tegn).`);
  if (!v && field.type !== 'alt') throw fail(400, 'Feltet kan ikke være tomt.');
  if (field.type === 'text') checkText(v, field.value, field.plain);
  if (field.type === 'src' && !/^https:\/\/hub\.tk-design\.no\/api\/public\/blog-image\/img_[a-f0-9]{32}$/.test(v) && !/^\/img\/(?!.*\.\.)[\w./-]+\.(?:webp|png|jpe?g|svg|avif)$/i.test(v)) throw fail(400, 'Ugyldig bildeadresse.');
  return v;
}

function createPageEdits({ root, readTranslations, services, readSeo, getDb, now = () => new Date().toISOString(), clock = Date.now, log = console.error }) {
  let state = { values: {}, revision: 0, updatedAt: null }, readAt = 0, pending = null;
  const doc = () => getDb()?.collection('siteContent').doc('hub-pages');

  async function read() {
    const ref = doc();
    if (!ref) return;
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), READ_TIMEOUT); });
    try {
      const snap = await Promise.race([ref.get(), late]);
      const data = snap.data();
      state = data ? { values: data.values || {}, revision: Number(data.revision) || 0, updatedAt: data.updatedAt || null } : { values: {}, revision: 0, updatedAt: null };
      readAt = clock();
    } finally { clearTimeout(timer); }
  }
  /** The edits to show now. Never throws. */
  async function current() {
    if (clock() - readAt < TTL) return state;
    pending ||= read().catch(e => { log('Hub page edits could not be read:', e.message); readAt = clock() - TTL + 3000; }).finally(() => { pending = null; });
    await pending;
    return state;
  }

  const overlay = (base, values, prefix) => {
    const edits = Object.entries(values).filter(([k]) => k.startsWith(prefix));
    if (!edits.length) return base;
    const copy = structuredClone(base);
    for (const [k, v] of edits) { const lang = k.slice(2, 4), key = k.slice(5); if (LANGS.includes(lang) && copy[lang]) put(copy[lang], key, v); }
    return copy;
  };
  const translationsWith = (base, values) => overlay(base, values, 't:');
  const servicesWith = (base, values) => overlay(base, values, 's:');

  const applyCopies = (html, values) => !Object.keys(values).some(k => k.startsWith('c:')) ? html
    : html.replace(COPY, (all, open, _tag, id, _old, close) => { const v = values[`c:${id}`]; return v === undefined ? all : open + copyHtml(v) + close; });
  /** The Norwegian page as it reads now, from the raw file: for the product feed, which must have the same prices as the page. */
  async function readable(html) {
    const { values } = await current();
    const out = applyCopies(html, values);
    return !Object.keys(values).some(k => k.startsWith('t:no:')) ? out
      : out.replace(/(<([a-z][a-z0-9]*)\b[^>]*\bdata-i18n="([^"]+)"[^>]*>)([\s\S]*?)(<\/\2>)/gi, (all, open, _tag, key, _old, close) => { const v = values[`t:no:${key}`]; return v === undefined ? all : open + copyHtml(v) + close; });
  }

  /** Texts, pictures, hidden sections and cache-busting on the finished HTML. */
  function apply(html, { values, revision }, { file, edit, lang }) {
    let out = applyCopies(html, values);
    if (Object.keys(values).some(k => k.startsWith('i:'))) {
      out = out.replace(/<img\b[^>]*\bdata-hub-img="([^"]+)"[^>]*>/g, (tag, key) => {
        const src = values[`i:${key}:src`], alt = values[`i:${key}:alt`];
        const t = src ? setAttr(tag, 'src', src) : tag;
        return alt !== undefined ? setAttr(t, 'alt', alt) : t;
      });
      // The front page preloads its top picture; follow the new address so the old one is not fetched for nothing.
      for (const m of html.matchAll(/<img\b[^>]*\bdata-hub-img="([^"]+)"[^>]*>/g)) {
        const src = values[`i:${m[1]}:src`];
        if (src) out = out.replace(`<link rel="preload" as="image" href="${attr(m[0], 'src')}"`, () => `<link rel="preload" as="image" href="${escapeAttr(src)}"`);
      }
    }
    const hidden = Object.keys(values).filter(k => k.startsWith(`h:${file}:`)).map(k => k.split(':')[2]).filter(id => /^[a-z0-9-]+$/.test(id));
    if (hidden.length && !edit) out = out.replace('</head>', () => `<style>${hidden.map(id => `[data-hub-section="${id}"]`).join(',')}{display:none!important}</style>\n</head>`);
    // translations.js is cached by the CDN. A new address after each publish stops the old texts from coming back.
    if (revision) out = out.replace(/((?:translations|service-content)\.js\?v=\d+)/g, `$1-${Number(revision)}`);
    if (edit) {
      out = out
        .replace(/<script\b[^>]*\bsrc="https:\/\/(?:js-de\.sentry-cdn\.com|hub\.tk-design\.no\/api\/(?:consent|public\/chat))[^"]*"[^>]*><\/script>/g, '')
        .replace(/<head>/i, () => `<head><meta name="robots" content="noindex"><script>window.__HUB_EDIT_LANG__=${JSON.stringify(lang)};</script>`)
        .replace('</body>', () => `<script src="${HUB}/api/public/site-edit.js"></script>\n</body>`);
    }
    return out;
  }

  const buildCatalog = async () => catalog({ root, translations: readTranslations(), services, seo: await readSeo() });
  return {
    current, translationsWith, servicesWith, apply, readable,
    async list() {
      await read();
      const { pages, fields } = await buildCatalog();
      return { langs: LANGS, pages, fields, values: Object.fromEntries(Object.entries(state.values).filter(([k]) => fields[k])), revision: state.revision, updatedAt: state.updatedAt };
    },
    /** Replaces everything Hub has published. `revision` is the one Hub last saw, so two people cannot overwrite each other. */
    async save(body = {}) {
      if (!body.values || typeof body.values !== 'object' || Array.isArray(body.values)) throw fail(400, 'Mangler innhold.');
      const { fields } = await buildCatalog();
      const values = {}, ignored = [];
      for (const [key, value] of Object.entries(body.values)) {
        if (!Object.prototype.hasOwnProperty.call(fields, key)) { ignored.push(key); continue; }
        try { values[key] = checkValue(fields[key], value); } catch (e) { throw Object.assign(e, { field: key }); }
      }
      const ref = doc();
      if (!ref) throw fail(503, 'Lagringen er ikke satt opp.');
      const next = await getDb().runTransaction(async tx => {
        const old = (await tx.get(ref)).data() || {};
        const revision = Number(old.revision) || 0;
        if (Number(body.revision) !== revision) throw fail(409, 'Nettsiden er endret et annet sted. Last inn på nytt.');
        const saved = { values, revision: revision + 1, updatedAt: now() };
        tx.set(ref, saved);
        return saved;
      });
      state = next; readAt = clock();
      return { revision: next.revision, updatedAt: next.updatedAt, ignored };
    },
  };
}

function installPageEditRoutes(app, edits, ready) {
  app.all('/api/hub-pages', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!authorized(req)) return res.status(401).json({ error: 'Uautorisert' });
    try {
      if (!ready()) throw fail(503, 'Lagringen er ikke satt opp.');
      if (req.method === 'GET') return res.json(await edits.list());
      if (req.method === 'PUT') return res.json(await edits.save(req.body || {}));
      return res.status(405).json({ error: 'Metode ikke tillatt' });
    } catch (error) {
      if (!error.status) console.error('Hub pages:', error.message);
      return res.status(error.status || 500).json({ error: error.status ? error.message : 'Feil i nettsidekoblingen', ...(error.field ? { field: error.field } : {}) });
    }
  });
}

module.exports = { PAGES, SERVICE_FIELDS, catalog, checkValue, createPageEdits, installPageEditRoutes };
