const db = require('./db');
const notify = require('./notify');

function pad2(n) { return n < 10 ? '0' + n : '' + n; }

function tomorrowStr() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** Sends a reminder for every confirmed appointment happening tomorrow that hasn't had one yet. */
async function checkAndSendReminders() {
  if (!notify.appointmentNotificationEnabled('rappel')) return 0;
  const tomorrow = tomorrowStr();
  const rows = db.prepare(
    "SELECT * FROM appointments WHERE date = ? AND status = 'confirme' AND reminder_sent = 0"
  ).all(tomorrow);

  for (const row of rows) {
    let result;
    try {
      result = await notify.notifyAppointment(row, 'rappel');
    } catch (err) {
      console.error('[reminders] notifyAppointment threw', err);
      continue;
    }
    // Do not mark skipped reminders as sent or repeat a successful channel.
    if (result.email?.ok || result.sms?.ok) {
      db.prepare('UPDATE appointments SET reminder_sent = 1 WHERE id = ?').run(row.id);
    }
  }

  return rows.length;
}

function startReminderLoop(intervalMs) {
  if (!notify.appointmentNotificationEnabled('rappel')) return;
  setTimeout(() => { checkAndSendReminders().catch((err) => console.error('[reminders] check failed', err)); }, 15000);
  setInterval(() => { checkAndSendReminders().catch((err) => console.error('[reminders] check failed', err)); }, intervalMs);
}

module.exports = { checkAndSendReminders, startReminderLoop, tomorrowStr };
