function catalogPanel() {
  return `<div class="admin-panel-head"><div class="admin-section-title">Catalogue</div>
    <button class="btn btn-fill btn-sm" data-action="catalog-new">+ Ajouter une référence</button></div>
    <p class="admin-section-sub">Bibliothèque interne pour les devis et factures. Les fournisseurs restent visibles uniquement au garage.</p>
    <div class="admin-panel"><div class="catalog-filters">
      <input type="search" id="catalogQuery" placeholder="Nom, référence, fournisseur…" aria-label="Rechercher dans le catalogue" value="${escapeHtml(adminState.catalogSearch||'')}">
      <select id="catalogFilter" aria-label="Type"><option value="">Tous les types</option><option value="part">Pièces</option><option value="service">Prestations</option></select></div>
      <div id="catalogResults"></div></div>`;
}
const catalogLabel=x=>x.label+(x.reference?' · '+x.reference:'');
function catalogMatches(x,text) {
  return Pricing.key([x.label,x.reference,x.supplier].join(' ')).includes(Pricing.key(text));
}
function bindCatalog(root) {
  const search=root.querySelector('#catalogQuery'), filter=root.querySelector('#catalogFilter');
  filter.value=adminState.catalogType||'';
  function draw() {
    adminState.catalogSearch=search.value;
    adminState.catalogType=filter.value;
    const rows=STATE.catalog.filter(x=>(!filter.value || filter.value===x.kind) && catalogMatches(x,search.value));
    root.querySelector('#catalogResults').innerHTML=rows.map(x=>`<article class="trade-entry">
      <div><small>${x.kind==='part'?'Pièce':'Prestation'}${x.supplier?' · '+escapeHtml(x.supplier):''}</small>
      <strong>${escapeHtml(catalogLabel(x))}</strong></div><b>${eur(x.price)}</b>
      <div class="row-actions"><button class="btn btn-line btn-sm" data-action="catalog-edit" data-id="${x.id}">Modifier</button>
      ${can('remove')?`<button class="btn btn-line btn-sm" data-action="catalog-delete" data-id="${x.id}">Supprimer</button>`:''}</div></article>`).join('') ||
      `<p class="admin-empty">${STATE.catalog.length?'Aucune référence avec ces critères.':'Ajoutez votre première pièce ou prestation pour la retrouver lors de la facturation.'}</p>`;
  }
  search.oninput=filter.onchange=draw;
  draw();
}
function editCatalog(x) {
  openModal(`<h3>${x?'Modifier':'Nouvelle référence'}</h3>
    <form class="trade-form" id="catalogForm">
    <label>Type<select name="kind"><option value="part">Pièce</option><option value="service" ${x?.kind==='service'?'selected':''}>Prestation</option></select></label>
    <label>Désignation<input type="text" required maxlength="140" name="label" value="${escapeHtml(x?.label)}"></label>
    <label>Référence<input type="text" maxlength="80" name="reference" value="${escapeHtml(x?.reference)}"></label>
    <label>Fournisseur · interne<input type="text" maxlength="110" name="supplier" value="${escapeHtml(x?.supplier)}"></label>
    <label>Prix unitaire en €<input type="number" min="0" max="99999999" step=".01" required name="price" value="${x?.price??''}"></label>
    <small role="alert"></small><div class="modal-actions"><button type="button" class="btn btn-line">Annuler</button>
    <button type="submit" class="btn btn-fill">Enregistrer</button></div></form>`);
  const form=document.querySelector('#catalogForm');
  form.querySelector('[type=button]').onclick=closeModal;
  form.onsubmit=async e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form));
    form.querySelector('[type=submit]').disabled=true;
    try {
      await api(x?'PATCH':'POST','/api/admin/catalog'+(x?'/'+x.id:''),{...data,revision:x?.revision});
      adminState.catalogSearch=adminState.catalogType='';
      closeModal();
      await refreshState();
      notice('Catalogue mis à jour.','ok');
    } catch (error) {
      form.querySelector('[role=alert]').textContent=error.info?.error==='duplicate_entry'?'Cette référence existe déjà pour ce fournisseur.':
        error.status===409?'Cette référence a changé. Rouvrez-la.':'Vérifiez les champs et le prix.';
      form.querySelector('[type=submit]').disabled=false;
    }
  };
}
function tradeAction(action,target) {
  const id=Number(target.dataset.id);
  if (action==='convert-quote') convertQuote(target);
  else if (action==='catalog-new') editCatalog();
  else if (action==='catalog-edit') editCatalog(STATE.catalog.find(x=>x.id===id));
  else if (action==='catalog-delete') {
    const item=STATE.catalog.find(x=>x.id===id);
    if (item && confirm('Retirer « '+item.label+' » du catalogue ? Les documents existants sont conservés.'))
      afterAction(api('DELETE','/api/admin/catalog/'+id,{revision:item.revision}),'Référence retirée.');
  } else return false;
  return true;
}
function conversionButton(c,q) {
  if(q.invoiceId) return `<button type="button" class="btn btn-line" data-action="see-invoice" data-id="${c.id}" data-did="${q.invoiceId}">FACT-${q.invoiceId} ↗</button>`;
  if(q.statut==='refusé') return '';
  const items=q.items.filter(x=>!x.deferred);
  if(!items.length) return '<small>Tout est reporté</small>';
  return `<button type="button" class="btn btn-fill" data-action="convert-quote" data-id="${c.id}" data-did="${q.id}">${q.statut==='accepté'?'Facturer':'Accepter et facturer'} · ${eur(docTotal({...q,items}))}</button>`;
}
function invoiceChecks(c) {
  if (!can('billing') || !c.invoices.length) return '';
  const rows=[];
  const history=new Map();
  for (const x of Pricing.history(STATE.clients)) {
    if (!history.has(x.key)) history.set(x.key,[]);
    history.get(x.key).push(x);
  }
  for (const invoice of c.invoices) {
    const previous=k=>(history.get(k)||[]).filter(h=>h.date<invoice.date || (h.date===invoice.date && h.id<invoice.id));
    const issues=Pricing.inspect(invoice.items,previous);
    if (!issues.errors.length && !issues.warnings.length) continue;
    rows.push(`<div class="review-row"><div><strong>FACT-${invoice.id} · ${fmtFr(invoice.date)}</strong>
      ${[...issues.errors,...issues.warnings].map(text=>`<small>${escapeHtml(text)}</small>`).join('')}</div>
      <button type="button" class="btn btn-line btn-sm" data-action="edit-invoice" data-id="${c.id}" data-did="${invoice.id}">Vérifier</button></div>`);
  }
  return reviewPanel('invoice-checks','Factures à vérifier',rows,'','Ces alertes signalent des valeurs inhabituelles. Une gratuité ou une quantité importante peut être volontaire.');
}
async function convertQuote(btn) {
  const c=btn.record,q=c?.quotes.find(x=>x.id===Number(btn.dataset.did));
  if (!q) return;
  const items=q.items.filter(x=>!x.deferred);
  const {errors,warnings}=Pricing.inspect(items,Pricing.history(STATE.clients));
  if (errors.length) return notice(errors[0]+' Corrigez le devis.','warn');
  if (warnings.length && !confirm(warnings.join('\n')+'\nCréer quand même la facture ?')) return;
  btn.disabled=true;
  try {
    const result=await api('POST','/api/admin/quotes/'+q.id+'/invoice',{accept:q.statut==='envoyé',expected:{
      statut:q.statut,clientId:c.id,items:JSON.stringify(q.items),discountType:q.discountType,discountValue:q.discountValue,
      vehicle:q.vehiculeId,km:q.vehiculeKm,date:q.date}});
    await refreshState();
    jumpTo('client',result.clientId,'invoice-'+result.id);
    notice('FACT-'+result.id+(result.existing?' déjà créée.':' créée · '+items.length+' ligne(s) retenue(s).'),'ok');
  } catch(e) {
    btn.disabled=false;
    if (e.status===409) await refreshState();
    notice(e.info?.message || 'Conversion impossible. Vérifiez le devis.','warn');
  }
}

function billingTools(form,kind,entry,addRow,update) {
  const wrap=form.querySelector('#docItems');
  const history=Pricing.history(STATE.clients,kind==='invoice'?entry?.id:null);
  const catalog=STATE.catalog;
  const helper=document.createElement('details');
  helper.className='review-panel quote-assistant';
  helper.innerHTML=`<summary>Catalogue et tarifs pratiqués</summary>
    <p class="hint">Les prix de l’historique sont les prix unitaires facturés avant remise. Vérifiez la référence avant de l’ajouter.</p>
    <input type="search" placeholder="Prestation, pièce, référence…" aria-label="Rechercher un tarif">
    <div class="suggestions"></div>`;
  wrap.previousElementSibling.before(helper);
  const search=helper.querySelector('input'), list=helper.querySelector('.suggestions');
  search.onkeydown=e=>{if(e.key==='Enter') e.preventDefault();};
  function show() {
    const matches=catalog.filter(x=>catalogMatches(x,search.value)).map(x=>({label:catalogLabel(x),price:x.price,
      source:(x.kind==='service'?'Prestation':'Pièce')+(x.supplier?' · '+x.supplier:'')}));
    const seen=new Set();
    for (const x of history) {
      if(seen.has(x.key) || !x.key.includes(Pricing.key(search.value))) continue;
      seen.add(x.key);
      matches.push({label:x.label,price:x.price,source:'FACT-'+x.id+' · '+fmtFr(x.date)});
    }
    list.innerHTML=matches.slice(0,60).map((x,i)=>`<button type="button" data-pick="${i}">
      <span>${escapeHtml(x.label)}<small>${escapeHtml(x.source)}</small></span><b>+ ${eur(x.price)}</b></button>`).join('') ||
      '<p class="hint">Aucun tarif trouvé. Vous pouvez saisir une ligne libre ou enrichir le catalogue.</p>';
    list.onclick=e=>{
      const btn=e.target.closest('button');
      if(!btn) return;
      const item=matches[btn.dataset.pick];
      const blank=[...wrap.children].find(r=>!r.querySelector('.di-label').value.trim() && !r.querySelector('.di-price').value && r.querySelector('.di-qty').value==='1');
      blank?.remove();
      addRow({...item,qty:1});
      update();
      helper.open=false;
      wrap.lastElementChild.querySelector('.di-qty').focus();
    };
  }
  helper.ontoggle=()=>{if(helper.open) show();};
  search.oninput=show;
  const issueBox=document.createElement('div');
  issueBox.className='line-issues';
  issueBox.setAttribute('role','status');
  wrap.after(issueBox);
  function checks(submit=false) {
    const rows=[...wrap.querySelectorAll('.doc-item-row')];
    const items=rows.map(row=>({label:row.querySelector('.di-label').value,qty:row.querySelector('.di-qty').value,
      price:row.querySelector('.di-price').value}));
    const {errors,warnings}=Pricing.inspect(items,history);
    issueBox.textContent=!submit && items.length===1 && !items[0].label && !items[0].price?'':[...errors,...warnings].join('\n');
    if (!submit) return;
    if (errors.length) {
      issueBox.scrollIntoView({block:'center'});
      return false;
    }
    return !warnings.length || confirm(warnings.join('\n')+'\nConserver ces valeurs ?');
  }
  function prices(row) {
    const field=row.querySelector('.di-label');
    const price=row.querySelector('.di-price');
    let slot=row.querySelector('.line-suggest');
    if (!slot) {
      slot=document.createElement('div');
      slot.className='line-suggest';
      row.appendChild(slot);
    }
    const suggestions=Pricing.suggest(field.value,history,catalog);
    slot.innerHTML=suggestions.map((x,i)=>`<button type="button" data-price="${i}">
      ${eur(x.price)} · ${x.catalog?'Catalogue':'FACT-'+x.id+' du '+fmtFr(x.date)} · ${escapeHtml(x.catalog?catalogLabel(x):x.label)}</button>`).join('');
    slot.onclick=e=>{
      const button=e.target.closest('button');
      if (!button) return;
      const suggestion=suggestions[button.dataset.price];
      price.value=suggestion.price;
      price.dispatchEvent(new Event('input',{bubbles:true}));
      slot.replaceChildren();
    };
  }
  wrap.addEventListener('input',e=>{
    if (e.target.matches('.di-label')) prices(e.target.closest('.doc-item-row'));
    checks();
  });
  wrap.addEventListener('focusin',e=>{if(e.target.matches('.di-label,.di-price')) prices(e.target.closest('.doc-item-row'));});
  new MutationObserver(()=>checks()).observe(wrap,{childList:true});
  checks();
  return ()=>checks(true);
}
