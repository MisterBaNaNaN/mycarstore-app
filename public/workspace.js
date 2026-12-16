function clientTabs(c, appointments) {
  if (adminState.record?.id!==c.id) adminState.record={id:c.id,key:'overview'};
  const panes=[
    ['overview','Aperçu'],['vehicles','Véhicules',c.vehicules.length],
    ['appointments','RDV',appointments,'agenda'],['quotes','Devis',c.quotes.length,'billing'],
    ['invoices','Factures',c.invoices.length,'billing'],['papers','Documents',c.papers?.length],
    ['household','Famille',c.drivers?.length],
    ...(c.referral?.enabled?[['referral','Parrainage',c.referral.available,'billing']]:[]),
    ['history','Historique']
  ];
  return `<nav class="record-tabs" aria-label="Fiche client">${panes.filter(([, , ,right])=>!right || can(right))
    .map(([key,title,count])=>`<button type="button" aria-controls="pane-${key}" data-action="pane" data-key="${key}">${title}${count?` <small>${count}</small>`:''}</button>`).join('')}</nav>`;
}
function selectClientPane(key) {
  const tabs=[...document.querySelectorAll('.record-tabs button')];
  if (!tabs.length) return;
  if (!tabs.some(btn=>btn.dataset.key===key)) key='overview';
  adminState.record.key=key;
  tabs.forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.key===key)));
  document.querySelectorAll('.client-pane').forEach(pane=>pane.hidden=pane.dataset.pane!==key);
}

function quickButton() {
  return '<button class="quick-button" type="button" data-action="quick" aria-haspopup="dialog" aria-label="Actions rapides"><span aria-hidden="true">+</span><b>Actions rapides</b></button>';
}

function openQuick() {
  const c=adminState.tab==='client'?findClient(adminState.clientId):null;
  const actions=[
    ['appointment','Rendez-vous','agenda'],['client','Fiche client','clients'],
    ['quote','Devis','billing'],['invoice','Facture','billing'],
    ['vehicle','Véhicule','clients'],['wait','Liste d’attente','agenda'],
    ['review','Avis','reviews'],['status','Fermeture du garage','settings']
  ].filter(([, ,right])=>can(right));
  openModal(`<div class="admin-panel-head"><h3>Actions rapides</h3><button class="btn btn-line btn-sm" data-back>Fermer</button></div>
    ${c?`<p class="quick-heading">Fiche ouverte · ${escapeHtml(c.nom)}</p>`:''}
    <div class="quick-options">${actions.map(([key,title])=>
      `<button type="button" data-shortcut="${key}"><span>+</span>${title}</button>`).join('')}
    </div><button class="quick-search" data-shortcut="search">Rechercher dans l’atelier <span>→</span></button>`);
  const modal=document.querySelector('#modalOverlay .modal');
  modal.querySelector('[data-back]').onclick=closeModal;
  modal.querySelectorAll('[data-shortcut]').forEach(btn=>btn.onclick=()=>{
    const action=btn.dataset.shortcut;
    if (action==='appointment') return openApptForm(null,false,c);
    if (action==='client') return openClientForm(null);
    if (action==='wait') return openApptForm(null,true);
    if (action==='review') return openTestimonialForm(null);
    if (action==='status') return jumpTo('dashboard',null,'garageStatus');
    if (action==='search') return openSearch();
    if (c) return quickCreate(c,action);
    chooseClient(action);
  });
  modal.querySelector('[data-shortcut]').focus();
}

function quickCreate(c,action) {
  const key={vehicle:'vehicles',quote:'quotes',invoice:'invoices'}[action];
  if (adminState.tab!=='client' || adminState.clientId!==c.id) jumpTo('client',c.id);
  selectClientPane(key);
  if (action==='vehicle') openVehicleForm(c.id);
  else openDocForm(c.id,action);
}
function chooseClient(action) {
  const title={vehicle:'Nouveau véhicule',quote:'Nouveau devis',invoice:'Nouvelle facture'}[action];
  openModal(`<div class="admin-panel-head"><h3>${title}</h3><button class="btn btn-line btn-sm" data-back>Retour</button></div>
    <div class="field"><label for="quickName">Choisir un client</label>
    <input id="quickName" type="search" placeholder="Nom, plaque, téléphone…" autocomplete="off"></div>
    <div id="quickResults" aria-live="polite"></div>`);
  const input=document.getElementById('quickName');
  const results=document.getElementById('quickResults');
  input.closest('.modal').querySelector('[data-back]').onclick=openQuick;
  function show() {
    const term=normalizeSearch(input.value);
    const matches=STATE.clients.filter(c=>!term || searchKeys(c).includes(term));
    results.innerHTML=matches.map(c=>`<button class="find-hit" data-client="${c.id}">
      <strong>${escapeHtml(c.nom)}</strong><span>${escapeHtml([c.tel,...c.vehicules.map(v=>v.immat)].filter(Boolean).join(' · '))}</span></button>`).join('') ||
      '<p class="hint">Aucune fiche correspondante. Créez la fiche client depuis les actions rapides.</p>';
  }
  input.oninput=show;
  input.onkeydown=e=>{if(e.key==='Enter') results.querySelector('button')?.click();};
  results.onclick=e=>{
    const btn=e.target.closest('[data-client]');
    if (btn) quickCreate(findClient(btn.dataset.client),action);
  };
  show();
  input.focus();
}

async function managePortal(c) {
  const path='/api/admin/clients/'+c.id+'/portal';
  openModal(`<div class="admin-panel-head"><h3>Espace client</h3><button class="btn btn-line btn-sm" data-close>Fermer</button></div>
    <div id="portalAdmin" aria-live="polite">Chargement…</div>`);
  const box=document.getElementById('portalAdmin');
  box.closest('.modal').querySelector('[data-close]').onclick=closeModal;
  function render(data) {
    const state=data.active?'Compte actif':data.expires>Date.now()?'Invitation en attente':data.expires?'Invitation expirée':'Accès désactivé';
    box.innerHTML=`<div class="portal-owner"><strong>${escapeHtml(c.nom)}</strong><small>${state}${data.login?' · '+escapeHtml(data.login):''}</small></div>
      <p>Le client pourra consulter ses rendez-vous, ses devis, ses factures et sa fidélité. Vérifiez son identité et les éléments rattachés à la fiche avant de remettre le lien.</p>
      ${data.token?`<div class="field"><label for="inviteUrl">Lien personnel à usage unique</label>
        <input id="inviteUrl" readonly type="text"></div>
        <p>Valable jusqu’au ${escapeHtml(fmtFrDateTime(new Date(data.expires).toISOString()))}. Copiez ce lien avant de fermer cette fenêtre. Le client choisira son mot de passe à l’ouverture.</p>
        <button class="btn btn-fill btn-sm" data-copy>Copier le lien</button>`:
        `<p>Le lien d’activation sera valable 24 h. Vous choisissez comment le remettre au client.</p>
        <button class="btn btn-fill btn-sm" data-invite>${data.active?'Réinitialiser l’accès':data.login?'Remplacer l’invitation':'Créer une invitation'}</button>`}
      ${data.login?'<button class="btn btn-line btn-sm" data-revoke>Révoquer l’accès</button>':''}`;
    if (data.token) {
      const field=box.querySelector('input');
      field.value=location.origin+'/client#'+data.token;
      if (typeof qrcode==='function') {
        const code=qrcode(0,'M');
        code.addData(field.value);
        code.make();
        const size=code.getModuleCount();
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=(size+8)*8;
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label','QR code personnel d’activation');
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='white';
        ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.fillStyle='black';
        for(let y=0;y<size;y++) for(let x=0;x<size;x++) {
          if(code.isDark(y,x)) ctx.fillRect((x+4)*8,(y+4)*8,8,8);
        }
        const qr=document.createElement('div');
        qr.className='portal-qr';
        qr.append(canvas,'À scanner par le client pour activer son espace.');
        box.querySelector('.portal-owner').after(qr);
      }
      box.querySelector('[data-copy]').onclick=async e=>{
        try { await navigator.clipboard.writeText(field.value); e.target.textContent='Lien copié'; }
        catch {field.focus();field.select();notice('Lien sélectionné. Copiez-le depuis le champ.','ok');}
      };
    }
    const change=async action=>{
      if (data.login && !confirm('L’ancien lien et les sessions de ce client seront désactivés immédiatement. Continuer ?')) return;
      box.querySelectorAll('button').forEach(btn=>btn.disabled=true);
      try {
        const updated=await api('POST',path,{action});
        if (box.isConnected) render(updated);
      } catch {
        box.querySelectorAll('button').forEach(btn=>btn.disabled=false);
        notice('Impossible de modifier cet accès.','warn');
      }
    };
    box.querySelector('[data-invite]')?.addEventListener('click',()=>change('invite'));
    box.querySelector('[data-revoke]')?.addEventListener('click',()=>change('revoke'));
  }
  try {
    const result=await api('GET',path);
    if (box.isConnected) render(result);
  } catch {box.textContent='Accès indisponible. Actualisez la fiche.';}
}
function workspaceAction(action,target) {
  if (action==='pane') selectClientPane(target.dataset.key);
  else if (action==='portal') managePortal(findClient(target.dataset.id));
  else if (action==='verify-rdv') {
    const a=findAppt(target.dataset.id), c=findClient(adminState.clientId);
    if (a && c && a.clientId===c.id && confirm(`Les coordonnées diffèrent de la fiche de ${c.nom}. Après vérification de son identité, afficher le RDV du ${fmtFr(a.date)} (${a.nom}, ${a.tel}) dans son espace client ?`)) {
      afterAction(api('PATCH','/api/admin/appointments/'+a.id+'/link',{clientId:c.id}),'Rendez-vous visible dans l’espace client.');
    }
  }
  else if (action==='record-rdv') openApptForm(null,false,findClient(target.dataset.id));
  else if (action==='quick') openQuick();
  else return false;
  return true;
}
document.addEventListener('keydown',e=>{
  if (e.key==='Escape' && document.querySelector('#modalOverlay .quick-options,#quickName,#portalAdmin,#moveForm')) closeModal();
});
