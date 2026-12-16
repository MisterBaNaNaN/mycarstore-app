(() => {
  const root=document.getElementById('account');
  const exit=document.getElementById('exit');
  const safe=escapeHtml;
  const invitation=location.hash.slice(1);
  if (invitation) history.replaceState(null,'','/client');
  let client,section='appointments';
  const dateSort=(a,b)=>a.date.localeCompare(b.date) || a.creneau.localeCompare(b.creneau,'fr',{numeric:true});
  async function request(path,body) {
    const response=await fetch('/api/client/'+path,{
      method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',
      headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined
    });
    if (!response.ok) throw response.status;
    return response.json();
  }

  function access(activate=false,message='') {
    client=null;
    exit.hidden=true;
    section='appointments';
    root.innerHTML=`<div class="portal-login">
      <div class="portal-intro">
        <div class="portal-kicker">MyCarStore / Morvillars</div>
        <h1>Mon espace<br><em>client.</em></h1>
        <p>Retrouvez vos rendez-vous, vos devis, vos factures et vos avantages fidélité.</p>
        <svg viewBox="0 0 360 142" aria-hidden="true">
          <path d="M22 131 A170 170 0 0 1 338 131" pathLength="100" stroke="#484b50" stroke-width="14" stroke-dasharray=".45 1.55" fill="none"/>
          <path d="M22 131 A170 170 0 0 1 338 131" pathLength="100" stroke="var(--lime)" stroke-width="14" stroke-dasharray=".45 1.55" fill="none" stroke-dashoffset="0" clip-path="inset(0 26% 0 0)"/>
          <path d="M4 124 A189 189 0 0 1 356 124" stroke="#34363a" fill="none"/>
          <path d="M173 138 L261 60 L189 138Z" fill="var(--lime)"/>
        </svg>
      </div>
      <form class="portal-card" id="portalLogin">
        <div class="portal-kicker">${activate?'Première connexion':'Accès personnel'}</div>
        <h2>${activate?'Activer mon espace':'Connexion'}</h2>
        ${activate?'<p>Créez un mot de passe de 10 caractères minimum. Votre identifiant personnel sera affiché après activation.</p>':
          '<label>Identifiant client<input type="text" name="login" placeholder="MCS-…" autocomplete="username" required></label>'}
        <label>${activate?'Nouveau mot de passe':'Mot de passe'}<input type="password" name="password" minlength="10" maxlength="128" autocomplete="${activate?'new-password':'current-password'}" required></label>
        ${activate?'<label>Confirmez le mot de passe<input type="password" name="repeat" autocomplete="new-password" required></label>':''}
        <div id="clientMsg" role="alert">${safe(message)}</div>
        <button class="btn btn-fill" type="submit">${activate?'Activer mon espace':'Se connecter'} <span>→</span></button>
        ${activate?'<a href="/client">J’ai déjà un compte</a>':
          '<p class="portal-help">Première visite ou mot de passe oublié ? Demandez un lien d’activation au garage au <a href="tel:0365676962">03 65 67 69 62</a>.</p>'}
      </form></div>`;
    const form=document.getElementById('portalLogin');
    const msg=document.getElementById('clientMsg');
    form.onsubmit=async e=>{
      e.preventDefault();
      msg.textContent='';
      const password=form.password.value;
      if (activate && password!==form.repeat.value) { msg.textContent='Les mots de passe diffèrent.';return; }
      if (password.trim().length<10) { msg.textContent='Choisissez un mot de passe de 10 caractères minimum.';return; }
      const button=form.querySelector('button');
      button.disabled=true;
      try {
        await request(activate?'activate':'login',activate?{token:invitation,password}:{login:form.login.value,password});
        await load(activate);
      } catch (status) {
        msg.textContent=status===429?'Trop de tentatives. Réessayez dans cinq minutes.':
          status===401?'Identifiant ou mot de passe incorrect.':
          status===410 || status===400?'Lien invalide, expiré ou déjà utilisé. Demandez un nouveau lien au garage.':
          'Connexion impossible. Réessayez dans un instant.';
      } finally {button.disabled=false;}
    };
  }

  function appointmentList(items) {
    const upcoming=items.filter(a=>a.date>=client.today && a.status!=='annule').sort(dateSort);
    const past=items.filter(a=>a.date<client.today || a.status==='annule').sort((a,b)=>dateSort(b,a));
    const list=rows=>rows.map(a=>`<article class="portal-row">
      <div><h3>${safe(fmtFr(a.date))} · ${safe(a.creneau)}</h3>
      <p>${safe(a.services.join(' · '))}</p><small>${safe([a.marque,a.modele,a.immat].filter(Boolean).join(' · '))}</small></div>
      <span class="chip-status ${a.status==='confirme'?'tone-paid':a.status==='annule'?'tone-sent':'tone-soon'}">
        ${a.status==='annule'?'Annulé':a.status==='confirme'?'Confirmé':'En attente'}</span>
    </article>`).join('');
    return `<h2>Aujourd’hui et à venir</h2>${list(upcoming) || '<p>Aucun rendez-vous prévu pour le moment.</p>'}
      ${past.length?'<h2>Historique</h2>'+list(past):''}`;
  }
  function documents(kind) {
    const quotes=kind==='quote';
    const rows=quotes?client.quotes:client.invoices;
    if (!rows.length) return `<p>${quotes?'Aucun devis':'Aucune facture'} pour le moment.</p>`;
    return rows.map(d=>{
      const v=client.vehicules.find(x=>x.id===d.vehiculeId);
      const car=[v?.marque,v?.modele,v?.immat,d.vehiculeKm && d.vehiculeKm+' km'].filter(Boolean).join(' · ');
      const tone=['payée','accepté'].includes(d.statut)?'paid':d.statut==='impayée'?'soon':'sent';
      return `<details class="portal-doc">
        <summary><div><strong>${quotes?'DEVIS':'FACT'}-${d.id}</strong> · ${safe(fmtFr(d.date))}
        <small>${safe(car || d.items[0]?.label)}</small>
        ${!quotes && d.dueDate?`<small class="${d.overdueDays?'late':''}">${safe(invoiceDeadline(d))}</small>`:''}</div>
        <span class="chip-status tone-${tone}">${safe(d.statut)}</span><b>${eur(docTotal(d))}</b></summary>
        ${d.items.map(it=>`<div class="portal-line"><span>${safe(it.label)}<small>${safe(it.qty)} × ${eur(it.price)}</small></span><b>${eur(it.qty*it.price)}</b></div>`).join('')}
        ${docDiscountAmount(d)?`<div class="portal-line">Remise <b>− ${eur(docDiscountAmount(d))}</b></div>`:''}
        <div class="portal-line">Total <b>${eur(docTotal(d))}</b></div>
        <button class="btn btn-line btn-sm" data-print="${d.id}" data-kind="${kind}">Imprimer / Enregistrer en PDF</button>
      </details>`;
    }).join('');
  }

  function switchSection(key) {
    if (key==='referral' && !client.referral) key='appointments';
    section=key;
    root.querySelectorAll('[data-section]').forEach(btn=>btn.setAttribute('aria-pressed',String(btn.dataset.section===key)));
    const body=root.querySelector('#clientContent');
    if (key==='household') {
      body.innerHTML=householdList(client);
      body.querySelectorAll('[data-driver],[data-driver-drop]').forEach(button=>button.onclick=async()=>{
        const driver=client.drivers.find(d=>d.id===Number(button.dataset.driver || button.dataset.driverDrop));
        if (button.dataset.driverDrop) {
          if (!driver || !confirm('Retirer ce conducteur ?')) return;
          try {await request('drivers',{id:driver.id,revision:driver.revision,remove:true});await load();}
          catch {document.getElementById('clientMsg').textContent='Actualisez votre espace et réessayez.';}
          return;
        }
        body.innerHTML=driverForm(client,driver);
        bindDriver(body.querySelector('form'),driver,()=>switchSection('household'),async data=>{
          await request('drivers',data);await load();
        });
      });
    } else if (key==='referral') {
      body.innerHTML=referralCard(client.referral);
      bindReferral(body,client.referral,async code=>{await request('sponsor',{code});await load();});
    } else body.innerHTML=key==='appointments'?appointmentList(client.appointments):documents(key);
  }

  function display(activated) {
    exit.hidden=false;
    const {threshold,reward,points}=client.fidelity;
    const progress=points ? (points-1)%threshold+1 : 0;
    const ready=progress===threshold;
    const unpaid=client.invoices.filter(i=>i.statut==='impayée');
    root.innerHTML=`<div class="portal-heading">
      <div><div class="portal-kicker">Mon espace / ${safe(client.login)}</div><h1>Bonjour, ${safe(client.nom)}<em>.</em></h1></div>
      <a class="btn btn-fill btn-sm" href="/#rdv">Prendre rendez-vous →</a></div>
      ${activated?`<div class="portal-welcome" role="status">Espace activé. Conservez votre identifiant <b>${safe(client.login)}</b> pour vos prochaines connexions.</div>`:''}
      <div class="portal-stats">
        <section class="portal-card"><div class="portal-kicker">Fidélité</div><h2>${progress} / ${threshold} points</h2>
          <progress max="${threshold}" value="${progress}"></progress>
          <p>${ready?'Seuil atteint !':'Une facture payée rapporte un point.'} Votre avantage · ${safe(reward)}</p>
        </section>
        <section class="portal-card"><div class="portal-kicker">Reste à régler</div>
          <h2>${eur(unpaid.reduce((sum,d)=>sum+docTotal(d),0))}</h2>
          <p>${unpaid.length?unpaid.length+' facture'+(unpaid.length>1?'s':'')+' en attente de règlement.':'Vos paiements sont à jour.'}</p>
          <button class="portal-link" data-invoices>Voir mes factures →</button>
        </section>
      </div>
      <nav class="portal-tabs" aria-label="Mon dossier">
        <button data-section="appointments">Rendez-vous</button>
        <button data-section="quote">Devis</button>
        <button data-section="invoice">Factures</button>
        <button data-section="household">Famille</button>
        ${client.referral?'<button data-section="referral">Parrainage</button>':''}
      </nav>
      <section id="clientContent" class="portal-card"></section>
      <p class="portal-help" role="status" id="clientMsg"></p>`;
    switchSection(section);
  }

  async function load(activated=false) {
    try {
      client=await request('me');
      display(activated);
    } catch (status) {
      access(false,status===401?'':'Impossible de charger votre dossier. Actualisez la page.');
    }
  }
  exit.onclick=async()=>{
    try { await request('logout',{}); access(); }
    catch { document.getElementById('clientMsg').textContent='Déconnexion impossible. Vérifiez la connexion et réessayez.'; }
  };
  root.addEventListener('click',e=>{
    const button=e.target.closest('button');
    if (!button || !client) return;
    if (button.dataset.section) switchSection(button.dataset.section);
    if (button.hasAttribute('data-invoices')) {
      switchSection('invoice');
      root.querySelector('.portal-tabs').scrollIntoView({block:'start'});
    }
    if (button.dataset.print) {
      const kind=button.dataset.kind;
      const doc=(kind==='invoice'?client.invoices:client.quotes).find(d=>d.id===Number(button.dataset.print));
      if (doc) printWorkshopDocument(client,doc,kind,msg=>document.getElementById('clientMsg').textContent=msg);
    }
  });
  window.addEventListener('pageshow',e=>{ if(e.persisted) load(); });
  if (invitation) access(true);
  else load();
})();
