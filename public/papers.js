const paperTitles={deposit:'Attestation de dépôt',return:'Bon de restitution',loan:'Prêt de véhicule',order:'Ordre de réparation'};
function paperPane(c) {
  return `<section class="client-pane admin-panel" data-pane="papers" id="pane-papers" hidden>
    <h3>Documents d’atelier</h3><p class="hint">Préparez le document, vérifiez les informations, puis imprimez-le pour signature ou enregistrez-le en PDF.</p>
    <div class="paper-choices">${Object.entries(paperTitles).map(([key,title])=>`<button class="btn btn-line btn-sm" data-action="paper-new" data-kind="${key}">+ ${title}</button>`).join('')}</div>
    <h3>Documents enregistrés</h3>
    ${c.papers.map(d=>`<article class="trade-entry">
      <div><small>AT-${d.id} · ${fmtFr(d.date)} · ${escapeHtml(d.time)}</small>
        <strong>${paperTitles[d.kind]}</strong><small>${escapeHtml([d.vehicle,d.plate].filter(Boolean).join(' · '))}</small></div>
      <div class="row-actions">
        <button class="btn btn-fill btn-sm" data-action="paper-print" data-id="${d.id}">Imprimer / PDF</button>
        <button class="btn btn-line btn-sm" data-action="paper-copy" data-id="${d.id}">Dupliquer</button>
        ${can('remove')?`<button class="btn btn-line btn-sm" data-action="paper-delete" data-id="${d.id}">Supprimer</button>`:''}
      </div></article>`).join('') || '<p class="hint">Aucun document enregistré.</p>'}</section>`;
}
function paperAction(action,target) {
  if(!action.startsWith('paper-')) return false;
  const c=findClient(adminState.clientId), d=c.papers.find(x=>x.id===Number(target.dataset.id));
  if(action==='paper-new') openPaper(c,target.dataset.kind);
  else if(action==='paper-print' && d) printPaper(d);
  else if(action==='paper-copy' && d) openPaper(c,d.kind,d);
  else if(action==='paper-delete' && d && confirm('Supprimer définitivement le document AT-'+d.id+' ?'))
    afterAction(api('DELETE','/api/admin/clients/'+c.id+'/papers/'+d.id),'Document supprimé.');
  return true;
}
function openPaper(c,kind,old) {
  const loan=kind==='loan',order=kind==='order';
  const reasons={deposit:'Motif du dépôt',return:'Travaux réalisés et observations',loan:'Motif du prêt',order:'Travaux demandés'};
  const now=new Date().toLocaleTimeString('fr-FR',{timeZone:'Europe/Paris',hour:'2-digit',minute:'2-digit'});
  const input=(key,title,max,required=false,type='text',value=old?.[key] || '')=>
    `<label>${title}${required?' *':''}<input name="${key}" type="${type}" maxlength="${max}" value="${escapeHtml(value)}"
      ${required?'required':''} ${type==='number'?'min="0" max="99999999" step="1"':''}></label>`;
  const area=(key,title,size,required)=>`<label>${title}${required?' *':''}<textarea name="${key}" maxlength="${size}" ${required?'required':''}>${escapeHtml(old?.[key])}</textarea></label>`;
  openModal(`<form id="paperForm" class="trade-form">
    <h3>${paperTitles[kind]}</h3><p>${escapeHtml(c.nom)} · Les coordonnées seront reprises de la fiche client.</p>
    <div class="office-two">${input('date','Date',10,true,'date',STATE.today)}${input('time','Heure',5,true,'time',now)}</div>
    ${input('agent','Interlocuteur au garage',90)}
    <label>Conducteur<input type="text" name="driver" list="knownDrivers" maxlength="90" value="${escapeHtml(old?.driver || c.nom)}"></label>
    <datalist id="knownDrivers">${[c.nom,...c.drivers.map(d=>d.name)].map(n=>`<option value="${escapeHtml(n)}"></option>`).join('')}</datalist>
    ${c.vehicules.length?`<label>Reprendre un véhicule de la fiche<select name="saved"><option value="">Saisie libre</option>
      ${c.vehicules.map(v=>`<option value="${v.id}">${escapeHtml(vehicleName(v))}</option>`).join('')}</select></label>`:''}
    ${input('vehicle','Véhicule du client',150,true)}
    <div class="office-two">${input('plate','Immatriculation',22)}${input('km','Kilométrage',8,false,'number')}</div>
    ${loan?`<h4>Véhicule de prêt</h4>${input('loanVehicle','Marque et modèle',150,true)}
      <div class="office-two">${input('loanPlate','Immatriculation',22,true)}${input('loanKm','Kilométrage du prêt',8,false,'number')}</div>`:''}
    ${kind==='return'?'':input('returnDate',loan?'Retour prévu':'Restitution prévue',10,loan,'date','')}
    <div class="office-two">${input('fuel',loan?'Carburant du prêt':'Niveau de carburant',30)}${input('keys','Clés remises',50)}</div>
    ${area('condition',loan?'État du véhicule de prêt':'État du véhicule et accessoires',800)}
    ${order && c.quotes.length?`<label>Reprendre les travaux d’un devis<select name="quote"><option value="">Choisir un devis</option>
      ${c.quotes.filter(q=>q.statut!=='refusé').map(q=>`<option value="${q.id}">DEVIS-${q.id} · ${fmtFr(q.date)}</option>`).join('')}</select></label>`:''}
    ${area('reason',reasons[kind],1500,order)}
    ${area('notes',loan?'Conditions du prêt et observations':'Précisions et réserves',1400)}
    <small role="alert"></small><div class="modal-actions"><button type="button" class="btn btn-line" data-cancel>Annuler</button>
      <button type="button" class="btn btn-line" data-preview>Aperçu</button>
      <button type="submit" class="btn btn-fill">Enregistrer</button></div></form>`);
  const form=document.querySelector('#paperForm'),f=form.elements;
  form.closest('.modal').classList.add('paper-modal');
  form.querySelector('[data-cancel]').onclick=closeModal;
  if (f.saved) {
    f.saved.onchange=()=>{
      const v=c.vehicules.find(x=>x.id===Number(f.saved.value));
      if (!v) return;
      f.vehicle.value=[v.marque,v.modele].filter(Boolean).join(' ');
      f.plate.value=v.immat || '';
      f.km.value=v.km || '';
      const linked=c.drivers.filter(d=>d.vehicles.includes(v.id));
      if (linked.length===1 && f.driver.value===c.nom) f.driver.value=linked[0].name;
    };
    if (!old && c.vehicules.length===1) {f.saved.selectedIndex=1; f.saved.onchange();}
  }
  if (f.quote) f.quote.onchange=()=>{
    const q=c.quotes.find(x=>x.id===Number(f.quote.value));
    if (!q) return;
    if (f.reason.value && !confirm('Remplacer les travaux saisis par les lignes retenues du devis ?')) return;
    if (q.vehiculeId && f.saved) {f.saved.value=q.vehiculeId;f.saved.onchange();}
    f.reason.value='DEVIS-'+q.id+'\n'+q.items.filter(x=>!x.deferred).map(x=>x.qty+' × '+x.label).join('\n');
  };
  if (f.returnDate) {
    f.date.oninput=()=>{f.returnDate.min=f.date.value;};
    f.date.oninput();
  }
  const values=()=>({...Object.fromEntries(new FormData(form)),kind});
  form.querySelector('[data-preview]').onclick=()=>{if(form.reportValidity()) printPaper({...values(),client:c});};
  form.onsubmit=async e=>{
    e.preventDefault();
    form.querySelector('[type=submit]').disabled=true;
    try {
      await api('POST','/api/admin/clients/'+c.id+'/papers',values());
      closeModal();
      await refreshState();
      notice('Document enregistré. Vous pouvez l’imprimer ou le conserver en PDF.','ok');
    } catch (error) {
      form.querySelector('[role=alert]').textContent=error.info?.message || 'Échec de l’enregistrement.';
      form.querySelector('[type=submit]').disabled=false;
    }
  };
}
function printPaper(d) {
  const win=window.open('','_blank');
  if (!win) return notice('Autorisez les fenêtres pour imprimer le document.','warn');
  win.opener=null;
  const text=escapeHtml,c=d.client;
  const titles={deposit:'Motif du dépôt',return:'Travaux réalisés et observations',loan:'Motif du prêt',order:'Travaux demandés'};
  const block=(label,value)=>value?`<section><b>${label}</b><p>${text(value)}</p></section>`:'';
  const vehicle=(name,plate,km)=>[name,plate,km!=='' && km!=null?km+' km':''].filter(Boolean).join(' · ');
  const number=d.id?'AT-'+d.id:'Aperçu';
  win.document.open();
  win.document.write(`<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>${paperTitles[d.kind]} · ${number}</title>
    <style>@page{size:A4;margin:16mm}body{max-width:760px;margin:32px auto;font:14px/1.5 Arial,sans-serif;color:#131518;padding:0 20px}
    button{background:#dcfa00;padding:12px 18px;font-weight:bold;border:0;border-radius:4px;cursor:pointer;margin-bottom:24px}
    header,article,footer{display:grid;grid-template-columns:1fr 1fr;gap:26px}header{border-bottom:4px solid #222;padding-bottom:18px}
    header strong,h1{font-size:23px;line-height:1.15;text-transform:uppercase;letter-spacing:-.7px;margin:0 0 8px;display:block}
    header div+div{text-align:right}small{color:#555;font-size:12px}section{border-bottom:1px solid #bbb;padding:14px 0}
    p{margin:4px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}b{font-size:11px;text-transform:uppercase;letter-spacing:1px;color:#444}
    footer{break-inside:avoid;margin:30px 0}footer div{height:92px;border:1px solid #bbb;padding:10px}
    @media print{body{margin:0;padding:0}button{display:none}}</style></head>
    <body><button>Imprimer / Enregistrer en PDF</button><header><div><strong>MyCarStore</strong><small>SAS MYCARSTORE SERVICES<br>434 rue de la Basinière<br>90120 Morvillars · 03 65 67 69 62<br>SIRET 944 840 842 00016</small></div>
    <div><h1>${paperTitles[d.kind]}</h1>${number}<br>${fmtFr(d.date)} à ${text(d.time)}<br>${text(d.agent)}</div></header>
    <article>${block('Client',[c.nom,c.adresse,c.tel,c.email].filter(Boolean).join('\n'))}${block('Véhicule du client',vehicle(d.vehicle,d.plate,d.km))}</article>
    ${block('Conducteur',d.driver)}${d.kind==='loan'?block('Véhicule de prêt',vehicle(d.loanVehicle,d.loanPlate,d.loanKm)):''}
    ${block('Remise du véhicule',[d.fuel&&'Carburant · '+d.fuel,d.keys&&'Clés · '+d.keys,d.returnDate&&'Retour prévu le '+fmtFr(d.returnDate)].filter(Boolean).join('\n'))}
    ${block(d.kind==='loan'?'État du véhicule prêté':'État du véhicule et accessoires',d.condition)}
    ${block(titles[d.kind],d.reason)}${block(d.kind==='loan'?'Conditions du prêt et observations':'Précisions et réserves',d.notes)}
    <footer><div><b>Signature du client ou du conducteur</b></div><div><b>Signature du garage</b></div></footer></body></html>`);
  win.document.close();
  win.document.querySelector('button').onclick=()=>win.print();
}
