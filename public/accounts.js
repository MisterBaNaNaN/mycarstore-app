function vehicleName(v) {
  return [v.marque,v.modele,v.immat].filter(Boolean).join(' · ') || 'Véhicule '+v.id;
}
function householdList(c,remove=true) {
  return `<div class="household"><div class="admin-panel-head"><h3>Conducteurs</h3>
    <button class="btn btn-fill btn-sm" data-driver="new" type="button">+ Conducteur</button></div>
    <p>Un même compte peut regrouper plusieurs conducteurs. Chaque profil utilise les véhicules sélectionnés par le titulaire. Il ne crée aucun accès supplémentaire.</p>
    ${c.drivers.map(d=>`<article class="trade-entry"><div><strong>${escapeHtml(d.name)}</strong>
      <small>${escapeHtml(d.phone)}</small><small>${escapeHtml(c.vehicules.filter(v=>d.vehicles.includes(v.id)).map(vehicleName).join(' / ') || 'Aucun véhicule associé')}</small></div>
      <div class="row-actions"><button type="button" class="btn btn-line btn-sm" data-driver="${d.id}">Modifier</button>
        ${remove?`<button type="button" class="btn btn-line btn-sm" data-driver-drop="${d.id}">Retirer</button>`:''}</div></article>`).join('')}
    <h3>Véhicules du foyer</h3>
    ${c.vehicules.map(v=>`<div class="trade-entry"><div><strong>${escapeHtml(vehicleName(v))}</strong><small>${escapeHtml(c.drivers.filter(d=>d.vehicles.includes(v.id)).map(d=>d.name).join(' · ') || 'Aucun conducteur associé')}</small></div></div>`).join('') || '<p>Les véhicules apparaissent ici dès leur ajout par le garage.</p>'}
    </div>`;
}
function driverForm(c,driver) {
  return `<form id="driverForm" class="trade-form"><h3>${driver?'Modifier le profil':'Ajouter un conducteur'}</h3>
    <label>Nom du conducteur<input type="text" name="driverName" required maxlength="90" value="${escapeHtml(driver?.name)}"></label>
    <label>Téléphone facultatif<input type="tel" name="phone" maxlength="30" value="${escapeHtml(driver?.phone)}"></label>
    <fieldset><legend>Véhicules associés</legend>
      ${c.vehicules.map(v=>`<label class="office-check"><input type="checkbox" name="vehicle" value="${v.id}" ${driver?.vehicles.includes(v.id)?'checked':''}>${escapeHtml(vehicleName(v))}</label>`).join('') || '<p>Aucun véhicule sur la fiche.</p>'}
    </fieldset><small role="alert"></small>
    <div class="modal-actions"><button type="button" class="btn btn-line">Annuler</button><button type="submit" class="btn btn-fill">Enregistrer</button></div></form>`;
}
function bindDriver(form,driver,cancel,submit) {
  form.querySelector('[type=button]').onclick=cancel;
  form.onsubmit=async e=>{
    e.preventDefault();
    const data=new FormData(form);
    const save=form.querySelector('[type=submit]');
    save.disabled=true;
    try {
      await submit({id:driver?.id,revision:driver?.revision,name:data.get('driverName'),phone:data.get('phone'),vehicles:data.getAll('vehicle').map(Number)});
    } catch {
      form.querySelector('[role=alert]').textContent='Enregistrement impossible. Vérifiez le nom et actualisez le dossier si la fiche a changé.';
      save.disabled=false;
    }
  };
}
function referralCard(r,admin=false) {
  return `<div class="referral-card"><h3>Parrainage</h3><p>Une récompense pour ${r.goal} filleul${r.goal>1?'s':''} ayant réglé une première facture. Chaque filleul compte une seule fois.</p>
    <strong>${escapeHtml(r.reward)}</strong>
    <div class="referral-code"><span>Code personnel</span><b>${escapeHtml(r.code)}</b>
      <button type="button" class="btn btn-line btn-sm" data-copy-code>Copier</button></div>
    <p>${r.qualified} validé(s) sur ${r.total} parrainage(s) · ${r.available} récompense(s) disponible(s)</p>
    <progress max="${r.goal}" value="${r.available?r.goal:r.credit}"></progress>
    ${r.joined?'<p>Code parrain enregistré.</p>':''}
    ${r.canJoin?`<form class="sponsor-form"><label>Code du parrain avant le premier règlement
      <input type="text" name="code" placeholder="PAR-…" maxlength="24" autocomplete="off" required></label>
      <button class="btn btn-line btn-sm" type="submit">Valider le code</button></form>`:''}
    ${admin?`<div class="row-actions">
      ${r.available?'<button type="button" data-award class="btn btn-fill btn-sm">Marquer une récompense remise</button>':''}
      ${r.joined && can('remove')?'<button data-unlink class="btn btn-line btn-sm">Retirer le parrain</button>':''}</div>
      ${r.sponsorId?`<p>Parrain · ${escapeHtml(findClient(r.sponsorId)?.nom)}</p>`:''}
      ${r.children.map(x=>`<div class="trade-entry"><span>${escapeHtml(findClient(x.id)?.nom)}</span><small>${x.qualified?'Validé':'Premier règlement attendu'}</small></div>`).join('')}`:''}
    ${r.awards.length?`<h3>Récompenses remises</h3>${r.awards.map(a=>`<p>${fmtFr(a.date)} · ${escapeHtml(a.reward)}</p>`).join('')}`:''}
    <p role="status"></p></div>`;
}
function bindReferral(root,r,submit) {
  const box=root.querySelector('.referral-card');
  if (!box) return;
  const msg=box.querySelector('[role=status]');
  box.querySelector('[data-copy-code]').onclick=async()=>{
    try {await navigator.clipboard.writeText(r.code);msg.textContent='Code copié.';}
    catch {msg.textContent='Code à copier · '+r.code;}
  };
  const form=box.querySelector('.sponsor-form');
  if (form) form.onsubmit=async e=>{
    e.preventDefault();
    const code=form.elements.code.value.trim();
    if (!confirm('Confirmer le code de parrainage '+code+' ?')) return;
    try {await submit(code);}
    catch {msg.textContent='Code incorrect ou dossier déjà parrainé ou réglé. Vérifiez auprès du garage.';}
  };
}
function referralDashboard() {
  const r=STATE.referralProgram;
  if (!r) return '';
  const ready=STATE.clients.filter(c=>c.referral?.enabled && c.referral.available);
  if (!can('settings') && !ready.length) return '';
  return `<details class="review-panel"><summary>Parrainage <span>${r.enabled?ready.length+' à récompenser':'Désactivé'}</span></summary>
    ${r.enabled?`<p class="hint">${escapeHtml(r.reward)} · tous les ${r.goal} filleul(s) validé(s).</p>`:'<p class="hint">Définissez votre récompense et le nombre de filleuls requis.</p>'}
    ${can('settings')?'<button class="btn btn-line btn-sm" data-action="configure-referral">Configurer le parrainage</button>':''}
    ${ready.map(c=>`<div class="trade-entry"><strong>${escapeHtml(c.nom)}</strong>
      <button type="button" class="btn btn-line btn-sm" data-action="open-referrals" data-id="${c.id}">${c.referral.available} à remettre →</button></div>`).join('')}</details>`;
}
function accountPanes(c) {
  return `<section class="client-pane admin-panel" data-pane="household" id="pane-household" hidden>${householdList(c,can('remove'))}</section>
    ${c.referral?.enabled?`<section class="client-pane admin-panel" data-pane="referral" id="pane-referral" hidden>${referralCard(c.referral,true)}</section>`:''}`;
}
function bindAccounts(c) {
  const family=document.querySelector('#pane-household');
  if (!family) return;
  const path='/api/admin/clients/'+c.id;
  family.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const driver=c.drivers.find(d=>d.id===Number(button.dataset.driver || button.dataset.driverDrop));
    if (button.dataset.driverDrop) {
      if (driver && confirm('Retirer ce conducteur du foyer ?')) afterAction(api('DELETE',path+'/drivers/'+driver.id,{revision:driver.revision}),'Conducteur retiré.');
      return;
    }
    openModal(driverForm(c,driver));
    bindDriver(document.querySelector('#driverForm'),driver,closeModal,async body=>{
      await api('POST',path+'/drivers',body);
      closeModal();
      await refreshState();
      notice('Conducteur enregistré.','ok');
    });
  };
  const panel=document.querySelector('#pane-referral');
  if (!panel) return;
  const r=c.referral;
  bindReferral(panel,r,async code=>{await api('POST',path+'/sponsor',{code});await refreshState();});
  const award=panel.querySelector('[data-award]');
  if (award) award.onclick=async()=>{
    if(!confirm('Confirmer la remise de « '+r.reward+' » ? Cette opération ne modifie aucune facture.')) return;
    award.disabled=true;
    await afterAction(api('POST',path+'/reward',{count:r.awards.length,goal:r.goal,reward:r.reward}),'Récompense enregistrée.');
    award.disabled=false;
  };
  const unlink=panel.querySelector('[data-unlink]');
  if (unlink) unlink.onclick=async()=>{
    if (!confirm('Retirer ce lien avant le premier paiement ?')) return;
    try {await api('DELETE',path+'/sponsor'); await refreshState();}
    catch {notice('Impossible de retirer le parrain après un paiement.','warn');}
  };
}
function accountAction(action,target) {
  if (action==='open-referrals') {
    jumpTo('client',Number(target.dataset.id));
    selectClientPane('referral');
    return true;
  }
  if (action!=='configure-referral') return false;
  const r=STATE.referralProgram;
  openModal(`<form class="trade-form" id="referralConfig"><h3>Parrainage</h3>
    <label class="office-check"><input type="checkbox" name="enabled" ${r.enabled?'checked':''}> Activer le programme</label>
    <label>Filleuls par récompense<input type="number" step="1" min="1" max="100" required name="goal" value="${r.goal}"></label>
    <label>Récompense du parrain<input name="reward" type="text" maxlength="180" value="${escapeHtml(r.reward)}" placeholder="Ex. Lavage offert"></label>
    <p>Le seuil s’applique aux parrainages validés encore disponibles. Les avantages déjà remis restent enregistrés. La remise de la récompense est manuelle.</p>
    <div class="modal-actions"><button type="button" class="btn btn-line">Annuler</button><button class="btn btn-fill">Enregistrer</button></div></form>`);
  const form=document.querySelector('#referralConfig');
  form.querySelector('[type=button]').onclick=closeModal;
  form.onsubmit=async e=>{
    e.preventDefault();
    const enabled=form.elements.enabled.checked,goal=Number(form.elements.goal.value),reward=form.elements.reward.value.trim();
    if (enabled && !reward) return notice('Saisissez une récompense.','warn');
    try {await api('PUT','/api/admin/referral-program',{enabled,goal,reward});closeModal();await refreshState();notice('Programme mis à jour.','ok');}
    catch {notice('Impossible de modifier le programme.','warn');}
  };
  return true;
}
