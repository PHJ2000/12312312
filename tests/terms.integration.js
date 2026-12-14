const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const bcrypt = require("bcryptjs");
const db = require("../config/db");
const User = require("../models/User");
const Course = require("../models/Course");
const Task = require("../models/Task");
const Term = require("../models/Term");
const { snapshot } = require("../services/transfer");
const { createApp } = require("../app");

if (process.env.PLANNER_TEST_DB !== "1" || !/(?:_test|_qa)$/.test(process.env.DB_NAME))
  throw Error("테스트 전용 데이터베이스가 필요합니다.");

const accounts = [];
const password = randomUUID();
async function student() {
  const id = await User.createUser({
    email: randomUUID() + "@example.org",
    name: "검증 학생",
    passwordHash: await bcrypt.hash(password, 4),
    zone: "Asia/Seoul",
  });
  accounts.push(id);
  return User.findById(id);
}
test.after(async () => {
  for (const id of accounts) {
    for (const table of ["tasks", "courses", "terms", "users"])
      await db.execute("DELETE FROM " + table + " WHERE " + (table === "users" ? "id" : "user_id") + "=?", [id]);
  }
  await db.end();
});

const spring = { name: "봄 학기", starts_on: "2027-03-01", ends_on: "2027-06-24" };
test("학기별 합계는 여러 수업 시간과 휴지통을 중복 집계하지 않는다", async () => {
  const a = await student(), other = await student();
  const meeting = { start_time: "10:00", end_time: "11:00", room: "401" };
  const course = await Course.save(a, {
    name: "첫 번째 과목",
    meetings: [{ ...meeting, day_of_week: 1 }, { ...meeting, day_of_week: 3 }],
  });
  await Course.save(a, { name: "두 번째 과목" });
  await Course.save(other, { name: "다른 학생" });
  await Task.create(other, { title: "다른 과제" });
  const [first, second] = await Task.create(a, {
    title: "실습", weeks: 4, due_date: "2026-12-16", course_id: course,
  });
  await Task.update(a, first, { status: "done" });
  await Task.update(a, second, { status: "done" });
  await Task.move(a, second, { version: 2 }, "trash");
  const before = await snapshot(a, { id: a.active_term_id, name: "무시할 이름" });
  assert.equal(before.term.name, "기본 학기");
  await User.addTerm(a, spring);
  const current = await User.findById(a.id);
  await Task.create(current, { title: "봄 과제" });
  const summary = await Term.overview(current);
  assert.deepEqual(summary.map((r) => [r.name, r.courses, r.pending, r.completed, r.trash]), [
    ["봄 학기", 0, 1, 0, 0],
    ["기본 학기", 2, 2, 1, 1],
  ]);
  const older = await snapshot(current, { id: a.active_term_id });
  assert.deepEqual(older, before);
  assert.equal((await User.findById(a.id)).active_term_id, current.active_term_id);
  await assert.rejects(() => Term.contents(other, a.active_term_id), { status: 404 });
  await assert.rejects(() => Term.contents({ ...a, auth_version: -1 }), { status: 401 });
});

async function login(base, user) {
  let cookie = "";
  async function request(path, options = {}) {
    const res = await fetch(base + path, {
      ...options,
      redirect: "manual",
      headers: { ...options.headers, cookie },
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    return res;
  }
  const json = async (path) => {
    const response = await request(path);
    assert.equal(response.status, 200);
    return response.json();
  };
  const form = (path, values) => request(path, { method: "POST", body: new URLSearchParams(values) });
  const write = (path, body, csrf, method = "POST") => request(path, {
    method, body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
  });
  const { csrf } = await json("/api/session");
  const res = await form("/auth/login", { _csrf: csrf, email: user.email, password });
  assert.equal(res.headers.get("location"), "/dashboard");
  return { request, json, write, form };
}

test("두 학생과 두 탭에서 학기를 바꿔도 표시한 학기만 저장하고 내보낸다", async (t) => {
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const a = await student(), b = await student();
  const client = await login(base, a), other = await login(base, b);
  const old = await client.json("/api/session");
  const foreign = await other.json("/api/session");
  const firstId = old.term_id;
  const title = "FIRST-TERM-ONLY";
  const task = await client.write("/api/tasks", { title, due_date: "2026-12-21" }, old.csrf);
  assert.equal(task.status, 201);
  const id = (await task.json()).id;
  assert.deepEqual(await other.json("/api/tasks"), []);
  assert.equal((await other.write("/api/tasks/" + id, { status: "done" }, foreign.csrf, "PATCH")).status, 404);
  assert.equal((await other.write("/api/tasks", { title }, old.csrf)).status, 403);
  const before = await client.json("/export.json");
  const settings = await (await client.request("/settings")).text();
  for (const endpoint of ["/calendar.ics", "/export.json"]) {
    assert.ok(settings.includes(endpoint + "?term_id=" + firstId));
    assert.equal((await other.request(endpoint + "?term_id=" + firstId)).status, 404);
    assert.equal((await client.request(endpoint + "?term_id=1&term_id=2")).status, 400);
  }
  const switching = await client.form("/terms", { ...spring, _csrf: old.csrf, term_id: firstId });
  assert.equal(switching.headers.get("location"), "/dashboard");
  const fresh = await client.json("/api/session");
  assert.notEqual(fresh.csrf, old.csrf);
  assert.notEqual(fresh.term_id, firstId);
  const stale = await client.write("/api/tasks", { title: "오래된 양식", term_id: firstId }, old.csrf);
  assert.equal(stale.status, 409);
  assert.equal((await client.write("/api/tasks", { title: "잘못된 학기" }, old.csrf)).status, 403);
  assert.equal((await client.write("/api/tasks", { title, term_id: firstId }, fresh.csrf)).status, 409);
  assert.equal((await client.write("/api/timetable", { name: "과거 강의" }, old.csrf)).status, 403);
  const importOld = await client.write("/api/terms/import", {
    name: "오래된 복원", term_id: firstId, data: before,
  }, old.csrf);
  assert.equal(importOld.status, 409);
  assert.deepEqual(await client.json("/api/tasks"), []);
  assert.deepEqual(await client.json("/api/timetable"), []);
  const next = await client.write("/api/tasks", {
    title: "SPRING-ONLY", due_date: "2027-03-09", term_id: fresh.term_id,
  }, fresh.csrf);
  assert.equal(next.status, 201);
  const previous = await client.json("/export.json?term_id=" + firstId);
  assert.deepEqual(previous, before);
  const current = await client.json("/export.json");
  assert.equal(current.term.name, spring.name);
  assert.deepEqual(current.tasks.map((item) => item.title), ["SPRING-ONLY"]);
  const ics = await (await client.request("/calendar.ics?term_id=" + firstId)).text();
  assert.match(ics, /FIRST-TERM-ONLY/);
  assert.doesNotMatch(ics, /SPRING-ONLY/);
  const summary = await client.json("/api/terms");
  assert.equal(summary.active_term_id, fresh.term_id);
  assert.deepEqual(summary.terms.map((item) => item.id), [fresh.term_id, firstId]);
  assert.equal((await other.json("/api/terms")).terms.length, 1);
  assert.equal((await client.form("/terms/select", {
    selected: foreign.term_id, _csrf: fresh.csrf, term_id: fresh.term_id,
  })).headers.get("location"), "/settings");
  assert.equal((await client.json("/api/session")).term_id, fresh.term_id);
  await client.form("/terms/select", { selected: firstId, _csrf: fresh.csrf, term_id: fresh.term_id });
  assert.deepEqual(await client.json("/export.json"), before);
});

test("학기 전환과 과제 추가가 겹쳐도 새 학기에 이전 과제가 생기지 않는다", async () => {
  const user = await student();
  await Task.create(user, { title: "전환 전 과제" });
  const requests = Array.from({ length: 16 }, (_, index) =>
    () => Task.create(user, { title: "이전 창 " + index, term_id: user.active_term_id }),
  );
  requests.splice(5, 0, () => User.addTerm(user, { ...spring, term_id: user.active_term_id }));
  const results = await Promise.allSettled(requests.map((run) => run()));
  const [change] = results.splice(5, 1);
  assert.equal(change.status, "fulfilled");
  for (const item of results) {
    if (item.status === "rejected") assert.equal(item.reason.status, 409);
  }
  const current = await User.findById(user.id);
  assert.notEqual(current.active_term_id, user.active_term_id);
  const [now, previous] = await Promise.all([
    Term.contents(current),
    Term.contents(current, user.active_term_id),
  ]);
  assert.deepEqual(now.tasks, []);
  assert.equal(previous.tasks.length, 1 + results.filter((r) => r.status === "fulfilled").length);
  assert.ok(previous.tasks.every((task) => task.term_id === user.active_term_id));
});
