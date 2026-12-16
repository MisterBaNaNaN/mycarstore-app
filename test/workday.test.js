const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
process.env.DB_PATH=':memory:';
for(const k of Object.keys(process.env)) if(/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app=require('../server');
const db=require('../lib/db');
const auth=require('../lib/auth');
const {iso}=require('../lib/calendar');
const website=require('../lib/website');
const workday=require('../lib/workday');
const today=iso(new Date());
function day(offset) {
  const d=new Date(today+'T12:00:00');
  d.setDate(d.getDate()+offset);
  return iso(d);
}
let server,url,owner,tech,billing,clients;
test.before(async()=>{
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port;
  db.exec(`INSERT INTO admin_users(username,password_hash,password_salt,created_at,permissions) VALUES
    ('owner','x','x','2024-01-01',NULL),('tech','x','x','2024-01-01','["agenda"]'),
    ('billing','x','x','2024-01-01','["clients","billing"]'),('clients','x','x','2024-01-01','["clients"]');
    INSERT INTO clients(created_at,nom) VALUES('2024-01-01','Lou');
    INSERT INTO vehicules(client_id,marque,immat) VALUES(1,'Peugeot','AA-011-AA'),(1,'Fiat','BB-233-BB');
    INSERT INTO appointments(created_at,nom,tel,email,date,creneau,status,attendance) VALUES
      ('2024-01-01','Lou','0600000001','','${today}','9h – 10h','confirme',''),
      ('2024-01-01','Nico','0600000002','','${today}','11h – 12h','en_attente',''),
      ('2024-01-01','Paul','0600000003','','${today}','12h – 13h','confirme','absent'),
      ('2024-01-01','Eva','0600000004','','${today}','14h – 15h','annule',''),
      ('2024-01-01','Robert','0600000005','','${day(1)}','10h – 11h','confirme','');
    INSERT INTO quotes(client_id,date,statut) VALUES(1,'${day(-3)}','envoyé'),(1,'${today}','accepté'),(1,'${today}','refusé'),(1,'${day(1)}','envoyé');`);
  [owner,tech,billing,clients]=[1,2,3,4].map(id=>auth.COOKIE_NAME+'='+auth.createSessionToken(id).token);
});
test.after(()=>{server.close();db.close();});
async function api(path,cookie=owner,body,code=200,method=body?'PATCH':'GET'){
  const r=await fetch(url+'/api/admin'+path,{method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(r.status,code,method+' '+path+' '+r.status);
  if (r.ok) return r.json();
}
test('tâches calculées selon le jour, les statuts et les droits du compte',async()=>{
  const data=await api('/state');
  assert.deepEqual(data.tasks.appointments.map(t=>t.id).sort(),[1,2]);
  assert.deepEqual(data.tasks.quotes.map(t=>t.id),[1]);
  const agenda=await api('/state',tech);
  assert.deepEqual(agenda.tasks.quotes,[]);
  assert.deepEqual((await api('/state',billing)).tasks.appointments,[]);
  const path='/tasks/appointment/1';
  const check={key:data.tasks.appointments.find(t=>t.id===1).key,done:true};
  await api(path,billing,check,403);
  await api(path,tech,check);
  const updated=await api('/state');
  assert.equal(updated.tasks.appointments.find(t=>t.id===1).done,true);
  assert.equal(updated.appointments.find(a=>a.id===1).attendance,'');
  db.prepare('UPDATE appointments SET creneau=? WHERE id=1').run('14h – 15h');
  await api(path,owner,check,409);
  assert.equal((await api('/state')).tasks.appointments.find(t=>t.id===1).done,false);
  const quote={key:data.tasks.quotes[0].key,done:true};
  await api('/tasks/quote/1',tech,quote,403);
  await api('/tasks/quote/1',billing,quote);
  assert.equal((await api('/state')).tasks.quotes[0].done,true);
  assert.equal(db.prepare('SELECT statut FROM quotes WHERE id=1').get().statut,'envoyé');
  const tomorrow=workday.enrich({...data,today:day(1)});
  assert.deepEqual(tomorrow.tasks.appointments.map(t=>t.id),[5]);
  assert.equal(tomorrow.tasks.quotes.find(t=>t.id===1).done,false);
  await api('/tasks/quote/1',billing,{...quote,done:false});
  assert.equal((await api('/state')).tasks.quotes[0].done,false);
  await api('/quotes/1',billing,{statut:'accepté'});
  assert.equal((await api('/state')).tasks.quotes.length,0);
  await api('/tasks/quote/1',billing,quote,409);
});
test('pièces internes rattachées au rendez-vous, réception partagée et corrections protégées',async()=>{
  const path='/appointments/2/parts';
  const item={label:'  Kit   distribution '};
  await api(path,'',item,401,'POST');
  await api(path,clients,item,403,'POST');
  await api('/appointments/4/parts',tech,item,409,'POST');
  await api(path,tech,{label:'   '},400,'POST');
  const {id}=await api(path,tech,item,201,'POST');
  await api(path,tech,item,409,'POST');
  const receive={previous:null,received:true};
  await api('/appointments/1/parts/'+id,tech,receive,409);
  await api(path+'/'+id,tech,receive);
  const updated=(await api('/state')).appointments.find(a=>a.id===2);
  assert.deepEqual(updated.parts,[{id,label:'Kit distribution',receivedOn:today}]);
  await api(path+'/'+id,tech,receive,409);
  await api(path+'/'+id,owner,{previous:today,received:false});
  await api(path+'/'+id,tech,undefined,403,'DELETE');
  await api(path+'/'+id,owner,undefined,200,'DELETE');
  assert.equal((await api('/state')).appointments.find(a=>a.id===2).parts.length,0);
});
test('réparations répétées par véhicule sur des dates distinctes, sans lignes reportées ni entretien courant',async()=>{
  const add=db.prepare('INSERT INTO maintenance(vehicule_id,date,label,revision) VALUES(?,?,?,?)');
  add.run(1,day(-179),'Changement de l’ALTERNATEUR',0);
  add.run(1,day(-180),'Alternateur',0);
  add.run(1,day(-2),'Alternateur',0);
  add.run(1,day(-10),'Kit embrayage',0);
  add.run(1,day(-15),'Kit embrayage',1);
  add.run(2,day(-1),'Kit embrayage',0);
  add.run(2,day(-1),'Alternateur',0);
  add.run(1,day(-9),'Étrier avant droit',0);
  add.run(1,day(-4),'Étrier avant gauche',0);
  const invoice=db.prepare('INSERT INTO invoices(client_id,vehicule_id,date,items) VALUES(1,1,?,?)');
  const items=JSON.stringify([{label:'Remplacement alternateur'},{label:'Alternateur'},
    {label:'Main-d’œuvre'},{label:'Vidange moteur'},{label:'Kit embrayage',deferred:true}]);
  invoice.run(day(-2),items);
  invoice.run(today,items);
  invoice.run(day(1),items);
  const {repeatedRepairs}=await api('/state');
  assert.equal(repeatedRepairs.length,1);
  assert.equal(repeatedRepairs[0].vehicleId,1);
  assert.deepEqual(repeatedRepairs[0].visits.map(v=>v.date),[today,day(-2),day(-179)]);
  assert.equal(repeatedRepairs[0].visits[1].invoiceId,1);
  const limited=(await api('/state',clients)).repeatedRepairs;
  assert.equal(limited[0].visits.length,2);
  assert.ok(limited[0].visits.every(v=>!v.invoiceId));
  assert.deepEqual((await api('/state',tech)).repeatedRepairs,[]);
  db.exec('DELETE FROM invoices');
  db.prepare('DELETE FROM maintenance WHERE date=?').run(day(-179));
  assert.deepEqual((await api('/state')).repeatedRepairs,[]);
});
test('bannières privées jusqu’au début, dernier jour inclus, aperçu et désactivation',async()=>{
  const site=await api('/website');
  const promo={title:'Offre du jour <b>test</b>',description:'Atelier & entretien',enabled:true,start:today,end:today,tone:'lime',action:'rdv'};
  const future={...promo,title:'FUTURE',start:day(1),end:day(2),tone:'dark',action:'none'};
  const data={...site,promotions:[promo,future,{...promo,title:'MASQUÉE',enabled:false},{...promo,title:'PASSÉE',start:day(-4),end:day(-1)}]};
  const publicPage=async()=>await (await fetch(url+'/')).text();
  const status=async()=>await (await fetch(url+'/api/public-status')).json();
  await publicPage();
  await api('/website',tech,data,403,'PUT');
  for(const bad of [{end:day(-1)},{start:'2025-02-29'},{action:'external'},{tone:'red'},{title:' '},{enabled:'true'}]) {
    await api('/website',owner,{...site,promotions:[{...promo,...bad}]},400,'PUT');
  }
  const preview=await api('/website/preview',owner,{...data,previewDate:day(1)},200,'POST');
  assert.match(preview.html,/FUTURE/);
  assert.doesNotMatch(preview.html,/Offre du jour|PASSÉE|MASQUÉE/);
  assert.equal((await status()).promotions.length,0);
  const saved=await api('/website',owner,data,200,'PUT');
  assert.equal(saved.promotions.length,4);
  const html=await publicPage();
  assert.match(html,/Offre du jour &lt;b&gt;test&lt;\/b&gt;/);
  assert.doesNotMatch(html,/FUTURE|MASQUÉE|PASSÉE/);
  assert.deepEqual((await status()).promotions.map(p=>p.title),[promo.title]);
  assert.deepEqual(website.activePromotions(day(2)).map(p=>p.title),['FUTURE']);
  assert.deepEqual(website.activePromotions(day(3)),[]);
  assert.equal(iso(new Date('2026-03-29T21:59:59Z')),'2026-03-29');
  assert.equal(iso(new Date('2026-03-29T22:00:00Z')),'2026-03-30');
  saved.promotions[0].enabled=false;
  await api('/website',owner,saved,200,'PUT');
  assert.doesNotMatch(await publicPage(),/Offre du jour/);
  assert.deepEqual((await status()).promotions,[]);
});
