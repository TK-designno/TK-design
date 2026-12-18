const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { buildItems, lowestAmount } = require('../server/chatgpt-products');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('price parsing handles Norwegian formats', () => {
    assert.equal(lowestAmount('7 000'), 7000);
    assert.equal(lowestAmount('250–500'), 250);
    assert.equal(lowestAmount('Fra 1 000,-'), 1000);
});

test('feed has every package from the pricing section with valid fields', () => {
    const items = buildItems(html);
    assert.equal(items.length, 5);
    const required = ['item_id', 'title', 'description', 'url', 'brand', 'seller_name', 'image_url', 'availability', 'price', 'target_countries', 'store_country'];
    for (const item of items) {
        for (const key of required) assert.ok(item[key], `${item.item_id} missing ${key}`);
        assert.match(item.price, /^\d+\.\d{2} NOK$/);
        assert.match(item.url, /^https:\/\/www\.tk-design\.no\//);
        assert.match(item.image_url, /^https:\/\/www\.tk-design\.no\/img\//);
        const local = decodeURIComponent(item.image_url.replace('https://www.tk-design.no/', ''));
        assert.ok(fs.existsSync(path.join(__dirname, '..', local)), `image missing: ${local}`);
    }
    assert.deepEqual(items.map(i => i.price), ['7000.00 NOK', '12000.00 NOK', '20000.00 NOK', '250.00 NOK', '1000.00 NOK']);
});

test('feed is served gzip-compressed at .jsonl.gz', async () => {
    const zlib = require('zlib');
    const app = require('../server');
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/chatgpt-products.jsonl.gz`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), 'application/gzip');
        assert.equal(res.headers.get('content-encoding'), null);
        const text = zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
        assert.equal(text.trim().split('\n').length, 5);
    } finally {
        server.close();
    }
});
