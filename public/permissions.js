const permissionLabels = {
  agenda:['Agenda','RDV, présences, pièces à recevoir, atelier et liste d’attente'],
  clients:['Clients','Fiches, conducteurs, véhicules, documents et carnets'],
  billing:['Devis et factures','Catalogue, paiements, modèles et parrainage'],
  portal:['Espace client','Invitations, réinitialisation et révocation des accès clients'],
  reports:['Rapports','Statistiques et impayés'],
  reviews:['Avis','Modération et réponses de satisfaction'],
  settings:['Réglages','Site public, fermeture, surcharge, fidélité et programme de parrainage'],
  remove:['Suppression','Suppression de données dans les rubriques autorisées'],
  merge:['Fusion','Regroupement définitif de deux fiches clients']
};

function can(key) {
  return key==='owner' ? STATE.access?.owner : !!STATE.access?.permissions.includes(key);
}
function allowedTab(tab) {
  const grant={agenda:'agenda',atelier:'agenda',appointments:'agenda',waitlist:'agenda',
    clients:'clients',client:'clients',catalog:'billing',reports:'reports',testimonials:'reviews',website:'settings',accounts:'owner'}[tab];
  return !grant || can(grant);
}
function restrictButtons(root) {
  if (can('owner')) return;
  const hide = selector=>root.querySelectorAll(selector).forEach(el=>el.remove());
  if (!can('settings')) hide('[data-action^="configure-"],[data-panel="settings"]');
  if (!can('remove')) hide('[data-action^="delete-"],[data-action="drop-wait"],[data-action="remove-vehicle"],[data-remove]');
  if (!can('agenda') || !can('billing')) hide('[data-action="delete-client"],[data-action="remove-vehicle"]');
  if (!can('clients')) hide('[data-action="convert-to-client"],[data-action="open-client"]');
  for (const key of ['agenda','billing','clients']) if (!can(key)) hide('[data-panel="'+key+'"]');
  if (!can('agenda') || !can('billing')) hide('[data-panel="journal"]');
}
function permissionsForm(selected) {
  return `<fieldset class="permissions"><legend>Accès de l’employé</legend>
    <div class="rights-grid">${Object.entries(permissionLabels).map(([key,[label,info]])=>
      `<label><input type="checkbox" name="permissions" value="${key}" ${selected.includes(key)?'checked':''}>
      <span>${label}<small>${info}</small></span></label>`).join('')}</div>
    <p class="hint">Les accès nécessaires sont cochés ensemble. Seul le compte principal peut gérer les employés.</p>
    </fieldset>`;
}
function bindPermissions(form) {
  const inputs = new Map([...form.querySelectorAll('[name=permissions]')].map(i=>[i.value,i]));
  function toggle(key,checked) {
    inputs.get(key).checked=checked;
    for (const [child,parents] of Object.entries(STATE.dependencies)) {
      if (checked && child===key) parents.forEach(parent=>toggle(parent,true));
      if (!checked && parents.includes(key)) toggle(child,false);
    }
  }
  inputs.forEach(input=>input.onchange=()=>toggle(input.value,input.checked));
}
function editPermissions(id) {
  const u=STATE.adminUsers.find(x=>x.id===id);
  if (!u || u.owner) return;
  openModal(`<h3>${escapeHtml(u.username)}</h3><form id="editRights">${permissionsForm(u.permissions)}
    <div class="modal-actions"><button class="btn btn-line" type="button" data-close>Annuler</button>
    <button class="btn btn-fill" type="submit">Enregistrer les accès</button></div></form>`);
  const form=document.getElementById('editRights');
  form.querySelector('[data-close]').onclick=closeModal;
  bindPermissions(form);
  form.onsubmit=async e=>{
    e.preventDefault();
    try {
      await api('PATCH','/api/admin/users/'+id+'/permissions',{permissions:new FormData(form).getAll('permissions')});
      closeModal();
      await refreshState();
      notice('Accès mis à jour.','ok');
    } catch { notice('Impossible de modifier ces accès.','warn'); }
  };
}
