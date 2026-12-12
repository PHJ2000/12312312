const mysql = require("mysql2/promise");
const { readFileSync } = require("node:fs");
require("dotenv").config();

const env = process.env;
if (!env.DB_USER || !env.DB_NAME) throw Error("DB_USER와 DB_NAME을 확인하세요.");
const db = mysql.createPool({
  host: env.DB_HOST || "127.0.0.1",
  port: Number(env.DB_PORT || 3306),
  socketPath: env.DB_SOCKET || undefined,
  ssl: env.DB_SSL_CA ? { ca: readFileSync(env.DB_SSL_CA), rejectUnauthorized: true } : undefined,
  serverPublicKey: env.DB_SERVER_KEY ? readFileSync(env.DB_SERVER_KEY) : undefined,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  connectionLimit: 10,
  queueLimit: 80,
  waitForConnections: true,
  connectTimeout: 6000,
  timezone: "Z",
  dateStrings: true,
  charset: "utf8mb4",
});

db.transaction = async function (work) {
  const tx = await db.getConnection();
  try {
    await tx.beginTransaction();
    const result = await work(tx);
    await tx.commit();
    return result;
  } catch (err) {
    await tx.rollback();
    throw err;
  } finally {
    tx.release();
  }
};
module.exports = db;
