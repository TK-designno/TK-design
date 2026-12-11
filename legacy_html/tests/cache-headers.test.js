const { test } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

test('static files are cacheable by the CDN and browsers', async () => {
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        const image = await fetch(base + '/img/banner/hero-light-waves.jpg');
        assert.equal(image.status, 200);
        assert.match(image.headers.get('cache-control'), /max-age=604800/);
        assert.match(image.headers.get('cache-control'), /s-maxage=31536000/);
        const font = await fetch(base + '/assets/fonts/kanit-400.woff2');
        assert.match(font.headers.get('cache-control'), /s-maxage=31536000/);
        const css = await fetch(base + '/style.css');
        assert.match(css.headers.get('cache-control'), /max-age=3600/);
        const posts = await fetch(base + '/data/posts.json');
        assert.match(posts.headers.get('cache-control'), /s-maxage=60/);
        assert.match(posts.headers.get('cache-control'), /max-age=0/);
        const home = await fetch(base + '/');
        assert.doesNotMatch(String(home.headers.get('cache-control')), /s-maxage/);
    } finally {
        server.close();
    }
});
