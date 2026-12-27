// laporan.js — export PDF & Excel absensi (admin), dikelompokkan per karyawan
// Dipanggil dari server.js:  require("./laporan")(app, db);
//
// Parameter URL (sama dengan filter di halaman Data Absensi, semuanya opsional):
//   ?bulan=2026-12          -> satu bulan (kosong = semua waktu)
//   &nama=Fatma Mustika     -> satu karyawan saja (kosong = semua karyawan)
const ExcelJS = require("exceljs");
const PDFDocument = require("pdfkit");

const BULAN = ["Januari","Februari","Maret","April","Mei","Juni","Juli","Agustus","September","Oktober","November","Desember"];
const reBln = /^\d{4}-(0[1-9]|1[0-2])$/;

// 135 menit -> "2 jam 15 menit" ; 0 -> "-"
function formatTelat(m) {
  m = Number(m) || 0;
  if (m <= 0) return "-";
  const j = Math.floor(m / 60), s = m % 60;
  return j ? `${j} jam ${s} menit` : `${m} menit`;
}

// Rentang laporan: ikut filter bulan di halaman. Tanpa bulan = semua waktu.
function tentukanRentang(q) {
  if (!reBln.test(q.bulan || "")) return { dari: null, sampai: null, label: "Semua Waktu" };
  const [y, m] = q.bulan.split("-").map(Number);
  const akhir = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { dari: `${q.bulan}-01`, sampai: `${q.bulan}-${String(akhir).padStart(2, "0")}`, label: `${BULAN[m - 1]} ${y}` };
}

module.exports = function (app, db, verifikasiToken, khususAdmin) {
  // Ambil data lalu kelompokkan per karyawan (urut nama, lalu tanggal)
  function ambilData(q, cb) {
    const r = tentukanRentang(q);
    let sql = `
      SELECT k.nama,
             DATE_FORMAT(a.tanggal,'%Y-%m-%d') AS tanggal,
             TIME_FORMAT(a.jam_masuk,'%H:%i') AS jam_masuk,
             TIME_FORMAT(a.jam_pulang,'%H:%i') AS jam_pulang,
             a.status, IFNULL(a.telat_menit,0) AS telat_menit
      FROM absensi a JOIN karyawan k ON a.id_karyawan = k.id_karyawan
      WHERE 1=1`;
    const p = [];
    if (r.dari) { sql += " AND DATE(a.tanggal) BETWEEN ? AND ?"; p.push(r.dari, r.sampai); }
    if (q.nama) { sql += " AND k.nama = ?"; p.push(q.nama); }
    sql += " ORDER BY k.nama ASC, a.tanggal ASC, a.jam_masuk ASC";
    db.query(sql, p, (err, rows) => {
      if (err) return cb(err);
      const map = new Map();
      rows.forEach((x) => {
        if (!map.has(x.nama)) map.set(x.nama, []);
        map.get(x.nama).push(x);
      });
      const grup = [...map].map(([nama, items]) => ({
        nama,
        items,
        hari: items.length,
        terlambat: items.filter((i) => i.telat_menit > 0).length,
        menit: items.reduce((s, i) => s + (i.telat_menit || 0), 0),
      }));
      cb(null, { grup, label: r.label });
    });
  }
  const ringkasan = (g) =>
    `Hadir: ${g.hari} hari   |   Terlambat: ${g.terlambat} kali   |   Total telat: ${formatTelat(g.menit)}`;

  // ---------- EXCEL ----------
  app.get("/api/admin/export-excel", verifikasiToken, khususAdmin, (req, res) => {
    ambilData(req.query, async (err, data) => {
      if (err) { console.error("EXPORT EXCEL:", err); return res.status(500).json({ message: "DB error" }); }
      try {
        const wb = new ExcelJS.Workbook();
        const ws = wb.addWorksheet("Laporan Absensi");
        [6, 14, 12, 12, 16, 20].forEach((w, i) => (ws.getColumn(i + 1).width = w));
        ws.mergeCells("A1:F1");
        ws.getCell("A1").value = "Laporan Absensi " + data.label;
        ws.getCell("A1").font = { bold: true, size: 14 };

        if (!data.grup.length) ws.addRow(["", "Tidak ada data pada periode ini"]);
        data.grup.forEach((g) => {
          ws.addRow([]);
          const h = ws.addRow([g.nama]);
          ws.mergeCells(`A${h.number}:F${h.number}`);
          h.font = { bold: true, color: { argb: "FFFFFFFF" } };
          h.getCell(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E79" } };
          const t = ws.addRow(["No", "Tanggal", "Masuk", "Pulang", "Status", "Telat"]);
          t.font = { bold: true };
          g.items.forEach((r, i) =>
            ws.addRow([i + 1, r.tanggal, r.jam_masuk || "-", r.jam_pulang || "-", r.status || "-", formatTelat(r.telat_menit)])
          );
          const s = ws.addRow([ringkasan(g)]);
          ws.mergeCells(`A${s.number}:F${s.number}`);
          s.font = { bold: true };
        });

        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        res.setHeader("Content-Disposition", 'attachment; filename="laporan_absensi.xlsx"');
        await wb.xlsx.write(res);
        res.end();
      } catch (e) {
        console.error("EXPORT EXCEL:", e);
        if (!res.headersSent) res.status(500).json({ message: "Gagal membuat Excel" });
      }
    });
  });

  // ---------- PDF ----------
  app.get("/api/admin/export-pdf", verifikasiToken, khususAdmin, (req, res) => {
    ambilData(req.query, (err, data) => {
      if (err) { console.error("EXPORT PDF:", err); return res.status(500).json({ message: "DB error" }); }
      try {
        const doc = new PDFDocument({ size: "A4", margin: 36 });
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", 'attachment; filename="laporan_absensi.pdf"');
        doc.pipe(res); // pipe DULU, baru menulis

        const x0 = 36, lebar = 523;
        const cols = [["No", 28], ["Tanggal", 80], ["Masuk", 55], ["Pulang", 55], ["Status", 100], ["Telat", 150]];
        const baris = (vals, bold) => {
          let x = x0; const y = doc.y;
          doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(9);
          cols.forEach(([, w], c) => { doc.text(String(vals[c]), x, y, { width: w - 4, lineBreak: false }); x += w; });
          doc.y = y + 14;
        };

        doc.font("Helvetica-Bold").fontSize(14).text("Laporan Absensi " + data.label, x0, 36, { align: "center", width: lebar });
        doc.moveDown(1);
        if (!data.grup.length) doc.font("Helvetica").fontSize(10).text("Tidak ada data pada periode ini.", x0);

        data.grup.forEach((g) => {
          if (doc.y > 700) doc.addPage();
          doc.moveDown(0.6);
          doc.font("Helvetica-Bold").fontSize(11).text(g.nama, x0, doc.y);
          doc.moveTo(x0, doc.y + 1).lineTo(x0 + lebar, doc.y + 1).stroke();
          doc.y += 6;
          baris(cols.map((c) => c[0]), true);
          g.items.forEach((r, i) => {
            if (doc.y > 780) { doc.addPage(); baris(cols.map((c) => c[0]), true); }
            baris([i + 1, r.tanggal, r.jam_masuk || "-", r.jam_pulang || "-", r.status || "-", formatTelat(r.telat_menit)], false);
          });
          doc.font("Helvetica-Bold").fontSize(9).text(ringkasan(g), x0, doc.y + 2);
          doc.y += 12;
        });
        doc.end();
      } catch (e) {
        console.error("EXPORT PDF:", e);
        if (!res.headersSent) res.status(500).json({ message: "Gagal membuat PDF" });
      }
    });
  });
};
