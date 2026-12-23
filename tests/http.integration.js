const test = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { createApp } = require("../app");
const db = require("../config/db");
if (process.env.PLANNER_TEST_DB !== "1" || !/(?:_test|_qa)$/.test(process.env.DB_NAME))
  throw Error("테스트 전용 데이터베이스가 필요합니다.");
test("가입, 세션 교체, 다른 출처와 누락 토큰 거부, 완료 및 비밀번호 변경", async (t) => {
  const server = createApp().listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const email = randomUUID() + "@example.com",
    password = randomUUID();
  t.after(async () => {
    server.close();
    const [[user]] = await db.execute("SELECT id FROM users WHERE email=?", [email]);
    if (user) {
      for (const table of ["tasks", "courses", "terms", "users"])
        await db.execute("DELETE FROM " + table + " WHERE " + (table === "users" ? "id" : "user_id") + "=?", [
          user.id,
        ]);
    }
    await db.end();
  });
  function browser() {
    let cookie = "";
    return async (path, options = {}) => {
      const res = await fetch(base + path, {
        ...options,
        redirect: "manual",
        headers: { cookie, ...options.headers },
      });
      const set = res.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      return res;
    };
  }
  const a = browser(),
    b = browser();
  const token = async (client) => (await (await client("/api/session")).json()).csrf;
  const form = (client, path, values) => client(path, { method: "POST", body: new URLSearchParams(values) });
  assert.equal((await a("/api/tasks")).status, 401);
  const csrf = await token(a);
  const credentials = { email, password };
  const reg = await form(a, "/auth/register", {
    ...credentials,
    name: "학생",
    passwordConfirm: password,
    _csrf: csrf,
  });
  assert.equal(reg.headers.get("location"), "/auth/login");
  for (const client of [a, b]) {
    const response = await form(client, "/auth/login", { ...credentials, _csrf: await token(client) });
    assert.equal(response.headers.get("location"), "/dashboard");
  }
  const termId = (await (await a("/api/session")).json()).term_id;
  const study = "/dashboard/study";
  const query = "?date=2027-03-10&zone=Asia%2FSeoul&start=09:00&end=18:00&term_id=";
  assert.equal((await browser()(study)).status, 302);
  assert.equal((await a(study + "?minutes=10&minutes=20")).status, 400);
  const data = await a(study + "?date=2027-03-10");
  assert.equal(data.status, 200);
  assert.match(await data.text(), /2027-03-10 09:00 – 18:00/);
  assert.equal((await b(study + ".ics" + query + (termId + 1))).status, 409);
  const file = await b(study + ".ics" + query + termId);
  assert.equal(file.status, 200);
  assert.match(file.headers.get("content-type"), /text\/calendar/);
  assert.match(await file.text(), /DTSTART:20270310T000000Z/);
  const current = await token(a);
  assert.notEqual(current, csrf);
  const options = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "API 과제" }),
  };
  assert.equal((await a("/api/tasks", options)).status, 403);
  options.headers["X-CSRF-Token"] = current;
  options.headers.Origin = "https://other.example.org";
  assert.equal((await a("/api/tasks", options)).status, 403);
  delete options.headers.Origin;
  const created = await a("/api/tasks", options);
  assert.equal(created.status, 201);
  const id = (await created.json()).id;
  const done = await a("/api/tasks/" + id, {
    ...options,
    method: "PATCH",
    body: JSON.stringify({ status: "done" }),
  });
  assert.equal(done.status, 200);
  assert.equal((await (await b("/api/tasks")).json())[0].status, "done");
  const replacement = randomUUID();
  const change = await form(a, "/auth/password", {
    _csrf: current,
    current: password,
    password: replacement,
    passwordConfirm: replacement,
  });
  assert.equal(change.headers.get("location"), "/auth/login");
  assert.equal((await b("/api/tasks")).status, 401);
  assert.equal((await a("/api/tasks")).status, 401);
});
