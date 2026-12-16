const db=require('./db');
const {randomBytes}=require('node:crypto');
const {iso}=require('./calendar');
const clean=value=>typeof value==='string'?value.trim():'';
function drivers(clientId) {
  const links=db.prepare('SELECT vehicle_id FROM driver_vehicles d JOIN vehicules v ON d.vehicle_id=v.id WHERE driver_id=? AND v.client_id=?');
  return db.prepare('SELECT id,name,phone,revision FROM drivers WHERE client_id=? ORDER BY name').all(clientId)
    .map(row=>({...row,vehicles:links.all(row.id,clientId).map(x=>x.vehicle_id)}));
}
function changeDriver(id,b,res,remove) {
  const name=clean(b?.name),phone=clean(b?.phone);
  const driver=Number(b?.id || 0);
  if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(id)) return res.sendStatus(404);
  if (driver || remove) {
    const row=db.prepare('SELECT revision FROM drivers WHERE client_id=? AND id=?').get(id,driver);
    if (!row) return res.sendStatus(404);
    if (row.revision!==b.revision) return res.status(409).json({error:'driver_changed'});
    if (remove) {
      db.prepare('DELETE FROM drivers WHERE id=? AND client_id=?').run(driver,id);
      return res.json({ok:true});
    }
  }
  if (!name || name.length>90 || phone.length>30 || !Array.isArray(b.vehicles) || b.vehicles.length>100)
    return res.status(400).json({error:'invalid_driver'});
  const selected=new Set(b.vehicles);
  const owned=db.prepare('SELECT 1 FROM vehicules WHERE id=? AND client_id=?');
  for(const v of selected) if (!Number.isSafeInteger(v) || !owned.get(v,id)) return res.status(400).json({error:'invalid_vehicle'});
  if (!driver && db.prepare('SELECT COUNT(*) AS n FROM drivers WHERE client_id=?').get(id).n>=30)
    return res.status(400).json({error:'limit'});
  db.exec('BEGIN IMMEDIATE');
  try {
    let saved=driver;
    if (driver) {
      const updated=db.prepare('UPDATE drivers SET name=?,phone=?,revision=revision+1 WHERE id=? AND client_id=? AND revision=?')
        .run(name,phone,driver,id,b.revision);
      if (!updated.changes) {
        db.exec('ROLLBACK');
        return res.status(409).json({error:'driver_changed'});
      }
      db.prepare('DELETE FROM driver_vehicles WHERE driver_id=?').run(driver);
    } else saved=db.prepare('INSERT INTO drivers(client_id,name,phone) VALUES(?,?,?)').run(id,name,phone).lastInsertRowid;
    const link=db.prepare('INSERT INTO driver_vehicles(driver_id,vehicle_id) VALUES(?,?)');
    for (const v of selected) link.run(saved,v);
    db.exec('COMMIT');
    res.status(driver?200:201).json({id:saved});
  } catch(e) {db.exec('ROLLBACK');throw e;}
}
function program() {
  const row=db.prepare('SELECT enabled,goal,reward FROM referral_program WHERE id=1').get();
  return {...row,enabled:!!row.enabled};
}
function configure(req,res) {
  const {enabled,goal,reward}=req.body || {};
  if (typeof enabled!=='boolean' || !Number.isInteger(goal) || goal<1 || goal>100 ||
      (enabled && !clean(reward)) || clean(reward).length>180) return res.status(400).json({error:'invalid_program'});
  db.prepare('UPDATE referral_program SET enabled=?,goal=?,reward=? WHERE id=1').run(+enabled,goal,clean(reward));
  res.json({ok:true});
}
function codeFor(id) {
  const code=db.prepare('SELECT code FROM referral_codes WHERE client_id=?').get(id);
  if (code) return code.code;
  const make=db.prepare('INSERT OR IGNORE INTO referral_codes(client_id,code) VALUES(?,?)');
  make.run(id,'PAR-'+randomBytes(6).toString('hex').toUpperCase());
  return db.prepare('SELECT code FROM referral_codes WHERE client_id=?').get(id)?.code;
}
function hasPaid(id) {
  return !!db.prepare("SELECT 1 FROM invoices WHERE client_id=? AND statut='payée' LIMIT 1").get(id);
}
function sponsor(id) {
  return db.prepare('SELECT sponsor_id FROM referrals WHERE client_id=?').get(id)?.sponsor_id;
}
function referral(id,settings,admin=false) {
  if (!settings.enabled) return null;
  const who=sponsor(id);
  const children=db.prepare(`SELECT r.client_id AS id,r.date,
    EXISTS(SELECT 1 FROM invoices i WHERE i.client_id=r.client_id AND i.statut='payée') AS qualified
    FROM referrals r WHERE sponsor_id=? ORDER BY r.date DESC`).all(id);
  const awards=db.prepare('SELECT date,cost,reward FROM referral_awards WHERE client_id=? ORDER BY id DESC').all(id);
  const qualified=children.filter(x=>x.qualified).length;
  const spent=awards.reduce((n,x)=>n+x.cost,0);
  const credit=Math.max(0,qualified-spent);
  return {...settings,code:settings.enabled?codeFor(id):null,joined:!!who,canJoin:!who && !hasPaid(id),
    total:children.length,qualified,credit,available:Math.floor(credit/settings.goal),awards,
    ...(admin?{sponsorId:who,children}:{})};
}
function createsLoop(id,parent) {
  const seen=new Set([id]);
  while (parent) {
    if (seen.has(parent)) return true;
    seen.add(parent);
    parent=sponsor(parent);
  }
  return false;
}
function link(id,code,res) {
  if (!program().enabled) return res.status(409).json({error:'disabled'});
  if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(id)) return res.sendStatus(404);
  const parent=db.prepare('SELECT client_id FROM referral_codes WHERE code=?').get(clean(code).toUpperCase())?.client_id;
  if (!parent || createsLoop(id,parent)) return res.status(400).json({error:'invalid_code'});
  if (hasPaid(id) || sponsor(id)) return res.status(409).json({error:'already_joined'});
  db.prepare('INSERT INTO referrals(client_id,sponsor_id,date) VALUES(?,?,?)').run(id,parent,iso(new Date()));
  res.json({ok:true});
}
function award(req,res) {
  const id=Number(req.params.id), b=req.body || {};
  if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(id)) return res.sendStatus(404);
  db.exec('BEGIN IMMEDIATE');
  try {
    const r=referral(id,program());
    if (!r?.available || b.count!==r.awards.length || b.goal!==r.goal || b.reward!==r.reward) {
      db.exec('ROLLBACK');
      return res.status(409).json({error:'unavailable'});
    }
    db.prepare('INSERT INTO referral_awards(client_id,date,cost,reward) VALUES(?,?,?,?)')
      .run(id,iso(new Date()),r.goal,r.reward);
    db.exec('COMMIT');
    res.json({ok:true});
  } catch(e) {db.exec('ROLLBACK');throw e;}
}
function merge(keep,source) {
  // Retain distinct referrals, never credit the surviving client for referring themselves.
  const parent=db.prepare(`SELECT sponsor_id AS id,date FROM referrals WHERE client_id IN (?,?)
    AND sponsor_id NOT IN (?,?) ORDER BY client_id=? DESC LIMIT 1`).get(keep,source,source,keep,keep);
  db.prepare('DELETE FROM referrals WHERE client_id IN (?,?)').run(keep,source);
  db.prepare('UPDATE referrals SET sponsor_id=? WHERE sponsor_id=?').run(keep,source);
  if (parent && !createsLoop(keep,parent.id)) {
    db.prepare('INSERT INTO referrals(client_id,sponsor_id,date) VALUES(?,?,?)').run(keep,parent.id,parent.date);
  }
  for(const table of ['drivers','workshop_papers','referral_awards'])
    db.prepare('UPDATE '+table+' SET client_id=? WHERE client_id=?').run(keep,source);
  db.prepare('UPDATE OR IGNORE referral_codes SET client_id=? WHERE client_id=?').run(keep,source);
}
function enrich(data) {
  const perms=data.access.permissions;
  const config=program();
  if (perms.includes('settings') || perms.includes('billing')) data.referralProgram=config;
  for (const c of data.clients) {
    c.drivers=drivers(c.id);
    if (perms.includes('billing')) c.referral=referral(c.id,config,true);
  }
  return data;
}
function install(router) {
  router.put('/referral-program',configure);
  router.post('/clients/:id/sponsor',(req,res)=>link(Number(req.params.id),req.body?.code,res));
  router.delete('/clients/:id/sponsor',(req,res)=>{
    const id=Number(req.params.id);
    if (hasPaid(id)) return res.status(409).json({error:'already_paid'});
    db.prepare('DELETE FROM referrals WHERE client_id=?').run(id);
    res.json({ok:true});
  });
  router.post('/clients/:id/reward',award);
  router.post('/clients/:id/drivers',(req,res)=>changeDriver(Number(req.params.id),req.body,res,false));
  router.delete('/clients/:id/drivers/:driver',(req,res)=>changeDriver(Number(req.params.id),
    {...req.body,id:req.params.driver},res,true));
}
module.exports={install,drivers,changeDriver,program,referral,link,merge,enrich};
