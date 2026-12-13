document.getElementById('year').textContent = new Date().getFullYear();

var header = document.getElementById('siteHeader');
var onScroll = function(){
  if(window.scrollY > 24){ header.classList.add('scrolled'); }
  else{ header.classList.remove('scrolled'); }
};
onScroll();
window.addEventListener('scroll', onScroll, {passive:true});

var toggle = document.getElementById('navToggle');
var nav = document.getElementById('primaryNav');
toggle.addEventListener('click', function(){
  var open = nav.classList.toggle('open');
  toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
});
nav.querySelectorAll('a').forEach(function(a){
  a.addEventListener('click', function(){
    nav.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  });
});

var days = ['row-dim','row-lun','row-mar','row-mer','row-jeu','row-ven','row-sam'];
document.querySelectorAll('.hours-table tr').forEach(function(tr){ tr.classList.remove('today'); });
var todayRow = document.getElementById(days[new Date().getDay()]);
if(todayRow && !todayRow.classList.contains('closed')){ todayRow.classList.add('today'); }

/* ---------- live open/closed status ---------- */
function pad2(n){ return n < 10 ? '0' + n : '' + n; }
function todayStr(){
  var d = new Date();
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}
function fmtFr(dateStr){
  if(!dateStr) return '—';
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('fr-FR', {day:'numeric', month:'long', year:'numeric'});
}

var dayNames = ['dimanche','lundi','mardi','mercredi','jeudi','vendredi','samedi'];
function hoursForDay(dow){
  if(dow >= 1 && dow <= 5) return {start:9, end:18.5};
  if(dow === 6) return {start:9, end:14};
  return null;
}
function computeOpenStatus(siteStatus){
  var st = siteStatus || {mode:'open'};
  var today = todayStr();

  if(st.mode === 'vacation' && st.vacationUntil && today <= st.vacationUntil){
    var untilFmt = fmtFr(st.vacationUntil);
    return {open:false, override:true, text:'Fermeture exceptionnelle — retour le ' + untilFmt, bannerText:'Fermeture exceptionnelle : l\'atelier est fermé jusqu\'au ' + untilFmt + '.'};
  }
  if(st.mode === 'closed_today' && st.closedTodayDate === today){
    return {open:false, override:true, text:"Fermé aujourd'hui", bannerText:"Fermé aujourd'hui — réouverture demain aux horaires habituels."};
  }

  var now = new Date();
  var dow = now.getDay();
  var hourFloat = now.getHours() + now.getMinutes() / 60;
  var todayHours = hoursForDay(dow);

  if(todayHours && hourFloat >= todayHours.start && hourFloat < todayHours.end){
    return {open:true, text:'Ouvert actuellement'};
  }
  if(todayHours && hourFloat < todayHours.start){
    return {open:false, text:"Ouvre aujourd'hui à 9h"};
  }
  for(var i = 1; i <= 7; i++){
    var nd = (dow + i) % 7;
    if(hoursForDay(nd)){
      var label = i === 1 ? 'demain' : dayNames[nd];
      return {open:false, text:'Fermé — ouvre ' + label + ' à 9h'};
    }
  }
  return {open:false, text:'Fermé'};
}

function renderOpenStatus(siteStatus){
  var s = computeOpenStatus(siteStatus);
  var pill = document.getElementById('statusPill');
  var pillText = document.getElementById('statusPillText');
  var heroText = document.getElementById('heroStatusText');
  var banner = document.getElementById('closureBanner');
  var bannerText = document.getElementById('closureBannerText');
  if(pill){ pill.classList.toggle('open', s.open); }
  if(pillText){ pillText.textContent = s.open ? 'Ouvert' : 'Fermé'; }
  if(heroText){ heroText.textContent = s.text; }
  if(banner){
    banner.hidden = !s.override;
    if(s.override && bannerText){ bannerText.textContent = s.bannerText || s.text; }
  }
}

function refreshPublicStatus(){
  fetch('/api/public-status')
    .then(function(r){ return r.ok ? r.json() : null; })
    .then(function(data){ if(data) renderOpenStatus(data); })
    .catch(function(){ renderOpenStatus({mode:'open'}); });
}
refreshPublicStatus();
setInterval(refreshPublicStatus, 60000);

/* ---------- compteur de disponibilité en direct ---------- */
function computeAvailability(){
  var pill = document.getElementById('availabilityPill');
  var textEl = document.getElementById('availabilityText');
  if(!pill || !textEl) return;

  fetch('/api/public-status').then(function(r){ return r.ok ? r.json() : {mode:'open'}; }).catch(function(){ return {mode:'open'}; }).then(function(status){
    var days = [];
    for(var i = 0; i < 7; i++){
      var d = new Date();
      d.setDate(d.getDate() + i);
      days.push(d);
    }

    var promises = days.map(function(day){
      var dow = day.getDay();
      var iso = day.getFullYear() + '-' + pad2(day.getMonth() + 1) + '-' + pad2(day.getDate());
      var closedByStatus = (status.mode === 'vacation' && status.vacationUntil && iso <= status.vacationUntil) ||
        (status.mode === 'closed_today' && status.closedTodayDate === iso);
      var slots = closedByStatus ? null : slotsForDay(dow);
      if(!slots) return 0;
      return fetch('/api/taken-slots?date=' + encodeURIComponent(iso))
        .then(function(r){ if(!r.ok) throw new Error(); return r.json(); })
        .then(function(data){ return (data.available || []).length; })
        .catch(function(){ return null; });
    });

    Promise.all(promises).then(function(counts){
      if(counts.includes(null)){ pill.hidden = true; return; }
      var total = counts.reduce(function(a, b){ return a + b; }, 0);
      if(total > 0){
        pill.classList.remove('full');
        textEl.textContent = total + ' créneau' + (total > 1 ? 'x' : '') + ' disponible' + (total > 1 ? 's' : '') + ' cette semaine';
      } else {
        pill.classList.add('full');
        textEl.textContent = 'Complet cette semaine · liste d’attente ouverte sur les créneaux réservés';
      }
      pill.hidden = false;
    });
  });
}
computeAvailability();

/* ---------- avis clients ---------- */
function starsHtml(note){
  var s = '';
  for(var i = 1; i <= 5; i++){ s += i <= note ? '★' : '☆'; }
  return s;
}
fetch('/api/testimonials')
  .then(function(r){ return r.ok ? r.json() : []; })
  .then(function(list){
    var grid = document.getElementById('testiGrid');
    if(!grid || !list || !list.length) return;
    grid.innerHTML = list.map(function(t){
      return '<div class="testi-card">' +
        '<div class="stars">' + starsHtml(t.note) + '</div>' +
        '<p>' + escapeHtml(t.texte) + '</p>' +
        '<div class="who">' + escapeHtml(t.nom) + '</div>' +
      '</div>';
    }).join('');
    grid.hidden = false;
  })
  .catch(function(){});

fetch('/api/google-reviews')
  .then(function(r){ return r.ok ? r.json() : null; })
  .then(function(data){
    var section = document.getElementById('googleReviews');
    if(!section || !data || !data.reviews || !data.reviews.length) return;
    var grid = document.getElementById('googleGrid');
    grid.innerHTML = data.reviews.map(function(r){
      return '<div class="testi-card">' +
        '<div class="stars">' + starsHtml(Math.round(r.rating)) + '</div>' +
        '<p>' + escapeHtml(r.text || '') + '</p>' +
        '<div class="who">' + escapeHtml(r.author) + (r.relativeTime ? ' · ' + escapeHtml(r.relativeTime) : '') + '</div>' +
      '</div>';
    }).join('');
    if(data.rating){
      document.getElementById('googleRatingValue').textContent = data.rating.toLocaleString('fr-FR', {minimumFractionDigits:1, maximumFractionDigits:1});
      document.getElementById('googleStars').textContent = starsHtml(Math.round(data.rating));
    }
    document.getElementById('googleCount').textContent = data.totalReviews
      ? '(' + data.totalReviews + ' avis Google)' : '';
    var link = document.getElementById('googleProfileLink');
    if(data.profileUrl){ link.href = data.profileUrl; } else { link.hidden = true; }
    section.hidden = false;
  })
  .catch(function(){});

var testiForm = document.getElementById('testiForm');
if(testiForm){
  var testiStatusEl = document.getElementById('testiFormStatus');
  testiForm.addEventListener('submit', function(e){
    e.preventDefault();
    if(!testiForm.checkValidity()){
      testiForm.reportValidity();
      return;
    }
    var nom = testiForm.nom.value.trim();
    var note = parseInt(testiForm.note.value, 10);
    var texte = testiForm.texte.value.trim();
    var submitBtn = testiForm.querySelector('.form-submit');
    var originalLabel = submitBtn.textContent;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Envoi en cours…';
    testiStatusEl.classList.remove('show', 'ok');

    fetch('/api/testimonials', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({nom: nom, note: note, texte: texte})
    }).then(function(r){
      if(!r.ok) throw new Error('request_failed');
      return r.json();
    }).then(function(){
      testiForm.reset();
      testiStatusEl.textContent = 'Merci ! Votre avis a bien été envoyé et sera publié après vérification.';
      testiStatusEl.classList.add('show', 'ok');
    }).catch(function(){
      testiStatusEl.textContent = "L'envoi a échoué — vérifiez votre connexion et réessayez.";
      testiStatusEl.classList.add('show');
    }).finally(function(){
      submitBtn.disabled = false;
      submitBtn.textContent = originalLabel;
    });
  });
}

/* ---------- rendez-vous form ---------- */
function escapeHtml(str){
  return String(str).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}

function slotsForDay(day){
  if(day === 0) return null;
  if(day === 6) return ['9h – 10h','10h – 11h','11h – 12h','12h – 13h','13h – 14h'];
  return ['9h – 10h','10h – 11h','11h – 12h','12h – 13h','13h – 14h','14h – 15h','15h – 16h','16h – 17h','17h – 18h30'];
}

var rdvForm = document.getElementById('rdvForm');
if(rdvForm){
  var dateInput = document.getElementById('f-date');
  var creneauSelect = document.getElementById('f-creneau');
  var dateHint = document.getElementById('dateHint');
  var formStatusEl = document.getElementById('formStatus');

  var todayDate = new Date();
  dateInput.min = todayDate.getFullYear() + '-' + pad2(todayDate.getMonth() + 1) + '-' + pad2(todayDate.getDate());

  function fillSlotOptions(slots){
    creneauSelect.innerHTML = '';
    var ph = document.createElement('option');
    ph.value = ''; ph.disabled = true; ph.selected = true;
    ph.textContent = slots.length ? 'Choisir un créneau' : 'Plus aucun créneau disponible ce jour';
    creneauSelect.appendChild(ph);
    slots.forEach(function(s){
      var o = document.createElement('option');
      o.value = s; o.textContent = s;
      creneauSelect.appendChild(o);
    });
  }

  var waitOption = document.getElementById('waitOption');
  var waitCheck = rdvForm.elements.waitlist;
  var submitButton = rdvForm.querySelector('.form-submit');
  var normalLabel = submitButton.textContent;
  var daySlots = null;
  function showDay(){
    var queued = waitCheck.checked;
    document.getElementById('flexLabel').textContent = queued ? 'Même horaire possible les 6 jours suivants' : 'Je suis flexible sur la date';
    submitButton.textContent = queued ? 'Rejoindre la liste d’attente' : normalLabel;
    if(!daySlots) return;
    var list = queued ? daySlots.taken : daySlots.available;
    fillSlotOptions(list);
    if(queued && list.length === 1) creneauSelect.value = list[0];
    dateHint.textContent = daySlots.closed ? 'Atelier fermé à cette date.' : queued
      ? 'Choisissez l’horaire souhaité dans la liste des créneaux déjà pris.'
      : list.length ? 'Seuls les créneaux libres sont proposés.' : daySlots.taken.length
        ? 'Journée complète. Cochez la case pour rejoindre la liste d’attente.' : 'Aucun créneau restant. Choisissez un autre jour.';
    dateHint.classList.toggle('warn', !list.length);
  }
  waitCheck.addEventListener('change', function(){
    rdvForm.flexible.checked = false;
    showDay();
  });
  function refreshSlots(){
    daySlots = null;
    waitOption.hidden = true;
    if(waitCheck.checked) rdvForm.flexible.checked = false;
    waitCheck.checked = false;
    showDay();
    var val = dateInput.value;
    creneauSelect.innerHTML = '';

    if(!val){
      var ph0 = document.createElement('option');
      ph0.value = ''; ph0.disabled = true; ph0.selected = true;
      ph0.textContent = "Choisir une date d'abord";
      creneauSelect.appendChild(ph0);
      dateInput.setCustomValidity('');
      dateHint.textContent = 'Lun–ven 9h–18h30 · sam 9h–14h · fermé le dimanche.';
      dateHint.classList.remove('warn');
      return;
    }

    var d = new Date(val + 'T00:00:00');
    var day = d.getDay();
    var slots = slotsForDay(day);

    if(!slots){
      dateInput.setCustomValidity('Fermé le dimanche — merci de choisir un autre jour.');
      dateHint.textContent = 'Fermé le dimanche : choisissez un autre jour.';
      dateHint.classList.add('warn');
      var phClosed = document.createElement('option');
      phClosed.value = ''; phClosed.disabled = true; phClosed.selected = true;
      phClosed.textContent = 'Atelier fermé ce jour';
      creneauSelect.appendChild(phClosed);
      return;
    }

    dateInput.setCustomValidity('');
    dateHint.classList.remove('warn');
    dateHint.textContent = (day === 6 ? 'Samedi : atelier ouvert 9h – 14h.' : 'Jour ouvré : atelier ouvert 9h – 18h30.') + ' Vérification des créneaux disponibles…';

    var ph = document.createElement('option');
    ph.value = ''; ph.disabled = true; ph.selected = true;
    ph.textContent = 'Chargement des créneaux…';
    creneauSelect.appendChild(ph);

    fetch('/api/taken-slots?date=' + encodeURIComponent(val))
      .then(function(r){ if (!r.ok) throw new Error(); return r.json(); })
      .then(function(data){
        if(dateInput.value !== val) return;
        daySlots = data;
        waitOption.hidden = !data.taken.length;
        showDay();
      }).catch(function(){
        if(dateInput.value !== val) return;
        fillSlotOptions([]);
        dateHint.textContent = 'Créneaux indisponibles. Vérifiez la connexion et choisissez à nouveau la date.';
        dateHint.classList.add('warn');
      });
  }
  dateInput.addEventListener('change', refreshSlots);
  refreshSlots();

  rdvForm.addEventListener('submit', function(e){
    e.preventDefault();

    var services = Array.prototype.slice.call(rdvForm.querySelectorAll('input[name="service"]:checked'))
      .map(function(i){ return i.value; });

    if(services.length === 0){
      formStatusEl.textContent = "Merci de sélectionner au moins un type d'intervention.";
      formStatusEl.classList.add('show');
      document.getElementById('serviceChips').scrollIntoView({behavior:'smooth', block:'center'});
      return;
    }

    if(!rdvForm.checkValidity()){
      rdvForm.reportValidity();
      formStatusEl.textContent = "Merci de vérifier les champs marqués d'un astérisque.";
      formStatusEl.classList.add('show');
      return;
    }

    formStatusEl.classList.remove('show', 'ok');

    var nom = rdvForm.nom.value.trim();
    var tel = rdvForm.tel.value.trim();
    var email = rdvForm.email.value.trim();
    var marque = rdvForm.marque.value.trim();
    var modele = rdvForm.modele.value.trim();
    var annee = rdvForm.annee.value.trim();
    var km = rdvForm.km.value.trim();
    var immat = rdvForm.immat.value.trim();
    var message = rdvForm.message.value.trim();
    var pret = rdvForm.pret.checked;
    var dateVal = rdvForm.date.value;
    var creneau = rdvForm.creneau.value;
    var flexible = rdvForm.flexible.checked;
    var contactpref = rdvForm.querySelector('input[name="contactpref"]:checked').value;

    var submitBtn = rdvForm.querySelector('.form-submit');
    var waitlist = waitCheck.checked;
    submitBtn.disabled = true;
    submitBtn.textContent = 'Envoi en cours…';

    fetch('/api/appointments', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({nom, tel, email, marque, modele, annee, km, immat, services, message, pret, date: dateVal, creneau, flexible, contactpref, waitlist})
    }).then(function(r){
      if(r.status === 409) throw new Error('changed');
      if(!r.ok) throw new Error('request_failed');
      return r.json();
    }).then(function(){
      rdvForm.reset();
      computeAvailability();
      refreshSlots();
      formStatusEl.textContent = waitlist ? 'Vous êtes sur la liste d’attente. Aucun rendez-vous réservé. L’atelier vous contactera si une place se libère.' : 'Merci ! Votre demande a bien été envoyée à l\'atelier — nous revenons vers vous rapidement.';
      formStatusEl.classList.add('show', 'ok');
      formStatusEl.scrollIntoView({behavior:'smooth', block:'center'});
    }).catch(function(error){
      if(error.message === 'changed') refreshSlots();
      formStatusEl.textContent = error.message === 'changed' ? 'Les disponibilités ont changé. Vérifiez votre créneau avant de renvoyer la demande.' : "L'envoi a échoué — vérifiez votre connexion et réessayez, ou appelez directement l'atelier.";
      formStatusEl.classList.add('show');
    }).finally(function(){
      submitBtn.disabled = false;
      submitBtn.textContent = waitCheck.checked ? 'Rejoindre la liste d’attente' : normalLabel;
    });
  });
}
