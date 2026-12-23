const test = require("node:test");
const assert = require("node:assert/strict");
const { DateTime } = require("luxon");
const { dashboard, timetable } = require("../services/schedule");
const { calendar } = require("../services/calendar");
const { checkChanges, parseChange } = require("../services/occurrences");

const term = { starts_on: "2026-03-02", ends_on: "2026-03-18" };
const zone = "America/New_York";
const now = DateTime.fromISO("2026-03-03T10:30", { zone });
const course = {
  name: "데이터베이스",
  id: 7,
  version: 3,
  meetings: [{ day_of_week: 1, start_time: "10:00:00", end_time: "11:00:00", room: "원래 강의실" }],
};
const change = {
  original_date: "2026-03-02",
  original_start: "10:00",
  new_date: "2026-03-10",
  start_time: "15:30",
  end_time: "16:30",
  room: "보강관, 3층",
};
const parse = (values) => parseChange(course, term, values, zone);

test("다른 주로 옮긴 수업과 휴강을 홈·ICS에 반영하고 정규 시간표와 과제는 유지한다", () => {
  const courses = [
    {
      ...course,
      changes: [
        parse(change),
        parse({ original_date: "2026-03-16", original_start: "10:00", new_date: null }),
      ],
    },
  ];
  const tasks = [{ id: 1, version: 1, title: "보고서", status: "pending", due_date: "2026-03-02" }];
  const source = dashboard(now, "2026-03-02", term, courses, tasks);
  assert.equal(source.focus.classes.length, 0);
  assert.equal(source.focus.changes.length, 1);
  assert.equal(source.focus.tasks.length, 1);
  const moved = dashboard(now, "2026-03-10", term, courses, tasks);
  assert.equal(moved.focus.classes[0].room, change.room);
  assert.equal(moved.weekCount, 2);
  assert.equal(timetable(courses).periods[0].room, "원래 강의실");
  const file = calendar(term, courses, tasks, now);
  assert.equal(file.match(/BEGIN:VEVENT/g).length, 3);
  assert.match(file, /UID:course-7-0-20260302@/);
  assert.match(file, /DTSTART:20260310T193000Z/);
  assert.match(file, /LOCATION:보강관\\, 3층/);
  assert.match(file, /DTSTART:20260309T140000Z/);
  assert.doesNotMatch(file, /20260316|20260302T150000Z/);
});

test("없는 원 수업, 학기 밖, 역순, 일광 절약 시간으로 건너뛴 시각을 거른다", () => {
  for (const invalid of [
    { original_date: "2026-03-03" },
    { original_start: "09:00" },
    { original_date: "2026-02-23" },
    { new_date: "2026-03-19" },
    { new_date: null },
    { start_time: "16:30" },
    { new_date: "2026-03-08", start_time: "02:30" },
  ])
    assert.throws(() => parse({ ...change, ...invalid }), { status: 400 });
});

test("같은 날 강의실만 바꾸기, 붙어 있는 수업과 중복 보강 판정", () => {
  const roomOnly = parse({ ...change, new_date: "2026-03-02", start_time: "10:00", end_time: "11:00" });
  const updated = { ...course, changes: [roomOnly] };
  checkChanges([updated]);
  assert.deepEqual(
    dashboard(now, "2026-03-02", term, [updated], []).focus.classes.map((m) => m.room),
    [roomOnly.room],
  );
  const other = {
    id: 2,
    name: "프로젝트",
    meetings: [{ day_of_week: 1, start_time: "11:00", end_time: "12:00" }],
  };
  checkChanges([updated, other]);
  const conflict = { ...other, changes: [{ ...roomOnly, original_start: "11:00" }] };
  assert.throws(() => checkChanges([updated, conflict]), { status: 409 });
  assert.throws(() => checkChanges([{ ...course, changes: [roomOnly, roomOnly] }]), { status: 400 });
});
