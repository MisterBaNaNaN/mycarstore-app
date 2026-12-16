// The first page load, private preview and live status updates share the same markup.
function renderPromotions(root,offers) {
  const doc=root.ownerDocument;
  function add(parent,tag,text) {
    const node=doc.createElement(tag);
    if (text) node.textContent=text;
    parent.appendChild(node);
    return node;
  }
  root.replaceChildren();
  const links={rdv:['Prendre rendez-vous','#rdv'],services:['Nos prestations','#services'],contact:['Nous contacter','#contact']};
  for (const offer of offers) {
    const section=add(root,'div');
    section.className='promo-band'+(offer.tone==='dark'?' promo-dark':'');
    const wrap=add(section,'div');
    wrap.className='wrap';
    const limit=add(wrap,'time','Jusqu’au '+new Date(offer.end+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long',year:'numeric'}));
    limit.setAttribute('datetime',offer.end);
    const copy=add(wrap,'div');
    add(copy,'strong',offer.title);
    if (offer.description) add(copy,'p',offer.description);
    if (Object.hasOwn(links,offer.action)) {
      const [text,href]=links[offer.action];
      add(wrap,'a',text+' →').setAttribute('href',href);
    }
  }
  root.hidden=!offers.length;
}
if (typeof module!=='undefined') module.exports={renderPromotions};
