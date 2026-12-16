function setupDeadline(form,entry) {
  const {date,dueDate}=form.elements;
  let automatic=!entry;
  dueDate.value=entry?.dueDate || '';
  function update() {
    dueDate.min=date.value;
    if (!automatic || !date.value) return;
    const day=new Date(date.value+'T00:00:00Z');
    day.setUTCDate(day.getUTCDate()+30);
    dueDate.value=day.toISOString().slice(0,10);
  }
  dueDate.addEventListener('input',()=>automatic=false);
  date.addEventListener('input',update);
  update();
}
function deadlineHtml(entry) {
  const text=invoiceDeadline(entry,true);
  return text?`<small class="deadline ${entry.overdueDays?'late':''}">${escapeHtml(text)}</small>`:'';
}
function overduePanel() {
  if (!can('billing')) return '';
  const review=STATE.clients.flatMap(c=>c.invoices.filter(i=>i.statut==='impayée' && (i.overdueDays || !i.dueDate))
    .map(i=>({...i,clientId:c.id,client:c.nom})))
    .sort((a,b)=>b.overdueDays-a.overdueDays || b.ageDays-a.ageDays);
  const late=review.filter(i=>i.overdueDays);
  const missing=review.length-late.length;
  if (!review.length) return '';
  return `<details class="review-panel invoice-alert">
    <summary>${late.length?`<b>${late.length} facture${late.length>1?'s':''} en retard · ${eur(late.reduce((s,i)=>s+docTotal(i),0))}</b>`:''}
      ${missing?`<small>${missing} sans échéance</small>`:''}</summary>
    ${review.map(i=>`<div><div>FACT-${i.id} · ${escapeHtml(i.client)} · ${eur(docTotal(i))}${deadlineHtml(i)}</div>
      <button type="button" class="btn btn-line btn-sm" data-action="${i.dueDate?'see-invoice':'edit-invoice'}"
        data-id="${i.clientId}" data-did="${i.id}">${i.dueDate?'Voir la facture':'Fixer l’échéance'}</button></div>`).join('')}</details>`;
}

function bindSlotHints(form,existing) {
  const date=form.elements.date, field=form.elements.creneau;
  const box=document.createElement('div');
  box.className='slot-choices';
  box.setAttribute('aria-live','polite');
  form.querySelector('#apptOverlapWarning').before(box);
  const mark=()=>box.querySelectorAll('button').forEach(b=>b.setAttribute('aria-pressed',String(field.value===b.textContent)));
  field.addEventListener('input',mark);
  async function load() {
    const value=date.value;
    box.replaceChildren();
    if (!value || value<STATE.today) return;
    try {
      const path=existing && !existing.attendance && existing.status!=='annule'
        ? '/api/admin/appointments/'+existing.id+'/slots' : '/api/taken-slots';
      const day=await api('GET',path+'?date='+encodeURIComponent(value));
      if (value!==date.value) return;
      if (!day.recommended?.length) {
        box.textContent=day.closed?'Jour de fermeture':'Aucun créneau disponible';
        return;
      }
      box.append('Créneaux conseillés');
      for (const slot of day.recommended) {
        const button=document.createElement('button');
        button.type='button';
        button.textContent=slot;
        button.onclick=()=>{
          field.value=slot;
          field.dispatchEvent(new Event('input',{bubbles:true}));
        };
        box.append(button);
      }
      mark();
    } catch { if(value===date.value) box.textContent='Suggestions indisponibles'; }
  }
  date.addEventListener('change',load);
  load();
}

function leaveEditor() {
  const form=document.querySelector('#siteEditor form');
  if (form?.getAttribute('aria-busy')==='true') return false;
  return !form?.dataset.dirty || confirm('Quitter la page et abandonner les modifications du site ?');
}
window.addEventListener('beforeunload',event=>{
  if (!document.querySelector('#siteEditor form[data-dirty]')) return;
  event.preventDefault();
  event.returnValue='';
});

async function websitePhoto(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size>20000000) throw Error('Choisissez une image JPG, PNG ou WebP de moins de 20 Mo.');
  const image=await createImageBitmap(file);
  const scale=Math.min(1,1600/Math.max(image.width,image.height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(image.width*scale));
  canvas.height=Math.max(1,Math.round(image.height*scale));
  const ctx=canvas.getContext('2d');
  ctx.fillStyle='#17181b';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(image,0,0,canvas.width,canvas.height);
  image.close();
  for (const quality of [.84,.72,.58,.45]) {
    const data=canvas.toDataURL('image/jpeg',quality);
    if (data.startsWith('data:image/jpeg;') && data.length<=1400000) return data;
  }
  throw Error('Cette photo est trop lourde. Choisissez une image plus petite.');
}

async function mountWebsite(root) {
  root.textContent='Chargement du site…';
  let site;
  try { site=await api('GET','/api/admin/website'); }
  catch { root.textContent='Impossible de charger le site. Rouvrez l’onglet pour réessayer.'; return; }
  if (!root.isConnected) return;
  const days=['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
  const groups=[...new Set(site.fields.map(f=>f.group))];
  const button=(key,title)=>`<button class="btn btn-line btn-sm" type="button" data-edit="${key}">${title}</button>`;
  const controls=`<div class="item-controls">${button('up','↑ Monter')}${button('down','↓ Descendre')}${button('delete','Retirer')}</div>`;
  const sections=[['hours','Horaires'],['services','Prestations & tarifs'],['texts','Textes'],['photos','Photos'],['promotions','Bannières']];
  root.innerHTML=`<div class="admin-section-title">Site public</div>
    <div class="admin-section-sub">Préparez vos changements et vérifiez l’aperçu avant de publier. <a href="/" target="_blank" rel="noopener">Voir le site ↗</a></div>
    <form novalidate>
    <fieldset>
      <div class="editor-nav">${sections.map(([key,title])=>`<button type="button" data-view="${key}" aria-controls="edit-${key}">${title}</button>`).join('')}</div>
      <section id="edit-hours" class="admin-panel">
        <h3>Semaine type</h3>
        <p class="hint">Les disponibilités suivent ces horaires. Les fermetures exceptionnelles et les rendez-vous déjà pris sont conservés.</p>
        ${[1,2,3,4,5,6,0].map(day=>`<div class="edit-day" data-day="${day}">
          <label><input type="checkbox" class="day-on" ${site.hours[day].length?'checked':''}> ${days[day]}</label>
          <div class="time-ranges"></div>
          <div class="time-tools">${button('split','+ Pause')}${button('join','En continu')}</div>
        </div>`).join('')}
        <p class="hint">Décochez un jour pour le fermer. Ajoutez une pause pour séparer matin et après-midi.</p>
      </section>
      <section id="edit-services" class="admin-panel" hidden>
        <h3>Prestations et tarifs</h3>
        <p class="hint">Ces choix apparaissent dans le formulaire et l’agenda. Ajoutez un tarif ou un descriptif pour afficher la liste des prix sur le site. Un tarif vide indique « Sur devis ».</p>
        <div id="serviceRows"></div>${button('service','+ Ajouter une prestation')}
      </section>
      <section id="edit-texts" class="admin-panel" hidden>
        <h3>Textes de la page</h3><p class="hint">Ouvrez une rubrique pour modifier ses titres et ses paragraphes.</p>
        ${groups.map((group,i)=>`<details class="review-panel" ${i?'':'open'}><summary>${group}</summary>
          ${site.fields.filter(f=>f.group===group).map(f=>`<div class="field"><label for="text-${f.key}">${f.label}</label>
            ${f.max>120 ? `<textarea id="text-${f.key}" maxlength="${f.max}" required>${escapeHtml(site.texts[f.key])}</textarea>` :
            `<input type="text" id="text-${f.key}" maxlength="${f.max}" value="${escapeHtml(site.texts[f.key])}" required>`}</div>`).join('')}</details>`).join('')}
      </section>
      <section id="edit-photos" class="admin-panel" hidden>
        <h3>L’atelier en images</h3>
        <p class="hint">Jusqu’à six photos avant la rubrique des horaires. JPG, PNG ou WebP. Vérifiez que vous pouvez les publier et masquez les plaques visibles.</p>
        <div id="photoRows"></div><label class="btn btn-line btn-sm">+ Ajouter des photos<input id="photoFiles" type="file" accept="image/jpeg,image/png,image/webp" multiple hidden></label>
      </section>
      <section id="edit-promotions" class="admin-panel" hidden>
        <h3>Bannières promotionnelles</h3>
        <p class="hint">Les offres activées s’affichent en haut du site du premier au dernier jour inclus, à l’heure de Paris. Si plusieurs offres se chevauchent, elles suivent l’ordre de cette liste.</p>
        <div class="promo-simulate">
          <label class="field">Date pour l’aperçu<input type="date" id="promoDate" value="${site.today}"></label>
          ${button('today','Aujourd’hui')}${button('previewDate','Aperçu à cette date')}
        </div>
        <p class="hint">Changer la date d’aperçu ne modifie pas la programmation. Pensez à publier vos changements.</p>
        <div id="promoRows"></div>${button('offer','+ Ajouter une bannière')}
      </section>
      <div class="editor-toolbar"><output role="status"></output><div>${button('preview','Aperçu')}
        <button type="button" class="btn btn-fill btn-sm" data-edit="publish">Publier</button></div></div>
    </fieldset></form>`;
  const form=root.querySelector('form');
  const get=selector=>form.querySelector(selector);
  const rows=selector=>[...form.querySelectorAll(selector)];
  const output=get('output');
  const speak=(msg,error=false)=>{output.textContent=msg;output.classList.toggle('error',error);};
  const dirty=()=>{form.dataset.dirty='yes';speak('Modifications non publiées');};
  const busy=value=>{
    form.setAttribute('aria-busy',String(value));
    get('fieldset').disabled=value;
  };
  const show=key=>{
    rows('[data-view]').forEach(b=>{
      const match=b.dataset.view===key;
      b.setAttribute('aria-pressed',String(match));
      get('#edit-'+b.dataset.view).hidden=!match;
    });
  };
  show('hours');
  function ranges(row,list) {
    const enabled=row.querySelector('.day-on').checked;
    row.querySelector('.time-ranges').innerHTML=enabled?list.map(([a,b],i)=>`<div class="field">
      <input type="time" required value="${a}" aria-label="Ouverture ${days[row.dataset.day]} ${i+1}"> –
      <input type="time" required value="${b}" aria-label="Fermeture ${days[row.dataset.day]} ${i+1}"></div>`).join(''):'Fermé';
    row.querySelector('[data-edit=split]').hidden=!enabled || list.length===2;
    row.querySelector('[data-edit=join]').hidden=!enabled || list.length!==2;
  }
  const times=row=>[...row.querySelectorAll('.time-ranges input')].map(i=>i.value);
  const savedHours=structuredClone(site.hours);
  const readRanges=row=>{
    const v=times(row);
    return v.length===4?[[v[0],v[1]],[v[2],v[3]]]:v.length?[[v[0],v[1]]]:[];
  };
  for (const row of rows('.edit-day')) {
    const day=row.dataset.day;
    ranges(row,savedHours[day]);
    row.querySelector('.day-on').onchange=e=>{
      if(!e.target.checked) savedHours[day]=readRanges(row);
      ranges(row,savedHours[day].length?savedHours[day]:[['09:00','18:30']]);
    };
  }
  const services=get('#serviceRows'), photos=get('#photoRows');
  const promoRows=get('#promoRows');
  function offerStatus(row) {
    const active=row.querySelector('[data-enabled]').checked;
    const start=row.querySelector('[data-start]').value;
    const end=row.querySelector('[data-end]').value;
    const badge=row.querySelector('.offer-status');
    row.querySelector('[data-end]').min=start;
    badge.textContent=!active?'Désactivée':!start || !end || end<start?'Dates à vérifier':
      start>site.today?'À venir':end<site.today?'Terminée':'Active aujourd’hui';
    badge.classList.toggle('on',active && start && start<=site.today && end>=site.today);
  }
  function addOffer(offer) {
    const selected=value=>value?' selected':'';
    const row=document.createElement('div');
    row.className='edit-item';
    row.innerHTML=`<div class="offer-head"><label><input type="checkbox" data-enabled ${offer.enabled?'checked':''}> Activer cette bannière</label><span class="offer-status"></span></div>
      <label class="field">Titre de l’offre<input type="text" required maxlength="90" data-title value="${escapeHtml(offer.title)}" placeholder="Ex. Offre de printemps"></label>
      <label class="field">Précisions et conditions facultatives<textarea maxlength="220" data-copy>${escapeHtml(offer.description)}</textarea></label>
      <div class="offer-settings">
        <label class="field">Premier jour<input type="date" required data-start value="${offer.start}"></label>
        <label class="field">Dernier jour inclus<input type="date" required data-end value="${offer.end}"></label>
        <label class="field">Style<select data-tone><option value="lime">Vert citron</option><option value="dark"${selected(offer.tone==='dark')}>Noir et vert</option></select></label>
        <label class="field">Bouton<select data-action-link>
          ${[['rdv','Prendre rendez-vous'],['services','Nos prestations'],['contact','Nous contacter'],['none','Sans bouton']].map(([value,label])=>`<option value="${value}"${selected(offer.action===value)}>${label}</option>`).join('')}
        </select></label>
      </div>
      <div class="item-controls">${button('showOffer','Voir au premier jour')}</div>${controls}`;
    row.oninput=()=>offerStatus(row);
    promoRows.append(row);
    offerStatus(row);
  }
  site.promotions.forEach(addOffer);
  function addService(item={name:'',price:null,description:''}) {
    services.insertAdjacentHTML('beforeend',`<div class="edit-item">
      <div class="service-fields">
        <label class="field">Prestation<input required data-name type="text" maxlength="80" value="${escapeHtml(item.name)}"></label>
        <label class="field">Tarif en €<input data-price type="number" placeholder="Sur devis" step=".01" min="0" max="999999" value="${item.price??''}"></label>
        <label class="field">Affichage<select data-from><option value="fixed">Prix fixe</option><option value="from" ${item.from?'selected':''}>À partir de</option></select></label>
      </div>
      <label class="field">Description facultative<input data-description type="text" maxlength="240" value="${escapeHtml(item.description)}"></label>
      ${controls}</div>`);
  }
  function addPhoto(item) {
    const row=document.createElement('div');
    row.className='edit-item';
    row.innerHTML=`<img alt="Aperçu de la photo"><div><label class="field">Légende<input type="text" maxlength="120"></label>${controls}</div>`;
    row.querySelector('img').src=item.image || '/media/atelier/'+item.id;
    row.querySelector('input').value=item.caption || '';
    row.photo=item;
    photos.appendChild(row);
  }
  site.services.forEach(addService);
  site.photos.forEach(addPhoto);
  get('#photoFiles').onchange=async e=>{
    const files=[...e.target.files];
    e.target.value='';
    if (files.length+photos.children.length>6) return speak('Six photos au maximum.',true);
    busy(true);
    speak('Préparation des photos…');
    try {
      const items=[];
      for (const file of files) items.push({image:await websitePhoto(file)});
      items.forEach(addPhoto);
      dirty();
    } catch { speak('Photo illisible ou trop lourde. Choisissez un JPG, PNG ou WebP de moins de 20 Mo.',true); }
    finally {busy(false);}
  };
  function collect() {
    const data={revision:site.revision,texts:{},hours:[],services:[],photos:[],promotions:[]};
    for (const row of promoRows.children) {
      const field=key=>row.querySelector('[data-'+key+']');
      data.promotions.push({title:field('title').value,description:field('copy').value,
        start:field('start').value,end:field('end').value,enabled:field('enabled').checked,
        tone:field('tone').value,action:field('action-link').value});
    }
    for (const f of site.fields) data.texts[f.key]=get('#text-'+f.key).value;
    for (const row of rows('.edit-day')) data.hours[row.dataset.day]=readRanges(row);
    for (const row of services.children) {
      const input=row.querySelector('[data-price]');
      data.services.push({name:row.querySelector('[data-name]').value,description:row.querySelector('[data-description]').value,
        price:input.value===''?null:input.valueAsNumber,from:row.querySelector('select').value==='from'});
    }
    for (const row of photos.children) data.photos.push({...row.photo,caption:row.querySelector('input').value});
    return data;
  }
  async function save(preview) {
    const invalid=rows('input,select,textarea').find(i=>!i.validity.valid || (i.required && !i.value.trim()));
    if (invalid) {
      show(invalid.closest('section').id.slice(5));
      const details=invalid.closest('details');
      if(details) details.open=true;
      invalid.focus();
      invalid.reportValidity();
      return speak('Vérifiez le champ sélectionné.',true);
    }
    const data=collect();
    if (preview) data.previewDate=get('#edit-promotions').hidden?site.today:get('#promoDate').value || site.today;
    busy(true);
    speak(preview?'Préparation de l’aperçu…':'Publication…');
    try {
      const result=await api(preview?'POST':'PUT','/api/admin/website'+(preview?'/preview':''),data);
      if (!form.isConnected) return;
      if (preview) {
        openModal(`<div class="preview-head"><strong>Aperçu · ${fmtFr(data.previewDate)}</strong><button class="btn btn-line btn-sm">Fermer</button></div>
          <iframe title="Aperçu du site" sandbox=""></iframe>`);
        const modal=document.querySelector('#modalOverlay .modal');
        modal.classList.add('site-preview');
        modal.querySelector('button').onclick=closeModal;
        modal.querySelector('iframe').srcdoc=result.html;
        speak(form.dataset.dirty?'Modifications non publiées':'');
      } else {
        site=result;
        rows('#promoRows .edit-item').forEach(offerStatus);
        STATE.services=site.services.map(s=>s.name);
        photos.replaceChildren();
        site.photos.forEach(addPhoto);
        delete form.dataset.dirty;
        speak('Site publié');
        notice('Modifications publiées sur le site.','ok');
      }
    } catch (e) {
      speak(e.info?.message || (e.status===413?'Photos trop volumineuses.':'Enregistrement impossible. Vérifiez votre connexion.'),true);
    } finally {busy(false);}
  }
  form.addEventListener('input',e=>{if(e.target.id!=='promoDate') dirty();});
  form.onsubmit=e=>e.preventDefault();
  form.onclick=e=>{
    const target=e.target.closest('button');
    if (!target) return;
    if (target.dataset.view) return show(target.dataset.view);
    const key=target.dataset.edit;
    if (!key) return;
    if (key==='preview' || key==='previewDate') return save(true);
    if (key==='publish') return save(false);
    const row=target.closest('.edit-item,.edit-day');
    if (key==='today') { get('#promoDate').value=site.today; return; }
    if (key==='showOffer') {
      if (!row.querySelector('[data-enabled]').checked) return speak('Activez la bannière pour voir son aperçu.',true);
      get('#promoDate').value=row.querySelector('[data-start]').value;
      return save(true);
    }
    if (key==='offer') {
      if (promoRows.children.length>=8) return speak('Huit bannières au maximum.',true);
      const end=new Date(site.today+'T00:00:00Z');
      end.setUTCDate(end.getUTCDate()+6);
      addOffer({title:'',description:'',start:site.today,end:end.toISOString().slice(0,10),enabled:true,tone:'lime',action:'rdv'});
      promoRows.lastElementChild.querySelector('[data-title]').focus();
    } else if (key==='join' || key==='split') {
      const [a,...rest]=times(row), b=rest.at(-1);
      if (key==='join') ranges(row,[[a,b]]);
      else {
        const toMin=t=>Number(t.slice(0,2))*60+Number(t.slice(3));
        const label=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
        const left=toMin(a),right=toMin(b);
        if (!a || !b || right-left<90) return speak('Allongez la plage avant de la diviser.',true);
        const duration=right-left>=120?60:30;
        const cut=left<=690 && right>=810 ? 720 : left+Math.floor((right-left-duration)/2);
        ranges(row,[[a,label(cut)],[label(cut+duration),b]]);
      }
    } else if (key==='service') {
      if (services.children.length>=40) return speak('40 prestations au maximum.',true);
      addService();
      services.lastElementChild.querySelector('input').focus();
    } else if (key==='delete') {
      if (row.parentElement===services && services.children.length===1) return speak('Conservez au moins une prestation.',true);
      row.remove();
    } else if (key==='up') row.previousElementSibling?.before(row);
    else if (key==='down') row.nextElementSibling?.after(row);
    dirty();
  };
}
