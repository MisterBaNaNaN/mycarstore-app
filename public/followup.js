let followup = {missed:[],pending:[],mileage:[]};

function setWorkshopState(data) {
  const changed=STATE.access && JSON.stringify(STATE.access)!==JSON.stringify(data.access);
  STATE=data;
  if (changed) {
    closeModal();
    REPORTS=null;
    adminState.tab='dashboard';
    notice('Vos accès ont été modifiés.','ok');
  }
  const missed=WorkshopInsights.absences(data.appointments);
  const pending=data.appointments.filter(a=>a.phase==='past' && !a.attendance)
    .sort((a,b)=>b.date.localeCompare(a.date) || creneauStartMinutes(b.creneau)-creneauStartMinutes(a.creneau));
  const mileage=[];
  for (const c of data.clients) for (const v of c.vehicules) {
    const points=WorkshopInsights.readings(c,v,data.appointments);
    const issues=WorkshopInsights.conflicts(points,v.km,data.today);
    if (issues.length) mileage.push({c,v,issues});
  }
  followup={missed,pending,mileage};
  if (changed) renderAdmin();
}

function reviewSummary() {
  const items=[
    ['attendance','Présences à vérifier',followup.pending.length,'appointments'],
    ['missed','Clients avec absences répétées',followup.missed.filter(g=>g.length>1).length,'appointments'],
    ['duplicates','Doublons possibles',STATE.duplicates.length,'clients'],
    ['mileage','Kilométrages à vérifier',followup.mileage.length,'clients'],
    ['repairs','Réparations répétées',STATE.repeatedRepairs?.length || 0,'clients']
  ].filter(x=>x[2]);
  if (!items.length) return '';
  return `<div class="review-links">${items.map(([name,label,n,tab])=>
    `<button data-action="review" data-tab="${tab}" data-id="${name}"><strong>${n}</strong> ${label}<span>→</span></button>`).join('')}</div>`;
}
function reviewPanel(id,title,rows,empty,help,expanded=false) {
  if (!rows.length && !empty) return '';
  return `<details id="review-${id}" class="review-panel" ${expanded?'open':''}>
    <summary>${title} <span>${rows.length}</span></summary>
    <p class="hint">${rows.length ? help : empty}</p><div class="review-rows">${rows.join('')}</div></details>`;
}
function duplicatePanel(client) {
  const pairs=STATE.duplicates.filter(p=>!client || p.ids.includes(client.id));
  const rows=pairs.map(p=>{
    const names=p.ids.map(id=>findClient(id).nom);
    return `<div class="review-row"><div><strong>${escapeHtml(names.join(' / '))}</strong>
      <small>Correspondance · ${p.reasons.join(' + ')}</small></div>
      <button class="btn btn-line btn-sm" data-action="compare" data-id="${p.ids.join('-')}">Comparer</button></div>`;
  });
  return reviewPanel('duplicates','Doublons possibles',rows,client?'':'Aucune correspondance détectée.',
    'Comparez les coordonnées avant de fusionner. Deux personnes peuvent avoir le même nom ou partager un numéro.',!!client);
}
function comparePair(key) {
  const pair=STATE.duplicates.find(p=>p.ids.join('-')===key);
  if (!pair) return refreshState();
  const clients=pair.ids.map(id=>findClient(id));
  openModal(`<div class="admin-panel-head"><h3>Comparer les fiches</h3><button class="btn btn-line btn-sm" data-close>Fermer</button></div>
    <p class="hint">Correspondance sur ${pair.reasons.join(' et ').toLowerCase()}. ${can('merge')?'Choisissez la fiche principale à conserver.':'Seules les personnes autorisées peuvent fusionner ces fiches.'}</p>
    <form id="pairForm"><div class="pair-grid">${clients.map(c=>`<label>
      <span class="book-meta">${can('merge')?`<input type="radio" name="keep" value="${c.id}" required> Conserver · `:''}N° ${c.id}</span>
      <strong>${escapeHtml(c.nom)}</strong>
      <small>${escapeHtml(c.tel || 'Sans téléphone')}<br>${escapeHtml(c.email || 'Sans e-mail')}<br>${escapeHtml(c.adresse || 'Sans adresse')}</small>
      <small>${c.vehicules.length} véhicule${c.vehicules.length>1?'s':''}${escapeHtml(c.vehicules.map(v=>v.immat).filter(Boolean).map(plate=>' · '+plate).join(''))}
      ${can('agenda')?`<br>${STATE.appointments.filter(a=>a.clientId===c.id).length} RDV`:''}
      ${can('billing')?`<br>${c.quotes.length} devis · ${c.invoices.length} facture${c.invoices.length>1?'s':''}`:''}</small>
      <small>${escapeHtml(c.notes || 'Aucune note')}</small></label>`).join('')}</div>
    ${can('merge')?`<div id="previewPair" aria-live="polite"></div>
      <p class="hint">Les coordonnées manquantes seront complétées et les variantes conservées dans les notes. Les historiques, documents et étiquettes seront réunis. Chaque véhicule gardera son carnet.</p>
      <p class="hint">Les accès aux deux espaces clients seront désactivés. Créez ensuite une nouvelle invitation sur la fiche conservée.</p>
      <label class="queue-opt"><input type="checkbox" required> Je confirme qu’il s’agit de la même personne. Cette fusion est définitive.</label>
      <div class="modal-actions"><button type="submit" class="btn btn-fill" disabled>Fusionner les fiches</button></div>`:''}</form>`);
  const f=document.getElementById('pairForm');
  f.closest('.modal').querySelector('[data-close]').onclick=closeModal;
  if (!can('merge')) return;
  const btn=f.querySelector('button');
  f.onchange=()=>{
    const chosen=clients.find(c=>c.id===Number(f.keep.value));
    if (!chosen) return;
    const other=clients.find(c=>c!==chosen);
    document.getElementById('previewPair').innerHTML=`<strong>Après fusion · n° ${chosen.id}</strong>
      <p>${escapeHtml(['nom','tel','email','adresse'].map(k=>chosen[k] || other[k]).filter(Boolean).join(' · '))}</p>`;
    btn.disabled=!f.checkValidity();
  };
  f.onsubmit=async e=>{
    e.preventDefault();
    btn.disabled=true;
    const id=Number(f.keep.value);
    try {
      await api('POST','/api/admin/clients/'+id+'/merge',{sourceId:pair.ids.find(x=>x!==id),version:pair.version});
      closeModal();
      adminState.tab='client'; adminState.clientId=id;
      await refreshState();
      window.scrollTo(0,0);
      notice('Fiches réunies et historiques conservés.','ok');
    } catch (err) {
      closeModal();
      await refreshState();
      notice(err.status===409?'Les fiches ont changé. Comparez-les à nouveau.':'Fusion impossible. Vérifiez les fiches.','warn');
    }
  };
}

function attendanceLabel(a) {
  if (!a.phase) return apptStatusChip(a.status);
  const label=a.attendance==='absent'?'Absent':a.attendance==='present'?'Présent':a.phase==='past'?'À vérifier':'En cours';
  return `<span class="chip-status ${a.attendance==='absent'?'tone-overdue':a.attendance?'tone-paid':'tone-soon'}">${label}</span>`;
}
function missedHint(clientId) {
  const group=followup.missed.find(g=>g[0].clientId===clientId);
  if (!group || !clientId) return '';
  return `<br><span class="chip-status tone-overdue">${group.length} absence${group.length>1?'s':''} · ${escapeHtml(fmtFr(group[0].date))}</span>`;
}
function attendancePanels() {
  const rows=followup.pending.map(a=>`<div class="review-row">
    <div><strong>${escapeHtml(a.nom)}</strong><small>${fmtFr(a.date)} · ${escapeHtml(a.creneau)}</small></div>
    <button class="btn btn-line btn-sm" data-action="open-appt" data-id="${a.id}">Vérifier</button></div>`);
  const missed=followup.missed.map(g=>`<div class="review-row">
    <div><strong>${escapeHtml(g[0].nom)} · ${g.length} absence${g.length>1?'s':''}</strong>
    <small>${escapeHtml(g[0].tel)} ${!g[0].clientId?'· sans fiche':''}</small></div>
    <div class="row-actions">${g.map(a=>`<button class="btn btn-line btn-sm" data-action="open-appt" data-id="${a.id}">${fmtFr(a.date)} · ${escapeHtml(a.creneau)}</button>`).join('')}</div></div>`);
  return reviewPanel('attendance','Présences à vérifier',rows,'Tout est à jour.',
    'Les créneaux confirmés et terminés sont proposés ici. Vérifiez chaque présence avec l’atelier.')+
    reviewPanel('missed','Clients absents',missed,'Aucune absence signalée.',
      'Absences confirmées par l’équipe, regroupées par fiche ou, sans fiche, par téléphone. Cliquez sur une date pour corriger.');
}
function attachAttendance(a) {
  const block=document.getElementById('attendanceEdit');
  if (!block) return;
  block.innerHTML=a.phase?`<div class="presence-box"><strong>Présence au rendez-vous</strong> ${attendanceLabel(a)}
    <div class="row-actions">${[['present','Présent'],['absent','Absent'],['','Effacer le pointage']]
      .filter(([value])=>value!==a.attendance && (value!=='absent' || a.phase==='past')).map(([value,label])=>
        `<button type="button" class="btn btn-line btn-sm" data-mark="${value}">${label}</button>`).join('')}</div>
    <small>${a.phase==='past'?'Le pointage reste interne au garage.':'L’absence peut être signalée après la fin du créneau.'}</small></div>`:'';
  block.querySelectorAll('[data-mark]').forEach(btn=>btn.onclick=async()=>{
    block.querySelectorAll('button').forEach(b=>b.disabled=true);
    try {
      await api('PATCH','/api/admin/appointments/'+a.id+'/attendance',
        {date:a.date,creneau:a.creneau,previous:a.attendance,attendance:btn.dataset.mark});
      closeModal();
      await refreshState();
      notice('Pointage mis à jour.','ok');
    } catch {
      closeModal();
      await refreshState();
      notice('Le créneau ou le pointage a changé. Vérifiez le rendez-vous.','warn');
    }
  });
}

function readingLabel(p) {
  const sources={quote:'Devis',invoice:'Facture',vehicle:'Fiche actuelle',appt:'RDV déclaré',book:'Carnet'};
  return sources[p.kind]+(p.id?' n° '+p.id:'')+(p.date?' · '+fmtFr(p.date):'')+' · '+p.km.toLocaleString('fr-FR')+' km';
}
function mileagePanel(client) {
  const rows=followup.mileage.filter(x=>!client || client.id===x.c.id).map(({c,v,issues})=>
    `<div class="review-row"><div><strong>${escapeHtml([c.nom,v.marque,v.modele,v.immat].filter(Boolean).join(' · '))}</strong>
      ${issues.map(([high,low])=>`<small>${readingLabel(high)} → <b>${readingLabel(low)}</b></small>`).join('')}</div>
      ${client?`<button class="btn btn-line btn-sm" data-action="edit-vehicle" data-id="${c.id}" data-did="${v.id}">Modifier le véhicule</button>`:
      `<button class="btn btn-line btn-sm" data-action="open-client" data-id="${c.id}">Voir la fiche</button>`}</div>`);
  return reviewPanel('mileage','Kilométrages à vérifier',rows,client?'':'Aucune baisse détectée.',
    'Un relevé est inférieur à un précédent. Vérifiez la date et la source avant de corriger.',!!client);
}
function watchMileage(form,kind,id,vehicle) {
  const field=form.elements[kind==='invoice' || kind==='quote' ? 'vehiculeKm':'km'];
  const msg=document.createElement('p');
  msg.className='km-warning';
  msg.setAttribute('role','status');
  field.closest('label,.field').append(msg);
  function check() {
    const vid=vehicle || Number(form.vehiculeId?.value);
    const c=STATE.clients.find(c=>c.vehicules.some(v=>v.id===vid));
    const v=c?.vehicules.find(x=>x.id===vid);
    const date=form.elements.date?.value || STATE.today;
    const warning=v && WorkshopInsights.checkInput(WorkshopInsights.readings(c,v,STATE.appointments),v.km,STATE.today,
      {kind,id,date,km:field.value});
    msg.textContent=warning?'Kilométrage à vérifier. '+readingLabel(warning)+'.':'';
  }
  field.addEventListener('input',check);
  form.elements.date?.addEventListener('input',check);
  form.vehiculeId?.addEventListener('change',check);
  check();
}
function reviewAction(action,target) {
  const id=target.dataset.id;
  if (action==='review') {
    jumpTo(target.dataset.tab);
    const panel=document.getElementById('review-'+id);
    if (panel) {
      panel.open=true;
      panel.scrollIntoView({block:'start'});
    }
  } else if (action==='compare') comparePair(id);
  else if (action==='rights') editPermissions(Number(id));
  else return false;
  return true;
}

function quoteAssistant(form,c,editingId,addRow,update) {
  const assistant=document.createElement('details');
  assistant.className='review-panel quote-assistant';
  assistant.open=!editingId;
  assistant.innerHTML=`<summary>Assistant de devis</summary>
    <p class="hint">Ajoutez les prestations utiles, puis vérifiez les quantités et tarifs avant de créer le devis.</p>
    <input type="search" placeholder="Filtrer les suggestions…" aria-label="Filtrer les suggestions" autocomplete="off">
    <div class="suggestions"></div><small role="status"></small>`;
  document.getElementById('vehKmField').after(assistant);
  const items=form.querySelector('#docItems');
  const search=assistant.querySelector('input');
  const results=assistant.querySelector('.suggestions');
  const status=assistant.querySelector('[role=status]');
  search.onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
  const key=WorkshopInsights.key;
  const labels=()=>new Set([...items.querySelectorAll('.di-label')].map(i=>key(i.value)));
  function draw() {
    const v=c.vehicules.find(v=>v.id===Number(form.vehiculeId.value));
    const lines=WorkshopInsights.suggestions(STATE,c,v,editingId).filter(x=>key(x.label+' '+x.source).includes(key(search.value)));
    const existing=labels();
    results.innerHTML=lines.map((item,i)=>`<button type="button" data-line="${i}" ${existing.has(key(item.label))?'disabled':''}>
      <span>${escapeHtml(item.label)}<small>${escapeHtml(item.source)}</small></span>
      <b>${existing.has(key(item.label))?'Ajouté':item.price===''?'+ Prix à saisir':'+ '+item.qty+' × '+eur(item.price)}</b></button>`).join('') || '<p class="hint">Aucune suggestion pour cette recherche.</p>';
    results.onclick=e=>{
      const btn=e.target.closest('button');
      if (!btn) return;
      const item=lines[Number(btn.dataset.line)];
      if (labels().has(key(item.label))) return;
      const blank=[...items.children].find(r=>!r.querySelector('.di-label').value.trim() &&
        !r.querySelector('.di-price').value && r.querySelector('.di-qty').value==='1' && !r.querySelector('.di-deferred')?.checked);
      blank?.remove();
      addRow(item);
      const price=items.lastElementChild.querySelector('.di-price');
      if (item.price==='') price.required=true;
      update();
      status.textContent=item.label+' ajouté'+(item.price===''?' · prix unitaire à renseigner.':'.');
      draw();
    };
  }
  new MutationObserver(draw).observe(items,{childList:true});
  items.addEventListener('input',e=>{ if (e.target.matches('.di-label')) draw(); });
  form.vehiculeId.addEventListener('change',()=>{ status.textContent='';draw(); });
  search.oninput=draw;
  draw();
}
