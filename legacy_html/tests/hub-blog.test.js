const test = require('node:test'), assert = require('node:assert/strict');
const { authorized, isoDate, createHubBlog } = require('../js/hub-blog');

function fakeDb() {
  const docs = new Map();
  return { docs, collection: name => ({ doc: id => ({ set: async (data, opt) => { const k = name + '/' + id; docs.set(k, opt?.merge ? { ...(docs.get(k) || {}), ...data } : data); } }) }) };
}
const jsonPost = { id: '8', title: 'Hvorfor bedriften din trenger en nettside', slug: 'hvorfor-nettside', date: '13. august 2026', image: '/img/blog/bblog1.png', excerpt: 'Ingress', content: '<p>Tekst</p>', author: 'Thomas Knutsen', category: 'Webdesign' };

test('only Hub with the right key gets in', () => {
  const secret = 'x'.repeat(40);
  assert.equal(authorized({ headers: { authorization: 'Bearer ' + secret } }, secret), true);
  assert.equal(authorized({ headers: { authorization: 'Bearer feil' } }, secret), false);
  assert.equal(authorized({ headers: {} }, secret), false);
  assert.equal(authorized({ headers: { authorization: 'Bearer kort' } }, 'kort'), false);
});

test('Norwegian and ISO dates', () => {
  assert.equal(isoDate('13. august 2026'), '2026-08-13T10:00:00.000Z');
  assert.equal(isoDate('2026-11-18T20:38:33.421Z'), '2026-11-18T20:38:33.421Z');
  assert.equal(isoDate('ukjent'), null);
});

test('lists posts for Hub with full picture addresses and leaves out hidden ones', async () => {
  const blog = createHubBlog({ readPosts: async () => [jsonPost, { id: 'x', title: 'Skjult', slug: 'skjult', status: 'hidden' }], db: fakeDb() });
  const { posts } = await blog.list();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].image_url, 'https://www.tk-design.no/img/blog/bblog1.png');
  assert.equal(posts[0].created_date, '2026-08-13T10:00:00.000Z');
  assert.equal(posts[0].slug, 'hvorfor-nettside');
});

test('a change from Hub to an old post is written to the posts collection under the old id, keeping what it had', async () => {
  const db = fakeDb();
  const blog = createHubBlog({ readPosts: async () => [jsonPost], db, now: () => '2026-12-12T13:00:00.000Z' });
  const out = await blog.put({ hub_id: 'blog_abc', id: '8', title: 'Ny tittel' });
  assert.equal(out.created, false);
  const doc = db.docs.get('posts/8');
  assert.equal(doc.title, 'Ny tittel');
  assert.equal(doc.content, '<p>Tekst</p>');
  assert.equal(doc.hub_id, 'blog_abc');
  assert.equal(doc.slug, 'hvorfor-nettside');
  assert.equal(doc.publishedAt, '2026-08-13T10:00:00.000Z');
  assert.equal(doc.status, 'published');
});

test('a new post from Hub gets its own document; taking it off marks it hidden', async () => {
  const db = fakeDb();
  let posts = [jsonPost];
  const blog = createHubBlog({ readPosts: async () => posts, db, now: () => '2026-12-12T13:00:00.000Z' });
  const out = await blog.put({ hub_id: 'blog_new', title: 'Nytt', slug: 'nytt', content: '<p>Hei</p>', image_url: 'https://hub.tk-design.no/x.jpg', created_date: '2026-12-12T12:00:00.000Z' });
  assert.equal(out.created, true);
  assert.equal(out.post.id, 'hub-blog_new');
  assert.equal(db.docs.get('posts/hub-blog_new').link, '/blog/nytt');
  posts = [jsonPost, { id: 'hub-blog_new', hub_id: 'blog_new', title: 'Nytt', slug: 'nytt' }];
  assert.deepEqual(await blog.remove('blog_new'), { removed: 1 });
  assert.equal(db.docs.get('posts/hub-blog_new').status, 'hidden');
  await assert.rejects(blog.put({ hub_id: 'blog_x', slug: 'x' }), /Tittel mangler/);
  await assert.rejects(blog.put({ hub_id: 'blog_y', title: 'Y', slug: 'x', image_url: 'http://usikkert' }), /https/);
  await assert.rejects(blog.put({ title: 'Z' }), /hub_id/);
});

test('the real server answers /api/hub-blog only with the Hub key', async () => {
  const app = require('../server');
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const before = process.env.HUB_BLOG_SECRET;
  try {
    process.env.HUB_BLOG_SECRET = 'h'.repeat(40);
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const r = await fetch(base + '/api/hub-blog', { method, headers: { authorization: 'Bearer feil' } });
      assert.equal(r.status, 401, method); await r.arrayBuffer();
    }
    // With the key it gets past the lock; without Firebase credentials here it stops before touching any data.
    const ok = await fetch(base + '/api/hub-blog', { headers: { authorization: 'Bearer ' + 'h'.repeat(40) } });
    assert.equal(ok.status, 503); await ok.arrayBuffer();
  } finally {
    if (before === undefined) delete process.env.HUB_BLOG_SECRET; else process.env.HUB_BLOG_SECRET = before;
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  }
});
