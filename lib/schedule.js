const db = require('./db');
const state = require('./state');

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

// All slot checks use garage time, including reservations from another time zone.
function availability(date, now = new Date(), status = state.getSiteStatus()) {
  const day = new Date(date + 'T12:00:00').getDay();
  const closed = !validDate(date) || day === 0 || date < iso(now) ||
    (status.mode === 'vacation' && date <= status.vacationUntil) ||
    (status.mode === 'closed_today' && status.closedTodayDate === date);
  const result = { date, closed, available: [], taken: [] };
  if (closed) return result;
  const busy = state.getTakenSlots(date);
  for (let h=9; h < (day === 6 ? 14 : 18); h++) {
    if (date === iso(now) && h*60 <= now.getHours()*60+now.getMinutes()) continue;
    const slot = h + 'h – ' + (h + 1) + 'h' + (h === 17 ? '30' : '');
    result[busy.some(x => overlaps(x, slot)) ? 'taken' : 'available'].push(slot);
  }
  return result;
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

function createAppointment(data, status) {
  const match = state.findMatchingClient(data.tel, data.email, data.nom);
  const result = db.prepare(
    'INSERT INTO appointments (created_at,nom,tel,email,marque,modele,annee,km,immat,services,message,pret,date,creneau,flexible,contactpref,status,client_id) ' +
    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(new Date().toISOString(),data.nom,data.tel,data.email,data.marque,data.modele,data.annee,data.km,data.immat,
    JSON.stringify(data.services),data.message,+data.pret,data.date,data.creneau,+data.flexible,
    data.contactpref,status,match?.id ?? null);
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
  const result = createAppointment(data, status);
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

module.exports = { availability, submit, waitlist, book, validDate, iso, interval };
