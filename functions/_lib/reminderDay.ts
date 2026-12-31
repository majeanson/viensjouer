// Which day a reminder may name. « Under 24 h away » is not « tomorrow »: a rencontre made this morning for this afternoon,
// or an email held back by the quiet hours, is today. Calendar days in the household's zone, never a count of hours.
import { todayIn } from './birthdays'

export type ReminderDay = 'today' | 'tomorrow' | 'soon'

export function reminderDay(nowSecs: number, startsAt: number, tz: string): ReminderDay {
  try {
    const today = todayIn(tz, new Date(nowSecs * 1000))
    const start = todayIn(tz, new Date(startsAt * 1000))
    if (start === today) return 'today'
    // The next date on the calendar, counted in UTC where every day has 24 hours.
    const next = new Date(Date.parse(today) + 86_400_000).toISOString().slice(0, 10)
    return start === next ? 'tomorrow' : 'soon'
  } catch {
    return 'soon' // an unknown zone: no day we could name for sure
  }
}
