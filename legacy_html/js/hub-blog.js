'use strict';
// TK-design Hub ⇄ bloggen på tk-design.no (Thomas valgte 12. desember 2026 at Hub skal kunne vise og endre den).
// Bloggen leses fra tre lagre som flettes (Firestore-samlingen «posts», admin-dokumentet siteAdminData/posts og
// data/posts.json), og et dokument i samlingen «posts» vinner over de to andre. Derfor skriver Hub bare dit:
// et endret innlegg får et dokument med samme id som innlegget hadde, og et innlegg Hub tar av nettsiden får
// status «hidden», slik at det ikke dukker opp igjen fra admin-dokumentet eller posts.json.
// Bare Hub kan kalle ruten: den må sende nøkkelen i HUB_BLOG_SECRET.
//   GET    /api/hub-blog            → alle synlige innlegg
//   PUT    /api/hub-blog            → lag eller endre ett innlegg (matches på hub_id, så id, så slug)
//   DELETE /api/hub-blog?hub_id=…   → ta innlegget av nettsiden
const crypto = require('node:crypto');

const SITE = 'https://www.tk-design.no';
const MONTHS = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
const MAX = { title: 300, slug: 200, excerpt: 1000, content: 200000, image_url: 2000, author: 200, category: 100 };
const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;

function authorized(req, secret = process.env.HUB_BLOG_SECRET) {
  if (!secret || secret.length < 32) return false;
  const header = String(req.headers?.authorization || '');
  if (!header.startsWith('Bearer ')) return false;
  const given = Buffer.from(header.slice(7)), want = Buffer.from(secret);
  return given.length === want.length && crypto.timingSafeEqual(given, want);
}

// «13. august 2026» (posts.json) or an ISO time (Firestore) → ISO, or null.
function isoDate(v) {
  const t = String(v || '').trim();
  if (!t) return null;
  const m = t.toLowerCase().match(/^(\d{1,2})\.\s*([a-zæøå]+)\s+(\d{4})$/);
  if (m && MONTHS.includes(m[2])) return new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[2]), Number(m[1]), 10)).toISOString();
  const d = Date.parse(t);
  return Number.isFinite(d) ? new Date(d).toISOString() : null;
}
const slugOf = p => String(p.slug || String(p.link || '').replace(/^\/blog\//, '').replace(/\?.*$/, '') || '');
const absolute = u => { const v = String(u || '').trim(); if (!v) return ''; try { const url = new URL(v, SITE + '/'); return url.protocol === 'https:' ? url.href : ''; } catch { return ''; } };

function toHub(p) {
  const created = isoDate(p.publishedAt) || isoDate(p.createdAt) || isoDate(p.date);
  return {
    id: String(p.id || slugOf(p)), hub_id: p.hub_id || null, title: String(p.title || ''), slug: slugOf(p),
    excerpt: String(p.excerpt || p.summary || ''), content: String(p.content || ''), image_url: absolute(p.image || p.imageUrl),
    author: String(p.author || ''), category: String(p.category || ''), created_date: created, updated_at: isoDate(p.updatedAt) || created,
  };
}

function clean(body) {
  const out = {};
  for (const k of Object.keys(MAX)) {
    if (body[k] === undefined || body[k] === null) continue;
    if (typeof body[k] !== 'string') throw Object.assign(new Error(`Ugyldig felt: ${k}`), { status: 400 });
    out[k] = body[k].slice(0, MAX[k]);
  }
  if (out.image_url && !/^https:\/\//.test(out.image_url)) throw Object.assign(new Error('Bildet må ha en https-adresse.'), { status: 400 });
  if (out.slug && !/^[\p{Ll}\p{N}-]+$/u.test(out.slug)) throw Object.assign(new Error('Ugyldig adresse (slug).'), { status: 400 });
  return out;
}

/** readPosts(): the merged list the site shows. db: a Firestore (firebase-admin) instance. */
function createHubBlog({ readPosts, db, now = () => new Date().toISOString() }) {
  const visible = async () => (await readPosts() || []).filter(p => p && p.status !== 'hidden' && p.status !== 'draft');
  async function find(body, all) {
    const hubId = body.hub_id, siteId = body.id !== undefined && body.id !== null ? String(body.id) : '';
    return all.find(p => p.hub_id && p.hub_id === hubId) || (siteId && all.find(p => String(p.id) === siteId)) || (body.slug && all.find(p => slugOf(p) === body.slug)) || null;
  }
  return {
    async list() { return { posts: (await visible()).map(toHub) }; },
    async put(body = {}) {
      if (typeof body.hub_id !== 'string' || !SAFE_ID.test(body.hub_id)) throw Object.assign(new Error('hub_id mangler'), { status: 400 });
      const data = clean(body);
      const all = await readPosts() || [];
      const old = await find(body, all);
      if (!old && !data.title) throw Object.assign(new Error('Tittel mangler'), { status: 400 });
      // An old post keeps its id (so it replaces itself in the merge); a new one gets one from its Hub id.
      const docId = old && SAFE_ID.test(String(old.id)) ? String(old.id) : 'hub-' + body.hub_id;
      const slug = data.slug || (old && slugOf(old)) || '';
      if (!slug) throw Object.assign(new Error('Adresse (slug) mangler'), { status: 400 });
      const stamp = now();
      const publishedAt = isoDate(body.created_date) || (old && (isoDate(old.publishedAt) || isoDate(old.date))) || stamp;
      const doc = {
        ...(data.title !== undefined ? { title: data.title } : {}),
        ...(data.content !== undefined ? { content: data.content } : {}),
        ...(data.excerpt !== undefined ? { excerpt: data.excerpt, summary: data.excerpt } : {}),
        ...(data.image_url !== undefined ? { image: data.image_url } : {}),
        ...(data.author !== undefined ? { author: data.author } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        slug, link: '/blog/' + slug, status: 'published', publishedAt, updatedAt: stamp, hub_id: body.hub_id,
      };
      // A post that so far only lived in posts.json or the admin document is copied whole, so nothing it had is lost.
      const base = old ? { title: old.title || '', content: old.content || '', summary: old.summary || old.excerpt || '', excerpt: old.excerpt || old.summary || '', image: old.image || '', author: old.author || 'TK-design', category: old.category || 'Webdesign' } : {};
      await db.collection('posts').doc(docId).set({ ...base, ...doc }, { merge: true });
      return { post: { id: docId, hub_id: body.hub_id, slug, updated_at: stamp }, created: !old };
    },
    async remove(hubId) {
      if (!SAFE_ID.test(String(hubId || ''))) throw Object.assign(new Error('hub_id mangler'), { status: 400 });
      const old = (await readPosts() || []).find(p => p && p.hub_id === hubId && p.status !== 'hidden');
      if (!old) return { removed: 0 };
      await db.collection('posts').doc(String(old.id)).set({ status: 'hidden', updatedAt: now(), hub_id: hubId }, { merge: true });
      return { removed: 1 };
    },
  };
}

function installHubBlogRoutes(app, { readPosts, getAdminInstance, hasFirebaseServerCredentials }) {
  app.all('/api/hub-blog', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!authorized(req)) return res.status(401).json({ error: 'Uautorisert' });
    try {
      if (!hasFirebaseServerCredentials()) throw Object.assign(new Error('Lagringen er ikke satt opp.'), { status: 503 });
      const blog = createHubBlog({ readPosts, db: getAdminInstance().firestore() });
      if (req.method === 'GET') return res.json(await blog.list());
      if (req.method === 'PUT') { const out = await blog.put(req.body || {}); return res.status(out.created ? 201 : 200).json(out); }
      if (req.method === 'DELETE') return res.json(await blog.remove(req.query?.hub_id));
      return res.status(405).json({ error: 'Metode ikke tillatt' });
    } catch (error) {
      return res.status(error.status || 500).json({ error: error.status ? error.message : 'Feil i bloggkoblingen' });
    }
  });
}

module.exports = { authorized, isoDate, toHub, createHubBlog, installHubBlogRoutes };
