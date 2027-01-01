// What the tablet says about maintenance: the same words as the Houzs ERP screens.

export const WORDS = {
  name: '2990 POS',
  title: 'Under maintenance',
  back: 'Back around',
  text: 'This page opens by itself when it is ready. No need to refresh.',
  late: 'It is taking a little longer than expected.',
  typed: 'What you typed is still here. Please keep this page open.',
  refused: 'Your last press was not accepted. When the system opens, check the list before you press again.',
  save: 'Save your work now.',
  prepare: 'The system cannot be used then. Please finish your work before it starts.',
  workOn: 'You can work as usual.',
  reopened: 'The system is open again. Please save your work.',
} as const;

const DAY_MS = 24 * 60 * 60_000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MALAYSIA_MS = 8 * 60 * 60_000;

/** One moment in Malaysian time: "Sat 9 Jan" and "10:00 pm". The space before pm never breaks. */
export function spoken(at: number): { day: string; time: string } {
  const d = new Date(at + MALAYSIA_MS);
  const h = d.getUTCHours();
  return {
    day: `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`,
    time: `${h % 12 || 12}:${String(d.getUTCMinutes()).padStart(2, '0')}\u00a0${h < 12 ? 'am' : 'pm'}`,
  };
}

/** The time, with the day whenever it is not today. */
export function clockTime(at: number, now: number): string {
  const { day, time } = spoken(at);
  return day === spoken(now).day ? time : `${day}, ${time}`;
}

export function plannedOn(startsAt: number, endsAt: number | null): string {
  const from = spoken(startsAt);
  if (endsAt === null) return `Maintenance on ${from.day}, from ${from.time}.`;
  const to = spoken(endsAt);
  return `Maintenance on ${from.day}, ${from.time} to ${endsAt - startsAt < DAY_MS ? to.time : `${to.day}, ${to.time}`}.`;
}

export const cancelledOn = (startsAt: number): string => `Maintenance on ${spoken(startsAt).day} is cancelled.`;
export const minutesLeft = (ms: number): string => `${Math.max(1, Math.ceil(ms / 60_000))} min`;
