const crypto = require('node:crypto');
const db = require('./db');
const { iso, validDate } = require('./schedule');
const state = require('./state');
const router = require('express').Router({ mergeParams: true });
const digest = value => crypto.createHash('sha256').update(value).digest('hex');

function booklet(v, admin) {
  const entries = db.prepare('SELECT * FROM maintenance WHERE vehicule_id=? ORDER BY date DESC,id DESC').all(v.id)
    .map(e => ({
      ...(admin ? {id:e.id} : {}), date:e.date, label:e.label, km:e.km, notes:e.notes, revision:!!e.revision
    }));
  const last = entries.find(e => e.revision);
  const lastDate = [v.derniere_revision || '', last?.date || ''].sort().pop();
  const invoices = db.prepare('SELECT id,date,items,vehicule_km FROM invoices WHERE vehicule_id=? AND client_id=?').all(v.id,v.client_id);
  for (const inv of invoices) {
    const labels = state.parseJsonSafe(inv.items,[]).filter(i => !i.deferred).map(i => i.label);
    if (labels.length) entries.push({date:inv.date, label:labels.join(' · '), km:inv.vehicule_km, invoice:true,
      ...(admin ? {invoiceId:inv.id} : {})});
  }
  entries.sort((a,b) => b.date.localeCompare(a.date));
  const result = {
    vehicle:[v.marque,v.modele].filter(Boolean).join(' '), plate:v.immat, km:v.km,
    ct:v.prochain_ct, lastRevision:lastDate, nextRevision:state.nextRevision(lastDate), entries
  };
  if (admin) {
    result.expires = db.prepare('SELECT expires FROM booklet_links WHERE vehicule_id=? AND expires>?').get(v.id,Date.now())?.expires || null;
  }
  return result;
}

router.use((req,res,next) => {
  req.vehicle = db.prepare('SELECT * FROM vehicules WHERE id=?').get(Number(req.params.id));
  if (!req.vehicle) return res.sendStatus(404);
  next();
});
router.get('/', (req,res) => res.json(booklet(req.vehicle,true)));
router.post('/link', (req,res) => {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now()+30*86400000;
  db.prepare('INSERT OR REPLACE INTO booklet_links (vehicule_id,digest,expires) VALUES (?,?,?)')
    .run(req.vehicle.id,digest(token),expires);
  res.json({token,expires});
});
router.delete('/link', (req,res) => {
  db.prepare('DELETE FROM booklet_links WHERE vehicule_id=?').run(req.vehicle.id);
  res.json({ok:true});
});

function save(req,res) {
  const b = req.body || {};
  const km = String(b.km ?? '').trim();
  const label = typeof b.label === 'string' ? b.label.trim() : '';
  const notes = typeof b.notes === 'string' ? b.notes.trim() : '';
  if (!label || label.length>180 || notes.length>1500 || !validDate(b.date) || b.date>iso(new Date()) || !/^\d{0,8}$/.test(km)) {
    return res.status(400).json({error:'invalid_entry'});
  }
  const args = [b.date,label,km,notes,Number(b.revision === true),req.vehicle.id];
  if (req.params.entry) {
    const update = db.prepare('UPDATE maintenance SET date=?,label=?,km=?,notes=?,revision=? WHERE vehicule_id=? AND id=?')
      .run(...args,Number(req.params.entry));
    if (!update.changes) return res.sendStatus(404);
  } else {
    db.prepare('INSERT INTO maintenance (date,label,km,notes,revision,vehicule_id) VALUES (?,?,?,?,?,?)').run(...args);
  }
  if (km && (!req.vehicle.km || Number(km)>Number(req.vehicle.km))) {
    db.prepare('UPDATE vehicules SET km=? WHERE id=?').run(km,req.vehicle.id);
  }
  res.json({ok:true});
}

router.post('/entries', save);
router.patch('/entries/:entry', save);
router.delete('/entries/:entry', (req,res) => {
  const info = db.prepare('DELETE FROM maintenance WHERE vehicule_id=? AND id=?').run(req.vehicle.id,Number(req.params.entry));
  if (!info.changes) return res.sendStatus(404);
  res.json({ok:true});
});

function readShared(req,res) {
  const token = req.body?.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(404);
  const v = db.prepare('SELECT v.* FROM vehicules v JOIN booklet_links b ON v.id=b.vehicule_id WHERE b.digest=? AND b.expires>?')
    .get(digest(token),Date.now());
  if (!v) return res.sendStatus(404);
  res.json(booklet(v,false));
}

module.exports = {router,readShared};
