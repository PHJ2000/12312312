const { DateTime } = require("luxon");
const { InputError, available, localDate, time, text, overlaps } = require("./plan");

const weekday = (date) => DateTime.fromISO(date, { zone: "utc" }).weekday % 7;
const key = (date, start) => date + "T" + start.slice(0, 5);
const originalKey = (item) => key(item.original_date, item.original_start);

function original(course, term, values) {
  const date = localDate(values.original_date, true);
  const start = time(values.original_start);
  const day = weekday(date);
  const meeting = course.meetings.find((m) => m.day_of_week === day && m.start_time.slice(0, 5) === start);
  if (!available(term, date) || !meeting)
    throw new InputError("해당 날짜와 시각의 정규 수업이 없습니다. 시간표를 확인하세요.");
  return { date, start, meeting };
}

// Luxon may move a missing wall time across a daylight-saving gap.
function wallTimes(date, meeting, zone) {
  const from = DateTime.fromISO(date + "T" + meeting.start_time, { zone });
  const to = DateTime.fromISO(date + "T" + meeting.end_time, { zone });
  if (
    !from.isValid ||
    !to.isValid ||
    to <= from ||
    from.toISODate() !== date ||
    to.toISODate() !== date ||
    from.toFormat("HH:mm") !== meeting.start_time.slice(0, 5) ||
    to.toFormat("HH:mm") !== meeting.end_time.slice(0, 5)
  )
    return null;
  return { from, to };
}
function parseChange(course, term, input, zone) {
  if (!input || typeof input !== "object") throw new InputError("휴강·보강 정보를 확인하세요.");
  const { date, start, meeting } = original(course, term, input);
  const base = { original_date: date, original_start: start };
  if (input.new_date === null) {
    if (input.start_time != null || input.end_time != null || input.room)
      throw new InputError("휴강일에는 보강 시간이 없어야 합니다.");
    return { ...base, new_date: null, start_time: null, end_time: null, room: "" };
  }
  const changed = {
    ...base,
    new_date: localDate(input.new_date, true),
    start_time: time(input.start_time),
    end_time: time(input.end_time),
    room: text(input.room, "강의실", 100),
  };
  if (!available(term, changed.new_date)) throw new InputError("보강일은 학기 기간 안에서 정하세요.");
  if (!changed.start_time || !changed.end_time || !wallTimes(changed.new_date, changed, zone))
    throw new InputError("보강 시각의 순서와 이 시간대에 존재하는 시각인지 확인하세요.");
  if (
    changed.new_date === date &&
    changed.start_time === start &&
    changed.end_time === meeting.end_time.slice(0, 5) &&
    changed.room === meeting.room
  )
    throw new InputError("정규 수업과 같습니다. 기존 변경을 없애려면 정규 수업으로 복원하세요.");
  return changed;
}

// Weekly rows and single-date replacements share one occurrence index. A moved
// class keeps its original calendar identity, even when it crosses a week.
function occurrences(courses) {
  const weekly = Array.from({ length: 7 }, () => []);
  const skipped = new Map();
  const additions = new Map();
  const notices = new Map();
  function append(map, date, value) {
    if (!map.has(date)) map.set(date, []);
    map.get(date).push(value);
  }
  for (const course of courses) {
    const { id, name, professor, color, version } = course;
    const removed = new Set();
    const rows = course.meetings.map((m, index) => ({
      ...m,
      id,
      name,
      professor,
      color,
      version,
      index,
    }));
    for (const row of rows) weekly[row.day_of_week].push(row);
    for (const change of course.changes || []) {
      const k = originalKey(change);
      if (removed.has(k)) throw new InputError("한 수업에 여러 변경이 있습니다.");
      const originalDay = weekday(change.original_date);
      const row = rows.find(
        (m) =>
          m.day_of_week === originalDay && m.start_time.slice(0, 5) === change.original_start.slice(0, 5),
      );
      if (!row) throw new InputError("먼저 이 시간에 연결된 휴강·보강을 정규 수업으로 복원하세요.", 409);
      removed.add(k);
      const item = { ...row, ...change };
      append(notices, item.original_date, item);
      if (item.new_date) {
        item.day_of_week = weekday(item.new_date);
        append(additions, item.new_date, item);
      }
    }
    skipped.set(id, removed);
  }
  function on(date, day = weekday(date)) {
    const rows = weekly[day].filter((m) => !skipped.get(m.id).has(key(date, m.start_time)));
    return rows.concat(additions.get(date) || []).sort((a, b) => a.start_time.localeCompare(b.start_time));
  }
  return { on, notices, additions };
}
function checkChanges(courses) {
  const plan = occurrences(courses);
  for (const date of plan.additions.keys()) {
    const rows = plan.on(date);
    for (let i = 1; i < rows.length; i++) {
      if (overlaps(rows[i - 1], rows[i]))
        throw new InputError(
          date + "에 ‘" + rows[i - 1].name + "’과 ‘" + rows[i].name + "’ 수업이 겹칩니다.",
          409,
        );
    }
  }
}
module.exports = { occurrences, parseChange, original, originalKey, checkChanges, wallTimes };
