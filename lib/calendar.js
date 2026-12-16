// The server process uses the Europe/Paris timezone.
function iso(date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-');
}
function validDate(date) {
  return typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    iso(new Date(date + 'T12:00:00')) === date;
}
module.exports={iso,validDate};
