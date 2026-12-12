const { Strategy } = require("passport-local");
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const fallback = bcrypt.hashSync(require("node:crypto").randomBytes(24).toString("hex"), 11);
module.exports = function (passport) {
  passport.use(
    new Strategy({ usernameField: "email" }, async (email, password, done) => {
      try {
        const user = typeof email === "string" ? await User.findByEmail(email.toLowerCase().trim()) : null;
        const valid =
          typeof password === "string" && (await bcrypt.compare(password, user?.password_hash || fallback));
        if (!user || !valid) return done(null, false, { message: "이메일 또는 비밀번호를 확인하세요." });
        return done(null, { id: user.id, auth_version: user.auth_version });
      } catch (error) {
        done(error);
      }
    }),
  );
  passport.serializeUser((user, done) => done(null, { id: user.id, version: user.auth_version }));
  passport.deserializeUser(async (identity, done) => {
    try {
      const user = await User.findById(identity.id);
      done(null, user && user.auth_version === identity.version ? user : false);
    } catch (error) {
      done(error);
    }
  });
};
