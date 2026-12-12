const fs = require("node:fs");
const crypto = require("node:crypto");
const random = () => crypto.randomBytes(32).toString("hex");
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw Error("1024 이상 65535 이하의 PORT를 지정하세요.");
const settings = {
  PORT: port,
  APP_ORIGIN: "http://localhost:" + port,
  SESSION_SECRET: random(),
  DB_NAME: "campus",
  DB_USER: "student_app",
  DB_PASSWORD: random(),
  MYSQL_ROOT_PASSWORD: random(),
};
try {
  fs.writeFileSync(
    ".env",
    Object.entries(settings)
      .map(([k, v]) => k + "=" + v)
      .join("\n") + "\n",
    { flag: "wx", mode: 0o600 },
  );
  console.log(".env 파일을 만들었습니다. 비밀번호는 외부로 공유하지 마세요.");
} catch (err) {
  if (err.code !== "EEXIST") throw err;
  console.log("기존 .env 파일을 보존했습니다.");
}
