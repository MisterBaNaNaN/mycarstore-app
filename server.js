process.env.TZ = 'Europe/Paris';

const path = require('node:path');
const twilio = require('twilio');
const express = require('express');
const db = require('./lib/db');
const state = require('./lib/state');
const auth = require('./lib/auth');
const notify = require('./lib/notify');
const reminders = require('./lib/reminders');
const google = require('./lib/google');
const schedule = require('./lib/schedule');
const booklet = require('./lib/booklet');
const access = require('./lib/access');
const followup = require('./lib/followup');
const portal = require('./lib/portal');
const {deadline} = require('./lib/billing');
const website = require('./lib/website');
const workday = require('./lib/workday');
const trade = require('./lib/trade');
const household = require('./lib/household');
const papers = require('./lib/papers');

const app = express();
app.get('/vendor/qr.js',(req,res)=>res.sendFile(require.resolve('qrcode-generator')));
app.set('trust proxy', true);
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
app.get(['/','/index.html'],website.home);
app.get('/media/atelier/:id',website.photo);
const json=express.json();
app.use((req,res,next)=>/^\/api\/admin\/website(\/preview)?\/?$/.test(req.path) ? next() : json(req,res,next));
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
  const status=schedule.publicStatus();
  res.json({...status,promotions:website.activePromotions(status.today)});
});

app.get('/api/taken-slots', (req, res) => {
  const date = str(req.query.date).trim();
  if (!date) { res.status(400).json({ error: 'missing_date' }); return; }
  res.json(schedule.availability(date));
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

app.post('/api/appointments', (req, res) => schedule.submit(req, res));
app.post('/api/booklet', booklet.readShared);
app.use('/api/client', portal.router);
app.get('/client', (req,res) => {
  res.set({'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  res.sendFile(path.join(__dirname,'public','client.html'));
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
adminRouter.use(access.authorize);
trade.install(adminRouter);
household.install(adminRouter);
papers.install(adminRouter);
const siteJson=express.json({limit:'9mb'});
adminRouter.get('/website', website.read);
adminRouter.post('/website/preview',siteJson,website.publish(true));
adminRouter.put('/website',siteJson,website.publish(false));
adminRouter.get('/clients/:id/portal', portal.manage);
adminRouter.post('/clients/:id/portal', portal.manage);
adminRouter.get('/appointments/:id/slots', schedule.moveSlots);
adminRouter.patch('/appointments/:id/move', schedule.move);
adminRouter.patch('/users/:id/permissions', access.update);
adminRouter.post('/clients/:id/merge', followup.merge);
adminRouter.patch('/appointments/:id/attendance', followup.mark);
adminRouter.post('/appointments/:id/parts',workday.parts);
adminRouter.patch('/appointments/:id/parts/:part',workday.parts);
adminRouter.delete('/appointments/:id/parts/:part',workday.parts);
adminRouter.patch('/tasks/:kind(appointment|quote)/:id',workday.check);

adminRouter.get('/state', (req, res) => {
  const data = state.getAdminState(req.access);
  data.services=website.current().services.map(s=>s.name);
  data.catalog=req.access.permissions.includes('billing')?trade.catalog():[];
  data.waitlist = req.access.permissions.includes('agenda') ? schedule.waitlist() : [];
  followup.enrich(data);
  workday.enrich(data);
  household.enrich(data);
  papers.enrich(data);
  res.json(data);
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

adminRouter.post('/appointments', (req, res) => schedule.submit(req, res, true));
adminRouter.post('/waitlist/:id/book', schedule.book);
adminRouter.delete('/waitlist/:id', (req, res) => {
  db.prepare('DELETE FROM waitlist WHERE id=?').run(Number(req.params.id));
  res.json({ok:true});
});
adminRouter.use('/vehicules/:id/booklet', booklet.router);

adminRouter.patch('/appointments/:id', async (req, res) => {
  const id = Number(req.params.id);
  const status = req.body && req.body.status;
  if (!['en_attente', 'confirme', 'annule'].includes(status)) { res.status(400).json({ error: 'bad_status' }); return; }
  const info = db.prepare("UPDATE appointments SET attendance=CASE WHEN status=? THEN attendance ELSE '' END, status=? WHERE id=?").run(status,status,id);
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
      services = ?, message = ?, pret = ?, date = ?, creneau = ?, flexible = ?, contactpref = ?,
      attendance = CASE WHEN date=? AND creneau=? AND nom=? AND tel=? THEN attendance ELSE '' END,
      client_verified = CASE WHEN nom=? AND tel=? AND email=? THEN client_verified ELSE 0 END
    WHERE id = ?
  `).run(
    str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(),
    str(b.marque).trim(), str(b.modele).trim(), str(b.annee).trim(), str(b.km).trim(), str(b.immat).trim(),
    JSON.stringify(services), str(b.message).trim(), b.pret ? 1 : 0,
    str(b.date).trim(), str(b.creneau).trim(), b.flexible ? 1 : 0, str(b.contactpref).trim(),
    str(b.date).trim(), str(b.creneau).trim(), str(b.nom).trim(), str(b.tel).trim(),
    str(b.nom).trim(), str(b.tel).trim(), str(b.email).trim(), id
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
  if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(clientId)) return res.sendStatus(404);
  const info = db.prepare('UPDATE appointments SET client_id = ?,client_verified=1 WHERE id = ?').run(clientId, id);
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
  if (/^\d+$/.test(km)) db.prepare('UPDATE vehicules SET km = ? WHERE id = ? AND (km = ? OR CAST(km AS INTEGER) < ?)').run(km, vehiculeId, '', Number(km));
}

function createDoc(table, req, res, defaultStatut) {
  const clientId = Number(req.params.id);
  const b = req.body || {};
  if (!trade.validLines(b.items,res)) return;
  const items = toItemsArray(b.items);
  if (items.length === 0) { res.status(400).json({ error: 'missing_items' }); return; }
  const vehiculeId = b.vehiculeId ? Number(b.vehiculeId) : null;
  if (vehiculeId && !db.prepare('SELECT 1 FROM vehicules WHERE id=? AND client_id=?').get(vehiculeId,clientId)) {
    return res.status(400).json({error:'invalid_vehicle'});
  }
  const km = vehiculeId ? String(b.vehiculeKm ?? '').trim() : '';
  if (!/^\d{0,8}$/.test(km)) return res.status(400).json({error:'invalid_km'});
  const date = str(b.date).trim() || schedule.iso(new Date());
  const invoice=table==='invoices';
  const due=invoice ? deadline(date,b.dueDate) : null;
  if (due===false) return res.status(400).json({error:'invalid_due_date'});
  const discount = toDiscount(b);
  const result = db.prepare(`
    INSERT INTO ${table} (client_id, vehicule_id, date, statut, items, discount_type, discount_value, vehicule_km${invoice?',due_date':''}) VALUES (?, ?, ?, ?, ?, ?, ?, ?${invoice?',?':''})
  `).run(clientId, vehiculeId, date, defaultStatut, JSON.stringify(items), discount.type, discount.value, km,...(invoice?[due]:[]));
  applyVehiculeKm(vehiculeId, km);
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
  let km = existing.vehicule_km;
  let date = existing.date;
  let discountType = existing.discount_type;
  let discountValue = existing.discount_value;
  if (b.items !== undefined) {
    if (!trade.validLines(b.items,res)) return;
    const newItems = toItemsArray(b.items);
    if (newItems.length === 0) { res.status(400).json({ error: 'missing_items' }); return; }
    items = JSON.stringify(newItems);
    vehiculeId = b.vehiculeId ? Number(b.vehiculeId) : null;
    if (vehiculeId && !db.prepare('SELECT 1 FROM vehicules WHERE id=? AND client_id=?').get(vehiculeId,existing.client_id)) {
      return res.status(400).json({error:'invalid_vehicle'});
    }
    if (b.vehiculeKm !== undefined || vehiculeId !== existing.vehicule_id) km = vehiculeId ? String(b.vehiculeKm ?? '').trim() : '';
    if (!/^\d{0,8}$/.test(km ?? '')) return res.status(400).json({error:'invalid_km'});
    date = str(b.date).trim() || existing.date;
    const discount = toDiscount(b);
    discountType = discount.type;
    discountValue = discount.value;
  }

  const invoice=table==='invoices';
  const due=invoice && (b.dueDate!==undefined || date!==existing.date)
    ? deadline(date,b.dueDate===undefined ? existing.due_date : b.dueDate) : existing.due_date;
  if (due===false) return res.status(400).json({error:'invalid_due_date'});
  db.prepare(`UPDATE ${table} SET statut = ?, items = ?, vehicule_id = ?, date = ?, discount_type = ?, discount_value = ?, vehicule_km = ?${invoice?',due_date=?':''} WHERE id = ?`)
    .run(statut, items, vehiculeId, date, discountType, discountValue, km,...(invoice?[due]:[]),id);
  if (km !== existing.vehicule_km || vehiculeId !== existing.vehicule_id) applyVehiculeKm(vehiculeId, km);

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
  if (!trade.validLines(req.body?.items,res)) return;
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
  const permissions = req.body?.permissions ?? access.initial;
  if (!access.valid(permissions)) return res.status(400).json({error:'invalid_permissions'});
  const { username, password } = req.body || {};
  const uname = str(username).trim();
  if (!uname || !password || String(password).length < 8) { res.status(400).json({ error: 'invalid_input' }); return; }
  const exists = db.prepare('SELECT id FROM admin_users WHERE username = ?').get(uname);
  if (exists) { res.status(409).json({ error: 'username_taken' }); return; }
  const { hash, salt } = auth.hashPassword(password);
  const createdAt = new Date().toISOString();
  const result = db.prepare(`
    INSERT INTO admin_users (username, password_hash, password_salt, created_at, permissions) VALUES (?, ?, ?, ?, ?)
  `).run(uname, hash, salt, createdAt, JSON.stringify([...new Set(permissions)]));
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
