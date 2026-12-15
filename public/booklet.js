(function(){
  const safe = s=>String(s??'').replace(/[<>&"']/g,x=>({'<':'&lt;','>':'&gt;','&':'&amp;','"':'&quot;',"'":'&#39;'}[x]));
  const date = d=>d?new Date(d+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'}):'À renseigner';
  const km = k=>k ? (Number.isFinite(Number(k)) ? Number(k).toLocaleString('fr-FR') : safe(k))+' km' : 'Non relevé';
  const path = id=>'/api/admin/vehicules/'+id+'/booklet';

  function layout(b,admin){
    const cards = b.entries.map(e=>`<article class="service-entry">
      <div class="book-meta">${date(e.date)} · ${km(e.km)}</div>
      <strong>${safe(e.label)}</strong>
      ${e.notes?'<p>'+safe(e.notes)+'</p>':''}
      <small>${e.invoice?'Facture atelier'+(admin?' · FACT-'+e.invoiceId:''):e.revision?'Révision':'Entretien'}</small>
      ${admin && e.id ? `<div class="row-actions">
        <button class="btn btn-line" data-edit="${e.id}">Modifier</button>
        <button class="btn btn-line" data-remove="${e.id}">Retirer</button></div>` : ''}
    </article>`).join('');
    return `<div class="book-body"><div class="book-meta">MYCARSTORE / CARNET D’ENTRETIEN</div>
      <h2>${safe(b.vehicle)}</h2><div class="book-plate">${safe(b.plate || 'Plaque non renseignée')}</div>
      <div class="book-metrics">${[['Kilométrage',km(b.km)],['Dernière révision',date(b.lastRevision)],['Révision estimée · 12 mois',date(b.nextRevision)],['Contrôle technique',date(b.ct)]].map(([label,value])=>
        `<div><small>${label}</small><strong>${value}</strong></div>`).join('')}</div>
      <div class="admin-panel-head"><h3>Historique</h3>${admin?'<button class="btn btn-fill btn-sm" data-add>+ Intervention</button>':''}</div>
      ${cards || '<p class="hint">Aucune intervention enregistrée pour ce véhicule.</p>'}
      <div class="row-actions book-footer"><button class="btn btn-line btn-sm" data-print>Imprimer / PDF</button>
      ${admin?'<button class="btn btn-line btn-sm" data-share>Partager le carnet</button>':'<a class="btn btn-fill btn-sm" href="/#rdv">Prendre rendez-vous</a>'}</div>
      </div>`;
  }

  function display(html){
    openModal(`<button class="book-close btn btn-line btn-sm" type="button">Fermer</button>${html}`);
    const modal = document.querySelector('#modalOverlay .modal');
    modal.classList.add('book-modal');
    modal.querySelector('.book-close').onclick=closeModal;
    return modal;
  }
  async function save(id,method,suffix,input) {
    try {
      await api(method,path(id)+suffix,input);
      await refreshState();
      await openBooklet(id);
    } catch {notice('Enregistrement impossible. Vérifiez la date et le kilométrage.', 'warn');}
  }
  function edit(id,e={}){
    const m=display(`<h3>${e.id?'Modifier l’intervention':'Nouvelle intervention'}</h3>
      <form><div class="field-grid two">
        <label>Date<input type="date" name="date" value="${safe(e.date||todayStr())}" max="${todayStr()}" required></label>
        <label>Kilométrage<input type="number" name="km" min="0" max="99999999" value="${safe(e.km)}"></label>
      </div>
      <div class="field-grid">
        <label>Intervention<input type="text" name="label" placeholder="Vidange et filtres" value="${safe(e.label)}" maxlength="180" required></label>
        <label>Observations visibles par le client<textarea name="notes" maxlength="1500">${safe(e.notes)}</textarea></label>
        <label class="queue-opt"><input name="revision" type="checkbox" ${e.revision?'checked':''}>Révision effectuée · actualiser l’échéance</label>
      </div>
      <p class="hint">Le relevé augmente le kilométrage de la fiche si besoin. Pour le corriger à la baisse, modifiez le véhicule.</p>
      <div class="modal-actions"><button type="button" class="btn btn-line" data-back>Retour</button><button type="submit" class="btn btn-fill">Enregistrer</button></div></form>`);
    m.querySelector('[data-back]').onclick=()=>openBooklet(id);
    watchMileage(m.querySelector('form'),'book',e.id,id);
    m.querySelector('form').onsubmit=async ev=>{
      ev.preventDefault();
      const f=ev.target;
      const data=Object.fromEntries(new FormData(f));
      data.revision=f.revision.checked;
      const button=f.querySelector('[type=submit]');
      button.disabled=true;
      await save(id,e.id?'PATCH':'POST','/entries'+(e.id?'/'+e.id:''),data);
      button.disabled=false;
    };
  }
  function share(id,expires){
    const m = display(`<h3>Accès client</h3>
      <p class="hint">Toute personne disposant du lien pourra lire ce carnet pendant 30 jours, y compris les futures interventions et observations. Les montants, coordonnées et notes internes restent privés.</p>
      ${expires?'<p>Accès actif jusqu’au '+new Date(expires).toLocaleDateString('fr-FR')+'. Un nouveau lien remplacera le précédent.</p>':''}
      <div id="book-url" aria-live="polite"></div><div class="modal-actions">
      <button class="btn btn-line btn-sm" data-back>Retour</button>
      <button class="btn btn-line btn-sm" data-revoke ${expires?'':'hidden'}>Révoquer</button>
      <button class="btn btn-fill btn-sm" data-create>${expires?'Remplacer le lien':'Créer un lien'}</button>
      </div>`);
    m.querySelector('[data-back]').onclick=()=>openBooklet(id);
    const revoke=m.querySelector('[data-revoke]');
    revoke.onclick=async()=>{
      if(!confirm('Couper l’accès à ce carnet pour toutes les personnes ayant le lien ?')) return;
      await save(id,'DELETE','/link');
    };
    const create=m.querySelector('[data-create]');
    create.onclick=async()=>{
      if(expires && !confirm('Remplacer le lien actif ? Il cessera immédiatement de fonctionner.')) return;
      create.disabled=true;
      try {
        const {token}=await api('POST',path(id)+'/link');
        const url=location.origin+'/carnet.html#'+token;
        const box=m.querySelector('#book-url');
        box.innerHTML='<label>Lien à conserver maintenant<input type="text" readonly></label><button class="btn btn-fill btn-sm">Copier le lien</button>';
        const input=box.querySelector('input');
        input.value=url;
        box.querySelector('button').onclick=async ev=>{
          try {await navigator.clipboard.writeText(url);ev.target.textContent='Lien copié';}
          catch {input.select();notice('Copiez le lien sélectionné.','warn');}
        };
        revoke.hidden=false;
        create.remove();
      } catch {create.disabled=false;notice('Création du lien impossible.','warn');}
    };
  }
  async function openBooklet(id){
    const loading=display('<p>Chargement du carnet…</p>');
    try {
      const b=await api('GET',path(id));
      if(!loading.isConnected) return;
      const m=display(layout(b,true));
      restrictButtons(m);
      m.querySelector('[data-print]').onclick=()=>window.print();
      m.querySelector('[data-share]').onclick=()=>share(id,b.expires);
      m.querySelector('[data-add]').onclick=()=>edit(id);
      m.querySelectorAll('[data-edit]').forEach(btn=>btn.onclick=()=>edit(id,b.entries.find(e=>e.id===Number(btn.dataset.edit))));
      m.querySelectorAll('[data-remove]').forEach(btn=>btn.onclick=()=>{
        if(confirm('Supprimer cette intervention du carnet ?')) save(id,'DELETE','/entries/'+btn.dataset.remove);
      });
    } catch {if(loading.isConnected) display('<p>Carnet indisponible. Actualisez la page.</p>');}
  }
  window.openBooklet=openBooklet;

  const page=document.getElementById('sharedBook');
  if(page) {
    fetch('/api/booklet',{method:'POST',credentials:'omit',cache:'no-store',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({token:location.hash.slice(1)})})
      .then(async r=>{
        if(!r.ok) {
          page.textContent='Ce lien est invalide, expiré ou révoqué. Demandez un nouveau lien au garage.';
          return;
        }
        page.innerHTML=layout(await r.json(),false);
        page.querySelector('[data-print]').onclick=()=>window.print();
      }).catch(()=>{page.textContent='Connexion indisponible. Rechargez la page pour consulter votre carnet.';});
  }
})();
