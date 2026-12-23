const test = require("node:test");
const assert = require("node:assert/strict");
const { classTasks, selectTasks } = require("../services/classTasks");

const slot = { day_of_week: 1, start_time: "10:00:00", end_time: "11:00:00" };
const course = {
  id: 11,
  version: 3,
  name: "실습",
  meetings: [slot, { ...slot, day_of_week: 3 }],
  changes: [
    { original_date: "2026-03-02", original_start: "10:00", new_date: null },
    {
      original_date: "2026-03-09",
      original_start: "10:00",
      new_date: "2026-03-11",
      start_time: "08:00",
      end_time: "09:00",
    },
  ],
};
const data = {
  term: { id: 8, starts_on: "2026-03-02", ends_on: "2026-06-30" },
  tasks: [],
  courses: [course],
  timezone: "Asia/Seoul",
};
const values = {
  term_id: 8,
  course_id: 11,
  title: "  일지 ",
  from: "2026-03-02",
  to: "2026-03-11",
  days_before: 1,
  version: 3,
  timezone: data.timezone,
  selected: ["2026-03-11", "2026-03-04"],
};

test("휴강을 빼고 보강과 같은 날의 정규 수업을 첫 수업 한 건으로 모은다", () => {
  const { rows } = classTasks(data, values);
  assert.deepEqual(
    rows.map((r) => [r.date, r.start, r.lessons, r.moved]),
    [
      ["2026-03-04", "10:00", 1, false],
      ["2026-03-11", "08:00", 2, true],
    ],
  );
  const tasks = selectTasks(data, values);
  assert.deepEqual(
    tasks.map((t) => [t.title, t.due_date, t.due_time]),
    [
      ["일지", "2026-03-03", "10:00"],
      ["일지", "2026-03-10", "08:00"],
    ],
  );
  const one = selectTasks(data, { ...values, due_time: "18:20", selected: "2026-03-11" });
  assert.equal(one.length, 1);
  assert.equal(one[0].due_time, "18:20");
});

test("같은 강의·제목·마감일의 완료나 휴지통 항목까지 구분한다", () => {
  const base = { title: "일지".normalize("NFD"), course_id: 11, due_date: "2026-03-03" };
  const tasks = [
    { ...base, status: "done" },
    { ...base, removed_at: "2026-03-01" },
    { ...base, course_id: 55, due_date: "2026-03-10" },
  ];
  assert.deepEqual(
    classTasks({ ...data, tasks }, values).rows.map((r) => r.blocked),
    ["완료", null],
  );
  assert.throws(() => selectTasks({ ...data, tasks }, values), { status: 409 });
  tasks.shift();
  assert.equal(classTasks({ ...data, tasks }, values).rows[0].blocked, "휴지통");
});

test("학기 범위, 112일 경계, 선택일 중복 및 오래된 요청을 검사한다", () => {
  assert.ok(classTasks(data, { ...values, to: "2026-06-21" }).rows.length);
  for (const input of [
    { from: "2026-03-01" },
    { to: "2026-06-22" },
    { days_before: 8 },
    { to: "2026-03-01" },
    { due_time: "25:30" },
    { selected: ["2026-03-04", "2026-03-04"] },
    { selected: [] },
    { selected: ["2026-03-02"] },
    { term_id: 10 },
    { course_id: 12 },
    { version: 2 },
    { timezone: "UTC" },
    { selected: "2026-03-10" },
  ])
    assert.throws(() => selectTasks(data, { ...values, ...input }));
  const tasks = Array(1999).fill({ title: "다른 과제", course_id: 12 });
  assert.throws(() => selectTasks({ ...data, tasks }, values), /2,000/);
});

test("일광 절약 시간으로 사라진 수업과 마감 시각을 뒤로 밀지 않는다", () => {
  const sample = { ...data, courses: [{ ...course, changes: [] }], timezone: "America/New_York" };
  const options = { ...values, timezone: sample.timezone, due_time: "02:30" };
  assert.equal(
    classTasks(sample, options).rows.find((r) => r.date === "2026-03-09").blocked,
    "없는 현지 시각",
  );
  assert.throws(() => selectTasks(sample, { ...options, selected: "2026-03-09" }), { status: 409 });
  sample.courses = [
    { ...course, changes: [], meetings: [{ day_of_week: 0, start_time: "02:30", end_time: "03:30" }] },
  ];
  assert.deepEqual(classTasks(sample, options).rows, []);
});
