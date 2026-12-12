const crypto = require("node:crypto");
function ensureAuthenticated(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.redirect("/auth/login");
}
function ensureAuthenticatedApi(req, res, next) {
  if (req.isAuthenticated()) return next();
  return res.status(401).json({ error: "로그인이 필요합니다." });
}
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(32).toString("hex");
  res.locals.csrf = req.session.csrf;
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  const provided = req.get("X-CSRF-Token") || req.body?._csrf;
  if (
    typeof provided !== "string" ||
    !/^[a-f0-9]{64}$/.test(provided) ||
    !crypto.timingSafeEqual(Buffer.from(provided), Buffer.from(req.session.csrf))
  ) {
    const message = "페이지가 만료되었습니다. 새로고침 후 다시 시도하세요.";
    if (req.path.startsWith("/api/")) return res.status(403).json({ error: message });
    return res.status(403).render("error", { title: "요청을 확인할 수 없습니다", message });
  }
  return next();
}
module.exports = { ensureAuthenticated, ensureAuthenticatedApi, csrf };
