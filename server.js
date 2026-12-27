// server.js (REVISI: export PDF/Excel, jam telat, tanggal WIB di dashboard)
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const bcrypt = require("bcrypt");
const app = express();
const PORT = process.env.PORT || 5000;
const db = require("./database");
const jwt = require("jsonwebtoken");
// ===============================
// GPS Settings
// ===============================
const kantorLat = -7.2903337000376665;
const kantorLng = 112.7174846711648;
const MAX_JARAK_METER = 10000;

function hitungJarak(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const toRad = (v) => (v * Math.PI) / 180;
  const φ1 = toRad(lat1),
    φ2 = toRad(lat2);
  const Δφ = toRad(lat2 - lat1),
    Δλ = toRad(lon2 - lon1);
  const a =
    Math.sin(Δφ / 2) ** 2 + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
// ===============================
// Helper waktu (zona WIB, tidak tergantung zona waktu server)
// ===============================
function waktuWIB(d) {
  const tanggal = d.toLocaleDateString("sv-SE", { timeZone: "Asia/Jakarta" }); // YYYY-MM-DD
  const jam = d.toLocaleTimeString("en-GB", {
    timeZone: "Asia/Jakarta",
    hour12: false,
  }); // HH:MM:SS
  return { tanggal, jam };
}
// selisih menit antara dua jam "HH:MM:SS" (b - a), dibulatkan ke bawah
function hitungMenit(a, b) {
  const det = (t) => {
    const [h, m, s] = t.split(":").map(Number);
    return h * 3600 + m * 60 + (s || 0);
  };
  return Math.floor((det(b) - det(a)) / 60);
}
// ===============================
// Middleware
// ===============================
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));
// ===============================
// VERIFIKASI TOKEN JWT
// ===============================
function verifikasiToken(req, res, next) {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({
      message: "Token tidak ditemukan. Silakan login kembali."
    });
  }

  const token = authHeader.split(" ")[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    req.user = decoded;
    next();

  } catch (error) {
    return res.status(401).json({
      message: "Token tidak valid atau sudah kedaluwarsa."
    });
  }
}

// ===============================
// KHUSUS ADMIN
// ===============================
function khususAdmin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({
      message: "Akses khusus admin."
    });
  }

  next();
}

// ===============================
// Database
// ===============================

// Standard JSON response wrapper
const ok = (res, data) => {
  if (!res.headersSent) res.json({ data });
};
const fail = (res, code, msg) => {
  if (!res.headersSent) res.status(code).json({ message: msg });
};

// ===============================
// LOGIN
// ===============================
app.post("/api/auth/login", async (req, res) => {
  const { username, password, role } = req.body;

  if (!username || !password || !role)
    return fail(res, 400, "Username, password, dan role wajib diisi");

  if (!["admin", "karyawan"].includes(role))
    return fail(res, 400, "Role tidak valid");

  if (!process.env.JWT_SECRET)
    return fail(res, 500, "Konfigurasi keamanan server belum tersedia");

  db.query(
    "SELECT * FROM users WHERE username = ?",
    [username],
    async (err, rows) => {
      if (err) {
      console.error("LOGIN DB ERROR:", err);
      return fail(res, 500, "DB error");
      }

      if (!rows || rows.length === 0)
        return fail(res, 401, "Username / password salah");

      const u = rows[0];

      if (Number(u.aktif) !== 1)
        return fail(res, 403, "Akun nonaktif. Hubungi admin.");

      if (u.role !== role)
        return fail(res, 403, "Akun tidak sesuai dengan halaman login");

      try {
        const cocok = await bcrypt.compare(password, u.password);

        if (!cocok)
          return fail(res, 401, "Username / password salah");

        if (u.role === "admin") {
          const token = jwt.sign(
            {
              id: u.id,
              username: u.username,
              role: u.role
            },
            process.env.JWT_SECRET,
            { expiresIn: "8h" }
          );

          return ok(res, {
            id: u.id,
            username: u.username,
            role: u.role,
            token
          });
        }

        db.query(
          "SELECT id_karyawan, nama FROM karyawan WHERE username = ?",
          [username],
         (err2, r2) => {
          if (err2) {
           console.error("LOGIN KARYAWAN DB ERROR:", err2);
           return fail(res, 500, "DB error");
         }

            if (!r2 || r2.length === 0)
              return fail(res, 404, "Data karyawan tidak ditemukan");

            const k = r2[0];

            const token = jwt.sign(
              {
                id: u.id,
                id_karyawan: k.id_karyawan,
                username: u.username,
                role: u.role
              },
              process.env.JWT_SECRET,
              { expiresIn: "8h" }
            );

            return ok(res, {
              id_karyawan: k.id_karyawan,
              nama: k.nama,
              role: u.role,
              username: u.username,
              token
            });
          }
        );

      } catch (error) {
        console.error("Kesalahan login:", error);
        return fail(res, 500, "Terjadi kesalahan server");
      }
    }
  );
});
// ===============================
// ABSEN MASUK
// ===============================
app.post("/api/absensi/masuk", (req, res) => {
  const { id_karyawan, latitude, longitude } = req.body;
  if (!id_karyawan || latitude == null || longitude == null)
    return fail(res, 400, "Data lokasi tidak lengkap");

  const now = new Date();
  const { tanggal, jam } = waktuWIB(now);

  // 08:36:59 masih wajar; mulai 08:37:00 dianggap terlambat
  const batasWajar = "08:36:00";
  const mulaiTelat = "08:37:00";
  const status = jam >= mulaiTelat ? "Terlambat" : "Tepat Waktu";
  const telat_menit =
    status === "Terlambat" ? Math.max(0, hitungMenit(batasWajar, jam)) : 0;

  const jarak = hitungJarak(latitude, longitude, kantorLat, kantorLng);
  if (jarak > MAX_JARAK_METER)
    return fail(res, 401, `Lokasi terlalu jauh (${Math.round(jarak)} m)`);

  db.query(
    "SELECT id_absensi FROM absensi WHERE id_karyawan=? AND tanggal=?",
    [id_karyawan, tanggal],
    (err, rows) => {
  if (err) {
    console.error("LOGIN DB ERROR:", err);
    return fail(res, 500, "DB error");
  }
      if (rows.length > 0) return fail(res, 400, "Sudah absen masuk hari ini");

      const lokasi = `${latitude}, ${longitude}`;
      db.query(
        "INSERT INTO absensi (id_karyawan,tanggal,jam_masuk,status,telat_menit,lokasi) VALUES (?,?,?,?,?,?)",
        [id_karyawan, tanggal, jam, status, telat_menit, lokasi],
        (err2, result) => {
          if (err2) return fail(res, 500, "Gagal menyimpan absensi");
          return ok(res, {
            message: "Absen masuk berhasil",
            jam_masuk: jam,
            status,
            telat_menit,
            jarak: Math.round(jarak) + " m",
            insertId: result && result.insertId ? result.insertId : null,
          });
        },
      );
    },
  );
});

// ===============================
// ABSEN PULANG
// ===============================
app.post("/api/absensi/pulang", (req, res) => {
  const { id_karyawan, latitude, longitude } = req.body;
  if (!id_karyawan) return fail(res, 400, "Data lokasi tidak lengkap");

  const now = new Date();
  const { tanggal, jam: jamKeluar } = waktuWIB(now);
  db.query(
    "SELECT * FROM absensi WHERE id_karyawan=? AND DATE(tanggal)=? ORDER BY id_absensi DESC LIMIT 1",
    [id_karyawan, tanggal],
    (err, rows) => {
      if (err) return fail(res, 500, "DB error");
      if (!rows || rows.length === 0)
        return fail(res, 400, "Belum absen masuk hari ini");

      const rec = rows[0];
      if (rec.jam_pulang) return fail(res, 400, "Sudah absen pulang hari ini");

      const jarak =
        latitude != null && longitude != null
          ? hitungJarak(latitude, longitude, kantorLat, kantorLng)
          : 0;
      if (latitude != null && longitude != null && jarak > MAX_JARAK_METER)
        return fail(res, 401, `Lokasi terlalu jauh (${Math.round(jarak)} m)`);

      let durasi = null;
      if (rec.jam_masuk) {
        const masuk = new Date(`${tanggal}T${rec.jam_masuk}`);
        const keluar = new Date(`${tanggal}T${jamKeluar}`);
        durasi = Math.floor((keluar - masuk) / 60000);
        if (isNaN(durasi) || durasi < 0) durasi = 0;
      }

      db.query(
        "UPDATE absensi SET jam_pulang=? WHERE id_absensi=?",
        [jamKeluar, rec.id_absensi],
        (err2) => {
          if (err2) return fail(res, 500, "Gagal update absensi");
          return ok(res, {
            message: "Absen pulang berhasil",
            jam_pulang: jamKeluar,
            durasi_kerja: durasi,
          });
        },
      );
    },
  );
});

// ===============================
// RIWAYAT KARYAWAN (ALL)
// ===============================
app.get("/api/absensi/riwayat/:id", (req, res) => {
  const sql = `
    SELECT id_absensi, id_karyawan, DATE(tanggal) AS tanggal,
    TIME(jam_masuk) AS jam_masuk, TIME(jam_pulang) AS jam_pulang,
    status, lokasi, telat_menit,
    CASE WHEN jam_pulang IS NULL THEN NULL
         WHEN TIME(jam_pulang) < '17:00:00' THEN 'Pulang Cepat' ELSE 'Pulang Normal' END AS status_pulang,
    CASE WHEN jam_pulang IS NULL OR jam_masuk IS NULL THEN NULL
         ELSE TIMESTAMPDIFF(MINUTE, CONCAT(tanggal,' ',jam_masuk), CONCAT(tanggal,' ',jam_pulang)) END AS durasi_kerja
    FROM absensi
    WHERE id_karyawan=?
    ORDER BY tanggal DESC
  `;
  db.query(sql, [req.params.id], (err, rows) => {
    if (err) {
      console.log("ERR riwayat:", err);
      return fail(res, 500, "DB error");
    }
    return ok(res, rows);
  });
});

// ===============================
// RIWAYAT PER HARI
// ===============================
app.get("/api/absensi/riwayat-hari/:id/:tanggal", (req, res) => {
  const sql = `
    SELECT id_absensi, id_karyawan, DATE(tanggal) AS tanggal,
    TIME(jam_masuk) AS jam_masuk, TIME(jam_pulang) AS jam_pulang,
    status, lokasi, telat_menit,
    CASE WHEN jam_pulang IS NULL THEN NULL
         WHEN TIME(jam_pulang) < '17:00:00' THEN 'Pulang Cepat' ELSE 'Pulang Normal' END AS status_pulang,
    CASE WHEN jam_pulang IS NULL OR jam_masuk IS NULL THEN NULL
         ELSE TIMESTAMPDIFF(MINUTE, CONCAT(tanggal,' ',jam_masuk), CONCAT(tanggal,' ',jam_pulang)) END AS durasi_kerja
    FROM absensi
    WHERE id_karyawan=? AND DATE(tanggal)=?
    ORDER BY tanggal DESC
  `;
  db.query(sql, [req.params.id, req.params.tanggal], (err, rows) => {
    if (err) {
      console.log("ERR riwayat-hari:", err);
      return fail(res, 500, "DB error");
    }
    return ok(res, rows);
  });
});

// ===============================
// RIWAYAT PER BULAN
// ===============================
app.get("/api/absensi/riwayat-bulan/:id/:tahun/:bulan", (req, res) => {
  const sql = `
    SELECT id_absensi, id_karyawan, DATE(tanggal) AS tanggal,
    TIME(jam_masuk) AS jam_masuk, TIME(jam_pulang) AS jam_pulang,
    status, lokasi, telat_menit,
    CASE WHEN jam_pulang IS NULL THEN NULL
         WHEN TIME(jam_pulang) < '17:00:00' THEN 'Pulang Cepat' ELSE 'Pulang Normal' END AS status_pulang,
    CASE WHEN jam_pulang IS NULL OR jam_masuk IS NULL THEN NULL
         ELSE TIMESTAMPDIFF(MINUTE, CONCAT(tanggal,' ',jam_masuk), CONCAT(tanggal,' ',jam_pulang)) END AS durasi_kerja
    FROM absensi
    WHERE id_karyawan=? 
      AND YEAR(tanggal)=? 
      AND MONTH(tanggal)=?
    ORDER BY tanggal DESC
  `;
  db.query(
    sql,
    [req.params.id, req.params.tahun, req.params.bulan],
    (err, rows) => {
      if (err) {
        console.log("ERR riwayat-bulan:", err);
        return fail(res, 500, "DB error");
      }
      return ok(res, rows);
    },
  );
});

// ===============================
// RIWAYAT PER TAHUN
// ===============================
app.get("/api/absensi/riwayat-tahun/:id/:tahun", (req, res) => {
  const sql = `
    SELECT id_absensi, id_karyawan, DATE(tanggal) AS tanggal,
    TIME(jam_masuk) AS jam_masuk, TIME(jam_pulang) AS jam_pulang,
    status, lokasi, telat_menit,
    CASE WHEN jam_pulang IS NULL THEN NULL
         WHEN TIME(jam_pulang) < '17:00:00' THEN 'Pulang Cepat' ELSE 'Pulang Normal' END AS status_pulang,
    CASE WHEN jam_pulang IS NULL OR jam_masuk IS NULL THEN NULL
         ELSE TIMESTAMPDIFF(MINUTE, CONCAT(tanggal,' ',jam_masuk), CONCAT(tanggal,' ',jam_pulang)) END AS durasi_kerja
    FROM absensi
    WHERE id_karyawan=? 
      AND YEAR(tanggal)=?
    ORDER BY tanggal DESC
  `;
  db.query(sql, [req.params.id, req.params.tahun], (err, rows) => {
    if (err) {
      console.log("ERR riwayat-tahun:", err);
      return fail(res, 500, "DB error");
    }
    return ok(res, rows);
  });
});

// ===============================
// REKAP PER BULAN
// ===============================
app.get("/api/absensi/rekap/bulan/:tahun/:bulan/:id", (req, res) => {
  const sql = `
    SELECT 
      SUM(CASE WHEN status='Tepat Waktu' THEN 1 ELSE 0 END) AS hadir,
      SUM(CASE WHEN status='Terlambat' THEN 1 ELSE 0 END) AS terlambat,
      SUM(telat_menit) AS total_telat,
      COUNT(*) AS total_data
    FROM absensi 
    WHERE id_karyawan=? AND YEAR(tanggal)=? AND MONTH(tanggal)=?
  `;
  db.query(
    sql,
    [req.params.id, req.params.tahun, req.params.bulan],
    (err, rows) => {
      if (err) {
        console.log("ERR rekap bulan:", err);
        return fail(res, 500, "DB error");
      }
      return ok(res, rows[0] || {});
    },
  );
});

// ===============================
// REKAP PER TAHUN
// ===============================
app.get("/api/absensi/rekap/tahun/:tahun/:id", (req, res) => {
  const sql = `
    SELECT 
      SUM(CASE WHEN status='Tepat Waktu' THEN 1 ELSE 0 END) AS hadir,
      SUM(CASE WHEN status='Terlambat' THEN 1 ELSE 0 END) AS terlambat,
      SUM(telat_menit) AS total_telat,
      COUNT(*) AS total_data
    FROM absensi 
    WHERE id_karyawan=? AND YEAR(tanggal)=?
  `;
  db.query(sql, [req.params.id, req.params.tahun], (err, rows) => {
    if (err) {
      console.log("ERR rekap tahun:", err);
      return fail(res, 500, "DB error");
    }
    return ok(res, rows[0] || {});
  });
});

// ===============================
// DASHBOARD ADMIN (pakai tanggal WIB, bukan CURDATE() server)
// ===============================
app.get("/api/admin/total-karyawan", verifikasiToken, khususAdmin, (req, res) => {
  db.query("SELECT COUNT(*) AS total FROM karyawan", (err, rows) => {
    if (err) return res.status(500).json({ total: 0 });
    res.json({ total: rows[0].total });
  });
});
app.get("/api/admin/hadir-hari-ini", verifikasiToken, khususAdmin, (req, res) => {
  const { tanggal } = waktuWIB(new Date());
  db.query(
    "SELECT COUNT(*) AS total FROM absensi WHERE DATE(tanggal) = ?",
    [tanggal],
    (err, rows) => {
      if (err) return res.status(500).json({ total: 0 });
      res.json({ total: rows[0].total });
    },
  );
});
app.get("/api/admin/terlambat-hari-ini", verifikasiToken, khususAdmin, (req, res) => {
  const { tanggal } = waktuWIB(new Date());
  db.query(
    "SELECT COUNT(*) AS total FROM absensi WHERE DATE(tanggal) = ? AND telat_menit > 0",
    [tanggal],
    (err, rows) => {
      if (err) return res.status(500).json({ total: 0 });
      res.json({ total: rows[0].total });
    },
  );
});
app.get("/api/admin/total-cuti",verifikasiToken, khususAdmin, (req, res) => {
  db.query("SELECT COUNT(*) AS total FROM cuti", (err, rows) => {
    if (err) return res.status(500).json({ total: 0 });
    res.json({ total: rows[0].total });
  });
});

// ===============================
// ADMIN: daftar karyawan
// ===============================
app.get("/api/admin/karyawan", verifikasiToken, khususAdmin, (req, res) => {
  const sql = `
    SELECT 
      k.id_karyawan,
      k.nama,
      k.username,
      u.role,
      IFNULL(u.aktif, 1) AS aktif,
      k.jabatan,
      DATE_FORMAT(k.tanggal_gabung, '%Y-%m-%d') AS tanggal_gabung
    FROM karyawan k
    LEFT JOIN users u ON k.username = u.username
  `;
db.query(sql, (err, rows) => {
  if (err) {
    console.error("ERROR DATA KARYAWAN:", err);
    return res.status(500).json({
      message: "DB error"
    });
  }

  res.json({ data: rows });
});
});
// ===============================
// ADMIN: TAMBAH KARYAWAN
// ===============================
app.post("/api/admin/karyawan/tambah", verifikasiToken, khususAdmin, async (req, res) => {
  const { username, password, role, nama, jabatan, tanggal_gabung } = req.body;

  if (!username || !password || !role || !nama)
    return res.status(400).json({ message: "Lengkapi semua field" });

  if (role !== "karyawan")
    return res.status(400).json({ message: "Role harus karyawan" });

  try {
    const passwordHash = await bcrypt.hash(password, 10);

    const tglGabung =
      /^\d{4}-\d{2}-\d{2}$/.test(tanggal_gabung || "")
        ? tanggal_gabung
        : waktuWIB(new Date()).tanggal;

    db.query(
      "INSERT INTO users (username, password, role) VALUES (?,?,?)",
      [username, passwordHash, role],
      (err) => {
        if (err) {
          return res.status(500).json({ message: "Gagal simpan users" });
        }

        db.query(
          "INSERT INTO karyawan (nama, username, jabatan, tanggal_gabung) VALUES (?,?,?,?)",
          [nama, username, jabatan || null, tglGabung],
          (err2) => {
            if (err2) {
              return res.status(500).json({
                message: "Gagal simpan karyawan",
              });
            }

            res.json({ message: "Karyawan berhasil ditambahkan" });
          }
        );
      }
    );
  } catch (error) {
    console.error("Kesalahan hash password:", error);
    res.status(500).json({ message: "Terjadi kesalahan server" });
  }
});
// DELETE KARYAWAN
app.delete("/api/admin/karyawan/delete/:id", verifikasiToken, khususAdmin, (req, res) => {
  const id = req.params.id;

  db.query(
    "SELECT username FROM karyawan WHERE id_karyawan=?",
    [id],
    (err, rows) => {
      if (err || rows.length === 0)
        return res.status(500).json({ message: "Karyawan tidak ditemukan" });

      const uname = rows[0].username;

      db.query("DELETE FROM users WHERE username=?", [uname]);

      db.query("DELETE FROM karyawan WHERE id_karyawan=?", [id], (err2) => {
        if (err2) return res.status(500).json({ message: "Gagal hapus" });
        res.json({ message: "Karyawan berhasil dihapus" });
      });
    },
  );
});
//update//
app.put("/api/admin/karyawan/update/:id", verifikasiToken, khususAdmin, async (req, res) => {
  const { username, password, role, aktif } = req.body;
  const id = req.params.id;

  // password baru harus di-hash, sama seperti saat tambah karyawan (login memakai bcrypt)
  let passwordHash = null;
  try {
    if (password) passwordHash = await bcrypt.hash(password, 10);
  } catch (e) {
    return res.status(500).json({ message: "Terjadi kesalahan server" });
  }

  db.query(
    "SELECT username FROM karyawan WHERE id_karyawan=?",
    [id],
    (err, rows) => {
      if (err || rows.length === 0)
        return res.status(404).json({ message: "Karyawan tidak ditemukan" });

      const oldUsername = rows[0].username;

      // susun kolom yang diubah (password & aktif hanya jika dikirim)
      const sets = ["username=?", "role=?"];
      const params = [username, role];
      if (password) {
        sets.push("password=?");
        params.push(passwordHash);
      }
      if (aktif !== undefined) {
        sets.push("aktif=?");
        params.push(Number(aktif) ? 1 : 0);
      }
      params.push(oldUsername);

      db.query(
        `UPDATE users SET ${sets.join(", ")} WHERE username=?`,
        params,
        (err2) => {
          if (err2)
            return res.status(500).json({ message: "Gagal update users" });

          db.query(
            "UPDATE karyawan SET username=? WHERE id_karyawan=?",
            [username, id],
            (err3) => {
              if (err3)
                return res
                  .status(500)
                  .json({ message: "Gagal update karyawan" });
              res.json({ message: "Karyawan berhasil diperbarui" });
            },
          );
        },
      );
    },
  );
});

// ===============================
// ADMIN: UBAH JABATAN KARYAWAN
// ===============================
app.put("/api/admin/karyawan/jabatan/:id", verifikasiToken, khususAdmin, (req, res) => {
  const jabatan = (req.body.jabatan || "").trim() || null;
  db.query(
    "UPDATE karyawan SET jabatan=? WHERE id_karyawan=?",
    [jabatan, req.params.id],
    (err) => {
      if (err) return res.status(500).json({ message: "Gagal mengubah jabatan" });
      res.json({ message: "Jabatan diperbarui" });
    },
  );
});

// ===============================
// ADMIN: AKTIFKAN / NONAKTIFKAN AKUN
// ===============================
app.put("/api/admin/karyawan/status/:id", verifikasiToken, khususAdmin, (req, res) => {
  const aktif = Number(req.body.aktif) ? 1 : 0;

  db.query(
    "SELECT username FROM karyawan WHERE id_karyawan=?",
    [req.params.id],
    (err, rows) => {
      if (err || rows.length === 0)
        return res.status(404).json({ message: "Karyawan tidak ditemukan" });

      db.query(
        "UPDATE users SET aktif=? WHERE username=?",
        [aktif, rows[0].username],
        (err2) => {
          if (err2)
            return res.status(500).json({ message: "Gagal mengubah status" });
          res.json({
            message: aktif ? "Akun diaktifkan" : "Akun dinonaktifkan",
          });
        },
      );
    },
  );
});

// ===============================
// ADMIN - DATA ABSENSI
// ===============================
app.get("/api/admin/absensi", verifikasiToken, khususAdmin, (req, res) => {
  const sql = `
    SELECT a.id_absensi, a.id_karyawan,
           k.nama AS nama_karyawan,
           DATE(a.tanggal) AS tanggal,
           TIME(a.jam_masuk) AS jam_masuk,
           TIME(a.jam_pulang) AS jam_pulang,
           a.status,
           CASE 
             WHEN a.jam_pulang IS NULL THEN NULL
             WHEN TIME(a.jam_pulang) < '17:00:00' THEN 'Pulang Cepat'
             ELSE 'Pulang Normal'
           END AS status_pulang,
           a.telat_menit
    FROM absensi a
    JOIN karyawan k ON a.id_karyawan = k.id_karyawan
    ORDER BY a.tanggal DESC
  `;

  db.query(sql, (err, rows) => {
    if (err) {
      console.error("SQL ERROR ABSENSI ADMIN:", err);
      return res.status(500).json({ message: "DB error" });
    }
    return res.json({ data: rows });
  });
});

// ===============================
// ADMIN - EXPORT PDF & EXCEL (lihat laporan.js)
// ===============================
require("./laporan")(app, db, verifikasiToken, khususAdmin);

// ===============================
// KARYAWAN - AJUKAN CUTI
// ===============================
app.post("/api/cuti/ajukan", verifikasiToken, (req, res) => {
  const {
    id_karyawan,
    alasan,
    tanggal_mulai,
    tanggal_selesai,
    keterangan,
    link_pendukung,
  } = req.body;

  if (!id_karyawan || !alasan || !tanggal_mulai || !tanggal_selesai) {
    return res.status(400).json({ message: "Lengkapi semua field wajib" });
  }

  const sql = `
    INSERT INTO cuti (id_karyawan, alasan, keterangan, tanggal_mulai, tanggal_selesai, link_pendukung, status)
    VALUES (?, ?, ?, ?, ?, ?, 'Menunggu')
  `;

  db.query(
    sql,
    [
      id_karyawan,
      alasan,
      keterangan || alasan,
      tanggal_mulai,
      tanggal_selesai,
      link_pendukung || null,
    ],
    (err) => {
      if (err) {
        console.log("CUTI INSERT ERROR:", err);
        return res.status(500).json({ message: "Gagal mengajukan cuti" });
      }
      res.json({ message: "Pengajuan cuti berhasil dikirim" });
    },
  );
});

// =============================
// API ADMIN – DATA CUTI
// =============================
app.get("/api/admin/cuti", verifikasiToken, khususAdmin, (req, res) => {
  const sql = `
    SELECT 
      c.id_cuti,
      c.id_karyawan,
      k.nama AS nama_karyawan,
      c.alasan,
      c.keterangan,
      c.tanggal_mulai,
      c.tanggal_selesai,
      c.link_pendukung,
      c.status
    FROM cuti c
    JOIN karyawan k ON c.id_karyawan = k.id_karyawan
    ORDER BY c.id_cuti DESC
  `;

  db.query(sql, (err, rows) => {
    if (err) {
      console.log("CUTI ERROR:", err);
      return res.status(500).json({ message: "Gagal mengambil data cuti" });
    }
    res.json({ data: rows });
  });
});

// =============================
// API ADMIN – SETUJUI CUTI / TIDAK
// =============================
app.put("/api/admin/cuti/update/:id", verifikasiToken, khususAdmin, (req, res) => {
  const { status } = req.body;

  db.query(
    "UPDATE cuti SET status=? WHERE id_cuti=?",
    [status, req.params.id],
    (err) => {
      if (err)
        return res.status(500).json({ message: "Gagal mengubah status" });
      res.json({ message: "Status cuti diperbarui" });
    },
  );
});

// ===============================
// START SERVER
// ===============================
app.listen(PORT, () => console.log(`🚀 Server berjalan di port ${PORT}`));
