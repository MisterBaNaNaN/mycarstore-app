const crypto = require('node:crypto');
const db = require('./db');
const household = require('./household');
const state = require('./state');
const {interval,iso,validDate} = require('./schedule');

function phase(a, now) {
  if (a.status !== 'confirme' || !validDate(a.date)) return '';
  const day = iso(now);
  if (a.date !== day) return a.date < day ? 'past' : '';
  const [start,end] = interval(a.creneau);
  const minutes = now.getHours()*60+now.getMinutes();
  return minutes >= end ? 'past' : minutes >= start ? 'started' : '';
}

function mark(req,res) {
  const {attendance,date,creneau} = req.body || {};
  if (!['','present','absent'].includes(attendance)) return res.status(400).json({error:'invalid_attendance'});
  const row = db.prepare('SELECT * FROM appointments WHERE id=?').get(Number(req.params.id));
  if (!row) return res.status(404).json({error:'not_found'});
  const when = phase(row,new Date());
  if (!when || (attendance==='absent' && when!=='past') || date!==row.date || creneau!==row.creneau) {
    return res.status(409).json({error:'check_slot'});
  }
  const info = db.prepare("UPDATE appointments SET attendance=? WHERE id=? AND status='confirme' AND date=? AND creneau=? AND attendance=?")
    .run(attendance,row.id,date,creneau,req.body.previous ?? '');
  if (!info.changes) return res.status(409).json({error:'check_slot'});
  res.json({ok:true});
}

const nameKey = s=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
  .split(/[^\p{L}\d]+/u).filter(Boolean).sort().join(' ');
function keys(c) {
  const tel = state.normTel(c.tel);
  const email = (c.email || '').trim().toLowerCase();
  const nom = nameKey(c.nom);
  return [['Téléphone',tel.length>=8 && tel],['E-mail',email.includes('@') && email],['Nom',nom.length>=3 && nom]];
}
function digest(x) {
  return crypto.createHash('sha256').update(JSON.stringify(x)).digest('hex');
}
function duplicates({clients,appointments}) {
  const index = new Map(), pairs = new Map(), revisions = new Map(), links = new Map();
  for (const a of appointments) {
    if (!links.has(a.clientId)) links.set(a.clientId,[]);
    links.get(a.clientId).push(a.id);
  }
  for (const c of clients) {
    revisions.set(c.id,digest([c,links.get(c.id)]));
    for (const [reason,value] of keys(c)) {
      if (!value) continue;
      const key = reason+'|'+value;
      const matches = index.get(key) || [];
      for (const other of matches) {
        const ids = [other,c.id].sort((a,b)=>a-b);
        const pairKey = ids.join('-');
        if (!pairs.has(pairKey)) pairs.set(pairKey,{ids,reasons:[],version:digest(ids.map(id=>revisions.get(id)))});
        pairs.get(pairKey).reasons.push(reason);
      }
      matches.push(c.id);
      index.set(key,matches);
    }
  }
  return [...pairs.values()].sort((a,b)=>b.reasons.length-a.reasons.length);
}

function merge(req,res) {
  const keepId = Number(req.params.id);
  const {sourceId,version} = req.body || {};
  db.exec('BEGIN IMMEDIATE');
  try {
    const data = state.getAdminState(req.access);
    const match = duplicates(data).find(p=>p.ids.includes(keepId) && p.ids.includes(sourceId));
    if (keepId===sourceId || !match || match.version!==version) {
      db.exec('ROLLBACK');
      return res.status(409).json({error:'stale_pair'});
    }
    const a = data.clients.find(c=>c.id===keepId);
    const b = data.clients.find(c=>c.id===sourceId);
    const notes = [];
    for (const [field,label] of Object.entries({nom:'Nom',tel:'Téléphone',email:'E-mail',adresse:'Adresse'})) {
      if (!a[field]) a[field]=b[field] || '';
      else if (b[field] && b[field]!==a[field]) notes.push(label+' · '+b[field]);
    }
    if (b.notes && b.notes!==a.notes) notes.push(b.notes);
    const joined = [a.notes,notes.length && ['Fiche fusionnée n° '+b.id,...notes].join('\n')].filter(Boolean).join('\n\n');
    const tags = JSON.stringify([...new Set([...a.tags,...b.tags])]);
    db.prepare('UPDATE clients SET created_at=?,nom=?,tel=?,email=?,adresse=?,tags=?,notes=? WHERE id=?')
      .run([a.createdAt,b.createdAt].sort()[0],a.nom,a.tel,a.email,a.adresse,tags,joined,keepId);
    // Keep distinct vehicle IDs so each existing shared link still covers only its original entries.
    for (const table of ['appointments','vehicules','quotes','invoices','communications','nps_responses']) {
      db.prepare('UPDATE '+table+' SET client_id=? WHERE client_id=?').run(keepId,sourceId);
    }
    // Neither existing login should silently gain access to another person's history.
    household.merge(keepId,sourceId);
    db.prepare('DELETE FROM portal_accounts WHERE client_id IN (?,?)').run(keepId,sourceId);
    db.prepare('DELETE FROM clients WHERE id=?').run(sourceId);
    db.exec('COMMIT');
    res.json({ok:true,clientId:keepId});
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function enrich(data,now=new Date()) {
  data.duplicates = data.access.permissions.includes('clients') ? duplicates(data) : [];
  for (const a of data.appointments) {
    a.phase=phase(a,now);
    if (!data.access.permissions.includes('clients')) a.clientId=null;
    const created=new Date(a.createdAt);
    if (Number.isFinite(created.getTime())) a.bookingDate=iso(created);
  }
  data.today=iso(now);
  if (data.clients.length) {
    const readings = db.prepare("SELECT id,vehicule_id,date,km FROM maintenance WHERE km<>''").all();
    const groups = new Map();
    for (const r of readings) {
      if (!groups.has(r.vehicule_id)) groups.set(r.vehicule_id,[]);
      groups.get(r.vehicule_id).push({id:r.id,date:r.date,km:r.km});
    }
    for (const c of data.clients) for (const v of c.vehicules) v.readings=groups.get(v.id) || [];
  }
  return data;
}

module.exports={enrich,merge,mark,phase};
