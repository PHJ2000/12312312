const express = require("express");
const passport = require("passport");
const bcrypt = require("bcryptjs");
const { rateLimit } = require("express-rate-limit");
const User = require("../models/User");
const { InputError, text, timezone } = require("../services/plan");
const { ensureAuthenticated } = require("../middlewares/auth");
const router = express.Router();
const limit = rateLimit({
  windowMs: 10 * 60_000,
  limit: 25,
  skipSuccessfulRequests: false,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) =>
    res
      .status(429)
      .render("error", {
        title: "잠시 뒤 시도하세요",
        message: "로그인 요청이 많습니다. 잠시 후 다시 시도하세요.",
      }),
});
function checkPassword(data) {
  const raw = data.password;
  if (typeof raw !== "string" || raw.trim().length < 12 || Buffer.byteLength(raw) > 72)
    throw new InputError("비밀번호는 12자 이상, UTF-8 기준 72바이트 이하로 입력하세요.");
  if (data.passwordConfirm !== raw) throw new InputError("비밀번호가 일치하지 않습니다.");
  return raw;
}
router.get("/register", (req, res) => res.render("auth/register", { title: "회원가입", values: {} }));
router.post("/register", limit, async (req, res) => {
  const form = req.body || {};
  try {
    const name = text(form.name, "이름", 100, true);
    const email = text(form.email, "이메일", 255, true).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new InputError("이메일 형식을 확인하세요.");
    const zone = timezone(form.timezone || "Asia/Seoul");
    const passwordHash = await bcrypt.hash(checkPassword(form), 12);
    await User.createUser({ email, name, passwordHash, zone });
    req.flash("success", "계정을 만들었습니다. 로그인해 주세요.");
    res.redirect(303, "/auth/login");
  } catch (e) {
    if (!(e instanceof InputError) && e.code !== "ER_DUP_ENTRY") throw e;
    res.locals.messages.error = [e.code === "ER_DUP_ENTRY" ? "등록된 계정인지 확인하세요." : e.message];
    res
      .status(400)
      .render("auth/register", {
        title: "회원가입",
        values: {
          name: typeof form.name === "string" ? form.name : "",
          email: typeof form.email === "string" ? form.email : "",
          timezone: typeof form.timezone === "string" ? form.timezone : "",
        },
      });
  }
});
router.get("/login", (req, res) => res.render("auth/login", { title: "로그인" }));
router.post(
  "/login",
  limit,
  passport.authenticate("local", {
    successRedirect: "/dashboard",
    failureRedirect: "/auth/login",
    failureFlash: "이메일 또는 비밀번호를 확인하세요.",
  }),
);
function logout(req, res, next) {
  req.logout((error) => {
    if (error) return next(error);
    req.session.destroy((error) => {
      if (error) return next(error);
      res.clearCookie("campus.sid");
      res.redirect(303, "/auth/login");
    });
  });
}
router.post("/logout", logout);
router.post("/password", ensureAuthenticated, limit, async (req, res, next) => {
  try {
    const current = await User.findByEmail(req.user.email);
    if (
      typeof req.body.current !== "string" ||
      !(await bcrypt.compare(req.body.current, current.password_hash))
    )
      throw new InputError("현재 비밀번호를 확인하세요.");
    await User.changePassword(req.user, await bcrypt.hash(checkPassword(req.body), 12));
    return logout(req, res, next);
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
    req.flash("error", e.message);
    res.redirect(303, "/settings");
  }
});
module.exports = router;
