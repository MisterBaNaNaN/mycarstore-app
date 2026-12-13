const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
process.env.DB_PATH = ':memory:';
for(const k of Object.keys(process.env)) if(/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app = require('../server');
const db = require('../lib/db');
const auth = require('../lib/auth');
const schedule = require('../lib/schedule');
let server, url, cookie;
const now = new Date().toISOString();
test.before(async()=>{
  server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port;
  db.prepare("INSERT INTO admin_users (username,password_hash,password_salt,created_at) VALUES('test','x','x',?)").run(now);
  cookie = auth.COOKIE_NAME+'='+auth.createSessionToken(1).token;
  db.prepare("INSERT INTO clients(created_at,nom,tel,notes) VALUES(?,'Test','0639980001','Interne')").run(now);
  db.exec("INSERT INTO vehicules (client_id,marque,immat,km,vin) VALUES(1,'Peugeot','AB-123-CD','80000','private'),(1,'Autre','','','');");
});
test.after(()=>{server.close();db.close();});

async function request(path,method='GET',body,status=200,admin=true) {
  const headers={'Content-Type':'application/json'};
  if(admin) headers.cookie=cookie;
  const r=await fetch(url+path,{method,headers,body:JSON.stringify(body)});
  assert.equal(r.status,status,path);
  if (path.startsWith('/api/')) assert.equal(r.headers.get('cache-control'),'no-store');
  if (r.ok) return r.json();
}
const state = ()=>request('/api/admin/state');
const path='/api/admin/vehicules/1/booklet';
test('carnet réservé au garage, saisie, corrections, révision, suppression et dates',async()=>{
  await request(path,'GET',undefined,401,false);
  const entry={label:'Révision',date:'2024-02-29',km:'84561',revision:true,notes:'RAS'};
  await request(path+'/entries','POST',{...entry,date:'2024-02-30'},400);
  await request(path+'/entries','POST',entry);
  const book=await request(path);
  assert.equal(book.km,'84561');
  assert.equal(book.nextRevision,'2025-02-28');
  assert.equal((await state()).alerts.find(x=>x.type==='revision').dueDate,book.nextRevision);
  const id=book.entries[0].id;
  await request('/api/admin/vehicules/2/booklet/entries/'+id,'PATCH',entry,404);
  await request(path+'/entries/'+id,'PATCH',{...entry,km:'84562',label:'Filtres'});
  assert.equal((await request(path)).entries[0].label,'Filtres');
  await request(path+'/entries/'+id,'DELETE');
  assert.equal((await request(path)).entries.length,0);
});
test('les factures gardent leurs propres relevés et un devis ne fait pas une intervention',async()=>{
  const doc = {vehiculeId:1,items:[{label:'Vidange',qty:1,price:98.52},{label:'Reporté',qty:1,price:15,deferred:true}]};
  await request('/api/admin/clients/1/quotes','POST',doc,201);
  for(const vehiculeKm of ['85555','90003']) {
    await request('/api/admin/clients/1/invoices','POST',{...doc,vehiculeKm},201);
  }
  await request('/api/admin/invoices/1','PATCH',{...doc,vehiculeKm:'85555'});
  const book=await request(path);
  assert.equal(book.entries.length,2);
  assert.equal(book.km,'90003');
  assert.equal(book.entries.find(x=>x.invoiceId===1).km,'85555');
  assert.equal(book.entries[0].label,'Vidange');
});
test('accès client limité au véhicule, expiration et révocation du lien',async()=>{
  const issue=async()=> (await request(path+'/link','POST')).token;
  const read=(token,status)=> request('/api/booklet','POST',{token},status,false);
  const first=await issue();
  const data=await read(first,200);
  assert.equal(data.entries.length,2);
  assert.doesNotMatch(JSON.stringify(data),/Interne|private|invoiceId|client|price|98.52|0639980001/);
  const next=await issue();
  await read(first,404);
  await request(path+'/link','DELETE');
  await read(next,404);
  const expired=await issue();
  db.exec('UPDATE booklet_links SET expires=0');
  await read(expired,404);
});
test('inscription sans réserver, dédoublonnage, annulation et conversion unique malgré deux confirmations',async()=>{
  const day=new Date();
  day.setDate(day.getDate()+8-day.getDay());
  const date=schedule.iso(day);
  const slot='9h – 10h';
  const base={date,creneau:slot,tel:'0639980002',nom:'Autre',email:'test@example.org',services:['Pneumatiques']};
  const post=(data,code)=>request('/api/appointments','POST',data,code,false);
  const appt=await post(base,201);
  await post(base,409);
  const wait={...base,waitlist:true,nom:'Test',tel:'0639980001'};
  await post(wait,201);
  await post({...wait,tel:'+33 6 39 98 00 01'},201);
  const snapshot=await state();
  assert.equal(snapshot.waitlist.length,1);
  assert.equal(snapshot.waitlist[0].choices.length,0);
  assert.equal(snapshot.appointments.length,1);
  const book='/api/admin/waitlist/'+snapshot.waitlist[0].id+'/book';
  await request(book,'POST',{date},401,false);
  await request(book,'POST',{date},409);
  await request('/api/admin/appointments/'+appt.id,'PATCH',{status:'annule'});
  assert.deepEqual((await state()).waitlist[0].choices,[date]);
  await post({...wait,tel:'0639980003'},409);
  const attempts = await Promise.all([1,2].map(()=>fetch(url+book,{method:'POST',headers:{cookie,'Content-Type':'application/json'},body:JSON.stringify({date})})));
  assert.deepEqual(attempts.map(r=>r.status).sort(),[201,409]);
  const final=await state();
  assert.equal(final.waitlist.length,0);
  assert.equal(final.appointments.find(a=>a.status==='confirme').clientId,1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM communications WHERE kind='confirme'").get().n,0);
  assert.deepEqual((await request('/api/taken-slots?date='+date)).taken,[slot]);
});
test('heure flexible, fermeture exceptionnelle, chevauchement et retrait',async()=>{
  const day=new Date();
  day.setDate(day.getDate()+8-day.getDay());
  const date=schedule.iso(day);
  day.setDate(day.getDate()+1);
  const tomorrow=schedule.iso(day);
  const b={date,nom:'Test',tel:'0639980001',creneau:'9h – 10h',services:['Test'],flexible:true,waitlist:true};
  await request('/api/admin/appointments','POST',b,201);
  const entry=(await state()).waitlist[0];
  assert.equal(entry.choices.length,5);
  assert.equal(entry.choices[0],tomorrow);
  await request('/api/admin/appointments','POST',{...b,waitlist:false,date:tomorrow,creneau:'09:30 - 10:30'},201);
  assert.equal((await request('/api/taken-slots?date='+tomorrow)).taken.length,2);
  const last=entry.choices.at(-1);
  await request('/api/admin/status','POST',{mode:'vacation',vacationUntil:last});
  assert.equal((await state()).waitlist[0].choices.length,0);
  await request('/api/admin/waitlist/'+entry.id+'/book','POST',{date:last},409);
  await request('/api/admin/waitlist/'+entry.id,'DELETE');
  assert.equal((await state()).waitlist.length,0);
});
test('manifestes, icônes PNG et page de secours',async()=>{
  for(const [name,start] of [['manifest','/'],['atelier','/admin']]) {
    const m=await request('/'+name+'.webmanifest');
    assert.equal(m.start_url,start);
    assert.equal(m.display,'standalone');
    for(const icon of m.icons) {
      const r=await fetch(url+icon.src);
      const data=Buffer.from(await r.arrayBuffer());
      assert.equal(data.readUInt32BE(16)+'x'+data.readUInt32BE(20),icon.sizes);
    }
  }
  for(const file of ['/offline.html','/sw.js','/install.js']) assert.equal((await fetch(url+file)).status,200);
});
