// Pure calculations, also exercised by node --test.
const WorkshopInsights = (() => {
  const key = text => String(text ?? '').toLowerCase().normalize('NFD')
    .replace(/\p{M}/gu,'').replace(/[^\p{L}\d]/gu,'');
  const sameVehicle = (a,v)=>!!key(v.immat) && key(a.immat)===key(v.immat);
  const number = x => /^\d{1,8}$/.test(String(x ?? '').trim()) ? Number(x) : null;

  function readings(c,v,appointments) {
    const points=[];
    function add(kind,id,date,km) {
      if (number(km)!==null && /^\d{4}-\d{2}-\d{2}$/.test(date)) points.push({kind,id,date,km:number(km)});
    }
    for (const r of v.readings || []) add('book',r.id,r.date,r.km);
    for (const [kind,list] of [['quote',c.quotes],['invoice',c.invoices]]) {
      for (const doc of list) if (doc.vehiculeId===v.id) add(kind,doc.id,doc.date,doc.vehiculeKm);
    }
    // A mileage supplied on booking is a declaration at that time, not an odometer reading on arrival.
    if (c.vehicules.filter(other=>sameVehicle(other,v)).length===1) {
      for (const a of appointments) {
        if (a.clientId===c.id && a.status==='confirme' && a.attendance!=='absent' && sameVehicle(a,v)) {
          const created=a.bookingDate || a.createdAt?.slice(0,10);
          add('appt',a.id,created && created<a.date ? created : a.date,a.km);
        }
      }
    }
    return points.sort((a,b)=>a.date.localeCompare(b.date) || a.km-b.km);
  }

  function conflicts(points,current,today) {
    // A date has no reliable ordering within a day. Compare against previous days only.
    const problems=[];
    let high;
    for (const p of points) {
      if (p.date>today) break;
      if (high && high.date<p.date && p.km<high.km) problems.push([high,p]);
      if (!high || p.km>high.km) high=p;
    }
    if (high && number(current)!==null && number(current)<high.km) {
      problems.push([high,{kind:'vehicle',km:number(current)}]);
    }
    return problems;
  }

  function checkInput(points,vehicleKm,today,{km,date,kind,id}) {
    const value=number(km);
    if (value===null || !date) return null;
    const history=points.filter(p=>!(p.kind===kind && p.id===id) && p.date<=today);
    const previous=history.filter(p=>kind==='vehicle' || p.date<date).sort((a,b)=>b.km-a.km)[0];
    if (previous && previous.km>value) return previous;
    if (kind==='vehicle') return number(vehicleKm)!==null && value<number(vehicleKm)
      ? {kind:'vehicle',km:number(vehicleKm)} : null;
    const next=history.find(p=>p.date>date && p.km<value);
    if (next) return next;
    if (date===today && number(vehicleKm)!==null && value<number(vehicleKm)) return {kind:'vehicle',km:number(vehicleKm)};
    return null;
  }

  function suggestions(data,c,v,editingId) {
    const result = new Map();
    function add(item,source) {
      const k=key(item.label);
      if (!k) return;
      const prev=result.get(k);
      const priced=Number.isFinite(item.price);
      if (prev && (prev.price!=='' || !priced)) return;
      result.set(k,{label:prev?.label || item.label,qty:item.qty || 1,price:priced ? item.price : '',
        source:prev ? prev.source+' · tarif '+source : source});
    }
    const appts=data.appointments.filter(a=>a.clientId===c.id && a.status!=='annule' && a.attendance!=='absent' &&
      (!v || sameVehicle(a,v) || (!key(a.immat) && c.vehicules.length===1)))
      .sort((a,b)=>b.date.localeCompare(a.date));
    const next=appts.filter(a=>a.date>=data.today).pop() || appts[0];
    if (next) next.services.forEach(label=>add({label},'RDV du '+next.date.split('-').reverse().join('/')));
    const invoices=c.invoices.filter(d=>!v || d.vehiculeId===v.id);
    for (const q of c.quotes) {
      if (q.id===editingId || (v && q.vehiculeId!==v.id)) continue;
      for (const item of q.items) {
        const done=invoices.some(i=>i.vehiculeId===q.vehiculeId && i.date>=q.date &&
          i.items.some(it=>!it.deferred && key(it.label)===key(item.label)));
        if (item.deferred && !done) add(item,'Reporté · devis n° '+q.id);
      }
    }
    for (const t of data.docTemplates) for (const item of t.items) add(item,'Modèle · '+t.nom);
    for (const i of invoices) for (const item of i.items) if (!item.deferred) add(item,'Facture n° '+i.id);
    for (const label of ['Main-d’œuvre','Diagnostic','Vidange','Filtre à huile','Filtre à air','Montage et équilibrage','Fournitures']) {
      add({label},'À chiffrer');
    }
    return [...result.values()];
  }

  function absences(appointments) {
    const groups=new Map();
    for (const a of appointments) {
      if (a.status!=='confirme' || a.attendance!=='absent') continue;
      const tel=a.tel.replace(/\D/g,'').replace(/^(?:00)?33(?=\d{9}$)/,'0');
      const id=a.clientId ? 'client'+a.clientId : tel.length>=8 ? 'tel'+tel : 'appt'+a.id;
      if (!groups.has(id)) groups.set(id,[]);
      groups.get(id).push(a);
    }
    return [...groups.values()].map(g=>g.sort((a,b)=>b.date.localeCompare(a.date))).sort((a,b)=>b.length-a.length);
  }

  return {key,readings,conflicts,checkInput,suggestions,absences};
})();
if (typeof module!=='undefined') module.exports=WorkshopInsights;
