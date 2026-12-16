function repairsPanel(client) {
  const rows=(STATE.repeatedRepairs || []).filter(r=>!client || client.id===r.clientId).map(r=>{
    const c=findClient(r.clientId);
    const v=c.vehicules.find(x=>x.id===r.vehicleId);
    const name=[client?'':c.nom,v.marque,v.modele,v.immat].filter(Boolean).join(' · ');
    return `<article class="repeat-row"><div>
      <strong>${escapeHtml(name || 'Véhicule '+v.id)}</strong>
      <small>${escapeHtml(r.visits[0].label)} · ${r.visits.length} passages</small>
      <div class="visit-list">${r.visits.map(item=>`<div><time>${fmtFr(item.date)}</time>
        <span>${escapeHtml(item.label)}${item.km?' · '+escapeHtml(item.km)+' km':''}</span>
        ${item.invoiceId?`<button type="button" data-action="see-invoice" data-id="${c.id}" data-did="${item.invoiceId}">FACT-${item.invoiceId} ↗</button>`:'Carnet'}</div>`).join('')}</div>
      </div><div class="row-actions">
        <button class="btn btn-line btn-sm" data-action="booklet" data-id="${v.id}">Carnet</button>
        ${client?'':`<button class="btn btn-line btn-sm" data-action="open-client" data-id="${c.id}">Fiche client</button>`}
      </div></article>`;
  });
  const sources=can('billing')?'du carnet ou des factures':'du carnet';
  return reviewPanel('repairs','Réparations répétées',rows,client?'':'Aucune répétition détectée sur les 180 derniers jours.',
    'À vérifier avec le technicien. Des libellés similaires '+sources+' reviennent sur le même véhicule à au moins deux dates distinctes en 180 jours.');
}

function partsPath(id,part) {
  return '/api/admin/appointments/'+id+'/parts'+(part?'/'+part:'');
}
function receivePart(id,part,checked) {
  return api('PATCH',partsPath(id,part.id),{received:checked,previous:part.receivedOn});
}
function attachParts(a,expanded=false) {
  const root=document.getElementById('appointmentParts');
  if (!root) return;
  root.replaceChildren();
  if (a.status==='annule' || a.attendance==='absent') return;
  const parts=a.parts || [];
  const waiting=parts.filter(p=>!p.receivedOn).length;
  root.innerHTML=`<details class="review-panel part-panel" ${expanded||waiting?'open':''}>
    <summary>Pièces à recevoir <span>${waiting}</span></summary>
    <p class="hint">Suivi interne. Cochez chaque pièce à sa réception.</p>
    ${parts.map(p=>`<div class="part-line"><label><input type="checkbox" data-receive="${p.id}" ${p.receivedOn?'checked':''}>
      <span>${escapeHtml(p.label)}${p.receivedOn?'<small>Reçue le '+fmtFr(p.receivedOn)+'</small>':''}</span></label>
      ${can('remove')?`<button type="button" data-drop="${p.id}" aria-label="Retirer ${escapeHtml(p.label)}">×</button>`:''}</div>`).join('')}
    <form><input type="text" name="part" required maxlength="120" placeholder="Ex. Alternateur · réf. 421" aria-label="Pièce attendue">
      <button class="btn btn-line btn-sm">Ajouter</button></form>
    <small role="alert"></small>
  </details>`;
  const form=root.querySelector('form');
  async function save(request) {
    root.querySelectorAll('button,input').forEach(el=>el.disabled=true);
    try {
      await request;
      await refreshState();
      if (!root.isConnected) return;
      const updated=findAppt(a.id);
      if (!updated) return closeModal();
      attachParts(updated,true);
    } catch (e) {
      if (!root.isConnected) return;
      root.querySelectorAll('button,input').forEach(el=>el.disabled=false);
      root.querySelector('[role=alert]').textContent=e.info?.error==='duplicate_part'?'Cette pièce est déjà notée.':
        'Impossible d’enregistrer. Rouvrez ce rendez-vous pour vérifier les pièces.';
    }
  }
  form.onsubmit=e=>{
    e.preventDefault();
    const label=form.elements.part.value.trim();
    if (label) save(api('POST',partsPath(a.id),{label}));
  };
  root.querySelectorAll('[data-receive]').forEach(box=>box.onchange=()=>{
    const p=parts.find(x=>x.id===Number(box.dataset.receive));
    const received=box.checked;
    box.checked=!received;
    save(receivePart(a.id,p,received));
  });
  root.querySelectorAll('[data-drop]').forEach(button=>button.onclick=()=>{
    if (confirm('Retirer cette pièce du rendez-vous ?')) save(api('DELETE',partsPath(a.id,button.dataset.drop)));
  });
}

function workdayGroups(tomorrow=false) {
  const groups=[];
  if (can('agenda')) {
    const schedule=new Map((tomorrow?STATE.tasks.tomorrow:STATE.tasks.appointments).map(t=>[t.id,t]));
    const appts=[],parts=[];
    const sorted=STATE.appointments.filter(a=>a.status!=='annule' && a.attendance!=='absent')
      .sort((a,b)=>a.date.localeCompare(b.date) || creneauStartMinutes(a.creneau)-creneauStartMinutes(b.creneau));
    for (const a of sorted) {
      const vehicle=[a.marque,a.modele,a.immat].filter(Boolean).join(' · ');
      const link=`<button type="button" class="btn btn-line btn-sm" data-action="open-appt" data-id="${a.id}">Rendez-vous</button>`;
      const task=schedule.get(a.id);
      if (tomorrow && !task) continue;
      const missing=a.parts.filter(p=>!p.receivedOn);
      const supply=!a.parts.length?'Aucune pièce renseignée':missing.length?
        'À recevoir · '+missing.map(p=>p.label).join(', '):'Pièces reçues';
      if (task) appts.push({...task,kind:'appointment',link,
        title:a.creneau+' · '+a.nom,detail:[vehicle,(a.services||[]).join(', '),a.attendance==='present'?'Présent':APPT_STATUS_LABEL[a.status],
          tomorrow && supply,a.pret && 'Prêt demandé'].filter(Boolean).join(' · ')});
      for (const part of a.parts) {
        if (!tomorrow && part.receivedOn && part.receivedOn!==STATE.today) continue;
        parts.push({id:part.id,kind:'part',done:!!part.receivedOn,part,appt:a.id,link,title:part.label,
          detail:[a.nom,vehicle,fmtFr(a.date),a.creneau].filter(Boolean).join(' · ')});
      }
    }
    groups.push({id:'arrivals',label:tomorrow?'Véhicules de demain':'Véhicules du jour',rows:appts,help:'Cochez les dossiers préparés. Le pointage se fait dans le rendez-vous.'},
      {id:'parts',label:tomorrow?'Pièces pour demain':'Pièces à recevoir',rows:parts,help:tomorrow?'Pièces notées sur les rendez-vous de demain. Cochez à réception.':'Tous les rendez-vous actifs. Cochez à réception. Ajoutez les pièces depuis un rendez-vous.'});
  }
  if (!tomorrow && can('billing')) {
    const pending=new Map(STATE.tasks.quotes.map(t=>[t.id,t]));
    const rows=[];
    for (const c of STATE.clients) for (const q of c.quotes) {
      const task=pending.get(q.id);
      if (!task) continue;
      const days=Math.round((Date.parse(STATE.today)-Date.parse(q.date))/86400000);
      rows.push({...task,kind:'quote',date:q.date,title:'DEVIS-'+q.id+' · '+c.nom,
        detail:[fmtFr(q.date),days?'En attente depuis '+days+' jour'+(days===1?'':'s'):'Aujourd’hui',q.items[0]?.label].filter(Boolean).join(' · '),
        link:`<button type="button" class="btn btn-line btn-sm" data-action="see-quote" data-id="${c.id}" data-did="${q.id}">Voir le devis</button>`});
    }
    rows.sort((a,b)=>a.date.localeCompare(b.date));
    groups.push({id:'quotes',label:'Devis en attente',rows,help:'Cochez les devis traités aujourd’hui. Ceux qui restent sans réponse reviendront demain. Aucun message automatique.'});
  }
  return groups;
}
function workdayPanel() {
  if (!STATE.tasks || !(can('agenda') || can('billing'))) return '';
  const tomorrow=can('agenda') && adminState.prepareDate===STATE.tomorrow;
  const groups=workdayGroups(tomorrow);
  const all=groups.flatMap(g=>g.rows);
  const completed=all.filter(t=>t.done).length;
  const day=new Date((tomorrow?STATE.tomorrow:STATE.today)+'T12:00:00').toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'});
  return `<section class="admin-panel workday">
    <div class="workday-head"><div><h3>${tomorrow?'Préparation de demain':'Tâches du jour'}</h3><span>${day} · suivi partagé</span></div>
      ${can('agenda')?`<button type="button" class="btn btn-line btn-sm" data-prepare="${tomorrow?'':STATE.tomorrow}">${tomorrow?'← Aujourd’hui':'Préparer demain · '+STATE.tasks.tomorrow.length+' RDV →'}</button>`:''}
      <div><strong>${all.length?completed+' / '+all.length:'Rien en attente'}</strong>
      ${all.length?`<progress value="${completed}" max="${all.length}" aria-label="Tâches terminées"></progress>`:''}</div></div>
    ${groups.map(g=>`<details data-group="${g.id}" ${(adminState.dayGroups?.[g.id]??tomorrow)?'open':''}>
      <summary>${g.label}<span>${g.rows.filter(t=>!t.done).length}</span></summary>
      <p>${g.help}</p>
      <div class="task-rows">${g.rows.map(t=>`<div class="daily-entry">
        <label><input type="checkbox" data-task="${t.kind}-${t.id}" data-key="${t.key || ''}" data-appointment="${t.appt || ''}" data-received="${t.part?.receivedOn || ''}" ${t.done?'checked':''}>
        <span>${escapeHtml(t.title)}<small>${escapeHtml(t.detail)}</small></span></label>${t.link}</div>`).join('') || '<p>Aucune tâche pour le moment.</p>'}</div>
    </details>`).join('')}</section>`;
}
function bindWorkday(el) {
  const panel=el.querySelector('.workday');
  if (!panel) return;
  const toggle=panel.querySelector('[data-prepare]');
  const date=adminState.prepareDate===STATE.tomorrow?STATE.tomorrow:STATE.today;
  if (toggle) toggle.onclick=()=>{
    adminState.prepareDate=toggle.dataset.prepare;
    adminState.dayGroups={};
    adminState.dayScroll={};
    renderAdmin();
  };
  adminState.dayGroups ||= {};
  adminState.dayScroll ||= {};
  for (const section of panel.querySelectorAll('details')) {
    const id=section.dataset.group;
    section.ontoggle=()=>{if(section.isConnected) adminState.dayGroups[id]=section.open;};
    const list=section.querySelector('.task-rows');
    list.scrollTop=adminState.dayScroll[id] || 0;
    list.onscroll=()=>{if(list.isConnected) adminState.dayScroll[id]=list.scrollTop;};
  }
  panel.onchange=async e=>{
    const box=e.target;
    if (!box.dataset.task) return;
    const [kind,id]=box.dataset.task.split('-');
    const {appointment,key,received}=box.dataset;
    panel.querySelectorAll('input').forEach(input=>input.disabled=true);
    try {
      if (kind==='part') await receivePart(appointment,{id,receivedOn:received || null},box.checked);
      else await api('PATCH','/api/admin/tasks/'+kind+'/'+id,{key,done:box.checked,date});
      await refreshState();
    } catch (err) {
      box.checked=!box.checked;
      panel.querySelectorAll('input').forEach(input=>input.disabled=false);
      if (err.status===409) await refreshState().catch(()=>{});
      notice(err.status===409?'Cette tâche a changé. Vérifiez la liste.':'Impossible de mettre la liste à jour.','warn');
    }
  };
}
