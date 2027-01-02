import { LocalNotifications } from '@capacitor/local-notifications';

const ID = 1;

/** Sets the daily reminder to 'HH:MM', or turns it off for null. Returns false without permission. */
export async function scheduleReminder(time) {
  if (!time) {
    await LocalNotifications.cancel({ notifications: [{ id: ID }] });
    return true;
  }
  const { display } = await LocalNotifications.requestPermissions();
  if (display !== 'granted') return false;
  const [hour, minute] = time.split(':').map(Number);
  await LocalNotifications.cancel({ notifications: [{ id: ID }] });
  await LocalNotifications.schedule({
    notifications: [{
      id: ID,
      title: 'Питання на сьогодні',
      body: 'Новий набір питань НМТ чекає на вас.',
      isExactNotification: false, // a few minutes late is fine, and no extra system permission is needed
      schedule: { on: { hour, minute }, allowWhileIdle: true },
    }],
  });
  return true;
}
