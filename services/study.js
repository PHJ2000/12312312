const { available, InputError, StaleEdit, localDate, time, minuteOf, number } = require("./plan");
const { dashboard } = require("./schedule");
const { wallTimes } = require("./occurrences");

function criteria(query) {
  const { from = "09:00", until = "18:00", minutes = 60, only = "0" } = query;
  const start = time(from);
  const end = time(until);
  if (!start || !end || start >= end)
    throw new InputError("같은 날의 시작과 종료 시각을 순서대로 입력하세요.");
  if (!["0", "1"].includes(only)) throw new InputError("수업일 조건을 확인하세요.");
  return { from: start, until: end, minutes: number(minutes, "최소 시간(5~720분)", 5, 720), only };
}

// Class intervals are sorted, half-open, and already adjusted for this date.
function gaps(classes, { from, until, minutes }) {
  let cursor = from;
  const windows = [];
  function offer(end) {
    const length = minuteOf(end) - minuteOf(cursor);
    if (length >= minutes) windows.push({ start: cursor, end, length });
  }
  for (const row of classes) {
    const start = row.start_time.slice(0, 5);
    const end = row.end_time.slice(0, 5);
    if (start >= until) break;
    if (end <= cursor) continue;
    offer(start);
    cursor = end;
    if (cursor >= until) return windows;
  }
  offer(until);
  return windows;
}

function reason(day, term, filters, zone) {
  if (!day.date.startsWith("20") || !available(term, day.date)) return "학기 또는 지원 기간 밖";
  const { from, until } = filters;
  const span = wallTimes(day.date, { start_time: from, end_time: until }, zone);
  if (
    day.missingTime ||
    !span ||
    span.from.getPossibleOffsets().length !== 1 ||
    span.to.getPossibleOffsets().length !== 1 ||
    span.from.offset !== span.to.offset
  )
    return "시계가 바뀌는 구간이 있어 제외했어요.";
  return "";
}

function studyWeek(now, query, { term, courses, tasks }) {
  const filters = criteria(query);
  const { days, first, focus } = dashboard(now, query.date, term, courses, tasks);
  const rows = days.map((day) => {
    const excluded = reason(day, term, filters, now.zoneName);
    const noClass = !excluded && filters.only === "1" && !day.classes.length;
    const windows = excluded || noClass ? [] : gaps(day.classes, filters);
    return { ...day, excluded, noClass, windows };
  });
  const count = rows.reduce((sum, row) => sum + row.windows.length, 0);
  return { rows, first, focus, filters, count };
}

// Recompute from the signed-in student's active term before exporting one slot.
function selectedTimes(now, query, data) {
  const date = localDate(query.date, true);
  const { rows } = studyWeek(now, query, data);
  const day = rows.find((row) => row.date === date);
  if (
    number(query.term_id, "학기") !== data.term.id ||
    query.zone !== now.zoneName ||
    !day?.windows.some((w) => w.start === query.start && w.end === query.end)
  )
    throw new StaleEdit("선택한 공강을 다시 확인하세요. 주간 공강 찾기에서 새로 조회해 주세요.");
  return wallTimes(date, { start_time: query.start, end_time: query.end }, now.zoneName);
}
module.exports = { studyWeek, selectedTimes };
