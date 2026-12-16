const crypto = require('node:crypto');
const express = require('express');
const db = require('./db');
const state = require('./state');
const auth = require('./auth');
const household = require('./household');
const {iso} = require('./schedule');
const router = express.Router();
const digest = value=>crypto.createHash('sha256').update(value).digest('hex');
const randomToken = ()=>crypto.randomBytes(32).toString('hex');
const day = 86400000;
const cookie = 'mcs_client';
const options = {path:'/api/client',httpOnly:true,sameSite:'strict',secure:process.env.NODE_ENV==='production'};
const validToken = value=>typeof value==='string' && /^[a-f0-9]{64}$/.test(value);
const validPassword = value=>typeof value==='string' && value.trim().length>=10 && value.length<=128;

// Called only through the authenticated admin router with the portal permission.
function manage(req,res) {
  const id=Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM clients WHERE id=?').get(id)) return res.sendStatus(404);
  const account=db.prepare('SELECT login,invite_expires,password_hash FROM portal_accounts WHERE client_id=?').get(id);
  if (req.method==='GET') {
    return res.json({login:account?.login,active:!!account?.password_hash,expires:account?.invite_expires || null});
  }
  if (req.body?.action==='revoke') {
    db.prepare('DELETE FROM portal_accounts WHERE client_id=?').run(id);
    return res.json({ok:true});
  }
  if (req.body?.action!=='invite') return res.sendStatus(400);
  let login=account?.login;
  if (!login) {
    do { login='MCS-'+crypto.randomBytes(5).toString('hex').toUpperCase(); }
    while (db.prepare('SELECT 1 FROM portal_accounts WHERE login=?').get(login));
  }
  const token=randomToken(), expires=Date.now()+day;
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM portal_sessions WHERE client_id=?').run(id);
    db.prepare(`INSERT INTO portal_accounts(client_id,login,invite_digest,invite_expires) VALUES(?,?,?,?)
      ON CONFLICT(client_id) DO UPDATE SET invite_digest=excluded.invite_digest,
        invite_expires=excluded.invite_expires,password_hash=NULL,password_salt=NULL`)
      .run(id,login,digest(token),expires);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  res.json({token,login,expires});
}

function session(req) {
  const token=auth.parseCookies(req.headers.cookie)[cookie];
  return validToken(token) ? digest(token) : '';
}

function signIn(res,account) {
  const token=randomToken();
  db.prepare('DELETE FROM portal_sessions WHERE expires<=?').run(Date.now());
  db.prepare('INSERT INTO portal_sessions(digest,client_id,expires) VALUES (?,?,?)')
    .run(digest(token),account.client_id,Date.now()+14*day);
  res.cookie(cookie,token,{...options,maxAge:14*day}).json({login:account.login});
}

const attempts = new Map();
function limit(req,res,next) {
  const now=Date.now();
  for (const [k,v] of attempts) if (v.until<=now) attempts.delete(k);
  const key=req.ips.at(-1) || req.socket.remoteAddress;
  const entry=attempts.get(key) || {until:now+5*60000,count:0};
  if (entry.count>=15) return res.status(429).json({error:'slow_down'});
  entry.count++;
  attempts.set(key,entry);
  res.once('finish',()=>{ if (res.statusCode===200) entry.count--; });
  next();
}
router.use((req,res,next)=>{
  if (req.method==='POST' && !req.is('application/json')) return res.sendStatus(415);
  next();
});
router.post('/activate',limit,(req,res)=>{
  const {token,password}=req.body || {};
  if (!validToken(token) || !validPassword(password)) return res.sendStatus(400);
  const key=digest(token);
  const account=db.prepare('SELECT client_id,login FROM portal_accounts WHERE invite_digest=? AND invite_expires>?').get(key,Date.now());
  if (!account) return res.sendStatus(410);
  const {hash,salt}=auth.hashPassword(password);
  const result=db.prepare('UPDATE portal_accounts SET invite_digest=NULL, invite_expires=NULL,password_hash=?,password_salt=? WHERE invite_digest=? AND invite_expires>?')
    .run(hash,salt,key,Date.now());
  if (!result.changes) return res.sendStatus(410);
  signIn(res,account);
});
router.post('/login',limit,(req,res)=>{
  const {login,password}=req.body || {};
  if (typeof login!=='string' || !validPassword(password)) return res.sendStatus(401);
  const account=db.prepare('SELECT * FROM portal_accounts WHERE login=? AND password_hash IS NOT NULL').get(login.trim().toUpperCase());
  const ok=auth.verifyPassword(password,account?.password_salt || 'unknown',account?.password_hash || '0'.repeat(128));
  if (!account || !ok) return res.sendStatus(401);
  signIn(res,account);
});
router.post('/logout',(req,res)=>{
  db.prepare('DELETE FROM portal_sessions WHERE digest=?').run(session(req));
  res.clearCookie(cookie,options).json({ok:true});
});

// All family and referral changes use only the authenticated account.
router.use((req,res,next)=>{
  const c=db.prepare(`SELECT c.id,c.nom,c.email,c.tel,c.adresse,p.login FROM portal_sessions s
    JOIN portal_accounts p ON p.client_id=s.client_id JOIN clients c ON c.id=p.client_id
    WHERE s.digest=? AND s.expires>?`).get(session(req),Date.now());
  if (!c) return res.sendStatus(401);
  req.account=c;
  next();
});
router.post('/drivers',(req,res)=>household.changeDriver(req.account.id,req.body,res,req.body?.remove===true));
router.post('/sponsor',limit,(req,res)=>household.link(req.account.id,req.body?.code,res));
router.get('/me',(req,res)=>{
  const c=req.account;
  const documents=table=>db.prepare('SELECT * FROM '+table+' WHERE client_id=? ORDER BY date DESC,id DESC').all(c.id).map(state.rowToDoc);
  const vehicules=db.prepare('SELECT id,marque,modele,annee,immat FROM vehicules WHERE client_id=?').all(c.id);
  const appointments=db.prepare(`SELECT date,creneau,status,services,marque,modele,immat,tel,email,client_verified
    FROM appointments WHERE client_id=? ORDER BY date DESC,creneau`).all(c.id)
    // Legacy automatic matches on name alone aren't proof of identity.
    .filter(a=>a.client_verified || state.matchingContact(a,c))
    .map(a=>({date:a.date,creneau:a.creneau,status:a.status,services:state.parseJsonSafe(a.services,[]),
      marque:a.marque,modele:a.modele,immat:a.immat}));
  const invoices=documents('invoices');
  const points=invoices.filter(i=>i.statut==='payée').length;
  res.json({login:c.login,nom:c.nom,adresse:c.adresse,tel:c.tel,email:c.email,vehicules,appointments,
    drivers:household.drivers(c.id),referral:household.referral(c.id,household.program()),
    invoices,quotes:documents('quotes'),fidelity:{...state.getFidelitySettings(),points},today:iso(new Date())});
});

module.exports={router,manage};
