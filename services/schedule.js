const { InputError, minuteOf, localDate, available, groupTasks } = require("./plan");
const { DateTime } = require("luxon");
const { occurrences, wallTimes } = require("./occurrences");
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
  if (requested && selected.toISODate() !== requested)
    throw new InputError("이 시간대에는 없는 날짜입니다.");
  // Step over calendar labels, even where an offset change skipped an entire day.
  const first = DateTime.fromISO(selected.toISODate(), { zone: "utc" }).startOf("week");
  const periods = occurrences(courses);
  const { pending, done, overdue, week } = groupTasks(tasks, now);
  const byDate = new Map();
  for (const task of pending) {
    if (!task.due_date) continue;
    if (!byDate.has(task.due_date)) byDate.set(task.due_date, []);
    byDate.get(task.due_date).push(task);
  }
  const days = Array.from({ length: 7 }, (_, index) => {
    const d = first.plus({ days: index }),
      date = d.toISODate();
    const slots = available(term, date) ? periods.on(date, d.weekday % 7) : [];
    const classes = slots.filter((slot) => wallTimes(date, slot, now.zoneName));
    return {
      date,
      day: d.day,
      weekday: d.weekday % 7,
      classes,
      missingTime: classes.length !== slots.length,
      changes: periods.notices.get(date) || [],
      adjusted: periods.notices.has(date) || periods.additions.has(date),
      tasks: byDate.get(date) || [],
    };
  });
  const focus = days[selected.weekday - 1];
  return {
    selected,
    first,
    days,
    focus,
    done: done.length,
    total: pending.length + done.length,
    missed: overdue,
    upcoming: week,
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
