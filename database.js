const mysql = require("mysql2");
require("dotenv").config();

const db = mysql.createConnection({
  host: process.env.TIDB_HOST,
  port: Number(process.env.TIDB_PORT || 4000),
  user: process.env.TIDB_USER,
  password: process.env.TIDB_PASSWORD,
  database: process.env.TIDB_DATABASE,
  ssl: process.env.TIDB_ENABLE_SSL === "true"
    ? { minVersion: "TLSv1.2" }
    : undefined
});

db.connect((err) => {
  if (err) {
    console.error("❌ Koneksi database gagal:", err.message);
  } else {
    console.log("✅ Koneksi TiDB Cloud berhasil");
  }
});

module.exports = db;