// Shared by the server, quote editor and invoice editor.
const Pricing=(()=>{
  function key(text) {
    return String(text??'').toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replaceAll('œ','oe')
      .split(/[^a-z0-9]+/).filter(w=>w && !['de','des','le','la','du','d','l','a'].includes(w))
      .map(w=>w.length>4?w.replace(/s$/,''):w).join(' ');
  }
  const numeric=value=>(typeof value==='number' || typeof value==='string' && value.trim()!=='') && Number.isFinite(Number(value));
  function inspect(items,history=[]) {
    const errors=[],warnings=[],seen=new Map();
    if (!Array.isArray(items) || !items.length) return {errors:['Ajoutez une ligne.'],warnings};
    items.forEach((item,index)=>{
      const prefix='Ligne '+(index+1)+' · ';
      const name=typeof item?.label==='string'?item.label.trim():'';
      const k=key(name) || name.toLowerCase();
      if (!name) errors.push(prefix+'désignation manquante.');
      if (!numeric(item?.qty) || Number(item.qty)<=0) errors.push(prefix+'quantité positive requise.');
      if (!numeric(item?.price) || Number(item.price)<0) errors.push(prefix+'prix manquant ou incorrect.');
      if (errors.length && (!name || !item)) return;
      if (seen.has(k)) warnings.push(prefix+'doublon possible avec la ligne '+seen.get(k)+' ('+name+').');
      else seen.set(k,index+1);
      const q=Number(item.qty),p=Number(item.price);
      if (!Number.isFinite(q*p)) errors.push(prefix+'montant incorrect.');
      if (p===0 && numeric(item.price)) warnings.push(prefix+'prix nul pour '+name+'.');
      const sample=typeof history==='function'?history(k):history.filter(h=>h.key===k);
      const usual=sample.filter(h=>h.qty>0).slice(0,15).map(h=>h.qty).sort((a,b)=>a-b);
      const median=usual[Math.floor(usual.length/2)];
      if (q>20 || (usual.length>=3 && q>=median*5)) warnings.push(prefix+'quantité inhabituelle ('+q+')'+
        (usual.length>=3?' · médiane récente '+median:'')+'.');
    });
    return {errors,warnings};
  }
  function history(clients,excludeInvoice) {
    const rows=[];
    for (const c of clients) for (const inv of c.invoices) {
      if (excludeInvoice===inv.id) continue;
      for (const item of inv.items) {
        if (!item?.deferred && numeric(item.price) && item.price>0 && key(item.label))
          rows.push({label:item.label,key:key(item.label),price:Number(item.price),qty:Number(item.qty),date:inv.date,id:inv.id});
      }
    }
    return rows.sort((a,b)=>b.date.localeCompare(a.date)||b.id-a.id);
  }
  function suggest(text,history,catalog) {
    const term=key(text);
    if (!term) return [];
    const words=term.split(' ');
    const ranked=new Map();
    function rank(item,k,bonus) {
      if (!k) return;
      const tokens=k.split(' ');
      const hits=words.filter(w=>tokens.includes(w)).length;
      const sim=hits/Math.max(words.length,tokens.length);
      const score=k===term ? 100 : term.length>=3 && k.startsWith(term) ? 80 :
        term.length>=3 && k.includes(term) ? 70 : hits>=2 && sim>=.5 ? 60*sim : 0;
      if (!score) return;
      const id=k+'|'+item.price;
      if (!ranked.has(id)) ranked.set(id,{...item,score:score+bonus});
    }
    for (const x of catalog) rank({...x,catalog:true},key(x.label+' '+x.reference),4);
    for (const x of history) rank(x,x.key,0);
    return [...ranked.values()].sort((a,b)=>b.score-a.score).slice(0,3);
  }
  return {inspect,history,suggest,key,numeric};
})();
if (typeof module!=='undefined') module.exports=Pricing;
