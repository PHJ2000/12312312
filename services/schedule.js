const { minuteOf, localDate, available, plan } = require("./plan");
const { DateTime } = require("luxon");
function slots(courses) {
  return courses
    .flatMap((c) =>
      c.meetings.map((m) => ({ ...m, name: c.name, id: c.id, professor: c.professor, color: c.color })),
    )
    .sort((a, b) => a.start_time.localeCompare(b.start_time));
}
function dashboard(now, requested, term, courses, tasks) {
  const selected = requested
    ? DateTime.fromISO(localDate(requested, true), { zone: now.zoneName, locale: "ko-KR" })
    : now;
  const first = selected.startOf("week");
  const periods = slots(courses);
  const pending = plan(tasks, "pending", now);
  const days = Array.from({ length: 7 }, (_, index) => {
    const d = first.plus({ days: index }),
      date = d.toISODate();
    return {
      date,
      day: d.day,
      weekday: d.weekday % 7,
      classes: available(term, date) ? periods.filter((p) => p.day_of_week === d.weekday % 7) : [],
      tasks: pending.filter((t) => t.due_date === date),
    };
  });
  const focus = days[selected.weekday - 1];
  const done = plan(tasks, "done", now).length;
  return {
    selected,
    first,
    days,
    focus,
    done,
    total: pending.length + done,
    missed: plan(tasks, "overdue", now),
    upcoming: plan(tasks, "week", now),
    weekCount: days.reduce((n, d) => n + d.classes.length, 0),
  };
}
function timetable(courses) {
  const periods = slots(courses);
  const days = [1, 2, 3, 4, 5, 6, 0].filter(
    (d) => (d > 0 && d <= 5) || periods.some((p) => p.day_of_week === d),
  );
  const points = periods.flatMap((s) => [minuteOf(s.start_time), minuteOf(s.end_time)]);
  const low = Math.floor(Math.min(9 * 60, ...points) / 60);
  const high = Math.ceil(Math.max(16 * 60, ...points) / 60);
  const ticks = Array.from({ length: high - low + 1 }, (_, n) => (n + low) * 60);
  const stops = [...new Set([...ticks, ...points])].sort((a, b) => a - b);
  const track = stops.slice(0, -1).map((v, i) => Math.max(16, Math.round((stops[i + 1] - v) * 1.14)));
  // Ensure short meetings have room for their name and location.
  for (const p of periods) {
    const a = stops.indexOf(minuteOf(p.start_time)),
      b = stops.indexOf(minuteOf(p.end_time));
    const size = track.slice(a, b).reduce((sum, h) => sum + h, 0);
    if (size < 75 && b > a) track[a] += 75 - size;
    p.from = a + 1;
    p.to = b + 1;
    p.col = days.indexOf(p.day_of_week) + 2;
  }
  return {
    days,
    periods,
    labels: ticks.slice(0, -1).map((v) => ({ hour: v / 60, line: stops.indexOf(v) + 1 })),
    track: track.map((n) => n + "px").join(" "),
  };
}
module.exports = { dashboard, timetable };
