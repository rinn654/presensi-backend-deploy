const mysql = require("mysql2");
require("dotenv").config();

const db = mysql.createPool({
  host: process.env.TIDB_HOST,
  port: Number(process.env.TIDB_PORT || 4000),
  user: process.env.TIDB_USER,
  password: process.env.TIDB_PASSWORD,
  database: process.env.TIDB_DATABASE,

  ssl: process.env.TIDB_ENABLE_SSL === "true"
    ? { minVersion: "TLSv1.2" }
    : undefined,

  waitForConnections: true,
  connectionLimit: 5,
  queueLimit: 0,
  connectTimeout: 20000,
  dateStrings: true // tanggal dikirim sebagai teks YYYY-MM-DD, tidak bergeser karena zona waktu
});

db.getConnection((err, connection) => {
  if (err) {
    console.error("❌ Koneksi TiDB Cloud gagal:", err.message);
    return;
  }

  console.log("✅ Koneksi TiDB Cloud berhasil");
  connection.release();
});

module.exports = db;