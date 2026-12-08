// === KONFIGURASI ===
const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbyVhhN-cxpHcjNG-YLRvRXkfGtFQe6xMDmyLCl1nO-V5y-Q53Mj-nMPrE5kKwDBLhSu/exec';
const ALLOWED_DOMAIN = 'upi.edu';

// === STATE ===
let currentUserData = null; // { name, email, picture, idToken }
let nimVerificationMode = 'none'; // 'none' | 'claimed' | 'unclaimed' | 'not_found' | 'forbidden'
let isLookupInFlight = false;
let isSubmitInFlight = false;
let isCsSubmitInFlight = false;
let lastLookedUpNim = '';

// === DOM ELEMENTS ===
const authSection = document.getElementById('authSection');
const authAlert = document.getElementById('authAlert');
const formSection = document.getElementById('formSection');
const submissionForm = document.getElementById('submissionForm');
const userAvatar = document.getElementById('userAvatar');
const userEmailDisplay = document.getElementById('userEmailDisplay');
const logoutBtn = document.getElementById('logoutBtn');
const submitBtn = document.getElementById('submitBtn');
const btnTextContent = submitBtn.querySelector('.btn-text-content');
const btnLoader = document.getElementById('btnLoader');
const alertBox = document.getElementById('alertBox');

// Elemen Validasi NIM & Auto-Fill
const nimInput = document.getElementById('nim');
const checkNimBtn = document.getElementById('checkNimBtn');
const namaGroup = document.getElementById('namaGroup');
const namaInput = document.getElementById('nama');
const prodiInput = document.getElementById('prodi');
const prodiHint = document.getElementById('prodiHint');
const nimLoader = document.getElementById('nimLoader');
const nimPesan = document.getElementById('nimPesan');

// Elemen In-App CS Form
const csFormSection = document.getElementById('csFormSection');
const csForm = document.getElementById('csForm');
const csEmailInput = document.getElementById('csEmail');
const csNimInput = document.getElementById('csNim');
const csNamaInput = document.getElementById('csNama');
const csProdiInput = document.getElementById('csProdi');
const csPesanInput = document.getElementById('csPesan');
const csSubmitBtn = document.getElementById('csSubmitBtn');
const csBtnText = document.getElementById('csBtnText');
const csBtnLoader = document.getElementById('csBtnLoader');
const csCancelBtn = document.getElementById('csCancelBtn');

// === SCROLL ANIMATION ===
const setupScrollAnimations = () => {
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) entry.target.classList.add('visible');
        });
    }, { threshold: 0.1, rootMargin: '0px 0px -50px 0px' });
    document.querySelectorAll('.animate-on-scroll').forEach(el => observer.observe(el));
};
document.addEventListener('DOMContentLoaded', setupScrollAnimations);

// === GOOGLE AUTHENTICATION ===
function handleCredentialResponse(response) {
    try {
        hideAuthAlert();
        const payload = decodeJwtResponse(response.credential);
        const email = String(payload.email || '').trim().toLowerCase();
        const hostedDomain = String(payload.hd || '').trim().toLowerCase();

        if (!email.endsWith(`@${ALLOWED_DOMAIN}`) || hostedDomain !== ALLOWED_DOMAIN || !payload.email_verified) {
            if (window.google?.accounts?.id) {
                google.accounts.id.disableAutoSelect();
            }
            currentUserData = null;
            showAuthAlert(`Akses ditolak! Harap login menggunakan akun Google resmi @${ALLOWED_DOMAIN}.`, 'error');
            return;
        }

        currentUserData = {
            name: payload.name || '',
            email: email,
            picture: payload.picture || '',
            idToken: response.credential
        };

        userEmailDisplay.textContent = currentUserData.email;
        userAvatar.style.backgroundImage = currentUserData.picture ? `url(${currentUserData.picture})` : '';

        authSection.classList.add('hidden');
        formSection.classList.remove('hidden');
        resetNimFields();

        const mainCard = document.getElementById('mainCard');
        mainCard.classList.remove('visible');
        setTimeout(() => mainCard.classList.add('visible'), 50);

    } catch (error) {
        console.error('Authentication Error:', error);
        showAuthAlert('Gagal melakukan autentikasi. Silakan coba lagi.', 'error');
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

function isTokenExpired(token) {
    try {
        const payload = decodeJwtResponse(token);
        if (!payload.exp) return true;
        return Number(payload.exp) * 1000 <= Date.now();
    } catch (e) {
        return true;
    }
}

function ensureValidStudentSession() {
    if (!currentUserData || !currentUserData.idToken) {
        forceLogout('Sesi login tidak ditemukan. Silakan masuk kembali.');
        return false;
    }
    if (isTokenExpired(currentUserData.idToken)) {
        forceLogout('Sesi login Google Anda telah kedaluwarsa. Silakan login ulang dengan akun @upi.edu.');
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

function forceLogout(alertMessage = '') {
    currentUserData = null;
    lastLookedUpNim = '';
    if (window.google?.accounts?.id) {
        google.accounts.id.disableAutoSelect();
    }
    submissionForm.reset();
    csForm.reset();
    resetNimFields();
    hideAlert();
    formSection.classList.add('hidden');
    authSection.classList.remove('hidden');
    if (alertMessage) {
        showAuthAlert(alertMessage, 'error');
    } else {
        hideAuthAlert();
    }
}

logoutBtn.addEventListener('click', () => forceLogout());

// === LOGIKA VALIDASI & AUTO-FILL NIM ===
function resetNimFields() {
    nimVerificationMode = 'none';
    namaGroup.classList.remove('hidden');
    namaInput.value = '';
    namaInput.required = false;

    prodiInput.value = '';
    prodiInput.readOnly = true;
    prodiInput.placeholder = 'Terisi otomatis / pilih Prodi saat klaim pertama...';
    prodiHint.textContent = '';
    prodiHint.classList.add('hidden');

    nimPesan.textContent = '';
    nimPesan.style.color = 'var(--text-muted)';

    hideCsForm();
    submitBtn.disabled = true;
}

function showCsForm(nimVal) {
    if (!currentUserData) return;
    csEmailInput.value = currentUserData.email;
    csNimInput.value = nimVal;
    csFormSection.classList.remove('hidden');
}

function hideCsForm() {
    csFormSection.classList.add('hidden');
    csForm.reset();
}

async function performNimLookup(force = false) {
    if (isSubmitInFlight || isLookupInFlight) return;
    if (!ensureValidStudentSession()) return;

    const nimVal = nimInput.value.trim();
    if (!nimVal) {
        lastLookedUpNim = '';
        resetNimFields();
        return;
    }

    if (!/^[0-9]+$/.test(nimVal)) {
        lastLookedUpNim = '';
        resetNimFields();
        nimPesan.style.color = 'var(--error-text)';
        nimPesan.textContent = '❌ NIM hanya boleh berisi angka.';
        return;
    }

    if (!force && nimVal === lastLookedUpNim && nimVerificationMode !== 'none') {
        return;
    }

    isLookupInFlight = true;
    nimLoader.classList.remove('hidden');
    checkNimBtn.disabled = true;
    nimPesan.textContent = 'Memeriksa data NIM...';
    nimPesan.style.color = 'var(--text-muted)';
    hideAlert();
    hideCsForm();
    submitBtn.disabled = true;

    try {
        const params = new URLSearchParams({
            action: 'lookup_nim',
            nim: nimVal,
            idToken: currentUserData.idToken
        });
        const response = await fetch(`${APPS_SCRIPT_URL}?${params.toString()}`);
        const result = await response.json();

        if (isAuthErrorResponse(result)) {
            forceLogout(result.message);
            return;
        }

        lastLookedUpNim = nimVal;

        if (result.status === 'success') {
            // NIM sudah terikat dengan akun email user ini -> auto-fill Nama & Prodi
            nimVerificationMode = 'claimed';
            namaGroup.classList.remove('hidden');
            namaInput.value = result.data.nama;
            namaInput.readOnly = true;

            prodiInput.value = result.data.prodi;
            prodiInput.readOnly = true;
            prodiHint.classList.add('hidden');

            nimPesan.style.color = 'var(--success-text)';
            nimPesan.textContent = '✅ Data mahasiswa terverifikasi dan sesuai dengan akun UPI Anda.';
            submitBtn.disabled = false;

        } else if (result.status === 'unclaimed') {
            // Klaim pertama: JANGAN bocorkan Nama & Prodi; minta isi/pilih Prodi
            nimVerificationMode = 'unclaimed';
            namaGroup.classList.add('hidden');
            namaInput.value = '';
            namaInput.required = false;

            prodiInput.value = '';
            prodiInput.readOnly = false;
            prodiInput.placeholder = 'Pilih atau ketik Program Studi Anda...';
            prodiHint.textContent = 'Verifikasi klaim pertama: pastikan Program Studi sesuai dengan data akademik Anda sebelum NIM dikunci ke akun ini.';
            prodiHint.classList.remove('hidden');

            nimPesan.style.color = 'var(--warning-text)';
            nimPesan.textContent = '🔐 ' + (result.message || 'NIM ditemukan dan belum terikat akun. Silakan verifikasi Program Studi.');
            submitBtn.disabled = false;
            prodiInput.focus();

        } else if (result.status === 'not_found') {
            nimVerificationMode = 'not_found';
            namaGroup.classList.remove('hidden');
            namaInput.value = '';
            prodiInput.value = '';
            prodiInput.readOnly = true;
            prodiHint.classList.add('hidden');

            nimPesan.style.color = 'var(--error-text)';
            nimPesan.textContent = '❌ ' + (result.message || 'NIM tidak terdaftar.');
            submitBtn.disabled = true;
            showCsForm(nimVal);

        } else if (result.status === 'forbidden_nim') {
            nimVerificationMode = 'forbidden';
            namaGroup.classList.remove('hidden');
            namaInput.value = '';
            prodiInput.value = '';
            prodiInput.readOnly = true;
            prodiHint.classList.add('hidden');

            nimPesan.style.color = 'var(--error-text)';
            nimPesan.textContent = '⛔ ' + (result.message || 'Akses ke NIM ini ditolak.');
            submitBtn.disabled = true;

        } else {
            nimVerificationMode = 'none';
            nimPesan.style.color = 'var(--error-text)';
            nimPesan.textContent = '❌ ' + (result.message || 'Gagal memvalidasi NIM.');
            submitBtn.disabled = true;
        }
    } catch (e) {
        console.error('Lookup Error:', e);
        nimPesan.style.color = 'var(--error-text)';
        nimPesan.textContent = '❌ Gagal menghubungi server akademik.';
        submitBtn.disabled = true;
    } finally {
        isLookupInFlight = false;
        nimLoader.classList.add('hidden');
        checkNimBtn.disabled = false;
    }
}

nimInput.addEventListener('input', () => {
    const currentNim = nimInput.value.trim();
    if (currentNim !== lastLookedUpNim) {
        lastLookedUpNim = '';
        resetNimFields();
    }
});

nimInput.addEventListener('blur', () => performNimLookup(false));
nimInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        performNimLookup(true);
    }
});
checkNimBtn.addEventListener('click', () => performNimLookup(true));

// === FORM SUBMISSION (PENGAJUAN SURAT) ===
submissionForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (!ensureValidStudentSession()) {
        return;
    }

    if (isSubmitInFlight || isLookupInFlight) return;

    const nimVal = nimInput.value.trim();
    const prodiVal = prodiInput.value.trim();

    if (nimVerificationMode !== 'claimed' && nimVerificationMode !== 'unclaimed') {
        showAlert('Silakan cek dan pastikan NIM Anda valid terlebih dahulu.', 'error');
        return;
    }

    if (nimVerificationMode === 'unclaimed' && !prodiVal) {
        showAlert('Program Studi wajib diisi untuk verifikasi klaim pertama NIM.', 'error');
        prodiInput.focus();
        return;
    }

    const payload = {
        action: 'submit_form',
        idToken: currentUserData.idToken,
        nim: nimVal,
        prodi: prodiVal
    };

    let submissionCompleted = false;
    setLoadingState(true);
    hideAlert();

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify(payload),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();

        if (isAuthErrorResponse(result)) {
            forceLogout(result.message);
            return;
        }

        if (result.status === 'success_approved') {
            submissionCompleted = true;
            showAlert('Berhasil! ' + result.message, 'success');
            submissionForm.reset();
            lastLookedUpNim = '';
            resetNimFields();
        } else if (result.status === 'success_pending') {
            submissionCompleted = true;
            showAlert('Perhatian: ' + result.message, 'warning');
            submissionForm.reset();
            lastLookedUpNim = '';
            resetNimFields();
        } else if (result.status === 'rate_limited') {
            showAlert('⏳ ' + result.message, 'warning');
        } else if (result.status === 'not_found') {
            showAlert(result.message, 'error');
            showCsForm(nimVal);
            submissionCompleted = true;
            submitBtn.disabled = true;
        } else {
            throw new Error(result.message || 'Terjadi kesalahan pada server.');
        }

    } catch (error) {
        console.error('Submission Error:', error);
        showAlert(error.message || 'Gagal mengirim permohonan. Pastikan koneksi stabil.', 'error');
    } finally {
        setLoadingState(false, !submissionCompleted && (nimVerificationMode === 'claimed' || nimVerificationMode === 'unclaimed'));
    }
});

// === FORM SUBMISSION (IN-APP CS TICKET) ===
csForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    if (!ensureValidStudentSession()) {
        return;
    }

    if (isCsSubmitInFlight) return;

    const nimVal = csNimInput.value.trim();
    const namaVal = csNamaInput.value.trim();
    const prodiVal = csProdiInput.value.trim();
    const pesanVal = csPesanInput.value.trim();

    if (!nimVal || !namaVal || !prodiVal || !pesanVal) {
        showAlert('Harap lengkapi seluruh kolom form pengaduan CS.', 'error');
        return;
    }

    setCsLoadingState(true);
    hideAlert();

    try {
        const response = await fetch(APPS_SCRIPT_URL, {
            method: 'POST',
            body: JSON.stringify({
                action: 'submit_cs_ticket',
                idToken: currentUserData.idToken,
                nim: nimVal,
                nama: namaVal,
                prodi: prodiVal,
                pesan: pesanVal
            }),
            headers: { 'Content-Type': 'text/plain;charset=utf-8' }
        });

        const result = await response.json();

        if (isAuthErrorResponse(result)) {
            forceLogout(result.message);
            return;
        }

        if (result.status === 'success') {
            showAlert('✅ ' + result.message, 'success');
            csNamaInput.value = '';
            csProdiInput.value = '';
            csPesanInput.value = '';
            hideCsForm();
            submissionForm.reset();
            lastLookedUpNim = '';
            resetNimFields();
        } else {
            throw new Error(result.message || 'Gagal mengirim pengaduan CS.');
        }
    } catch (error) {
        console.error('CS Ticket Error:', error);
        showAlert(error.message || 'Gagal mengirim laporan ke CS. Silakan coba lagi.', 'error');
    } finally {
        setCsLoadingState(false);
    }
});

csCancelBtn.addEventListener('click', () => {
    hideCsForm();
    hideAlert();
    nimInput.focus();
    nimInput.select();
});

// === UI HELPERS ===
function setLoadingState(isLoading, keepSubmitEnabled = false) {
    isSubmitInFlight = isLoading;
    nimInput.disabled = isLoading;
    checkNimBtn.disabled = isLoading;
    prodiInput.disabled = isLoading;

    if (isLoading) {
        submitBtn.disabled = true;
        btnTextContent.textContent = 'Memproses...';
        btnLoader.classList.remove('hidden');
    } else {
        submitBtn.disabled = !keepSubmitEnabled;
        btnTextContent.textContent = 'Ajukan Surat';
        btnLoader.classList.add('hidden');
    }
}

function setCsLoadingState(isLoading) {
    isCsSubmitInFlight = isLoading;
    csSubmitBtn.disabled = isLoading;
    csCancelBtn.disabled = isLoading;
    csNamaInput.disabled = isLoading;
    csProdiInput.disabled = isLoading;
    csPesanInput.disabled = isLoading;

    if (isLoading) {
        csBtnText.textContent = 'Mengirim Laporan...';
        csBtnLoader.classList.remove('hidden');
    } else {
        csBtnText.textContent = 'Kirim Pengaduan ke CS';
        csBtnLoader.classList.add('hidden');
    }
}

function showAlert(message, type) {
    alertBox.textContent = message;
    alertBox.className = `alert ${type}`;
    alertBox.classList.remove('hidden');
}

function hideAlert() {
    alertBox.textContent = '';
    alertBox.classList.add('hidden');
}

function showAuthAlert(message, type) {
    authAlert.textContent = message;
    authAlert.className = `alert ${type}`;
    authAlert.classList.remove('hidden');
}

function hideAuthAlert() {
    authAlert.textContent = '';
    authAlert.classList.add('hidden');
}
