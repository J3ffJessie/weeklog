const pad = (n) => String(n).padStart(2, '0')
export const dateId = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export function parseDate(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text ?? '')
  const date = match && new Date(+match[1], match[2] - 1, +match[3], 12)
  if (!date || dateId(date) !== text) throw new Error(`Not a date (use YYYY-MM-DD): ${text}`)
  return date
}

// The week holding `date`: from one boundary, such as Friday 16:00, up to but
// not including the next. Calendar arithmetic keeps it right across a clock change.
export function weekOf(date, { day, hour }) {
  const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + ((day - date.getDay() + 7) % 7), hour)
  if (end <= date) end.setDate(end.getDate() + 7)
  const start = new Date(end.getFullYear(), end.getMonth(), end.getDate() - 7, hour)
  return { id: dateId(end), start, end }
}

export function lastWeek(now, boundary) {
  return weekOf(new Date(weekOf(now, boundary).start.getTime() - 1), boundary)
}

export function lastDays(now, days) {
  const start = new Date(now)
  start.setDate(start.getDate() - days)
  return { id: `${dateId(now)}-${days}d`, start, end: now }
}

export const inWeek = (when, week) => {
  const time = new Date(when).getTime()
  return time >= week.start.getTime() && time < week.end.getTime()
}
