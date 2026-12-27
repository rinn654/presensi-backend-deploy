const express = require("express");
const router = express.Router();
const db = require("../database");

// Koordinat kantor
const kantorLat = -7.2903337000376665;
const kantorLng = 112.7174846711648;

// Rumus jarak
function hitungJarak(lat1, lon1, lat2, lon2) {
    const R = 6371e3; 
    const toRad = (v) => v * Math.PI / 180;

    const φ1 = toRad(lat1);
    const φ2 = toRad(lat2);
    const Δφ = toRad(lat2 - lat1);
    const Δλ = toRad(lon2 - lon1);

    const a = Math.sin(Δφ/2)**2 +
              Math.cos(φ1) * Math.cos(φ2) *
              Math.sin(Δλ/2)**2;

    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));

    return R * c;
}

// API ABSEN MASUK
router.post("/masuk", (req, res) => {
    const { id_karyawan, status, latitude, longitude } = req.body;

    if (!id_karyawan || !latitude || !longitude) {
        return res.status(400).json({ message: "Data lokasi tidak lengkap." });
    }

    const tanggal = new Date().toISOString().slice(0, 10);
    const jam_masuk = new Date().toTimeString().slice(0, 8);

    // Hitung jarak lokasi ke kantor
    const jarak = hitungJarak(latitude, longitude, kantorLat, kantorLng);

    if (jarak > 50) {
        return res.status(401).json({
            message: "ABSEN DITOLAK: Anda berada di luar area kantor!",
            jarak: Math.round(jarak) + " meter"
        });
    }

    // Cek apakah sudah absen hari ini
    const checkSql = "SELECT * FROM absensi WHERE id_karyawan = ? AND tanggal = ?";
    db.query(checkSql, [id_karyawan, tanggal], (err, result) => {
        if (err) return res.status(500).json({ message: "Gagal cek absensi" });

        if (result.length > 0) {
            return res.status(400).json({ message: "Anda sudah absen hari ini!" });
        }

        // Simpan absensi
        const lokasi = `${latitude}, ${longitude}`;
        const insertSql =
            "INSERT INTO absensi (id_karyawan, tanggal, jam_masuk, status, lokasi) VALUES (?, ?, ?, ?, ?)";

        db.query(insertSql, [id_karyawan, tanggal, jam_masuk, status, lokasi], (err2) => {
            if (err2) return res.status(500).json({ message: "Gagal menyimpan absensi" });

            res.json({
                message: "Absen masuk berhasil!",
                jam_masuk,
                lokasi,
                jarak: Math.round(jarak) + " meter"
            });
        });
    });
});

module.exports = router;
