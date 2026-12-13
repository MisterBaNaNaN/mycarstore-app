(function(){
  if('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(()=>{});
  }
  let promptEvent;
  window.addEventListener('beforeinstallprompt', e=>{
    e.preventDefault();
    promptEvent=e;
  });
  const installed=()=>document.documentElement.classList.add('app-installed');
  if (navigator.standalone || matchMedia('(display-mode: standalone)').matches) installed();
  window.addEventListener('appinstalled',installed);
  document.addEventListener('click',async e=>{
    if(!e.target.closest('[data-install]')) return;
    if(promptEvent) {
      const current=promptEvent;
      promptEvent=null;
      try { await current.prompt(); return; } catch {}
    }
    const dialog=document.createElement('dialog');
    dialog.className='install-dialog';
    dialog.innerHTML='<img src="/icon-192.png" alt="" width="58" height="58"><h3>Installer MyCarStore'+
      (location.pathname.startsWith('/admin')?' Atelier':'')+'</h3>'+
      '<p><strong>iPhone ou iPad</strong><br>Dans Safari, touchez Partager, puis « Sur l’écran d’accueil ». Activez « Ouvrir comme app » si proposé.</p>'+
      '<p><strong>Android</strong><br>Dans Chrome, ouvrez le menu ⋮ puis « Ajouter à l’écran d’accueil » ou « Installer l’application ».</p>'+
      '<p><strong>Ordinateur</strong><br>Dans Chrome ou Edge, utilisez l’icône d’installation dans la barre d’adresse ou le menu du navigateur. Sur Mac, Safari propose aussi Fichier → Ajouter au Dock.</p>'+
      '<p class="hint">Une connexion Internet est nécessaire pour les données du garage.</p>'+
      '<form method="dialog"><button class="btn btn-fill">Fermer</button></form>';
    dialog.onclose=()=>dialog.remove();
    document.body.appendChild(dialog);
    dialog.showModal();
  });
})();
