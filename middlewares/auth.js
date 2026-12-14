const crypto = require("node:crypto");
function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.redirect("/auth/login");
}
function ensureAuthenticatedApi(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.status(401).json({ error: "로그인이 필요합니다." });
}
// A client that omitted term_id used to be able to submit an old tab's
// new assignment into a different term after switching elsewhere.
function formToken(req, termId) {
  if (!req.user) return req.session.csrf;
  return crypto
    .createHmac("sha256", req.session.csrf)
    .update(JSON.stringify([req.user.id, req.user.auth_version, termId]))
    .digest("hex");
}
function matches(value, expected) {
  return typeof value === "string" && /^[a-f0-9]{64}$/.test(value)
    && crypto.timingSafeEqual(Buffer.from(value), Buffer.from(expected));
}
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(32).toString("hex");
  res.locals.csrf = formToken(req, req.user?.active_term_id);
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const provided = req.get("X-CSRF-Token") || req.body?._csrf;
  if (!matches(provided, res.locals.csrf)) {
    const old = req.body?.term_id;
    const stale = req.user && ["number", "string"].includes(typeof old)
      && /^[1-9][0-9]{0,9}$/.test(String(old)) && matches(provided, formToken(req, Number(old)));
    const code = stale ? 409 : 403;
    const message = stale
      ? "다른 화면에서 학기를 바꿨습니다. 내용을 저장하지 않았습니다. 학기를 확인한 뒤 다시 시도하세요."
      : "페이지나 학기가 변경되었습니다. 새로고침 후 다시 시도하세요.";
    if (req.path.startsWith("/api/")) return res.status(code).json({ error: message });
    return res.status(code).render("error", { title: "요청을 확인할 수 없습니다", message });
  }
  return next();
}
module.exports = { ensureAuthenticated, ensureAuthenticatedApi, csrf };
