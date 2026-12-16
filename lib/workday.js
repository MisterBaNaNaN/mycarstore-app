const {createHash}=require('node:crypto');
const db=require('./db');
const {iso,validDate}=require('./schedule');

// A check belongs to the current version of a task on this Paris calendar day.
// A rescheduled vehicle or a revised quote needs another look.
function taskKey(type,row,today) {
  const values=type==='appointment'
    ? [row.creneau,row.status,row.nom,row.immat,row.marque,row.modele,row.services,row.message]
    : [row.client_id,row.vehicule_id,row.items,row.discount_type,row.discount_value];
  return createHash('sha256').update(JSON.stringify([today,type,row.id,row.date,...values])).digest('hex');
}
function source(type,today,id) {
  const sql=type==='appointment'
    ? "SELECT * FROM appointments WHERE date=? AND status IN ('en_attente','confirme') AND attendance<>'absent'"
    : "SELECT * FROM quotes WHERE date<=? AND statut='envoyé'";
  if (id!==undefined) return db.prepare(sql+' AND id=?').get(today,id);
  return db.prepare(sql).all(today);
}
function checklist(type,today,checked) {
  return source(type,today).map(row=>{
    const key=taskKey(type,row,today);
    return {id:row.id,key,done:checked.has(key)};
  });
}
function check(req,res) {
  const {kind,id}=req.params;
  const {key,done}=req.body || {};
  if (typeof done!=='boolean' || typeof key!=='string') return res.status(400).json({error:'invalid_task'});
  const today=iso(new Date());
  const date=kind==='appointment' && req.body.date===nextDay(today)?req.body.date:today;
  const row=source(kind,date,Number(id));
  if (!row || taskKey(kind,row,date)!==key) return res.status(409).json({error:'task_changed'});
  db.prepare('DELETE FROM daily_checks WHERE day<?').run(today);
  if (done) db.prepare('INSERT OR IGNORE INTO daily_checks(task,day) VALUES(?,?)').run(key,date);
  else db.prepare('DELETE FROM daily_checks WHERE task=?').run(key);
  res.json({ok:true});
}

function parts(req,res) {
  const id=Number(req.params.id), part=Number(req.params.part);
  const a=db.prepare('SELECT status,attendance FROM appointments WHERE id=?').get(id);
  if (!a) return res.sendStatus(404);
  if (a.status==='annule' || a.attendance==='absent') return res.status(409).json({error:'appointment_changed'});
  if (req.method==='POST') {
    const label=typeof req.body?.label==='string'?req.body.label.trim().replace(/\s+/g,' '):'';
    if (!label || label.length>120) return res.status(400).json({error:'invalid_label'});
    const rows=db.prepare('SELECT label FROM appointment_parts WHERE appointment_id=?').all(id);
    if (rows.some(p=>p.label.toLowerCase()===label.toLowerCase())) return res.status(409).json({error:'duplicate_part'});
    const added=db.prepare('INSERT INTO appointment_parts(appointment_id,label) VALUES(?,?)').run(id,label);
    return res.status(201).json({id:added.lastInsertRowid});
  }
  let result;
  if (req.method==='DELETE') {
    result=db.prepare('DELETE FROM appointment_parts WHERE id=? AND appointment_id=?').run(part,id);
  } else {
    const {received,previous}=req.body || {};
    if (typeof received!=='boolean' || !(previous===null || validDate(previous))) return res.status(400).json({error:'invalid_part'});
    result=db.prepare('UPDATE appointment_parts SET received_on=? WHERE id=? AND appointment_id=? AND received_on IS ?')
      .run(received?iso(new Date()):null,part,id,previous);
  }
  if (!result.changes) return res.status(409).json({error:'part_changed'});
  res.json({ok:true});
}

// Compare concrete labels conservatively, retaining position, side and component.
// Exclude labour, diagnostics without a fault and routine maintenance.
function repairKey(label) {
  if (typeof label!=='string') return '';
  const plain=label.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('œ','oe')
    .replace(/[^a-z0-9]+/g,' ').trim();
  if (/\b(vidanges?|revisions?|entretiens?|nettoyages?|permutations?|equilibrages?|montage pneus?|filtres? (a |d )?(huile|air|pollen|habitacle|gasoil|carburant))\b/.test(plain)) return '';
  const tokens=plain.replace(/\b(main d oeuvre|main oeuvre|m o)\b/g,' ')
    .split(/\s+/).filter(w=>!['','mo','et','du','des','de','la','le','les','d','un','une','l','a','au','sur','changement','remplacement','remplacer','reparation','reparer','pose','depose','forfait'].includes(w))
    .map(w=>w.length>4?w.replace(/s$/,''):w);
  if (!tokens.some(w=>/[a-z]{3}/.test(w) && !['piece','diver','fourniture','consommable','diagnostic','diag','panne','test','controle','technique','pneu','pneumatique','huile','filtre','atelier','mecanique','prestation','intervention','autre','accessoire','avant','arriere'].includes(w))) return '';
  return tokens.join(' ');
}
function repeatedRepairs(clients,today) {
  const first=new Date(today+'T12:00:00');
  first.setDate(first.getDate()-179);
  const since=iso(first);
  const owners=new Map();
  for (const c of clients) for (const v of c.vehicules) owners.set(v.id,c.id);
  const groups=new Map();
  function add(vehicle,date,label,km,invoiceId) {
    if (!owners.has(vehicle) || !validDate(date) || date<since || date>today) return;
    const match=repairKey(label);
    if (!match) return;
    const key=vehicle+'|'+match;
    if (!groups.has(key)) groups.set(key,{vehicleId:vehicle,days:new Map()});
    const {days}=groups.get(key);
    // A handwritten entry and its corresponding invoice count as one visit.
    if (!days.has(date) || invoiceId) days.set(date,{date,label,km,invoiceId});
  }
  const entries=db.prepare('SELECT vehicule_id,date,label,km FROM maintenance WHERE revision=0 AND date BETWEEN ? AND ?').all(since,today);
  for (const m of entries) add(m.vehicule_id,m.date,m.label,m.km,null);
  for (const c of clients) for (const i of c.invoices) {
    if (owners.get(i.vehiculeId)!==c.id || !Array.isArray(i.items)) continue;
    for (const line of i.items) if (line && !line.deferred) add(i.vehiculeId,i.date,line.label,i.vehiculeKm,i.id);
  }
  const result=[];
  for (const {vehicleId,days} of groups.values()) {
    if (days.size<2) continue;
    const visits=[...days.values()].sort((a,b)=>b.date.localeCompare(a.date));
    result.push({clientId:owners.get(vehicleId),vehicleId,visits});
  }
  return result.sort((a,b)=>b.visits[0].date.localeCompare(a.visits[0].date));
}
function nextDay(today) {
  const d=new Date(today+'T12:00:00');
  d.setDate(d.getDate()+1);
  return iso(d);
}
function enrich(data) {
  const can=key=>data.access.permissions.includes(key);
  const today=data.today;
  const checked=new Set(db.prepare('SELECT task FROM daily_checks WHERE day>=?').all(today).map(r=>r.task));
  data.tasks={appointments:[],quotes:[]};
  if (can('agenda')) {
    data.tasks.appointments=checklist('appointment',today,checked);
    data.tomorrow=nextDay(today);
    data.tasks.tomorrow=checklist('appointment',data.tomorrow,checked);
    const appointments=new Map(data.appointments.map(a=>[a.id,a]));
    for (const a of data.appointments) a.parts=[];
    for (const p of db.prepare('SELECT * FROM appointment_parts ORDER BY id').all()) {
      appointments.get(p.appointment_id)?.parts.push({id:p.id,label:p.label,receivedOn:p.received_on});
    }
  }
  if (can('billing')) data.tasks.quotes=checklist('quote',today,checked);
  data.repeatedRepairs=can('clients')?repeatedRepairs(data.clients,today):[];
  return data;
}
module.exports={enrich,check,parts,repairKey,repeatedRepairs};
