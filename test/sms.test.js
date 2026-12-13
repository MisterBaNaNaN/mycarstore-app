const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const twilio = require('twilio');

process.env.DB_PATH = ':memory:';
const config = {
  TWILIO_AUTH_TOKEN: 'test-secret',
  TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
  TWILIO_FROM_NUMBER: '+12025550100',
  RAILWAY_PUBLIC_DOMAIN: 'garage.example'
};
delete process.env.TWILIO_WEBHOOK_DOMAIN;
Object.assign(process.env, config);
const app = require('../server');
const db = require('../lib/db');
const state = require('../lib/state');

test('réception SMS avec base en mémoire et sans connexion Twilio', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); db.close(); });
  const path = '/api/twilio/inbound-sms';
  const publicUrl = 'https://garage.example' + path;
  const fields = {
    MessageSid: 'SM' + 'a'.repeat(32), AccountSid: config.TWILIO_ACCOUNT_SID,
    To: config.TWILIO_FROM_NUMBER, From: '+33639980001', Body: '4, très bien !',
    ExtraField: 'a+b & c'
  };
  const sign = (params, url = publicUrl) =>
    twilio.getExpectedTwilioSignature(config.TWILIO_AUTH_TOKEN, url, params);
  const post = (sig, params = fields) => fetch('http://127.0.0.1:' + server.address().port + path, {
    method: 'POST', body: new URLSearchParams(params),
    headers: sig ? { 'X-Twilio-Signature': sig } : {}
  });
  const count = () => db.prepare('SELECT COUNT(*) n FROM nps_responses').get().n;
  const client = db.prepare('INSERT INTO clients(created_at,nom,tel) VALUES(?,?,?)')
    .run(new Date().toISOString(), 'Test', '0639980001').lastInsertRowid;

  await t.test('configuration absente ou vide', async () => {
    for (const key of Object.keys(config)) {
      try {
        delete process.env[key];
        assert.equal((await post()).status, 503);
        process.env[key] = '  ';
        assert.equal((await post(sign(fields))).status, 503);
      } finally { process.env[key] = config[key]; }
    }
    assert.equal(count(), 0);
  });

  await t.test('signature absente, invalide ou incompatible avec les données ou le domaine', async () => {
    for (const sig of [undefined, 'incorrect', sign({ ...fields, Body: '1' }),
      sign(fields, 'https://autre.example' + path)]) {
      assert.equal((await post(sig)).status, 403);
    }
    assert.equal(count(), 0);
  });

  await t.test('compte, destinataire et identifiant du SMS', async () => {
    for (const key of ['AccountSid', 'To', 'MessageSid']) {
      const params = { ...fields, [key]: 'incorrect' };
      assert.equal((await post(sign(params), params)).status, key === 'MessageSid' ? 400 : 403);
    }
    assert.equal(count(), 0);
  });

  await t.test('signature valide et retransmission', async () => {
    for (let i = 0; i < 2; i++) {
      const res = await post(sign(fields));
      assert.equal(res.status, 200);
      assert.equal(await res.text(), '<Response></Response>');
    }
    assert.equal(count(), 1);
    const row = db.prepare('SELECT * FROM nps_responses').get();
    assert.equal(row.client_id, client);
    assert.equal(row.score, 4);
    assert.equal(row.raw_message, fields.Body);
    assert.equal(row.message_sid, fields.MessageSid);
  });

  await t.test('décompte des anciennes réponses avec et sans fiche', () => {
    for (const id of [null, client]) {
      db.prepare('INSERT INTO nps_responses(created_at,client_id,tel) VALUES(?,?,?)')
        .run(new Date().toISOString(), id, fields.From);
    }
    assert.deepEqual({ ...state.getReports().legacySms }, { total: 2, linked: 1 });
  });
});
