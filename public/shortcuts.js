// Public shortcuts are separate from the permission-controlled workshop actions.
(() => {
  const button=document.createElement('button');
  button.className='visitor-button';
  button.type='button';
  button.setAttribute('aria-label','Actions rapides');
  button.setAttribute('aria-haspopup','dialog');
  button.textContent='+';
  const dialog=document.createElement('dialog');
  dialog.className='visitor-dialog';
  dialog.setAttribute('aria-labelledby','visitorTitle');
  dialog.innerHTML=`<div><h2 id="visitorTitle">Actions rapides</h2>
    <button class="btn btn-line btn-sm" type="button">Fermer</button></div>
    <a href="/#rdv">Prendre rendez-vous <span>→</span></a>
    <a href="tel:0365676962">Appeler le garage <span>↗</span></a>
    <a href="/#horaires">Horaires et accès <span>→</span></a>
    ${location.pathname.startsWith('/client')?'<a href="/">Retour au site <span>→</span></a>':'<a href="/client">Mon espace client <span>→</span></a>'}`;
  document.body.append(button,dialog);
  const dock=document.querySelector('.mobilebar');
  if (dock) {
    const mobile=matchMedia('(max-width:760px)');
    const place=()=> (mobile.matches ? dock : document.body).append(button);
    mobile.addEventListener('change',place);
    place();
  }
  button.onclick=()=>dialog.showModal();
  dialog.onclick=e=>{if(e.target.closest('button,a') || e.target===dialog) dialog.close();};
})();
