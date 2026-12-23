const test = require("node:test");
const assert = require("node:assert/strict");
const { today } = require("../services/plan");
const { studyWeek, selectedTimes } = require("../services/study");
const { studyCalendar } = require("../services/calendar");
const now = today("Asia/Seoul", new Date("2027-03-08T00:00:00Z"));
const lesson = (start_time, end_time, day_of_week = 1) => ({ start_time, end_time, day_of_week });
const sample = {
  term: { id: 42 },
  courses: [{ id: 10, name: "자료구조", meetings: [lesson("10:00:00", "11:00:00")] }],
  tasks: [],
};
function course(meetings, changes = []) {
  return { ...sample, courses: [{ ...sample.courses[0], meetings, changes }] };
}
function hours(data, query = {}) {
  return studyWeek(now, query, data).rows[0].windows.map((w) => [w.start, w.end, w.length]);
}
test("조회 구간을 양쪽에서 잘라내고 끝에 바로 이어지는 수업이나 아주 짧은 공강을 건너뛴다", () => {
  const data = course([
    lesson("08:15", "09:10"),
    lesson("09:10", "10:20"),
    lesson("11:19", "12:00"),
    lesson("13:00", "15:00"),
    lesson("16:30", "19:00"),
  ]);
  assert.deepEqual(hours(data), [
    ["12:00", "13:00", 60],
    ["15:00", "16:30", 90],
  ]);
  assert.deepEqual(hours(data, { from: "10:20", until: "11:19", minutes: "59" }), [["10:20", "11:19", 59]]);
  assert.deepEqual(hours(data, { from: "08:30", until: "09:20", minutes: 5 }), []);
  assert.deepEqual(hours(data, { from: "15:00", until: "16:30", minutes: 91 }), []);
});
test("다른 주로 옮긴 수업과 휴강을 반영하고 학기와 수업일 조건을 모두 지킨다", () => {
  const data = course(
    [lesson("10:00", "11:00")],
    [
      { original_date: "2027-03-08", original_start: "10:00", new_date: null },
      {
        original_date: "2027-03-15",
        original_start: "10:00",
        new_date: "2027-03-10",
        start_time: "10:00",
        end_time: "12:00",
      },
    ],
  );
  data.term = { id: 42, starts_on: "2027-03-08", ends_on: "2027-03-16" };
  const { rows, count } = studyWeek(now, { only: "1" }, data);
  assert.equal(count, 2);
  assert.equal(rows[2].windows[1].start, "12:00");
  assert.equal(rows[0].windows.length, 0);
  assert.deepEqual(hours(data), [["09:00", "18:00", 540]]);
  assert.equal(studyWeek(now, { date: "2027-03-18" }, data).count, 2);
  assert.equal(studyWeek(now, { date: "2027-03-07" }, data).count, 0);
});
test("시간 미정 과목은 공강을 막지 않고 마감 수에는 미완료 과제만 포함한다", () => {
  const data = course([]);
  const task = { due_date: "2027-03-08", due_time: "10:00" };
  data.tasks = [task, { ...task, status: "done" }, { ...task, removed_at: "2027-03-02" }];
  const { rows, count } = studyWeek(now, {}, data);
  assert.equal(count, 7);
  assert.equal(rows[0].tasks.length, 1);
  assert.equal(rows[0].windows[0].length, 540);
  assert.equal(studyWeek(now, { only: "1" }, data).count, 0);
});
test("시계가 앞서거나 되돌아가는 시간대, 하루가 사라진 지역, 조회 경계를 처리한다", () => {
  const zone = today("America/New_York");
  const sunday = (date, from, until, data = sample) => studyWeek(zone, { date, from, until }, data).rows[6];
  assert.equal(sunday("2027-03-14", "01:00", "04:00").windows.length, 0);
  assert.equal(sunday("2027-11-07", "01:00", "04:00").windows.length, 0);
  assert.equal(sunday("2027-11-07", "08:00", "16:00").windows[0].length, 480);
  assert.equal(
    sunday("2027-03-14", "09:00", "12:00", course([lesson("02:00", "10:00", 0)])).windows.length,
    0,
  );
  const samoa = today("Pacific/Apia");
  assert.throws(() => studyWeek(samoa, { date: "2011-12-30" }, sample), { status: 400 });
  assert.equal(studyWeek(samoa, { date: "2011-12-29" }, sample).rows[4].windows.length, 0);
  assert.equal(studyWeek(now, { date: "2000-01-01" }, sample).count, 2);
});
test("잘못된 시간, 순서, 글자, 중복 검색 항목은 거절한다", () => {
  for (const q of [
    { from: "" },
    { until: "09:00" },
    { from: "20:00" },
    { until: "24:00" },
    { only: "yes" },
    { minutes: "721" },
    { minutes: "4" },
    { minutes: ["30", "5"] },
    { from: ["07:00"] },
    { date: "2027-02-30" },
  ])
    assert.throws(() => studyWeek(now, q, sample), { status: 400 });
});
const query = { date: "2027-03-08", term_id: "42", zone: "Asia/Seoul", start: "09:00", end: "10:00" };
test("선택한 한 구간만 UTC로 내보내고 동일 구간 UID를 유지한다", () => {
  const times = selectedTimes(now, query, sample);
  const body = studyCalendar(now, 42, times);
  assert.equal(body.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(body, /DTSTART:20270308T000000Z\r\nDTEND:20270308T010000Z/);
  assert.doesNotMatch(body, /자료구조|LOCATION:|DESCRIPTION:/);
  assert.equal(
    body.match(/UID:.*\r/)[0],
    studyCalendar(now.plus({ hours: 1 }), 42, times).match(/UID:.*\r/)[0],
  );
});
test("선택 후 학기나 시간대가 바뀌거나 공강 일부가 수업과 겹치면 파일을 만들지 않는다", () => {
  for (const update of [{ term_id: "1" }, { zone: "Europe/London" }, { end: "09:45" }, { start: "08:00" }])
    assert.throws(() => selectedTimes(now, { ...query, ...update }, sample), { status: 409 });
  assert.throws(() => selectedTimes(now, query, course([lesson("09:45", "11:00")])), { status: 409 });
});
