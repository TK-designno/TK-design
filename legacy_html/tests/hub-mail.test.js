require('./offline-env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const app = require('../server');

const SECRET = 'fixture-only-intake-secret-0000000000';
const listen = target => new Promise(resolve => { const s = target.listen(0, '127.0.0.1', () => resolve(s)); });

async function setup(t, status = 200) {
    const got = [];
    const hub = await listen(http.createServer((req, res) => {
        let raw = '';
        req.on('data', c => { raw += c; });
        req.on('end', () => { got.push({ raw, signature: req.headers['x-tk-signature'] }); res.writeHead(status, { 'Content-Type': 'application/json' }); res.end('{}'); });
    }));
    const site = await listen(app);
    process.env.HUB_INTAKE_SECRET = SECRET;
    process.env.HUB_MAIL_URL = `http://127.0.0.1:${hub.address().port}/api/intake/site-mail`;
    t.after(() => { delete process.env.HUB_INTAKE_SECRET; delete process.env.HUB_MAIL_URL; hub.close(); site.close(); });
    const post = (url, body) => fetch(`http://127.0.0.1:${site.address().port}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { got, post };
}
const contact = { name: 'Kari', email: 'kari@example.no', message: 'Hei', subject: 'Test', consent: true };
const report = { analyzedUrl: 'https://eksempel.no', requestedUrl: 'https://eksempel.no', strategy: 'mobile', scores: { performance: 42, accessibility: 95, bestPractices: 70, seo: 100 }, metrics: [], topFixes: [] };

test('contact form is sent to Hub, signed, without IP address or browser details', async t => {
    const { got, post } = await setup(t);
    const response = await post('/api/contact', contact);
    assert.equal((await response.json()).emailSent, true);
    const [, time, given] = got[0].signature.match(/^t=(\d+),v1=([a-f0-9]{64})$/);
    assert.equal(given, crypto.createHmac('sha256', SECRET).update(`${time}.${got[0].raw}`).digest('hex'));
    const body = JSON.parse(got[0].raw);
    assert.equal(body.kind, 'contact');
    assert.equal(body.email, 'kari@example.no');
    assert.equal(body.ip_address, undefined);
    assert.equal(body.user_agent, undefined);
});

test('speed report is sent to Hub with the recipient and the scores', async t => {
    const { got, post } = await setup(t);
    const response = await post('/api/speed-test/report-email', { recipientEmail: 'Eier@Eksempel.no', report });
    assert.equal(response.status, 200, await response.text());
    const body = JSON.parse(got[0].raw);
    assert.equal(body.kind, 'speed-report');
    assert.equal(body.to, 'eier@eksempel.no');
    assert.equal(body.report.scores.performance, 42);
});

test('the visitor is told when Hub could not send', async t => {
    const { post } = await setup(t, 500);
    assert.equal((await post('/api/speed-test/report-email', { recipientEmail: 'a@b.no', report })).status, 500);
    assert.equal((await post('/api/contact', contact)).status, 500, 'neither saved nor sent in this test');
});

test('the site no longer talks to Resend', () => {
    const root = path.join(__dirname, '..');
    const files = ['server.js', ...['server', 'js'].flatMap(d => fs.readdirSync(path.join(root, d)).filter(f => f.endsWith('.js')).map(f => path.join(d, f)))];
    for (const file of files) assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8'), /RESEND_|api\.resend\.com/, file);
});
