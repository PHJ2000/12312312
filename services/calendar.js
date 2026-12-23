const { occurrences, wallTimes } = require("./occurrences");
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
function writer(now) {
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
  function finish() {
    lines.push("END:VCALENDAR");
    return lines.map(fold).join("\r\n") + "\r\n";
  }
  return { add, finish };
}
function studyCalendar(now, termId, { from, to }) {
  const { add, finish } = writer(now);
  add("study-" + termId + "-" + utc(from) + "-" + utc(to), "자율 학습", 0, from, to);
  return finish();
}

// Expand weekly meetings in the student's zone. UTC timestamps keep each
// occurrence correct across daylight-saving changes without client tz data.
function calendar(term, courses, tasks, now) {
  const zone = now.zoneName;
  const { add, finish } = writer(now);
  const start = term.starts_on ? DateTime.fromISO(term.starts_on, { zone }) : now.startOf("day");
  const last = term.ends_on ? DateTime.fromISO(term.ends_on, { zone }) : start.plus({ days: 111 });
  const periods = occurrences(courses);
  for (let d = start; d <= last; d = d.plus({ days: 1 })) {
    const date = d.toISODate();
    for (const row of periods.on(date, d.weekday % 7)) {
      const times = wallTimes(date, row, zone);
      if (!times) continue;
      const source = (row.original_date || date).replaceAll("-", "");
      add(
        "course-" + row.id + "-" + row.index + "-" + source,
        (row.new_date ? "보강 · " : "") + row.name,
        row.version,
        times.from,
        times.to,
        row.room ? ["LOCATION:" + escapeText(row.room)] : [],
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
  return finish();
}
module.exports = { calendar, studyCalendar, fold };
