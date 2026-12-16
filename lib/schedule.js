const db = require('./db');
const state = require('./state');
const {windows,clock} = require('./website');

function iso(date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}

function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    iso(new Date(date + 'T12:00:00')) === date;
}

function interval(label) {
  const times = Array.from(label.matchAll(/(\d{1,2})\s*[h:]\s*(\d{2})?/gi),
    m => Number(m[1]) * 60 + Number(m[2] || 0));
  return [times[0], times[1] > times[0] ? times[1] : times[0] + 60];
}

function overlaps(x, y) {
  const [a,b] = interval(x);
  const [c,d] = interval(y);
  return x === y || (a < d && c < b);
}

function hoursForDate(date,status) {
  if (!validDate(date) || (status.mode==='vacation' && date<=status.vacationUntil) ||
      (status.mode==='closed_today' && status.closedTodayDate===date)) return [];
  return windows(new Date(date+'T12:00:00').getDay());
}

// Fill holes between two appointments first, then extend a block. In an
// empty half-day favour its edges, keeping the remaining time contiguous.
function recommend(free,busy,hours) {
  const booked=busy.map(interval);
  const ranked=free.map(slot=>{
    const [start,end]=interval(slot);
    const left=booked.some(([,b])=>b===start);
    const right=booked.some(([a])=>a===end);
    const edge=hours.some(([a,b])=>start===a || end===b);
    return {slot,score:3*(Number(left)+Number(right))+Number(edge)};
  }).sort((a,b)=>b.score-a.score);
  return ranked.filter(x=>x.score===ranked[0].score).slice(0,3).map(x=>x.slot);
}

// All slot checks use garage time, including reservations from another time zone.
function availability(date, now = new Date(), status = state.getSiteStatus(), moving = null) {
  const hours=hoursForDate(date,status);
  const closed = date<iso(now) || !hours.length;
  const result = { date, closed, available: [], taken: [], recommended: [] };
  if (closed) return result;
  const busy = state.getTakenSlots(date,moving?.id);
  const [start,end] = moving ? interval(moving.creneau) : [];
  const duration = end-start;
  const choices = new Map();
  for (const [opening,closing] of hours) {
    for (let t=opening; t<closing; t+=60) {
      const finish=duration ? t+duration : closing-t<120 ? closing : t+60;
      if (finish>closing) break;
      choices.set(t,clock(t)+' – '+clock(finish));
      if (finish===closing) break;
    }
    if (start>=opening && end<=closing) choices.set(start,moving.creneau);
  }
  for (const [minute,slot] of [...choices].sort((a,b)=>a[0]-b[0])) {
    if (date===iso(now) && minute<=now.getHours()*60+now.getMinutes()) continue;
    result[busy.some(x => overlaps(x, slot)) ? 'taken' : 'available'].push(slot);
  }
  result.recommended=recommend(result.available,busy,hours);
  return result;
}

function publicStatus(now=new Date()) {
  const status=state.getSiteStatus(), today=iso(now);
  const time=now.getHours()*60+now.getMinutes();
  const active=hoursForDate(today,status).find(([a,b])=>a<=time && time<b);
  const info={open:!!active,text:active?'Ouvert jusqu’à '+clock(active[1]):'Fermé',override:false};
  if (status.mode==='vacation' && today<=status.vacationUntil) {
    info.override=true;
    info.text='Atelier en vacances jusqu’au '+new Date(status.vacationUntil+'T12:00:00').toLocaleDateString('fr-FR')+' inclus';
  } else if (status.mode==='closed_today' && status.closedTodayDate===today) {
    info.override=true;
    info.text='Atelier exceptionnellement fermé aujourd’hui';
  }
  let totalAvailable=0;
  const d=new Date(today+'T12:00:00');
  for (let i=0;i<=7;i++,d.setDate(d.getDate()+1)) {
    const date=iso(d);
    if (i<7) totalAvailable+=availability(date,now,status).available.length;
    if (info.text!=='Fermé') continue;
    const next=hoursForDate(date,status).find(([a])=>i || a>time);
    if (next) info.text='Fermé · réouverture '+(i===0?'aujourd’hui':i===1?'demain':d.toLocaleDateString('fr-FR',{weekday:'long'}))+' à '+clock(next[0]);
  }
  return {...status,today,day:now.getDay(),info,totalAvailable};
}

function requestFields(b) {
  const data = {};
  for (const key of ['nom','tel','email','marque','modele','annee','km','immat','message','date','creneau','contactpref']) {
    data[key] = typeof b[key] === 'string' ? b[key].trim() : '';
  }
  data.services = Array.isArray(b.services) ? b.services.filter(s => typeof s === 'string' && s.trim()) : [];
  data.pret = !!b.pret;
  data.flexible = !!b.flexible;
  return data;
}

function createAppointment(data, status, assignedId) {
  const match = assignedId ? {id:assignedId} : state.findMatchingClient(data.tel, data.email, data.nom);
  const result = db.prepare(
    'INSERT INTO appointments (created_at,nom,tel,email,marque,modele,annee,km,immat,services,message,pret,date,creneau,flexible,contactpref,status,client_id,client_verified) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(new Date().toISOString(),data.nom,data.tel,data.email,data.marque,data.modele,data.annee,data.km,data.immat,
    JSON.stringify(data.services),data.message,+data.pret,data.date,data.creneau,+data.flexible,
    data.contactpref,status,match?.id ?? null,assignedId ? 1 : 0);
  state.bumpVersion();
  return { id: result.lastInsertRowid, matchedClientId: match?.id ?? null };
}

function submit(req, res, admin = false) {
  const b = req.body || {};
  const data = requestFields(b);
  if (!data.nom || !data.tel || (!admin && !data.email) || !validDate(data.date) || !data.creneau || !data.services.length) {
    return res.status(400).json({error:'missing_fields'});
  }
  if (b.waitlist === true) {
    const phone = data.tel.replace(/\D/g,'').replace(/^(?:00)?33(?=\d{9}$)/,'0');
    if (!phone) return res.status(400).json({error:'phone'});
    const day = availability(data.date);
    if (!day.taken.includes(data.creneau) && !(admin && day.available.includes(data.creneau))) {
      return res.status(409).json({error:'slot_changed'});
    }
    db.prepare('INSERT INTO waitlist (created_at,phone,date,slot,details) VALUES(?,?,?,?,?) ON CONFLICT(phone,date,slot) DO NOTHING')
      .run(new Date().toISOString(), phone, data.date, data.creneau, JSON.stringify(data));
    return res.status(201).json({waitlist:true});
  }
  if (!admin && !availability(data.date).available.includes(data.creneau)) {
    return res.status(409).json({error:'slot_changed'});
  }
  const status = admin ? (['en_attente','confirme','annule'].includes(b.status) ? b.status : 'confirme') : 'en_attente';
  const assignedId=admin && b.clientId ? Number(b.clientId) : null;
  if (assignedId && (!req.access.permissions.includes('clients') || !db.prepare('SELECT 1 FROM clients WHERE id=?').get(assignedId))) {
    return res.status(403).json({error:'invalid_client'});
  }
  const result = createAppointment(data,status,assignedId);
  if (!req.access?.permissions.includes('clients')) delete result.matchedClientId;
  return res.status(201).json(result);
}

function suggestions(row, getDay) {
  const data = JSON.parse(row.details);
  const choices = [];
  let expired = true;
  const day = new Date(data.date+'T12:00:00');
  for (let i=0; i<(data.flexible ? 7 : 1); i++,day.setDate(day.getDate()+1)) {
    const date = iso(day);
    const slots = getDay(date);
    if (slots.taken.includes(data.creneau)) expired = false;
    if (slots.available.includes(data.creneau)) {
      choices.push(date);
      expired = false;
    }
  }
  return {...data, id:row.id, createdAt:row.created_at, choices, expired};
}

function waitlist() {
  const cache = new Map();
  const now = new Date(), status = state.getSiteStatus();
  const getDay = date => {
    if (!cache.has(date)) cache.set(date, availability(date,now,status));
    return cache.get(date);
  };
  const rows = db.prepare('SELECT * FROM waitlist ORDER BY id').all().map(row => suggestions(row, getDay));
  const order = x => x.choices.includes(x.date) ? 0 : x.choices.length ? 1 : x.expired ? 3 : 2;
  return rows.sort((a,b) => order(a)-order(b) || a.id-b.id);
}

function book(req, res) {
  const id = Number(req.params.id);
  const date = req.body?.date;
  let result;
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM waitlist WHERE id=?').get(id);
    const entry = row && suggestions(row, availability);
    if (!entry || !entry.choices.includes(date)) {
      db.exec('ROLLBACK');
      return res.status(409).json({error:'slot_changed'});
    }
    result = createAppointment({...entry,date}, 'confirme');
    db.prepare('DELETE FROM waitlist WHERE id=?').run(id);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  if (!req.access?.permissions.includes('clients')) delete result.matchedClientId;
  res.status(201).json(result);
}

function movable(id) {
  return db.prepare("SELECT id,date,creneau,status FROM appointments WHERE id=? AND status IN ('en_attente','confirme') AND attendance=''").get(id);
}
function moveSlots(req,res) {
  const row=movable(Number(req.params.id));
  if (!row) return res.status(409).json({error:'appointment_changed'});
  if (!validDate(req.query.date)) return res.status(400).json({error:'invalid_date'});
  res.json(availability(req.query.date,new Date(),state.getSiteStatus(),row));
}
function move(req,res) {
  const {date,creneau,previous}=req.body || {};
  if (!validDate(date) || typeof creneau!=='string') return res.status(400).json({error:'invalid_slot'});
  // Check again under a write lock, even if the calendar was up to date at drop time.
  db.exec('BEGIN IMMEDIATE');
  try {
    const row=movable(Number(req.params.id));
    if (!row || row.date!==previous?.date || row.creneau!==previous?.creneau || row.status!==previous?.status) {
      db.exec('ROLLBACK');
      return res.status(409).json({error:'appointment_changed'});
    }
    if (!availability(date,new Date(),state.getSiteStatus(),row).available.includes(creneau)) {
      db.exec('ROLLBACK');
      return res.status(409).json({error:'slot_changed'});
    }
    db.prepare('UPDATE appointments SET date=?,creneau=?,reminder_sent=0 WHERE id=?').run(date,creneau,row.id);
    state.bumpVersion();
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  res.json({ok:true});
}

module.exports = { availability, publicStatus, submit, waitlist, book, validDate, iso, interval, moveSlots, move };
