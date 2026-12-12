const { DateTime, IANAZone } = require("luxon");

class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const colors = { mint: "민트", blue: "파랑", violet: "보라", orange: "주황", pink: "분홍", lemon: "노랑" };
const weekdays = ["일", "월", "화", "수", "목", "금", "토"];
const priorityNames = ["", "높음", "보통", "낮음"];
const today = (zone, date = new Date()) => DateTime.fromJSDate(date, { zone, locale: "ko-KR" });
const dayName = (value) => weekdays[DateTime.fromISO(value, { zone: "utc" }).weekday % 7];
function text(value, label, max, required = false) {
  if (value === null || value === undefined) value = "";
  if (
    typeof value !== "string" ||
    value.includes("\0") ||
    value.trim().length > max ||
    (required && !value.trim())
  )
    throw new InputError(label + " 입력을 확인하세요. 최대 " + max + "자입니다.");
  return value.trim();
}
function number(value, label, min = 1, max = 2147483647) {
  if (
    !["string", "number"].includes(typeof value) ||
    !/^\d+$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) < min ||
    Number(value) > max
  )
    throw new InputError(label + " 값을 확인하세요.");
  return Number(value);
}
function timezone(zone) {
  if (typeof zone !== "string" || zone.length > 64 || !IANAZone.isValidZone(zone))
    throw new InputError("지원하는 시간대를 선택하세요.");
  return zone;
}
function localDate(value, required = false) {
  if (!required && [null, undefined, ""].includes(value)) return null;
  if (
    typeof value !== "string" ||
    !/^20\d\d-\d\d-\d\d$/.test(value) ||
    !DateTime.fromISO(value, { zone: "utc" }).isValid
  )
    throw new InputError("2000년부터 2099년 사이의 올바른 날짜를 선택하세요.");
  return value;
}
function time(value) {
  if (!value && value !== 0 && value !== false) return null;
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(value))
    throw new InputError("올바른 시각을 입력하세요.");
  return value.slice(0, 5);
}
function getTerm(values) {
  const name = text(values.name, "학기명", 60, true);
  const start = localDate(values.starts_on, true),
    end = localDate(values.ends_on, true);
  const gap = DateTime.fromISO(end, { zone: "utc" }).diff(
    DateTime.fromISO(start, { zone: "utc" }),
    "days",
  ).days;
  if (gap < 0 || gap > 365) throw new InputError("학기 시작일부터 최대 366일까지 지정할 수 있습니다.");
  return { name, starts_on: start, ends_on: end };
}
const available = (term, date) => !term.starts_on || (date >= term.starts_on && date <= term.ends_on);
const minuteOf = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
function overlaps(a, b) {
  return (
    a.day_of_week === b.day_of_week &&
    minuteOf(a.start_time) < minuteOf(b.end_time) &&
    minuteOf(b.start_time) < minuteOf(a.end_time)
  );
}
function getCourse(values) {
  const name = text(values.name, "강의명", 120, true);
  const professor = text(values.professor, "교수명", 100);
  const color = values.color ?? "mint";
  if (typeof color !== "string" || !Object.hasOwn(colors, color))
    throw new InputError("강의 색을 선택하세요.");
  let list = values.meetings;
  if (list === undefined) list = [values];
  if (!Array.isArray(list) || list.length > 10)
    throw new InputError("수업은 강의당 10개까지 등록할 수 있습니다.");
  const meetings = [];
  for (const item of list) {
    if (!item || typeof item !== "object") throw new InputError("수업 시간을 확인하세요.");
    const room = text(item.room, "강의실", 100);
    const start = time(item.start_time),
      end = time(item.end_time);
    const noDay = item.day_of_week == null || item.day_of_week === "";
    if (noDay && !start && !end && !room) continue;
    if (noDay || !start || !end || start >= end)
      throw new InputError("요일과 시작·종료 시각을 모두 입력하고 수업 순서를 확인하세요.");
    const row = {
      day_of_week: number(item.day_of_week, "요일", 0, 6),
      start_time: start,
      end_time: end,
      room,
    };
    if (meetings.some((other) => overlaps(row, other)))
      throw new InputError("추가한 수업끼리 시간이 겹칩니다.");
    meetings.push(row);
  }
  return { name, professor, color, meetings };
}
function getTask(values) {
  const due_date = localDate(values.due_date);
  const due_time = time(values.due_time);
  const weeks = values.weeks == null ? 1 : number(values.weeks, "반복 횟수", 1, 16);
  if (!due_date && (weeks !== 1 || due_time))
    throw new InputError("반복이나 마감 시각을 사용하려면 날짜를 정하세요.");
  const last = due_date
    ? DateTime.fromISO(due_date, { zone: "utc" })
        .plus({ weeks: weeks - 1 })
        .toISODate()
    : null;
  if (last) localDate(last, true);
  return {
    title: text(values.title, "과제명", 255, true),
    description: text(values.description, "메모", 5000),
    course_id: values.course_id == null || values.course_id === "" ? null : number(values.course_id, "강의"),
    priority:
      values.priority == null || values.priority === "" ? 2 : number(values.priority, "우선순위", 1, 3),
    weeks,
    due_date,
    due_time,
  };
}
function dates(task) {
  if (!task.due_date) return [null];
  const first = DateTime.fromISO(task.due_date, { zone: "utc" });
  return Array.from({ length: task.weeks }, (_, weeks) => first.plus({ weeks }).toISODate());
}
function overdue(task, now) {
  if (task.status === "done" || !task.due_date || task.removed_at) return false;
  return (
    task.due_date < now.toISODate() ||
    Boolean(
      task.due_date === now.toISODate() && task.due_time && task.due_time.slice(0, 5) < now.toFormat("HH:mm"),
    )
  );
}
function plan(tasks, view, now) {
  const d = now.toISODate(),
    last = now.plus({ days: 6 }).toISODate();
  return tasks.filter((t) => {
    if (view === "trash") return Boolean(t.removed_at);
    if (t.removed_at) return false;
    if (view === "all") return true;
    if (view === "done") return t.status === "done";
    if (t.status === "done") return false;
    if (view === "today") return t.due_date === d;
    if (view === "week") return t.due_date >= d && t.due_date <= last;
    if (view === "overdue") return overdue(t, now);
    return true;
  });
}
function version(row, provided, required = false) {
  if (!row) throw new InputError("항목을 찾지 못했습니다.", 404);
  if (required || provided !== undefined) {
    if (row.version !== number(provided, "수정 버전"))
      throw new InputError("다른 화면에서 먼저 변경했습니다. 새로고침 후 다시 시도하세요.", 409);
  }
}
module.exports = {
  InputError,
  colors,
  priorityNames,
  weekdays,
  dayName,
  today,
  text,
  number,
  timezone,
  localDate,
  time,
  getTerm,
  available,
  minuteOf,
  overlaps,
  getCourse,
  getTask,
  dates,
  overdue,
  plan,
  version,
};
