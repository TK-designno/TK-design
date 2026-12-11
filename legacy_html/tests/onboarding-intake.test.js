require('./offline-env');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { normalizeSubmission, signHubPayload } = require('../js/onboarding-intake');
const app = require('../server');

const uploadId = '3f2b6c1e-8a4d-4c2e-9b1a-7d5e6f8a9b0c';
const valid = { bedrift: 'Eksempel AS', navn: 'Kari Nordmann', epost: 'KARI@example.no', samtykke: true, uploadId };

test('normalizeSubmission keeps known fields, trims and caps them', () => {
    const { errors, value } = normalizeSubmission({ ...valid, om: 'x'.repeat(9000), ukjent: 'skal bort', ansatte: [{ navn: ' Ola ', rolle: 'Lakkerer' }, {}] });
    assert.deepEqual(errors, []);
    assert.equal(value.epost, 'kari@example.no');
    assert.equal(value.om.length, 5000);
    assert.equal(value.ukjent, undefined);
    assert.deepEqual(value.ansatte, [{ navn: 'Ola', rolle: 'Lakkerer' }]);
});

test('normalizeSubmission requires name, email and consent', () => {
    const { errors } = normalizeSubmission({ bedrift: 'X', epost: 'ikke-epost' });
    assert.equal(errors.length, 3);
});

test('normalizeSubmission only accepts files from this upload', () => {
    const url = 'https://firebasestorage.googleapis.com/v0/b/b/o/x';
    const { value } = normalizeSubmission({ ...valid, filer: [
        { kind: 'logo', name: 'logo.png', path: `oppstart/${uploadId}/logo.png`, url },
        { kind: 'bilder', name: 'annen.jpg', path: 'oppstart/annen-kunde/a.jpg', url },
        { kind: 'bilder', name: 'ekstern.jpg', path: `oppstart/${uploadId}/b.jpg`, url: 'https://evil.example/b.jpg' }
    ] });
    assert.deepEqual(value.filer.map(f => f.name), ['logo.png']);
});

test('normalizeSubmission keeps valid colours and font choice', () => {
    const { value } = normalizeSubmission({ ...valid, font_stil: 'Klassisk', font_navn: 'Montserrat', fargevalg: [
        { hex: '#ff6a1b', rolle: 'Hovedfarge' },
        { hex: 'red', rolle: 'Aksentfarge' },
        { hex: '#11263c', rolle: 'Ukjent' },
        { hex: '#000000', rolle: 'Bakgrunn' }, { hex: '#111111', rolle: 'Annen' }, { hex: '#222222', rolle: 'Annen' }
    ] });
    assert.equal(value.font_stil, 'Klassisk');
    assert.equal(value.font_navn, 'Montserrat');
    assert.equal(value.fargevalg[0].hex, '#FF6A1B');
    assert.ok(value.fargevalg.every(c => /^#[0-9A-F]{6}$/.test(c.hex)));
    assert.ok(value.fargevalg.length <= 4);
    assert.ok(!value.fargevalg.some(c => c.hex === 'RED'));
});

test('signHubPayload produces a verifiable HMAC', () => {
    const header = signHubPayload('s'.repeat(32), '{"a":1}', 1700000000);
    const expected = crypto.createHmac('sha256', 's'.repeat(32)).update('1700000000.{"a":1}').digest('hex');
    assert.equal(header, `t=1700000000,v1=${expected}`);
});

test('oppstart page and API respond safely without cloud services', async () => {
    const server = app.listen(0);
    await new Promise(resolve => server.once('listening', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = body => fetch(base + '/api/oppstart', { method: 'POST', headers: { 'Content-Type': 'application/json', Host: 'www.tk-design.no' }, body: JSON.stringify(body) });
    try {
        const page = await fetch(base + '/oppstart');
        assert.equal(page.status, 200);
        assert.match(page.headers.get('x-robots-tag'), /noindex/);
        assert.match(await page.text(), /Nå lager vi/);
        assert.equal((await post({ bedrift: 'X' })).status, 400);
        const honeypot = await post({ ...valid, website: 'spam' });
        assert.equal(honeypot.status, 200);
        assert.equal((await honeypot.json()).ignored, true);
        // Ingen lagring, e-post eller Hub er satt opp i testene, så svaret kan ikke leveres.
        assert.equal((await post(valid)).status, 503);
        const badUpload = await fetch(base + '/api/oppstart/fil', { method: 'POST', body: new FormData() });
        assert.equal(badUpload.status, 400);
    } finally {
        server.close();
    }
});
