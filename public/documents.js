function fmtFr(dateStr){
  if(!dateStr) return '—';
  return new Date(dateStr + 'T00:00:00').toLocaleDateString('fr-FR', {day:'numeric', month:'long', year:'numeric'});
}
function eur(n){
  return (Math.round((n || 0) * 100) / 100).toLocaleString('fr-FR', {minimumFractionDigits:2, maximumFractionDigits:2}) + ' €';
}
function escapeHtml(str){
  return String(str == null ? '' : str).replace(/[&<>"']/g, function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
  });
}
function docSubtotal(entry){
  return (entry.items || []).reduce(function(s, it){ return s + (it.qty || 0) * (it.price || 0); }, 0);
}
function docDiscountAmount(entry){
  var subtotal = docSubtotal(entry);
  if(entry.discountType === 'percent') return subtotal * ((entry.discountValue || 0) / 100);
  if(entry.discountType === 'fixed') return Math.min(subtotal, entry.discountValue || 0);
  return 0;
}
function docTotal(entry){
  return Math.max(0, docSubtotal(entry) - docDiscountAmount(entry));
}
function invoiceDeadline(entry, internal=false) {
  if (!entry.dueDate) {
    if (!internal || entry.statut==='payée') return '';
    return 'Sans échéance'+(entry.ageDays==null?'':' · émise il y a '+entry.ageDays+' j');
  }
  const days=entry.overdueDays;
  return 'Échéance le '+fmtFr(entry.dueDate)+(days?' · '+days+' jour'+(days>1?'s':'')+' de retard':'');
}
function discountLabel(entry){
  if(entry.discountType === 'percent') return '-' + entry.discountValue + '%';
  if(entry.discountType === 'fixed') return '-' + eur(entry.discountValue);
  return '';
}

function printWorkshopDocument(c, entry, kind, onError){
  var veh = entry.vehiculeId ? c.vehicules.find(function(v){ return v.id === entry.vehiculeId; }) : null;
  if(veh) veh = Object.assign({}, veh, {km:entry.vehiculeKm});
  var subtotal = docSubtotal(entry);
  var total = docTotal(entry);
  var hasDiscount = entry.discountType && docDiscountAmount(entry) > 0;
  var docNumber = (kind === 'quote' ? 'DEVIS-' : 'FACT-') + entry.id;
  var docTitle = kind === 'quote' ? 'Devis' : 'Facture';

  var rowsHtml = entry.items.map(function(it){
    return '<tr><td>' + escapeHtml(it.label) + '</td><td class="num">' + escapeHtml(it.qty) + '</td><td class="num">' + eur(it.price) + '</td><td class="num">' + eur(it.qty * it.price) + '</td></tr>';
  }).join('');

  var html = '<!doctype html><html lang="fr"><head><meta charset="UTF-8"><title>' + docTitle + ' ' + docNumber + '</title>' +
    '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Oswald:wght@600;700&family=Manrope:wght@400;500;700&family=Space+Mono:wght@400;700&display=swap">' +
    '<style>' +
      '*{box-sizing:border-box;} body{font-family:Manrope,system-ui,sans-serif; color:#111; margin:0; padding:48px; background:#fff;}' +
      '.head{display:flex; justify-content:space-between; align-items:flex-start; border-bottom:3px solid #111; padding-bottom:20px; margin-bottom:28px;}' +
      '.brand{font-family:Oswald,sans-serif; font-weight:700; font-size:1.6rem; text-transform:uppercase; letter-spacing:0.02em;}' +
      '.brand .m{color:#8a9a00;}' +
      '.brand-meta{font-family:"Space Mono",monospace; font-size:0.75rem; color:#444; margin-top:8px; line-height:1.6;}' +
      '.doc-title{text-align:right;}' +
      '.doc-title h1{font-family:Oswald,sans-serif; font-size:1.8rem; text-transform:uppercase; margin:0;}' +
      '.doc-title .num{font-family:"Space Mono",monospace; font-size:0.85rem; color:#444; margin-top:6px;}' +
      '.parties{display:flex; justify-content:space-between; margin-bottom:32px; gap:24px;}' +
      '.party h3{font-family:"Space Mono",monospace; font-size:0.7rem; text-transform:uppercase; letter-spacing:0.08em; color:#888; margin:0 0 8px;}' +
      '.party p{margin:0; line-height:1.6; font-size:0.92rem;}' +
      'table{width:100%; border-collapse:collapse; margin-bottom:24px;}' +
      'th{font-family:"Space Mono",monospace; font-size:0.68rem; text-transform:uppercase; letter-spacing:0.06em; color:#888; text-align:left; padding:10px 8px; border-bottom:2px solid #111;}' +
      'td{padding:12px 8px; border-bottom:1px solid #ddd; font-size:0.92rem;}' +
      '.num{text-align:right; font-family:"Space Mono",monospace;}' +
      '.totals{margin-left:auto; width:280px;}' +
      '.totals .row{display:flex; justify-content:space-between; padding:8px 0; font-family:"Space Mono",monospace; font-size:0.9rem;}' +
      '.totals .grand{border-top:2px solid #111; margin-top:6px; padding-top:12px; font-weight:700; font-size:1.1rem;}' +
      '.footer{margin-top:48px; padding-top:16px; border-top:1px solid #ddd; font-size:0.72rem; color:#888; font-family:"Space Mono",monospace; line-height:1.6;}' +
      '.printbar{margin-bottom:24px;}' +
      '.printbar button{font-family:"Space Mono",monospace; font-size:0.8rem; text-transform:uppercase; letter-spacing:0.06em; padding:10px 18px; background:#dcfa00; border:1px solid #111; border-radius:2px; cursor:pointer;}' +
      '@media print{ .printbar{display:none;} body{padding:0;} }' +
    '</style></head><body>' +
      '<div class="printbar"><button type="button" id="printBtn">Imprimer / Enregistrer en PDF</button></div>' +
      '<div class="head">' +
        '<div class="brand"><span class="m">MY</span>CARSTORE' +
          '<div class="brand-meta">434 rue de la Basinière, ZAC des Tourelles<br>90120 Morvillars<br>03 65 67 69 62 — contact@mycarstore.fr<br>SIRET 944 840 842 00016</div>' +
        '</div>' +
        '<div class="doc-title"><h1>' + docTitle + '</h1><div class="num">N° ' + docNumber + '<br>' + fmtFr(entry.date) + (kind==='invoice' && entry.dueDate ? '<br>Échéance le '+fmtFr(entry.dueDate) : '') + '</div></div>' +
      '</div>' +
      '<div class="parties">' +
        '<div class="party"><h3>Client</h3><p>' + escapeHtml(c.nom) + (c.adresse ? '<br>' + escapeHtml(c.adresse) : '') + (c.tel ? '<br>' + escapeHtml(c.tel) : '') + (c.email ? '<br>' + escapeHtml(c.email) : '') + '</p></div>' +
        (veh ? '<div class="party"><h3>Véhicule</h3><p>' + escapeHtml([veh.marque, veh.modele].filter(Boolean).join(' ')) + (veh.immat ? '<br>Immat. ' + escapeHtml(veh.immat) : '') + (veh.annee ? '<br>Année ' + escapeHtml(veh.annee) : '') + (veh.km ? '<br>Kilométrage : ' + escapeHtml(veh.km) + ' km' : '') + '</p></div>' : '') +
      '</div>' +
      '<table><thead><tr><th>Désignation</th><th class="num">Qté</th><th class="num">Prix unitaire</th><th class="num">Total</th></tr></thead><tbody>' + rowsHtml + '</tbody></table>' +
      '<div class="totals">' +
        (hasDiscount
          ? '<div class="row"><span>Sous-total</span><span>' + eur(subtotal) + '</span></div>' +
            '<div class="row"><span>Remise (' + escapeHtml(discountLabel(entry)) + ')</span><span>-' + eur(docDiscountAmount(entry)) + '</span></div>'
          : '') +
        '<div class="row grand"><span>Total ' + (kind === 'quote' ? 'devis' : 'TTC') + '</span><span>' + eur(total) + '</span></div>' +
      '</div>' +
      '<div class="footer">MyCarStore — SAS MYCARSTORE SERVICES — SIRET 944 840 842 00016<br>' +
        (kind === 'quote' ? 'Devis valable 30 jours à compter de sa date d\'émission. Sans engagement.' : 'Facture émise par SAS MYCARSTORE SERVICES.') +
      '</div>' +
    '</body></html>';

  var win = window.open('', '_blank');
  if(!win){
    onError('Autorisez les fenêtres pop-up pour générer le PDF.', 'warn');
    return;
  }
  win.opener = null;
  win.document.open();
  win.document.write(html);
  win.document.close();
  var printBtn = win.document.getElementById('printBtn');
  if(printBtn){ printBtn.addEventListener('click', function(){ win.print(); }); }
}
