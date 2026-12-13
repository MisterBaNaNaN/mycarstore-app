process.env.TZ = process.env.TZ || 'Europe/Paris';

const path = require('node:path');
const twilio = require('twilio');
const express = require('express');
const db = require('./lib/db');
const state = require('./lib/state');
const auth = require('./lib/auth');
const notify = require('./lib/notify');
const reminders = require('./lib/reminders');
const google = require('./lib/google');

const app = express();
app.set('trust proxy', true);
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

function toJsonArray(v) {
  if (!Array.isArray(v)) return [];
  return v.filter((x) => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim());
}
function toItemsArray(v) {
  if (!Array.isArray(v)) return [];
  return v
    .filter((it) => it && typeof it.label === 'string' && it.label.trim())
    .map((it) => ({
      label: String(it.label).trim(),
      qty: Number(it.qty) > 0 ? Number(it.qty) : 1,
      price: Number(it.price) >= 0 ? Number(it.price) : 0,
      deferred: !!it.deferred
    }));
}
function str(v) { return typeof v === 'string' ? v : ''; }
function toDiscount(b) {
  const type = b.discountType;
  if (type !== 'percent' && type !== 'fixed') return { type: null, value: 0 };
  let value = Number(b.discountValue);
  if (!(value > 0)) return { type: null, value: 0 };
  if (type === 'percent' && value > 100) value = 100;
  return { type, value };
}

/* ---------------------------------------------------------------------- */
/* Public endpoints                                                       */
/* ---------------------------------------------------------------------- */

app.get('/api/public-status', (req, res) => {
  res.json(state.getSiteStatus());
});

app.get('/api/taken-slots', (req, res) => {
  const date = str(req.query.date).trim();
  if (!date) { res.status(400).json({ error: 'missing_date' }); return; }
  res.json({ date, taken: state.getTakenSlots(date) });
});

app.get('/api/testimonials', (req, res) => {
  res.json(state.getTestimonials().filter((t) => t.published));
});

app.get('/api/google-reviews', async (req, res) => {
  const data = await google.fetchGoogleReviews();
  res.json(data || { reviews: [] });
});

const smsPath = '/api/twilio/inbound-sms';
app.post(smsPath, (req, res) => {
  const token = str(process.env.TWILIO_AUTH_TOKEN).trim();
  const account = str(process.env.TWILIO_ACCOUNT_SID).trim();
  const number = str(process.env.TWILIO_FROM_NUMBER).trim();
  // Use the public HTTPS address even behind a proxy. Never derive it from request headers.
  const domain = str(process.env.TWILIO_WEBHOOK_DOMAIN ?? process.env.RAILWAY_PUBLIC_DOMAIN).trim();
  if (!token || !account || !number || !/^[a-z0-9.-]+$/i.test(domain)) {
    return res.sendStatus(503);
  }
  const signature = req.get('X-Twilio-Signature');
  if (!signature || req.originalUrl !== smsPath) return res.sendStatus(403);
  if (!req.is('application/x-www-form-urlencoded')) return res.sendStatus(415);
  if (!twilio.validateRequest(token, signature, 'https://' + domain + smsPath, req.body) ||
      req.body.AccountSid !== account || req.body.To !== number) {
    return res.sendStatus(403);
  }
  const messageSid = str(req.body.MessageSid);
  const from = str(req.body.From).trim();
  const bodyText = str(req.body.Body).trim();
  if (!/^(SM|MM)[0-9a-f]{32}$/i.test(messageSid) || !from) return res.sendStatus(400);
  if (!bodyText) return res.type('text/xml').send('<Response></Response>');
  const match = bodyText.match(/[1-5]/);
  const score = match ? Number(match[0]) : null;
  const client = state.findMatchingClient(from, '', '');
  db.prepare(`
    INSERT INTO nps_responses (created_at, client_id, tel, score, raw_message, message_sid)
    VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(message_sid) DO NOTHING
  `).run(new Date().toISOString(), client ? client.id : null, from, score, bodyText.slice(0, 500), messageSid);
  return res.type('text/xml').send('<Response></Response>');
});

app.post('/api/testimonials', (req, res) => {
  const b = req.body || {};
  const nom = str(b.nom).trim().slice(0, 100);
  const texte = str(b.texte).trim().slice(0, 1000);
  if (!nom || !texte) { res.status(400).json({ error: 'missing_fields' }); return; }
  let note = Number(b.note);
  if (!(note >= 1 && note <= 5)) note = 5;
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO testimonials (created_at, nom, note, texte, published) VALUES (?, ?, ?, ?, 0)
  `).run(createdAt, nom, Math.round(note), texte);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.post('/api/appointments', (req, res) => {
  const b = req.body || {};
  if (!str(b.nom).trim() || !str(b.tel).trim() || !str(b.email).trim() || !str(b.date).trim() || !str(b.creneau).trim()) {
    res.status(400).json({ error: 'missing_fields' });
    return;
  }
  const services = toJsonArray(b.services);
  if (services.length === 0) {
    res.status(400).json({ error: 'missing_services' });
    return;
  }
  const createdAt = new Date().toISOString();
  const match = state.findMatchingClient(b.tel, b.email, b.nom);
  const result = db.prepare(`
    INSERT INTO appointments
      (created_at, nom, tel, email, marque, modele, annee, km, immat, services, message, pret, date, creneau, flexible, contactpref, status, client_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'en_attente', ?)
  `).run(
    createdAt, str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(),
    str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(),
    JSON.stringify(services), str(b.message).trim(), b.pret ? 1 : 0,
    str(b.date).trim(), str(b.creneau).trim(), b.flexible ? 1 : 0, str(b.contactpref).trim(),
    match ? match.id : null
  );
  state.bumpVersion();
  res.status(201).json({ id: result.lastInsertRowid, matchedClientId: match ? match.id : null });
});

/* ---------------------------------------------------------------------- */
/* Auth endpoints                                                         */
/* ---------------------------------------------------------------------- */

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) { res.status(400).json({ error: 'missing_fields' }); return; }
  const user = db.prepare('SELECT * FROM admin_users WHERE username = ?').get(username);
  if (!user || !auth.verifyPassword(password, user.password_salt, user.password_hash)) {
    res.status(401).json({ error: 'invalid_credentials' });
    return;
  }
  const { token } = auth.createSessionToken(user.id);
  auth.setSessionCookie(res, token, isProd);
  res.json({ ok: true, username: user.username });
});

app.post('/api/logout', (req, res) => {
  const cookies = auth.parseCookies(req.headers.cookie);
  auth.destroySession(cookies[auth.COOKIE_NAME]);
  auth.clearSessionCookie(res, isProd);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const cookies = auth.parseCookies(req.headers.cookie);
  const user = auth.getUserForToken(cookies[auth.COOKIE_NAME]);
  if (!user) { res.status(401).json({ error: 'unauthenticated' }); return; }
  res.json({ username: user.username });
});

/* ---------------------------------------------------------------------- */
/* Admin endpoints (auth required)                                        */
/* ---------------------------------------------------------------------- */

const adminRouter = express.Router();
adminRouter.use(auth.requireAuth);

adminRouter.get('/state', (req, res) => {
  res.json(state.getAdminState());
});

adminRouter.get('/reports', (req, res) => {
  res.json(state.getReports());
});

adminRouter.post('/status', (req, res) => {
  const b = req.body || {};
  const mode = ['open', 'vacation', 'closed_today'].includes(b.mode) ? b.mode : 'open';
  const vacationUntil = mode === 'vacation' ? str(b.vacationUntil).trim() || null : null;
  const closedTodayDate = mode === 'closed_today' ? str(b.closedTodayDate).trim() || null : null;
  db.prepare('UPDATE site_state SET mode = ?, vacation_until = ?, closed_today_date = ?, version = version + 1 WHERE id = 1')
    .run(mode, vacationUntil, closedTodayDate);
  res.json({ ok: true });
});

adminRouter.post('/appointments', (req, res) => {
  const b = req.body || {};
  if (!str(b.nom).trim() || !str(b.tel).trim() || !str(b.date).trim() || !str(b.creneau).trim()) {
    res.status(400).json({ error: 'missing_fields' });
    return;
  }
  const services = toJsonArray(b.services);
  if (services.length === 0) { res.status(400).json({ error: 'missing_services' }); return; }
  const createdAt = new Date().toISOString();
  const status = ['en_attente', 'confirme', 'annule'].includes(b.status) ? b.status : 'confirme';
  const match = state.findMatchingClient(b.tel, b.email, b.nom);
  const result = db.prepare(`
    INSERT INTO appointments
      (created_at, nom, tel, email, marque, modele, annee, km, immat, services, message, pret, date, creneau, flexible, contactpref, status, client_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    createdAt, str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(),
    str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(),
    JSON.stringify(services), str(b.message).trim(), b.pret ? 1 : 0,
    str(b.date).trim(), str(b.creneau).trim(), b.flexible ? 1 : 0, str(b.contactpref).trim(), status,
    match ? match.id : null
  );
  res.status(201).json({ id: result.lastInsertRowid, matchedClientId: match ? match.id : null });
});

adminRouter.patch('/appointments/:id', async (req, res) => {
  const id = Number(req.params.id);
  const status = req.body && req.body.status;
  if (!['en_attente', 'confirme', 'annule'].includes(status)) { res.status(400).json({ error: 'bad_status' }); return; }
  const info = db.prepare('UPDATE appointments SET status = ? WHERE id = ?').run(status, id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  const row = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
  const notified = await notify.notifyAppointment(row, status);
  res.json({ ok: true, notified });
});

adminRouter.patch('/appointments/:id/details', async (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!str(b.nom).trim() || !str(b.tel).trim() || !str(b.date).trim() || !str(b.creneau).trim()) {
    res.status(400).json({ error: 'missing_fields' });
    return;
  }
  const services = toJsonArray(b.services);
  if (services.length === 0) { res.status(400).json({ error: 'missing_services' }); return; }
  const info = db.prepare(`
    UPDATE appointments SET
      nom = ?, tel = ?, email = ?, marque = ?, modele = ?, annee = ?, km = ?, immat = ?,
      services = ?, message = ?, pret = ?, date = ?, creneau = ?, flexible = ?, contactpref = ?
    WHERE id = ?
  `).run(
    str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(),
    str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(),
    JSON.stringify(services), str(b.message).trim(), b.pret ? 1 : 0,
    str(b.date).trim(), str(b.creneau).trim(), b.flexible ? 1 : 0, str(b.contactpref).trim(), id
  );
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  const row = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
  const notified = await notify.notifyAppointment(row, 'modifie');
  res.json({ ok: true, notified });
});

adminRouter.delete('/appointments/:id', (req, res) => {
  const info = db.prepare('DELETE FROM appointments WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.patch('/appointments/:id/link', (req, res) => {
  const id = Number(req.params.id);
  const clientId = Number(req.body && req.body.clientId);
  if (!clientId) { res.status(400).json({ error: 'bad_client_id' }); return; }
  const info = db.prepare('UPDATE appointments SET client_id = ? WHERE id = ?').run(clientId, id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.post('/appointments/:id/convert-to-client', (req, res) => {
  const id = Number(req.params.id);
  const appt = db.prepare('SELECT * FROM appointments WHERE id = ?').get(id);
  if (!appt) { res.status(404).json({ error: 'not_found' }); return; }
  const createdAt = new Date().toISOString();
  const clientResult = db.prepare(`
    INSERT INTO clients (created_at, nom, tel, email, adresse, tags, notes)
    VALUES (?, ?, ?, ?, '', '[]', ?)
  `).run(createdAt, appt.nom, appt.tel, appt.email, appt.message || '');
  const clientId = clientResult.lastInsertRowid;
  if (appt.marque || appt.modele) {
    db.prepare(`
      INSERT INTO vehicules (client_id, marque, modele, annee, km, immat, carburant, vin, prochain_ct, derniere_revision)
      VALUES (?, ?, ?, ?, ?, ?, '', '', '', '')
    `).run(clientId, appt.marque || '', appt.modele || '', appt.annee || '', appt.km || '', appt.immat || '');
  }
  db.prepare('UPDATE appointments SET client_id = ? WHERE id = ?').run(clientId, id);
  res.status(201).json({ clientId });
});

adminRouter.post('/clients', (req, res) => {
  const b = req.body || {};
  if (!str(b.nom).trim()) { res.status(400).json({ error: 'missing_nom' }); return; }
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO clients (created_at, nom, tel, email, adresse, tags, notes)
    VALUES (?, ?, ?, ?, ?, ?, '')
  `).run(createdAt, str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(), str(b.adresse).trim(), JSON.stringify(toJsonArray(b.tags)));
  res.status(201).json({ id: result.lastInsertRowid });
});

adminRouter.patch('/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!str(b.nom).trim()) { res.status(400).json({ error: 'missing_nom' }); return; }
  const info = db.prepare(`
    UPDATE clients SET nom = ?, tel = ?, email = ?, adresse = ?, tags = ? WHERE id = ?
  `).run(str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(), str(b.adresse).trim(), JSON.stringify(toJsonArray(b.tags)), id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.patch('/clients/:id/notes', (req, res) => {
  const id = Number(req.params.id);
  const info = db.prepare('UPDATE clients SET notes = ? WHERE id = ?').run(str(req.body && req.body.notes), id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.delete('/clients/:id', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('UPDATE appointments SET client_id = NULL WHERE client_id = ?').run(id);
  const info = db.prepare('DELETE FROM clients WHERE id = ?').run(id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.post('/clients/:id/vehicules', (req, res) => {
  const clientId = Number(req.params.id);
  const b = req.body || {};
  if (!str(b.marque).trim()) { res.status(400).json({ error: 'missing_marque' }); return; }
  const result = db.prepare(`
    INSERT INTO vehicules (client_id, marque, modele, annee, km, immat, carburant, vin, prochain_ct, derniere_revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(clientId, str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(), str(b.carburant).trim(), str(b.vin).trim(), str(b.prochainCT).trim(), str(b.derniereRevision).trim());
  res.status(201).json({ id: result.lastInsertRowid });
});

adminRouter.patch('/vehicules/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!str(b.marque).trim()) { res.status(400).json({ error: 'missing_marque' }); return; }
  const info = db.prepare(`
    UPDATE vehicules SET marque=?, modele=?, annee=?, km=?, immat=?, carburant=?, vin=?, prochain_ct=?, derniere_revision=? WHERE id=?
  `).run(str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(), str(b.carburant).trim(), str(b.vin).trim(), str(b.prochainCT).trim(), str(b.derniereRevision).trim(), id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.delete('/vehicules/:id', (req, res) => {
  const info = db.prepare('DELETE FROM vehicules WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

function applyVehiculeKm(vehiculeId, kmValue) {
  if (!vehiculeId) return;
  const km = str(kmValue).trim();
  if (!km) return;
  db.prepare('UPDATE vehicules SET km = ? WHERE id = ?').run(km, vehiculeId);
}

function createDoc(table, req, res, defaultStatut) {
  const clientId = Number(req.params.id);
  const b = req.body || {};
  const items = toItemsArray(b.items);
  if (items.length === 0) { res.status(400).json({ error: 'missing_items' }); return; }
  const vehiculeId = b.vehiculeId ? Number(b.vehiculeId) : null;
  const date = str(b.date).trim() || new Date().toISOString().slice(0, 10);
  const discount = toDiscount(b);
  const result = db.prepare(`
    INSERT INTO ${table} (client_id, vehicule_id, date, statut, items, discount_type, discount_value) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(clientId, vehiculeId, date, defaultStatut, JSON.stringify(items), discount.type, discount.value);
  applyVehiculeKm(vehiculeId, b.vehiculeKm);
  res.status(201).json({ id: result.lastInsertRowid });
}

adminRouter.post('/clients/:id/quotes', (req, res) => createDoc('quotes', req, res, 'envoyé'));
adminRouter.post('/clients/:id/invoices', (req, res) => createDoc('invoices', req, res, 'impayée'));

async function updateDoc(table, statutOptions, req, res) {
  const id = Number(req.params.id);
  const b = req.body || {};
  const existing = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  if (!existing) { res.status(404).json({ error: 'not_found' }); return; }

  const statut = b.statut !== undefined ? b.statut : existing.statut;
  if (!statutOptions.includes(statut)) { res.status(400).json({ error: 'bad_statut' }); return; }

  let items = existing.items;
  let vehiculeId = existing.vehicule_id;
  let date = existing.date;
  let discountType = existing.discount_type;
  let discountValue = existing.discount_value;
  if (b.items !== undefined) {
    const newItems = toItemsArray(b.items);
    if (newItems.length === 0) { res.status(400).json({ error: 'missing_items' }); return; }
    items = JSON.stringify(newItems);
    vehiculeId = b.vehiculeId ? Number(b.vehiculeId) : null;
    date = str(b.date).trim() || existing.date;
    const discount = toDiscount(b);
    discountType = discount.type;
    discountValue = discount.value;
  }

  db.prepare(`UPDATE ${table} SET statut = ?, items = ?, vehicule_id = ?, date = ?, discount_type = ?, discount_value = ? WHERE id = ?`)
    .run(statut, items, vehiculeId, date, discountType, discountValue, id);
  applyVehiculeKm(vehiculeId, b.vehiculeKm);

  let notified = null;
  if (table === 'invoices' && statut === 'payée' && existing.statut !== 'payée') {
    const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(existing.client_id);
    if (client && client.tel) {
      notified = await notify.sendNpsRequest(client, existing);
    }
  }
  res.json({ ok: true, notified });
}

adminRouter.patch('/quotes/:id', (req, res) => updateDoc('quotes', ['envoyé', 'accepté', 'refusé'], req, res));
adminRouter.delete('/quotes/:id', (req, res) => {
  const info = db.prepare('DELETE FROM quotes WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.patch('/invoices/:id', (req, res) => updateDoc('invoices', ['impayée', 'payée'], req, res));
adminRouter.delete('/invoices/:id', (req, res) => {
  const info = db.prepare('DELETE FROM invoices WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.post('/overload-threshold', (req, res) => {
  const b = req.body || {};
  let threshold = Math.round(Number(b.threshold));
  if (!(threshold >= 1)) threshold = 6;
  if (threshold > 50) threshold = 50;
  db.prepare('UPDATE site_state SET overload_threshold = ? WHERE id = 1').run(threshold);
  res.json({ ok: true });
});

adminRouter.post('/templates', (req, res) => {
  const b = req.body || {};
  const nom = str(b.nom).trim();
  const items = toItemsArray(b.items);
  if (!nom || items.length === 0) { res.status(400).json({ error: 'invalid_input' }); return; }
  const createdAt = new Date().toISOString();
  const result = db.prepare('INSERT INTO doc_templates (created_at, nom, items) VALUES (?, ?, ?)')
    .run(createdAt, nom, JSON.stringify(items));
  res.status(201).json({ id: result.lastInsertRowid });
});

adminRouter.delete('/templates/:id', (req, res) => {
  const info = db.prepare('DELETE FROM doc_templates WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.post('/fidelity', (req, res) => {
  const b = req.body || {};
  let threshold = Math.round(Number(b.threshold));
  if (!(threshold >= 1)) threshold = 5;
  if (threshold > 100) threshold = 100;
  const reward = str(b.reward).trim() || 'une remise fidélité';
  db.prepare('UPDATE site_state SET fidelity_threshold = ?, fidelity_reward = ? WHERE id = 1').run(threshold, reward);
  res.json({ ok: true });
});

adminRouter.post('/testimonials', (req, res) => {
  const b = req.body || {};
  if (!str(b.nom).trim() || !str(b.texte).trim()) { res.status(400).json({ error: 'missing_fields' }); return; }
  let note = Number(b.note);
  if (!(note >= 1 && note <= 5)) note = 5;
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO testimonials (created_at, nom, note, texte, published) VALUES (?, ?, ?, ?, ?)
  `).run(createdAt, str(b.nom).trim(), Math.round(note), str(b.texte).trim(), b.published === false ? 0 : 1);
  res.status(201).json({ id: result.lastInsertRowid });
});

adminRouter.patch('/testimonials/:id', (req, res) => {
  const id = Number(req.params.id);
  const b = req.body || {};
  if (!str(b.nom).trim() || !str(b.texte).trim()) { res.status(400).json({ error: 'missing_fields' }); return; }
  let note = Number(b.note);
  if (!(note >= 1 && note <= 5)) note = 5;
  const info = db.prepare(`
    UPDATE testimonials SET nom = ?, note = ?, texte = ?, published = ? WHERE id = ?
  `).run(str(b.nom).trim(), Math.round(note), str(b.texte).trim(), b.published ? 1 : 0, id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.delete('/testimonials/:id', (req, res) => {
  const info = db.prepare('DELETE FROM testimonials WHERE id = ?').run(Number(req.params.id));
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  res.json({ ok: true });
});

adminRouter.post('/users', (req, res) => {
  const { username, password } = req.body || {};
  const uname = str(username).trim();
  if (!uname || !password || String(password).length < 8) { res.status(400).json({ error: 'invalid_input' }); return; }
  const exists = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(uname);
  if (exists) { res.status(409).json({ error: 'username_taken' }); return; }
  const { hash, salt } = auth.hashPassword(password);
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO admin_users (username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?)
  `).run(uname, hash, salt, createdAt);
  res.status(201).json({ id: result.lastInsertRowid, username: uname });
});

adminRouter.delete('/users/:id', (req, res) => {
  const id = Number(req.params.id);
  const count = db.prepare('SELECT COUNT(*) n FROM admin_users').get().n;
  if (count <= 1) { res.status(400).json({ error: 'last_admin' }); return; }
  if (id === req.user.id) { res.status(400).json({ error: 'cannot_delete_self' }); return; }
  const info = db.prepare('DELETE FROM admin_users WHERE id = ?').run(id);
  if (info.changes === 0) { res.status(404).json({ error: 'not_found' }); return; }
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  res.json({ ok: true });
});

adminRouter.post('/change-password', (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword || newPassword.length < 8) {
    res.status(400).json({ error: 'invalid_input' });
    return;
  }
  const userRow = db.prepare('SELECT * FROM admin_users WHERE id = ?').get(req.user.id);
  if (!auth.verifyPassword(currentPassword, userRow.password_salt, userRow.password_hash)) {
    res.status(401).json({ error: 'wrong_password' });
    return;
  }
  const { hash, salt } = auth.hashPassword(newPassword);
  db.prepare('UPDATE admin_users SET password_hash = ?, password_salt = ? WHERE id = ?').run(hash, salt, req.user.id);
  res.json({ ok: true });
});

app.use('/api/admin', adminRouter);

/* ---------------------------------------------------------------------- */

app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`MyCarStore en écoute sur http://localhost:${PORT}`);
    reminders.startReminderLoop(30 * 60 * 1000);
  });
}
module.exports = app;
