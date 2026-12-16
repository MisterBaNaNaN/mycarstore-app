const db=require('./db');
const {validDate}=require('./calendar');
const kinds=['deposit','return','loan','order'];
function create(req,res) {
  const b=req.body || {};
  const id=Number(req.params.id);
  const c=db.prepare('SELECT nom,tel,email,adresse FROM clients WHERE id=?').get(id);
  if (!c) return res.sendStatus(404);
  const invalid=msg=>res.status(400).json({message:msg});
  if (!kinds.includes(b.kind) || !validDate(b.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(b.time))
    return invalid('Vérifiez la date et l’heure.');
  const fields={};
  for (const [k,size] of Object.entries({driver:90,vehicle:150,plate:22,km:8,fuel:30,keys:50,condition:800,
    notes:1400,reason:1500,loanVehicle:150,loanPlate:22,loanKm:8,returnDate:10,agent:90})) {
    if (b[k]!=null && (typeof b[k]!=='string' || b[k].length>size)) return invalid('Champ trop long ou invalide.');
    fields[k]=b[k]?.trim() || '';
  }
  if (!fields.vehicle || !/^\d{0,8}$/.test(fields.km) || !/^\d{0,8}$/.test(fields.loanKm)) return invalid('Vérifiez le véhicule et le kilométrage.');
  if (fields.returnDate && (!validDate(fields.returnDate) || fields.returnDate<b.date)) return invalid('La date de retour doit être au moins égale à la date du document.');
  if (b.kind==='loan' && (!fields.loanVehicle || !fields.loanPlate || !fields.returnDate)) return invalid('Complétez le véhicule prêté et la date de retour.');
  if (b.kind==='order' && !fields.reason) return invalid('Précisez les travaux demandés.');
  const snapshot={client:c,time:b.time,...fields};
  const inserted=db.prepare('INSERT INTO workshop_papers(client_id,kind,date,snapshot) VALUES(?,?,?,?)')
    .run(id,b.kind,b.date,JSON.stringify(snapshot));
  res.status(201).json({id:inserted.lastInsertRowid});
}
function install(router) {
  router.post('/clients/:id/papers',create);
  router.delete('/clients/:id/papers/:paper',(req,res)=>{
    const info=db.prepare('DELETE FROM workshop_papers WHERE client_id=? AND id=?').run(Number(req.params.id),Number(req.params.paper));
    if (!info.changes) return res.sendStatus(404);
    res.json({ok:true});
  });
}
function enrich(data) {
  const list=db.prepare('SELECT * FROM workshop_papers WHERE client_id=? ORDER BY date DESC,id DESC');
  for (const c of data.clients) c.papers=list.all(c.id).map(p=>({id:p.id,kind:p.kind,date:p.date,...JSON.parse(p.snapshot)}));
  return data;
}
module.exports={install,enrich};
