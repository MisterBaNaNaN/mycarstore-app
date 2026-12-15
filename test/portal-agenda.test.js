const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
process.env.DB_PATH=':memory:';
for(const k of Object.keys(process.env)) if(/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app=require('../server');
const db=require('../lib/db');
const auth=require('../lib/auth');
const {iso}=require('../lib/schedule');
let server,url,owner,employee;

test.before(async()=>{
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port+'/api';
  db.exec(`
    INSERT INTO admin_users(username,password_hash,password_salt,created_at,permissions) VALUES
    ('owner','x','x','2024-01-01',NULL),('tech','x','x','2024-01-01','["clients","agenda","billing"]');
    INSERT INTO clients(created_at,nom,tel,email,notes) VALUES
    ('2024-01-01','Aline','0611111111','a@example.org','INTERNE'),
    ('2024-01-02','Boris','0622222222','b@example.org','PRIVE');
    INSERT INTO vehicules (client_id,marque,immat,vin) VALUES (1,'410','AA-121-AA','INTERNE'),(2,'500','BB-122-AA','PRIVE');
    INSERT INTO invoices(client_id,vehicule_id,vehicule_km,date,statut,discount_type,discount_value,items) VALUES
    (1,1,'10521','2024-04-04','payée','percent',20,'[{"label":"A","qty":1,"price":90.5}]'),
    (2,2,'80120','2024-04-04','impayée',NULL,0,'[{"label":"PRIVE","qty":1,"price":25}]');
    INSERT INTO quotes(client_id,date,items) VALUES (1,'2024-03-01','[]'),(2,'2024-05-01','[]');
    INSERT INTO appointments(created_at,nom,tel,email,date,creneau,status,client_id,services,message) VALUES
    ('2024-01-01','Aline','+33611111111','','2024-01-04','8h - 9h','confirme',1,'["Vidange"]','INTERNE'),
    ('2024-01-01','Boris','0622222222','','2024-01-04','9h - 10h','confirme',2,'["PRIVE"]','PRIVE'),
    ('2024-01-01','Aline','0633333333','','2024-01-04','13h - 14h','confirme',1,'["PRIVE"]','Homonyme');
  `);
  owner=auth.COOKIE_NAME+'='+auth.createSessionToken(1).token;
  employee=auth.COOKIE_NAME+'='+auth.createSessionToken(2).token;
});
test.after(()=>{server.close();db.close();});

async function request(path,cookie='',body,code=200,method=body?'POST':'GET'){
  const res=await fetch(url+path,{method,headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal(res.status,code,method+' '+path+' '+res.status);
  assert.equal(res.headers.get('cache-control'),'no-store');
  if(!res.ok) return;
  return {data:await res.json(),cookie:res.headers.get('set-cookie')?.split(';')[0]};
}
const password='mot-de-passe-de-test';
const invite=async id=>(await request('/admin/clients/'+id+'/portal',owner,{action:'invite'})).data;
const activate=async token=>(await request('/client/activate','',{token,password})).cookie;

test('invitation individuelle, accès distincts, filtres et révocation',async()=>{
  const path='/admin/clients/1/portal';
  await request(path,'',undefined,401);
  await request(path,employee,{action:'invite'},403);
  await request('/client/me',owner,undefined,401);
  const a=await invite(1),b=await invite(2);
  assert.ok(a.login!==b.login);
  assert.equal(JSON.stringify((await request(path,owner)).data).includes(a.token),false);
  assert.notEqual(db.prepare('SELECT invite_digest FROM portal_accounts WHERE client_id=1').get().invite_digest,a.token);
  const ca=await activate(a.token),cb=await activate(b.token);
  await request('/client/activate','',{token:a.token,password},410);
  await request('/admin/state',ca,undefined,401);
  await request('/client/login','',{login:a.login,password:'incorrect123'},401);
  const me=(await request('/client/me?clientId=2',ca)).data;
  assert.equal(me.nom,'Aline');
  assert.equal(me.fidelity.points,1);
  assert.deepEqual(me.quotes.map(q=>q.id),[1]);
  assert.deepEqual(me.invoices.map(i=>i.id),[1]);
  assert.equal(me.invoices[0].discountValue,20);
  assert.equal(me.invoices[0].vehiculeKm,'10521');
  assert.equal(me.appointments.length,1);
  assert.doesNotMatch(JSON.stringify(me),/INTERNE|PRIVE|Boris|password|salt|digest|adminUsers|communications/);
  assert.equal((await request('/client/me',cb)).data.nom,'Boris');
  const pending=(await request('/admin/state',owner)).data.appointments.find(a=>a.id===3);
  assert.equal(pending.portalVisible,false);
  await request('/admin/appointments/3/link',owner,{clientId:1},200,'PATCH');
  assert.equal((await request('/client/me',ca)).data.appointments.length,2);
  await request('/client/logout',ca,{});
  await request('/client/me',ca,undefined,401);
  const loggedIn=await request('/client/login','',{login:a.login.toLowerCase(),password});
  assert.equal((await request('/client/me',loggedIn.cookie)).data.nom,'Aline');
  const reset=await invite(1);
  await request('/client/me',loggedIn.cookie,undefined,401);
  await request('/client/login','',{login:a.login,password},401);
  db.exec('UPDATE portal_accounts SET invite_expires=0 WHERE client_id=1');
  await request('/client/activate','',{token:reset.token,password},410);
  await request('/admin/clients/2/portal',owner,{action:'revoke'});
  await request('/client/me',cb,undefined,401);
  await request('/client/login','',{login:b.login,password},401);
});

test('créneau personnalisé conservé, choix alternatifs et congés',async()=>{
  const first=new Date();
  first.setDate(first.getDate()+22+(7-first.getDay())%7);
  const date=iso(first);
  const appt={nom:'Exemple',tel:'0699999999',services:['Pneus'],status:'confirme',date,creneau:'9h30 – 11h30'};
  const id=(await request('/admin/appointments',owner,appt,201)).data.id;
  const path='/admin/appointments/'+id;
  const slots=async()=>(await request(path+'/slots?date='+date,owner)).data;
  const day=await slots();
  assert.ok(day.available.includes(appt.creneau));
  assert.ok(day.available.includes('14h – 16h'));
  assert.ok(!day.available.includes('17h – 19h'));
  await request('/admin/status',owner,{mode:'vacation',vacationUntil:date});
  try {
    assert.equal((await slots()).closed,true);
    await request(path+'/move',owner,{date,creneau:'14h – 16h',previous:appt},409,'PATCH');
  } finally {await request('/admin/status',owner,{mode:'open'});}
  await request(path+'/move',owner,{date,creneau:'14h – 16h',previous:appt},200,'PATCH');
  assert.equal(db.prepare('SELECT status FROM appointments WHERE id=?').get(id).status,'confirme');
});

test('fusion de deux fiches révoque les deux accès, permission spécifique pour les employés',async()=>{
  db.exec(`INSERT INTO clients(created_at,nom) VALUES('2024-01-01','Fusion Test'),('2024-01-02','Test Fusion')`);
  await request('/admin/users/2/permissions',owner,{permissions:['portal']},400,'PATCH');
  await request('/admin/users/2/permissions',owner,{permissions:['agenda','clients','billing','portal']},200,'PATCH');
  const ca=await activate((await request('/admin/clients/3/portal',employee,{action:'invite'})).data.token);
  const cb=await activate((await invite(4)).token);
  const {version}=(await request('/admin/state',owner)).data.duplicates.find(p=>p.ids.includes(3));
  await request('/admin/clients/3/merge',owner,{version,sourceId:4});
  await request('/client/me',ca,undefined,401);
  await request('/client/me',cb,undefined,401);
});

test('déplacement atomique, conflit concurrent, fermeture, attente et créneaux publics',async()=>{
  const first=new Date();
  first.setDate(first.getDate()+8+(7-first.getDay())%7);
  const day=offset=>{const d=new Date(first);d.setDate(d.getDate()+offset);return iso(d);};
  const previous={date:day(0),creneau:'10h – 11h',status:'en_attente'};
  const data={...previous,nom:'Aline',tel:'0611111111',services:['Pneus'],clientId:1};
  const id=(await request('/admin/appointments',owner,data,201)).data.id;
  const path='/admin/appointments/'+id;
  const target={date:day(1),creneau:previous.creneau,previous};
  const move=(dest,status=200)=>request(path+'/move',employee,dest,status,'PATCH');
  const publicSlots=async date=>(await request('/taken-slots?date='+date)).data;
  assert.ok((await publicSlots(day(0))).taken.includes(previous.creneau));
  assert.ok((await request(path+'/slots?date='+day(1),owner)).data.available.includes(previous.creneau));
  await request('/admin/appointments',owner,{...data,date:day(1),creneau:'10h30 – 11h30'},201);
  await move(target,409);
  await move({...target,date:day(6)},409);
  await move({...target,date:'2021-01-01'},409);
  await move({...target,date:'invalid'},400);
  assert.equal(db.prepare('SELECT date FROM appointments WHERE id=?').get(id).date,day(0));
  const next={...target,creneau:'14h – 15h'};
  await move(next);
  await move({...next,creneau:'16h – 17h'},409);
  assert.ok((await publicSlots(day(0))).available.includes(previous.creneau));
  assert.ok((await publicSlots(day(1))).taken.includes(next.creneau));
  const row=db.prepare('SELECT * FROM appointments WHERE id=?').get(id);
  assert.equal(row.client_id,1);
  assert.equal(row.status,previous.status);
  assert.equal(row.date,day(1));
  assert.equal(row.creneau,next.creneau);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM communications').get().n,0);
  db.prepare("UPDATE appointments SET status='annule' WHERE id=?").run(id);
  await request(path+'/slots?date='+day(2),employee,undefined,409);
  await request('/admin/users/2/permissions',owner,{permissions:['clients']},200,'PATCH');
  await request(path+'/move',employee,next,403,'PATCH');
});
