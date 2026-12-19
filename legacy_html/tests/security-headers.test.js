const { test } = require('node:test');
const assert = require('node:assert/strict');
const app = require('../server');

test('pages and files carry the security headers', async () => {
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        for (const path of ['/', '/style.css', '/img/banner/hero-light-waves.jpg']) {
            const res = await fetch(base + path);
            assert.equal(res.headers.get('x-content-type-options'), 'nosniff', path);
            assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin', path);
            assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'self' https:\/\/hub\.tk-design\.no/, path);
            assert.match(res.headers.get('permissions-policy'), /camera=\(\)/, path);
        }
    } finally {
        server.close();
    }
});
