const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

process.env.DB_PATH = ':memory:';
delete process.env.ENABLE_APPOINTMENT_CONFIRMATIONS;
delete process.env.ENABLE_APPOINTMENT_REMINDERS;
Object.assign(process.env, {
  RESEND_API_KEY: 'test',
  TWILIO_ACCOUNT_SID: 'test',
  TWILIO_AUTH_TOKEN: 'test',
  TWILIO_FROM_NUMBER: '+12025550100'
});
const app = require('../server');
const db = require('../lib/db');
const auth = require('../lib/auth');
const reminders = require('../lib/reminders');

test('confirmation dans l’agenda et rappels désactivés même avec les deux canaux configurés', async (t) => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); db.close(); });
  const localFetch = global.fetch;
  const outbound = t.mock.method(global, 'fetch', async () => ({ ok: true }));
  const now = new Date().toISOString();
  const user = db.prepare('INSERT INTO admin_users(username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)')
    .run('test', 'test', 'test', now);
  const { token } = auth.createSessionToken(user.lastInsertRowid);
  const appt = db.prepare('INSERT INTO appointments(created_at, nom, tel, email, date, creneau) VALUES (?, ?, ?, ?, ?, ?)')
    .run(now, 'Test', '0639980001', 'test@example.org', reminders.tomorrowStr(), '9h');
  const changeStatus = async (status) => {
    const res = await localFetch('http://127.0.0.1:' + server.address().port + '/api/admin/appointments/' + appt.lastInsertRowid, {
      method: 'PATCH',
      headers: { Cookie: auth.COOKIE_NAME + '=' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    assert.equal(res.status, 200);
    return res.json();
  };

  const result = await changeStatus('confirme');
  assert.deepEqual(result.notified, { skipped: 'disabled', kind: 'confirme' });
  assert.equal(db.prepare('SELECT status FROM appointments').get().status, 'confirme');
  assert.equal(await reminders.checkAndSendReminders(), 0);
  assert.equal(db.prepare('SELECT reminder_sent FROM appointments').get().reminder_sent, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM communications').get().n, 0);
  assert.equal(outbound.mock.callCount(), 0);

  await changeStatus('annule');
  assert.equal(outbound.mock.callCount(), 2);
});
