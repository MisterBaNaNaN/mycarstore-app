// Compare calendar days, even across daylight-saving changes in the garage timezone.
function dayNumber(date) {
  if (typeof date!=='string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return NaN;
  const stamp=Date.parse(date+'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10)===date ? stamp/86400000 : NaN;
}
function deadline(date,requested) {
  const start=dayNumber(date);
  if (!Number.isFinite(start)) return false;
  if (requested===undefined) return new Date((start+30)*86400000).toISOString().slice(0,10);
  if (requested===null || requested==='') return null;
  return dayNumber(requested)>=start ? requested : false;
}
function paymentInfo(invoice,now=new Date()) {
  const today=Date.UTC(now.getFullYear(),now.getMonth(),now.getDate())/86400000;
  const due=dayNumber(invoice.due_date);
  const age=today-dayNumber(invoice.date);
  return {
    dueDate:invoice.due_date || null,
    ageDays:Number.isFinite(age)?Math.max(0,age):null,
    overdueDays:invoice.statut==='impayée' && Number.isFinite(due) ? Math.max(0,today-due) : 0
  };
}
module.exports={deadline,paymentInfo};
