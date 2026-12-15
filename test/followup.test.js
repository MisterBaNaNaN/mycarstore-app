const test = require('node:test');
const assert = require('node:assert/strict');
const {once} = require('node:events');
process.env.DB_PATH = ':memory:';
for (const k of Object.keys(process.env)) if (/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app = require('../server');
const db = require('../lib/db');
const auth = require('../lib/auth');
const {findMatchingClient} = require('../lib/state');
const {phase} = require('../lib/followup');
const insights = require('../public/insights');
let server, url, owner;

test.before(async()=>{
  server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port+'/api/admin';
  db.exec("INSERT INTO admin_users(username,password_hash,password_salt,created_at) VALUES('chef','x','x','2024-01-01')");
  owner=auth.createSessionToken(1).token;
  seed();
});
test.after(()=>{server.close();db.close();});

async function request(path,method='GET',body,status=200,token=owner) {
  const headers={'Content-Type':'application/json',cookie:auth.COOKIE_NAME+'='+token};
  const r=await fetch(url+path,{method,headers,body:JSON.stringify(body)});
  assert.equal(r.status,status,method+' '+path+' (HTTP '+r.status+')');
  if (r.ok) return r.json();
}

function seed() {
  db.exec(`
    INSERT INTO clients(created_at,nom,tel) VALUES ('2024-01-02','Client test','0611111111');
    INSERT INTO vehicules(client_id,marque,immat) VALUES (1,'Test','XY-123-AA');
    INSERT INTO invoices(client_id,vehicule_id,date,items) VALUES (1,1,'2024-01-02','[{"label":"A","price":137.54,"qty":2}]');
    INSERT INTO testimonials(created_at,nom,texte) VALUES ('2024-01-01','A','Avis');
    INSERT INTO doc_templates(created_at,nom,items) VALUES ('2024-01-01','Privé','[]');
  `);
}

test('permissions par compte, données filtrées et révocation sur une session ouverte',async()=>{
  const credentials={username:'test',password:'fake-password'};
  await request('/users','POST',{...credentials,permissions:['billing']},400);
  const {id}=await request('/users','POST',credentials,201);
  const employee=auth.createSessionToken(id).token;
  const state=()=>request('/state','GET',undefined,200,employee);
  const update=permissions=>request('/users/'+id+'/permissions','PATCH',{permissions});
  const data=await state();
  assert.deepEqual(data.access.permissions,['agenda','clients']);
  assert.ok(data.clients.length);
  for (const list of [data.clients[0].invoices,data.docTemplates,data.testimonials,data.adminUsers]) assert.deepEqual(list,[]);
  for (const [path,method] of [['/users','POST'],['/users/1','DELETE'],['/users/2/permissions','PATCH'],
    ['/reports','GET'],['/status','POST'],['/fidelity','POST'],['/clients/1/invoices','POST'],
    ['/quotes/1','PATCH'],['/clients/1/merge','POST'],['/templates','POST'],['/testimonials','POST'],
    ['/appointments/1','DELETE'],['/vehicules/1/booklet/entries/1','DELETE'],['/clients/1','DELETE']]) {
    await request(path,method,method==='GET'?undefined:{permissions:['billing','clients']},403,employee);
  }
  await request('/users/1/permissions','PATCH',{permissions:[]},400);
  await update(['billing','clients','agenda','reports']);
  assert.equal((await state()).clients[0].invoices[0].items[0].price,137.54);
  await request('/reports','GET',undefined,200,employee);
  await update(['agenda','remove']);
  const limited=await state();
  for (const key of ['clients','alerts','duplicates','testimonials','adminUsers','docTemplates']) assert.deepEqual(limited[key],[]);
  await request('/vehicules/1/booklet','GET',undefined,403,employee);
  await request('/appointments/1/convert-to-client','POST',{},403,employee);
  await request('/reports','GET',undefined,403,employee);
  await update(['clients','remove']);
  await request('/clients/1','DELETE',undefined,403,employee);
  await request('/vehicules/1','DELETE',undefined,403,employee);
  await update([]);
  await request('/appointments','POST',{},403,employee);
  assert.equal((await state()).access.owner,false);
  await request('/users/'+id,'DELETE');
  await request('/state','GET',undefined,401,employee);
});

test('fusion avec contrôle de version et conservation des liens, documents, notes et historique',async()=>{
  db.exec(`
    INSERT INTO clients(created_at,nom,tel,email,adresse,tags,notes) VALUES
      ('2024-03-01','Léa Dufour','06 33 33 33 33','lea@example.org','','["VIP"]','Première note'),
      ('2024-02-01','Dufour Lea','0033633333333','LEA@EXAMPLE.ORG','Rue du Garage','["VIP","Pro"]','Deuxième note');
    INSERT INTO vehicules(client_id,marque,immat) VALUES (3,'Test','AB-123-CD');
    INSERT INTO maintenance(vehicule_id,date,km,label) VALUES (2,'2024-03-03','2222','Test');
    INSERT INTO booklet_links(vehicule_id,digest,expires) VALUES (2,'xyz',9999999999999);
    INSERT INTO invoices(client_id,vehicule_id,date) VALUES (3,2,'2024-03-01');
    INSERT INTO quotes(client_id,vehicule_id,date) VALUES (3,2,'2024-02-01');
    INSERT INTO communications(created_at,client_id,invoice_id,channel,kind,status) VALUES ('2024-01-01',3,2,'email','x','ok');
    INSERT INTO nps_responses(created_at,client_id,tel,score) VALUES ('2024-01-01',3,'06',9);
    INSERT INTO appointments(created_at,nom,tel,email,date,creneau,status,client_id,attendance)
      VALUES ('2024-01-01','Dufour Lea','0633333333','','2024-01-04','8h - 9h','confirme',3,'absent');
  `);
  assert.equal(findMatchingClient('0633333333','',''),null);
  const pair=(await request('/state')).duplicates[0];
  assert.deepEqual(pair.ids,[2,3]);
  assert.deepEqual(pair.reasons,['Téléphone','E-mail','Nom']);
  const merge=(sourceId,version,code)=>request('/clients/2/merge','POST',{sourceId,version},code);
  await merge(1,pair.version,409);
  await merge(2,pair.version,409);
  await request('/clients/2/notes','PATCH',{notes:'Note mise à jour'});
  await merge(3,pair.version,409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM clients').get().n,3);
  const current=(await request('/state')).duplicates[0];
  await merge(3,current.version,200);
  await merge(3,current.version,409);
  const data=await request('/state');
  assert.equal(data.duplicates.length,0);
  assert.equal(data.clients.length,2);
  const c=data.clients.find(c=>c.id===2);
  assert.equal(c.nom,'Léa Dufour');
  assert.equal(c.adresse,'Rue du Garage');
  assert.match(c.notes,/Note mise à jour[\s\S]+Dufour Lea[\s\S]+Deuxième note/);
  assert.deepEqual(c.tags,['VIP','Pro']);
  assert.equal(c.createdAt,'2024-02-01');
  assert.equal(c.vehicules[0].readings[0].km,'2222');
  assert.equal(c.quotes[0].vehiculeId,c.vehicules[0].id);
  assert.equal(c.invoices[0].vehiculeId,c.vehicules[0].id);
  assert.equal(c.communications.length,1);
  assert.equal(c.npsResponses.length,1);
  assert.equal(data.appointments[0].clientId,2);
  assert.equal(data.appointments[0].attendance,'absent');
  assert.equal(db.prepare('SELECT digest FROM booklet_links WHERE vehicule_id=2').get().digest,'xyz');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
  assert.equal(findMatchingClient('+33633333333','','Client test').id,2);
});

test('pointage après le créneau, correction et remise à zéro lors du déplacement',async()=>{
  const past={date:'2023-02-02',creneau:'9h30 – 10h30'};
  const appt={...past,nom:'Personne',tel:'0699999999',services:['Vidange'],status:'confirme'};
  const {id}=await request('/appointments','POST',appt,201);
  const mark=(attendance,previous='',code=200)=>request('/appointments/'+id+'/attendance','PATCH',{...past,attendance,previous},code);
  const get=async()=> (await request('/state')).appointments.find(a=>a.id===id);
  assert.equal(phase(appt,new Date('2023-02-02T09:29:00')),'');
  assert.equal(phase(appt,new Date('2023-02-02T10:29:00')),'started');
  assert.equal(phase(appt,new Date('2023-02-02T10:30:00')),'past');
  assert.equal(phase({...appt,creneau:'matin'},new Date('2023-02-02T10:30:00')),'');
  assert.equal((await get()).attendance,'');
  await mark('inconnu','',400);
  await mark('absent');
  assert.equal((await get()).status,'confirme');
  assert.equal((await get()).attendance,'absent');
  await mark('present','',409);
  await mark('present','absent');
  await mark('','present');
  assert.equal((await get()).attendance,'');
  await mark('absent');
  await request('/appointments/'+id,'PATCH',{status:'annule'});
  assert.equal((await get()).attendance,'');
  await mark('absent','',409);
  await request('/appointments/'+id,'PATCH',{status:'confirme'});
  await mark('absent');
  const moved={...appt,date:'2099-01-02'};
  await request('/appointments/'+id+'/details','PATCH',moved);
  assert.equal((await get()).attendance,'');
  await request('/appointments/'+id+'/attendance','PATCH',{...moved,attendance:'absent'},409);
  const absent={...appt,attendance:'absent'};
  const groups=insights.absences([absent,{...absent,tel:'+33 6 99 99 99 99'},{...absent,clientId:7},
    {...absent,clientId:8},{...absent,status:'annule'},{...absent,attendance:'present'}]);
  assert.deepEqual(groups.map(g=>g.length),[2,1,1]);
});

test('kilométrage par véhicule, jours identiques, historique antidaté et correction d’un relevé',()=>{
  const v={id:1,immat:'AA-123-BB',km:'92000',readings:[
    {id:1,date:'2024-01-01',km:'90200'},{id:2,date:'2024-01-01',km:'90000'}]};
  const c={id:1,vehicules:[v],quotes:[{vehiculeId:1,id:2,date:'2024-01-03',vehiculeKm:'89900'}],
    invoices:[{vehiculeId:1,id:1,date:'2024-01-04',vehiculeKm:null},
      {vehiculeId:2,id:2,date:'2023-01-01',vehiculeKm:'150000'}]};
  const a={id:1,clientId:1,immat:'AA123BB',km:'91000',date:'2024-01-02',status:'confirme'};
  const points=insights.readings(c,v,[a,{...a,clientId:2},{...a,attendance:'absent'},{...a,immat:''}]);
  const today='2024-01-05';
  assert.equal(points.length,4);
  assert.equal(insights.conflicts(points,v.km,today).length,1);
  assert.equal(insights.conflicts(points,'80000',today).length,2);
  assert.equal(insights.conflicts(points,v.km,'2024-01-02').length,0);
  const check=(date,km)=>insights.checkInput(points,v.km,today,{date,km,kind:'quote',id:2});
  assert.equal(check('2023-12-01','80000'),null);
  assert.equal(check('2023-12-01','99000').kind,'book');
  assert.equal(check('2024-01-03','91111'),null);
  assert.equal(check(today,'90000').kind,'appt');
  assert.equal(check(today,'91500').kind,'vehicle');
  assert.equal(check(today,''),null);
});

test('suggestions du véhicule, reports, tarifs réels et prix manquants',()=>{
  const v={id:1,immat:'AA-123-BB'};
  const a={clientId:1,date:'2025-01-01',immat:'AA123BB',status:'confirme',services:['Révision','Diagnostic']};
  const item={qty:1.75,price:52.55,label:'revision'};
  const data={today:'2024-01-01',appointments:[a,{...a,date:'2024-12-01',attendance:'absent',services:['Absent']}],
    docTemplates:[{nom:'Entretien',items:[item]}]};
  const c={id:1,vehicules:[v],quotes:[{id:1,date:'2023-01-01',vehiculeId:1,
    items:[{...item,label:'Bougies',deferred:true},{...item,label:'Vidange',deferred:true}]}],
    invoices:[{id:1,vehiculeId:1,date:'2024-01-01',items:[{...item,label:'Vidange'}]},
      {id:2,vehiculeId:2,date:'2024-01-01',items:[{...item,label:'Autre véhicule'}]}]};
  const lines=insights.suggestions(data,c,v);
  assert.equal(lines[0].label,'Révision');
  assert.equal(lines[0].price,52.55);
  assert.equal(lines[0].qty,1.75);
  assert.equal(lines[1].price,'');
  assert.equal(lines.filter(l=>insights.key(l.label)==='revision').length,1);
  assert.match(lines.find(l=>l.label==='Bougies').source,/Reporté/);
  assert.match(lines.find(l=>l.label==='Vidange').source,/Facture/);
  assert.ok(!lines.some(l=>['Absent','Autre véhicule'].includes(l.label)));
});
