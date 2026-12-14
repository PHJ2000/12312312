const express = require("express");
const path = require("node:path");
const messages = require("./middlewares/messages");
const session = require("express-session");
const passport = require("passport");
const helmet = require("helmet");
const db = require("./config/db");
const { MySQLStore, lifetime } = require("./config/session");
const layouts = require("express-ejs-layouts");
const plan = require("./services/plan");
const { csrf } = require("./middlewares/auth");
const migrate = require("./scripts/migrate");
require("./config/passport")(passport);

function createApp() {
  const env = process.env;
  const production = env.NODE_ENV === "production";
  const secret = env.SESSION_SECRET;
  if (!secret || secret.trim().length < 32 || secret.startsWith("change_this"))
    throw Error("SESSION_SECRET에 32자 이상의 임의 값을 지정하세요.");
  const origin = new URL(env.APP_ORIGIN || "http://localhost:" + (env.PORT || 3000));
  const secure = origin.protocol === "https:";
  if (
    (!secure && (production || !["localhost", "127.0.0.1"].includes(origin.hostname))) ||
    origin.pathname !== "/" ||
    origin.username ||
    origin.search ||
    origin.hash
  )
    throw Error("공개 운영 시 경로 없는 HTTPS APP_ORIGIN이 필요합니다.");
  const app = express();
  const store = new MySQLStore();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY === "1") app.set("trust proxy", 1);
  app.set("view engine", "ejs");
  app.set("views", path.join(__dirname, "views"));
  app.set("layout", "layout");
  app.use(
    helmet({
      referrerPolicy: { policy: "same-origin" },
      strictTransportSecurity: secure ? undefined : false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'"],
          styleSrc: ["'self'"],
          styleSrcAttr: ["'unsafe-inline'"],
          frameAncestors: ["'none'"],
          formAction: ["'self'"],
          objectSrc: ["'none'"],
          scriptSrc: ["'self'"],
          upgradeInsecureRequests: secure ? [] : null,
        },
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.hostname !== origin.hostname && (secure || !["localhost", "127.0.0.1"].includes(req.hostname)))
      return res.status(400).send("주소를 확인하세요.");
    if (!["GET", "HEAD"].includes(req.method)) {
      const allowed = new Set([origin.origin]);
      if (!secure)
        for (const name of ["localhost", "127.0.0.1"])
          allowed.add("http://" + name + (origin.port ? ":" + origin.port : ""));
      if (
        (req.get("Origin") && !allowed.has(req.get("Origin"))) ||
        ["same-site", "cross-site"].includes(req.get("sec-fetch-site"))
      )
        return res.status(403).send("원래 페이지에서 다시 시도하세요.");
      if (req.path.startsWith("/api/") && req.get("content-length") > 0 && !req.is("application/json"))
        return res.status(415).json({ error: "JSON 본문을 사용하세요." });
    }
    res.set("Cache-Control", "no-store");
    next();
  });
  app.use(express.static(path.join(__dirname, "public"), { index: false }));
  app.get("/health", async (req, res) => {
    const [[current]] = await db.execute("SELECT version FROM planner_migrations WHERE version=2");
    res.status(current ? 200 : 503).json({ ready: Boolean(current) });
  });
  app.use("/api/terms/import", express.json({ limit: "5mb" }));
  app.use(express.json({ limit: "64kb" }));
  app.use(express.urlencoded({ extended: true, limit: "64kb", parameterLimit: 150, depth: 5 }));
  app.use(
    session({
      name: "campus.sid",
      secret,
      store,
      resave: false,
      saveUninitialized: false,
      rolling: true,
      cookie: { sameSite: "lax", httpOnly: true, secure, maxAge: lifetime },
    }),
  );
  app.use(messages);
  app.use(passport.initialize());
  app.use(passport.session());
  app.use(layouts);
  app.use((req, res, next) => {
    const user = req.user || null;
    res.locals.user = user;
    res.locals.plan = plan;
    res.locals.current = req.path;
    res.locals.terms = [];
    res.locals.term = null;
    res.locals.now = plan.today(user?.timezone || "Asia/Seoul");
    // Background session checks must not consume a redirect's one-time notice.
    res.locals.messages = req.path === "/api/session"
      ? { success: [], error: [] }
      : { success: req.flash("success"), error: req.flash("error") };
    res.locals.zones = [
      ...new Set(
        ["Asia/Seoul", "UTC", user?.timezone, ...Intl.supportedValuesOf("timeZone")].filter(Boolean),
      ),
    ];
    next();
  });
  app.use(csrf);
  app.get("/api/session", (req, res) =>
    res.json({
      csrf: res.locals.csrf,
      authenticated: req.isAuthenticated(),
      term_id: req.user?.active_term_id,
    }),
  );
  app.get("/api/terms", require("./middlewares/auth").ensureAuthenticatedApi, async (req, res) => {
    const terms = await require("./models/Term").overview(req.user);
    res.json({ active_term_id: req.user.active_term_id, terms });
  });
  app.post("/api/terms/import", require("./middlewares/auth").ensureAuthenticatedApi, async (req, res) => {
    if (!req.body?.data) throw new plan.InputError("학기 파일을 선택하세요.");
    const result = await require("./services/transfer").restore(req.user, req.body);
    req.flash(
      "success",
      "학기를 복원했습니다. 강의 " + result.courses + "개와 과제 " + result.tasks + "개를 가져왔습니다.",
    );
    await new Promise((resolve, reject) => req.session.save((e) => (e ? reject(e) : resolve())));
    res.status(201).json(result);
  });
  app.use("/auth", require("./routes/auth"));
  app.use("/api/tasks", require("./routes/apiTasks"));
  app.use("/api/timetable", require("./routes/apiTimetable"));
  app.use("/", require("./routes/web"));
  app.use((req, res, next) => next(new plan.InputError("페이지를 찾지 못했습니다.", 404)));
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const controlled = err instanceof plan.InputError;
    const status = controlled ? err.status : err.status === 413 ? 413 : err.status === 400 ? 400 : 500;
    const message = controlled
      ? err.message
      : status === 413
        ? "입력 내용이 너무 깁니다."
        : status === 400
          ? "입력 형식을 확인하세요."
          : "일시적인 오류입니다. 잠시 후 다시 시도하세요.";
    if (!controlled && status >= 500) console.error("요청 처리 실패", err.code || err.name);
    if (req.path.startsWith("/api/") || req.path === "/health")
      return res.status(status).json({ error: message });
    if (!res.locals.csrf) return res.status(status).send(message);
    res.status(status).render("error", { title: "요청을 완료하지 못했습니다", message });
  });
  app.locals.store = store;
  return app;
}

async function start() {
  const app = createApp();
  if (process.env.AUTO_MIGRATE !== "false") await migrate();
  await app.locals.store.cleanup();
  const timer = setInterval(
    () => app.locals.store.cleanup().catch(() => console.error("세션 정리 실패")),
    30 * 60 * 1000,
  );
  timer.unref();
  const server = app.listen(Number(process.env.PORT || 3000), process.env.HOST || "127.0.0.1", () =>
    console.log("캠퍼스 플래너 실행 중"),
  );
  const stop = () => {
    clearInterval(timer);
    server.close(() => db.end());
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
if (require.main === module)
  start().catch((err) => {
    console.error("시작 실패", err.code || err.message);
    process.exitCode = 1;
    db.end();
  });
module.exports = { createApp };
