const express = require("express");
const router = express.Router();
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const db = require("../database");

// API LOGIN
router.post("/login", (req, res) => {
  const { username, password } = req.body;

  // Cek apakah username ada di database
  db.query("SELECT * FROM users WHERE username = ?", [username], async (err, result) => {
    if (err) return res.status(500).json({ message: "Server error", error: err });
    if (result.length === 0) return res.status(404).json({ message: "Username tidak ditemukan" });

    const user = result[0];

    // ⚠️ karena password belum di-hash, kita cek langsung dulu:
    if (password !== user.password) {
      return res.status(401).json({ message: "Password salah" });
    }

    // Buat token (JWT)
    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: "1h" }
    );

    // Kirim hasil login
    res.json({
      message: "Login berhasil",
      token,
      role: user.role,
      username: user.username,
    });
  });
});

module.exports = router;
