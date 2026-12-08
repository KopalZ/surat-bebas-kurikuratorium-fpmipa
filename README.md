# Sistem Informasi Manajemen FPMIPA & AI

Sistem ini adalah solusi serverless berbasis web untuk mengotomatisasi pengajuan Surat Keterangan Bebas Kurikuratorium bagi mahasiswa FPMIPA UPI, yang dilengkapi dengan **Validasi Akun @upi.edu & Kepemilikan NIM 1-to-1**, **In-App CS Form**, **Rate Limiting**, **Admin Dashboard**, **Analytics (Chart.js)**, dan **Integrasi AI (Google Gemini)**.

Sistem terdiri dari 3 komponen utama:
1. **Frontend Web UI**: Portal Mahasiswa (`index.html`, `app.js`, `styles.css`) dan Portal Admin (`admin.html`, `admin.js`, `admin.css`).
2. **Database (Google Sheets)**: Menggunakan 4 Sheet: `Pengajuan`, `Master Tanggungan`, `Master Mahasiswa`, dan `Tiket_CS`.
3. **Backend Automation & AI**: Google Apps Script (`Code.gs`) yang memverifikasi Google ID Token (`@upi.edu`), mengunci kepemilikan NIM 1-to-1, menjaga rate limiting (`LockService`), memproses tiket CS, mengontrol Gemini AI, membuat PDF, dan mengirimkan email.

---

## Panduan Setup

### Langkah 1: Persiapan Google Drive (Sheets & Docs)

1. Buat folder baru di Google Drive Anda.
2. **Buat File Google Sheets**:
   - Beri nama "Database SIM FPMIPA".
   - **Sheet 1** — **`Pengajuan`**:
     - Header (A1–F1): `Timestamp`, `Email`, `Nama`, `NIM`, `Prodi`, `Status`.
   - **Sheet 2** — **`Master Tanggungan`**:
     - Header (A1–B1): `NIM`, `Nama Barang`.
   - **Sheet 3** — **`Master Mahasiswa`**:
     - Header (A1–D1): `NIM`, `Nama Lengkap`, `Prodi`, `Email_Terikat`.
     - Kolom `Email_Terikat` dapat dikosongkan untuk mahasiswa baru (akan terkunci otomatis ke akun `@upi.edu` saat klaim pertama setelah verifikasi Program Studi) atau diisi langsung oleh admin.
   - **Sheet 4** — **`Tiket_CS`** *(opsional, dibuat otomatis oleh `Code.gs` saat tiket pertama masuk)*:
     - Header (A1–G1): `Timestamp`, `Email`, `NIM`, `Nama`, `Prodi`, `Pesan`, `Status`.
   - Simpan ID Spreadsheet ini.
3. **Buat File Google Docs (Template)**:
   - Masukkan placeholder: `{{NoSurat}}`, `{{Tanggal}}`, `{{Nama}}`, `{{NIM}}`, `{{Prodi}}`.
   - Simpan ID Google Docs ini.

### Langkah 2: Mendapatkan Google Gemini API Key (Gratis)
1. Pergi ke [Google AI Studio](https://aistudio.google.com/).
2. Login dengan akun Google Anda.
3. Klik menu **Get API key** di bilah kiri, lalu klik **Create API key**.
4. Copy API Key tersebut.

### Langkah 3: Setup Google Apps Script (Backend)
1. Buka [script.google.com](https://script.google.com/) dan buka/buat project Anda.
2. Paste seluruh kode dari `Code.gs` ke editor tersebut.
3. Atur kredensial & ID resource sensitif melalui **Project Settings** -> **Script Properties** (JANGAN menulisnya langsung di kode):
   - `SPREADSHEET_ID`: ID Google Sheets `Database SIM FPMIPA`.
   - `TEMPLATE_DOC_ID`: ID Google Docs template surat.
   - `GEMINI_API_KEY`: API Key dari langkah 2.
   - `OUTPUT_FOLDER_ID` *(opsional)*: ID folder Drive untuk file sementara.
   - `ADMIN_EMAIL` *(opsional, override default di `CONFIG`)*: Daftar email admin (`@upi.edu`) dipisah koma (mis. `admin1@upi.edu, admin2@upi.edu`) yang berhak mengakses Admin Dashboard.
   - `CS_EMAIL` *(opsional, override default di `CONFIG`)*: Email tujuan notifikasi tiket CS Kurikuratorium.
   - `GEMINI_MODEL` *(opsional)*: Model Gemini kustom sebelum fallback `gemini-3.5-flash-lite` -> `gemini-3.8-flash`.
4. Pastikan bagian `CONFIG` di paling atas file `Code.gs` sudah sesuai:
   - `ADMIN_EMAIL` & `CS_EMAIL`: Default `naufalzahid@upi.edu` (ganti sebelum go-live atau atur via Script Properties).
   - `GOOGLE_CLIENT_ID`: Harus sama dengan `data-client_id` di `index.html` dan `admin.html`.
5. Klik **Deploy** -> **Manage deployments** (atau **New deployment**) -> **Web app**.
   - *Execute as*: "Me".
   - *Who has access*: "Anyone".
6. Copy **Web app URL** yang dihasilkan.

### Langkah 4: Konfigurasi Frontend (HTML & JS)
1. Buka file `app.js` dan `admin.js`.
2. Pastikan nilai `APPS_SCRIPT_URL` di baris paling atas pada KEDUA file tersebut sama dengan **Web app URL** terbaru.
3. Pastikan `data-client_id` dan `data-hd="upi.edu"` pada `#g_id_onload` di `index.html` dan `admin.html` sudah sesuai.

### Langkah 5: Deployment ke Netlify
1. Upload folder proyek ini (berisi `index.html`, `admin.html`, `styles.css`, `admin.css`, `app.js`, `admin.js`) ke [Netlify](https://www.netlify.com/).
2. Akses portal mahasiswa di `https://nama-web-anda.netlify.app/` dan halaman admin di `https://nama-web-anda.netlify.app/admin.html`.

---

## Fitur Keamanan & Alur Bisnis
- **Login `@upi.edu` Terverifikasi:** Pembatasan domain `upi.edu` di Google Identity Services dan verifikasi ID Token melalui endpoint Google `tokeninfo` di `Code.gs`. Alamat tujuan email PDF diambil murni dari token terverifikasi.
- **Kepemilikan NIM 1-to-1 (Two-Way Binding):** 1 akun `@upi.edu` hanya dapat terikat dengan 1 NIM, dan 1 NIM hanya untuk 1 akun. Untuk NIM yang belum terikat (`Email_Terikat` kosong), nama dan prodi tidak dibocorkan saat lookup; mahasiswa wajib memverifikasi kecocokan Program Studi sebelum `Email_Terikat` dikunci.
- **In-App CS Form:** Jika NIM tidak terdaftar di `Master Mahasiswa`, form pengaduan CS muncul langsung di halaman yang sama dengan Email terkunci dan NIM terisi otomatis, lalu tersimpan ke sheet `Tiket_CS` dan mengirim notifikasi email dengan `replyTo` mahasiswa.
- **Anti-Spam & Rate Limiting:** Menggunakan `LockService.getScriptLock()`, tombol submit disabled + loading state di frontend, cooldown **5 menit** antar pengajuan per NIM, dan batas maksimal **2 kali** pengiriman surat disetujui per hari per NIM.
