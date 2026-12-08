/**
 * KONFIGURASI SISTEM INFORMASI MANAJEMEN FPMIPA
 */
const CONFIG = {
  ADMIN_EMAIL: 'naufalzahid@upi.edu',
  CS_EMAIL: 'naufalzahid@upi.edu', // Ganti ke email resmi Kurikuratorium FPMIPA sebelum go-live (atau atur via Script Property CS_EMAIL)
  GOOGLE_CLIENT_ID: '859255874202-1valn51bk1t27beab0cmk6ovhcpbhhmi.apps.googleusercontent.com',
  ALLOWED_DOMAIN: 'upi.edu',
  COOLDOWN_MINUTES: 5,
  MAX_SUBMISSIONS_PER_DAY: 2,
  TIMEZONE: 'Asia/Jakarta'
};

// Nama Sheet
const SHEET_PENGAJUAN = 'Pengajuan';
const SHEET_TANGGUNGAN = 'Master Tanggungan';
const SHEET_MAHASISWA = 'Master Mahasiswa';
const SHEET_TIKET_CS = 'Tiket_CS';

/**
 * Membaca konfigurasi sensitif & ID resource dari Script Properties Google Apps Script
 * (Project Settings -> Script Properties) agar tidak hardcoded di repository publik.
 */
function getScriptProp(key, required = true) {
  const value = PropertiesService.getScriptProperties().getProperty(key);
  if (required && (!value || !String(value).trim())) {
    throw new Error(`Script Property '${key}' belum dikonfigurasi di Project Settings -> Script Properties.`);
  }
  return String(value || '').trim();
}

function getAdminEmails() {
  const raw = getScriptProp('ADMIN_EMAIL', false) || CONFIG.ADMIN_EMAIL;
  return String(raw || '')
    .split(',')
    .map(email => email.trim().toLowerCase())
    .filter(Boolean);
}

function getCsEmail() {
  return (getScriptProp('CS_EMAIL', false) || CONFIG.CS_EMAIL).toLowerCase();
}

/**
 * Mencegah Google Sheets Formula Injection dengan menambahkan awalan kutip tunggal (')
 * jika nilai teks dimulai dengan '=', '+', '-', atau '@'.
 */
function sanitizeSheetCell(value) {
  const str = String(value === null || value === undefined ? '' : value);
  if (/^[=+\-@]/.test(str)) {
    return "'" + str;
  }
  return str;
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function normalizeText(value) {
  return String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isValidNim(nim) {
  return /^[0-9]+$/.test(String(nim || '').trim());
}

/**
 * Verifikasi Google ID Token melalui endpoint tokeninfo Google
 * dan membatasi akses hanya untuk akun @upi.edu yang terverifikasi.
 */
function verifyGoogleToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    const err = new Error('Token autentikasi Google tidak ditemukan. Silakan login ulang.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
  const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });

  if (response.getResponseCode() !== 200) {
    const err = new Error('Sesi login Google tidak valid atau sudah kedaluwarsa. Silakan login ulang.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const tokenInfo = JSON.parse(response.getContentText());

  if (tokenInfo.aud !== CONFIG.GOOGLE_CLIENT_ID) {
    const err = new Error('Token tidak diterbitkan untuk aplikasi ini.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  if (String(tokenInfo.email_verified) !== 'true') {
    const err = new Error('Email Google Anda belum terverifikasi.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  if (!tokenInfo.exp || Number(tokenInfo.exp) * 1000 <= Date.now()) {
    const err = new Error('Sesi login Google telah kedaluwarsa. Silakan login ulang.');
    err.code = 'AUTH_ERROR';
    throw err;
  }

  const email = String(tokenInfo.email || '').trim().toLowerCase();
  const hostedDomain = String(tokenInfo.hd || '').trim().toLowerCase();
  const allowedSuffix = '@' + CONFIG.ALLOWED_DOMAIN.toLowerCase();

  if (!email.endsWith(allowedSuffix) || hostedDomain !== CONFIG.ALLOWED_DOMAIN.toLowerCase()) {
    const err = new Error(`Akses ditolak! Wajib menggunakan akun Google resmi ${allowedSuffix}.`);
    err.code = 'DOMAIN_ERROR';
    throw err;
  }

  return {
    email: email,
    name: String(tokenInfo.name || '').trim()
  };
}

function requireAdmin(idToken) {
  const verifiedUser = verifyGoogleToken(idToken);
  if (getAdminEmails().indexOf(verifiedUser.email) === -1) {
    const err = new Error('Unauthorized. Anda bukan Administrator.');
    err.code = 'UNAUTHORIZED';
    throw err;
  }
  return verifiedUser;
}

/**
 * Memindai Master Mahasiswa untuk validasi dua arah (1 email @upi.edu <-> 1 NIM).
 * Struktur Master Mahasiswa: [0]=NIM, [1]=Nama Lengkap, [2]=Prodi, [3]=Email_Terikat
 */
function analyzeMasterMahasiswa(sheetMahasiswa, targetNim, verifiedEmail) {
  const data = sheetMahasiswa.getDataRange().getValues();
  const cleanNim = String(targetNim || '').trim();
  const cleanEmail = String(verifiedEmail || '').trim().toLowerCase();

  let boundNimForEmail = null;
  let targetRow = null;

  for (let i = 1; i < data.length; i++) {
    const rowNim = String(data[i][0] || '').trim();
    const rowNama = String(data[i][1] || '').trim();
    const rowProdi = String(data[i][2] || '').trim();
    const rowBoundEmail = String(data[i][3] || '').trim().toLowerCase();

    if (rowBoundEmail && rowBoundEmail === cleanEmail && !boundNimForEmail) {
      boundNimForEmail = rowNim;
    }

    if (rowNim && rowNim === cleanNim) {
      targetRow = {
        rowIndex: i + 1,
        nim: rowNim,
        nama: rowNama,
        prodi: rowProdi,
        boundEmail: rowBoundEmail
      };
    }
  }

  return { boundNimForEmail, targetRow };
}

/**
 * Menerima GET request
 * Menangani Pencarian NIM (dengan token) dan Dashboard Admin (dengan token)
 */
function doGet(e) {
  try {
    const action = (e && e.parameter && e.parameter.action) ? e.parameter.action : '';

    // --- PENCARIAN NIM UNTUK PORTAL MAHASISWA ---
    if (action === 'lookup_nim') {
      const verifiedUser = verifyGoogleToken(e.parameter.idToken);
      const nim = String(e.parameter.nim || '').trim();

      if (!isValidNim(nim)) {
        return jsonResponse({ status: 'error', message: 'Format NIM tidak valid. Gunakan angka saja.' });
      }

      const sheetMahasiswa = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_MAHASISWA);
      if (!sheetMahasiswa) {
        return jsonResponse({ status: 'error', message: 'Sheet Master Mahasiswa belum ada.' });
      }

      const { boundNimForEmail, targetRow } = analyzeMasterMahasiswa(sheetMahasiswa, nim, verifiedUser.email);

      // Cek arah (b): 1 email maksimal 1 NIM
      if (boundNimForEmail && boundNimForEmail !== nim) {
        return jsonResponse({
          status: 'forbidden_nim',
          message: `Akun ${verifiedUser.email} sudah terikat dengan NIM ${boundNimForEmail}. Satu akun hanya dapat digunakan untuk satu NIM.`
        });
      }

      if (!targetRow) {
        return jsonResponse({
          status: 'not_found',
          message: 'NIM tidak terdaftar di database akademik.'
        });
      }

      // Cek arah (a): NIM sudah terikat ke email lain
      if (targetRow.boundEmail && targetRow.boundEmail !== verifiedUser.email) {
        return jsonResponse({
          status: 'forbidden_nim',
          message: 'NIM ini sudah terikat dengan akun @upi.edu lain.'
        });
      }

      // Sudah pernah diklaim oleh user ini -> aman untuk auto-fill Nama & Prodi
      if (targetRow.boundEmail === verifiedUser.email) {
        return jsonResponse({
          status: 'success',
          claimed: true,
          data: { nama: targetRow.nama, prodi: targetRow.prodi }
        });
      }

      // Belum diklaim (Email_Terikat kosong) -> JANGAN bocorkan Nama & Prodi
      return jsonResponse({
        status: 'unclaimed',
        claimed: false,
        message: 'NIM ditemukan dan belum terikat akun. Pilih atau isi Program Studi Anda untuk verifikasi klaim pertama.'
      });
    }

    // --- DASHBOARD ADMIN ---
    requireAdmin(e && e.parameter ? e.parameter.idToken : '');

    const ss = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID'));
    const sheetPengajuan = ss.getSheetByName(SHEET_PENGAJUAN);
    if (!sheetPengajuan) throw new Error("Sheet 'Pengajuan' tidak ditemukan.");

    const data = sheetPengajuan.getDataRange().getValues();
    let stats = { approved: 0, pending: 0, rejected: 0 };
    let submissions = [];

    for (let i = data.length - 1; i > 0; i--) {
      const row = data[i];
      const status = row[5] || 'Pending';

      if (status === 'Approved') stats.approved++;
      else if (status === 'Rejected') stats.rejected++;
      else stats.pending++;

      submissions.push({
        rowIndex: i + 1,
        timestamp: row[0],
        email: row[1],
        nama: row[2],
        nim: row[3],
        prodi: row[4],
        status: status
      });
    }

    const sheetTanggungan = ss.getSheetByName(SHEET_TANGGUNGAN);
    let tanggungan = [];
    if (sheetTanggungan) {
      const tanggunganData = sheetTanggungan.getDataRange().getValues();
      for (let i = tanggunganData.length - 1; i > 0; i--) {
        if (tanggunganData[i][0] || tanggunganData[i][1]) {
          tanggungan.push({
            rowIndex: i + 1,
            nim: String(tanggunganData[i][0] || '').trim(),
            barang: String(tanggunganData[i][1] || '').trim()
          });
        }
      }
    }

    const sheetCs = ss.getSheetByName(SHEET_TIKET_CS);
    let tiketCs = [];
    if (sheetCs) {
      const csData = sheetCs.getDataRange().getValues();
      for (let i = csData.length - 1; i > 0; i--) {
        const row = csData[i];
        if (row[0] || row[1] || row[2]) {
          tiketCs.push({
            rowIndex: i + 1,
            timestamp: row[0],
            email: String(row[1] || '').trim(),
            nim: String(row[2] || '').trim(),
            nama: String(row[3] || '').trim(),
            prodi: String(row[4] || '').trim(),
            pesan: String(row[5] || '').trim(),
            status: String(row[6] || 'Open').trim()
          });
        }
      }
    }

    return jsonResponse({ status: 'success', data: { stats, submissions, tanggungan, tiketCs } });

  } catch (error) {
    return jsonResponse({
      status: error.code === 'AUTH_ERROR' || error.code === 'DOMAIN_ERROR' ? 'auth_error' : 'error',
      message: error.message || error.toString()
    });
  }
}

function doPost(e) {
  try {
    const data = JSON.parse(e.postData.contents);
    const action = data.action;

    if (action === 'submit_form') return handleStudentSubmission(data);
    else if (action === 'submit_cs_ticket') return handleCSTicket(data);
    else if (action === 'admin_action') return handleAdminAction(data);
    else if (action === 'add_tanggungan') return handleAddTanggungan(data);
    else if (action === 'delete_tanggungan') return handleDeleteTanggungan(data);
    else if (action === 'resolve_cs_ticket' || action === 'resolve_and_register_cs') return handleResolveCSTicket(data);
    else if (action === 'import_mahasiswa') return handleImportMahasiswa(data);
    else if (action === 'unbind_nim') return handleUnbindNim(data);
    else if (action === 'ai_input') return handleAIInput(data);
    else throw new Error('Invalid action parameter.');
  } catch (error) {
    return jsonResponse({
      status: error.code === 'AUTH_ERROR' || error.code === 'DOMAIN_ERROR' ? 'auth_error' : 'error',
      message: error.message || error.toString()
    });
  }
}

/**
 * PENGAJUAN SURAT MAHASISWA:
 * 1. Verifikasi ID Token Google (@upi.edu) - abaikan email dari payload frontend
 * 2. LockService untuk mencegah race condition
 * 3. Validasi 1-to-1 kepemilikan NIM & verifikasi Prodi pada klaim pertama
 * 4. Rate Limiting: cooldown 5 menit & maksimal 2 kali pengiriman surat per hari per NIM
 * 5. Cek tanggungan & kirim PDF murni ke verifiedUser.email
 */
function handleStudentSubmission(data) {
  const verifiedUser = verifyGoogleToken(data.idToken);
  const verifiedEmail = verifiedUser.email;
  const nim = String(data.nim || '').trim();

  if (!isValidNim(nim)) {
    return jsonResponse({ status: 'error', message: 'Format NIM tidak valid. Gunakan angka saja.' });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    return jsonResponse({ status: 'error', message: 'Server sedang sibuk memproses antrean. Silakan coba beberapa saat lagi.' });
  }

  try {
    const ss = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID'));
    const sheetPengajuan = ss.getSheetByName(SHEET_PENGAJUAN);
    const sheetTanggungan = ss.getSheetByName(SHEET_TANGGUNGAN);
    const sheetMahasiswa = ss.getSheetByName(SHEET_MAHASISWA);

    if (!sheetMahasiswa) throw new Error("Sheet 'Master Mahasiswa' belum dibuat oleh Admin.");
    if (!sheetPengajuan) throw new Error("Sheet 'Pengajuan' belum dibuat oleh Admin.");

    // 1. Validasi NIM & Kepemilikan 1-to-1
    const { boundNimForEmail, targetRow } = analyzeMasterMahasiswa(sheetMahasiswa, nim, verifiedEmail);

    if (boundNimForEmail && boundNimForEmail !== nim) {
      return jsonResponse({
        status: 'forbidden_nim',
        message: `Pengajuan ditolak! Akun ${verifiedEmail} sudah terikat dengan NIM ${boundNimForEmail}.`
      });
    }

    if (!targetRow) {
      return jsonResponse({
        status: 'not_found',
        message: 'Pengajuan Ditolak! NIM Anda tidak terdaftar di database akademik.'
      });
    }

    if (targetRow.boundEmail && targetRow.boundEmail !== verifiedEmail) {
      return jsonResponse({
        status: 'forbidden_nim',
        message: 'Pengajuan Ditolak! NIM ini sudah terikat dengan akun @upi.edu lain.'
      });
    }

    // Jika belum diklaim (Email_Terikat kosong), verifikasi Prodi sebelum mengunci Email_Terikat
    if (!targetRow.boundEmail) {
      const submittedProdi = normalizeText(data.prodi);
      if (!submittedProdi) {
        return jsonResponse({
          status: 'error',
          message: 'Program Studi wajib diisi untuk verifikasi klaim pertama NIM.'
        });
      }

      if (submittedProdi !== normalizeText(targetRow.prodi)) {
        return jsonResponse({
          status: 'error',
          message: 'Verifikasi gagal! Program Studi tidak sesuai dengan data akademik NIM tersebut.'
        });
      }

      // Pastikan header kolom D adalah Email_Terikat jika masih kosong, lalu kunci email
      const headerD = String(sheetMahasiswa.getRange(1, 4).getValue() || '').trim();
      if (!headerD) {
        sheetMahasiswa.getRange(1, 4).setValue('Email_Terikat');
      }
      sheetMahasiswa.getRange(targetRow.rowIndex, 4).setValue(sanitizeSheetCell(verifiedEmail));
      SpreadsheetApp.flush();
    }

    // 2. Rate Limiting & Anti-Spam (Cooldown 5 menit & Maks 2 pengiriman surat/hari)
    const now = new Date();
    const nowMs = now.getTime();
    const todayStr = Utilities.formatDate(now, CONFIG.TIMEZONE, 'yyyy-MM-dd');
    const pengajuanData = sheetPengajuan.getDataRange().getValues();

    let latestSubmissionMs = 0;
    let approvedTodayCount = 0;

    for (let i = 1; i < pengajuanData.length; i++) {
      const rowNim = String(pengajuanData[i][3] || '').trim();
      if (rowNim !== nim) continue;

      const rowDate = new Date(pengajuanData[i][0]);
      if (isNaN(rowDate.getTime())) continue;

      const rowMs = rowDate.getTime();
      if (rowMs > latestSubmissionMs) {
        latestSubmissionMs = rowMs;
      }

      const rowDateStr = Utilities.formatDate(rowDate, CONFIG.TIMEZONE, 'yyyy-MM-dd');
      const rowStatus = String(pengajuanData[i][5] || '').trim();
      if (rowDateStr === todayStr && rowStatus === 'Approved') {
        approvedTodayCount++;
      }
    }

    if (latestSubmissionMs > 0) {
      const elapsedMs = nowMs - latestSubmissionMs;
      const cooldownMs = CONFIG.COOLDOWN_MINUTES * 60 * 1000;
      if (elapsedMs < cooldownMs) {
        const remainingSec = Math.ceil((cooldownMs - elapsedMs) / 1000);
        const mins = Math.floor(remainingSec / 60);
        const secs = remainingSec % 60;
        const waitText = mins > 0 ? `${mins} menit ${secs} detik` : `${secs} detik`;
        return jsonResponse({
          status: 'rate_limited',
          message: `Mohon tunggu ${waitText} sebelum mengajukan surat lagi untuk NIM ini (cooldown ${CONFIG.COOLDOWN_MINUTES} menit).`
        });
      }
    }

    if (approvedTodayCount >= CONFIG.MAX_SUBMISSIONS_PER_DAY) {
      return jsonResponse({
        status: 'rate_limited',
        message: `Batas maksimal tercapai! 1 NIM hanya dapat mengirim maksimal ${CONFIG.MAX_SUBMISSIONS_PER_DAY} surat per hari.`
      });
    }

    // 3. Pengecekan ke Master Tanggungan
    let adaTanggungan = false;
    let daftarBarang = [];

    if (sheetTanggungan) {
      const tanggunganData = sheetTanggungan.getDataRange().getValues();
      for (let i = 1; i < tanggunganData.length; i++) {
        if (String(tanggunganData[i][0] || '').trim() === nim) {
          adaTanggungan = true;
          daftarBarang.push(tanggunganData[i][1]);
        }
      }
    }

    const finalStatus = adaTanggungan ? 'Pending' : 'Approved';

    // 4. Simpan ke Database MENGGUNAKAN DATA VALID & EMAIL TERVERIFIKASI
    sheetPengajuan.appendRow([
      now,
      sanitizeSheetCell(verifiedEmail),
      sanitizeSheetCell(targetRow.nama),
      sanitizeSheetCell(nim),
      sanitizeSheetCell(targetRow.prodi),
      finalStatus
    ]);
    SpreadsheetApp.flush();
    const rowIndex = sheetPengajuan.getLastRow();

    // 5. Jika Approved, langsung generate PDF & kirim ke verifiedEmail
    if (finalStatus === 'Approved') {
      generateAndSendPDF(rowIndex, now, verifiedEmail, targetRow.nama, nim, targetRow.prodi);
      return jsonResponse({
        status: 'success_approved',
        message: `Pengajuan disetujui. Surat telah dikirim ke email ${verifiedEmail}.`,
        data: { nama: targetRow.nama, prodi: targetRow.prodi }
      });
    } else {
      return jsonResponse({
        status: 'success_pending',
        message: `Pengajuan tertahan! Anda memiliki tanggungan: ${daftarBarang.join(', ')}. Silakan hubungi admin Fakultas.`,
        data: { nama: targetRow.nama, prodi: targetRow.prodi }
      });
    }
  } finally {
    lock.releaseLock();
  }
}

/**
 * HANDLER PENGADUAN CS IN-APP (NIM TIDAK TERDAFTAR)
 */
function handleCSTicket(data) {
  const verifiedUser = verifyGoogleToken(data.idToken);
  const verifiedEmail = verifiedUser.email;

  const nim = String(data.nim || '').trim();
  const nama = String(data.nama || '').trim();
  const prodi = String(data.prodi || '').trim();
  const pesan = String(data.pesan || '').trim();

  if (!isValidNim(nim)) {
    return jsonResponse({ status: 'error', message: 'Format NIM tidak valid.' });
  }
  if (!nama || !prodi || !pesan) {
    return jsonResponse({ status: 'error', message: 'Nama Lengkap, Program Studi, dan Pesan wajib diisi.' });
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(15000);
  } catch (e) {
    return jsonResponse({ status: 'error', message: 'Server sedang sibuk. Silakan coba sesaat lagi.' });
  }

  try {
    const ss = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID'));
    let sheetCS = ss.getSheetByName(SHEET_TIKET_CS);
    if (!sheetCS) {
      sheetCS = ss.insertSheet(SHEET_TIKET_CS);
      sheetCS.appendRow(['Timestamp', 'Email', 'NIM', 'Nama', 'Prodi', 'Pesan', 'Status']);
    } else if (sheetCS.getLastRow() === 0) {
      sheetCS.appendRow(['Timestamp', 'Email', 'NIM', 'Nama', 'Prodi', 'Pesan', 'Status']);
    }

    const now = new Date();
    sheetCS.appendRow([
      now,
      sanitizeSheetCell(verifiedEmail),
      sanitizeSheetCell(nim),
      sanitizeSheetCell(nama),
      sanitizeSheetCell(prodi),
      sanitizeSheetCell(pesan),
      'Open'
    ]);
    SpreadsheetApp.flush();

    const waktuStr = Utilities.formatDate(now, CONFIG.TIMEZONE, 'dd/MM/yyyy HH:mm:ss');
    const subject = `[Tiket CS Kurikuratorium FPMIPA] NIM Tidak Terdaftar - ${nim} (${nama})`;
    const body =
      `Laporan pengaduan NIM tidak terdaftar dari Portal Surat Bebas Kurikuratorium FPMIPA:\n\n` +
      `Waktu     : ${waktuStr} WIB\n` +
      `Email     : ${verifiedEmail}\n` +
      `NIM       : ${nim}\n` +
      `Nama      : ${nama}\n` +
      `Prodi     : ${prodi}\n\n` +
      `Pesan Mahasiswa:\n${pesan}\n\n` +
      `--\nBalas email ini untuk menghubungi mahasiswa terkait secara langsung (replyTo: ${verifiedEmail}).`;

    MailApp.sendEmail({
      to: getCsEmail(),
      replyTo: verifiedEmail,
      subject: subject,
      body: body
    });

    return jsonResponse({
      status: 'success',
      message: `Laporan pengaduan berhasil dikirim ke tim CS. Tindak lanjut akan dikirim ke ${verifiedEmail}.`
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * HANDLER ADMIN (DILINDUNGI VERIFIKASI TOKEN GOOGLE)
 */
function handleAdminAction(data) {
  requireAdmin(data.idToken);

  const rowIndex = Number(data.rowIndex);
  const newStatus = String(data.newStatus || '').trim();

  if (!rowIndex || rowIndex < 2) {
    throw new Error('Nomor baris pengajuan tidak valid.');
  }
  if (newStatus !== 'Approved' && newStatus !== 'Rejected' && newStatus !== 'Pending') {
    throw new Error('Status aksi tidak valid.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_PENGAJUAN);
    if (!sheet) throw new Error("Sheet 'Pengajuan' tidak ditemukan.");

    sheet.getRange(rowIndex, 6).setValue(newStatus);
    SpreadsheetApp.flush();

    if (newStatus === 'Approved') {
      const rowData = sheet.getRange(rowIndex, 1, 1, 5).getValues()[0];
      const [timestamp, email, nama, nim, prodi] = rowData;
      generateAndSendPDF(rowIndex, timestamp, email, nama, nim, prodi);
      return jsonResponse({ status: 'success', message: 'Status diubah ke Approved dan Email telah dikirim.' });
    }

    return jsonResponse({ status: 'success', message: `Status berhasil diubah menjadi ${newStatus}.` });
  } finally {
    lock.releaseLock();
  }
}

function handleAddTanggungan(data) {
  requireAdmin(data.idToken);

  const nim = String(data.nim || '').trim();
  const barang = String(data.barang || '').trim();

  if (!isValidNim(nim) || !barang) {
    throw new Error('NIM (angka) dan Nama Barang wajib diisi lengkap.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_TANGGUNGAN);
    if (!sheet) throw new Error("Sheet 'Master Tanggungan' belum dibuat.");

    sheet.appendRow([sanitizeSheetCell(nim), sanitizeSheetCell(barang)]);
    SpreadsheetApp.flush();
    return jsonResponse({ status: 'success', message: `Tanggungan untuk NIM ${nim} berhasil ditambahkan.` });
  } finally {
    lock.releaseLock();
  }
}

function handleDeleteTanggungan(data) {
  requireAdmin(data.idToken);

  const nim = String(data.nim || '').trim();
  const barang = String(data.barang || '').trim();
  const rowIndex = Number(data.rowIndex);

  if (!nim && !barang && (!rowIndex || rowIndex < 2)) {
    throw new Error('Parameter tanggungan yang akan dihapus tidak valid.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheet = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_TANGGUNGAN);
    if (!sheet) throw new Error("Sheet 'Master Tanggungan' belum dibuat.");

    const lastRow = sheet.getLastRow();
    let deleted = false;

    if (rowIndex >= 2 && rowIndex <= lastRow) {
      const targetVals = sheet.getRange(rowIndex, 1, 1, 2).getValues()[0];
      const rowNim = String(targetVals[0] || '').trim();
      const rowBarang = String(targetVals[1] || '').trim();
      if (rowNim === nim && rowBarang === barang) {
        sheet.deleteRow(rowIndex);
        deleted = true;
      }
    }

    if (!deleted) {
      const allData = sheet.getDataRange().getValues();
      for (let i = allData.length - 1; i >= 1; i--) {
        if (String(allData[i][0] || '').trim() === nim && String(allData[i][1] || '').trim() === barang) {
          sheet.deleteRow(i + 1);
          deleted = true;
          break;
        }
      }
    }

    if (!deleted) {
      throw new Error('Data tanggungan tidak ditemukan atau sudah dihapus.');
    }

    SpreadsheetApp.flush();
    return jsonResponse({ status: 'success', message: `Tanggungan (${nim} - ${barang}) berhasil dilunasi & dihapus.` });
  } finally {
    lock.releaseLock();
  }
}

/**
 * OTOMATISASI 1-KLIK TIKET CS:
 * 1. Daftarkan pelapor ke Master Mahasiswa (jika NIM belum ada) + ikat Email_Terikat jika email belum terikat NIM lain
 * 2. Ubah status tiket di Tiket_CS menjadi Resolved
 * 3. Kirim email notifikasi ke mahasiswa pelapor
 */
function handleResolveCSTicket(data) {
  requireAdmin(data.idToken);

  const rowIndex = Number(data.rowIndex);
  if (!rowIndex || rowIndex < 2) {
    throw new Error('Nomor baris tiket CS tidak valid.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID'));
    const sheetCs = ss.getSheetByName(SHEET_TIKET_CS);
    const sheetMahasiswa = ss.getSheetByName(SHEET_MAHASISWA);

    if (!sheetCs) throw new Error("Sheet 'Tiket_CS' belum ada.");
    if (!sheetMahasiswa) throw new Error("Sheet 'Master Mahasiswa' belum dibuat.");
    if (rowIndex > sheetCs.getLastRow()) {
      throw new Error('Baris tiket CS tidak ditemukan.');
    }

    const ticketRow = sheetCs.getRange(rowIndex, 1, 1, 7).getValues()[0];
    const cleanEmail = String(ticketRow[1] || '').trim().toLowerCase();
    const cleanNim = String(ticketRow[2] || '').trim();
    const cleanNama = String(ticketRow[3] || '').trim();
    const cleanProdi = String(ticketRow[4] || '').trim();

    if (!isValidNim(cleanNim) || !cleanNama || !cleanProdi) {
      throw new Error('Data NIM, Nama, atau Prodi pada tiket CS tidak lengkap.');
    }

    // Pastikan header kolom D adalah Email_Terikat jika kosong
    const headerD = String(sheetMahasiswa.getRange(1, 4).getValue() || '').trim();
    if (!headerD) {
      sheetMahasiswa.getRange(1, 4).setValue('Email_Terikat');
    }

    const { boundNimForEmail, targetRow } = analyzeMasterMahasiswa(sheetMahasiswa, cleanNim, cleanEmail);
    let registrationNote = '';

    if (!targetRow) {
      const bindEmailValue = (cleanEmail && (!boundNimForEmail || boundNimForEmail === cleanNim)) ? cleanEmail : '';
      sheetMahasiswa.appendRow([
        sanitizeSheetCell(cleanNim),
        sanitizeSheetCell(cleanNama),
        sanitizeSheetCell(cleanProdi),
        sanitizeSheetCell(bindEmailValue)
      ]);
      registrationNote = bindEmailValue
        ? `NIM ${cleanNim} didaftarkan ke Master Mahasiswa & diikat ke ${bindEmailValue}.`
        : `NIM ${cleanNim} didaftarkan ke Master Mahasiswa (email tidak diikat karena sudah terikat ke NIM ${boundNimForEmail}).`;
    } else if (!targetRow.boundEmail && cleanEmail && (!boundNimForEmail || boundNimForEmail === cleanNim)) {
      sheetMahasiswa.getRange(targetRow.rowIndex, 4).setValue(sanitizeSheetCell(cleanEmail));
      registrationNote = `NIM ${cleanNim} sudah ada dan kini diikat ke ${cleanEmail}.`;
    } else {
      registrationNote = `NIM ${cleanNim} sudah terdaftar di Master Mahasiswa.`;
    }

    sheetCs.getRange(rowIndex, 7).setValue('Resolved');
    SpreadsheetApp.flush();

    if (cleanEmail) {
      const subject = `Pendaftaran NIM ${cleanNim} Disetujui - Portal Surat Bebas Kurikuratorium FPMIPA`;
      const body =
        `Halo ${cleanNama},\n\n` +
        `Pengaduan Anda terkait NIM tidak terdaftar telah diproses oleh Admin Kurikuratorium FPMIPA.\n` +
        `NIM Anda (${cleanNim} - ${cleanProdi}) kini telah berhasil didaftarkan ke database akademik.\n\n` +
        `Anda sudah dapat login kembali menggunakan akun @upi.edu Anda dan mengajukan Surat Bebas Kurikuratorium melalui portal web.\n\n` +
        `Terima kasih.`;
      MailApp.sendEmail({
        to: cleanEmail,
        subject: subject,
        body: body
      });
    }

    return jsonResponse({
      status: 'success',
      message: `Tiket CS diselesaikan! ${registrationNote} Email notifikasi telah dikirim ke ${cleanEmail || 'mahasiswa'}.`
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * IMPORT MASSAL MAHASISWA (CSV / Copy-Paste Excel Tab-Separated)
 */
function handleImportMahasiswa(data) {
  requireAdmin(data.idToken);

  const rawText = String(data.rawText || '').trim();
  if (!rawText) {
    throw new Error('Data mahasiswa tidak boleh kosong.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheetMahasiswa = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_MAHASISWA);
    if (!sheetMahasiswa) throw new Error("Sheet 'Master Mahasiswa' belum dibuat.");

    const headerD = String(sheetMahasiswa.getRange(1, 4).getValue() || '').trim();
    if (!headerD) {
      sheetMahasiswa.getRange(1, 4).setValue('Email_Terikat');
    }

    const existingData = sheetMahasiswa.getDataRange().getValues();
    const existingNims = {};
    for (let i = 1; i < existingData.length; i++) {
      const rowNim = String(existingData[i][0] || '').trim();
      if (rowNim) existingNims[rowNim] = true;
    }

    const lines = rawText.split(/\r?\n/);
    const newRows = [];
    let duplicateCount = 0;
    let invalidCount = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;

      const parts = line.indexOf('\t') !== -1 ? line.split('\t') : line.split(',');
      const nim = String(parts[0] || '').trim();
      const nama = String(parts[1] || '').trim();
      const prodi = String(parts.slice(2).join(',') || '').trim();

      // Lewati baris header jika ada (mis. "NIM,Nama,Prodi")
      if (i === 0 && nim.toLowerCase() === 'nim') continue;

      if (!isValidNim(nim) || !nama || !prodi) {
        invalidCount++;
        continue;
      }

      if (existingNims[nim]) {
        duplicateCount++;
        continue;
      }

      existingNims[nim] = true;
      newRows.push([
        sanitizeSheetCell(nim),
        sanitizeSheetCell(nama),
        sanitizeSheetCell(prodi),
        ''
      ]);
    }

    if (newRows.length > 0) {
      const startRow = sheetMahasiswa.getLastRow() + 1;
      sheetMahasiswa.getRange(startRow, 1, newRows.length, 4).setValues(newRows);
      SpreadsheetApp.flush();
    }

    return jsonResponse({
      status: 'success',
      data: {
        inserted: newRows.length,
        duplicates: duplicateCount,
        invalid: invalidCount
      },
      message: `Import selesai: ${newRows.length} mahasiswa ditambahkan, ${duplicateCount} duplikat dilewati, ${invalidCount} baris tidak valid.`
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * RESET IKATAN EMAIL NIM (Mengosongkan kolom Email_Terikat)
 */
function handleUnbindNim(data) {
  requireAdmin(data.idToken);

  const nim = String(data.nim || '').trim();
  if (!isValidNim(nim)) {
    throw new Error('Format NIM tidak valid. Gunakan angka saja.');
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sheetMahasiswa = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_MAHASISWA);
    if (!sheetMahasiswa) throw new Error("Sheet 'Master Mahasiswa' belum dibuat.");

    const mhsData = sheetMahasiswa.getDataRange().getValues();
    let foundRowIndex = -1;
    let prevEmail = '';

    for (let i = 1; i < mhsData.length; i++) {
      if (String(mhsData[i][0] || '').trim() === nim) {
        foundRowIndex = i + 1;
        prevEmail = String(mhsData[i][3] || '').trim();
        break;
      }
    }

    if (foundRowIndex === -1) {
      throw new Error(`NIM ${nim} tidak ditemukan di Master Mahasiswa.`);
    }

    if (!prevEmail) {
      return jsonResponse({
        status: 'success',
        message: `NIM ${nim} memang belum terikat dengan email mana pun.`
      });
    }

    sheetMahasiswa.getRange(foundRowIndex, 4).setValue('');
    SpreadsheetApp.flush();

    return jsonResponse({
      status: 'success',
      message: `Ikatan email (${prevEmail}) untuk NIM ${nim} berhasil direset.`
    });
  } finally {
    lock.releaseLock();
  }
}

function handleAIInput(data) {
  requireAdmin(data.idToken);

  const textInput = String(data.textInput || '').trim();
  if (!textInput) {
    throw new Error('Teks laporan tidak boleh kosong.');
  }

  const geminiApiKey = getScriptProp('GEMINI_API_KEY');
  const customModel = getScriptProp('GEMINI_MODEL', false);
  const candidateModels = customModel
    ? [customModel, 'gemini-3.5-flash-lite', 'gemini-3.8-flash']
    : ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
  const modelsToTry = candidateModels.filter((m, idx) => m && candidateModels.indexOf(m) === idx);

  const prompt = `Ekstrak data NIM mahasiswa dan nama barang/tanggungan dari pesan berikut. Format output HARUS murni berupa array JSON valid tanpa markdown block (\`\`\`), contoh: [{"nim": "123", "nama_barang": "Buku Fisika"}]. Pesan: "${textInput}"`;
  const payload = { contents: [{ parts: [{ text: prompt }] }] };
  const options = { method: 'POST', contentType: 'application/json', payload: JSON.stringify(payload), muteHttpExceptions: true };

  let geminiResult = null;
  let usedModel = '';
  let lastError = '';

  for (let i = 0; i < modelsToTry.length; i++) {
    const model = modelsToTry[i];
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(geminiApiKey)}`;
    const response = UrlFetchApp.fetch(url, options);
    const statusCode = response.getResponseCode();
    let parsed = null;

    try {
      parsed = JSON.parse(response.getContentText());
    } catch (parseErr) {
      lastError = `HTTP ${statusCode} dari model ${model}`;
      continue;
    }

    if (statusCode >= 200 && statusCode < 300 && !parsed.error && parsed.candidates && parsed.candidates.length > 0) {
      geminiResult = parsed;
      usedModel = model;
      break;
    }

    const errMsg = parsed && parsed.error && parsed.error.message ? parsed.error.message : `HTTP ${statusCode}`;
    lastError = `Model ${model}: ${errMsg}`;
  }

  if (!geminiResult) {
    throw new Error(`Gemini API Error: ${lastError || 'Semua model gagal dihubungi.'}`);
  }

  let extractedText = geminiResult.candidates[0].content.parts[0].text || '';
  extractedText = extractedText.replace(/```json\s*/gi, '').replace(/```\s*/g, '').trim();

  const arrayMatch = extractedText.match(/\[[\s\S]*\]/);
  if (arrayMatch) {
    extractedText = arrayMatch[0];
  }

  const extractedData = JSON.parse(extractedText);
  if (!Array.isArray(extractedData)) {
    throw new Error('Output AI tidak berupa array JSON yang valid.');
  }

  const sheet = SpreadsheetApp.openById(getScriptProp('SPREADSHEET_ID')).getSheetByName(SHEET_TANGGUNGAN);
  if (!sheet) throw new Error("Sheet 'Master Tanggungan' belum dibuat.");

  let insertedCount = 0;
  extractedData.forEach(item => {
    if (item && item.nim && item.nama_barang) {
      sheet.appendRow([
        sanitizeSheetCell(String(item.nim).trim()),
        sanitizeSheetCell(String(item.nama_barang).trim())
      ]);
      insertedCount++;
    }
  });
  SpreadsheetApp.flush();

  return jsonResponse({
    status: 'success',
    message: `Berhasil mengekstrak dan memasukkan ${insertedCount} data tanggungan (${usedModel}).`
  });
}

function generateAndSendPDF(rowIndex, timestamp, email, nama, nim, prodi) {
  const year = new Date(timestamp).getFullYear();
  const noSuratStr = String(rowIndex - 1).padStart(3, '0');
  const noSurat = `${noSuratStr}/FPMIPA/${year}`;
  const monthNames = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  const dt = new Date(timestamp);
  const tanggalFormat = `${dt.getDate()} ${monthNames[dt.getMonth()]} ${year}`;

  const templateDocId = getScriptProp('TEMPLATE_DOC_ID');
  const outputFolderId = getScriptProp('OUTPUT_FOLDER_ID', false);
  const templateDoc = DriveApp.getFileById(templateDocId);
  const tempFolder = outputFolderId ? DriveApp.getFolderById(outputFolderId) : DriveApp.getRootFolder();
  const tempDocFile = templateDoc.makeCopy(`Temp_Surat_${nim}`, tempFolder);
  const tempDocId = tempDocFile.getId();

  const doc = DocumentApp.openById(tempDocId);
  const body = doc.getBody();

  body.replaceText('{{Nama}}', nama);
  body.replaceText('{{NIM}}', nim);
  body.replaceText('{{Prodi}}', prodi);
  body.replaceText('{{Tanggal}}', tanggalFormat);
  body.replaceText('{{NoSurat}}', noSurat);
  doc.saveAndClose();

  const pdfBlob = tempDocFile.getAs(MimeType.PDF);
  pdfBlob.setName(`Surat_Bebas_Kurikuratorium_${nim}.pdf`);

  const emailSubject = 'Surat Bebas Kurikuratorium FPMIPA (Approved)';
  const emailBody = `Selamat ${nama},\n\nPengajuan Surat Bebas Kurikuratorium Anda telah Disetujui.\nBerikut terlampir dokumen digital (PDF) resmi Anda.\n\nDetail:\nNIM: ${nim}\nProdi: ${prodi}\n\nTerima kasih.`;

  MailApp.sendEmail({ to: email, subject: emailSubject, body: emailBody, attachments: [pdfBlob] });
  tempDocFile.setTrashed(true);
}
