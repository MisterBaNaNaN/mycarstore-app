const test=require('node:test');
const assert=require('node:assert/strict');
const {once}=require('node:events');
const {parseHTML}=require('linkedom');
const sharp=require('sharp');
process.env.DB_PATH=':memory:';
for(const k of Object.keys(process.env)) if(/^(TWILIO|RESEND|GOOGLE)/.test(k)) delete process.env[k];
const app=require('../server');
const db=require('../lib/db');
const auth=require('../lib/auth');
const {deadline,paymentInfo}=require('../lib/billing');
const {availability,iso,publicStatus}=require('../lib/schedule');
let server,url,owner,editor,tech;
test.before(async()=>{
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  url='http://127.0.0.1:'+server.address().port;
  db.exec(`INSERT INTO admin_users(username,password_hash,password_salt,created_at,permissions) VALUES
    ('owner','x','x','2024-01-01',NULL),('editor','x','x','2024-01-01','["settings"]'),('tech','x','x','2024-01-01','["clients","agenda"]');
    INSERT INTO clients(created_at,nom,tel,email,notes) VALUES ('2024-01-01','Alice','','','');
    INSERT INTO invoices(client_id,date,statut,items) VALUES (1,'2024-01-01','impayée','[]');`);
  [owner,editor,tech]=[1,2,3].map(id=>auth.COOKIE_NAME+'='+auth.createSessionToken(id).token);
});
test.after(()=>{server.close();db.close();});
async function api(path,cookie='',body,status=200,method=body?'POST':'GET'){
  const r=await fetch(url+'/api'+path,{method,headers:{cookie,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(r.status,status,method+' '+path+' '+r.status);
  if (r.ok) return r.json();
}
const edit='/admin/website';
const publish=(data,status=200)=>api(edit,editor,data,status,'PUT');
const page=async(path='/')=>parseHTML(await (await fetch(url+path)).text()).document;
function futureDay(dow) {
  const d=new Date();
  d.setDate(d.getDate()+14-d.getDay()+dow);
  return iso(d);
}
test('échéances calendaires, changements d’heure et paiement',()=>{
  assert.equal(deadline('2024-02-01'),'2024-03-02');
  assert.equal(deadline('2024-02-01',''),null);
  assert.equal(deadline('2024-02-01','2024-02-30'),false);
  const invoice={date:'2026-03-22',statut:'impayée',due_date:'2026-03-29'};
  assert.equal(paymentInfo(invoice,new Date('2026-03-29T23:59:59')).overdueDays,0);
  assert.equal(paymentInfo(invoice,new Date('2026-03-30T00:00:00')).overdueDays,1);
  assert.equal(paymentInfo({...invoice,statut:'payée'},new Date('2026-04-04T00:00:00')).overdueDays,0);
});
test('les anciennes factures sans échéance sont séparées des vrais retards et le paiement retire l’alerte',async()=>{
  const path='/admin/clients/1/invoices';
  const data={date:'2024-01-01',items:[{label:'Diagnostic',qty:1,price:49.95}]};
  await api(path,owner,{...data,dueDate:'2023-12-31'},400);
  const {id}=await api(path,owner,data,201);
  const unpaid=async()=>(await api('/admin/reports',owner)).unpaidInvoices;
  const [late,legacy]=await unpaid();
  assert.equal(late.id,id);
  assert.equal(late.dueDate,'2024-01-31');
  assert.ok(late.overdueDays>0);
  assert.ok(legacy.ageDays>0);
  assert.equal(legacy.overdueDays,0);
  assert.equal(legacy.dueDate,null);
  const update=(body,status)=>api('/admin/invoices/'+id,owner,body,status,'PATCH');
  await update({dueDate:'2024-02-31'},400);
  await update({dueDate:'2024-02-01'});
  assert.equal((await unpaid())[0].dueDate,'2024-02-01');
  await update({statut:'payée'});
  assert.equal((await unpaid()).length,1);
  const paid=(await api('/admin/state',owner)).clients[0].invoices.find(i=>i.id===id);
  assert.equal(paid.overdueDays,0);
  assert.equal(paid.dueDate,'2024-02-01');
});
test('le site et son aperçu nécessitent le droit Réglages, les données invalides restent sans effet',async()=>{
  await api(edit,'',undefined,401);
  await api(edit,tech,undefined,403);
  const data=await api(edit,editor);
  await api(edit,tech,data,403,'PUT');
  await api(edit+'/preview',tech,data,403);
  await publish({...data,photos:[{caption:'Erreur',image:'data:image/jpeg;base64,SGVsbG8='}]},400);
  await publish({...data,photos:[{caption:'Inconnue',id:'unknown'}]},400);
  await publish({...data,services:[data.services[0],data.services[0]]},400);
  await publish({...data,services:[{...data.services[0],price:-1}]},400);
  data.hours[2]=[['08:30','13:00'],['12:00','16:00']];
  await publish(data,400);
  assert.equal((await api(edit,owner)).revision,data.revision);
});
test('aperçu privé, publication, texte échappé, devises, photos WebP, concurrence et suppression',async()=>{
  const data=await api(edit,owner);
  const original=structuredClone(data);
  const bytes=await sharp({create:{width:25,height:20,channels:3,background:'orange'}}).jpeg().toBuffer();
  const caption='Mécanique & entretien';
  data.photos=[{caption,image:'data:image/jpeg;base64,'+bytes.toString('base64')}];
  data.texts.title='Atelier <b>en ville</b> & environs';
  data.services=[{name:'Lavage & finition',description:'À la main',from:true,price:15.49}];
  const preview=await api(edit+'/preview',editor,data);
  assert.ok(preview.html.includes('data:image/webp;base64,'));
  assert.ok(!preview.html.includes('<script'));
  assert.equal((await page()).querySelector('.hero h1 span').textContent,original.texts.title);
  assert.equal(db.prepare('SELECT count(*) AS n FROM website_photos').get().n,0);
  const saved=await publish(data);
  await publish(original,409);
  const src='/media/atelier/'+saved.photos[0].id;
  for (const path of ['/','/index.html']) {
    const doc=await page(path);
    assert.equal(doc.querySelector('.hero h1 span').textContent,data.texts.title);
    assert.equal(doc.querySelector('.hero h1 b'),null);
    assert.equal(doc.querySelector('#serviceChips input').value,data.services[0].name);
    assert.match(doc.querySelector('.price-list strong').textContent,/À partir de 15,49/);
    assert.equal(doc.querySelector('.garage-gallery img').getAttribute('src'),src);
    assert.equal(doc.querySelector('.garage-gallery figcaption').textContent,caption);
  }
  assert.deepEqual((await api('/admin/state',tech)).services,[data.services[0].name]);
  const photo=await fetch(url+src);
  assert.equal(photo.headers.get('content-type'),'image/webp');
  assert.equal((await sharp(Buffer.from(await photo.arrayBuffer())).metadata()).width,25);
  await publish({...original,revision:saved.revision});
  assert.equal((await fetch(url+src)).status,404);
});
test('un trou entre deux rendez-vous passe en priorité et reste soumis au contrôle de disponibilité',async()=>{
  const date=futureDay(1);
  const base={date,nom:'Alex',tel:'0600000000',email:'example@example.org',services:['Diagnostic panne']};
  const add=(creneau,status)=>api('/admin/appointments',owner,{...base,creneau,status},201);
  const first=await add('9h – 10h','en_attente');
  await add('11h – 12h','confirme');
  await add('10h – 11h','annule');
  const day=await api('/taken-slots?date='+date);
  assert.deepEqual(day.recommended,['10h – 11h']);
  assert.ok(day.available.includes('17h – 18h30'));
  assert.deepEqual(day.taken,['9h – 10h','11h – 12h']);
  const moving=await api('/admin/appointments/'+first.id+'/slots?date='+date,owner);
  assert.ok(moving.available.includes('9h – 10h'));
  const booking={...base,creneau:day.recommended[0]};
  await api('/appointments','',booking,201);
  await api('/appointments','',booking,409);
  assert.ok(!availability(date).recommended.includes(booking.creneau));
  const later=availability(date,new Date(date+'T15:15:00'));
  assert.ok(later.recommended.every(slot=>later.available.includes(slot) && /^(16|17)h/.test(slot)));
});
test('horaires du dimanche, pause, fermeture exceptionnelle et durée d’un déplacement',async()=>{
  const data=await api(edit,editor);
  const original=structuredClone(data);
  data.hours[0]=[['08:30','11:30'],['13:15','15:45']];
  data.hours[2]=[];
  const saved=await publish(data);
  const date=futureDay(0);
  assert.equal((await page()).querySelector('#row-dim td:last-child').textContent,'8h30 – 11h30 / 13h15 – 15h45');
  const day=await api('/taken-slots?date='+date);
  assert.deepEqual(day.available,['8h30 – 9h30','9h30 – 10h30','10h30 – 11h30','13h15 – 14h15','14h15 – 15h45']);
  assert.equal(availability(futureDay(2)).closed,true);
  const noon=new Date(date+'T12:05:00');
  const status=publicStatus(noon);
  assert.equal(status.info.open,false);
  assert.match(status.info.text,/13h15/);
  assert.equal(publicStatus(new Date(date+'T13:15:00')).info.open,true);
  const moving=availability(date,noon,{mode:'open'},{id:999,creneau:'10h – 12h'});
  assert.deepEqual(moving.available,['13h15 – 15h15']);
  for (const st of [{mode:'vacation',vacationUntil:date},{mode:'closed_today',closedTodayDate:date}]) {
    const closed=availability(date,noon,st);
    assert.equal(closed.closed,true);
    assert.deepEqual(closed.recommended,[]);
  }
  await publish({...original,revision:saved.revision});
  assert.equal(availability(date).closed,true);
});
