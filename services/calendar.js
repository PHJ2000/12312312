const { DateTime } = require("luxon");
const escapeText = (value) =>
  String(value || "")
    .replaceAll("\\", "\\\\")
    .replace(/[\r\n]+/g, "\\n")
    .replaceAll(",", "\\,")
    .replaceAll(";", "\\;");
const utc = (date) => date.toUTC().toFormat("yyyyMMdd'T'HHmmss'Z'");
const local = (date) => date.toFormat("yyyyMMdd");
function fold(line) {
  let out = "",
    size = 0;
  for (const c of line) {
    const width = Buffer.byteLength(c);
    if (size + width > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += c;
    size += width;
  }
  return out;
}
// Expand weekly meetings in the student's zone. UTC timestamps keep each
// occurrence correct across daylight-saving changes without client tz data.
function calendar(term, courses, tasks, now) {
  const zone = now.zoneName;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Campus Planner//Schedule//KO",
    "CALSCALE:GREGORIAN",
  ];
  const add = (id, title, sequence, start, end, extra = [], allDay = false) => {
    lines.push(
      "BEGIN:VEVENT",
      "UID:" + id + "@campus-planner.local",
      "DTSTAMP:" + utc(now),
      "SEQUENCE:" + sequence,
      "CLASS:PRIVATE",
      "SUMMARY:" + escapeText(title),
      allDay ? "DTSTART;VALUE=DATE:" + local(start) : "DTSTART:" + utc(start),
      allDay ? "DTEND;VALUE=DATE:" + local(end) : "DTEND:" + utc(end),
      ...extra,
      "END:VEVENT",
    );
  };
  const start = term.starts_on ? DateTime.fromISO(term.starts_on, { zone }) : now.startOf("day");
  const last = term.ends_on ? DateTime.fromISO(term.ends_on, { zone }) : start.plus({ days: 111 });
  for (const course of courses)
    for (const [idx, m] of course.meetings.entries()) {
      let d = start.plus({ days: (m.day_of_week + 7 - (start.weekday % 7)) % 7 });
      for (; d <= last; d = d.plus({ weeks: 1 })) {
        const first = DateTime.fromISO(d.toISODate() + "T" + m.start_time, { zone });
        const end = DateTime.fromISO(d.toISODate() + "T" + m.end_time, { zone });
        if (
          !first.isValid ||
          !end.isValid ||
          end <= first ||
          first.toFormat("HH:mm") !== m.start_time.slice(0, 5) ||
          end.toFormat("HH:mm") !== m.end_time.slice(0, 5)
        )
          continue;
        add(
          "course-" + course.id + "-" + idx + "-" + local(d),
          course.name,
          course.version,
          first,
          end,
          m.room ? ["LOCATION:" + escapeText(m.room)] : [],
        );
      }
    }
  for (const task of tasks) {
    if (!task.due_date || task.removed_at || task.status !== "pending") continue;
    const start = DateTime.fromISO(task.due_date + (task.due_time ? "T" + task.due_time : ""), { zone });
    if (!start.isValid) continue;
    const end = task.due_time ? start.plus({ minutes: 15 }) : start.plus({ days: 1 });
    add(
      "task-" + task.id,
      "마감 · " + (task.course_name ? "[" + task.course_name + "] " : "") + task.title,
      task.version,
      start,
      end,
      ["TRANSP:TRANSPARENT"],
      !task.due_time,
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
module.exports = { calendar, fold };
