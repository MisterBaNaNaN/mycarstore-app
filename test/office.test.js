const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
process.env.DB_PATH=':memory:';
for(const k of Object.keys(process.env)) if(/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app=require('../server');
const db=require('../lib/db');
const auth=require('../lib/auth');
const {iso}=require('../lib/calendar');
const {deadline}=require('../lib/billing');
const Pricing=require('../public/pricing');
const workday=require('../lib/workday');
let server,url,owner,agenda,clients,a,b;
const today=iso(new Date()),d=new Date();
d.setDate(d.getDate()+1);
const tomorrow=iso(d);
async function request(path,cookie=owner,body,code=200,method=body?'POST':'GET'){
  const r=await fetch(url+path,{method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(r.status,code,method+' '+path+' '+r.status);
  if (!r.ok) return;
  const data=await r.json();
  if (path==='/client/activate') return r.headers.get('set-cookie').split(';')[0];
  return data;
}
const state=(cookie)=>request('/admin/state',cookie);
const me=cookie=>request('/client/me',cookie);
test.before(async()=>{
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port+'/api';
  db.exec(`INSERT INTO admin_users(username,password_hash,password_salt,created_at,permissions) VALUES
    ('owner','x','x','2024-01-01',NULL),('tech','x','x','2024-01-01','["agenda"]'),('staff','x','x','2024-01-01','["clients"]');
    INSERT INTO clients(created_at,nom) VALUES('2024-01-01','Alice'),('2024-01-02','Boris'),('2024-01-03','Caro');
    INSERT INTO vehicules(client_id,marque,immat,km) VALUES(1,'Peugeot','AA-011-AA','55000'),(2,'Fiat','BB-233-BB','18000'),(1,'Ford','AB-001-AA','96325');
    INSERT INTO appointments(created_at,nom,tel,email,date,creneau,status) VALUES
      ('2024-01-01','Alice','0600000001','','${tomorrow}','9h – 10h','confirme'),
      ('2024-01-01','Paul','0600000003','','${tomorrow}','12h – 13h','annule');
    INSERT INTO appointment_parts(appointment_id,label) VALUES(1,'Kit');
  `);
  [owner,agenda,clients]=[1,2,3].map(id=>auth.COOKIE_NAME+'='+auth.createSessionToken(id).token);
  async function activate(id) {
    const {token}=await request('/admin/clients/'+id+'/portal',owner,{action:'invite'});
    return request('/client/activate','',{token,password:'in-memory-tests'});
  }
  a=await activate(1);b=await activate(2);
});
test.after(()=>{server.close();db.close();});

test('conversion atomique unique, remise, relevé, travaux reportés et refus',async()=>{
  const base={items:[{label:'Plaquettes',qty:1.75,price:73.54},{label:'Diagnostic',qty:1,price:98,deferred:true}],
    vehiculeId:1,vehiculeKm:'54832',discountType:'percent',discountValue:12.5};
  const add=body=>request('/admin/clients/1/quotes',owner,body,201);
  const {id}=await add(base);
  db.prepare("UPDATE vehicules SET km='55250' WHERE id=1").run();
  const path='/admin/quotes/'+id+'/invoice';
  await request(path,clients,{accept:true},403);
  await request(path,owner,{},409);
  await request(path,owner,{accept:true,expected:{}},409);
  const made=await request(path,owner,{accept:true},201);
  const again=await request(path,owner,{accept:true});
  assert.equal(again.id,made.id);
  assert.equal(again.existing,true);
  const c=(await state()).clients.find(x=>x.id===1);
  assert.equal(c.invoices.length,1);
  const [inv]=c.invoices;
  assert.equal(inv.sourceQuoteId,id);
  assert.equal(inv.statut,'impayée');
  assert.equal(inv.date,today);assert.equal(inv.dueDate,deadline(today));
  assert.equal(inv.vehiculeKm,'54832');
  assert.equal(c.vehicules.find(x=>x.id===1).km,'55250');
  assert.equal(inv.discountValue,12.5);
  assert.deepEqual(inv.items,[{...base.items[0],deferred:false}]);
  assert.equal(c.quotes[0].invoiceId,made.id);
  assert.equal(c.quotes[0].statut,'accepté');
  const q2=await add({items:[base.items[1]]});
  await request('/admin/quotes/'+q2.id+'/invoice',owner,{accept:true},400);
  const q3=await add({items:base.items});
  await request('/admin/quotes/'+q3.id,owner,{statut:'refusé'},200,'PATCH');
  await request('/admin/quotes/'+q3.id+'/invoice',owner,{accept:true},409);
  assert.equal((await me(a)).invoices.length,1);
});
test('les montants absents sont bloqués et les valeurs atypiques signalées',async()=>{
  const invoice='/admin/clients/1/invoices';
  for (const bad of [{price:''},{price:null},{price:-1},{qty:0},{qty:'NaN'},{label:''}]){
    await request(invoice,owner,{items:[{label:'Huile',price:15,qty:1,...bad}]},400);
  }
  const old=Pricing.history([{invoices:[1,2,3].map(id=>({id,date:today,items:[{label:'Étriers',qty:1,price:32+id}]}))}]);
  const issues=Pricing.inspect([{label:'étrier',qty:6,price:56.2},{label:'ÉTRIER',qty:1,price:0}],old);
  assert.equal(issues.errors.length,0);
  assert.match(issues.warnings.join(' '),/doublon/);
  assert.match(issues.warnings.join(' '),/inhabituelle/);
  assert.match(issues.warnings.join(' '),/nul/);
  assert.equal(Pricing.suggest('étrier',old,[])[0].price,35);
  assert.deepEqual(Pricing.suggest('pneu',old,[]),[]);
});
test('catalogue privé, modifications concurrentes et droits',async()=>{
  const data={kind:'part',label:'Kit distribution',reference:'ABC',supplier:'interne',price:203.45};
  const path='/admin/catalog';
  await request(path,clients,data,403);
  const {id}=await request(path,owner,data,201);
  await request(path,owner,data,409);
  assert.equal((await state()).catalog[0].supplier,'interne');
  assert.deepEqual((await state(clients)).catalog,[]);
  assert.doesNotMatch(JSON.stringify(await me(a)),/interne/);
  const edit={...data,revision:1,price:196.79};
  await request(path+'/'+id,owner,edit,200,'PATCH');
  await request(path+'/'+id,owner,edit,409,'PATCH');
  assert.equal((await state()).catalog[0].price,196.79);
  await request(path+'/'+id,owner,{revision:2},200,'DELETE');
});
test('demain ignore les annulations et conserve la préparation le jour du rendez-vous',async()=>{
  const data=await state(agenda);
  assert.equal(data.tomorrow,tomorrow);
  assert.deepEqual(data.tasks.tomorrow.map(x=>x.id),[1]);
  assert.equal(data.appointments.find(x=>x.id===1).parts[0].label,'Kit');
  const body={key:data.tasks.tomorrow[0].key,date:tomorrow,done:true};
  await request('/admin/tasks/appointment/1',agenda,body,200,'PATCH');
  const later=workday.enrich({...data,today:tomorrow});
  assert.equal(later.tasks.appointments[0].done,true);
  db.exec("UPDATE appointments SET creneau='15h – 16h' WHERE id=1");
  await request('/admin/tasks/appointment/1',agenda,body,409,'PATCH');
  assert.equal((await state(agenda)).tasks.tomorrow[0].done,false);
});
test('conducteurs multi-véhicules isolés par titulaire et synchronisés avec la fiche',async()=>{
  const driver={name:'Léa',phone:'',vehicles:[1,3],clientId:2};
  await request('/client/drivers','',driver,401);
  await request('/client/drivers',b,driver,400);
  const {id}=await request('/client/drivers',a,driver,201);
  assert.deepEqual((await me(b)).drivers,[]);
  assert.deepEqual((await me(a)).drivers[0].vehicles.sort(),[1,3]);
  await request('/client/drivers',b,{id,revision:1,remove:true},404);
  await request('/admin/clients/1/drivers',agenda,driver,403);
  const edit={id,revision:1,name:'Alice bis',vehicles:[3]};
  await request('/admin/clients/1/drivers',clients,edit);
  await request('/client/drivers',a,edit,409);
  assert.equal((await me(a)).drivers[0].name,'Alice bis');
  await request('/admin/clients/1/drivers/'+id,clients,{revision:2},403,'DELETE');
  await request('/client/drivers',a,{id,revision:2,remove:true});
  assert.deepEqual((await me(a)).drivers,[]);
});
test('programme facultatif, un filleul unique, aucun cycle ni double remise, sans divulguer les noms',async()=>{
  assert.equal((await me(a)).referral,null);
  const config={enabled:true,goal:1,reward:'Nettoyage offert'};
  const path='/admin/referral-program';
  await request(path,clients,config,403,'PUT');
  await request(path,owner,{...config,goal:0},400,'PUT');
  await request(path,owner,config,200,'PUT');
  const code=(await me(a)).referral.code;
  await request('/client/sponsor',a,{code},400);
  await request('/client/sponsor',b,{code});
  await request('/client/sponsor',b,{code},409);
  await request('/client/sponsor',a,{code:(await me(b)).referral.code},400);
  assert.equal((await me(a)).referral.available,0);
  db.exec(`INSERT INTO invoices(client_id,date,statut,items) VALUES(2,'${today}','payée','[]'),(2,'${today}','payée','[]');`);
  const award='/admin/clients/1/reward';
  assert.equal((await me(a)).referral.available,1);
  assert.doesNotMatch(JSON.stringify((await me(a)).referral),/Boris|children/);
  await request(award,owner,{...config,count:0});
  await request(award,owner,{...config,count:0},409);
  assert.equal((await me(a)).referral.available,0);
  await request(path,owner,{...config,enabled:false},200,'PUT');
  assert.equal((await me(a)).referral,null);
});
test('quatre documents archivés avec instantané de la fiche et réservés au garage',async()=>{
  const path='/admin/clients/1/papers';
  const base={vehicle:'Peugeot',plate:'AA-011-AA',date:today,time:'08:15',km:'65000',notes:'Note interne'};
  await request(path,agenda,{...base,kind:'deposit'},403);
  await request(path,owner,{...base,kind:'loan'},400);
  await request(path,owner,{...base,kind:'order'},400);
  for(const kind of ['deposit','return','loan','order']) {
    await request(path,clients,{...base,kind,reason:'Diagnostic',loanPlate:'B',loanVehicle:'Fiat',returnDate:tomorrow},201);
  }
  db.exec("UPDATE clients SET nom='Nouvelle fiche' WHERE id=1");
  const docs=(await state()).clients.find(c=>c.id===1).papers;
  assert.equal(docs.length,4);assert.equal(docs[0].client.nom,'Alice');
  assert.doesNotMatch(JSON.stringify(await me(a)),/Note interne|papers/);
  await request('/admin/clients/2/papers/1',owner,undefined,404,'DELETE');
  await request(path+'/1',owner,undefined,200,'DELETE');
});
