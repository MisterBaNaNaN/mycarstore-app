/* Search only within the authenticated workspace. */
function normalizeSearch(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
    .replace(/[^a-z0-9]/g,'').replace(/^facture(?=\d)/,'fact').replace(/^fact0+(?=\d)/,'fact');
}
function phoneKeys(tel) {
  const n = normalizeSearch(tel).replace(/^(?:00)?33(?=\d{9}$)/,'0');
  return n.startsWith('0') ? [n,'33'+n.slice(1),'0033'+n.slice(1)] : [n];
}
function searchKeys(c) {
  return [c.nom,c.email,...phoneKeys(c.tel),...c.vehicules.map(v=>v.immat),
    ...c.invoices.map(i=>'fact'+i.id)].map(normalizeSearch).join(' ');
}
function jumpTo(tab, clientId, anchor) {
  if (!leaveEditor()) return;
  closeModal();
  adminState.tab = tab;
  adminState.clientId = clientId || null;
  if(tab==='client') adminState.record={id:clientId,key:anchor?.startsWith('invoice-')?'invoices':
    anchor?.startsWith('quote-')?'quotes':'overview'};
  renderAdmin();
  if(!anchor) { window.scrollTo(0,0); return; }
  const el = document.getElementById(anchor);
  if(!el) return;
  el.scrollIntoView({block:'center', inline:'nearest'});
  el.classList.add('result-focus');
  setTimeout(()=>el.classList.remove('result-focus'),3500);
}
function openSearch() {
  openModal(`<div class="admin-panel-head"><h3>Recherche universelle</h3><button class="btn btn-line btn-sm" data-dismiss>Fermer</button></div>
    <input type="search" aria-label="Rechercher" id="searchEverywhere" placeholder="Nom, plaque, téléphone ou FACT-123" autocomplete="off">
    <div id="searchResults" aria-live="polite"></div>`);
  const input = document.getElementById('searchEverywhere');
  const results = document.getElementById('searchResults');
  input.closest('.modal').querySelector('[data-dismiss]').onclick = closeModal;
  input.focus();
  function filter() {
    const q = normalizeSearch(input.value);
    const hits = [];
    function add(category, title, caption, keys, open) {
      const match = keys.map(normalizeSearch).filter(k=>k.includes(q));
      if(match.length) hits.push({category,title,caption,open,exact:match.includes(q)});
    }
    if(q) {
      for(const c of STATE.clients) {
        for(const i of c.invoices) {
          add('Facture','FACT-'+i.id+' · '+c.nom,fmtFr(i.date)+' · '+eur(docTotal(i))+' · '+i.statut,
            ['fact'+i.id, String(i.id)],()=>jumpTo('client',c.id,'invoice-'+i.id));
        }
        add('Client',c.nom,[c.tel,c.email].filter(Boolean).join(' · '),[c.nom,c.email,...phoneKeys(c.tel)],()=>jumpTo('client',c.id));
        for(const v of c.vehicules) {
          add('Véhicule', [v.immat,v.marque,v.modele].filter(Boolean).join(' '),c.nom+' · Carnet d’entretien',
            [v.immat],()=>{jumpTo('client',c.id);openBooklet(v.id);});
        }
      }
      for(const a of [...STATE.appointments,...(STATE.waitlist||[])]) {
        const queued = !!a.choices;
        add(queued?'Liste d’attente':'Rendez-vous',a.nom+' · '+fmtFr(a.date),
          [a.creneau,a.immat,a.tel,APPT_STATUS_LABEL[a.status]].filter(Boolean).join(' · '),
          [a.nom,a.immat,...phoneKeys(a.tel)],()=>queued?jumpTo('waitlist',null,'wait-'+a.id):openApptDetail(a.id));
      }
    }
    hits.sort((a,b)=>Number(b.exact)-Number(a.exact));
    results.innerHTML = hits.length ? hits.map((h,i)=>`<button class="find-hit" data-index="${i}">
      <small>${h.category}</small><strong>${escapeHtml(h.title)}</strong><span>${escapeHtml(h.caption)}</span></button>`).join('')
      : `<p class="hint">${q?'Aucun résultat pour cette recherche.':'Recherchez parmi les clients, véhicules, factures et rendez-vous.'}</p>`;
    results.onclick = event => {
      const btn = event.target.closest('[data-index]');
      if(btn) hits[btn.dataset.index].open();
    };
  }
  input.oninput = filter;
  input.onkeydown = e=>{
    if(e.key==='Enter') results.querySelector('button')?.click();
    if(e.key==='ArrowDown') { e.preventDefault(); results.querySelector('button')?.focus(); }
  };
  results.onkeydown = e=>{
    if(e.key==='ArrowDown') {e.preventDefault();e.target.nextElementSibling?.focus();}
    if(e.key==='ArrowUp') {e.preventDefault();(e.target.previousElementSibling||input).focus();}
  };
  filter();
}

document.addEventListener('keydown', e=>{
  if(document.getElementById('adminApp').hidden) return;
  if(e.key==='Escape' && document.getElementById('searchEverywhere')) closeModal();
  if((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='k' && !document.getElementById('modalOverlay')) {
    e.preventDefault();
    openSearch();
  }
});

function availableWaiters(data) {
  return (data.waitlist||[]).filter(w=>w.choices.length).length;
}
function queueBanner() {
  const n = availableWaiters(STATE);
  if(!n) return '';
  return `<button type="button" class="wait-banner" data-action="tab" data-tab="waitlist">
    <strong>${n} demande${n>1?'s':''} avec un créneau disponible</strong><span>Voir la liste d’attente →</span></button>`;
}
function queueFor(appt) {
  return STATE.waitlist.filter(w=>w.choices.includes(appt.date) && w.creneau===appt.creneau);
}
function showReleased(appt) {
  closeModal();
  jumpTo('waitlist',null,'wait-'+queueFor(appt)[0].id);
  notice('Créneau libéré. Contactez le client avant de réserver.', 'ok');
}
async function updateAndSuggest(req, old) {
  try {
    const response = await req;
    closeModal();
    await refreshState();
    if(old && queueFor(old).length) return showReleased(old);
    const msg = notifiedSummary(response);
    if(msg) notice(msg,'ok');
  } catch { notice('Modification impossible. Actualisez la page.', 'warn'); }
}

function renderWaitlist() {
  const list = STATE.waitlist || [];
  const cards = list.map(w=>{
    const ready = w.choices.length>0;
    const label = w.expired ? 'Date passée ou fermée' : !ready ? 'En attente' : w.choices.includes(w.date) ? 'Horaire souhaité libre' : 'Autre date possible';
    return `<article class="wait-card ${ready?'ready':''}" id="wait-${w.id}">
      <div><small>${label}</small><h3>${escapeHtml(w.nom)}</h3>
      <p>${escapeHtml([w.marque,w.modele,w.immat].filter(Boolean).join(' · '))}</p>
      <p>${escapeHtml(w.services.join(' · '))}${w.pret?' · Véhicule de prêt demandé':''}</p>
      ${w.message?'<p class="wait-note">'+escapeHtml(w.message)+'</p>':''}
      <p class="hint">Inscription du ${escapeHtml(fmtFrDateTime(w.createdAt))} · Contact préféré&nbsp;: ${escapeHtml(w.contactpref||'Téléphone')}</p>
      <div class="row-actions"><a class="btn btn-line" href="tel:${w.tel.replace(/[^\d+]/g,'')}">${escapeHtml(w.tel)}</a>
      ${w.email?'<a class="btn btn-line" href="mailto:'+escapeHtml(encodeURIComponent(w.email))+'">E-mail</a>':''}
      <button class="btn btn-line" data-action="drop-wait" data-id="${w.id}">Retirer</button></div></div>
      <div class="wait-choice"><strong>${fmtFr(w.date)} · ${escapeHtml(w.creneau)}</strong>
      <p class="hint">${w.flexible?'Même horaire accepté les 6 jours suivants.':'Date et horaire précis.'}</p>
      ${ready?`<select aria-label="Date de réservation">${w.choices.map(d=>'<option value="'+d+'"'+(adminState.waitChoices?.['wait-'+w.id]===d?' selected':'')+'>'+fmtFr(d)+'</option>').join('')}</select>
      <button class="btn btn-fill btn-sm" data-action="book-wait" data-id="${w.id}">Réserver après accord</button>`:''}</div>
    </article>`;
  }).join('');
  return `<div class="admin-panel-head"><div class="admin-section-title">Liste d’attente</div>
    <button class="btn btn-fill btn-sm" data-action="new-wait">+ Ajouter une demande</button></div>
    <div class="admin-section-sub">Priorité au créneau exact, puis aux dates flexibles, par ordre d’inscription. Aucun envoi automatique.</div>
    ${cards || '<div class="admin-panel admin-empty">Aucune demande en attente. Les clients peuvent choisir un horaire déjà pris dans le formulaire.</div>'}`;
}
function setupQueueForm(form) {
  form.date.min = todayStr();
  form.date.onchange = async ()=>{
    const date = form.date.value;
    form.creneau.innerHTML = '<option value="">Chargement…</option>';
    if(!date) return;
    try {
      const day = await api('GET','/api/taken-slots?date='+date);
      if(date!==form.date.value) return;
      const times = [...day.taken,...day.available].sort((a,b)=>creneauStartMinutes(a)-creneauStartMinutes(b));
      form.creneau.innerHTML = '<option value="">'+(times.length?'Choisir':'Indisponible')+'</option>';
      for(const s of times) form.creneau.add(new Option(s+(day.taken.includes(s)?' · pris':' · libre'),s));
    } catch { form.creneau.innerHTML = '<option value="">Erreur de connexion</option>'; }
  };
}
async function saveWaiter(form, payload) {
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    await api('POST','/api/admin/appointments',payload);
    closeModal();
    await refreshState();
    notice('Demande enregistrée dans la liste d’attente.','ok');
  } catch { notice('Vérifiez la date, le créneau et le téléphone.', 'warn'); }
  finally {submit.disabled=false;}
}
async function reserveWaiter(target, id) {
  const date = target.closest('article').querySelector('select').value;
  const w = STATE.waitlist.find(x=>x.id===id);
  if(!w || !confirm('Le client a donné son accord ? Confirmer le rendez-vous de '+w.nom+' le '+fmtFr(date)+' de '+w.creneau+' ?')) return;
  target.disabled = true;
  try {
    const result = await api('POST','/api/admin/waitlist/'+id+'/book',{date});
    adminState.tab='agenda';
    adminState.calMonth=date.slice(0,7)+'-01';
    await refreshState();
    openApptDetail(result.id);
    notice('Rendez-vous confirmé dans l’agenda.','ok');
  } catch(e) {
    target.disabled = false;
    notice(e.status===409?'Ce créneau ou cette demande n’est plus disponible.':'Réservation impossible, vérifiez l’agenda.', 'warn');
    refreshState().catch(()=>{});
  }
}
function workshopAction(action,target) {
  const id = Number(target.dataset.id);
  if(action==='search') openSearch();
  else if(action==='booklet') openBooklet(id);
  else if(action==='new-wait') openApptForm(null,true);
  else if(action==='book-wait') reserveWaiter(target,id);
  else if(action==='drop-wait') {
    if(confirm('Retirer cette demande de la liste d’attente ?')) afterAction(api('DELETE','/api/admin/waitlist/'+id),'Demande retirée.');
  } else return false;
  return true;
}
document.addEventListener('click', e=>{
  const menu = document.querySelector('.admin-tools[open]');
  if(menu && (!menu.contains(e.target) || e.target.closest('button,a'))) menu.open=false;
});
