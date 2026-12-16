const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {parseHTML} = require('linkedom');
const sharp = require('sharp');
const db = require('./db');
const {iso,validDate}=require('./calendar');
const {renderPromotions}=require('../public/promotions');

const source=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
const defaults=parseHTML(source).document;
const fields=[];
function field(key,group,label,selector,long=false) {
  fields.push({key,group,label,selector,max:long?800:120});
}
field('subtitle','Accueil','Surtitre','.hero .eyebrow');
field('title','Accueil','Titre','.hero h1 span');
field('accent','Accueil','Fin du titre en couleur','.hero h1 em');
field('intro','Accueil','Présentation','.hero .lede',true);
field('quickTitle','Accueil','Premier repère','.quickinfo div:first-child span');
field('quickValue','Accueil','Détail du premier repère','.quickinfo div:first-child strong');
field('onsiteTitle','Accueil','Dernier repère','.quickinfo div:last-child span');
field('onsiteValue','Accueil','Détail du dernier repère','.quickinfo div:last-child strong');
field('promise','Accueil','Mention sous la fiche atelier','.ticket-status span:last-child');
for(const [id,group] of Object.entries({services:'Expertises',process:'Étapes',horaires:'Accès',rdv:'Rendez-vous',avis:'Avis',faq:'Questions fréquentes'})) {
  field(id+'Title',group,'Titre','#'+id+' .section-head h2');
  field(id+'Intro',group,'Introduction','#'+id+' .section-head p',true);
}
for (const [selector,group,keys] of [
  ['.service','Expertises',[['.tag','Rubrique'],['h3','Titre'],['p','Description']]],
  ['.process-step','Étapes',[['.index','Repère'],['h3','Titre'],['p','Description']]],
  ['.feature','Atelier',[['.k','Titre'],['.v','Détail']]],
  ['.faq-item','Questions fréquentes',[['summary','Question'],['p','Réponse']]]
]) {
  defaults.querySelectorAll(selector).forEach((_,i)=>keys.forEach(([part,label])=>{
    field(selector.slice(1)+i+part.replace('.',''),group,label+' '+(i+1),selector+':nth-child('+(i+1)+') '+part,part==='p');
  }));
}
field('contact','Contact','Invitation à appeler','#contact h2');
function fieldNode(doc,spec) {
  const el=doc.querySelector(spec.selector);
  return el.localName==='summary' ? el.firstChild : el;
}
const original={
  texts:Object.fromEntries(fields.map(f=>[f.key,fieldNode(defaults,f).textContent.trim()])),
  hours:Array.from({length:7},(_,i)=>i ? [['09:00',i===6?'14:00':'18:30']] : []),
  services:Array.from(defaults.querySelectorAll('#serviceChips input'),el=>({name:el.value,description:'',price:null,from:false})),
  photos:[],promotions:[]
};
let cache;
function current() {
  const {revision}=db.prepare('SELECT revision FROM website WHERE id=1').get();
  if (revision!==cache?.revision) {
    const {content}=db.prepare('SELECT content FROM website WHERE id=1').get();
    const saved=content ? JSON.parse(content) : original;
    cache={revision,data:{...original,...saved,texts:{...original.texts,...saved.texts},revision}};
  }
  return cache.data;
}
function read(req,res) {
  res.json({...current(),today:iso(new Date()),fields:fields.map(({selector,...rest})=>rest)});
}
function activePromotions(today,data=current()) {
  return data.promotions.filter(p=>p.enabled && p.start<=today && today<=p.end)
    .map(({title,description,end,tone,action})=>({title,description,end,tone,action}));
}
function normalizePromotions(list) {
  validate(Array.isArray(list) && list.length<=8,'Huit bannières au maximum.');
  return list.map((p,i)=>{
    validate(validDate(p?.start) && validDate(p.end) && p.start<=p.end,
      'Vérifiez les dates de la bannière '+(i+1)+'. La fin doit suivre le début ou tomber le même jour.');
    validate(typeof p.enabled==='boolean' && ['lime','dark'].includes(p.tone) &&
      ['rdv','services','contact','none'].includes(p.action),'Options de bannière invalides.');
    return {title:clean(p.title,90),description:clean(p.description,220,true),start:p.start,end:p.end,
      tone:p.tone,action:p.action,enabled:p.enabled};
  });
}
const dayNames=['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
const dayIds=['dim','lun','mar','mer','jeu','ven','sam'];
function minutes(t) {
  const [h,m]=t.split(':').map(Number);
  return h*60+m;
}
function clock(t) {
  return Math.floor(t/60)+'h'+(t%60 ? String(t%60).padStart(2,'0') : '');
}
function windows(day) {
  return current().hours[day].map(pair=>pair.map(minutes));
}
function validate(ok,message) {
  if (!ok) throw Object.assign(new Error(message),{invalid:true});
}
function clean(s,max,optional=false) {
  validate(typeof s==='string' && (optional || s.trim()) && s.length<=max && !s.includes('\0'),'Vérifiez les textes et leur longueur.');
  return s.trim();
}
function normalize(input) {
  const texts=Object.fromEntries(fields.map(f=>[f.key,clean(input.texts?.[f.key],f.max)]));
  validate(Array.isArray(input.hours) && input.hours.length===7,'La semaine doit comporter sept jours.');
  const hours=input.hours.map((pairs,day)=>{
    const error='Horaires du '+dayNames[day].toLowerCase()+' incorrects. Prévoyez au moins 30 minutes par plage, dans l’ordre et sans chevauchement.';
    validate(Array.isArray(pairs) && pairs.length<=2,error);
    let last=-1;
    return pairs.map(pair=>{
      validate(Array.isArray(pair) && pair.length===2 && pair.every(t=>typeof t==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)),error);
      const [a,b]=pair.map(minutes);
      validate(a>last && b-a>=30,error);
      last=b;
      return pair;
    });
  });
  const names=new Set();
  validate(Array.isArray(input.services) && input.services.length && input.services.length<=40,'Prévoyez de 1 à 40 prestations.');
  const services=input.services.map(s=>{
    const name=clean(s?.name,80).replace(/\s+/g,' ');
    const key=name.toLocaleLowerCase('fr');
    validate(!names.has(key),'Deux prestations portent le même nom.');
    names.add(key);
    const price=s.price;
    validate(price===null || (typeof price==='number' && price>=0 && price<=999999 && Number(price.toFixed(2))===price),'Le tarif doit être positif, avec deux décimales au maximum.');
    return {name,description:clean(s.description,240,true),price,from:price!==null && s.from===true};
  });
  validate(Array.isArray(input.photos) && input.photos.length<=6,'Choisissez jusqu’à six photos.');
  // An editor already open during a deployment must not silently erase the banners.
  const promotions=normalizePromotions(input.promotions===undefined?current().promotions:input.promotions);
  return {texts,hours,services,photos:[],promotions};
}
async function prepare(input) {
  const data=normalize(input);
  const added=new Map();
  for (const p of input.photos) {
    const caption=clean(p?.caption,120,true);
    let id=p.id;
    if (p.image) {
      validate(typeof p.image==='string' && p.image.length<=1400000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p.image),'Photo trop grande ou format invalide.');
      id=randomUUID();
      try {
        const image=sharp(Buffer.from(p.image.split(',')[1],'base64'),{limitInputPixels:4000000});
        if ((await image.metadata()).format!=='jpeg') throw Error();
        added.set(id,await image.rotate().resize({width:1600,height:1600,fit:'inside',withoutEnlargement:true}).webp({quality:82}).toBuffer());
      } catch {
        validate(false,'Photo illisible. Essayez une autre image.');
      }
    } else {
      validate(current().photos.some(old=>old.id===id) && !data.photos.some(x=>x.id===id),'Cette photo n’est plus disponible.');
    }
    data.photos.push({id,caption});
  }
  return {data,added};
}
function publish(preview) {
  return async(req,res,next)=>{
    const input=req.body;
    const stale=()=>res.status(409).json({message:'Le site a été modifié entre-temps. Rechargez la page avant de publier.'});
    if (input?.revision!==current().revision) return stale();
    try {
      const {data,added}=await prepare(input);
      if (preview) {
        const day=input.previewDate || iso(new Date());
        validate(validDate(day),'Date d’aperçu invalide.');
        return res.json({html:render(data,day,added)});
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous=current();
        if (previous.revision!==input.revision) {
          db.exec('ROLLBACK');
          return stale();
        }
        for(const [id,bytes] of added) db.prepare('INSERT INTO website_photos VALUES (?,?)').run(id,bytes);
        for(const p of previous.photos) {
          if (!data.photos.some(x=>x.id===p.id)) db.prepare('DELETE FROM website_photos WHERE id=?').run(p.id);
        }
        db.prepare('UPDATE website SET content=?,revision=revision+1 WHERE id=1').run(JSON.stringify(data));
        db.exec('COMMIT');
      } catch(err) {
        db.exec('ROLLBACK');
        throw err;
      }
      read(req,res);
    } catch (err) {
      if (err.invalid) return res.status(400).json({message:err.message});
      next(err);
    }
  };
}
function photo(req,res) {
  const row=db.prepare('SELECT bytes FROM website_photos WHERE id=?').get(req.params.id);
  if (!row) return res.sendStatus(404);
  res.type('image/webp').set('X-Content-Type-Options','nosniff').send(Buffer.from(row.bytes));
}

function render(data,day,previewImages) {
  const doc=parseHTML(source).document;
  renderPromotions(doc.getElementById('promotions'),activePromotions(day,data));
  const append=(parent,tag,text,cls)=>{
    const el=doc.createElement(tag);
    if (text) el.textContent=text;
    if (cls) el.className=cls;
    parent.appendChild(el);
    return el;
  };
  for (const spec of fields) fieldNode(doc,spec).textContent=data.texts[spec.key];
  const ticket=doc.querySelector('.ticket dl');
  [...ticket.children].slice(4).forEach(row=>row.remove());
  let previous;
  for (const day of [1,2,3,4,5,6,0]) {
    const ranges=data.hours[day];
    const label=ranges.map(pair=>pair.map(t=>clock(minutes(t))).join(' – ')).join(' / ');
    const row=doc.getElementById('row-'+dayIds[day]);
    row.className=label?'':'closed';
    row.lastElementChild.textContent=label || 'Fermé';
    if (!label) { previous=null; continue; }
    if (previous?.label===label) {
      previous.dt.textContent=previous.day.slice(0,3)+'–'+dayNames[day].slice(0,3);
    } else {
      const line=append(ticket,'div','','ticket-row');
      previous={label,day:dayNames[day],dt:append(line,'dt',dayNames[day])};
      append(line,'dd',label);
    }
  }
  const chips=doc.getElementById('serviceChips');
  chips.replaceChildren();
  const prices=data.services.some(s=>s.price!==null || s.description)
    ? append(doc.querySelector('#services .wrap'),'div','','price-list') : null;
  if (prices) append(prices,'h3','Prestations et tarifs');
  for(const s of data.services) {
    const amount=s.price===null?'Sur devis':(s.from?'À partir de ':'')+s.price.toLocaleString('fr-FR',{style:'currency',currency:'EUR'});
    const chip=append(chips,'label','','chip');
    const box=append(chip,'input');
    box.type='checkbox';
    box.name='service';
    box.value=s.name.replaceAll('&','&amp;');
    append(chip,'span',s.name+(s.price===null?'':' · '+amount));
    if (prices) {
      const line=append(prices,'div');
      const info=append(line,'div',s.name);
      if (s.description) append(info,'small',s.description);
      append(line,'strong',amount);
    }
  }
  if (data.photos.length) {
    const gallery=doc.createElement('section');
    doc.getElementById('atelier').after(gallery);
    gallery.className='garage-gallery';
    const wrap=append(gallery,'div','','wrap');
    append(wrap,'h2','L’atelier en images');
    const grid=append(wrap,'div');
    for (const p of data.photos) {
      const figure=append(grid,'figure');
      const img=append(figure,'img');
      img.setAttribute('alt',(p.caption || 'Atelier MyCarStore').replaceAll('&','&amp;'));
      img.setAttribute('loading','lazy');
      const bytes=previewImages?.get(p.id);
      img.setAttribute('src',bytes?'data:image/webp;base64,'+bytes.toString('base64'):'/media/atelier/'+p.id);
      if(p.caption) append(figure,'figcaption',p.caption);
    }
  }
  if (previewImages) doc.querySelectorAll('script,iframe').forEach(el=>el.remove());
  return doc.toString();
}
function home(req,res) {
  const data=current();
  const today=iso(new Date());
  if (cache.day!==today) {
    cache.html=render(data,today);
    cache.day=today;
  }
  res.set('Cache-Control','no-cache').type('html').send(cache.html);
}
module.exports={current,windows,clock,read,home,publish,photo,activePromotions};
