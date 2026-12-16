const db = require('./db');

const rights = ['agenda','clients','billing','reports','reviews','settings','remove','merge','portal'];
const dependencies = {billing:['clients'], reports:['billing','agenda'], merge:['agenda','billing','clients'], portal:['agenda','billing','clients']};
const initial = ['agenda','clients'];

function valid(list) {
  return Array.isArray(list) && list.every(k => rights.includes(k) &&
    (dependencies[k] || []).every(item => list.includes(item)));
}

function accessFor(user) {
  const owner = db.prepare('SELECT MIN(id) AS id FROM admin_users').get().id === user.id;
  if (owner) return {owner, permissions:rights};
  // Keep the existing operational access of pre-migration accounts.
  if (user.permissions === null) return {owner, permissions:rights.filter(k=>!['merge','portal'].includes(k))};
  try {
    const permissions = JSON.parse(user.permissions);
    if (valid(permissions)) return {owner, permissions};
  } catch {}
  return {owner, permissions:[]};
}

function users() {
  return db.prepare('SELECT id,username,created_at,permissions FROM admin_users ORDER BY id').all()
    .map(u => ({id:u.id,username:u.username,createdAt:u.created_at,...accessFor(u)}));
}

// Only listed API paths are available to employees. Always check the current DB grants.
const rules = [
  [/^\/(state|change-password)$/, []],
  [/^\/reports$/, ['reports']],
  [/^\/(catalog(\/\d+)?|quotes\/\d+\/invoice|clients\/\d+\/(sponsor|reward))$/, ['billing']],
  [/^\/clients\/\d+\/(drivers|papers)(\/\d+)?$/, ['clients']],
  [/^\/referral-program$/, ['settings']],
  [/^\/(tasks\/appointment\/\d+|appointments\/\d+\/parts(\/\d+)?)$/, ['agenda']],
  [/^\/tasks\/quote\/\d+$/, ['billing']],
  [/^\/(status|overload-threshold|fidelity)$/, ['settings']],
  [/^\/website(\/preview)?$/, ['settings']],
  [/^\/testimonials(\/\d+)?$/, ['reviews']],
  [/^\/appointments\/\d+\/(convert-to-client|link)$/, ['agenda','clients']],
  [/^\/(appointments(\/\d+(\/(details|attendance|move|slots))?)?|waitlist\/\d+(\/book)?)$/, ['agenda']],
  [/^\/clients\/\d+\/portal$/, ['portal']],
  [/^\/(templates(\/\d+)?|(invoices|quotes)\/\d+|clients\/\d+\/(invoices|quotes))$/, ['billing']],
  [/^\/clients\/\d+\/merge$/, ['merge']],
  [/^\/(clients(\/\d+(\/(notes|vehicules))?)?|vehicules\/\d+(\/booklet(\/(link|entries(\/\d+)?))?)?)$/, ['clients']]
];
function authorize(req,res,next) {
  req.access = accessFor(db.prepare('SELECT id,permissions FROM admin_users WHERE id=?').get(req.user.id));
  if (req.access.owner) return next();
  const path = req.path.replace(/\/$/,'');
  const rule = rules.find(([pattern])=>pattern.test(path));
  const has = key=>req.access.permissions.includes(key);
  const deleting = req.method === 'DELETE' && !path.endsWith('/booklet/link');
  const cascade = deleting && /^\/(clients|vehicules)\/\d+$/.test(path);
  if (!rule || !rule[1].every(has) || (deleting && !has('remove')) ||
      (cascade && (!has('billing') || !has('agenda')))) {
    return res.status(403).json({error:'forbidden'});
  }
  next();
}

function update(req,res) {
  const id = Number(req.params.id);
  const list = req.body?.permissions;
  if (id === req.user.id || !valid(list)) return res.status(400).json({error:'invalid_permissions'});
  const info = db.prepare('UPDATE admin_users SET permissions=? WHERE id=?').run(JSON.stringify([...new Set(list)]),id);
  if (!info.changes) return res.status(404).json({error:'not_found'});
  res.json({ok:true});
}

module.exports = {authorize,update,users,valid,initial,dependencies};
