/* ============================================================
   app.js — fungsi bersama (sesi, API, notifikasi, grafik)
   ============================================================ */
const API = "https://presensi-wina.web.kodingyuk.id/api";

function getSession(){
  return {
    id: Number(sessionStorage.getItem("id_karyawan")) || 1,
    nama: sessionStorage.getItem("nama") || sessionStorage.getItem("username") || "Karyawan",
    role: sessionStorage.getItem("role") || "karyawan"
  };
}
function logout(){ sessionStorage.clear(); localStorage.removeItem("user"); window.location.href = "index.html"; }

function tanggalWIB(){
  return new Date().toLocaleDateString("id-ID",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"Asia/Jakarta"});
}
const isoDay = d => (d||"").toString().slice(0,10);
const shortDay = iso => { const [y,m,d]=iso.split("-"); return `${d}/${m}`; };

async function fetchRiwayat(id){
  try{
    const r = await fetch(`${API}/absensi/riwayat/${id}`);
    const j = await r.json();
    const rows = Array.isArray(j) ? j : (j.data || []);
    return { rows: rows.map(x => ({...x, tanggal: isoDay(x.tanggal)})), live:true };
  }catch(e){ return { rows:[], live:false }; }
}
const isLate = r => (r.status||"").toLowerCase().includes("terlambat") || (r.telat_menit||0) > 0;

/* ---------- NOTIFIKASI (dibuat otomatis dari data presensi) ---------- */
function buildNotifs(rows){
  const out = [];
  const todayIso = new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"});
  const today = rows.find(r => r.tanggal === todayIso);

  if(!today) out.push({tipe:"info",judul:"Belum absen masuk hari ini",pesan:"Jangan lupa lakukan presensi masuk di menu Absensi."});
  else{
    if(isLate(today)) out.push({tipe:"bad",judul:"Anda terlambat hari ini",pesan:`Masuk pukul ${today.jam_masuk||"-"} — terlambat ${today.telat_menit||0} menit.`});
    else out.push({tipe:"ok",judul:"Absen masuk tepat waktu",pesan:`Tercatat pukul ${today.jam_masuk||"-"}. Terima kasih!`});
    if(!today.jam_pulang) out.push({tipe:"info",judul:"Belum absen pulang",pesan:"Lakukan presensi pulang setelah jam kerja selesai."});
  }
  const bulan = todayIso.slice(0,7);
  const lateMonth = rows.filter(r => r.tanggal.startsWith(bulan) && isLate(r)).length;
  if(lateMonth >= 3) out.push({tipe:"warn",judul:`Terlambat ${lateMonth}x bulan ini`,pesan:"Usahakan datang lebih awal agar kehadiran tetap baik."});

  rows.filter(r => r.tanggal !== todayIso && isLate(r)).slice(0,3)
      .forEach(r => out.push({tipe:"warn",judul:`Terlambat pada ${shortDay(r.tanggal)}`,pesan:`Keterlambatan ${r.telat_menit||0} menit.`}));
  return out;
}
function notifHTML(list){
  if(!list.length) return '<div class="empty">Tidak ada notifikasi.</div>';
  return list.map(n=>`<div class="notif-item ${n.tipe}"><span class="dot"></span><div><div class="t">${n.judul}</div><div class="m">${n.pesan}</div></div></div>`).join("");
}
/* Lonceng di topbar (semua halaman karyawan) */
async function initBell(rows){
  const bar = document.querySelector(".topbar"); if(!bar || document.getElementById("bell")) return;
  const list = buildNotifs(rows);
  const unread = list.filter(n=>n.tipe!=="ok").length;
  const wrap = document.createElement("div");
  wrap.id="bell"; wrap.className="bell"; wrap.innerHTML = `🔔${unread?`<span class="badge">${unread}</span>`:""}<div class="bell-menu"><h4>Notifikasi</h4>${notifHTML(list)}</div>`;
  wrap.addEventListener("click",e=>{ e.stopPropagation(); wrap.querySelector(".bell-menu").classList.toggle("open"); });
  document.addEventListener("click",()=>wrap.querySelector(".bell-menu").classList.remove("open"));
  wrap.querySelector(".bell-menu").addEventListener("click",e=>e.stopPropagation());
  bar.insertBefore(wrap, bar.firstChild);
  return list;
}

/* ---------- GRAFIK BATANG (tanpa library) ---------- */
function renderBars(el, labels, series){
  const max = Math.max(1, ...series.flatMap(s=>s.data));
  el.innerHTML = labels.map((_,i)=>`<div class="col"><div class="bars">${
    series.map(s=>`<div class="bar" style="height:${(s.data[i]/max)*100}%;background:${s.color}" data-v="${s.nama}: ${s.data[i]}"></div>`).join("")
  }</div></div>`).join("");
  const lb = el.nextElementSibling; if(lb) lb.innerHTML = labels.map(l=>`<span>${l}</span>`).join("");
}

/* ---------- UTIL ADMIN ---------- */
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

function toast(msg, type="success"){
  let t = document.getElementById("toast");
  if(!t){ t = document.createElement("div"); t.id="toast"; t.className="toast"; document.body.appendChild(t); }
  t.textContent = msg; t.className = "toast show " + type;
  setTimeout(()=> t.className = "toast", 3500);
}
function randomPassword(len=8){
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  const a = new Uint32Array(len); crypto.getRandomValues(a);
  return [...a].map(n => chars[n % chars.length]).join("");
}
/* Halaman admin hanya untuk role admin (pengamanan sebenarnya tetap harus di server) */
if (location.pathname.includes("dashboard_admin") && sessionStorage.getItem("role") !== "admin") {
  window.location.replace("login_admin.html");
}


/* ---------- RIWAYAT (dipakai halaman karyawan & admin) ---------- */
const bulanIni = () => new Date().toLocaleDateString("sv-SE",{timeZone:"Asia/Jakarta"}).slice(0,7);
function tglIndo(iso){
  if(!iso) return "-";
  const [y,m,d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y,m-1,d)).toLocaleDateString("id-ID",{weekday:"short",day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
}
const jamPendek = j => j ? String(j).slice(0,5) : "-";
/* Satu badge status: Tepat Waktu / Terlambat (N menit) / - */
function statusBadge(r){
  if(!r.jam_masuk && !r.status) return '<span class="badge-s none">-</span>';
  if(isLate(r)){
    const m = r.telat_menit || 0;
    return `<span class="badge-s late">Terlambat${m ? " " + m + " mnt" : ""}</span>`;
  }
  return '<span class="badge-s ok">Tepat Waktu</span>';
}
function ringkasanHTML(rows){
  const telat = rows.filter(isLate).length;
  return `<div class="box ok"><span>Tepat Waktu</span><b>${rows.length - telat}</b></div>
          <div class="box late"><span>Terlambat</span><b>${telat}</b></div>
          <div class="box"><span>Total Hari</span><b>${rows.length}</b></div>`;
}
// Daftar jabatan karyawan. Ubah di sini kalau ada jabatan baru.
const JABATAN_LIST = ["Customer Service", "Staff Marketing", "Admin Keuangan", "Admin Operasional", "Supir", "Kernet", "Staff Gudang"];