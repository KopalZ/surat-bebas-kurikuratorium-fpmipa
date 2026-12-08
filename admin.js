// Gunakan URL yang sama dengan app.js
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyVhhN-cxpHcjNG-YLRvRXkfGtFQe6xMDmyLCl1nO-V5y-Q53Mj-nMPrE5kKwDBLhSu/exec';

let adminData = null; // { email, name, idToken, exp }
let statusChartInstance = null;

// DOM Elements
const loginBtnWrapper = document.getElementById('loginBtnWrapper');
const adminProfile = document.getElementById('adminProfile');
const adminEmailDisplay = document.getElementById('adminEmailDisplay');
const dashboardContent = document.getElementById('dashboardContent');
const unauthorizedAlert = document.getElementById('unauthorizedAlert');
const tableBody = document.querySelector('#pengajuanTable tbody');
const tableLoader = document.getElementById('tableLoader');
const btnRefresh = document.getElementById('btnRefresh');

// AI Elements
const aiInputText = document.getElementById('aiInputText');
const btnAiProcess = document.getElementById('btnAiProcess');
const aiLoader = document.getElementById('aiLoader');
const aiAlert = document.getElementById('aiAlert');

// Tanggungan Elements
const manualNim = document.getElementById('manualNim');
const manualBarang = document.getElementById('manualBarang');
const btnTambahManual = document.getElementById('btnTambahManual');
const tbodyTanggungan = document.querySelector('#tanggunganTable tbody');

// CS Tickets Elements
const tbodyCsTickets = document.querySelector('#csTicketTable tbody');

// Mahasiswa Import & Unbind Elements
const importFileInput = document.getElementById('importFileInput');
const importDropzone = document.getElementById('importDropzone');
const importFileName = document.getElementById('importFileName');
const btnDownloadTemplate = document.getElementById('btnDownloadTemplate');
const importMahasiswaText = document.getElementById('importMahasiswaText');
const importPreview = document.getElementById('importPreview');
const btnImportMahasiswa = document.getElementById('btnImportMahasiswa');
const importLoader = document.getElementById('importLoader');
const importAlert = document.getElementById('importAlert');
const unbindNimInput = document.getElementById('unbindNimInput');
const btnUnbindNim = document.getElementById('btnUnbindNim');
const unbindAlert = document.getElementById('unbindAlert');

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function isTokenExpired(token) {
    try {
        const payload = decodeJwtResponse(token);
        if (!payload.exp) return true;
        return Number(payload.exp) * 1000 <= Date.now();
    } catch (e) {
        return true;
    }
}

function ensureValidAdminSession() {
    if (!adminData || !adminData.idToken) {
        forceAdminLogout('Sesi login tidak ditemukan. Silakan login kembali.');
        return false;
    }
    if (isTokenExpired(adminData.idToken)) {
        forceAdminLogout('Sesi login Google Anda telah kedaluwarsa. Silakan login ulang.');
        return false;
    }
    return true;
}

function isAuthErrorResponse(result) {
    if (!result) return false;
    if (result.status === 'auth_error') return true;
    const msg = String(result.message || '').toLowerCase();
    return msg.includes('kedaluwarsa') || msg.includes('token autentikasi') || msg.includes('token tidak valid');
}

// Scroll Animation
document.addEventListener('DOMContentLoaded', () => {
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) entry.target.classList.add('visible');
        });
    }, { threshold: 0.1 });

    document.querySelectorAll('.animate-on-scroll').forEach(el => observer.observe(el));
});

// === GOOGLE AUTH ===
function handleAdminCredentialResponse(response) {
    try {
        const payload = decodeJwtResponse(response.credential);
        const email = String(payload.email || '').trim().toLowerCase();

        if (!email || !payload.email_verified) {
            if (window.google?.accounts?.id) {
                google.accounts.id.disableAutoSelect();
            }
            adminData = null;
            dashboardContent.classList.add('hidden');
            unauthorizedAlert.textContent = 'Akses ditolak. Akun Google Anda belum terverifikasi.';
            unauthorizedAlert.classList.remove('hidden');
            return;
        }

        adminData = {
            email: email,
            name: payload.name || '',
            idToken: response.credential,
            exp: payload.exp
        };

        // Tampilkan UI Admin
        loginBtnWrapper.classList.add('hidden');
        adminProfile.classList.remove('hidden');
        adminEmailDisplay.textContent = adminData.email;
        unauthorizedAlert.classList.add('hidden');
        dashboardContent.classList.remove('hidden');

        // Trigger animasi ulang untuk grid
        dashboardContent.classList.remove('visible');
        setTimeout(() => dashboardContent.classList.add('visible'), 50);

        // Fetch Data
        fetchDashboardData();

    } catch (error) {
        console.error('Auth Error:', error);
    }
}

function decodeJwtResponse(token) {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(atob(base64).split('').map(function (c) {
        return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
    }).join(''));
    return JSON.parse(jsonPayload);
}

function forceAdminLogout(message = '') {
    adminData = null;
    if (window.google?.accounts?.id) {
        google.accounts.id.disableAutoSelect();
    }

    adminProfile.classList.add('hidden');
    loginBtnWrapper.classList.remove('hidden');
    dashboardContent.classList.add('hidden');
    tableBody.innerHTML = '';
    tbodyTanggungan.innerHTML = '';
    tbodyCsTickets.innerHTML = '';

    if (message) {
        unauthorizedAlert.textContent = message;
        unauthorizedAlert.classList.remove('hidden');
    } else {
        unauthorizedAlert.classList.add('hidden');
    }
}

document.getElementById('logoutBtn').addEventListener('click', () => forceAdminLogout());

// === FETCH DATA (GET) ===
async function fetchDashboardData() {
    if (!ensureValidAdminSession()) return;

    tableLoader.classList.remove('hidden');
    tableBody.innerHTML = '';
    tbodyTanggungan.innerHTML = '';
    tbodyCsTickets.innerHTML = '';

    try {
        const params = new URLSearchParams({
            idToken: adminData.idToken
        });
        const response = await fetch(`${APPS_SCRIPT_URL}?${params.toString()}`);
        const result = await response.json();

        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }

        if (result.status === 'success') {
            renderChart(result.data.stats);
            renderTable(result.data.submissions);
            renderTanggunganTable(result.data.tanggungan);
            renderCsTicketTable(result.data.tiketCs);
        } else {
            // Unauthorized
            dashboardContent.classList.add('hidden');
            unauthorizedAlert.textContent = result.message;
            unauthorizedAlert.classList.remove('hidden');
        }
    } catch (error) {
        console.error('Fetch Error:', error);
        alert('Gagal mengambil data dari server.');
    } finally {
        tableLoader.classList.add('hidden');
    }
}

btnRefresh.addEventListener('click', fetchDashboardData);

// === RENDER CHART ===
function renderChart(stats) {
    const ctx = document.getElementById('statusChart').getContext('2d');

    if (statusChartInstance) {
        statusChartInstance.destroy();
    }

    statusChartInstance = new Chart(ctx, {
        type: 'doughnut',
        data: {
            labels: ['Approved', 'Pending', 'Rejected'],
            datasets: [{
                data: [stats.approved, stats.pending, stats.rejected],
                backgroundColor: ['#10b981', '#f59e0b', '#ef4444'],
                borderWidth: 0
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { position: 'bottom' }
            }
        }
    });
}

// === RENDER TABLE PENGAJUAN ===
function renderTable(submissions) {
    tableBody.innerHTML = '';

    if (!submissions || submissions.length === 0) {
        tableBody.innerHTML = '<tr><td colspan="6" style="text-align:center">Belum ada pengajuan.</td></tr>';
        return;
    }

    submissions.forEach(sub => {
        const tr = document.createElement('tr');

        let statusClass = 'status-pending';
        if (sub.status === 'Approved') statusClass = 'status-approved';
        if (sub.status === 'Rejected') statusClass = 'status-rejected';

        const dateObj = new Date(sub.timestamp);
        const dateStr = isNaN(dateObj.getTime()) ? '-' : dateObj.toLocaleDateString('id-ID');

        let actionHtml = '';
        if (sub.status === 'Pending') {
            const safeRowIndex = Number(sub.rowIndex);
            actionHtml = `
                <div class="action-buttons">
                    <button class="btn-sm btn-approve" onclick="handleAction(${safeRowIndex}, 'Approved')">Approve</button>
                    <button class="btn-sm btn-reject" onclick="handleAction(${safeRowIndex}, 'Rejected')">Reject</button>
                </div>
            `;
        } else {
            actionHtml = '-';
        }

        tr.innerHTML = `
            <td>${escapeHtml(dateStr)}</td>
            <td>${escapeHtml(sub.nama)}</td>
            <td>${escapeHtml(sub.nim)}</td>
            <td>${escapeHtml(sub.prodi)}</td>
            <td><span class="status-badge ${statusClass}">${escapeHtml(sub.status)}</span></td>
            <td>${actionHtml}</td>
        `;
        tableBody.appendChild(tr);
    });
}

// === RENDER TABLE TANGGUNGAN ===
function renderTanggunganTable(tanggunganList) {
    tbodyTanggungan.innerHTML = '';
    if (!tanggunganList || tanggunganList.length === 0) {
        tbodyTanggungan.innerHTML = '<tr><td colspan="3" style="text-align:center">Data kosong. Tidak ada tanggungan.</td></tr>';
        return;
    }
    tanggunganList.forEach(t => {
        const tr = document.createElement('tr');

        const tdNim = document.createElement('td');
        tdNim.textContent = t.nim;

        const tdBarang = document.createElement('td');
        tdBarang.textContent = t.barang;

        const tdAksi = document.createElement('td');
        const btnDelete = document.createElement('button');
        btnDelete.className = 'btn-sm btn-reject';
        btnDelete.textContent = 'Lunasi / Hapus';
        btnDelete.addEventListener('click', () => handleDeleteTanggungan(t.rowIndex, t.nim, t.barang));
        tdAksi.appendChild(btnDelete);

        tr.appendChild(tdNim);
        tr.appendChild(tdBarang);
        tr.appendChild(tdAksi);
        tbodyTanggungan.appendChild(tr);
    });
}

// === RENDER TABLE TIKET CS ===
function renderCsTicketTable(tickets) {
    tbodyCsTickets.innerHTML = '';
    if (!tickets || tickets.length === 0) {
        tbodyCsTickets.innerHTML = '<tr><td colspan="8" style="text-align:center">Belum ada pengaduan CS.</td></tr>';
        return;
    }

    tickets.forEach(ticket => {
        const tr = document.createElement('tr');
        const dateObj = new Date(ticket.timestamp);
        const dateStr = isNaN(dateObj.getTime()) ? '-' : dateObj.toLocaleString('id-ID');

        const isOpen = String(ticket.status || 'Open').toLowerCase() === 'open';
        const statusClass = isOpen ? 'status-open' : 'status-resolved';
        const safeRowIndex = Number(ticket.rowIndex);

        const actionHtml = isOpen
            ? `<button class="btn-sm btn-approve" onclick="handleResolveCs(${safeRowIndex})">Daftarkan &amp; Selesaikan</button>`
            : '-';

        tr.innerHTML = `
            <td>${escapeHtml(dateStr)}</td>
            <td>${escapeHtml(ticket.nim)}</td>
            <td>${escapeHtml(ticket.nama)}</td>
            <td>${escapeHtml(ticket.prodi)}</td>
            <td>${escapeHtml(ticket.email)}</td>
            <td class="cs-message-cell">${escapeHtml(ticket.pesan)}</td>
            <td><span class="status-badge ${statusClass}">${escapeHtml(ticket.status)}</span></td>
            <td>${actionHtml}</td>
        `;
        tbodyCsTickets.appendChild(tr);
    });
}

// === ADMIN ACTIONS (APPROVE/REJECT) ===
window.handleAction = async function (rowIndex, newStatus) {
    if (!ensureValidAdminSession()) return;
    if (!confirm(`Anda yakin ingin mengubah status menjadi ${newStatus}?`)) return;

    tableLoader.classList.remove('hidden');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'admin_action',
                idToken: adminData.idToken,
                rowIndex: rowIndex,
                newStatus: newStatus
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            alert(result.message);
            fetchDashboardData();
        } else {
            alert('Error: ' + result.message);
        }
    } catch (error) {
        console.error('Action Error:', error);
        alert('Gagal memproses aksi.');
    } finally {
        tableLoader.classList.add('hidden');
    }
};

// === TAMBAH & HAPUS TANGGUNGAN ===
btnTambahManual.addEventListener('click', async () => {
    if (!ensureValidAdminSession()) return;
    const nim = manualNim.value.trim();
    const barang = manualBarang.value.trim();

    if (!nim || !barang) {
        alert('NIM dan Nama Barang harus diisi lengkap!');
        return;
    }

    btnTambahManual.disabled = true;
    btnTambahManual.textContent = 'Menyimpan...';

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'add_tanggungan',
                idToken: adminData.idToken,
                nim: nim,
                barang: barang
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            manualNim.value = '';
            manualBarang.value = '';
            fetchDashboardData();
        } else {
            alert('Error: ' + result.message);
        }
    } catch (error) {
        console.error('Add Error:', error);
        alert('Gagal terhubung ke server.');
    } finally {
        btnTambahManual.disabled = false;
        btnTambahManual.textContent = 'Tambah';
    }
});

async function handleDeleteTanggungan(rowIndex, nim, barang) {
    if (!ensureValidAdminSession()) return;
    if (!confirm(`Lunasi dan hapus tanggungan "${barang}" untuk NIM ${nim}?`)) return;

    tableLoader.classList.remove('hidden');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'delete_tanggungan',
                idToken: adminData.idToken,
                rowIndex: rowIndex,
                nim: nim,
                barang: barang
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            alert(result.message);
            fetchDashboardData();
        } else {
            alert('Error: ' + result.message);
        }
    } catch (error) {
        console.error('Delete Tanggungan Error:', error);
        alert('Gagal menghapus tanggungan.');
    } finally {
        tableLoader.classList.add('hidden');
    }
}

// === OTOMATISASI 1-KLIK TIKET CS (DAFTARKAN & SELESAIKAN) ===
window.handleResolveCs = async function (rowIndex) {
    if (!ensureValidAdminSession()) return;
    if (!confirm('Daftarkan mahasiswa ini ke Master Mahasiswa, tandai tiket Resolved, dan kirim email pemberitahuan?')) return;

    tableLoader.classList.remove('hidden');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'resolve_and_register_cs',
                idToken: adminData.idToken,
                rowIndex: rowIndex
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            alert(result.message);
            fetchDashboardData();
        } else {
            alert('Error: ' + result.message);
        }
    } catch (error) {
        console.error('Resolve CS Error:', error);
        alert('Gagal memproses tiket CS.');
    } finally {
        tableLoader.classList.add('hidden');
    }
};

// === IMPORT MASSAL MAHASISWA ===
function parseImportPreview(rawText) {
    const lines = String(rawText || '').split(/\r?\n/);
    const seenNims = new Set();
    const seenEmails = new Set();
    let valid = 0;
    let duplicates = 0;
    let invalid = 0;

    lines.forEach((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        const parts = trimmed.includes('\t') ? trimmed.split('\t') : trimmed.split(',');
        const nim = String(parts[0] || '').trim();
        const nama = String(parts[1] || '').trim();
        const prodi = String(parts[2] || '').trim();
        const email = String(parts[3] || '').trim().toLowerCase();

        if (idx === 0 && nim.toLowerCase() === 'nim') return;

        if (!/^[0-9]+$/.test(nim) || !nama || !prodi || parts.length > 4) {
            invalid++;
            return;
        }
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            invalid++;
            return;
        }
        if (seenNims.has(nim) || (email && seenEmails.has(email))) {
            duplicates++;
            return;
        }
        seenNims.add(nim);
        if (email) seenEmails.add(email);
        valid++;
    });

    return { valid, duplicates, invalid };
}

function updateImportPreview(fileName = '') {
    const { valid, duplicates, invalid } = parseImportPreview(importMahasiswaText.value);
    const prefix = fileName ? `File "${fileName}": ` : '';
    importPreview.textContent = `${prefix}${valid} baris valid siap diimpor` +
        (duplicates > 0 ? `, ${duplicates} duplikat di input` : '') +
        (invalid > 0 ? `, ${invalid} baris format tidak valid` : '');
}

function handleImportFile(file) {
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.xlsx') && !lowerName.endsWith('.xls') && !lowerName.endsWith('.csv')) {
        showBoxAlert(importAlert, 'Format file tidak didukung. Harap pilih file .xlsx, .xls, atau .csv.', 'error');
        return;
    }

    if (typeof XLSX === 'undefined') {
        showBoxAlert(importAlert, 'Library pembaca Excel (SheetJS) gagal dimuat. Periksa koneksi internet Anda.', 'error');
        return;
    }

    showBoxAlert(importAlert, '', '');
    const reader = new FileReader();
    reader.onload = function (event) {
        try {
            const data = new Uint8Array(event.target.result);
            const workbook = XLSX.read(data, { type: 'array' });
            const firstSheetName = workbook.SheetNames[0];
            if (!firstSheetName) {
                throw new Error('File tidak memiliki sheet yang dapat dibaca.');
            }

            const worksheet = workbook.Sheets[firstSheetName];
            const rows = XLSX.utils.sheet_to_json(worksheet, { header: 1, defval: '', raw: false });

            const formattedLines = [];
            rows.forEach((row, idx) => {
                if (!Array.isArray(row)) return;
                const nim = String(row[0] ?? '').trim();
                const nama = String(row[1] ?? '').trim();
                const prodi = String(row[2] ?? '').trim();
                const email = String(row[3] ?? '').trim();

                if (!nim && !nama && !prodi && !email) return;
                if (idx === 0 && nim.toLowerCase() === 'nim') return;

                const cols = email ? [nim, nama, prodi, email] : [nim, nama, prodi];
                formattedLines.push(cols.join('\t'));
            });

            importMahasiswaText.value = formattedLines.join('\n');
            importFileName.textContent = `📄 ${file.name}`;
            updateImportPreview(file.name);
        } catch (err) {
            console.error('Excel/CSV Parse Error:', err);
            showBoxAlert(importAlert, 'Gagal membaca file Excel/CSV: ' + (err.message || 'Format tidak valid.'), 'error');
        }
    };
    reader.onerror = function () {
        showBoxAlert(importAlert, 'Gagal membaca file dari perangkat Anda.', 'error');
    };
    reader.readAsArrayBuffer(file);
}

importFileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) handleImportFile(file);
});

importDropzone.addEventListener('dragover', (e) => {
    e.preventDefault();
    importDropzone.classList.add('dragover');
});

importDropzone.addEventListener('dragleave', () => {
    importDropzone.classList.remove('dragover');
});

importDropzone.addEventListener('drop', (e) => {
    e.preventDefault();
    importDropzone.classList.remove('dragover');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleImportFile(file);
});

btnDownloadTemplate.addEventListener('click', () => {
    const csvContent = [
        'NIM,Nama Lengkap,Prodi,Email',
        '2201234,Budi Santoso,Ilmu Komputer,budi@upi.edu',
        '2205678,Siti Aminah,Pendidikan Matematika,siti@gmail.com',
        '2209999,Andi Wijaya,Fisika,'
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'template_import_mahasiswa.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
});

importMahasiswaText.addEventListener('input', () => updateImportPreview());

btnImportMahasiswa.addEventListener('click', async () => {
    if (!ensureValidAdminSession()) return;
    const rawText = importMahasiswaText.value.trim();
    if (!rawText) {
        showBoxAlert(importAlert, 'Masukkan data mahasiswa terlebih dahulu.', 'error');
        return;
    }

    const preview = parseImportPreview(rawText);
    if (preview.valid === 0) {
        showBoxAlert(importAlert, 'Tidak ada baris valid (format: NIM, Nama, Prodi, Email [opsional]).', 'error');
        return;
    }

    setImportLoading(true);
    showBoxAlert(importAlert, '', '');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'import_mahasiswa',
                idToken: adminData.idToken,
                rawText: rawText
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            showBoxAlert(importAlert, result.message, 'success');
            importMahasiswaText.value = '';
            importFileInput.value = '';
            importFileName.textContent = 'Belum ada file dipilih';
            importPreview.textContent = '0 baris valid siap diimpor';
        } else {
            showBoxAlert(importAlert, 'Error: ' + result.message, 'error');
        }
    } catch (error) {
        console.error('Import Error:', error);
        showBoxAlert(importAlert, 'Gagal mengimpor data mahasiswa.', 'error');
    } finally {
        setImportLoading(false);
    }
});

// === RESET IKATAN EMAIL NIM ===
btnUnbindNim.addEventListener('click', async () => {
    if (!ensureValidAdminSession()) return;
    const nim = unbindNimInput.value.trim();
    if (!/^[0-9]+$/.test(nim)) {
        showBoxAlert(unbindAlert, 'Masukkan NIM angka yang valid.', 'error');
        return;
    }

    if (!confirm(`Reset kolom Email_Terikat untuk NIM ${nim}? Mahasiswa dapat melakukan klaim ulang setelah direset.`)) {
        return;
    }

    btnUnbindNim.disabled = true;
    btnUnbindNim.textContent = 'Mereset...';
    showBoxAlert(unbindAlert, '', '');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'unbind_nim',
                idToken: adminData.idToken,
                nim: nim
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            showBoxAlert(unbindAlert, result.message, 'success');
            unbindNimInput.value = '';
        } else {
            showBoxAlert(unbindAlert, 'Error: ' + result.message, 'error');
        }
    } catch (error) {
        console.error('Unbind Error:', error);
        showBoxAlert(unbindAlert, 'Gagal mereset ikatan NIM.', 'error');
    } finally {
        btnUnbindNim.disabled = false;
        btnUnbindNim.textContent = 'Reset Ikatan';
    }
});

// === AI INPUT (GEMINI) ===
btnAiProcess.addEventListener('click', async () => {
    if (!ensureValidAdminSession()) return;
    const text = aiInputText.value.trim();
    if (!text) {
        showAiAlert('Masukkan teks laporan terlebih dahulu.', 'error');
        return;
    }

    setAiLoading(true);
    showAiAlert('', '');

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'ai_input',
                idToken: adminData.idToken,
                textInput: text
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();
        if (isAuthErrorResponse(result)) {
            forceAdminLogout(result.message);
            return;
        }
        if (result.status === 'success') {
            showAiAlert(result.message, 'success');
            aiInputText.value = '';
            fetchDashboardData(); // Refresh UI setelah AI berhasil nambah data
        } else {
            showAiAlert('AI Error: ' + result.message, 'error');
        }
    } catch (error) {
        console.error('AI Error:', error);
        showAiAlert('Gagal terhubung ke AI.', 'error');
    } finally {
        setAiLoading(false);
    }
});

function setAiLoading(isLoading) {
    btnAiProcess.disabled = isLoading;
    if (isLoading) {
        btnAiProcess.querySelector('.btn-text-content').textContent = 'AI Sedang Memproses...';
        aiLoader.classList.remove('hidden');
    } else {
        btnAiProcess.querySelector('.btn-text-content').textContent = 'Proses dengan AI';
        aiLoader.classList.add('hidden');
    }
}

function setImportLoading(isLoading) {
    btnImportMahasiswa.disabled = isLoading;
    importMahasiswaText.disabled = isLoading;
    importFileInput.disabled = isLoading;
    if (isLoading) {
        btnImportMahasiswa.querySelector('.btn-text-content').textContent = 'Mengimpor...';
        importLoader.classList.remove('hidden');
    } else {
        btnImportMahasiswa.querySelector('.btn-text-content').textContent = 'Import Mahasiswa';
        importLoader.classList.add('hidden');
    }
}

function showAiAlert(message, type) {
    showBoxAlert(aiAlert, message, type);
}

function showBoxAlert(element, message, type) {
    if (!message) {
        element.classList.add('hidden');
        return;
    }
    element.textContent = message;
    element.className = `alert ${type}`;
    element.classList.remove('hidden');
}
