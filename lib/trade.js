const db=require('./db');
const {iso}=require('./calendar');
const {deadline}=require('./billing');
const {parseJsonSafe}=require('./state');
const Pricing=require('../public/pricing');

function catalog() {
  return db.prepare('SELECT * FROM catalog ORDER BY label COLLATE NOCASE,id').all();
}
function saveItem(req,res) {
  const b=req.body || {};
  const clean=x=>typeof x==='string'?x.trim():'';
  const label=clean(b.label), reference=clean(b.reference), supplier=clean(b.supplier);
  const price=Number(b.price);
  if (!['part','service'].includes(b.kind) || !label || label.length>140 || reference.length>80 ||
      supplier.length>110 || !Pricing.numeric(b.price) || price<0 || price>99999999 || Number(price.toFixed(2))!==price)
    return res.status(400).json({error:'invalid_entry'});
  const id=Number(req.params.id || 0);
  const conflict=catalog().some(x=>x.id!==id && (reference?x.reference.toLowerCase()===reference.toLowerCase() &&
    x.supplier.toLowerCase()===supplier.toLowerCase():!x.reference && x.kind===b.kind && x.label.toLowerCase()===label.toLowerCase() && x.supplier.toLowerCase()===supplier.toLowerCase()));
  if (conflict) return res.status(409).json({error:'duplicate_entry'});
  const values=[b.kind,label,reference,supplier,price];
  if (req.method==='POST') {
    const made=db.prepare('INSERT INTO catalog(kind,label,reference,supplier,price) VALUES(?,?,?,?,?)').run(...values);
    return res.status(201).json({id:made.lastInsertRowid});
  }
  const info=db.prepare('UPDATE catalog SET kind=?,label=?,reference=?,supplier=?,price=?,revision=revision+1 WHERE id=? AND revision=?')
    .run(...values,id,Number(b.revision));
  if (!info.changes) return res.status(409).json({error:'changed'});
  res.json({id});
}
function removeItem(req,res) {
  const deleted=db.prepare('DELETE FROM catalog WHERE id=? AND revision=?').run(Number(req.params.id),Number(req.body?.revision));
  if (!deleted.changes) return res.status(409).json({error:'changed'});
  res.json({ok:true});
}
function validLines(list,res) {
  const {errors}=Pricing.inspect(list);
  if (!errors.length) return true;
  res.status(400).json({error:'invalid_lines',message:errors[0]});
  return false;
}
function convert(req,res) {
  const id=Number(req.params.id);
  db.exec('BEGIN IMMEDIATE');
  const stop=(code,error,message)=>{
    db.exec('ROLLBACK');
    return res.status(code).json({error,message});
  };
  try {
    const q=db.prepare('SELECT * FROM quotes WHERE id=?').get(id);
    if (!q) return stop(404,'unknown','Devis introuvable.');
    const previous=db.prepare('SELECT id FROM invoices WHERE source_quote_id=?').get(id);
    if (previous) {
      db.exec('COMMIT');
      return res.json({id:previous.id,clientId:q.client_id,existing:true});
    }
    if (!['accepté','envoyé'].includes(q.statut)) return stop(409,'rejected','Ce devis est refusé.');
    const expected=req.body?.expected;
    if (expected && (expected.statut!==q.statut || expected.clientId!==q.client_id || expected.items!==JSON.stringify(parseJsonSafe(q.items,[])) ||
        expected.discountType!==q.discount_type || expected.discountValue!==q.discount_value ||
        expected.vehicle!==q.vehicule_id || expected.km!==q.vehicule_km || expected.date!==q.date))
      return stop(409,'changed','Le devis a changé. Vérifiez la dernière version.');
    if (q.statut==='envoyé' && req.body?.accept!==true) return stop(409,'pending','Confirmez l’acceptation du devis.');
    const items=parseJsonSafe(q.items,[]).filter(i=>!i.deferred);
    if (!items.length) return stop(400,'empty','Toutes les interventions sont reportées.');
    const validation=Pricing.inspect(items);
    if (validation.errors.length) return stop(400,'invalid_lines',validation.errors[0]);
    const date=iso(new Date());
    const created=db.prepare(`INSERT INTO invoices(client_id,vehicule_id,vehicule_km,date,due_date,statut,items,discount_type,discount_value,source_quote_id)
      VALUES(?,?,?,?,?,'impayée',?,?,?,?)`)
      .run(q.client_id,q.vehicule_id,q.vehicule_km,date,deadline(date),JSON.stringify(items),q.discount_type,q.discount_value,id);
    db.prepare("UPDATE quotes SET statut='accepté' WHERE id=?").run(id);
    db.exec('COMMIT');
    res.status(201).json({id:created.lastInsertRowid,clientId:q.client_id});
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
function install(router) {
  router.post('/catalog',saveItem);
  router.patch('/catalog/:id',saveItem);
  router.delete('/catalog/:id',removeItem);
  router.post('/quotes/:id/invoice',convert);
}
module.exports={install,validLines,catalog};
