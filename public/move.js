function canMove(a) {
  return can('agenda') && a.status!=='annule' && !a.attendance;
}

function bindAgendaMove(scroll) {
  let drag=null,cell=null,ghost=null,frame=0,lastX,lastY;
  const dayAt=(x,y)=>document.elementFromPoint(x,y)?.closest('.cal-day[data-date]');
  function highlight(day) {
    if (cell===day) return;
    cell?.classList.remove('cal-target');
    cell=day;
    cell?.classList.add('cal-target');
  }
  function begin(button) {
    const appt=findAppt(button.dataset.id);
    if (!appt || !canMove(appt)) return false;
    drag={button,appt};
    button.classList.add('cal-dragging');
    return true;
  }
  function finish(day) {
    if (!drag) return;
    const {button,appt}=drag;
    drag=null;
    button.classList.remove('cal-dragging');
    cancelAnimationFrame(frame);
    ghost?.remove();
    ghost=null;
    highlight(null);
    if (day && scroll.contains(day)) openMove(appt,day.dataset.date);
  }
  scroll.addEventListener('dragstart',e=>{
    const button=e.target.closest('.cal-appt[draggable=true]');
    if (!button || drag || !begin(button)) return e.preventDefault();
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',button.dataset.id);
  });
  scroll.addEventListener('dragover',e=>{
    if (!drag) return;
    const day=e.target.closest('.cal-day[data-date]');
    highlight(day);
    if (day) {e.preventDefault();e.dataTransfer.dropEffect='move';}
  });
  scroll.addEventListener('dragleave',e=>{if (!scroll.contains(e.relatedTarget)) highlight(null);});
  scroll.addEventListener('drop',e=>{
    if (!drag) return;
    e.preventDefault();
    finish(e.target.closest('.cal-day[data-date]'));
  });
  scroll.addEventListener('dragend',()=>finish());

  // A separate handle leaves touch scrolling and the normal appointment tap available.
  function pan() {
    if (!drag?.touch) return;
    const rect=scroll.getBoundingClientRect();
    const dx=lastX<rect.left+30 ? -7 : lastX>rect.right-30 ? 7 : 0;
    const dy=lastY<65 ? -7 : lastY>innerHeight-65 ? 7 : 0;
    if (dx) scroll.scrollLeft+=dx;
    if (dy) window.scrollBy(0,dy);
    highlight(dayAt(lastX,lastY));
    frame=requestAnimationFrame(pan);
  }
  scroll.addEventListener('pointerdown',e=>{
    if (e.pointerType==='mouse' || drag || !e.isPrimary || !e.target.closest('.cal-grip')) return;
    const button=e.target.closest('.cal-appt');
    if (!begin(button)) return;
    e.preventDefault();
    Object.assign(drag,{touch:true,pointer:e.pointerId,x:e.clientX,y:e.clientY});
    button.setPointerCapture(e.pointerId);
  });
  scroll.addEventListener('pointermove',e=>{
    if (drag?.pointer!==e.pointerId) return;
    lastX=e.clientX;lastY=e.clientY;
    if (!ghost && Math.hypot(lastX-drag.x,lastY-drag.y)<6) return;
    if (!ghost) {
      ghost=document.createElement('div');
      ghost.className='move-ghost';
      ghost.textContent=drag.appt.creneau+' · '+drag.appt.nom;
      document.body.append(ghost);
      pan();
    }
    ghost.style.transform='translate('+Math.max(4,Math.min(innerWidth-200,lastX-90))+'px,'+Math.max(4,lastY-60)+'px)';
  });
  scroll.addEventListener('pointerup',e=>{
    if (drag?.pointer!==e.pointerId) return;
    const day=ghost && dayAt(e.clientX,e.clientY);
    const {button}=drag;
    if (ghost) {
      const suppress=ev=>{ev.preventDefault();ev.stopPropagation();};
      button.addEventListener('click',suppress,{once:true,capture:true});
      setTimeout(()=>button.removeEventListener('click',suppress,true),450);
    }
    finish(day);
  });
  for (const event of ['pointercancel','lostpointercapture']) scroll.addEventListener(event,e=>{
    if (drag?.pointer===e.pointerId) finish();
  });
}

function openMove(a,date) {
  const path='/api/admin/appointments/'+a.id;
  openModal(`<h3>Déplacer le rendez-vous</h3>
    <p class="move-from"><strong>${escapeHtml(a.nom)}</strong><br>${fmtFr(a.date)} · ${escapeHtml(a.creneau)}</p>
    <form id="moveForm">
      <div class="field"><label for="moveDate">Nouvelle date</label>
        <input type="date" id="moveDate" min="${STATE.today}" required value="${escapeHtml(date)}"></div>
      <div class="field"><label for="moveSlot">Créneau disponible</label>
        <select id="moveSlot" required></select></div>
      <p class="hint" role="status" id="moveHint"></p>
      <div class="modal-actions"><button type="button" class="btn btn-line" data-cancel>Annuler</button>
        <button class="btn btn-fill" disabled type="submit">Déplacer</button></div>
    </form>`);
  const form=document.getElementById('moveForm');
  const field=form.querySelector('input'),slots=form.querySelector('select');
  const hint=form.querySelector('#moveHint'),submit=form.querySelector('[type=submit]');
  form.querySelector('[data-cancel]').onclick=closeModal;
  let requestNo=0;
  function check() {
    submit.disabled=!slots.value || (a.date===field.value && a.creneau===slots.value);
    hint.textContent=!slots.value?'Choisissez un créneau libre.':submit.disabled?'Sélectionnez une nouvelle date ou un autre horaire.':
      'Le statut sera conservé. Aucun message automatique ne sera envoyé.';
  }
  async function loadSlots() {
    const seq=++requestNo;
    submit.disabled=true;
    slots.disabled=true;
    slots.replaceChildren(new Option('Choisir un horaire',''));
    if (!field.value || !field.validity.valid) {hint.textContent='Choisissez une date à partir d’aujourd’hui.';return;}
    hint.textContent='Vérification des disponibilités…';
    try {
      const result=await api('GET',path+'/slots?date='+encodeURIComponent(field.value));
      if (seq!==requestNo || !form.isConnected) return;
      if (!result.available.length) {
        hint.textContent=result.closed?'Atelier fermé à cette date.':'Aucun créneau disponible ce jour-là.';
        return;
      }
      result.available.forEach(s=>slots.add(new Option(s+(result.recommended?.includes(s)?' · conseillé':''),s)));
      slots.disabled=false;
      if (result.available.includes(a.creneau)) slots.value=a.creneau;
      check();
      if (!slots.value) hint.textContent='L’horaire initial est indisponible. Choisissez un autre créneau.';
    } catch (e) {
      if (seq===requestNo) hint.textContent=e.status===409?'Ce rendez-vous a changé. Actualisez l’agenda.':'Vérification impossible. Réessayez.';
    }
  }
  slots.onchange=check;
  field.onchange=loadSlots;
  form.onsubmit=async e=>{
    e.preventDefault();
    if (submit.disabled) return;
    const target=field.value;
    submit.disabled=true;
    field.disabled=slots.disabled=true;
    try {
      await api('PATCH',path+'/move',{date:target,creneau:slots.value,previous:{date:a.date,creneau:a.creneau,status:a.status}});
    } catch (err) {
      field.disabled=false;
      if (err.info?.error==='slot_changed') {
        await loadSlots();
        hint.textContent='Ce créneau vient d’être pris ou fermé. Sélectionnez-en un autre.';
      } else {
        hint.textContent='Déplacement impossible. Actualisez l’agenda et vérifiez le rendez-vous.';
      }
      return;
    }
    if (form.isConnected) closeModal();
    adminState.calMonth=target.slice(0,7)+'-01';
    try {
      await refreshState();
      if (queueFor(a).length) return showReleased(a);
      notice('Rendez-vous déplacé au '+fmtFr(target)+' · '+slots.value,'ok');
    } catch {notice('Déplacement enregistré. Rechargez la page pour actualiser l’agenda.','warn');}
  };
  loadSlots();
}
