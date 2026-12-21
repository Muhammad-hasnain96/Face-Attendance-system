let superAdminActiveTenantId = null;
let superAdminActiveTenantName = null;

// DigitalSofts Enterprise AI Attendance & Surveillance System

let currentUser = null;

let currentTab = 'dashboard';

let searchDebounceTimeout = null;

let statsInterval = null;

let attendanceInterval = null;

let selectedPhotosList = []; // Array of { fileOrBlob, previewUrl, name }

let webcamStream = null;

let currentManagingEmpId = '';

let employeesMap = {};

function getCoveringBadge(coveringType) {

    const cov = (coveringType || 'Normal').toLowerCase();

    if (cov === 'mask') {

        return `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30"><i class="fa-solid fa-head-side-mask mr-1 text-[10px]"></i>Mask</span>`;

    }

    return `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-slate-800 text-slate-400 border border-slate-700/60"><i class="fa-regular fa-face-smile mr-1 text-[10px]"></i>Clear Face</span>`;

}

// Global Fetch Interceptor for Bearer Tokens & 401 Session Expiry

const _originalFetch = window.fetch;

window.fetch = async function(...args) {

    let [resource, config] = args;

    config = config || {};

    config.headers = config.headers || {};

    const token = localStorage.getItem('auth_token');

    if (config.headers instanceof Headers) {

        if (token && !config.headers.has('Authorization')) {

            config.headers.set('Authorization', `Bearer ${token}`);

        }

        if (superAdminActiveTenantId && !config.headers.has('X-Company-ID')) {

            config.headers.set('X-Company-ID', superAdminActiveTenantId);

        }

    } else {

        if (token && !config.headers['Authorization']) {

            config.headers['Authorization'] = `Bearer ${token}`;

        }

        if (superAdminActiveTenantId && !config.headers['X-Company-ID']) {

            config.headers['X-Company-ID'] = superAdminActiveTenantId;

        }

    }

    args[1] = config;

    const response = await _originalFetch.apply(this, args);

    if (response.status === 401) {

        const url = typeof resource === 'string' ? resource : (resource ? resource.url : '');

        if (!url.includes('/api/auth/login') && !url.includes('/api/auth/me')) {

            if (currentUser) {

                showToast("Session expired. Please log in again.", "error");

                currentUser = null;

                stopDashboardIntervals();

                showLoginView();

            }

        }

    }

    return response;

};

// Authentication & Session Management

function showLoginView() {

    document.documentElement.classList.remove('auth-boot-loading');

    const loginView = document.getElementById('loginView');

    const appRoot = document.getElementById('appRoot');

    const empPortal = document.getElementById('employeePortalView');

    if (loginView) {

        loginView.style.display = 'block';

        loginView.classList.remove('hidden');

    }

    if (appRoot) {

        appRoot.style.display = 'none';

        appRoot.classList.add('hidden');

    }

    if (empPortal) {

        empPortal.style.display = 'none';

        empPortal.classList.add('hidden');

    }

}

function showAdminOrHrView(role) {

    document.documentElement.classList.remove('auth-boot-loading');

    const loginView = document.getElementById('loginView');

    const appRoot = document.getElementById('appRoot');

    const empPortal = document.getElementById('employeePortalView');

    if (loginView) {

        loginView.style.display = 'none';

        loginView.classList.add('hidden');

    }

    if (empPortal) {

        empPortal.style.display = 'none';

        empPortal.classList.add('hidden');

    }

    if (appRoot) {

        appRoot.style.display = 'flex';

        appRoot.classList.remove('hidden');

    }

    // Role-specific navigation toggles

    const navSettings = document.getElementById('nav-settings');

    const adminUserMgmt = document.getElementById('adminUserManagementCard');

    const camCfgCard = document.getElementById('settingsCameraConfigCard');

    const shiftCfgCard = document.getElementById('settingsShiftConfigCard');

    if (role === 'hr') {

        if (navSettings) navSettings.classList.add('hidden');

        if (adminUserMgmt) adminUserMgmt.classList.add('hidden');

    } else {

        if (navSettings) navSettings.classList.remove('hidden');

        if (adminUserMgmt) adminUserMgmt.classList.remove('hidden');

    }

    // Super Admin handles platform approvals, cloud/AI params & credentials — not per-company cameras/shifts
    const isSuperAdmin = (role === 'super_admin');
    if (camCfgCard) camCfgCard.classList.toggle('hidden', isSuperAdmin);
    if (shiftCfgCard) shiftCfgCard.classList.toggle('hidden', isSuperAdmin);

}

function showEmployeePortalView() {

    document.documentElement.classList.remove('auth-boot-loading');

    const loginView = document.getElementById('loginView');

    const appRoot = document.getElementById('appRoot');

    const empPortal = document.getElementById('employeePortalView');

    if (loginView) {

        loginView.style.display = 'none';

        loginView.classList.add('hidden');

    }

    if (appRoot) {

        appRoot.style.display = 'none';

        appRoot.classList.add('hidden');

    }

    if (empPortal) {

        empPortal.style.display = 'flex';

        empPortal.classList.remove('hidden');

    }

}

function toggleLoginPasswordVisibility() {

    const input = document.getElementById('loginPassword');

    const icon = document.getElementById('loginPassEyeIcon');

    if (!input || !icon) return;

    if (input.type === 'password') {

        input.type = 'text';

        icon.classList.remove('fa-eye');

        icon.classList.add('fa-eye-slash');

    } else {

        input.type = 'password';

        icon.classList.remove('fa-eye-slash');

        icon.classList.add('fa-eye');

    }

}

function updateUserProfileUI(user) {

    if (!user) return;

    const initialEl = document.getElementById('headerUserInitial');

    const nameEl = document.getElementById('headerUserName');

    const roleEl = document.getElementById('headerUserRole');

    const displayName = user.full_name || user.username || 'User';

    if (initialEl) initialEl.innerText = displayName.charAt(0).toUpperCase();

    if (nameEl) nameEl.innerText = displayName;

    // Populate Sidebar Footer Company / Username
    const sbInitial = document.getElementById('sidebarUserInitial');
    const sbCompany = document.getElementById('sidebarUserCompany');
    const sbUser = document.getElementById('sidebarUserName');
    if (sbInitial) sbInitial.innerText = displayName.charAt(0).toUpperCase();
    if (sbCompany) {
        sbCompany.innerText = user.company_name || (user.role === 'super_admin' || user.role === 'admin' ? 'DigitalSofts Platform' : displayName);
    }
    if (sbUser) {
        sbUser.innerText = `@${user.username || 'user'}`;
    }

    if (roleEl) {

        if (user.role === 'super_admin' || user.role === 'admin') {

            roleEl.innerText = 'Platform Super Admin';

            roleEl.className = 'text-[10px] text-orange-600 font-mono font-bold leading-tight';

        } else if (user.role === 'company_admin') {

            roleEl.innerText = 'Company Admin';

            roleEl.className = 'text-[10px] text-emerald-600 font-mono font-bold leading-tight';

        } else if (user.role === 'hr') {

            roleEl.innerText = 'HR Manager';

            roleEl.className = 'text-[10px] text-emerald-600 font-mono leading-tight';

        } else {

            roleEl.innerText = 'Staff Member';

            roleEl.className = 'text-[10px] text-cyan-600 font-mono leading-tight';

        }

    }

}

function routeByRole(user) {
    if (!user) {
        showLoginView();
        return;
    }

    localStorage.setItem('digitalsofts_logged_in', '1');
    document.documentElement.classList.remove('auth-boot-loading');

    const superNav = document.getElementById('superAdminSidebarNav');
    const companyNav = document.getElementById('companySidebarNav');
    const enrollBtn = document.getElementById('headerEnrollStaffBtn');

    const hashTab = (window.location.hash || '').replace('#', '').trim();
    const savedTab = hashTab || localStorage.getItem('digitalsofts_active_tab') || '';

    if (user.role === 'employee') {
        stopDashboardIntervals();
        showEmployeePortalView();
        loadMyAttendance();
    } else if (user.role === 'super_admin') {
        showAdminOrHrView(user.role);
        initAppAfterLogin();
        // Show ONLY Super Admin navigation, hide single-company operations & enroll button
        if (superNav) superNav.classList.remove('hidden');
        if (companyNav) companyNav.classList.add('hidden');
        if (enrollBtn) enrollBtn.classList.add('hidden');
        loadCompaniesFleet();
        loadSystemUsers();
        loadSubscriptionRequests();
        const superAllowed = ['companies', 'subscriptions', 'settings'];
        switchTab(superAllowed.includes(savedTab) ? savedTab : 'companies');
    } else {
        // company_admin, hr, operator
        showAdminOrHrView(user.role);
        initAppAfterLogin();
        // Show Company operational navigation, hide Super Admin console
        if (superNav) superNav.classList.add('hidden');
        if (companyNav) companyNav.classList.remove('hidden');
        if (enrollBtn) enrollBtn.classList.remove('hidden');
        const tenantAllowed = user.role === 'hr'
            ? ['dashboard', 'cameras', 'attendance', 'working-hours', 'absent', 'events', 'unknown', 'employees']
            : ['dashboard', 'cameras', 'attendance', 'working-hours', 'absent', 'events', 'unknown', 'employees', 'settings'];
        switchTab(tenantAllowed.includes(savedTab) ? savedTab : 'dashboard');
    }
}

async function checkAuth() {

    try {

        const res = await fetch('/api/auth/me');

        if (res.ok) {

            const data = await res.json();

            if (data.authenticated && data.user) {

                currentUser = data.user;

                updateUserProfileUI(currentUser);

                routeByRole(currentUser);

                return true;

            }

        }

    } catch (e) {

        console.warn("Auth check failed:", e);

    }

    

    localStorage.removeItem('digitalsofts_logged_in');
    localStorage.removeItem('auth_token');
    currentUser = null;

    stopDashboardIntervals();

    showLoginView();

    return false;

}

async function handleLogin(event) {

    if (event) {

        event.preventDefault();

        event.stopPropagation();

    }

    const usernameInput = document.getElementById('loginUsername');

    const passwordInput = document.getElementById('loginPassword');

    const rememberMeInput = document.getElementById('loginRememberMe');

    const errorBox = document.getElementById('loginError');

    const errorText = document.getElementById('loginErrorText');

    const btn = document.getElementById('loginSubmitBtn');

    const btnText = document.getElementById('loginBtnText');

    const spinner = document.getElementById('loginSpinner');

    const username = usernameInput ? usernameInput.value.trim() : '';

    const password = passwordInput ? passwordInput.value : '';

    const rememberMe = rememberMeInput ? rememberMeInput.checked : true;

    if (!username || !password) {

        if (errorBox) {

            errorText.innerText = 'Please enter both username and password.';

            errorBox.classList.remove('hidden');

            errorBox.style.display = 'flex';

        }

        return;

    }

    if (errorBox) {

        errorBox.classList.add('hidden');

        errorBox.style.display = 'none';

    }

    if (btn) btn.disabled = true;

    if (btnText) btnText.innerText = 'Authenticating...';

    if (spinner) {

        spinner.classList.remove('hidden');

        spinner.style.display = 'inline-block';

    }

    try {

        const res = await fetch('/api/auth/login', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                username: username,

                password: password,

                remember_me: rememberMe

            })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            if (data.token) {

                localStorage.setItem('auth_token', data.token);

            }

            currentUser = data.user;

            updateUserProfileUI(currentUser);

            showToast(`Welcome back, ${currentUser.full_name || currentUser.username}!`, 'success');

            routeByRole(currentUser);

        } else {

            if (errorBox) {

                errorText.innerText = data.detail || data.message || 'Invalid username or password.';

                errorBox.classList.remove('hidden');

                errorBox.style.display = 'flex';

            }

            showToast('Authentication failed: Invalid credentials', 'error');

        }

    } catch (e) {

        if (errorBox) {

            errorText.innerText = 'Network error connecting to server. Please check your connection.';

            errorBox.classList.remove('hidden');

            errorBox.style.display = 'flex';

        }

    } finally {

        if (btn) btn.disabled = false;

        if (btnText) btnText.innerText = 'Sign In to Console';

        if (spinner) {

            spinner.classList.add('hidden');

            spinner.style.display = 'none';

        }

    }

}

async function logout() {

    try {

        await fetch('/api/auth/logout', { method: 'POST' });

    } catch (e) {

        console.warn("Logout error:", e);

    }

    localStorage.removeItem('auth_token');
    localStorage.removeItem('digitalsofts_logged_in');
    localStorage.removeItem('digitalsofts_active_tab');
    if (window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
    }

    currentUser = null;

    stopDashboardIntervals();

    document.querySelectorAll('.camera-feed-img').forEach(img => {

        img.src = '';

    });

    showLoginView();

    showToast("Signed out successfully", "info");

}

// Attach globally to window

window.handleLogin = handleLogin;

window.logout = logout;

window.toggleLoginPasswordVisibility = toggleLoginPasswordVisibility;

window.showLoginView = showLoginView;

window.showAdminOrHrView = showAdminOrHrView;

window.showEmployeePortalView = showEmployeePortalView;

window.routeByRole = routeByRole;

async function handleChangePassword(event) {

    event.preventDefault();

    const currInput = document.getElementById('currentPassword');

    const newInput = document.getElementById('newPassword');

    if (!currInput || !newInput) return;

    const currentPassword = currInput.value;

    const newPassword = newInput.value;

    if (!newPassword || newPassword.length < 6) {

        showToast("New password must be at least 6 characters", "error");

        return;

    }

    try {

        const res = await fetch('/api/auth/change_password', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                current_password: currentPassword,

                new_password: newPassword

            })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast(data.message || "Password updated successfully!", "success");

            currInput.value = '';

            newInput.value = '';

        } else {

            showToast(data.detail || data.message || "Failed to update password", "error");

        }

    } catch (e) {

        showToast("Network error updating password", "error");

    }

}

// Digital Clock (Pakistan Standard Time - PKT, UTC+5)

function getPKTTimeStr() {

    try {

        return new Date().toLocaleTimeString('en-US', { hour12: false, timeZone: 'Asia/Karachi' });

    } catch (e) {

        return new Date().toLocaleTimeString('en-US', { hour12: false });

    }

}

function getPKTTodayDate() {

    try {

        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());

    } catch (e) {

        return new Date().toISOString().split('T')[0];

    }

}

function updateClock() {

    const timeStr = getPKTTimeStr();

    const clockEl = document.getElementById('currentTime');

    if (clockEl) clockEl.innerText = timeStr;

    const empClockEl = document.getElementById('empCurrentTime');

    if (empClockEl) empClockEl.innerText = timeStr;

}

setInterval(updateClock, 1000);

updateClock();

// --- EMPLOYEE SELF-SERVICE PORTAL LOGIC ---

async function loadMyAttendance() {

    const dateInput = document.getElementById('empFilterDate');

    const dateVal = dateInput ? dateInput.value : '';

    let url = '/api/my_attendance';

    if (dateVal) url += `?date=${encodeURIComponent(dateVal)}`;

    const tbody = document.getElementById('empAttendanceTableBody');

    if (!tbody) return;

    try {

        const res = await fetch(url);

        if (!res.ok) {

            tbody.innerHTML = `<tr><td colspan="5" class="py-6 text-center text-rose-400">Error loading attendance: ${res.statusText}</td></tr>`;

            return;

        }

        const data = await res.json();

        // Update Profile Elements
        const p = data.profile || data.employee;
        if (p) {

            const nameEl = document.getElementById('empHeaderName');

            const idEl = document.getElementById('empHeaderId');

            const bannerName = document.getElementById('empBannerName');

            const bannerDept = document.getElementById('empBannerDept');

            const initialEl = document.getElementById('empAvatarInitial');

            const imgEl = document.getElementById('empAvatarImg');

            if (nameEl) nameEl.innerText = p.name || 'Employee';

            if (idEl) idEl.innerText = p.employee_id || '';

            if (bannerName) bannerName.innerText = p.name || 'Employee';

            if (bannerDept) bannerDept.innerText = `Department: ${p.department || 'General'}`;

            if (p.photo_path && imgEl) {

                imgEl.src = `/faces/${p.photo_path}`;

                imgEl.classList.remove('hidden');

                if (initialEl) initialEl.classList.add('hidden');

            } else if (initialEl) {

                initialEl.innerText = (p.name || 'E').charAt(0).toUpperCase();

                initialEl.classList.remove('hidden');

                if (imgEl) imgEl.classList.add('hidden');

            }

        }

        // Today's Status
        const todayTimeEl = document.getElementById('empTodayTime');
        const todayLocEl = document.getElementById('empTodayLocation');
        const todayIcon = document.getElementById('empTodayIcon');
        const kpiStatus = document.getElementById('empKpiStatus');
        const dsToday = data.daily_summary || {};
        const tsToday = data.today_stats || {};

        if (data.today_record || data.today_checkout) {

            const tr = data.today_record;

            const tout = data.today_checkout;

            const isCurrentlyOut = tout && (!tr || tout.id > tr.id);

            if (isCurrentlyOut) {

                const sStat = tout.shift_status || 'Checked-Out';

                if (todayTimeEl) todayTimeEl.innerText = `Checked OUT at ${tout.time} (${tout.work_hours || 0}h worked)`;

                if (todayLocEl) todayLocEl.innerText = `${tout.camera_name} • ${sStat}`;

                if (sStat.includes('Short Leave')) {

                    if (kpiStatus) {

                        kpiStatus.innerText = 'On Short Leave';

                        kpiStatus.className = 'text-lg font-bold text-amber-500';

                    }

                    if (todayIcon) {

                        todayIcon.className = 'w-10 h-10 rounded-xl bg-amber-500/10 text-amber-500 border border-amber-500/30 flex items-center justify-center text-lg';

                        todayIcon.innerHTML = '<i class="fa-solid fa-person-walking-arrow-right"></i>';

                    }

                } else {

                    if (kpiStatus) {

                        kpiStatus.innerText = 'Checked-Out Today';

                        kpiStatus.className = 'text-lg font-bold text-slate-400';

                    }

                    if (todayIcon) {

                        todayIcon.className = 'w-10 h-10 rounded-xl bg-slate-700/20 text-slate-300 border border-slate-700 flex items-center justify-center text-lg';

                        todayIcon.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i>';

                    }

                }

            } else if (tr) {

                if (todayTimeEl) todayTimeEl.innerText = `Checked in at ${tr.time}`;

                if (todayLocEl) todayLocEl.innerText = `${tr.camera_name} • ${tr.shift_status || 'On-Time'}`;

                if (todayIcon) {

                    todayIcon.className = 'w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-lg';

                    todayIcon.innerHTML = '<i class="fa-solid fa-circle-check"></i>';

                }

                if (kpiStatus) {

                    kpiStatus.innerText = 'Present On-Site';

                    kpiStatus.className = 'text-lg font-bold text-emerald-400';

                }

            }

        } else if (dsToday.is_currently_in || (tsToday.check_in && tsToday.check_in !== '--') || (tsToday.check_out && tsToday.check_out !== '--')) {

            if (dsToday.is_currently_in) {
                const inTime = dsToday.live_session_in || dsToday.first_in || tsToday.check_in || '--';
                if (todayTimeEl) todayTimeEl.innerText = `Checked in at ${inTime}`;
                if (todayLocEl) todayLocEl.innerText = `${dsToday.shift_name || 'General Shift'} • ${dsToday.current_status || 'Active On-Site'}`;
                if (todayIcon) {
                    todayIcon.className = 'w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-500 border border-emerald-500/30 flex items-center justify-center text-lg';
                    todayIcon.innerHTML = '<i class="fa-solid fa-circle-check"></i>';
                }
                if (kpiStatus) {
                    kpiStatus.innerText = 'Present On-Site';
                    kpiStatus.className = 'text-lg font-bold text-emerald-500';
                }
            } else {
                const outTime = tsToday.check_out || dsToday.last_out || '--';
                const hrsStr = dsToday.total_hours_formatted || tsToday.work_hours || '0h 0m';
                if (todayTimeEl) todayTimeEl.innerText = `Checked OUT at ${outTime} (${hrsStr} worked)`;
                if (todayLocEl) todayLocEl.innerText = `${dsToday.shift_name || 'General Shift'} • ${dsToday.work_day_status || tsToday.status || 'Checked-Out'}`;
                if (todayIcon) {
                    todayIcon.className = 'w-10 h-10 rounded-xl bg-slate-100 text-slate-600 border border-slate-200 flex items-center justify-center text-lg';
                    todayIcon.innerHTML = '<i class="fa-solid fa-right-from-bracket"></i>';
                }
                if (kpiStatus) {
                    kpiStatus.innerText = 'Checked-Out Today';
                    kpiStatus.className = 'text-lg font-bold text-slate-600';
                }
            }

        } else {

            if (todayTimeEl) todayTimeEl.innerText = 'Not Marked Today';

            if (todayLocEl) todayLocEl.innerText = 'Walk in front of main entrance camera';

            if (todayIcon) {

                todayIcon.className = 'w-10 h-10 rounded-xl bg-amber-500/10 text-amber-400 border border-amber-500/30 flex items-center justify-center text-lg';

                todayIcon.innerHTML = '<i class="fa-solid fa-hourglass-half"></i>';

            }

            if (kpiStatus) {

                kpiStatus.innerText = 'Not Recorded Yet';

                kpiStatus.className = 'text-lg font-bold text-amber-400';

            }

        }

        // Monthly & Total Stats
        const kpiMonth = document.getElementById('empKpiMonth');
        const kpiTotal = document.getElementById('empKpiTotal');
        const monthDays = (data.stats && data.stats.days_present_this_month != null) ? data.stats.days_present_this_month : 0;
        const totalDays = (data.stats && data.stats.total_days_present != null) ? data.stats.total_days_present : ((data.today_stats && data.today_stats.total_days) || 0);
        if (kpiMonth) kpiMonth.innerText = `${monthDays} Days`;
        if (kpiTotal) kpiTotal.innerText = `${totalDays} Days`;

        // Cumulative Daily Working Hours & Breaks
        if (data.daily_summary) {

            const ds = data.daily_summary;

            const workHoursEl = document.getElementById('empKpiWorkHours');

            const workDetailEl = document.getElementById('empKpiWorkDetail');

            if (workHoursEl) {

                workHoursEl.innerText = ds.total_hours_formatted || formatWorkDuration(ds.total_hours || 0);

            }

            if (workDetailEl) {

                workDetailEl.innerText = `${ds.completed_sessions || 0} Sessions • ${ds.break_minutes || 0}m Break`;

            }

        }

        // History logs table
        const logs = data.history || data.logs || [];

        if (logs.length === 0) {

            tbody.innerHTML = `

                <tr>

                    <td colspan="7" class="py-10 text-center text-slate-500">

                        <i class="fa-solid fa-clipboard-check text-2xl text-slate-600 mb-2"></i>

                        <p>No attendance logs recorded for selected period.</p>

                    </td>

                </tr>

            `;

            return;

        }

        let html = '';

        logs.forEach(log => {

            const snapImg = log.snapshot_image || (log.snapshot_path ? `/snapshots/${log.snapshot_path}` : '');

            const isCheckIn = (log.punch_type || 'IN').toUpperCase() === 'IN';

            const punchBadge = isCheckIn

                ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 whitespace-nowrap"><i class="fa-solid fa-arrow-right text-emerald-600 text-[11px]"></i>Check-in</span>`

                : `<span class="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 whitespace-nowrap"><i class="fa-solid fa-arrow-right text-rose-500 text-[11px]"></i>Check-out</span>`;

            const sStatus = formatStatusBadgeMinutes(log.shift_status || 'On-Time');

            let statusBadge = '';

            if (sStatus.includes('Short Leave')) {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/30"><i class="fa-solid fa-person-walking-arrow-right mr-1 text-[8px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Late')) {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-yellow-500/20 text-yellow-600 border border-yellow-500/30">${sStatus}</span>`;

            } else if (sStatus.includes('Early')) {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-orange-500/20 text-orange-600 border border-orange-500/30">${sStatus}</span>`;

            } else if (sStatus.includes('Break')) {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-blue-500/20 text-blue-600 border border-blue-500/30">${sStatus}</span>`;

            } else if (sStatus.includes('Re-entry')) {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/20 text-cyan-600 border border-cyan-500/30">${sStatus}</span>`;

            } else {

                statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-600 border border-emerald-500/30">${sStatus}</span>`;

            }

            const isManual = (log.camera_name || '').toLowerCase().includes('manual') || (Number(log.confidence || 0) <= 1);
            const accBadge = isManual
                ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">Manual</span>`
                : `<span class="px-2 py-0.5 rounded-full font-mono text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 whitespace-nowrap">${log.confidence}% match</span>`;

            html += `

                <tr class="hover:bg-orange-50/30 transition">

                    <td class="py-3 px-4 font-mono font-medium text-slate-700 whitespace-nowrap">${log.date}</td>

                    <td class="py-3 px-4 font-mono font-bold text-orange-600 whitespace-nowrap">${log.time}</td>

                    <td class="py-3 px-4 whitespace-nowrap">${punchBadge}</td>

                    <td class="py-3 px-4 whitespace-nowrap">${statusBadge}</td>

                    <td class="py-3 px-4 text-slate-700 whitespace-nowrap">

                        <i class="fa-solid fa-video text-slate-400 text-[10px] mr-1"></i>

                        <span>${log.camera_name}</span>

                    </td>

                    <td class="py-3 px-4 whitespace-nowrap">

                        ${accBadge}

                    </td>

                    <td class="py-3 px-4 text-right whitespace-nowrap">

                        ${snapImg ? `

                            <button onclick="openSnapshotModal('${snapImg}', 'Verified Attendance: ${log.date} ${log.time}', '${log.camera_name} • ${isManual ? 'Manual Entry' : `Accuracy: ${log.confidence}%`}')" class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium border border-slate-200 transition" title="View Snapshot">

                                <i class="fa-regular fa-image text-orange-500"></i>

                                <span>Photo</span>

                            </button>

                        ` : `<span class="text-slate-400 text-[11px]">No photo</span>`}

                    </td>

                </tr>

            `;

        });

        tbody.innerHTML = html;

    } catch (e) {

        tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-rose-400">Failed to load attendance logs: ${e.message}</td></tr>`;

    }

}

async function handleEmployeeChangePassword(event) {

    event.preventDefault();

    const currPass = document.getElementById('empCurrentPassword').value;

    const newPass = document.getElementById('empNewPassword').value;

    if (!newPass || newPass.length < 6) {

        showToast("New password must be at least 6 characters long.", "error");

        return;

    }

    try {

        const res = await fetch('/api/auth/change_password', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({ current_password: currPass, new_password: newPass })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast("Password updated successfully! Please log in again.", "success");

            document.getElementById('empChangePasswordForm').reset();

            setTimeout(() => logout(), 1200);

        } else {

            showToast(data.detail || data.message || "Failed to update password", "error");

        }

    } catch (e) {

        showToast("Network error updating password", "error");

    }

}

// --- SET EMPLOYEE CREDENTIALS MODAL ---

function openSetEmployeeLoginModal(empId, empName, existingUsername) {

    const modal = document.getElementById('setEmployeeLoginModal');

    if (!modal) return;

    const emp = employeesMap[empId] || {};

    const finalName = empName || emp.name || empId;

    const finalUser = existingUsername || emp.login_username || empId.toString().toLowerCase().replace(/[^a-z0-9]/g, '');

    document.getElementById('setEmpTargetId').value = empId;

    document.getElementById('setEmpTargetName').innerText = finalName;

    document.getElementById('setEmpTargetDisplayId').innerText = empId;

    const uInput = document.getElementById('setEmpUsername');

    const pInput = document.getElementById('setEmpPassword');

    const errBox = document.getElementById('setEmpError');

    if (uInput) uInput.value = finalUser;

    if (pInput) pInput.value = '';

    if (errBox) {

        errBox.classList.add('hidden');

        errBox.style.display = 'none';

    }

    modal.classList.remove('hidden');

    modal.style.display = 'flex';

}

function closeSetEmployeeLoginModal() {

    const modal = document.getElementById('setEmployeeLoginModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

}

async function handleSetEmployeeLogin(event) {

    if (event) {

        event.preventDefault();

        event.stopPropagation();

    }

    const empId = document.getElementById('setEmpTargetId').value.trim();

    const empName = document.getElementById('setEmpTargetName').innerText.trim();

    const username = document.getElementById('setEmpUsername').value.trim();

    const password = document.getElementById('setEmpPassword').value;

    const errBox = document.getElementById('setEmpError');

    if (!username || !password) {

        if (errBox) {

            errBox.innerText = "Please provide username and password.";

            errBox.classList.remove('hidden');

            errBox.style.display = 'block';

        }

        return;

    }

    try {

        const res = await fetch('/api/users/employee', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                employee_id: empId,

                username: username,

                password: password,

                full_name: empName

            })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast(data.message || "Portal login saved!", "success");

            closeSetEmployeeLoginModal();

            loadEmployees();

            if (currentUser && currentUser.role === 'admin') {

                loadSystemUsers();

            }

        } else {

            if (errBox) {

                errBox.innerText = data.detail || data.message || "Failed to set credentials.";

                errBox.classList.remove('hidden');

                errBox.style.display = 'block';

            }

            showToast(data.detail || "Failed to set credentials", "error");

        }

    } catch (e) {

        if (errBox) {

            errBox.innerText = "Network error: " + e.message;

            errBox.classList.remove('hidden');

            errBox.style.display = 'block';

        }

    }

}

// --- CREATE HR ACCOUNT MODAL (Admin Only) ---

function openCreateHrModal() {

    const modal = document.getElementById('createHrModal');

    if (!modal) return;

    document.getElementById('createHrForm')?.reset();

    const errBox = document.getElementById('hrModalError');

    if (errBox) {

        errBox.classList.add('hidden');

        errBox.style.display = 'none';

    }

    modal.classList.remove('hidden');

    modal.style.display = 'flex';

}

function closeCreateHrModal() {

    const modal = document.getElementById('createHrModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

}

async function handleCreateHr(event) {

    event.preventDefault();

    const fullName = document.getElementById('hrFullName').value.trim();

    const username = document.getElementById('hrUsername').value.trim();

    const email = document.getElementById('hrEmail')?.value.trim() || '';

    const password = document.getElementById('hrPassword').value;

    const errBox = document.getElementById('hrModalError');

    try {

        const res = await fetch('/api/users/hr', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                full_name: fullName,

                username: username,

                email: email,

                password: password,

                company_id: superAdminActiveTenantId || undefined

            })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast(data.message || "HR Manager account created!", "success");

            closeCreateHrModal();

            loadSystemUsers();

        } else {

            if (errBox) {

                errBox.innerText = data.detail || data.message || "Failed to create HR account.";

                errBox.classList.remove('hidden');

                errBox.style.display = 'block';

            }

        }

    } catch (e) {

        if (errBox) {

            errBox.innerText = "Network error: " + e.message;

            errBox.classList.remove('hidden');

            errBox.style.display = 'block';

        }

    }

}

// --- SYSTEM USERS LIST (Admin Only) ---

async function loadSystemUsers() {

    const tbody = document.getElementById('systemUsersTableBody');

    if (!tbody) return;

    try {

        const res = await fetch('/api/users');

        if (!res.ok) {

            tbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">Only Super Administrators can manage system accounts.</td></tr>`;

            return;

        }

        const users = await res.json();

        if (users.length === 0) {

            tbody.innerHTML = `<tr><td colspan="6" class="py-6 text-center text-slate-500">No accounts registered yet.</td></tr>`;

            return;

        }

        let html = '';

        users.forEach(u => {

            let roleBadge = '';

            if (u.role === 'admin' || u.role === 'super_admin') {

                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-orange-50 text-orange-600 border border-orange-200">Super Admin</span>`;

            } else if (u.role === 'company_admin') {

                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-50 text-blue-700 border border-blue-200">Company Admin</span>`;

            } else if (u.role === 'hr') {

                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">HR Manager</span>`;

            } else {

                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-cyan-50 text-cyan-700 border border-cyan-200">Staff Employee</span>`;

            }

            const isSelf = currentUser && currentUser.username && currentUser.username.toLowerCase() === u.username.toLowerCase();
            const canDelete = u.username.toLowerCase() !== 'admin' && u.role !== 'super_admin' && !isSelf;

            html += `

                <tr class="hover:bg-slate-900/50 transition">

                    <td class="py-3 px-3 font-mono font-bold text-white">${u.username}${u.email ? `<div class="text-[10px] font-normal text-slate-400">${u.email}</div>` : ''}</td>

                    <td class="py-3 px-3">${roleBadge}</td>

                    <td class="py-3 px-3 text-slate-300">${u.full_name || '--'}</td>

                    <td class="py-3 px-3 font-mono text-orange-600 font-semibold">${u.employee_id || '<span class="text-slate-600 font-sans">System User</span>'}</td>

                    <td class="py-3 px-3 text-[11px] text-slate-400">${u.created_at ? u.created_at.split(' ')[0] : '--'}</td>

                    <td class="py-3 px-3 text-right">

                        ${canDelete ? `

                            <button onclick="deleteSystemUser(${u.id}, '${u.username}')" class="px-2 py-1 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 border border-rose-500/20 text-[11px] transition" title="Delete User">

                                <i class="fa-regular fa-trash-can mr-1"></i>Delete

                            </button>

                        ` : `<span class="text-[11px] text-slate-600 font-mono">Protected</span>`}

                    </td>

                </tr>

            `;

        });

        tbody.innerHTML = html;

    } catch (e) {

        tbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-rose-400">Failed to load user list: ${e.message}</td></tr>`;

    }

}

async function deleteSystemUser(userId, username) {

    if (!confirm(`Are you sure you want to delete the user account '${username}'?`)) return;

    try {

        const res = await fetch(`/api/users/${userId}`, { method: 'DELETE' });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast(data.message || "User deleted", "success");

            loadSystemUsers();

            loadEmployees();

        } else {

            showToast(data.detail || data.message || "Failed to delete user", "error");

        }

    } catch (e) {

        showToast("Network error deleting user", "error");

    }

}

// --- SNAPSHOT VIEWER MODAL ---

function openSnapshotModal(imgSrc, title, details) {

    const modal = document.getElementById('snapshotViewModal');

    const img = document.getElementById('snapshotModalImg');

    const titleEl = document.getElementById('snapshotModalTitle');

    const detEl = document.getElementById('snapshotModalDetails');

    if (!modal || !img) return;

    img.src = imgSrc;

    if (titleEl) titleEl.innerText = title || "Surveillance Snapshot";

    if (detEl) detEl.innerText = details || "";

    modal.classList.remove('hidden');

    modal.style.display = 'flex';

}

function closeSnapshotModal() {

    const modal = document.getElementById('snapshotViewModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

}

function toggleEnrollLoginFields() {

    const chk = document.getElementById('enrollEnableLogin');

    const fields = document.getElementById('enrollLoginFields');

    if (!chk || !fields) return;

    if (chk.checked) {

        fields.classList.remove('hidden');

        fields.style.display = 'grid';

        const empId = document.getElementById('enrollEmpId')?.value.trim();

        const empName = document.getElementById('enrollName')?.value.trim();

        const uInput = document.getElementById('enrollLoginUsername');

        if (uInput && !uInput.value) {

            uInput.value = (empId || empName || 'user').toLowerCase().replace(/[^a-z0-9]/g, '');

        }

    } else {

        fields.classList.add('hidden');

        fields.style.display = 'none';

    }

}

// Global Window Exports

window.openCreateHrModal = openCreateHrModal;

window.closeCreateHrModal = closeCreateHrModal;

window.handleCreateHr = handleCreateHr;

window.openSetEmployeeLoginModal = openSetEmployeeLoginModal;

window.closeSetEmployeeLoginModal = closeSetEmployeeLoginModal;

window.handleSetEmployeeLogin = handleSetEmployeeLogin;

window.deleteSystemUser = deleteSystemUser;

window.loadMyAttendance = loadMyAttendance;

window.handleEmployeeChangePassword = handleEmployeeChangePassword;

window.openSnapshotModal = openSnapshotModal;

window.closeSnapshotModal = closeSnapshotModal;

window.toggleEnrollLoginFields = toggleEnrollLoginFields;

// Tab Switching

const tabTitles = {

    dashboard: 'Executive Overview',

    cameras: 'Live Surveillance Monitors',

    attendance: 'Attendance Activity Ledger',

    'working-hours': 'Employee Working Hours',

    absent: 'Absent Staff & Defaulters Roster',

    events: 'Surveillance Movement Events',

    unknown: 'Unrecognized Visitors',

    employees: 'Staff Directory',

    settings: 'System Configuration',

    companies: 'Client Companies & Tenant Management',

    subscriptions: 'Client Subscription Orders & Onboarding'

};

function toggleMobileSidebar() {
    const sidebar = document.getElementById('appSidebar');
    const backdrop = document.getElementById('mobileSidebarBackdrop');
    if (!sidebar) return;
    const isClosed = sidebar.classList.contains('-translate-x-full');
    if (isClosed) {
        sidebar.classList.remove('-translate-x-full');
        if (backdrop) backdrop.classList.remove('hidden');
    } else {
        sidebar.classList.add('-translate-x-full');
        if (backdrop) backdrop.classList.add('hidden');
    }
}

function closeMobileSidebar() {
    const sidebar = document.getElementById('appSidebar');
    const backdrop = document.getElementById('mobileSidebarBackdrop');
    if (sidebar) sidebar.classList.add('-translate-x-full');
    if (backdrop) backdrop.classList.add('hidden');
}

function switchTab(tabId) {
    closeMobileSidebar();

    const currentToday = getPKTTodayDate();
    if (window._lastActiveDate && currentToday !== window._lastActiveDate) {
        syncAllDateFiltersToToday(true);
    }

    // If leaving cameras tab, pause video streams to save CPU and network

    if (currentTab === 'cameras' && tabId !== 'cameras') {

        document.querySelectorAll('.camera-feed-img').forEach(img => {

            img.dataset.streamSrc = img.src;

            img.src = '';

        });

    }

    currentTab = tabId;
    try {
        localStorage.setItem('digitalsofts_active_tab', tabId);
        history.replaceState(null, '', `#${tabId}`);
    } catch (e) {}

    document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));

    document.querySelectorAll('.tab-content').forEach(section => section.classList.add('hidden'));

    const navBtn = (tabId === 'settings' && currentUser && currentUser.role === 'super_admin')
        ? (document.getElementById('nav-super-settings') || document.getElementById('nav-settings'))
        : document.getElementById(`nav-${tabId}`);

    const section = document.getElementById(`tab-${tabId}`);

    const breadcrumb = document.getElementById('breadcrumbCurrent');

    if (navBtn) navBtn.classList.add('active');

    if (section) section.classList.remove('hidden');

    if (breadcrumb && tabTitles[tabId]) breadcrumb.innerText = tabTitles[tabId];

    const topHeader = document.getElementById('mainTopHeader');
    if (topHeader) {
        if (tabId === 'dashboard') {
            topHeader.classList.remove('md:hidden');
        } else {
            topHeader.classList.add('md:hidden');
        }
    }

    updateDesktopSidebarAutoHide(tabId);

    if (tabId === 'companies') { loadCompaniesFleet(); }
    if (tabId === 'subscriptions') { loadSubscriptionRequests(); }

    // Reset scroll to top on tab switch
    const mainEl = document.getElementById('mainContent') || document.querySelector('main');
    if (mainEl) {
        mainEl.scrollTop = 0;
    }

    if (tabId === 'dashboard') {

        loadStats();

    } else if (tabId === 'cameras') {

        loadCameras();

    } else if (tabId === 'attendance') {

        loadAttendanceLogs();
    loadShiftsFleet();
    fetch('/api/shift').then(r => r.json()).then(s => { const b = document.getElementById('attLedgerShiftInfo'); if (b) b.innerText = `${s.shift_start} - ${s.shift_end} (${s.grace_minutes}m Grace)`; }).catch(() => {});

    } else if (tabId === 'working-hours') {

        initWorkingHoursTab();

    } else if (tabId === 'absent') {

        loadAbsentEmployees();
        loadAbsentShiftsFilter();

    } else if (tabId === 'events') {

        loadDetectionEvents();

    } else if (tabId === 'unknown') {

        loadUnknownFaces();

    } else if (tabId === 'employees') {

        loadEmployees();
        loadDeletedEmployees();

    } else if (tabId === 'settings') {

        loadSettings();
        if (currentUser && ['admin', 'super_admin', 'company_admin'].includes(currentUser.role)) {
            loadSystemUsers();
        }

    }

}

// Toast Notifications

function showToast(message, type = 'info') {

    const container = document.getElementById('toastContainer');

    const toast = document.createElement('div');

    const bgColors = {

        success: 'bg-emerald-600/95 text-white border-emerald-500/40',

        error: 'bg-rose-600/95 text-white border-rose-500/40',

        info: 'bg-orange-600/95 text-white border-orange-500/40',

    };

    const icons = {

        success: 'fa-solid fa-circle-check',

        error: 'fa-solid fa-triangle-exclamation',

        info: 'fa-solid fa-circle-info'

    };

    toast.className = `toast px-4 py-2.5 rounded-xl shadow-2xl text-xs flex items-center space-x-2.5 border backdrop-blur-md ${bgColors[type] || bgColors.info}`;

    toast.innerHTML = `<i class="${icons[type] || icons.info} text-sm"></i><span class="font-medium">${message}</span>`;

    container.appendChild(toast);

    setTimeout(() => {

        toast.style.opacity = '0';

        toast.style.transition = 'opacity 0.4s ease';

        setTimeout(() => toast.remove(), 400);

    }, 4000);

}

// --- OVERVIEW & STATS ---

async function loadStats() {

    try {

        const res = await fetch('/api/stats');

        const data = await res.json();

        // Camera Offline System Alert Banner

        const offlineBanner = document.getElementById('cameraOfflineBanner');

        const offlineBadge = document.getElementById('offlineCamCountBadge');

        const offlineNames = document.getElementById('offlineCamNames');

        if (offlineBanner) {

            if (data.offline_cameras && data.offline_cameras.length > 0) {

                offlineBanner.classList.remove('hidden');

                if (offlineBadge) offlineBadge.innerText = `${data.offline_cameras.length} Offline`;

                if (offlineNames) {

                    const names = data.offline_cameras.map(c => c.name || c.id).join(', ');

                    offlineNames.innerText = `${names} ${data.offline_cameras.length === 1 ? 'is' : 'are'} offline / disconnected. AI facial recognition is paused on this point.`;

                }

            } else {

                offlineBanner.classList.add('hidden');

            }

        }

        // Top KPI Cards

        const rateEl = document.getElementById('kpiAttendanceRate');

        const rateBar = document.getElementById('kpiRateBar');

        if (rateEl) rateEl.innerText = `${data.attendance_rate || 0}%`;

        if (rateBar) rateBar.style.width = `${Math.min(100, data.attendance_rate || 0)}%`;

        const presentEl = document.getElementById('kpiPresentCount');

        const totalStaffEl = document.getElementById('kpiTotalStaff');

        if (presentEl) presentEl.innerText = data.present_today || 0;

        if (totalStaffEl) totalStaffEl.innerText = data.total_employees || 0;

        const totalStaffCount = data.total_employees || 0;
        const absentEl = document.getElementById('kpiAbsentCount');
        const absentTotalEl = document.getElementById('kpiAbsentTotalStaff');
        const absentSubEl = document.getElementById('kpiAbsentSubtext');
        const absentToday = data.absent_today !== undefined ? data.absent_today : Math.max(0, totalStaffCount - (data.present_today || 0));
        const absentPct = totalStaffCount > 0 ? ((absentToday / totalStaffCount) * 100).toFixed(1) : '0';
        if (absentEl) absentEl.innerText = absentToday;
        if (absentTotalEl) absentTotalEl.innerText = totalStaffCount;
        if (absentSubEl) absentSubEl.innerText = `${absentPct}% Missing Today →`;

        const sbAbsent = document.getElementById('sidebarAbsentCount');
        if (sbAbsent) sbAbsent.innerText = absentToday;

        const activeCamsEl = document.getElementById('kpiActiveCams');

        const totalCamsEl = document.getElementById('kpiTotalCams');

        if (activeCamsEl) activeCamsEl.innerText = data.active_cameras || 0;

        if (totalCamsEl) totalCamsEl.innerText = data.total_cameras || 2;

        const unknownCountEl = document.getElementById('kpiUnknownCount');

        if (unknownCountEl) unknownCountEl.innerText = data.unknown_today || 0;

        // Sidebar Unknown Counter Badge

        const sbUnknown = document.getElementById('sidebarUnknownCount');

        if (sbUnknown) {

            if (data.unknown_today > 0) {

                sbUnknown.innerText = data.unknown_today;

                sbUnknown.classList.remove('hidden');

            } else {

                sbUnknown.classList.add('hidden');

            }

        }

        // Fleet Status List (No live video on dashboard)

        renderDashboardFleetStatus();

        // Recent Unknown Visitors Preview

        renderDashboardUnknownPreview(data.recent_unknowns || []);

        // Live Real-Time Activity Stream Ticker

        renderLiveActivityStream(data.recent_events || []);

        // Cloud Synchronization Indicator

        if (data.cloud_sync) {

            updateCloudSyncUI(data.cloud_sync);

        }

    } catch (e) {

        console.error("Error loading stats:", e);

    }

}

async function renderDashboardFleetStatus() {

    const container = document.getElementById('dashboardCameraFleetList');

    if (!container) return;

    try {

        const res = await fetch('/api/cameras');

        const cameras = await res.json();

        let html = '';

        cameras.forEach(cam => {

            const isOnline = cam.connected;

            const isEnabled = cam.is_enabled === 1;

            const statusDot = isOnline ? 'bg-emerald-500 animate-pulse' : (isEnabled ? 'bg-amber-500' : 'bg-slate-600');

            const statusLabel = isOnline ? `${cam.fps || 0} FPS Online` : (isEnabled ? 'Connecting / Idle' : 'Disabled');

            html += `

            <div class="camera-fleet-item p-3.5 rounded-xl transition flex items-center justify-between">

                <div class="flex items-center space-x-3">

                    <span class="w-2.5 h-2.5 rounded-full ${statusDot}"></span>

                    <div>

                        <div class="font-bold text-xs text-slate-900 tracking-wide">${cam.name}</div>

                        <div class="text-[11px] text-slate-500 font-mono truncate max-w-[280px]" title="${cam.rtsp_url}">

                            ${cam.rtsp_url === '0' ? 'Local USB Webcam' : cam.rtsp_url}

                        </div>

                    </div>

                </div>

                <div class="flex items-center space-x-3">

                    <span class="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold ${isOnline ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}">

                        ${statusLabel}

                    </span>

                    <button onclick="switchTab('cameras')" class="btn-view-feed px-3 py-1.5 rounded-lg text-[11px] font-semibold transition flex items-center space-x-1.5 shadow-sm">

                        <span>View Feed</span>

                        <i class="fa-solid fa-arrow-up-right-from-square text-[9px]"></i>

                    </button>

                </div>

            </div>

            `;

        });

        container.innerHTML = html;

    } catch (e) {

        console.error("Error loading fleet status:", e);

    }

}

function renderDashboardUnknownPreview(unknowns) {

    const container = document.getElementById('dashboardUnknownPreview');

    const badge = document.getElementById('overviewUnknownBadge');

    if (badge) badge.innerText = (unknowns && unknowns.length) ? unknowns.length : '0';

    if (!container) return;

    if (!unknowns || unknowns.length === 0) {

        container.innerHTML = `

            <div class="text-center py-6 text-slate-500 text-xs">

                <i class="fa-solid fa-shield-check text-emerald-500/50 text-2xl mb-1.5"></i>

                <p>No unrecognized visitors captured today. All clear!</p>

            </div>

        `;

        return;

    }

    let html = '';

    unknowns.slice(0, 4).forEach(u => {

        const snapUrl = u.snapshot_image || `/unknown/${u.snapshot_path}`;

        const isMask = u.covering_type === 'Mask';

        const badgeTag = isMask

            ? `<span class="text-[9px] px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-400 font-mono"><i class="fa-solid fa-head-side-mask mr-0.5"></i>MASK ALERT</span>`

            : `<span class="text-[9px] px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-400 font-mono">${u.confidence}%</span>`;

        html += `

        <div class="unknown-preview-item p-3 rounded-xl transition flex items-center justify-between text-xs">

            <div class="flex items-center space-x-3">

                <img src="${snapUrl}" class="w-10 h-10 rounded-lg object-cover ${isMask ? 'border border-rose-300' : 'border border-amber-300'} shadow-sm" alt="Unknown" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\'http://www.w3.org/2000/svg\' width=\'40\' height=\'40\'><rect fill=\'%23f1f5f9\' width=\'40\' height=\'40\'/></svg>'">

                <div>

                    <div class="font-bold ${isMask ? 'text-rose-700' : 'text-amber-800'} flex items-center space-x-1.5">

                        <span>Unknown Visitor</span>

                        ${badgeTag}

                    </div>

                    <div class="text-[11px] text-slate-500 font-mono flex items-center space-x-1.5">

                        <span>${u.camera_name}</span>

                        <span>•</span>

                        <span>${u.time}</span>

                    </div>

                </div>

            </div>

            <button onclick="quickEnrollUnknown('${u.snapshot_path}')" class="px-3 py-1.5 bg-orange-600 hover:bg-orange-500 text-white rounded-lg text-[11px] font-semibold shadow-sm shadow-orange-500/20 transition flex items-center space-x-1">

                <i class="fa-solid fa-user-plus text-[10px]"></i>

                <span>Enroll Staff</span>

            </button>

        </div>

        `;

    });

    container.innerHTML = html;

}

function renderLiveActivityStream(events) {

    const container = document.getElementById('liveActivityStream');

    if (!container) return;

    if (!events || events.length === 0) {

        container.innerHTML = `

            <div class="text-center py-10 text-slate-500 text-xs">

                <i class="fa-solid fa-bolt-lightning text-slate-600 text-xl mb-1.5"></i>

                <p>No attendance events recorded today yet.</p>

            </div>

        `;

        return;

    }

    let html = '';

    events.forEach(ev => {

        const snapUrl = ev.snapshot_image || (ev.snapshot_path ? `/snapshots/${ev.snapshot_path}` : '');

        let covBadge = '';

        if (ev.covering_type === 'Mask') {

            covBadge = `<span class="ml-1.5 px-1.5 py-0.2 rounded text-[9px] bg-amber-500/20 text-amber-300 font-mono"><i class="fa-solid fa-head-side-mask mr-0.5"></i>MASK</span>`;

        }

        html += `

        <div class="activity-stream-item p-3 rounded-xl transition flex items-center justify-between text-xs">

            <div class="flex items-center space-x-3">

                ${snapUrl ? `

                    <img src="${snapUrl}" class="w-10 h-10 rounded-lg object-cover border border-slate-200 shadow-sm" alt="${ev.employee_name}" onerror="this.style.display='none'">

                ` : `

                    <div class="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center text-slate-500 text-xs">

                        <i class="fa-solid fa-user"></i>

                    </div>

                `}

                <div>

                    <div class="font-bold text-slate-900 tracking-tight flex items-center">

                        <span>${ev.employee_name}</span>

                        ${covBadge}

                    </div>

                    <div class="text-[11px] text-slate-500 font-mono flex items-center space-x-1.5">

                        <span class="text-orange-600 font-semibold">${ev.employee_id}</span>

                        <span>•</span>

                        <span>${ev.camera_name}</span>

                    </div>

                </div>

            </div>

            <div class="text-right">

                <span class="font-mono text-slate-600 font-medium">${ev.time}</span>

                <div class="text-[10px] text-emerald-600 font-bold font-mono">${ev.confidence}% match</div>

            </div>

        </div>

        `;

    });

    container.innerHTML = html;

}

// --- TAB 2: LIVE SURVEILLANCE (DEDICATED SECTION WITH LARGE MONITORS) ---

let currentCameraLayout = 'large';

function setCameraLayout(mode) {

    currentCameraLayout = mode;

    const grid = document.getElementById('cameraGrid');

    if (!grid) return;

    const btnLarge = document.getElementById('viewBtnLarge');

    const btnSingle = document.getElementById('viewBtnSingle');

    const btnGrid = document.getElementById('viewBtnGrid');

    [btnLarge, btnSingle, btnGrid].forEach(btn => {

        if (btn) {

            btn.classList.remove('bg-orange-600', 'text-white');

            btn.classList.add('text-slate-400');

        }

    });

    if (mode === 'single') {

        grid.className = 'grid grid-cols-1 gap-6 max-w-5xl mx-auto';

        if (btnSingle) {

            btnSingle.classList.add('bg-orange-600', 'text-white');

            btnSingle.classList.remove('text-slate-400');

        }

    } else if (mode === 'grid') {

        grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 gap-5';

        if (btnGrid) {

            btnGrid.classList.add('bg-orange-600', 'text-white');

            btnGrid.classList.remove('text-slate-400');

        }

    } else { // 'large' (default)

        grid.className = 'grid grid-cols-1 xl:grid-cols-2 gap-6';

        if (btnLarge) {

            btnLarge.classList.add('bg-orange-600', 'text-white');

            btnLarge.classList.remove('text-slate-400');

        }

    }

}

function toggleFullscreen(elementId) {

    const el = document.getElementById(elementId);

    if (!el) return;

    if (!document.fullscreenElement) {

        if (el.requestFullscreen) {

            el.requestFullscreen();

        } else if (el.webkitRequestFullscreen) {

            el.webkitRequestFullscreen();

        }

    } else {

        if (document.exitFullscreen) {

            document.exitFullscreen();

        }

    }

}

async function loadCameras() {

    try {

        const res = await fetch('/api/cameras');

        const cameras = await res.json();

        const grid = document.getElementById('cameraGrid');

        if (!grid) return;

        

        let html = '';

        cameras.forEach(cam => {

            const isEnabled = cam.is_enabled === 1;

            const isConnected = cam.connected;

            const statusDot = isConnected ? 'bg-emerald-500 animate-pulse' : (isEnabled ? 'bg-amber-500' : 'bg-slate-600');

            const statusText = isConnected ? 'LIVE STREAM' : (isEnabled ? 'CONNECTING...' : 'DISABLED');

            html += `

            <div id="cam-card-${cam.id}" class="camera-card flex flex-col">

                <div class="p-3.5 bg-slate-900 border-b border-slate-800 flex items-center justify-between">

                    <div class="flex items-center space-x-3">

                        <span class="w-3 h-3 rounded-full ${statusDot}"></span>

                        <div>

                            <h4 class="font-bold text-sm text-white tracking-wide truncate max-w-[240px]">${cam.name}</h4>

                            <span class="text-[10px] text-slate-400 font-mono">${cam.id.toUpperCase()}</span>

                        </div>

                    </div>

                    <div class="flex items-center space-x-2 text-xs">

                        <span class="px-2.5 py-1 rounded bg-slate-800 text-slate-200 font-mono font-bold">${cam.fps || 0} FPS</span>

                        <span class="px-2.5 py-1 rounded ${isConnected ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'} font-semibold text-[10px]">${statusText}</span>

                        <button onclick="toggleFullscreen('cam-card-${cam.id}')" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition" title="Toggle Fullscreen">

                            <i class="fa-solid fa-expand text-xs"></i>

                        </button>

                        <button onclick="reloadSingleStream('${cam.id}')" class="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition" title="Reload Feed">

                            <i class="fa-solid fa-arrow-rotate-right text-xs"></i>

                        </button>

                    </div>

                </div>

                <div class="camera-feed-container">

                    ${isEnabled ? `

                        <img id="stream-img-${cam.id}" src="/api/stream/${cam.id}" class="camera-feed-img" alt="${cam.name}" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'100%\\' height=\\'100%\\' viewBox=\\'0 0 640 360\\'><rect fill=\\'%2304060c\\' width=\\'640\\' height=\\'360\\'/><text fill=\\'%2364748b\\' x=\\'50%\\' y=\\'50%\\' dominant-baseline=\\'middle\\' text-anchor=\\'middle\\' font-size=\\'18\\'>Signal Offline</text></svg>'">

                    ` : `

                        <div class="text-center p-8 text-slate-500">

                            <i class="fa-solid fa-video-slash text-4xl mb-3 text-slate-600"></i>

                            <p class="text-sm">Camera Feed Disabled</p>

                        </div>

                    `}

                </div>

                <div class="p-3 bg-slate-950/90 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">

                    <span class="truncate max-w-[280px] font-mono text-[11px]" title="${cam.rtsp_url}">

                        <i class="fa-solid fa-link text-slate-500 mr-1.5"></i>

                        ${cam.rtsp_url === '0' ? 'USB / Local Webcam (0)' : cam.rtsp_url}

                    </span>

                    <button onclick="switchTab('settings')" class="text-xs text-orange-600 hover:text-orange-700 font-medium flex items-center space-x-1">

                        <span>Config</span>

                        <i class="fa-solid fa-gear text-[10px]"></i>

                    </button>

                </div>

            </div>

            `;

        });

        grid.innerHTML = html;

    } catch (e) {

        console.error("Error loading cameras:", e);

    }

}

function reloadSingleStream(camId) {

    const img = document.getElementById(`stream-img-${camId}`);

    if (img) {

        img.src = `/api/stream/${camId}?t=${Date.now()}`;

        showToast(`Reloading stream for ${camId}...`, 'info');

    }

}

function refreshAllStreams() {

    loadCameras();

    showToast('Surveillance feeds refreshed', 'info');

}

// --- TAB 3: ATTENDANCE LEDGER ---

async function loadAttendanceLogs() {

    try {

        const dateInput = document.getElementById('filterDate');
        const dateVal = clampDateInputToToday(dateInput, true);
        const searchVal = document.getElementById('searchAttendance').value;
        const shiftVal = document.getElementById('filterShift')?.value || '';

        let url = '/api/attendance?';
        if (dateVal) url += `date=${encodeURIComponent(dateVal)}&`;
        if (searchVal) url += `search=${encodeURIComponent(searchVal)}&`;
        if (shiftVal) url += `shift=${encodeURIComponent(shiftVal)}&`;

        const res = await fetch(url);

        const logs = await res.json();

        const tbody = document.getElementById('attendanceTableBody');

        window._attendanceLogsMap = {};

        if (logs.length === 0) {

            closePunchDetails();

            tbody.innerHTML = `

                <tr>

                    <td colspan="10" class="text-center py-14 text-slate-500">

                        <i class="fa-regular fa-folder-open text-2xl mb-2 text-slate-600"></i>

                        <p>No attendance records match the selected date or query.</p>

                    </td>

                </tr>

            `;

            return;

        }

        let html = '';

        logs.forEach(log => {

            const snapUrl = log.snapshot_image
                || (log.snapshot_path ? (log.snapshot_path.startsWith('/') ? log.snapshot_path : `/snapshots/${log.snapshot_path}`) : '')
                || (log.employee_photo ? (log.employee_photo.startsWith('/faces/') ? log.employee_photo : `/faces/${log.employee_photo}`) : '');

            const isCheckIn = (log.punch_type || 'IN').toUpperCase() === 'IN';

            const punchBadge = isCheckIn

                ? `<span class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap"><i class="fa-solid fa-arrow-right text-emerald-600 text-xs"></i>Check-in</span>`

                : `<span class="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 whitespace-nowrap"><i class="fa-solid fa-arrow-right text-rose-500 text-xs"></i>Check-out</span>`;

            const sStatus = formatStatusBadgeMinutes(log.shift_status || 'On-Time');

            let statusBadge = '';

            if (sStatus.includes('Short Leave')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/40"><i class="fa-solid fa-person-walking-arrow-right mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Late')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-yellow-500/20 text-yellow-600 border border-yellow-500/30"><i class="fa-solid fa-clock mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Early')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-orange-500/20 text-orange-600 border border-orange-500/30"><i class="fa-solid fa-door-open mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Break')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-500/20 text-blue-600 border border-blue-500/30"><i class="fa-solid fa-mug-hot mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Re-entry')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-cyan-500/20 text-cyan-600 border border-cyan-500/30"><i class="fa-solid fa-arrow-rotate-left mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else if (sStatus.includes('Auto Check-Out')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200"><i class="fa-solid fa-clock-rotate-left mr-1 text-[9px]"></i>${sStatus}</span>`;

            } else {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-600 border border-emerald-500/30"><i class="fa-solid fa-check mr-1 text-[9px]"></i>${sStatus}</span>`;

            }

            let workHrsStr = '--';

            if (!isCheckIn) {

                const sessHrs = parseFloat(log.work_hours || 0) || 0;

                const sessFormatted = formatWorkDuration(sessHrs);

                const totStr = log.daily_total_formatted || (log.daily_total_hours ? formatWorkDuration(log.daily_total_hours) : '');

                workHrsStr = `<span class="font-bold text-slate-900 font-mono">${sessFormatted}</span> ${totStr ? `<span class="text-[10px] text-orange-600 block font-mono">(Total: ${totStr})</span>` : ''}`;

            } else {

                if (log.is_currently_in) {

                    const totStr = log.daily_total_formatted || (log.daily_total_hours ? log.daily_total_hours + 'h' : '');

                    workHrsStr = `<span class="text-emerald-400 font-semibold flex items-center space-x-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span><span>Active (${totStr})</span></span>`;

                } else {

                    workHrsStr = `<span class="text-slate-400 font-mono">${log.daily_total_formatted || '--'}</span>`;

                }

            }

            window._attendanceLogsMap[String(log.id)] = { log, snapUrl, punchBadge, statusBadge };

            const isSelected = String(window._selectedAttendanceLogId || '') === String(log.id);

            html += `

            <tr data-log-id="${log.id}" onclick="selectAttendancePunch('${log.id}')" class="attendance-log-row cursor-pointer hover:bg-orange-50/40 transition border-l-4 ${isSelected ? 'bg-orange-50/70 border-l-orange-500' : 'border-l-transparent'}">

                <td class="px-5 py-3.5">

                    ${snapUrl ? `

                        <img src="${snapUrl}" class="w-10 h-10 object-cover rounded-lg border border-slate-700 shadow-sm" alt="Snapshot" onerror="this.style.display='none'">

                    ` : `

                        <div class="w-10 h-10 rounded-lg bg-slate-800 flex items-center justify-center text-slate-500 text-xs">

                            <i class="fa-solid fa-user"></i>

                        </div>

                    `}

                </td>

                <td class="px-5 py-3.5">
                    <div class="font-bold text-slate-900 whitespace-nowrap">${log.employee_name}</div>
                    <div class="text-[11px] font-mono text-orange-600 font-semibold mt-0.5">${log.employee_id}</div>
                </td>

                <td class="px-5 py-3.5">${punchBadge}</td>

                <td class="px-5 py-3.5">
                    <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                        ${log.shift_name || 'General Shift'}
                    </span>
                </td>

                <td class="px-5 py-3.5 text-slate-300">

                    <span class="inline-flex items-center space-x-1.5">

                        <i class="fa-solid fa-video text-slate-500 text-[10px]"></i>

                        <span>${log.camera_name}</span>

                    </span>

                </td>

                <td class="px-5 py-3.5">

                    ${statusBadge}

                </td>

                <td class="px-5 py-3.5 font-mono text-xs text-slate-200 font-semibold">${workHrsStr}</td>

                <td class="px-5 py-3.5 text-slate-400 font-mono">${log.date}</td>

                <td class="px-5 py-3.5 text-slate-200 font-mono font-bold">${log.time}</td>

                <td class="px-5 py-3.5">

                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">

                        ${log.confidence}% match

                    </span>

                </td>

                <td class="px-5 py-3.5 text-right">

                    <button onclick="event.stopPropagation(); deleteAttendance(${log.id})" class="text-slate-500 hover:text-rose-400 p-1.5 rounded-lg hover:bg-slate-800/80 transition" title="Delete Record">

                        <i class="fa-regular fa-trash-can text-xs"></i>

                    </button>

                </td>

            </tr>`;

        });

        tbody.innerHTML = html;

        if (window._selectedAttendanceLogId && window._attendanceLogsMap[String(window._selectedAttendanceLogId)]) {
            selectAttendancePunch(window._selectedAttendanceLogId);
        } else if (window._selectedAttendanceLogId) {
            closePunchDetails();
        }

    } catch (e) {

        console.error("Error loading attendance:", e);

    }

}

function formatPunchDateDisplay(dateStr) {
    if (!dateStr) return '--';
    const parts = String(dateStr).split('-');
    if (parts.length !== 3) return dateStr;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const y = parts[0];
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!y || isNaN(m) || isNaN(d) || m < 1 || m > 12) return dateStr;
    return `${d} ${months[m - 1]} ${y}`;
}

function selectAttendancePunch(logId) {
    const entry = window._attendanceLogsMap && window._attendanceLogsMap[String(logId)];
    if (!entry) return;

    window._selectedAttendanceLogId = String(logId);
    const { log, snapUrl, punchBadge, statusBadge } = entry;

    document.querySelectorAll('.attendance-log-row').forEach(row => {
        if (String(row.dataset.logId) === String(logId)) {
            row.classList.add('bg-orange-50/70', 'border-l-orange-500');
            row.classList.remove('border-l-transparent');
        } else {
            row.classList.remove('bg-orange-50/70', 'border-l-orange-500');
            row.classList.add('border-l-transparent');
        }
    });

    const panel = document.getElementById('attendancePunchDetailPanel');
    const body = document.getElementById('attendancePunchDetailBody');
    if (!panel || !body) return;

    const empName = log.employee_name || 'Unknown';
    const empId = log.employee_id || '--';
    const sourceLabel = log.camera_name || 'Camera';
    const isManual = sourceLabel.toLowerCase().includes('manual') || Boolean(log.reason || log.notes);
    let manualReason = log.reason || log.notes || '';
    if (!manualReason && (log.shift_status || '').includes(' - ')) {
        manualReason = log.shift_status.split(' - ').slice(1).join(' - ').trim();
    }
    if (!manualReason && isManual) {
        manualReason = 'Admin manual entry';
    }

    const avatarHtml = snapUrl
        ? `<img src="${snapUrl}" class="w-14 h-14 rounded-xl object-cover border border-slate-200 shadow-xs shrink-0" alt="${empName}" onerror="this.style.display='none'">`
        : `<div class="w-14 h-14 rounded-xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400 text-lg shrink-0"><i class="fa-solid fa-user"></i></div>`;

    body.innerHTML = `
        <div class="flex items-center gap-3.5 pb-4 mb-4 border-b border-slate-100">
            ${avatarHtml}
            <div class="min-w-0">
                <div class="text-base font-bold text-slate-900 truncate">${empName}</div>
                <div class="text-xs font-mono text-slate-500 mt-0.5">${empId}</div>
            </div>
        </div>

        <div class="space-y-3 text-xs">
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Date</span>
                <span class="font-medium text-slate-800">${formatPunchDateDisplay(log.date)}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Time</span>
                <span class="font-bold font-mono text-slate-900">${log.time || '--'}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Punch</span>
                <span>${punchBadge}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Shift</span>
                <span class="font-medium text-slate-800">${log.shift_name || 'General Shift'}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Source</span>
                <span class="font-medium text-slate-800 text-right">${sourceLabel}</span>
            </div>
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Status</span>
                <span>${statusBadge}</span>
            </div>
            ${!isManual && log.confidence ? `
            <div class="flex items-center justify-between gap-3">
                <span class="text-slate-500">Accuracy</span>
                <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">${log.confidence}% match</span>
            </div>` : ''}
        </div>

        ${isManual ? `
        <div class="mt-5 rounded-xl bg-orange-50/70 border border-orange-200/80 p-3.5">
            <div class="flex items-start gap-2.5">
                <i class="fa-solid fa-circle-info text-orange-500 text-sm mt-0.5 shrink-0"></i>
                <div class="min-w-0">
                    <div class="text-xs font-bold text-orange-700">Manual entry reason</div>
                    <div class="text-xs text-slate-700 mt-0.5 leading-relaxed">${manualReason}</div>
                </div>
            </div>
        </div>` : ''}
    `;

    panel.classList.remove('hidden');
}

function closePunchDetails() {
    window._selectedAttendanceLogId = null;
    const panel = document.getElementById('attendancePunchDetailPanel');
    if (panel) panel.classList.add('hidden');
    document.querySelectorAll('.attendance-log-row').forEach(row => {
        row.classList.remove('bg-orange-50/70', 'border-l-orange-500');
        row.classList.add('border-l-transparent');
    });
}

async function deleteAttendance(logId) {

    if (!confirm(`Are you sure you want to delete attendance record #${logId}?`)) return;

    try {

        const res = await fetch(`/api/attendance/${logId}`, { method: 'DELETE' });

        if (res.ok) {

            showToast(`Attendance record #${logId} deleted`, 'info');

            loadAttendanceLogs();

            loadDetectionEvents();

            loadStats();

        }

    } catch (e) {

        showToast("Failed to delete attendance record", 'error');

    }

}

function debounceSearchAttendance() {

    clearTimeout(searchDebounceTimeout);

    searchDebounceTimeout = setTimeout(() => {

        loadAttendanceLogs();

    }, 300);

}

function exportCSV() {

    const dateVal = document.getElementById('filterDate').value;

    window.location.href = `/api/attendance/export?date=${encodeURIComponent(dateVal)}`;

}

// --- TAB: ABSENT STAFF & DEFAULTERS ROSTER ---

let debounceAbsentTimer = null;
function debounceSearchAbsent() {
    clearTimeout(debounceAbsentTimer);
    debounceAbsentTimer = setTimeout(() => {
        loadAbsentEmployees();
    }, 300);
}

async function loadAbsentShiftsFilter() {
    try {
        const select = document.getElementById('filterAbsentShift');
        if (!select || select.children.length > 1) return;
        const res = await fetch('/api/shifts');
        const shifts = await res.json();
        if (Array.isArray(shifts)) {
            shifts.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s.id;
                opt.textContent = `${s.name} (${s.start_time} - ${s.end_time})`;
                select.appendChild(opt);
            });
        }
    } catch (e) {
        console.warn('Error loading shifts for absent filter:', e);
    }
}

async function loadAbsentEmployees() {
    const tbody = document.getElementById('absentTableBody');
    const dateInput = document.getElementById('filterAbsentDate');
    const searchInput = document.getElementById('searchAbsent');
    const shiftSelect = document.getElementById('filterAbsentShift');

    const todayStr = getPktDateString(0);
    if (dateInput) {
        dateInput.max = todayStr;
        if (!dateInput.value) {
            dateInput.value = todayStr;
        } else if (dateInput.value > todayStr) {
            dateInput.value = todayStr;
            showToast("Future dates cannot be selected for absent records.", "info");
        }
    }

    const dateVal = dateInput ? dateInput.value : '';
    const searchVal = searchInput ? searchInput.value.trim() : '';
    const shiftVal = shiftSelect ? shiftSelect.value : '';

    let url = `/api/attendance/absent?date=${encodeURIComponent(dateVal)}`;
    if (searchVal) url += `&search=${encodeURIComponent(searchVal)}`;
    if (shiftVal) url += `&shift=${encodeURIComponent(shiftVal)}`;

    try {
        const res = await fetch(url);
        const data = await res.json();

        // Update Summary Cards
        const totalEnrolledEl = document.getElementById('absentTotalEnrolled');
        const verifiedPresentEl = document.getElementById('absentVerifiedPresent');
        const totalDefaultersEl = document.getElementById('absentTotalDefaulters');
        const rateEl = document.getElementById('absentRatePercentage');
        const badgeCountEl = document.getElementById('absentBadgeCount');
        const sbAbsent = document.getElementById('sidebarAbsentCount');

        if (totalEnrolledEl) totalEnrolledEl.innerText = data.total_enrolled || 0;
        if (verifiedPresentEl) verifiedPresentEl.innerText = data.total_present || 0;
        if (totalDefaultersEl) totalDefaultersEl.innerText = data.total_absent || 0;
        if (rateEl) rateEl.innerText = `${data.absent_rate || 0}%`;
        if (badgeCountEl) badgeCountEl.innerText = `${data.total_absent || 0} Absent`;
        if (sbAbsent && (!searchVal && !shiftVal)) sbAbsent.innerText = data.total_absent || 0;

        const list = data.absent_employees || [];
        if (!tbody) return;

        if (list.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-center py-14 text-slate-500 dark:text-slate-400">
                        <div class="inline-flex w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 items-center justify-center text-xl mb-3 border border-emerald-200 dark:border-emerald-500/20">
                            <i class="fa-solid fa-user-check"></i>
                        </div>
                        <h4 class="text-sm font-semibold text-slate-900 dark:text-white">All Staff Present!</h4>
                        <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">Zero absent staff members recorded for ${dateVal}.</p>
                    </td>
                </tr>
            `;
            return;
        }

        let html = '';
        list.forEach(emp => {
            let photoUrl = '';
            if (emp.photo_path) {
                photoUrl = emp.photo_path.startsWith('/faces/') ? emp.photo_path : `/faces/${emp.photo_path}`;
            }
            const initial = (emp.name || 'E').charAt(0).toUpperCase();

            const safeName = (emp.name || '').replace(/'/g, "\\'");
            const safeEmpId = (emp.employee_id || '').replace(/'/g, "\\'");

            const avatarHtml = `
                <div class="w-9 h-9 rounded-xl overflow-hidden shrink-0 bg-gradient-to-tr from-orange-500 to-amber-500 flex items-center justify-center text-white font-bold text-xs shadow-sm border border-slate-200 dark:border-slate-700">
                    ${photoUrl ? `
                        <img src="${photoUrl}" alt="${safeName}" class="w-full h-full object-cover" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';">
                        <span style="display:none;" class="w-full h-full items-center justify-center font-bold text-xs text-white">${initial}</span>
                    ` : `
                        <span class="font-bold text-xs text-white">${initial}</span>
                    `}
                </div>
            `;

            const rawShift = emp.assigned_shift_id || 'auto';
            const displayShift = emp.assigned_shift_name || (rawShift.startsWith('gen_') ? 'General Shift' : (rawShift === 'auto' ? 'General Shift' : rawShift));
            const shiftBadge = rawShift !== 'auto'
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">${escapeWhHtml(displayShift)}</span>`
                : `<span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">General Shift</span>`;

            html += `
                <tr class="hover:bg-slate-50 transition-colors">
                    <td class="px-5 py-3.5">
                        <div class="flex items-center space-x-3">
                            ${avatarHtml}
                            <div class="text-left">
                                <span class="font-bold text-slate-900 text-xs block whitespace-nowrap" title="${safeName}">${emp.name || 'Staff Member'}</span>
                                <span class="text-[11px] text-orange-600 font-mono font-semibold block leading-tight mt-0.5 whitespace-nowrap">${emp.employee_id || ''}</span>
                            </div>
                        </div>
                    </td>
                    <td class="px-5 py-3.5 text-xs font-medium text-slate-700 dark:text-slate-300">
                        ${emp.department || 'General'}
                    </td>
                    <td class="px-5 py-3.5">
                        ${shiftBadge}
                    </td>
                    <td class="px-5 py-3.5 font-mono text-xs text-slate-600 dark:text-slate-400">
                        ${emp.date || ''}
                    </td>
                    <td class="px-5 py-3.5">
                        <span class="inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-bold font-mono tracking-wide bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 border border-rose-200 dark:border-rose-500/30">
                            <span class="w-1.5 h-1.5 rounded-full bg-rose-500 mr-1.5 animate-pulse"></span>
                            ABSENT
                        </span>
                    </td>
                    <td class="px-5 py-3.5 text-right">
                        <button type="button" onclick="openManualPunchModal('${safeEmpId}', '${safeName}')" class="inline-flex items-center space-x-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-orange-500 hover:bg-orange-600 text-white shadow-sm whitespace-nowrap transition cursor-pointer" title="Regularize Attendance">
                            <i class="fa-solid fa-clipboard-user text-[11px]"></i>
                            <span>Mark Present</span>
                        </button>
                    </td>
                </tr>
            `;
        });
        tbody.innerHTML = html;
    } catch (err) {
        console.error('Error loading absent employees:', err);
        if (tbody) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="text-center py-10 text-rose-400 text-xs">
                        <i class="fa-solid fa-triangle-exclamation mr-1.5"></i>
                        Failed to load absent roster. Please check network connection.
                    </td>
                </tr>
            `;
        }
    }
}

function exportAbsentCSV() {
    const dateInput = document.getElementById('filterAbsentDate');
    const searchInput = document.getElementById('searchAbsent');
    const shiftSelect = document.getElementById('filterAbsentShift');
    const dateVal = dateInput ? dateInput.value : '';
    const searchVal = searchInput ? searchInput.value.trim() : '';
    const shiftVal = shiftSelect ? shiftSelect.value : '';

    let url = `/api/attendance/absent/export?date=${encodeURIComponent(dateVal)}`;
    if (searchVal) url += `&search=${encodeURIComponent(searchVal)}`;
    if (shiftVal) url += `&shift=${encodeURIComponent(shiftVal)}`;
    window.location.href = url;
}

// --- TAB: SURVEILLANCE EVENTS (PASSAGE & RE-DETECTIONS) ---

let eventsDebounceTimeout = null;

async function loadDetectionEvents() {

    try {

        const dateInput = document.getElementById('filterEventsDate');

        const searchInput = document.getElementById('searchEvents');

        const dateVal = clampDateInputToToday(dateInput, true);

        const searchVal = searchInput ? searchInput.value : '';

        let url = '/api/events?';

        if (dateVal) url += `date=${encodeURIComponent(dateVal)}&`;

        if (searchVal) url += `search=${encodeURIComponent(searchVal)}&`;

        const res = await fetch(url);

        const events = await res.json();

        const tbody = document.getElementById('eventsTableBody');

        if (!tbody) return;

        if (events.length === 0) {

            tbody.innerHTML = `

                <tr>

                    <td colspan="10" class="text-center py-14 text-slate-500">

                        <i class="fa-solid fa-clock-rotate-left text-2xl mb-2 text-slate-600"></i>

                        <p>No surveillance passage events recorded for this selection.</p>

                    </td>

                </tr>

            `;

            return;

        }

        let html = '';

        events.forEach(ev => {

            const snapUrl = ev.snapshot_image || (ev.snapshot_path ? `/snapshots/${ev.snapshot_path}` : '');

            const isFirst = ev.event_type && ev.event_type.includes('First Check-In');

            const typeBadge = isFirst

                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 mr-1.5"></span>First Check-In</span>`

                : `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-orange-50 text-orange-700 border border-orange-200"><span class="w-1.5 h-1.5 rounded-full bg-orange-500 mr-1.5"></span>Re-detection / Passage</span>`;

            const rowClass = ev.is_alert === 1 ? 'bg-rose-50/70 border-l-2 border-rose-500 hover:bg-rose-100/60' : 'hover:bg-slate-50';

            html += `

            <tr class="${rowClass} transition">

                <td class="px-5 py-3">

                    ${snapUrl ? `

                        <img src="${snapUrl}" class="w-9 h-9 object-cover rounded-lg border border-slate-700 shadow-sm" alt="Snapshot" onerror="this.style.display='none'">

                    ` : `

                        <div class="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center text-slate-500 text-xs">

                            <i class="fa-solid fa-user"></i>

                        </div>

                    `}

                </td>

                <td class="px-5 py-3">
                    <div class="font-bold text-slate-900 whitespace-nowrap">${ev.employee_name}</div>
                    <div class="text-[11px] font-mono text-orange-600 font-semibold mt-0.5">${ev.employee_id}</div>
                </td>

                <td class="px-5 py-3 text-slate-300">

                    <span class="inline-flex items-center space-x-1.5">

                        <i class="fa-solid fa-video text-slate-500 text-[10px]"></i>

                        <span>${ev.camera_name}</span>

                    </span>

                </td>

                <td class="px-5 py-3">${typeBadge}</td>

                <td class="px-5 py-3">${getCoveringBadge(ev.covering_type)}</td>

                <td class="px-5 py-3 text-slate-400 font-mono">${ev.date}</td>

                <td class="px-5 py-3 text-slate-200 font-mono font-bold">${ev.time}</td>

                <td class="px-5 py-3">

                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-orange-50 text-orange-600 border border-orange-200">

                        ${ev.confidence}% match

                    </span>

                </td>

                <td class="px-5 py-3 text-right">

                    <button onclick="deleteEvent(${ev.id})" class="text-slate-500 hover:text-rose-400 p-1.5 rounded-lg hover:bg-slate-800/80 transition" title="Delete Event">

                        <i class="fa-regular fa-trash-can text-xs"></i>

                    </button>

                </td>

            </tr>

            `;

        });

        tbody.innerHTML = html;

    } catch (e) {

        console.error("Error loading events:", e);

    }

}

async function deleteEvent(eventId) {

    if (!confirm(`Are you sure you want to delete event record #${eventId}?`)) return;

    try {

        const res = await fetch(`/api/events/${eventId}`, { method: 'DELETE' });

        if (res.ok) {

            showToast(`Event record #${eventId} deleted`, 'info');

            loadDetectionEvents();

            loadAttendanceLogs();

            loadStats();

        }

    } catch (e) {

        showToast("Failed to delete event record", 'error');

    }

}

function debounceSearchEvents() {

    clearTimeout(eventsDebounceTimeout);

    eventsDebounceTimeout = setTimeout(() => {

        loadDetectionEvents();

    }, 300);

}

function exportEventsCSV() {

    const dateInput = document.getElementById('filterEventsDate');

    const dateVal = dateInput ? dateInput.value : '';

    window.location.href = `/api/events/export?date=${encodeURIComponent(dateVal)}`;

}

async function loadUnknownFaces() {

    try {

        const dateInput = document.getElementById('filterUnknownDate');

        const dateVal = dateInput ? dateInput.value : '';

        const covFilter = document.getElementById('filterUnknownCovering')?.value || '';

        let url = '/api/unknown?';

        if (dateVal) url += `date=${encodeURIComponent(dateVal)}`;

        const res = await fetch(url);

        let unknowns = await res.json();

        const grid = document.getElementById('unknownFacesGrid');

        if (covFilter === 'alert') {

            unknowns = unknowns.filter(u => u.is_alert === 1 || u.covering_type === 'Mask');

        } else if (covFilter === 'mask') {

            unknowns = unknowns.filter(u => u.covering_type === 'Mask');

        }

        if (unknowns.length === 0) {

            grid.innerHTML = `

                <div class="col-span-full text-center py-16 saas-card">

                    <i class="fa-solid fa-shield-check text-3xl mb-2 text-slate-600"></i>

                    <h4 class="text-sm font-semibold text-slate-300">No unknown visitors captured</h4>

                    <p class="text-xs text-slate-500">Unrecognized faces detected on camera will automatically appear here.</p>

                </div>

            `;

            return;

        }

        let html = '';

        unknowns.forEach(u => {

            const snapUrl = u.snapshot_image || `/unknown/${u.snapshot_path}`;

            const isAlert = u.is_alert === 1 || u.covering_type === 'Mask';

            let badgeOverlay = '';

            if (u.covering_type === 'Mask') {

                badgeOverlay = `<span class="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-600/90 text-[9px] text-white font-bold tracking-wide backdrop-blur-sm z-10 shadow flex items-center space-x-1"><i class="fa-solid fa-head-side-mask"></i><span>MASK ALERT</span></span>`;

            } else if (u.is_alert === 1) {

                badgeOverlay = `<span class="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-rose-600/90 text-[9px] text-white font-bold tracking-wide backdrop-blur-sm z-10 shadow">ALERT</span>`;

            }

            html += `

            <div class="saas-card overflow-hidden flex flex-col group relative ${isAlert ? 'border-rose-500/30' : ''}">

                <button onclick="deleteUnknownFace(${u.id})" class="absolute top-2 right-2 w-6 h-6 bg-rose-600/90 hover:bg-rose-600 text-white rounded-full flex items-center justify-center text-xs shadow z-10 transition" title="Delete Unknown Face">

                    <i class="fa-solid fa-trash-can text-[10px]"></i>

                </button>

                <div class="aspect-square bg-black overflow-hidden relative">

                    ${badgeOverlay}

                    <img src="${snapUrl}" class="w-full h-full object-cover group-hover:scale-105 transition duration-300" alt="Unknown Face" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' viewBox=\\'0 0 24 24\\' fill=\\'%2364748b\\'><path d=\\'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z\\'/></svg>'">

                    <span class="absolute bottom-1.5 left-1.5 px-2 py-0.5 rounded bg-black/75 text-[10px] text-amber-400 font-mono font-medium backdrop-blur-sm">

                        ${u.time}

                    </span>

                </div>

                <div class="p-3 flex-1 flex flex-col justify-between">

                    <div>

                        <div class="flex items-center justify-between mb-1">

                            <span class="text-[11px] font-semibold text-white truncate max-w-[100px]" title="${u.camera_name}">${u.camera_name}</span>

                            ${getCoveringBadge(u.covering_type)}

                        </div>

                        <div class="text-[10px] text-slate-400 font-mono">${u.date}</div>

                    </div>

                    <div class="mt-2.5 flex items-center space-x-1.5">

                        <button onclick="openAssignUnknownModal(${u.id}, '${snapUrl}')" class="flex-1 bg-emerald-600/80 hover:bg-emerald-600 text-white text-[10px] py-1 px-1.5 rounded-lg font-medium transition flex items-center justify-center space-x-1 shadow-sm" title="Add this CCTV angle to an existing staff member">

                            <i class="fa-solid fa-user-check text-[9px]"></i>

                            <span>Add to Staff</span>

                        </button>

                        <button onclick="quickEnrollUnknown('${u.snapshot_path}')" class="flex-1 bg-orange-600 hover:bg-orange-500 text-white text-[10px] py-1 px-1.5 rounded-lg font-semibold transition flex items-center justify-center space-x-1 shadow-sm" title="Register as a brand new employee">

                            <i class="fa-solid fa-user-plus text-[9px]"></i>

                            <span>Enroll New</span>

                        </button>

                    </div>

                </div>

            </div>

            `;

        });

        grid.innerHTML = html;

    } catch (e) {

        console.error("Error loading unknown faces:", e);

    }

}

function openAssignUnknownModal(unknownId, snapUrl) {

    const modal = document.getElementById('assignUnknownModal');

    if (!modal) return;

    document.getElementById('assignUnknownTargetId').value = unknownId;

    const previewImg = document.getElementById('assignUnknownPreviewImg');

    if (previewImg) previewImg.src = snapUrl;

    const sel = document.getElementById('assignUnknownEmployeeSelect');

    if (sel) {

        sel.innerHTML = '';

        const empKeys = Object.keys(employeesMap);

        if (empKeys.length === 0) {

            fetch('/api/employees').then(r => r.json()).then(emps => {

                sel.innerHTML = emps.map(e => `<option value="${e.id}">${e.name} (${e.id})</option>`).join('');

            });

        } else {

            sel.innerHTML = empKeys.map(k => {

                const e = employeesMap[k];

                return `<option value="${e.id}">${e.name} (${e.id})</option>`;

            }).join('');

        }

    }

    const errBox = document.getElementById('assignUnknownError');

    if (errBox) {

        errBox.classList.add('hidden');

        errBox.style.display = 'none';

    }

    modal.classList.remove('hidden');

    modal.style.display = 'flex';

}

function closeAssignUnknownModal() {

    const modal = document.getElementById('assignUnknownModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

}

async function handleAssignUnknown(event) {

    if (event) {

        event.preventDefault();

        event.stopPropagation();

    }

    const unknownId = document.getElementById('assignUnknownTargetId').value;

    const employeeId = document.getElementById('assignUnknownEmployeeSelect').value;

    const errBox = document.getElementById('assignUnknownError');

    const submitBtn = document.getElementById('assignUnknownSubmitBtn');

    if (!unknownId || !employeeId) {

        if (errBox) {

            errBox.innerText = "Please select a staff member.";

            errBox.classList.remove('hidden');

            errBox.style.display = 'block';

        }

        return;

    }

    const origText = submitBtn ? submitBtn.innerHTML : '';

    if (submitBtn) {

        submitBtn.disabled = true;

        submitBtn.innerHTML = `<i class="fa-solid fa-spinner fa-spin text-xs"></i> <span>Assigning & learning face...</span>`;

    }

    try {

        const res = await fetch(`/api/unknown/${unknownId}/assign`, {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({ employee_id: employeeId })

        });

        const data = await res.json();

        if (res.ok && data.success) {

            showToast(data.message || "Face angle successfully assigned to staff member!", "success");

            closeAssignUnknownModal();

            loadUnknownFaces();

            loadEmployees();

            loadStats();

        } else {

            const msg = data.detail || data.message || "Failed to assign snapshot to staff";

            if (errBox) {

                errBox.innerText = msg;

                errBox.classList.remove('hidden');

                errBox.style.display = 'block';

            }

            showToast(msg, "error");

        }

    } catch (e) {

        if (errBox) {

            errBox.innerText = "Network error: " + e.message;

            errBox.classList.remove('hidden');

            errBox.style.display = 'block';

        }

        showToast("Network error assigning snapshot", "error");

    } finally {

        if (submitBtn) {

            submitBtn.disabled = false;

            submitBtn.innerHTML = origText;

        }

    }

}

async function deleteUnknownFace(unknownId) {

    if (!confirm(`Delete this unknown visitor snapshot?`)) return;

    try {

        const res = await fetch(`/api/unknown/${unknownId}`, { method: 'DELETE' });

        if (res.ok) {

            showToast("Unknown visitor snapshot removed", 'info');

            loadUnknownFaces();

            loadStats();

        }

    } catch (e) {

        showToast("Failed to delete snapshot", 'error');

    }

}

async function quickEnrollUnknown(snapshotFilename) {

    try {

        const res = await fetch(`/unknown/${snapshotFilename}`);

        const blob = await res.blob();

        openEnrollModal();

        selectedPhotosList = [{

            fileOrBlob: blob,

            previewUrl: URL.createObjectURL(blob),

            name: snapshotFilename

        }];

        renderPhotoPreviews();

        showToast("Snapshot loaded into enrollment form! Enter staff details to register.", 'info');

    } catch (e) {

        showToast("Could not load snapshot for enrollment", 'error');

    }

}

// --- TAB 5: STAFF MANAGEMENT ---

async function loadEmployees() {
    try {
        const res = await fetch('/api/employees');
        const employees = await res.json();
        const grid = document.getElementById('employeesGrid');
        const badgeEl = document.getElementById('staffTotalBadge');
        if (badgeEl) badgeEl.innerText = `${employees.length} Staff`;

        employeesMap = {};
        if (employees.length === 0) {
            grid.innerHTML = `
                <div class="col-span-full text-center py-16 saas-card">
                    <i class="fa-solid fa-user-group text-3xl mb-3 text-slate-400"></i>
                    <h4 class="text-sm font-semibold text-slate-800 dark:text-slate-200">No staff registered yet</h4>
                    <p class="text-xs text-slate-500 mb-4">Enroll your first staff member with multi-angle face photos.</p>
                    <button type="button" onclick="openEnrollModal()" class="bg-orange-600 hover:bg-orange-500 text-white text-xs px-4 py-2 rounded-xl font-semibold shadow transition">
                        Enroll First Staff
                    </button>
                </div>
            `;
            return;
        }

        let html = '';
        employees.forEach(emp => {
            employeesMap[emp.employee_id] = emp;
            const photoUrl = emp.photo_path ? `/faces/${emp.photo_path}` : '';
            const faceCount = (emp.face_count !== undefined && emp.face_count !== null) ? Number(emp.face_count) : (emp.photo_path ? 1 : 0);
            const initial = (emp.name || 'E').charAt(0).toUpperCase();

            const searchHaystack = escapeWhHtml(`${emp.name || ''} ${emp.employee_id || ''} ${emp.department || 'General'}`.toLowerCase());

            html += `
            <div data-search="${searchHaystack}" class="saas-card p-5 flex flex-col justify-between text-center relative group hover:border-orange-400/60 transition-all duration-200">
                <!-- Top Header: ID Badge & Edit/Delete Actions -->
                <div class="w-full flex items-center justify-between mb-3">
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-md font-mono text-[11px] font-bold bg-orange-50 text-orange-600 border border-orange-200/80">
                        ID: ${emp.employee_id}
                    </span>
                    <div class="flex items-center space-x-1.5">
                        <button type="button" onclick="openEditStaffModal('${emp.employee_id}')" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-orange-50 text-slate-700 hover:text-orange-600 border border-slate-200 hover:border-orange-200 transition flex items-center space-x-1 text-[11px] font-semibold" title="Edit Staff Profile">
                            <i class="fa-solid fa-pen-to-square text-[10px]"></i>
                            <span>Edit</span>
                        </button>
                        <button type="button" onclick="deleteStaff('${emp.employee_id}')" class="text-slate-400 hover:text-rose-500 p-1.5 rounded-lg hover:bg-rose-50 transition" title="Delete Staff Profile">
                            <i class="fa-regular fa-trash-can text-xs"></i>
                        </button>
                    </div>
                </div>

                <!-- Center Profile Avatar & Information -->
                <div class="flex flex-col items-center">
                    <div class="w-20 h-20 rounded-full overflow-hidden ring-4 ring-orange-500/20 mb-3 shadow-md relative bg-slate-100 flex items-center justify-center">
                        ${photoUrl ? `
                            <img src="${photoUrl}" class="w-full h-full object-cover" alt="${emp.name}" onerror="this.parentElement.innerHTML='<span class=\'font-bold text-xl text-orange-600\'>${initial}</span>'">
                        ` : `
                            <span class="font-bold text-xl text-orange-600">${initial}</span>
                        `}
                    </div>

                    <h4 class="font-bold text-sm text-slate-900 leading-tight mb-1 truncate max-w-[200px]" title="${emp.name}">${emp.name}</h4>

                    <div class="flex flex-wrap items-center justify-center gap-1.5 mb-3">
                        <span class="inline-flex items-center text-[10px] font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200">
                            <i class="fa-solid fa-briefcase text-[9px] mr-1 text-slate-500"></i>
                            <span>${emp.department || 'General'}</span>
                        </span>
                        <span class="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700 border border-orange-200/80" title="Assigned Shift">
                            <i class="fa-solid fa-clock text-[9px] mr-1 text-orange-500"></i>
                            <span>${emp.assigned_shift_name || (emp.assigned_shift_id && emp.assigned_shift_id !== 'auto' ? (String(emp.assigned_shift_id).startsWith('gen_') ? 'General Shift' : emp.assigned_shift_id) : 'Auto Shift')}</span>
                        </span>
                        <span class="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                            <i class="fa-solid fa-camera mr-1 text-[9px]"></i>
                            <span>${faceCount} ${faceCount === 1 ? 'Angle' : 'Angles'}</span>
                        </span>
                    </div>
                </div>

                <!-- Portal Login Status Pill -->
                <div class="w-full mb-3">
                    ${emp.login_username ? `
                        <div class="p-1.5 px-2.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center justify-between text-[11px] font-mono">
                            <span class="truncate flex items-center" title="Portal Username: ${emp.login_username}">
                                <i class="fa-solid fa-user-check text-[10px] mr-1.5 text-emerald-600"></i>
                                <span>${emp.login_username}</span>
                            </span>
                            <button type="button" onclick="openSetEmployeeLoginModal('${emp.employee_id}')" class="text-emerald-700 hover:text-emerald-900 p-0.5 ml-1 shrink-0" title="Edit Password">
                                <i class="fa-solid fa-pen-to-square"></i>
                            </button>
                        </div>
                    ` : `
                        <button type="button" onclick="openSetEmployeeLoginModal('${emp.employee_id}')" class="w-full text-[11px] py-1 px-2 rounded-lg bg-slate-50 hover:bg-orange-50 text-slate-600 hover:text-orange-600 border border-slate-200 hover:border-orange-200 transition flex items-center justify-center space-x-1 font-medium">
                            <i class="fa-solid fa-key text-[10px]"></i>
                            <span>Set Portal Login</span>
                        </button>
                    `}
                </div>

                <!-- Bottom Actions Grid: Manual Punch & Manage Angles -->
                <div class="w-full grid grid-cols-2 gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button type="button" onclick="openManualPunchModal('${emp.employee_id}', '${(emp.name || '').replace(/'/g, "\'")}')" class="py-2 px-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold transition flex items-center justify-center space-x-1 shadow-sm" title="Mark Manual Punch">
                        <i class="fa-solid fa-clipboard-user text-[11px]"></i>
                        <span>Punch</span>
                    </button>
                    <button type="button" onclick="openManageFacesModal('${emp.employee_id}')" class="py-2 px-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-semibold transition flex items-center justify-center space-x-1" title="Manage Facial Angles">
                        <i class="fa-solid fa-camera-rotate text-orange-500 text-[11px]"></i>
                        <span>Angles</span>
                    </button>
                </div>
            </div>
            `;
        });

        grid.innerHTML = html;
    } catch (e) {
        console.error("Failed to load employees:", e);
    }
}

async function openEditStaffModal(empId) {
    const emp = employeesMap[empId];
    if (!emp) {
        showToast("Staff record not found.", "error");
        return;
    }
    const modal = document.getElementById('editStaffModal');
    if (!modal) return;

    document.getElementById('editStaffEmpId').value = emp.employee_id;
    document.getElementById('editStaffName').value = emp.name || '';
    document.getElementById('editStaffDept').value = emp.department || 'General';

    const idBadge = document.getElementById('editStaffIdBadge');
    const dispName = document.getElementById('editStaffDisplayName');
    const avatarBox = document.getElementById('editStaffAvatarBox');
    if (idBadge) idBadge.innerText = emp.employee_id;
    if (dispName) dispName.innerText = emp.name || emp.employee_id;
    if (avatarBox) {
        const initial = (emp.name || 'E').charAt(0).toUpperCase();
        const photoUrl = emp.photo_path ? (emp.photo_path.startsWith('/faces/') ? emp.photo_path : `/faces/${emp.photo_path}`) : '';
        avatarBox.innerHTML = photoUrl
            ? `<img src="${photoUrl}" alt="${emp.name || ''}" class="w-full h-full object-cover" onerror="this.parentElement.innerHTML='<span class=\\'font-bold text-2xl text-orange-600\\'>${initial}</span>'">`
            : `<span class="font-bold text-2xl text-orange-600">${initial}</span>`;
    }

    const shiftSel = document.getElementById('editStaffShift');
    if (shiftSel) {
        let opts = '<option value="auto">Auto / Flexible (Automatic Arrival Matching)</option>';
        try {
            const res = await fetch('/api/shifts');
            if (res.ok) {
                const shifts = await res.json();
                shifts.forEach(s => {
                    opts += `<option value="${s.id}">${s.name} (${s.start_time} - ${s.end_time})</option>`;
                });
            }
        } catch (e) {}
        shiftSel.innerHTML = opts;
        shiftSel.value = emp.assigned_shift_id || 'auto';
    }

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
}

function closeEditStaffModal() {
    const modal = document.getElementById('editStaffModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }
}

async function submitEditStaff(event) {
    if (event) event.preventDefault();
    const empId = document.getElementById('editStaffEmpId')?.value.trim();
    const name = document.getElementById('editStaffName')?.value.trim();
    const department = document.getElementById('editStaffDept')?.value.trim() || 'General';
    const assigned_shift_id = document.getElementById('editStaffShift')?.value || 'auto';
    const btn = document.getElementById('editStaffSubmitBtn');

    if (!empId || !name) {
        showToast("Full name is required.", "error");
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Saving...</span>';
    }

    try {
        const res = await fetch(`/api/employees/${encodeURIComponent(empId)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, department, assigned_shift_id })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(data.message || "Staff profile updated!", "success");
            closeEditStaffModal();
            loadEmployees();
        } else {
            showToast(data.detail || "Failed to update staff profile.", "error");
        }
    } catch (e) {
        showToast("Error updating profile: " + e.message, "error");
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Save Changes</span>';
        }
    }
}

// =========================================================================
// AUTOMATIC IDLE SESSION TIMEOUT (15 Minutes Inactivity Auto-Logout)
// =========================================================================
const IDLE_TIMEOUT_MS = 15 * 60 * 1000;       // 15 minutes
const IDLE_WARN_MS = 14 * 60 * 1000;          // Warn at 14 minutes
let _lastActivityTs = Date.now();
let _idleWarned = false;
let _lastActivityBumpTs = 0;

function _recordUserActivity() {
    const now = Date.now();
    if (now - _lastActivityBumpTs < 5000) return; // Throttle to every 5s
    _lastActivityBumpTs = now;
    _lastActivityTs = now;
    _idleWarned = false;
}

['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'].forEach(evt => {
    window.addEventListener(evt, _recordUserActivity, { passive: true });
});

setInterval(() => {
    if (!currentUser) {
        _lastActivityTs = Date.now();
        _idleWarned = false;
        return;
    }
    const idleFor = Date.now() - _lastActivityTs;
    if (idleFor >= IDLE_TIMEOUT_MS) {
        _idleWarned = false;
        _lastActivityTs = Date.now();
        logout();
        showToast("Session expired due to 15 minutes of inactivity. Please sign in again.", "error");
    } else if (idleFor >= IDLE_WARN_MS && !_idleWarned) {
        _idleWarned = true;
        showToast("No activity detected — session will expire in 1 minute.", "info");
    }
}, 15000);

let _pendingDeleteStaff = null;

function openDeleteStaffModal(empId, mode = 'soft') {
    const emp = (mode === 'soft' ? employeesMap[empId] : (window._deletedEmployeesMap && window._deletedEmployeesMap[empId])) || { employee_id: empId, name: empId };
    const modal = document.getElementById('deleteStaffConfirmModal');
    if (!modal) return;

    _pendingDeleteStaff = { empId, mode };

    const titleEl = document.getElementById('deleteStaffModalTitle');
    const descEl = document.getElementById('deleteStaffModalDesc');
    const btnLabelEl = document.getElementById('deleteStaffConfirmLabel');
    const nameEl = document.getElementById('deleteStaffDisplayName');
    const idEl = document.getElementById('deleteStaffIdBadge');
    const avatarEl = document.getElementById('deleteStaffAvatarBox');

    if (mode === 'permanent') {
        if (titleEl) titleEl.innerText = 'Delete Permanently?';
        if (descEl) descEl.innerText = 'All face photos and login credentials will be erased forever and cannot be undone.';
        if (btnLabelEl) btnLabelEl.innerText = 'Delete Permanently';
    } else {
        if (titleEl) titleEl.innerText = 'Move to Recently Deleted?';
        if (descEl) descEl.innerText = 'You can restore this profile or delete it permanently from Recently Deleted.';
        if (btnLabelEl) btnLabelEl.innerText = 'Move to Recently Deleted';
    }

    if (nameEl) nameEl.innerText = emp.name || empId;
    if (idEl) idEl.innerText = emp.employee_id || empId;
    if (avatarEl) {
        const initial = (emp.name || empId || 'E').charAt(0).toUpperCase();
        const photoUrl = emp.photo_path ? (emp.photo_path.startsWith('/faces/') ? emp.photo_path : `/faces/${emp.photo_path}`) : '';
        avatarEl.innerHTML = photoUrl
            ? `<img src="${photoUrl}" alt="${emp.name || ''}" class="w-full h-full object-cover" onerror="this.parentElement.innerHTML='<span class=\\'font-bold text-xl text-orange-600\\'>${initial}</span>'">`
            : `<span class="font-bold text-xl text-orange-600">${initial}</span>`;
    }

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
}

function closeDeleteStaffModal() {
    _pendingDeleteStaff = null;
    const modal = document.getElementById('deleteStaffConfirmModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }
}

async function confirmDeleteStaffAction() {
    if (!_pendingDeleteStaff) return;
    const { empId, mode } = _pendingDeleteStaff;
    const btn = document.getElementById('deleteStaffConfirmBtn');
    const lbl = document.getElementById('deleteStaffConfirmLabel');

    if (btn) btn.disabled = true;
    if (lbl) lbl.innerText = mode === 'permanent' ? 'Deleting...' : 'Moving...';

    try {
        const url = mode === 'permanent'
            ? `/api/employees/${encodeURIComponent(empId)}/permanent`
            : `/api/employees/${encodeURIComponent(empId)}`;
        const res = await fetch(url, { method: 'DELETE' });
        if (res.ok) {
            showToast(
                mode === 'permanent'
                    ? `Permanently deleted ${empId}`
                    : `Moved employee ${empId} to Recently Deleted`,
                'info'
            );
            closeDeleteStaffModal();
            if (mode === 'soft') loadEmployees();
            loadDeletedEmployees();
            loadStats();
        } else {
            showToast(mode === 'permanent' ? 'Failed to permanently delete employee' : 'Failed to delete employee', 'error');
        }
    } catch (e) {
        showToast('Error deleting employee: ' + e.message, 'error');
    } finally {
        if (btn) btn.disabled = false;
        if (lbl) lbl.innerText = mode === 'permanent' ? 'Delete Permanently' : 'Move to Recently Deleted';
    }
}

async function deleteStaff(empId) {
    openDeleteStaffModal(empId, 'soft');
}

let currentStaffDirectoryView = 'active';

function switchStaffDirectoryView(view) {
    currentStaffDirectoryView = view;
    const activeBtn = document.getElementById('staffViewBtnActive');
    const deletedBtn = document.getElementById('staffViewBtnDeleted');
    const activeGrid = document.getElementById('employeesGrid');
    const deletedGrid = document.getElementById('deletedEmployeesGrid');

    if (view === 'deleted') {
        if (activeBtn) activeBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center space-x-1.5';
        if (deletedBtn) deletedBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-orange-500 text-white shadow-sm transition flex items-center space-x-1.5';
        if (activeGrid) activeGrid.classList.add('hidden');
        if (deletedGrid) deletedGrid.classList.remove('hidden');
        loadDeletedEmployees();
    } else {
        if (activeBtn) activeBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-orange-500 text-white shadow-sm transition flex items-center space-x-1.5';
        if (deletedBtn) deletedBtn.className = 'px-3.5 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition flex items-center space-x-1.5';
        if (activeGrid) activeGrid.classList.remove('hidden');
        if (deletedGrid) deletedGrid.classList.add('hidden');
        loadEmployees();
    }
}

async function loadDeletedEmployees() {
    try {
        const res = await fetch('/api/employees/deleted');
        if (!res.ok) return;
        const employees = await res.json();
        const badge = document.getElementById('deletedStaffBadge');
        if (badge) badge.innerText = `${employees.length}`;

        const grid = document.getElementById('deletedEmployeesGrid');
        if (!grid) return;

        if (employees.length === 0) {
            grid.innerHTML = `
                <div class="col-span-full text-center py-16 saas-card">
                    <i class="fa-solid fa-trash-can text-3xl mb-3 text-slate-300"></i>
                    <h4 class="text-sm font-semibold text-slate-800">Recently Deleted is empty</h4>
                    <p class="text-xs text-slate-500 mt-1">Deleted staff profiles will appear here so you can restore or permanently delete them.</p>
                </div>
            `;
            return;
        }

        let html = '';
        window._deletedEmployeesMap = {};
        employees.forEach(emp => {
            window._deletedEmployeesMap[emp.employee_id] = emp;
            const photoUrl = emp.photo_path ? `/faces/${emp.photo_path}` : '';
            const initial = escapeWhHtml((emp.name || 'E').charAt(0).toUpperCase());
            const safeId = escapeWhHtml(emp.employee_id);
            const safeName = escapeWhHtml(emp.name || 'Staff Member');
            const delDate = escapeWhHtml((emp.deleted_at || '').slice(0, 16) || 'Recently');

            const delSearchHaystack = escapeWhHtml(`${emp.name || ''} ${emp.employee_id || ''} ${emp.department || 'General'}`.toLowerCase());

            html += `
            <div data-search="${delSearchHaystack}" class="saas-card p-5 flex flex-col justify-between text-center border border-rose-200/80 bg-rose-50/20">
                <div class="w-full flex items-center justify-between mb-3">
                    <span class="inline-flex items-center px-2.5 py-0.5 rounded-md font-mono text-[11px] font-bold bg-rose-50 text-rose-600 border border-rose-200">
                        ID: ${safeId}
                    </span>
                    <span class="text-[10px] font-mono text-slate-400" title="Deleted At">${delDate}</span>
                </div>
                <div class="flex flex-col items-center">
                    <div class="w-16 h-16 rounded-full overflow-hidden ring-2 ring-rose-200 mb-3 bg-slate-100 flex items-center justify-center grayscale opacity-80">
                        ${photoUrl ? `<img src="${escapeWhHtml(photoUrl)}" class="w-full h-full object-cover" alt="${safeName}" onerror="this.style.display='none'">` : `<span class="font-bold text-lg text-rose-500">${initial}</span>`}
                    </div>
                    <h4 class="font-bold text-sm text-slate-900 leading-tight mb-1 truncate max-w-[200px]">${safeName}</h4>
                    <span class="text-[11px] text-slate-500 mb-4">${escapeWhHtml(emp.department || 'General')}</span>
                </div>
                <div class="w-full grid grid-cols-2 gap-2 pt-2 border-t border-slate-200/70">
                    <button type="button" onclick="restoreDeletedStaff('${safeId}')" class="py-2 px-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-semibold transition flex items-center justify-center space-x-1">
                        <i class="fa-solid fa-rotate-left text-[11px]"></i>
                        <span>Restore</span>
                    </button>
                    <button type="button" onclick="permanentDeleteStaff('${safeId}')" class="py-2 px-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition flex items-center justify-center space-x-1 shadow-sm">
                        <i class="fa-solid fa-trash text-[11px]"></i>
                        <span>Delete Forever</span>
                    </button>
                </div>
            </div>
            `;
        });
        grid.innerHTML = html;
    } catch (e) {
        console.error("Failed to load deleted employees:", e);
    }
}

async function restoreDeletedStaff(empId) {
    try {
        const res = await fetch(`/api/employees/${encodeURIComponent(empId)}/restore`, { method: 'POST' });
        if (res.ok) {
            showToast(`Restored employee ${empId} to Active Staff`, 'success');
            loadDeletedEmployees();
            loadEmployees();
            loadStats();
        } else {
            showToast("Failed to restore employee", "error");
        }
    } catch (e) {
        showToast("Error restoring employee: " + e.message, "error");
    }
}

async function permanentDeleteStaff(empId) {
    openDeleteStaffModal(empId, 'permanent');
}

// --- MULTI-PHOTO ENROLLMENT & WEBCAM ---

function setPhotoSource(mode) {

    const uploadBtn = document.getElementById('srcBtn-upload');

    const webcamBtn = document.getElementById('srcBtn-webcam');

    const uploadSec = document.getElementById('uploadInputSection');

    const webcamSec = document.getElementById('webcamSection');

    if (mode === 'upload') {

        uploadBtn.className = 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-orange-600 text-white transition shadow-sm';

        webcamBtn.className = 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 border border-slate-200 transition';

        uploadSec.classList.remove('hidden');

        webcamSec.classList.add('hidden');

        stopWebcam();

    } else {

        webcamBtn.className = 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-orange-600 text-white transition shadow-sm';

        uploadBtn.className = 'px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900 border border-slate-200 transition';

        uploadSec.classList.add('hidden');

        webcamSec.classList.remove('hidden');

        startWebcam();

    }

}

async function startWebcam() {

    try {

        stopWebcam();

        webcamStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 } });

        const video = document.getElementById('webcamVideo');

        if (video) {

            video.srcObject = webcamStream;

        }

    } catch (e) {

        showToast("Cannot access webcam: " + e.message, 'error');

    }

}

function stopWebcam() {

    if (webcamStream) {

        webcamStream.getTracks().forEach(track => track.stop());

        webcamStream = null;

    }

}

const MAX_ENROLL_PHOTOS = 15;

function captureFromWebcam() {

    if (selectedPhotosList.length >= MAX_ENROLL_PHOTOS) {

        showToast(`Maximum limit of ${MAX_ENROLL_PHOTOS} face angles reached!`, 'info');

        return;

    }

    const video = document.getElementById('webcamVideo');

    if (!video || !webcamStream) {

        showToast("Webcam is not active", 'error');

        return;

    }

    const canvas = document.createElement('canvas');

    canvas.width = video.videoWidth || 640;

    canvas.height = video.videoHeight || 480;

    const ctx = canvas.getContext('2d');

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    canvas.toBlob((blob) => {

        if (selectedPhotosList.length >= MAX_ENROLL_PHOTOS) {

            showToast(`Maximum limit of ${MAX_ENROLL_PHOTOS} face angles reached!`, 'info');

            return;

        }

        const previewUrl = URL.createObjectURL(blob);

        selectedPhotosList.push({

            fileOrBlob: blob,

            previewUrl: previewUrl,

            name: `Webcam_Angle_${selectedPhotosList.length + 1}.jpg`

        });

        renderPhotoPreviews();

        showToast(`Captured angle #${selectedPhotosList.length} of ${MAX_ENROLL_PHOTOS}!`, 'success');

    }, 'image/jpeg', 0.95);

}

function previewEnrollImages(event) {

    const files = event.target.files;

    if (files && files.length > 0) {

        let added = 0;

        for (let i = 0; i < files.length; i++) {

            if (selectedPhotosList.length >= MAX_ENROLL_PHOTOS) {

                showToast(`Limit reached: maximum ${MAX_ENROLL_PHOTOS} photos allowed per employee.`, 'info');

                break;

            }

            const f = files[i];

            selectedPhotosList.push({

                fileOrBlob: f,

                previewUrl: URL.createObjectURL(f),

                name: f.name

            });

            added++;

        }

        renderPhotoPreviews();

        if (added > 0) {

            showToast(`Added ${added} photo sample(s) (${selectedPhotosList.length}/${MAX_ENROLL_PHOTOS} ready)`, 'success');

        }

    }

}

function renderPhotoPreviews() {

    const container = document.getElementById('imagePreviewContainer');

    const gallery = document.getElementById('imagePreviewGallery');

    const countBadge = document.getElementById('previewCountBadge');

    if (selectedPhotosList.length === 0) {

        container.classList.add('hidden');

        gallery.innerHTML = '';

        if (countBadge) countBadge.innerText = '0';

        return;

    }

    if (countBadge) countBadge.innerText = `${selectedPhotosList.length}`;

    container.classList.remove('hidden');

    let html = '';

    selectedPhotosList.forEach((item, idx) => {

        html += `

        <div class="relative w-14 h-14 rounded-lg overflow-hidden border border-orange-500/50 shadow group shrink-0">

            <img src="${item.previewUrl}" class="w-full h-full object-cover">

            <button type="button" onclick="removeSelectedPhoto(${idx})" class="absolute top-1 right-1 w-4 h-4 bg-rose-600 hover:bg-rose-500 text-white rounded-full flex items-center justify-center text-[9px] shadow" title="Remove">

                <i class="fa-solid fa-xmark"></i>

            </button>

            <span class="absolute bottom-0 inset-x-0 bg-black/75 text-[8px] text-center text-slate-200">#${idx + 1}</span>

        </div>

        `;

    });

    gallery.innerHTML = html;

}

function removeSelectedPhoto(index) {

    selectedPhotosList.splice(index, 1);

    renderPhotoPreviews();

}

function clearSelectedPhotos() {

    selectedPhotosList = [];

    const fileInput = document.getElementById('enrollPhoto');

    if (fileInput) fileInput.value = '';

    renderPhotoPreviews();

}

function computeNextEmployeeId(empList) {
    const existingIds = new Set(
        (empList || []).map(id => String(id).trim().toUpperCase())
    );
    let maxNum = 0;
    existingIds.forEach(id => {
        const m = id.match(/^EMP-(\d+)$/i);
        if (m) {
            const num = parseInt(m[1], 10);
            if (!Number.isNaN(num) && num > maxNum) maxNum = num;
        }
    });
    let nextNum = maxNum + 1;
    let candidate = `EMP-${String(nextNum).padStart(2, '0')}`;
    while (existingIds.has(candidate)) {
        nextNum += 1;
        candidate = `EMP-${String(nextNum).padStart(2, '0')}`;
    }
    return candidate;
}

async function suggestNextEmployeeId() {
    const empIdInput = document.getElementById('enrollEmpId');
    if (!empIdInput) return;

    let keys = Object.keys(employeesMap || {});
    if (keys.length === 0) {
        try {
            const res = await fetch('/api/employees');
            if (res.ok) {
                const list = await res.json();
                if (Array.isArray(list)) {
                    list.forEach(e => {
                        if (e && e.employee_id) employeesMap[e.employee_id] = e;
                    });
                    keys = Object.keys(employeesMap);
                }
            }
        } catch (e) {
            console.warn('Could not fetch employees for ID suggestion:', e);
        }
    }

    if (!empIdInput.value.trim()) {
        empIdInput.value = computeNextEmployeeId(keys);
    }
}

function openEnrollModal() {

    const modal = document.getElementById('enrollModal');

    if (modal) {

        modal.classList.remove('hidden');

        modal.style.display = 'flex';

    }

    document.getElementById('enrollForm')?.reset();

    clearSelectedPhotos();

    suggestNextEmployeeId();

    const errBox = document.getElementById('enrollError');

    if (errBox) {

        errBox.classList.add('hidden');

        errBox.style.display = 'none';

    }

    setPhotoSource('upload');

    const chk = document.getElementById('enrollEnableLogin');

    const fields = document.getElementById('enrollLoginFields');

    if (chk) chk.checked = false;

    if (fields) {

        fields.classList.add('hidden');

        fields.style.display = 'none';

    }

    ensureEnrollShiftField();
    loadEnrollShiftsDropdown();

}

function ensureEnrollShiftField() {
    let sel = document.getElementById('enrollShift');
    if (!sel) {
        const deptInput = document.getElementById('enrollDept');
        const deptGrid = deptInput ? deptInput.closest('.grid') : null;
        if (deptGrid && deptGrid.parentNode) {
            const shiftDiv = document.createElement('div');
            shiftDiv.className = 'mt-3 mb-3';
            shiftDiv.innerHTML = `
                <label class="block text-xs font-medium text-slate-300 dark:text-slate-300 mb-1 flex items-center justify-between">
                    <span>Assigned Work Shift</span>
                    <span class="text-[10px] text-orange-500 font-normal">Shift Schedule & Grace</span>
                </label>
                <div class="relative">
                    <select id="enrollShift" class="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 pr-8 text-xs text-white focus:outline-none focus:border-orange-500 appearance-none cursor-pointer">
                        <option value="auto">Auto / Flexible (Automatic Arrival Matching)</option>
                    </select>
                    <i class="fa-solid fa-chevron-down absolute right-3 top-3 text-[10px] text-slate-400 pointer-events-none"></i>
                </div>
                <p class="text-[10px] text-slate-500 mt-1">Select employee's designated shift schedule, or Auto for flexible matching.</p>
            `;
            deptGrid.parentNode.insertBefore(shiftDiv, deptGrid.nextSibling);
        }
    }
}

async function loadEnrollShiftsDropdown() {
    ensureEnrollShiftField();
    const sel = document.getElementById('enrollShift');
    if (!sel) return;
    try {
        const res = await fetch('/api/shifts');
        const shifts = await res.json();
        sel.innerHTML = '<option value="auto">Auto / Flexible (Automatic Arrival Matching)</option>';
        if (Array.isArray(shifts)) {
            shifts.forEach(s => {
                if (s.is_enabled === 1 || s.is_enabled === undefined) {
                    const opt = document.createElement('option');
                    opt.value = s.id;
                    opt.textContent = `${s.name} (${s.start_time} - ${s.end_time})`;
                    sel.appendChild(opt);
                }
            });
        }
    } catch (e) {
        console.warn('Error loading shifts for enrollment:', e);
    }
}

function closeEnrollModal() {

    stopWebcam();

    const modal = document.getElementById('enrollModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

}

async function submitEnrollment(event) {

    event.preventDefault();

    const name = document.getElementById('enrollName').value.trim();

    const empId = document.getElementById('enrollEmpId').value.trim();

    const dept = document.getElementById('enrollDept').value.trim();

    const errBox = document.getElementById('enrollError');

    const submitBtn = document.getElementById('enrollSubmitBtn');

    const btnText = document.getElementById('enrollBtnText');

    const spinner = document.getElementById('enrollSpinner');

    if (selectedPhotosList.length === 0) {

        errBox.innerText = "Please select at least 1 face photo or snap with webcam.";

        errBox.classList.remove('hidden');

        errBox.style.display = 'block';

        return;

    }

    const formData = new FormData();

    formData.append('name', name);

    formData.append('employee_id', empId);

    formData.append('department', dept);

    const shiftVal = document.getElementById('enrollShift')?.value || 'auto';
    formData.append('assigned_shift_id', shiftVal);

    if (superAdminActiveTenantId) {
        formData.append('company_id', superAdminActiveTenantId);
    }

    const enableLogin = document.getElementById('enrollEnableLogin')?.checked;

    if (enableLogin) {

        const u = document.getElementById('enrollLoginUsername')?.value.trim();

        const p = document.getElementById('enrollLoginPassword')?.value;

        if (u && p) {

            formData.append('login_username', u);

            formData.append('login_password', p);

        }

    }

    selectedPhotosList.forEach((item, idx) => {

        formData.append('photos', item.fileOrBlob, item.name || `${empId}_sample_${idx}.jpg`);

    });

    submitBtn.disabled = true;

    btnText.innerText = `Processing ${selectedPhotosList.length} AI Samples...`;

    spinner.classList.remove('hidden');

    errBox.classList.add('hidden');

    try {

        const res = await fetch('/api/employees', {

            method: 'POST',

            body: formData

        });

        const data = await res.json();

        

        if (!res.ok) {

            throw new Error(data.detail || "Failed to enroll employee.");

        }

        let msg = `Enrolled ${data.name} with ${data.enrolled_faces_count} face angle(s)!`;

        if (data.credentials_info) {

            msg += ` (${data.credentials_info})`;

        }

        showToast(msg, 'success');

        closeEnrollModal();

        loadEmployees();

        loadStats();

        if (currentUser && currentUser.role === 'admin') {

            loadSystemUsers();

        }

    } catch (err) {

        errBox.innerText = err.message;

        errBox.classList.remove('hidden');

        errBox.style.display = 'block';

    } finally {

        submitBtn.disabled = false;

        btnText.innerText = "Enroll Face";

        spinner.classList.add('hidden');

    }

}

// --- MANAGE FACE SAMPLES MODAL ---

async function openManageFacesModal(empId, empName) {

    currentManagingEmpId = empId;

    const emp = employeesMap[empId] || {};

    const finalName = empName || emp.name || empId;

    document.getElementById('manageFacesTitle').innerText = `Face Profiles: ${finalName}`;

    document.getElementById('manageFacesSubtitle').innerText = `Employee ID: ${empId} | Multi-angle face gallery`;

    const modal = document.getElementById('manageFacesModal');

    if (modal) {

        modal.classList.remove('hidden');

        modal.style.display = 'flex';

    }

    document.getElementById('extraFacesInput').value = '';

    await loadEmployeeFaceGallery(empId);

}

function closeManageFacesModal() {

    const modal = document.getElementById('manageFacesModal');

    if (modal) {

        modal.classList.add('hidden');

        modal.style.display = 'none';

    }

    currentManagingEmpId = '';

}

async function loadEmployeeFaceGallery(empId) {

    try {

        const res = await fetch(`/api/employees/${empId}/faces`);

        const faces = await res.json();

        const gallery = document.getElementById('manageFacesGallery');

        const badge = document.getElementById('manageFacesCountBadge');

        if (badge) {

            badge.innerText = `${faces.length} / ${MAX_ENROLL_PHOTOS} faces`;

        }

        if (faces.length === 0) {

            gallery.innerHTML = `<div class="col-span-full text-center py-6 text-slate-500 text-xs">No face angles stored. Upload samples below.</div>`;

            return;

        }

        let html = '';

        faces.forEach((f, idx) => {

            html += `

            <div class="relative rounded-xl overflow-hidden border border-slate-200 bg-slate-100 shadow group aspect-square flex items-center justify-center cursor-pointer" onclick="openFacePreviewModal('/faces/${f.photo_path}', 'Angle #${idx + 1}')">

                <img src="/faces/${f.photo_path}" class="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200" title="Click to enlarge">

                <span class="absolute top-1.5 left-1.5 w-6 h-6 bg-slate-900/70 text-white rounded-full flex items-center justify-center text-[10px] opacity-0 group-hover:opacity-100 transition pointer-events-none">
                    <i class="fa-solid fa-magnifying-glass-plus"></i>
                </span>

                <button onclick="event.stopPropagation(); deleteFaceSample(${f.id})" class="absolute top-1.5 right-1.5 w-6 h-6 bg-rose-600/90 hover:bg-rose-600 text-white rounded-full flex items-center justify-center text-xs shadow transition" title="Delete this face angle">

                    <i class="fa-solid fa-trash-can text-[10px]"></i>

                </button>

                <div class="absolute bottom-0 inset-x-0 bg-black/75 py-0.5 text-center text-[10px] text-slate-300 font-mono">

                    #${idx + 1}

                </div>

            </div>

            `;

        });

        gallery.innerHTML = html;

    } catch (e) {

        console.error("Error loading employee faces:", e);

    }

}

async function uploadExtraFaces() {

    if (!currentManagingEmpId) return;

    const input = document.getElementById('extraFacesInput');

    const files = input.files;

    if (!files || files.length === 0) {

        showToast("Please choose 1 or more face photos to add.", "error");

        return;

    }

    const currentFaces = document.querySelectorAll('#manageFacesGallery .relative').length;

    if (currentFaces >= MAX_ENROLL_PHOTOS) {

        showToast(`Employee already has maximum allowed (${MAX_ENROLL_PHOTOS}) face samples!`, "info");

        return;

    }

    const btn = document.getElementById('extraFacesUploadBtn');

    btn.disabled = true;

    btn.innerText = "Processing...";

    const formData = new FormData();

    for (let i = 0; i < files.length; i++) {

        formData.append('photos', files[i]);

    }

    try {

        const res = await fetch(`/api/employees/${currentManagingEmpId}/faces`, {

            method: 'POST',

            body: formData

        });

        const data = await res.json();

        if (!res.ok) {

            throw new Error(data.detail || "Failed to add face photos.");

        }

        showToast(`Added ${data.enrolled_faces_count} new face sample(s)!`, 'success');

        input.value = '';

        await loadEmployeeFaceGallery(currentManagingEmpId);

        loadEmployees();

    } catch (e) {

        showToast(e.message, 'error');

    } finally {

        btn.disabled = false;

        btn.innerText = "Upload";

    }

}

async function deleteFaceSample(faceId) {

    if (!confirm("Are you sure you want to delete this face angle sample?")) return;

    try {

        const res = await fetch(`/api/faces/${faceId}`, { method: 'DELETE' });

        if (res.ok) {

            showToast("Face sample removed", "info");

            await loadEmployeeFaceGallery(currentManagingEmpId);

            loadEmployees();

        }

    } catch (e) {

        showToast("Error deleting face sample", "error");

    }

}

// --- TAB 6: SETTINGS ---

async function loadSettings() {

    // Load Super Admin SMTP configuration if super_admin/admin
    const smtpCard = document.getElementById('superSmtpSettingsCard');
    if (smtpCard) {
        if (currentUser && (currentUser.role === 'super_admin' || currentUser.role === 'admin')) {
            smtpCard.classList.remove('hidden');
            loadSmtpConfig();
        } else {
            smtpCard.classList.add('hidden');
        }
    }

    try {

        const resSys = await fetch('/api/settings');

        const settings = await resSys.json();

        document.getElementById('cfgDetectorThresh').value = settings.detector_score_threshold;

        document.getElementById('cfgCosineThresh').value = settings.cosine_threshold;

        document.getElementById('cfgCooldown').value = settings.cooldown_minutes;

        if (document.getElementById('cfgShiftName')) document.getElementById('cfgShiftName').value = settings.shift_name || 'General Morning Shift';
        if (document.getElementById('cfgShiftStart')) document.getElementById('cfgShiftStart').value = settings.shift_start || '09:00';
        if (document.getElementById('cfgShiftEnd')) document.getElementById('cfgShiftEnd').value = settings.shift_end || '18:00';
        if (document.getElementById('cfgGraceMins')) document.getElementById('cfgGraceMins').value = settings.grace_minutes ?? 15;
        if (document.getElementById('cfgShortLeaveMins')) document.getElementById('cfgShortLeaveMins').value = settings.short_leave_minutes ?? 30;
        if (document.getElementById('cfgFullDayHours')) document.getElementById('cfgFullDayHours').value = settings.full_day_hours ?? 8.0;
        if (document.getElementById('cfgHalfDayHours')) document.getElementById('cfgHalfDayHours').value = settings.half_day_hours ?? 4.0;
        if (document.getElementById('cfgPunchCooldown')) document.getElementById('cfgPunchCooldown').value = settings.punch_cooldown_minutes ?? 5;
        if (document.getElementById('cfgBreakEnabled')) document.getElementById('cfgBreakEnabled').checked = (settings.break_enabled !== false);
        if (document.getElementById('cfgBreakStart')) document.getElementById('cfgBreakStart').value = settings.break_start || '13:00';
        if (document.getElementById('cfgBreakEnd')) document.getElementById('cfgBreakEnd').value = settings.break_end || '14:00';
        if (document.getElementById('cfgBreakAutoDeduct')) document.getElementById('cfgBreakAutoDeduct').checked = (settings.break_auto_deduct !== false);

        // Update live shift badge & visual preview
        const shiftBadge = document.getElementById('attLedgerShiftInfo');
        if (shiftBadge) {
            shiftBadge.innerText = `${settings.shift_start || '09:00'} - ${settings.shift_end || '18:00'} (${settings.grace_minutes || '15'}m Grace)`;
        }
        const activeBadge = document.getElementById('cfgShiftActiveBadge');
        if (activeBadge) {
            activeBadge.innerText = settings.shift_name || 'General Shift';
        }
        updateShiftPreviewTimeline();

        // Supabase Cloud Configuration

        const supaUrl = document.getElementById('cfgSupabaseUrl');

        const supaKey = document.getElementById('cfgSupabaseKey');

        const supaSync = document.getElementById('cfgSupabaseSyncEnabled');

        if (supaUrl) supaUrl.value = settings.supabase_url || '';

        if (supaKey) supaKey.value = settings.supabase_key || '';

        if (supaSync) supaSync.checked = (settings.supabase_sync_enabled !== 0 && settings.supabase_sync_enabled !== "0");

        // Fetch and display latest sync status

        try {

            const resSync = await fetch('/api/sync/status');

            const syncData = await resSync.json();

            updateCloudSyncUI(syncData);

        } catch (e) {

            console.error("Error fetching sync status:", e);

        }

        // Load active multi-shifts fleet
        loadShiftsFleet();

        const resCam = await fetch('/api/cameras');

        const cameras = await resCam.json();

        // Populate Entry & Exit camera selectors
        const entrySel = document.getElementById('cfgEntryCam');
        const exitSel = document.getElementById('cfgExitCam');
        if (entrySel && exitSel) {
            let camOpts = '';
            cameras.forEach(c => {
                camOpts += `<option value="${c.id}">${c.name || c.id} (${c.id})</option>`;
            });
            entrySel.innerHTML = camOpts;
            exitSel.innerHTML = camOpts;
            if (settings.entry_camera_id) entrySel.value = settings.entry_camera_id;
            if (settings.exit_camera_id) exitSel.value = settings.exit_camera_id;
        }

        const container = document.getElementById('cameraConfigList');

        let html = '';

        cameras.forEach(cam => {

            html += `

            <div class="bg-slate-950/80 border border-slate-800/80 p-4 rounded-xl space-y-3">

                <div class="flex items-center justify-between">

                    <span class="text-xs font-bold text-white uppercase font-mono tracking-wider">${cam.id}</span>

                    <div class="flex items-center space-x-3">

                        <label class="flex items-center space-x-2 text-xs text-slate-300 cursor-pointer">

                            <input type="checkbox" id="cam-enable-${cam.id}" ${cam.is_enabled ? 'checked' : ''} class="rounded bg-slate-900 border-slate-700 text-orange-600 focus:ring-0">

                            <span>Enabled</span>

                        </label>

                        <button type="button" onclick="deleteCameraConfig('${cam.id}')" class="text-rose-400 hover:text-rose-300 text-xs px-2 py-1 rounded bg-rose-500/10 border border-rose-500/20" title="Delete Camera Feed">

                            <i class="fa-solid fa-trash-can mr-1"></i>Delete

                        </button>

                    </div>

                </div>

                <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">

                    <div class="sm:col-span-1">

                        <label class="block text-[11px] text-slate-400 mb-1">Display Label</label>

                        <input type="text" id="cam-name-${cam.id}" value="${cam.name}" class="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white">

                    </div>

                    <div class="sm:col-span-2">

                        <label class="block text-[11px] text-slate-400 mb-1">RTSP Sub-stream URL (or 0 for Webcam)</label>

                        <div class="flex space-x-2">

                            <input type="text" id="cam-url-${cam.id}" value="${cam.rtsp_url}" placeholder="rtsp://admin:pass@ip:554/cam/realmonitor?channel=1&subtype=1" class="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono">

                            <button type="button" onclick="testRtspConnection('${cam.id}')" class="bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs px-2.5 py-1.5 rounded-lg border border-slate-700 whitespace-nowrap">

                                Test

                            </button>

                        </div>

                    </div>

                    <div>

                        <label class="block text-[11px] text-slate-400 mb-1">Frame Skip</label>

                        <select id="cam-skip-${cam.id}" class="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white">

                            <option value="1" ${cam.frame_skip === 1 ? 'selected' : ''}>Every frame (Heavy)</option>

                            <option value="2" ${cam.frame_skip === 2 ? 'selected' : ''}>Every 2 frames (Balanced)</option>

                            <option value="3" ${cam.frame_skip === 3 ? 'selected' : ''}>Every 3 frames (CPU Save)</option>

                            <option value="4" ${cam.frame_skip === 4 ? 'selected' : ''}>Every 4 frames (Ultra Light)</option>

                        </select>

                    </div>

                </div>

                <div class="flex items-center justify-between pt-1">

                    <span id="cam-test-result-${cam.id}" class="text-[11px] text-slate-400"></span>

                    <button type="button" onclick="saveSingleCamera('${cam.id}')" class="bg-orange-600 hover:bg-orange-500 text-white text-xs px-3.5 py-1.5 rounded-lg transition font-medium shadow-sm">

                        Update Camera

                    </button>

                </div>

            </div>

            `;

        });

        container.innerHTML = html;

    } catch (e) {

        console.error("Error loading settings:", e);

    }

}

async function addNewCameraPrompt() {

    // Fetch current cameras and package limit directly from server so it works from any tab
    let currentCamCount = document.querySelectorAll('#cameraConfigList > div').length;
    let maxAllowed = (currentUser && currentUser.max_cameras) ? parseInt(currentUser.max_cameras) : null;

    try {
        const infoRes = await fetch('/api/cameras');
        if (infoRes.ok) {
            const infoData = await infoRes.json();
            const list = Array.isArray(infoData) ? infoData : (infoData.cameras || []);
            if (Array.isArray(list)) currentCamCount = list.length;
            if (infoData.max_cameras) maxAllowed = parseInt(infoData.max_cameras);
        }
    } catch (e) {}

    const nextNum = currentCamCount + 1;

    if (maxAllowed !== null && currentCamCount >= maxAllowed) {
        showToast(`⚠️ Camera limit reached! Your plan allows maximum ${maxAllowed} camera(s). Upgrade your plan to add more.`, 'error');
        return;
    }

    const name = prompt(`Enter camera name (e.g. Camera ${nextNum} - Office):`, `Camera ${nextNum}`);

    if (!name) return;

    const defaultUrl = `rtsp://admin:12345abc@192.168.2.253:554/cam/realmonitor?channel=1&subtype=0`;

    const rtsp_url = prompt(`Enter RTSP URL for ${name}:`, defaultUrl);

    if (rtsp_url === null) return;

    const tenantPrefix = superAdminActiveTenantId || (currentUser?.company_id && currentUser.company_id !== 'default-company' ? currentUser.company_id.replace(/[^a-z0-9]/gi, '_') : '');
    const camId = tenantPrefix ? `cam_${tenantPrefix}_${Date.now()}` : `cam_${nextNum}`;

    try {

        const res = await fetch('/api/cameras', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                id: camId,

                name: name,

                rtsp_url: rtsp_url,

                is_enabled: 1,

                frame_skip: 3

            })

        });

        if (res.ok) {

            showToast(`${name} added successfully!`, 'success');

            loadSettings();

            loadCameras();

        } else {

            showToast("Failed to add camera", 'error');

        }

    } catch(e) {

        showToast("Error adding camera", 'error');

    }

}

async function deleteCameraConfig(camId) {

    if (!confirm(`Are you sure you want to remove ${camId}?`)) return;

    try {

        const res = await fetch(`/api/cameras/${camId}`, { method: 'DELETE' });

        if (res.ok) {

            showToast(`${camId} removed`, 'success');

            loadSettings();

            loadCameras();

        } else {

            showToast("Failed to delete camera", 'error');

        }

    } catch (e) {

        showToast("Error deleting camera", 'error');

    }

}

async function testRtspConnection(camId) {

    const url = document.getElementById(`cam-url-${camId}`).value.trim();

    const resultEl = document.getElementById(`cam-test-result-${camId}`);

    resultEl.className = "text-[11px] text-amber-400";

    resultEl.innerText = "Testing stream connection (waiting up to 3s)...";

    try {

        const res = await fetch('/api/test_rtsp', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({ rtsp_url: url })

        });

        const data = await res.json();

        if (data.success) {

            resultEl.className = "text-[11px] text-emerald-400";

            resultEl.innerText = `✓ Connected! Stream: ${data.resolution} @ ${data.fps} FPS`;

        } else {

            resultEl.className = "text-[11px] text-rose-400";

            resultEl.innerText = `✗ Failed: ${data.message}`;

        }

    } catch (e) {

        resultEl.className = "text-[11px] text-rose-400";

        resultEl.innerText = "✗ Connection test failed";

    }

}

async function saveSingleCamera(camId) {

    const nameEl = document.getElementById(`cam-name-${camId}`);
    const urlEl = document.getElementById(`cam-url-${camId}`);
    const enableEl = document.getElementById(`cam-enable-${camId}`);
    const skipEl = document.getElementById(`cam-skip-${camId}`);

    if (!nameEl || !urlEl) {
        showToast("Error locating camera inputs", 'error');
        return;
    }

    const name = nameEl.value.trim();
    const url = urlEl.value.trim();
    const enabled = enableEl ? (enableEl.checked ? 1 : 0) : 1;
    const skip = skipEl ? parseInt(skipEl.value) || 2 : 2;

    try {

        const res = await fetch(`/api/cameras/${camId}`, {

            method: 'PUT',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                name: name,

                rtsp_url: url,

                is_enabled: enabled,

                frame_skip: skip

            })

        });

        if (res.ok) {

            showToast(`Camera "${name}" updated and stream restarted!`, 'success');

            loadStats();

            loadCameras();

        } else {

            const errData = await res.json().catch(() => ({}));

            showToast(errData.detail || `Failed to update camera "${name}"`, 'error');

        }

    } catch (e) {

        showToast("Network error updating camera: " + e.message, 'error');

    }

}

async function saveSettings(event) {

    event.preventDefault();

    const detThresh = document.getElementById('cfgDetectorThresh').value;

    const cosThresh = document.getElementById('cfgCosineThresh').value;

    const cooldown = document.getElementById('cfgCooldown').value;

    const shiftStart = document.getElementById('cfgShiftStart')?.value || '09:00';

    const shiftEnd = document.getElementById('cfgShiftEnd')?.value || '18:00';

    const graceMins = document.getElementById('cfgGraceMins')?.value || '15';

    const entryCam = document.getElementById('cfgEntryCam')?.value || 'cam_1';

    const exitCam = document.getElementById('cfgExitCam')?.value || 'cam_3';

    const punchCooldown = document.getElementById('cfgPunchCooldown')?.value || '5';

    try {

        const res = await fetch('/api/settings', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                detector_score_threshold: detThresh,

                cosine_threshold: cosThresh,

                cooldown_minutes: cooldown,

                shift_start: shiftStart,

                shift_end: shiftEnd,

                grace_minutes: graceMins,

                entry_camera_id: entryCam,

                exit_camera_id: exitCam,

                punch_cooldown_minutes: punchCooldown,

                break_enabled: document.getElementById('cfgBreakEnabled')?.checked ?? true,

                break_start: document.getElementById('cfgBreakStart')?.value || '13:00',

                break_end: document.getElementById('cfgBreakEnd')?.value || '14:00',

                break_auto_deduct: document.getElementById('cfgBreakAutoDeduct')?.checked ?? true

            })

        });

        if (res.ok) {

            showToast("System parameters updated successfully!", 'success');

        }

    } catch (e) {

        showToast("Failed to save settings", 'error');

    }

}

// --- SUPABASE CLOUD SYNC HANDLERS ---

function updateCloudSyncUI(sync) {

    if (!sync) return;

    const dot = document.getElementById('cloudSyncDot');

    const text = document.getElementById('cloudSyncText');

    const isConfigured = sync.is_configured ?? sync.configured ?? false;

    const isSyncEnabled = sync.sync_enabled ?? true;

    const isSyncing = sync.is_syncing ?? false;

    const isOnline = sync.is_online ?? sync.internet_available ?? false;

    const pendingTotal = sync.pending_records ?? sync.pending?.total_pending ?? 0;

    const pDetails = sync.pending_details || sync.pending || {};

    if (!isConfigured) {

        if (dot) dot.className = "w-2 h-2 rounded-full bg-slate-500";

        if (text) text.innerText = "Cloud Sync: Not Setup";

    } else if (!isSyncEnabled) {

        if (dot) dot.className = "w-2 h-2 rounded-full bg-amber-500";

        if (text) text.innerText = "Cloud Sync: Paused";

    } else if (isSyncing) {

        if (dot) dot.className = "w-2 h-2 rounded-full bg-orange-500 animate-spin";

        if (text) text.innerText = `Syncing (${pendingTotal} queued)...`;

    } else if (!isOnline) {

        if (dot) dot.className = "w-2 h-2 rounded-full bg-rose-500";

        if (text) text.innerText = `Offline (${pendingTotal} local)`;

    } else {

        if (pendingTotal > 0) {

            if (dot) dot.className = "w-2 h-2 rounded-full bg-amber-400 animate-pulse";

            if (text) text.innerText = `Cloud Ready (${pendingTotal} pending)`;

        } else {

            if (dot) dot.className = "w-2 h-2 rounded-full bg-emerald-400";

            if (text) text.innerText = "Cloud Synced";

        }

    }

    // Settings sync card elements

    const descEl = document.getElementById('syncStatusDesc');

    const pendEl = document.getElementById('syncPendingCount');

    const timeEl = document.getElementById('syncLastTime');

    if (descEl) {

        if (!isConfigured) {

            descEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-slate-500"></span><span class="text-slate-400">Not Configured</span>`;

        } else if (!isSyncEnabled) {

            descEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-amber-500"></span><span class="text-amber-400">Sync Disabled</span>`;

        } else if (!isOnline) {

            descEl.innerHTML = `<span class="w-2 h-2 rounded-full bg-rose-500"></span><span class="text-rose-400">Offline (Local SQLite Active)</span>`;

        } else {

            descEl.innerHTML = `<span class="w-2 h-2 rounded-full ${isSyncing ? 'bg-orange-500 animate-spin' : 'bg-emerald-400'}"></span><span class="text-emerald-400">${isSyncing ? 'Syncing...' : 'Connected & Online'}</span>`;

        }

    }

    if (pendEl) {

        pendEl.innerText = `${pendingTotal} records`;

        pendEl.title = `Attendance: ${pDetails.pending_attendance || 0}, Events: ${pDetails.pending_events || 0}, Unknowns: ${pDetails.pending_unknown || 0}, Staff: ${pDetails.pending_employees || 0}`;

    }

    if (timeEl) {

        timeEl.innerText = sync.last_sync_time || "Never";

    }

}

function toggleSupabaseKeyVisibility() {

    const keyInput = document.getElementById('cfgSupabaseKey');

    const icon = document.getElementById('keyVisibilityIcon');

    if (!keyInput || !icon) return;

    if (keyInput.type === 'password') {

        keyInput.type = 'text';

        icon.className = 'fa-solid fa-eye-slash';

    } else {

        keyInput.type = 'password';

        icon.className = 'fa-solid fa-eye';

    }

}

async function testSupabaseConnection() {

    const url = document.getElementById('cfgSupabaseUrl').value.trim();

    const key = document.getElementById('cfgSupabaseKey').value.trim();

    const resultBox = document.getElementById('supabaseTestResult');

    if (!url || !key) {

        showToast("Please enter both Supabase URL and API Key first", "error");

        return;

    }

    resultBox.classList.remove('hidden', 'bg-emerald-500/10', 'border-emerald-500/30', 'text-emerald-300', 'bg-rose-500/10', 'border-rose-500/30', 'text-rose-300');

    resultBox.classList.add('bg-orange-50', 'border', 'border-orange-200', 'text-orange-700');

    resultBox.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Testing connection to Supabase cloud...`;

    try {

        const res = await fetch('/api/sync/test', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({ url, key })

        });

        const data = await res.json();

        resultBox.classList.remove('bg-orange-50', 'border-orange-200', 'text-orange-700');

        if (data.success) {

            resultBox.classList.add('bg-emerald-500/10', 'border', 'border-emerald-500/30', 'text-emerald-300');

            resultBox.innerHTML = `<i class="fa-solid fa-circle-check mr-1.5"></i> <strong>Connection Successful!</strong> ${data.message}`;

            showToast("Connected to Supabase cloud!", "success");

        } else {

            resultBox.classList.add('bg-rose-500/10', 'border', 'border-rose-500/30', 'text-rose-300');

            resultBox.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1.5"></i> <strong>Connection Failed:</strong> ${data.message}`;

            showToast(data.message, "error");

        }

    } catch (e) {

        resultBox.classList.remove('bg-orange-50', 'border-orange-200', 'text-orange-700');

        resultBox.classList.add('bg-rose-500/10', 'border', 'border-rose-500/30', 'text-rose-300');

        resultBox.innerHTML = `<i class="fa-solid fa-triangle-exclamation mr-1.5"></i> <strong>Network error:</strong> Unable to test Supabase connection.`;

        showToast("Network error while testing connection", "error");

    }

}

async function triggerManualSync() {

    const btn = document.getElementById('btnSyncNow');

    const originalHtml = btn ? btn.innerHTML : '';

    if (btn) {

        btn.disabled = true;

        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin text-[11px]"></i> <span>Syncing...</span>`;

    }

    try {

        const res = await fetch('/api/sync/trigger', { method: 'POST' });

        const data = await res.json();

        if (data.success) {

            showToast(data.message, "success");

        } else {

            showToast(data.message, "error");

        }

        await loadStats();

        const resSync = await fetch('/api/sync/status');

        const syncData = await resSync.json();

        updateCloudSyncUI(syncData);

    } catch (e) {

        showToast("Error triggering manual sync", "error");

    } finally {

        if (btn) {

            btn.disabled = false;

            btn.innerHTML = originalHtml;

        }

    }

}

async function saveSupabaseConfig(event) {

    event.preventDefault();

    const url = document.getElementById('cfgSupabaseUrl').value.trim();

    const key = document.getElementById('cfgSupabaseKey').value.trim();

    const enabled = document.getElementById('cfgSupabaseSyncEnabled').checked ? 1 : 0;

    try {

        const res = await fetch('/api/sync/config', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                supabase_url: url,

                supabase_key: key,

                supabase_sync_enabled: enabled

            })

        });

        const data = await res.json();

        if (data.success) {

            showToast("Supabase configuration saved & cloud sync updated!", "success");

            const resSync = await fetch('/api/sync/status');

            const syncData = await resSync.json();

            updateCloudSyncUI(syncData);

        } else {

            showToast(data.message || "Failed to update Supabase configuration", "error");

        }

    } catch (e) {

        showToast("Network error saving Supabase config", "error");

    }

}

function startDashboardIntervals() {

    stopDashboardIntervals();

    statsInterval = setInterval(() => {

        if (!currentUser) return;

        loadStats();

        if (currentTab === 'attendance') {

            loadAttendanceLogs();

        } else if (currentTab === 'events') {

            loadDetectionEvents();

        } else if (currentTab === 'unknown') {

            loadUnknownFaces();

        }

    }, 4000);

}

function stopDashboardIntervals() {

    if (statsInterval) {

        clearInterval(statsInterval);

        statsInterval = null;

    }

}

function clampDateInputToToday(el, showWarning = false) {
    if (!el) return '';
    const todayStr = getPKTTodayDate();
    el.max = todayStr;
    if (el.value && el.value > todayStr) {
        el.value = todayStr;
        if (showWarning) {
            showToast("Future dates cannot be selected.", "info");
        }
    }
    return el.value || '';
}

function syncAllDateFiltersToToday(forceReset = true) {
    const today = getPKTTodayDate();
    window._lastActiveDate = today;

    ['filterDate', 'filterEventsDate', 'filterUnknownDate', 'filterAbsentDate'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.max = today;
            if (forceReset || !el.value || el.value > today) {
                el.value = today;
            }
        }
    });

    const whS = document.getElementById('whStartDate');
    const whE = document.getElementById('whEndDate');
    if (whS && whE) {
        whS.max = today;
        whE.max = today;
        if (forceReset || !whS.value || !whE.value || whS.value > today || whE.value > today) {
            whS.value = today;
            whE.value = today;
            if (typeof highlightWhPreset === 'function') {
                highlightWhPreset('whPresetToday');
            }
        }
    }
}

function initAppAfterLogin() {

    syncAllDateFiltersToToday(true);

    // Start on Executive Overview

    switchTab('dashboard');

    startDashboardIntervals();

}

// Theme Switcher (Light Mode default matching digitalsofts.com)

function applyTheme(theme) {

    const isDark = theme === 'dark';

    if (isDark) {

        document.body.classList.add('theme-dark');

        document.body.classList.remove('theme-light');

    } else {

        document.body.classList.remove('theme-dark');

        document.body.classList.add('theme-light');

    }

    localStorage.setItem('digitalsofts_theme', theme);

    const icons = [document.getElementById('themeToggleIcon'), document.getElementById('empThemeToggleIcon')];

    const labels = [document.getElementById('themeToggleLabel'), document.getElementById('empThemeToggleLabel')];

    icons.forEach(icon => {

        if (icon) {

            icon.className = isDark ? 'fa-solid fa-sun text-amber-400' : 'fa-solid fa-moon text-slate-600';

        }

    });

    labels.forEach(label => {

        if (label) {

            label.innerText = isDark ? 'Dark' : 'Light';

        }

    });

}

function toggleTheme() {

    const current = localStorage.getItem('digitalsofts_theme') || 'light';

    const next = current === 'dark' ? 'light' : 'dark';

    applyTheme(next);

}

// Initial Boot & Authentication Gate

document.addEventListener('DOMContentLoaded', async () => {

    // Apply saved or default theme (default: 'light')

    const savedTheme = localStorage.getItem('digitalsofts_theme') || 'light';

    applyTheme(savedTheme);

    const isAuthed = await checkAuth();

    if (isAuthed) {

        initAppAfterLogin();

    }

});

// --- DAILY TIMESHEET & WORKING HOURS FUNCTIONS ---

let currentAttendanceViewMode = 'ledger';

function setAttendanceViewMode(mode) {

    currentAttendanceViewMode = mode;

    const btnLedger = document.getElementById('btnViewLedger');

    const btnTimesheet = document.getElementById('btnViewTimesheet');

    const wrapLedger = document.getElementById('attendanceLedgerWrapper');

    const wrapTimesheet = document.getElementById('attendanceTimesheetWrapper');

    const txtExport = document.getElementById('txtExportBtn');

    const searchWrap = document.getElementById('searchAttendanceWrapper');

    if (mode === 'timesheet') {

        if (btnLedger) {

            btnLedger.className = 'px-3.5 py-1.5 rounded-lg font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition flex items-center space-x-1.5';

        }

        if (btnTimesheet) {

            btnTimesheet.className = 'px-3.5 py-1.5 rounded-lg font-semibold text-white bg-orange-600 shadow-sm transition flex items-center space-x-1.5';

        }

        if (wrapLedger) wrapLedger.classList.add('hidden');

        if (wrapTimesheet) wrapTimesheet.classList.remove('hidden');

        if (txtExport) txtExport.innerText = 'Export Timesheet';

        if (searchWrap) searchWrap.classList.add('hidden');

        loadDailyTimesheet();

    } else {

        if (btnLedger) {

            btnLedger.className = 'px-3.5 py-1.5 rounded-lg font-semibold text-white bg-orange-600 shadow-sm transition flex items-center space-x-1.5';

        }

        if (btnTimesheet) {

            btnTimesheet.className = 'px-3.5 py-1.5 rounded-lg font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition flex items-center space-x-1.5';

        }

        if (wrapLedger) wrapLedger.classList.remove('hidden');

        if (wrapTimesheet) wrapTimesheet.classList.add('hidden');

        if (txtExport) txtExport.innerText = 'Export CSV';

        if (searchWrap) searchWrap.classList.remove('hidden');

        loadAttendanceLogs();

    }

}

function refreshCurrentAttendanceView() {

    if (currentAttendanceViewMode === 'timesheet') {

        loadDailyTimesheet();

    } else {

        loadAttendanceLogs();

    }

}

function exportCurrentAttendanceCSV() {

    const dateVal = document.getElementById('filterDate').value;

    if (currentAttendanceViewMode === 'timesheet') {

        window.location.href = `/api/attendance/summary/export${dateVal ? `?date=${encodeURIComponent(dateVal)}` : ''}`;

    } else {

        exportCSV();

    }

}

async function loadDailyTimesheet() {

    try {

        const dateInput = document.getElementById('filterDate');

        const dateVal = dateInput ? dateInput.value : '';

        const tbody = document.getElementById('timesheetTableBody');

        if (!tbody) return;

        const shiftVal = document.getElementById('filterShift')?.value || '';
        let url = '/api/attendance/summary?';
        if (dateVal) url += `date=${encodeURIComponent(dateVal)}&`;
        if (shiftVal) url += `shift=${encodeURIComponent(shiftVal)}&`;

        const res = await fetch(url);

        const data = await res.json();

        if (!data || data.length === 0) {

            tbody.innerHTML = `

                <tr>

                    <td colspan="9" class="text-center py-14 text-slate-500">

                        <i class="fa-solid fa-business-time text-2xl mb-2 text-slate-600"></i>

                        <p>No employee activity recorded for the selected date.</p>

                    </td>

                </tr>

            `;

            return;

        }

        let html = '';

        data.forEach(emp => {

            const isOnline = emp.is_currently_in;

            const statusStr = emp.status || 'Checked-Out';

            let statusBadge = '';

            if (isOnline) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1"></span>Active On-Site</span>`;

            } else if (statusStr.includes('Short Leave')) {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-500 border border-amber-500/40"><i class="fa-solid fa-person-walking-arrow-right mr-1 text-[9px]"></i>${statusStr}</span>`;

            } else {

                statusBadge = `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-semibold bg-slate-500/20 text-slate-300 border border-slate-500/30"><i class="fa-solid fa-right-from-bracket mr-1 text-[9px]"></i>Checked-Out</span>`;

            }

            html += `

            <tr class="hover:bg-slate-800/30 transition">

                <td class="px-5 py-3.5 font-bold text-white flex items-center space-x-2">

                    <div class="w-7 h-7 rounded-lg bg-orange-500/10 text-orange-600 border border-orange-500/30 flex items-center justify-center font-bold text-xs">

                        ${(emp.name || 'E').charAt(0).toUpperCase()}

                    </div>

                    <span>${emp.name}</span>

                </td>

                <td class="px-5 py-3.5 font-mono text-orange-600 font-semibold">${emp.employee_id}</td>

                <td class="px-5 py-3.5 text-slate-300 text-xs">${emp.department || 'General'}</td>

                <td class="px-5 py-3.5">
                    <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">
                        ${emp.shift_name || 'General Shift'}
                    </span>
                </td>

                <td class="px-5 py-3.5 text-emerald-400 font-mono font-bold">${emp.first_in || '--'}</td>

                <td class="px-5 py-3.5 text-rose-400 font-mono font-bold">${emp.last_out || '--'}</td>

                <td class="px-5 py-3.5 font-mono text-slate-200">

                    <span class="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-xs font-semibold">

                        ${emp.completed_sessions} ${emp.completed_sessions === 1 ? 'session' : 'sessions'}

                    </span>

                </td>

                <td class="px-5 py-3.5 font-mono text-amber-400 text-xs font-semibold">

                    ${emp.break_minutes > 0 ? `${emp.break_minutes} mins` : '0 mins'}

                </td>

                <td class="px-5 py-3.5">
                    <div class="flex items-center flex-wrap gap-1.5">
                        <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold bg-orange-50 text-orange-600 border border-orange-200/80 font-mono">
                            <i class="fa-solid fa-business-time mr-1 text-[10px]"></i>${emp.total_hours} hrs (${emp.total_hours_formatted})
                        </span>
                        ${emp.work_day_status === 'Full Day' ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">Full Day</span>' : (emp.work_day_status === 'Half Day' ? '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30">Half Day</span>' : '<span class="px-1.5 py-0.5 rounded text-[9px] font-bold bg-rose-500/20 text-rose-400 border border-rose-500/30">Short</span>')}
                        ${(emp.overtime_hours && emp.overtime_hours > 0) ? `<span class="text-[10px] text-blue-400 font-mono font-bold">+${emp.overtime_hours}h OT</span>` : ''}
                    </div>
                </td>

                <td class="px-5 py-3.5">${statusBadge}</td>

            </tr>

            `;

        });

        tbody.innerHTML = html;

    } catch (e) {

        console.error("Error loading daily timesheet:", e);

    }

}

// --- MANUAL ATTENDANCE & STAFF FILTER FUNCTIONS ---

let cachedEmployeesList = [];

function filterStaffDirectory() {

    const searchInput = document.getElementById('searchStaffDirectory');

    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

    const cards = document.querySelectorAll('#employeesGrid > div.saas-card, #deletedEmployeesGrid > div.saas-card');

    cards.forEach(card => {

        const text = (card.dataset.search || card.innerText).toLowerCase();

        if (!query || text.includes(query)) {

            card.style.display = '';

        } else {

            card.style.display = 'none';

        }

    });

}

async function openManualPunchModal(preselectEmpId = '', preselectEmpName = '') {

    const modal = document.getElementById('manualPunchModal');

    const selectEl = document.getElementById('manualPunchEmployee');

    const dateEl = document.getElementById('manualPunchDate');

    const timeEl = document.getElementById('manualPunchTime');

    const alertEl = document.getElementById('manualPunchAlert');

    if (!modal) return;

    if (alertEl) {

        alertEl.classList.add('hidden');

        alertEl.innerText = '';

    }

    // Set current PKT date & time

    const now = new Date();

    const year = now.getFullYear();

    const month = String(now.getMonth() + 1).padStart(2, '0');

    const day = String(now.getDate()).padStart(2, '0');

    const hours = String(now.getHours()).padStart(2, '0');

    const minutes = String(now.getMinutes()).padStart(2, '0');

    const seconds = String(now.getSeconds()).padStart(2, '0');

    if (dateEl) dateEl.value = `${year}-${month}-${day}`;

    if (timeEl) timeEl.value = `${hours}:${minutes}:${seconds}`;

    // Populate employees dropdown

    if (selectEl) {

        selectEl.innerHTML = '<option value="">-- Choose Employee --</option>';

        try {

            if (!cachedEmployeesList || cachedEmployeesList.length === 0) {

                const res = await fetch('/api/employees');

                cachedEmployeesList = await res.json();

            }

            cachedEmployeesList.forEach(emp => {

                const opt = document.createElement('option');

                opt.value = emp.employee_id;

                opt.innerText = `${emp.name} (${emp.employee_id}) - ${emp.department || 'General'}`;

                if (preselectEmpId && String(emp.employee_id) === String(preselectEmpId)) {

                    opt.selected = true;

                }

                selectEl.appendChild(opt);

            });

        } catch (e) {

            console.error("Error populating manual punch employees:", e);

        }

    }

    modal.classList.remove('hidden');

}

function closeManualPunchModal() {

    const modal = document.getElementById('manualPunchModal');

    if (modal) modal.classList.add('hidden');

}

async function handleManualPunchSubmit(event) {

    event.preventDefault();

    const empSelect = document.getElementById('manualPunchEmployee');

    const empId = empSelect ? empSelect.value : '';

    const punchTypeRadio = document.querySelector('input[name="manualPunchType"]:checked');

    const punchType = punchTypeRadio ? punchTypeRadio.value : 'IN';

    const dateVal = document.getElementById('manualPunchDate').value;

    const timeVal = document.getElementById('manualPunchTime').value;

    const reasonSelect = document.getElementById('manualPunchReason');

    const reason = reasonSelect ? reasonSelect.value : 'Manual Override';

    const alertEl = document.getElementById('manualPunchAlert');

    const submitBtn = document.getElementById('btnSubmitManualPunch');

    if (!empId) {

        if (alertEl) {

            alertEl.innerText = "Please select a staff member.";

            alertEl.classList.remove('hidden');

        }

        return;

    }

    try {

        if (submitBtn) {

            submitBtn.disabled = true;

            submitBtn.innerHTML = '<i class="fa-solid fa-spinner fa-spin mr-1"></i> Recording...';

        }

        const res = await fetch('/api/attendance/manual', {

            method: 'POST',

            headers: { 'Content-Type': 'application/json' },

            body: JSON.stringify({

                employee_id: empId,

                punch_type: punchType,

                date: dateVal,

                time: timeVal,

                reason: reason

            })

        });

        let data = {};
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            data = await res.json();
        } else {
            const rawText = await res.text();
            data = { detail: rawText || `Server returned error (${res.status})` };
        }
        if (!res.ok) {
            throw new Error(data.detail || data.error || `Server error (${res.status})`);
        }

        showToast(`Manual ${punchType} marked for ${data.employee_name} (${data.shift_status})`, "success");

        closeManualPunchModal();

        // Refresh views

        if (typeof refreshCurrentAttendanceView === 'function') {

            refreshCurrentAttendanceView();

        } else if (typeof loadAttendanceLogs === 'function') {

            loadAttendanceLogs();

        }

        if (typeof loadStats === 'function') {

            loadStats();

        }

    } catch (err) {

        if (alertEl) {

            alertEl.innerText = err.message;

            alertEl.classList.remove('hidden');

        } else {

            showToast(err.message, "error");

        }

    } finally {

        if (submitBtn) {

            submitBtn.disabled = false;

            submitBtn.innerHTML = '<i class="fa-solid fa-check"></i><span>Confirm & Mark Punch</span>';

        }

    }

}

window.filterStaffDirectory = filterStaffDirectory;

window.openManualPunchModal = openManualPunchModal;

window.closeManualPunchModal = closeManualPunchModal;

window.handleManualPunchSubmit = handleManualPunchSubmit;



// --- ENTERPRISE SHIFT TIMINGS & POLICY ENGINE ---

function updateShiftPreviewTimeline() {
    const shiftStart = document.getElementById('cfgShiftStart')?.value || '09:00';
    const shiftEnd = document.getElementById('cfgShiftEnd')?.value || '18:00';
    const graceMins = parseInt(document.getElementById('cfgGraceMins')?.value || '15', 10);
    const halfDayHours = parseFloat(document.getElementById('cfgHalfDayHours')?.value || '4.0');

    try {
        const [sH, sM] = shiftStart.split(':').map(Number);
        const [eH, eM] = shiftEnd.split(':').map(Number);
        let startMins = sH * 60 + sM;
        let endMins = eH * 60 + eM;
        if (endMins < startMins) endMins += 24 * 60;
        const totalMins = endMins - startMins;
        const durH = Math.floor(totalMins / 60);
        const durM = totalMins % 60;
        const durBadge = document.getElementById('shiftTotalDurationBadge');
        if (durBadge) durBadge.innerText = `Total Shift: ${durH}h ${durM}m`;

        const graceEndMins = startMins + graceMins;
        const gH = String(Math.floor(graceEndMins / 60) % 24).padStart(2, '0');
        const gM = String(graceEndMins % 60).padStart(2, '0');
        const onTimeEl = document.getElementById('prevOnTimeWindow');
        if (onTimeEl) onTimeEl.innerText = `${shiftStart} - ${gH}:${gM}`;

        const lateEl = document.getElementById('prevLateWindow');
        if (lateEl) lateEl.innerText = `After ${gH}:${gM}`;

        const halfCutoffMins = startMins + Math.round(halfDayHours * 60);
        const hdH = String(Math.floor(halfCutoffMins / 60) % 24).padStart(2, '0');
        const hdM = String(halfCutoffMins % 60).padStart(2, '0');
        const hdEl = document.getElementById('prevHalfDayCutoff');
        if (hdEl) hdEl.innerText = `After ${hdH}:${hdM}`;

        const closeEl = document.getElementById('prevShiftClose');
        if (closeEl) closeEl.innerText = `${shiftEnd}`;
    } catch (e) {
        console.error("Timeline calc error:", e);
    }
}

async function saveShiftSettings() {
    const shiftName = document.getElementById('cfgShiftName')?.value || 'General Morning Shift';
    const shiftStart = document.getElementById('cfgShiftStart')?.value || '09:00';
    const shiftEnd = document.getElementById('cfgShiftEnd')?.value || '18:00';
    const graceMins = document.getElementById('cfgGraceMins')?.value || '15';
    const shortLeaveMins = document.getElementById('cfgShortLeaveMins')?.value || '30';
    const fullDayHours = document.getElementById('cfgFullDayHours')?.value || '8.0';
    const halfDayHours = document.getElementById('cfgHalfDayHours')?.value || '4.0';
    const entryCam = document.getElementById('cfgEntryCam')?.value || 'cam_1';
    const exitCam = document.getElementById('cfgExitCam')?.value || 'cam_3';
    const punchCooldown = document.getElementById('cfgPunchCooldown')?.value || '5';

    const btnTop = document.getElementById('btnSaveShiftTop');
    const btnBottom = document.getElementById('btnSaveShiftBottom');
    if (btnTop) btnTop.disabled = true;
    if (btnBottom) btnBottom.disabled = true;

    try {
        const res = await fetch('/api/shift', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                shift_name: shiftName,
                shift_start: shiftStart,
                shift_end: shiftEnd,
                grace_minutes: graceMins,
                short_leave_minutes: shortLeaveMins,
                full_day_hours: fullDayHours,
                half_day_hours: halfDayHours,
                entry_camera_id: entryCam,
                exit_camera_id: exitCam,
                punch_cooldown_minutes: punchCooldown,
                break_enabled: document.getElementById('cfgBreakEnabled')?.checked ?? true,
                break_start: document.getElementById('cfgBreakStart')?.value || '13:00',
                break_end: document.getElementById('cfgBreakEnd')?.value || '14:00',
                break_auto_deduct: document.getElementById('cfgBreakAutoDeduct')?.checked ?? true
            })
        });

        if (res.ok) {
            showToast("Shift schedule & attendance policy saved successfully! System is now operating on this shift.", 'success');
            const shiftBadge = document.getElementById('attLedgerShiftInfo');
            if (shiftBadge) shiftBadge.innerText = `${shiftStart} - ${shiftEnd} (${graceMins}m Grace)`;
            const activeBadge = document.getElementById('cfgShiftActiveBadge');
            if (activeBadge) activeBadge.innerText = shiftName;
            updateShiftPreviewTimeline();
        } else {
            showToast("Failed to save shift settings", 'error');
        }
    } catch (e) {
        showToast("Error updating shift parameters", 'error');
    } finally {
        if (btnTop) btnTop.disabled = false;
        if (btnBottom) btnBottom.disabled = false;
    }
}

async function openQuickShiftModal() {
    const modal = document.getElementById('quickShiftModal');
    if (!modal) return;
    try {
        const res = await fetch('/api/shift');
        const shift = await res.json();
        document.getElementById('qsShiftName').value = shift.shift_name || 'General Morning Shift';
        document.getElementById('qsShiftStart').value = shift.shift_start || '09:00';
        document.getElementById('qsShiftEnd').value = shift.shift_end || '18:00';
        document.getElementById('qsGraceMins').value = shift.grace_minutes ?? 15;
        document.getElementById('qsShortLeaveMins').value = shift.short_leave_minutes ?? 30;
        document.getElementById('qsFullDayHours').value = shift.full_day_hours ?? 8.0;
        document.getElementById('qsHalfDayHours').value = shift.half_day_hours ?? 4.0;
        calcQuickShiftDuration();
    } catch (e) {
        console.error("Error opening quick shift:", e);
    }
    modal.classList.remove('hidden');
}

function closeQuickShiftModal() {
    const modal = document.getElementById('quickShiftModal');
    if (modal) modal.classList.add('hidden');
}

function calcQuickShiftDuration() {
    const s = document.getElementById('qsShiftStart')?.value || '09:00';
    const e = document.getElementById('qsShiftEnd')?.value || '18:00';
    try {
        const [sH, sM] = s.split(':').map(Number);
        const [eH, eM] = e.split(':').map(Number);
        let startMins = sH * 60 + sM;
        let endMins = eH * 60 + eM;
        if (endMins < startMins) endMins += 24 * 60;
        const totalMins = endMins - startMins;
        const h = Math.floor(totalMins / 60);
        const m = totalMins % 60;
        const textEl = document.getElementById('qsDurationText');
        if (textEl) textEl.innerText = `${h} Hours ${m} Minutes`;
    } catch (err) {}
}

async function saveQuickShiftModal(event) {
    event.preventDefault();
    const shiftName = document.getElementById('qsShiftName').value;
    const shiftStart = document.getElementById('qsShiftStart').value;
    const shiftEnd = document.getElementById('qsShiftEnd').value;
    const graceMins = document.getElementById('qsGraceMins').value;
    const shortLeaveMins = document.getElementById('qsShortLeaveMins').value;
    const fullDayHours = document.getElementById('qsFullDayHours').value;
    const halfDayHours = document.getElementById('qsHalfDayHours').value;

    const btn = document.getElementById('btnSaveQuickShift');
    if (btn) btn.disabled = true;

    try {
        const res = await fetch('/api/shift', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                shift_name: shiftName,
                shift_start: shiftStart,
                shift_end: shiftEnd,
                grace_minutes: graceMins,
                short_leave_minutes: shortLeaveMins,
                full_day_hours: fullDayHours,
                half_day_hours: halfDayHours
            })
        });

        if (res.ok) {
            showToast("Shift schedule applied successfully! Attendance will follow this new policy.", 'success');
            closeQuickShiftModal();
            const shiftBadge = document.getElementById('attLedgerShiftInfo');
            if (shiftBadge) shiftBadge.innerText = `${shiftStart} - ${shiftEnd} (${graceMins}m Grace)`;
            if (typeof refreshCurrentAttendanceView === 'function') {
                refreshCurrentAttendanceView();
            }
            if (document.getElementById('cfgShiftStart')) {
                document.getElementById('cfgShiftStart').value = shiftStart;
                document.getElementById('cfgShiftEnd').value = shiftEnd;
                document.getElementById('cfgGraceMins').value = graceMins;
                document.getElementById('cfgShortLeaveMins').value = shortLeaveMins;
                document.getElementById('cfgFullDayHours').value = fullDayHours;
                document.getElementById('cfgHalfDayHours').value = halfDayHours;
                updateShiftPreviewTimeline();
            }
        } else {
            showToast("Failed to apply shift configuration", 'error');
        }
    } catch (e) {
        showToast("Error saving shift configuration", 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}


// --- MULTI-SHIFT FLEET CONTROLLER (2-SHIFT & 3-SHIFT OPERATIONS) ---

let loadedShifts = [];

async function loadShiftsFleet() {
    try {
        const res = await fetch('/api/shifts');
        const shifts = await res.json();
        loadedShifts = shifts;

        renderShiftsFleet(shifts);
        populateShiftFilterDropdown(shifts);
    } catch (e) {
        console.error("Error loading shifts fleet:", e);
    }
}

function populateShiftFilterDropdown(shifts) {
    const sel = document.getElementById('filterShift');
    if (!sel) return;
    const currentVal = sel.value;
    let html = '<option value="">All Shifts (24/7 Roster)</option>';
    shifts.forEach(s => {
        if (s.is_enabled) {
            html += `<option value="${s.id}">${s.name} (${s.start_time} - ${s.end_time})</option>`;
        }
    });
    sel.innerHTML = html;
    if (currentVal) sel.value = currentVal;
}

function renderShiftsFleet(shifts) {
    const container = document.getElementById('shiftsFleetContainer');
    if (!container) return;

    let activeCount = 0;
    let html = '';

    shifts.forEach(s => {
        if (s.is_enabled) activeCount++;
        const isNight = s.is_night_shift === 1;
        const color = s.color_code || 'orange';

        const colorClasses = {
            emerald: { border: 'border-emerald-300 hover:border-emerald-500', dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
            amber: { border: 'border-amber-300 hover:border-amber-500', dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-700 border border-amber-200' },
            indigo: { border: 'border-indigo-300 hover:border-indigo-500', dot: 'bg-indigo-500', badge: 'bg-indigo-50 text-indigo-700 border border-indigo-200' },
            orange: { border: 'border-orange-300 hover:border-orange-500', dot: 'bg-orange-500', badge: 'bg-orange-50 text-orange-700 border border-orange-200' },
            rose: { border: 'border-rose-300 hover:border-rose-500', dot: 'bg-rose-500', badge: 'bg-rose-50 text-rose-700 border border-rose-200' }
        }[color] || { border: 'border-orange-300 hover:border-orange-500', dot: 'bg-orange-500', badge: 'bg-orange-50 text-orange-700 border border-orange-200' };

        html += `
        <div class="rounded-2xl border-2 ${s.is_enabled ? `${colorClasses.border} bg-white shadow-sm` : 'border-slate-200 bg-slate-50/80 opacity-70'} p-4 transition-all hover:shadow-md flex flex-col justify-between space-y-3.5">
            <div>
                <div class="flex items-start justify-between gap-2 mb-2.5">
                    <div class="flex items-center space-x-2">
                        <span class="w-2.5 h-2.5 rounded-full ${s.is_enabled ? (isNight ? 'bg-indigo-500' : colorClasses.dot) : 'bg-slate-400'}"></span>
                        <h5 class="font-extrabold text-sm text-slate-900 leading-tight">${s.name}</h5>
                    </div>
                    <label class="relative inline-flex items-center cursor-pointer shrink-0">
                        <input type="checkbox" onchange="toggleShiftActive('${s.id}', this.checked)" ${s.is_enabled ? 'checked' : ''} class="sr-only peer">
                        <div class="w-9 h-5 bg-slate-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:shadow-sm after:transition-all peer-checked:bg-orange-600"></div>
                    </label>
                </div>

                <div class="flex flex-wrap items-center gap-1.5 mb-3.5">
                    <span class="px-2.5 py-1 rounded-lg text-xs font-mono font-bold ${colorClasses.badge}">
                        <i class="fa-regular fa-clock mr-1"></i>${s.start_time} - ${s.end_time}
                    </span>
                    ${isNight ? `
                        <span class="px-2 py-1 rounded-lg text-[10px] font-mono font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 flex items-center space-x-1">
                            <i class="fa-solid fa-moon text-[9px]"></i>
                            <span>Cross-Midnight</span>
                        </span>
                    ` : ''}
                </div>

                <div class="space-y-1.5 text-xs bg-slate-50 rounded-xl p-2.5 border border-slate-100">
                    <div class="flex justify-between">
                        <span class="text-slate-500 font-medium">Grace Buffer:</span>
                        <span class="text-slate-900 font-mono font-bold">${s.grace_minutes} mins</span>
                    </div>
                    <div class="flex justify-between">
                        <span class="text-slate-500 font-medium">Expected Shift:</span>
                        <span class="text-slate-900 font-mono font-bold">${s.full_day_hours} hrs (Half: ${s.half_day_hours}h)</span>
                    </div>
                    <div class="flex justify-between">
                        <span class="text-slate-500 font-medium">Short Leave Trigger:</span>
                        <span class="text-slate-900 font-mono font-bold">${s.short_leave_minutes} mins</span>
                    </div>
                </div>
            </div>

            <div class="pt-2.5 border-t border-slate-100 flex items-center justify-between">
                <span class="text-[11px] font-mono ${s.is_enabled ? 'text-emerald-600' : 'text-slate-400'} font-bold">
                    ${s.is_enabled ? '● Active in Roster' : '○ Disabled'}
                </span>
                <div class="flex items-center space-x-1.5">
                    <button type="button" onclick="editShiftById('${s.id}')" class="px-2.5 py-1.5 text-xs text-slate-600 hover:text-orange-600 rounded-lg bg-slate-100 hover:bg-orange-50 border border-slate-200 hover:border-orange-200 transition font-medium" title="Edit Shift">
                        <i class="fa-solid fa-pen-to-square"></i>
                    </button>
                    ${s.id.startsWith('shift_') && !['shift_morning', 'shift_evening', 'shift_night', 'shift_general'].includes(s.id) ? `
                        <button type="button" onclick="deleteShiftConfig('${s.id}')" class="px-2.5 py-1.5 text-xs text-rose-600 hover:text-rose-700 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 transition font-medium" title="Delete Shift">
                            <i class="fa-regular fa-trash-can"></i>
                        </button>
                    ` : ''}
                </div>
            </div>
        </div>
        `;
    });

    container.innerHTML = html;

    const countText = document.getElementById('shiftsActiveCountText');
    if (countText) {
        countText.innerText = `${activeCount} Shifts Active (24/7 Operations)`;
    }

    syncPresetCardsState(shifts);
}

function syncPresetCardsState(shifts) {
    const enabledIds = new Set((shifts || []).filter(s => s.is_enabled).map(s => s.id));
    const is1Shift = enabledIds.has('shift_general') && !enabledIds.has('shift_morning') && !enabledIds.has('shift_evening') && !enabledIds.has('shift_night');
    const is2Shift = enabledIds.has('shift_morning') && enabledIds.has('shift_evening') && !enabledIds.has('shift_night');
    const is3Shift = enabledIds.has('shift_morning') && enabledIds.has('shift_evening') && enabledIds.has('shift_night');

    const states = {
        '1shift': { active: is1Shift, border: 'border-orange-500 ring-2 ring-orange-500/15', badge: 'text-orange-600' },
        '2shift': { active: is2Shift, border: 'border-emerald-500 ring-2 ring-emerald-500/15', badge: 'text-emerald-600' },
        '3shift': { active: is3Shift, border: 'border-indigo-500 ring-2 ring-indigo-500/15', badge: 'text-indigo-600' }
    };

    Object.entries(states).forEach(([key, cfg]) => {
        const card = document.getElementById(`presetCard-${key}`);
        const toggle = document.getElementById(`presetToggle-${key}`);
        const badge = document.getElementById(`presetBadge-${key}`);
        if (toggle) toggle.checked = cfg.active;
        if (badge) {
            badge.innerText = cfg.active ? '● ON (Active)' : '○ OFF';
            badge.className = `text-[10px] font-mono font-bold ${cfg.active ? cfg.badge : 'text-slate-400'}`;
        }
        if (card) {
            card.className = `p-3.5 rounded-xl border-2 bg-white hover:shadow-md transition-all flex flex-col justify-between gap-3 ${cfg.active ? cfg.border : 'border-slate-200'}`;
        }
    });
}

async function toggleShiftPreset(preset, isEnabled) {
    if (isEnabled) {
        await applyShiftPreset(preset);
        return;
    }
    // Turn OFF the shifts belonging to this preset
    try {
        const res = await fetch('/api/shifts');
        const shifts = await res.json();
        const targetIds = preset === '1shift'
            ? ['shift_general']
            : (preset === '2shift' ? ['shift_morning', 'shift_evening'] : ['shift_morning', 'shift_evening', 'shift_night']);

        for (const s of shifts) {
            if (targetIds.includes(s.id) && s.is_enabled) {
                await fetch(`/api/shifts/${s.id}/toggle`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ is_enabled: false })
                });
            }
        }
        showToast('Operating mode turned OFF.', 'info');
        loadShiftsFleet();
    } catch (e) {
        showToast('Error updating operating mode.', 'error');
    }
}

async function editShiftPreset(preset) {
    let shifts = (typeof allShiftsCache !== 'undefined' && Array.isArray(allShiftsCache) && allShiftsCache.length) ? allShiftsCache : [];
    if (!shifts.length) {
        try {
            const res = await fetch('/api/shifts');
            shifts = await res.json();
        } catch (e) {}
    }
    const targetOrder = preset === '1shift'
        ? ['shift_general']
        : (preset === '2shift' ? ['shift_morning', 'shift_evening'] : ['shift_night', 'shift_morning', 'shift_evening']);

    let found = shifts.find(s => targetOrder.includes(s.id)) || shifts[0];
    if (found && typeof editShiftById === 'function') {
        editShiftById(found.id);
    } else if (typeof openShiftEditModal === 'function') {
        openShiftEditModal();
    }
}

async function toggleShiftActive(shiftId, isEnabled) {
    try {
        const res = await fetch(`/api/shifts/${shiftId}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ is_enabled: isEnabled })
        });
        if (res.ok) {
            showToast(`Shift status updated!`, 'info');
            loadShiftsFleet();
        }
    } catch (e) {
        showToast("Error toggling shift", 'error');
    }
}

async function applyShiftPreset(preset) {
    try {
        // Fetch current shifts
        const res = await fetch('/api/shifts');
        const shifts = await res.json();

        for (const s of shifts) {
            let enable = false;
            if (preset === '1shift') {
                enable = (s.id === 'shift_general');
            } else if (preset === '2shift') {
                enable = (s.id === 'shift_morning' || s.id === 'shift_evening');
            } else if (preset === '3shift') {
                enable = (s.id === 'shift_morning' || s.id === 'shift_evening' || s.id === 'shift_night');
            }

            await fetch(`/api/shifts/${s.id}/toggle`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ is_enabled: enable })
            });
        }

        const presetTitles = {
            '1shift': '1-Shift Standard Office Mode (09:00 - 18:00)',
            '2shift': '2-Shift Plant Operations (Morning + Evening)',
            '3shift': '3-Shift 24/7 Continuous Operations (Morning + Evening + Night 🌙)'
        };

        showToast(`${presetTitles[preset] || 'Preset'} activated successfully!`, 'success');
        loadShiftsFleet();
    } catch (e) {
        showToast("Error applying shift preset", 'error');
    }
}

function openShiftEditModal(shiftId = null) {
    const modal = document.getElementById('shiftEditModal');
    if (!modal) return;

    document.getElementById('modalShiftId').value = '';
    document.getElementById('modalShiftName').value = '';
    document.getElementById('modalShiftStart').value = '08:00';
    document.getElementById('modalShiftEnd').value = '16:00';
    document.getElementById('modalGraceMins').value = '15';
    document.getElementById('modalShortLeaveMins').value = '30';
    document.getElementById('modalFullDayHours').value = '8.0';
    document.getElementById('modalHalfDayHours').value = '4.0';
    document.getElementById('modalColorCode').value = 'orange';
    document.getElementById('modalIsEnabled').checked = true;
    document.getElementById('shiftModalTitle').innerText = 'Add New Plant Shift';

    calcModalShiftDuration();
    modal.classList.remove('hidden');
}

function editShiftById(shiftId) {
    const s = loadedShifts.find(x => x.id === shiftId);
    if (!s) return;

    document.getElementById('modalShiftId').value = s.id;
    document.getElementById('modalShiftName').value = s.name;
    document.getElementById('modalShiftStart').value = s.start_time;
    document.getElementById('modalShiftEnd').value = s.end_time;
    document.getElementById('modalGraceMins').value = s.grace_minutes;
    document.getElementById('modalShortLeaveMins').value = s.short_leave_minutes;
    document.getElementById('modalFullDayHours').value = s.full_day_hours;
    document.getElementById('modalHalfDayHours').value = s.half_day_hours;
    document.getElementById('modalColorCode').value = s.color_code || 'orange';
    document.getElementById('modalIsEnabled').checked = s.is_enabled === 1;
    document.getElementById('shiftModalTitle').innerText = `Edit: ${s.name}`;

    calcModalShiftDuration();
    const modal = document.getElementById('shiftEditModal');
    if (modal) modal.classList.remove('hidden');
}

function closeShiftEditModal() {
    const modal = document.getElementById('shiftEditModal');
    if (modal) modal.classList.add('hidden');
}

function calcModalShiftDuration() {
    const s = document.getElementById('modalShiftStart')?.value || '08:00';
    const e = document.getElementById('modalShiftEnd')?.value || '16:00';
    const badge = document.getElementById('modalNightBadge');

    try {
        const [sH, sM] = s.split(':').map(Number);
        const [eH, eM] = e.split(':').map(Number);
        let startMins = sH * 60 + sM;
        let endMins = eH * 60 + eM;
        let isNight = false;

        if (endMins < startMins) {
            endMins += 24 * 60;
            isNight = true;
        }

        if (badge) {
            if (isNight) badge.classList.remove('hidden');
            else badge.classList.add('hidden');
        }

        const totalMins = endMins - startMins;
        const h = Math.floor(totalMins / 60);
        const m = totalMins % 60;
        const durText = document.getElementById('modalDurationText');
        if (durText) durText.innerText = `${h} Hours ${m} Minutes ${isNight ? '(Cross-Midnight)' : ''}`;
    } catch (err) {}
}

async function saveShiftEditModal(event) {
    event.preventDefault();
    const sid = document.getElementById('modalShiftId').value;
    const name = document.getElementById('modalShiftName').value;
    const startTime = document.getElementById('modalShiftStart').value;
    const endTime = document.getElementById('modalShiftEnd').value;
    const graceMins = document.getElementById('modalGraceMins').value;
    const shortLeaveMins = document.getElementById('modalShortLeaveMins').value;
    const fullDayHours = document.getElementById('modalFullDayHours').value;
    const halfDayHours = document.getElementById('modalHalfDayHours').value;
    const colorCode = document.getElementById('modalColorCode').value;
    const isEnabled = document.getElementById('modalIsEnabled').checked ? 1 : 0;

    const btn = document.getElementById('btnSaveShiftModal');
    if (btn) btn.disabled = true;

    try {
        const res = await fetch('/api/shifts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: sid || undefined,
                name: name,
                start_time: startTime,
                end_time: endTime,
                grace_minutes: graceMins,
                short_leave_minutes: shortLeaveMins,
                full_day_hours: fullDayHours,
                half_day_hours: halfDayHours,
                color_code: colorCode,
                is_enabled: isEnabled
            })
        });

        if (res.ok) {
            showToast("Plant shift configuration saved successfully!", 'success');
            closeShiftEditModal();
            loadShiftsFleet();
        } else {
            showToast("Failed to save shift", 'error');
        }
    } catch (e) {
        showToast("Error saving shift", 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function deleteShiftConfig(shiftId) {
    if (!confirm("Are you sure you want to delete this custom shift?")) return;
    try {
        const res = await fetch(`/api/shifts/${shiftId}`, { method: 'DELETE' });
        if (res.ok) {
            showToast("Shift deleted", 'info');
            loadShiftsFleet();
        }
    } catch (e) {
        showToast("Error deleting shift", 'error');
    }
}


// ====================================================================
// Super Admin Multi-Tenant Companies Fleet Management
// ====================================================================

let loadedCompanies = [];

async function loadCompaniesFleet() {
    try {
        const res = await fetch('/api/super/companies');
        if (!res.ok) {
            console.warn("Could not load companies (insufficient privileges or error)");
            return;
        }
        const data = await res.json();
        loadedCompanies = data.companies || [];

        const totalPill = document.getElementById('superCompanyTotalPill');
        if (totalPill) totalPill.innerText = `${loadedCompanies.length} ${loadedCompanies.length === 1 ? 'Company' : 'Companies'} Active`;

        const countBadge = document.getElementById('superCompaniesCountBadge');
        if (countBadge) countBadge.innerText = loadedCompanies.length;

        const mTotalComps = document.getElementById('metricTotalCompanies');
        if (mTotalComps) mTotalComps.innerText = loadedCompanies.length;

        const totalCams = loadedCompanies.reduce((acc, c) => acc + (c.camera_count || 0), 0);
        const mTotalCams = document.getElementById('metricTotalAllocatedCameras');
        if (mTotalCams) mTotalCams.innerText = totalCams;

        const totalEmps = loadedCompanies.reduce((acc, c) => acc + (c.employee_count || 0), 0);
        const mTotalEmps = document.getElementById('metricTotalTenantsEmployees');
        if (mTotalEmps) mTotalEmps.innerText = totalEmps;

        const grid = document.getElementById('companiesFleetGrid');
        if (!grid) return;

        if (loadedCompanies.length === 0) {
            grid.innerHTML = `
                <div class="col-span-full text-center py-12 saas-card">
                    <i class="fa-solid fa-building-circle-xmark text-3xl mb-3 text-slate-400"></i>
                    <h4 class="text-sm font-semibold text-slate-800 dark:text-slate-200">No client companies onboarded yet</h4>
                    <p class="text-xs text-slate-500 mb-4">Onboard your first enterprise client company to allocate camera and staff quotas.</p>
                    <button type="button" onclick="openNewCompanyModal()" class="bg-orange-600 hover:bg-orange-500 text-white text-xs px-4 py-2 rounded-xl font-semibold shadow transition">
                        Onboard First Company
                    </button>
                </div>
            `;
            return;
        }

        let html = '';
        loadedCompanies.forEach(comp => {
            const isDefault = comp.id === 'default-company';
            const isActive = comp.status === 'active';
            const camUsage = comp.camera_count || 0;
            const camMax = comp.max_cameras || 4;
            const empUsage = comp.employee_count || 0;
            const empMax = comp.max_employees || 100;
            const camPct = Math.min(100, Math.round((camUsage / camMax) * 100));
            const empPct = Math.min(100, Math.round((empUsage / empMax) * 100));

            html += `
            <div class="saas-card p-5 flex flex-col justify-between relative group hover:border-orange-400/60 transition-all duration-200">
                <div>
                    <div class="flex items-start justify-between gap-2 mb-3">
                        <div class="flex items-center space-x-3">
                            <div class="w-10 h-10 rounded-xl bg-gradient-to-tr from-orange-600 to-amber-500 flex items-center justify-center text-white text-base shadow-sm font-bold">
                                ${(comp.name || 'C').charAt(0).toUpperCase()}
                            </div>
                            <div>
                                <h4 class="font-bold text-sm text-slate-900 dark:text-white leading-tight flex items-center space-x-1.5">
                                    <span>${comp.name}</span>
                                    ${isDefault ? `
                                        <span class="text-[9px] px-1.5 py-0.5 rounded bg-orange-100 text-orange-700 font-mono font-bold">PRIMARY</span>
                                    ` : ''}
                                </h4>
                                <div class="text-[11px] text-slate-400 font-mono mt-0.5">
                                    Slug: <span class="text-slate-600 dark:text-slate-300">${comp.slug}</span>
                                </div>
                            </div>
                        </div>

                        <span class="inline-flex items-center text-[10px] font-semibold px-2 py-0.5 rounded-full ${isActive ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'}">
                            <span class="w-1.5 h-1.5 rounded-full mr-1.5 ${isActive ? 'bg-emerald-500' : 'bg-rose-500'}"></span>
                            ${isActive ? 'Active' : 'Suspended'}
                        </span>
                    </div>

                    <div class="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200/80 dark:border-slate-800 space-y-1.5 mb-4">
                        <div class="flex items-center justify-between text-xs">
                            <span class="text-slate-500 font-medium">Plan</span>
                            <span class="font-bold text-orange-600 font-mono text-[11px]">${comp.plan || 'Enterprise Pro'}</span>
                        </div>
                        <div class="flex items-center justify-between text-xs">
                            <span class="text-slate-500 font-medium">License Key</span>
                            <span class="font-mono text-[11px] text-slate-700 dark:text-slate-300 font-semibold truncate max-w-[170px]" title="${comp.license_key}">
                                ${comp.license_key || 'N/A'}
                            </span>
                        </div>
                        ${comp.contact_email ? `
                            <div class="flex items-center justify-between text-xs pt-1 border-t border-slate-100 dark:border-slate-800">
                                <span class="text-slate-500 font-medium">Contact</span>
                                <span class="text-slate-600 dark:text-slate-400 truncate max-w-[170px] text-[11px]">${comp.contact_email}</span>
                            </div>
                        ` : ''}
                    </div>

                    <div class="space-y-3 mb-4">
                        <div>
                            <div class="flex items-center justify-between text-[11px] mb-1">
                                <span class="text-slate-500 flex items-center">
                                    <i class="fa-solid fa-video text-orange-500 mr-1 text-[10px]"></i> Cameras Quota
                                </span>
                                <span class="font-mono font-bold text-slate-700 dark:text-slate-200">${camUsage} / ${camMax}</span>
                            </div>
                            <div class="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div class="h-full bg-orange-500 rounded-full" style="width: ${camPct}%"></div>
                            </div>
                        </div>

                        <div>
                            <div class="flex items-center justify-between text-[11px] mb-1">
                                <span class="text-slate-500 flex items-center">
                                    <i class="fa-solid fa-users text-emerald-500 mr-1 text-[10px]"></i> Staff Capacity
                                </span>
                                <span class="font-mono font-bold text-slate-700 dark:text-slate-200">${empUsage} / ${empMax}</span>
                            </div>
                            <div class="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div class="h-full bg-emerald-500 rounded-full" style="width: ${empPct}%"></div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Launch Workspace Action Button -->
                <button type="button" onclick="launchCompanyWorkspace('${comp.id}')" class="w-full mt-3 py-2 px-3 rounded-xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 hover:from-orange-500 hover:to-amber-400 text-white text-xs font-bold transition shadow-sm shadow-orange-500/20 flex items-center justify-center space-x-1.5">
                    <i class="fa-solid fa-arrow-up-right-from-square text-[11px]"></i>
                    <span>Launch Company Dashboard</span>
                </button>

                <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                    <div class="text-[10px] text-slate-400">
                        ${comp.shift_count || 1} Shifts Active
                    </div>
                    <div class="flex items-center space-x-1.5">
                        ${!isDefault ? `
                            <button type="button" onclick="toggleCompanyStatus('${comp.id}', '${comp.status}')" class="p-1.5 px-2 rounded-lg text-xs font-semibold ${isActive ? 'bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200' : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'} transition" title="${isActive ? 'Suspend Company' : 'Activate Company'}">
                                <i class="fa-solid ${isActive ? 'fa-pause' : 'fa-play'} text-[10px]"></i>
                            </button>
                            <button type="button" onclick="deleteCompanyTenant('${comp.id}', '${(comp.name || '').replace(/'/g, "\'")}')" class="p-1.5 px-2 rounded-lg text-xs font-semibold bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 transition" title="Delete Company Workspace">
                                <i class="fa-regular fa-trash-can text-[10px]"></i>
                            </button>
                        ` : `
                            <span class="text-[10px] font-mono text-slate-400 px-2 py-1 rounded bg-slate-100 dark:bg-slate-800">Primary Core</span>
                        `}
                    </div>
                </div>
            </div>
            `;
        });

        grid.innerHTML = html;
    } catch (e) {
        console.error("Error loading companies fleet:", e);
    }
}

function openNewCompanyModal() {
    const modal = document.getElementById('newCompanyModal');
    const alertEl = document.getElementById('newCompanyAlert');
    if (alertEl) alertEl.classList.add('hidden');
    if (modal) modal.classList.remove('hidden');
}

function closeNewCompanyModal() {
    const modal = document.getElementById('newCompanyModal');
    if (modal) modal.classList.add('hidden');
}

async function handleCreateCompanySubmit(event) {
    event.preventDefault();
    const name = document.getElementById('newCompanyName')?.value || '';
    const slug = document.getElementById('newCompanySlug')?.value || '';
    const plan = document.getElementById('newCompanyPlan')?.value || 'Enterprise Pro';
    const maxCams = parseInt(document.getElementById('newCompanyMaxCameras')?.value || 4);
    const maxEmps = parseInt(document.getElementById('newCompanyMaxEmployees')?.value || 100);
    const email = document.getElementById('newCompanyEmail')?.value || '';
    const phone = document.getElementById('newCompanyPhone')?.value || '';
    const adminUser = document.getElementById('newCompanyAdminUsername')?.value || '';
    const adminPass = document.getElementById('newCompanyAdminPassword')?.value || '';
    const alertEl = document.getElementById('newCompanyAlert');
    const btn = document.getElementById('btnSubmitNewCompany');

    if (!name || !slug) {
        if (alertEl) {
            alertEl.innerText = "Please provide both Company Name and Slug Code.";
            alertEl.classList.remove('hidden');
        }
        return;
    }

    if (btn) btn.disabled = true;

    try {
        const res = await fetch('/api/super/companies', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: name,
                slug: slug,
                plan: plan,
                max_cameras: maxCams,
                max_employees: maxEmps,
                contact_email: email,
                contact_phone: phone,
                admin_username: adminUser,
                admin_password: adminPass
            })
        });

        let data = {};
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            data = await res.json();
        } else {
            const rawText = await res.text();
            data = { detail: rawText || `Server returned error (${res.status})` };
        }

        if (res.ok && data.success) {
            showToast(`Company '${name}' onboarded successfully! Admin: ${adminUser}`, 'success');
            closeNewCompanyModal();
            loadCompaniesFleet();
        } else {
            const errMsg = data.detail || data.message || "Failed to onboard company.";
            if (alertEl) {
                alertEl.innerText = errMsg;
                alertEl.classList.remove('hidden');
            } else {
                showToast(errMsg, 'error');
            }
        }
    } catch (err) {
        if (alertEl) {
            alertEl.innerText = err.message || "Network error";
            alertEl.classList.remove('hidden');
        }
    } finally {
        if (btn) btn.disabled = false;
    }
}

async function toggleCompanyStatus(companyId, currentStatus) {
    const nextStatus = currentStatus === 'active' ? 'suspended' : 'active';
    try {
        const res = await fetch(`/api/super/companies/${companyId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextStatus })
        });
        if (res.ok) {
            showToast(`Company status updated to ${nextStatus}`, 'info');
            loadCompaniesFleet();
        }
    } catch (e) {
        showToast("Error updating company status", 'error');
    }
}

async function deleteCompanyTenant(companyId, companyName) {
    if (!confirm(`Are you sure you want to delete company '${companyName}' and its isolated records?`)) return;
    try {
        const res = await fetch(`/api/super/companies/${companyId}`, { method: 'DELETE' });
        if (res.ok) {
            showToast(`Company '${companyName}' removed`, 'info');
            loadCompaniesFleet();
        } else {
            const data = await res.json();
            showToast(data.detail || "Failed to delete company", 'error');
        }
    } catch (e) {
        showToast("Error deleting company", 'error');
    }
}


function launchCompanyWorkspace(companyId) {
    const comp = loadedCompanies.find(c => c.id === companyId) || { id: companyId, name: "Company Workspace" };
    const companyName = comp.name;
    superAdminActiveTenantId = companyId;
    superAdminActiveTenantName = companyName;

    // Show company operational sidebar so Super Admin can browse this company's attendance
    const superNav = document.getElementById('superAdminSidebarNav');
    const companyNav = document.getElementById('companySidebarNav');
    const enrollBtn = document.getElementById('headerEnrollStaffBtn');
    if (superNav) superNav.classList.add('hidden');
    if (companyNav) companyNav.classList.remove('hidden');
    if (enrollBtn) enrollBtn.classList.remove('hidden');

    let banner = document.getElementById('superAdminWorkspaceBanner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'superAdminWorkspaceBanner';
        banner.className = 'mb-5 p-3.5 px-4 rounded-xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 text-white text-xs font-semibold flex items-center justify-between shadow-md shadow-orange-500/20';
        const mainEl = document.getElementById('mainContent') || document.querySelector('main');
        if (mainEl) mainEl.prepend(banner);
    }
    banner.innerHTML = `
        <div class="flex items-center space-x-2.5">
            <span class="w-2.5 h-2.5 rounded-full bg-white animate-pulse"></span>
            <span>Super Admin Context: Viewing <strong>${companyName}</strong> Attendance & Surveillance Dashboard</span>
        </div>
        <button type="button" onclick="exitCompanyWorkspace()" class="px-3.5 py-1.5 rounded-lg bg-black/25 hover:bg-black/40 text-white font-bold transition text-xs flex items-center space-x-1.5 shadow-sm">
            <i class="fa-solid fa-arrow-left text-[10px]"></i>
            <span>Return to Super Admin Console</span>
        </button>
    `;
    banner.classList.remove('hidden');
    banner.style.display = 'flex';

    switchTab('dashboard');
    showToast(`Entered '${companyName}' dashboard workspace`, 'info');
}

function exitCompanyWorkspace() {
    superAdminActiveTenantId = null;
    superAdminActiveTenantName = null;
    const banner = document.getElementById('superAdminWorkspaceBanner');
    if (banner) {
        banner.classList.add('hidden');
        banner.style.display = 'none';
    }

    // Restore Super Admin navigation and hide company operational links
    const superNav = document.getElementById('superAdminSidebarNav');
    const companyNav = document.getElementById('companySidebarNav');
    const enrollBtn = document.getElementById('headerEnrollStaffBtn');
    if (superNav) superNav.classList.remove('hidden');
    if (companyNav) companyNav.classList.add('hidden');
    if (enrollBtn) enrollBtn.classList.add('hidden');

    switchTab('companies');
    showToast("Returned to Super Admin Platform Console", 'info');
}

function setupCompanyModalListeners() {
    const slugInput = document.getElementById('newCompanySlug');
    const adminUserInput = document.getElementById('newCompanyAdminUsername');
    if (slugInput && adminUserInput) {
        slugInput.addEventListener('input', function() {
            const clean = slugInput.value.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
            if (clean && (!adminUserInput.value || adminUserInput.dataset.autoFilled === 'true')) {
                adminUserInput.value = `${clean}_admin`;
                adminUserInput.dataset.autoFilled = 'true';
            }
        });
        adminUserInput.addEventListener('input', function() {
            adminUserInput.dataset.autoFilled = 'false';
        });
    }
}

document.addEventListener('DOMContentLoaded', setupCompanyModalListeners);

// ==============================================================
// PUBLIC SUBSCRIPTION ONBOARDING & SUPER ADMIN APPROVAL ENGINE
// ==============================================================

function openPublicPlansModal() {
    const modal = document.getElementById('publicPlansModal');
    if (!modal) return;
    const formCard = document.getElementById('subscriptionOrderFormCard');
    const successCard = document.getElementById('subSuccessCard');
    const alertBox = document.getElementById('subOrderAlert');
    if (alertBox) alertBox.classList.add('hidden');
    if (successCard) successCard.classList.add('hidden');
    if (formCard) formCard.classList.remove('hidden');
    
    // Select default Pro plan
    selectSubscriptionPlan('pro', 'Business Pro Plan', 2, 200);
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
}

function closePublicPlansModal() {
    const modal = document.getElementById('publicPlansModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }
}

function selectSubscriptionPlan(planId, planName, maxCams, maxEmps) {
    const hiddenId = document.getElementById('subSelectedPlanId');
    const hiddenName = document.getElementById('subSelectedPlanName');
    const hiddenCams = document.getElementById('subMaxCameras');
    const hiddenEmps = document.getElementById('subMaxEmployees');
    const label = document.getElementById('selectedPlanLabel');
    const detail = document.getElementById('selectedPlanDetail');

    if (hiddenId) hiddenId.value = planId;
    if (hiddenName) hiddenName.value = planName;
    if (hiddenCams) hiddenCams.value = maxCams;
    if (hiddenEmps) hiddenEmps.value = maxEmps;
    if (label) {
        if (planId === 'starter') {
            label.innerText = `Starter Plan ($29/mo • 1 Camera Check-In, 50 Staff)`;
        } else if (planId === 'enterprise') {
            label.innerText = `Enterprise Tier ($199/mo • 4 Cameras Multi-Gate, 500+ Staff)`;
        } else {
            label.innerText = `Business Pro Plan ($79/mo • 2 Cameras In/Out, 200 Staff)`;
        }
    }
    if (detail) {
        if (planId === 'starter') {
            detail.innerText = '1 Dedicated Check-In Camera (Attendance Check-In Only), Auto Shift Matching, Daily Ledger';
        } else if (planId === 'enterprise') {
            detail.innerText = '4 Multi-Gate CCTV Streams, Turnstile Relays, Multi-Tenant Isolation, 24/7 SLA Support';
        } else {
            detail.innerText = '2 Cameras (Check-In & Check-Out Pair), Automated Stay-Time, Multi-Shift 24/7 Engine';
        }
    }

    // Update active tab buttons styling
    ['starter', 'pro', 'enterprise'].forEach(p => {
        const tab = document.getElementById(`modalPlanTab-${p}`);
        if (tab) {
            if (p === planId) {
                tab.className = 'p-3.5 rounded-2xl border-2 text-left transition flex flex-col justify-between relative bg-orange-50/70 border-orange-500 shadow-sm shadow-orange-500/10 cursor-pointer';
            } else {
                tab.className = 'p-3.5 rounded-2xl border text-left transition flex flex-col justify-between bg-white border-slate-200 hover:border-orange-300 cursor-pointer';
            }
        }
        const card = document.getElementById(`planCard-${p}`);
        if (card) {
            if (p === planId) {
                card.classList.add('border-orange-500', 'bg-orange-500/10', 'ring-2', 'ring-orange-500/30');
                card.classList.remove('border-slate-800');
            } else {
                card.classList.remove('border-orange-500', 'bg-orange-500/10', 'ring-2', 'ring-orange-500/30');
                card.classList.add('border-slate-800');
            }
        }
    });
}

async function submitSubscriptionOrder(event) {
    if (event) event.preventDefault();
    const alertBox = document.getElementById('subOrderAlert');
    const btn = document.getElementById('btnSubmitSubscriptionOrder');
    if (alertBox) {
        alertBox.classList.add('hidden');
        alertBox.innerText = '';
    }

    const companyName = document.getElementById('subCompanyName')?.value.trim();
    const contactName = document.getElementById('subContactName')?.value.trim();
    const email = document.getElementById('subEmail')?.value.trim();
    const phone = document.getElementById('subPhone')?.value.trim();
    const notes = document.getElementById('subNotes')?.value.trim() || '';
    const planId = document.getElementById('subSelectedPlanId')?.value || 'pro';
    const planName = document.getElementById('subSelectedPlanName')?.value || 'Business Pro Plan';
    const maxCameras = parseInt(document.getElementById('subMaxCameras')?.value || '4', 10);
    const maxEmployees = parseInt(document.getElementById('subMaxEmployees')?.value || '200', 10);

    if (!companyName || !contactName || !email || !phone) {
        if (alertBox) {
            alertBox.innerText = 'Please fill in all required fields (Company, Contact, Email, Phone).';
            alertBox.classList.remove('hidden');
        }
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Submitting...</span>';
    }

    try {
        const payload = {
            company_name: companyName,
            contact_name: contactName,
            email: email,
            phone: phone,
            plan_id: planId,
            plan_name: planName,
            billing_cycle: 'monthly',
            max_cameras: maxCameras,
            max_employees: maxEmployees,
            notes: notes
        };

        const res = await fetch('/api/public/subscriptions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (res.ok && data.success) {
            const formCard = document.getElementById('subscriptionOrderFormCard');
            const successCard = document.getElementById('subSuccessCard');
            if (formCard) formCard.classList.add('hidden');
            if (successCard) {
                successCard.classList.remove('hidden');
                successCard.scrollIntoView({ behavior: 'smooth' });
            }
            document.getElementById('publicSubscriptionForm')?.reset();
            showToast('Subscription request submitted to Super Admin!', 'success');
        } else {
            const err = data.detail || data.message || 'Failed to submit subscription order.';
            if (alertBox) {
                alertBox.innerText = err;
                alertBox.classList.remove('hidden');
            }
        }
    } catch (e) {
        if (alertBox) {
            alertBox.innerText = 'Network error: ' + e.message;
            alertBox.classList.remove('hidden');
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> <span>Submit Subscription Request</span>';
        }
    }
}

// HTML string escape helper
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// -------------------------------------------------------------------------
// Super Admin Subscriptions Management
// -------------------------------------------------------------------------
let allSubscriptionRequestsCache = [];

async function loadSubscriptionRequests() {
    const listContainer = document.getElementById('subscriptionsRequestsList');
    const filterEl = document.getElementById('filterSubscriptionStatus') || document.getElementById('subFilterStatus');
    const filterStatus = filterEl ? filterEl.value : 'all';
    const navBadge = document.getElementById('superSubscriptionsNavBadge');
    const toolbarBadge = document.getElementById('superPendingRequestsBadge');

    if (listContainer) {
        listContainer.innerHTML = `
            <div class="p-8 text-center text-slate-400">
                <i class="fa-solid fa-circle-notch fa-spin text-2xl text-orange-500 mb-2"></i>
                <p class="text-xs">Loading subscription orders...</p>
            </div>
        `;
    }

    try {
        const url = (filterStatus && filterStatus !== 'all') 
            ? `/api/super/subscriptions?status=${encodeURIComponent(filterStatus)}` 
            : '/api/super/subscriptions';
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        
        // Handle both direct array and {success: true, requests: [...]}
        const requestsList = Array.isArray(data) ? data : (data.requests || []);
        allSubscriptionRequestsCache = requestsList;

        // Count pending
        const pendingCount = allSubscriptionRequestsCache.filter(r => r.status === 'pending').length;
        if (navBadge) {
            navBadge.innerText = pendingCount;
            if (pendingCount > 0) {
                navBadge.classList.remove('hidden');
            } else {
                navBadge.classList.add('hidden');
            }
        }
        if (toolbarBadge) {
            toolbarBadge.innerText = `${pendingCount} Pending`;
        }

        renderSubscriptionRequestsList(allSubscriptionRequestsCache);
    } catch (err) {
        console.error('Failed to load subscription requests:', err);
        if (listContainer) {
            listContainer.innerHTML = `
                <div class="p-8 text-center text-rose-500 bg-rose-50 rounded-2xl border border-rose-200">
                    <i class="fa-solid fa-triangle-exclamation text-2xl mb-2"></i>
                    <p class="text-xs font-semibold">Failed to load subscription requests: ${escapeHtml(err.message)}</p>
                    <button type="button" onclick="loadSubscriptionRequests()" class="mt-3 px-3 py-1.5 rounded-xl bg-orange-600 text-white text-xs font-semibold hover:bg-orange-500 transition">
                        Retry
                    </button>
                </div>
            `;
        }
    }
}

function renderSubscriptionRequestsList(requests) {
    const container = document.getElementById('subscriptionsRequestsList');
    if (!container) return;

    if (!requests || requests.length === 0) {
        container.innerHTML = `
            <div class="p-12 text-center text-slate-400 bg-white rounded-3xl border border-slate-200 shadow-sm">
                <div class="w-16 h-16 rounded-2xl bg-orange-50 text-orange-500 flex items-center justify-center text-2xl mx-auto mb-3 border border-orange-100">
                    <i class="fa-solid fa-box-open"></i>
                </div>
                <h4 class="text-sm font-bold text-slate-800">No Subscription Orders Found</h4>
                <p class="text-xs text-slate-500 mt-1">Orders submitted from the public pricing page will appear here for approval.</p>
            </div>
        `;
        return;
    }

    let html = `<div class="grid grid-cols-1 gap-4">`;
    requests.forEach(req => {
        let statusBadge = '';
        if (req.status === 'approved') {
            statusBadge = `
                <span class="px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center space-x-1.5 shadow-2xs">
                    <i class="fa-solid fa-circle-check text-emerald-500"></i>
                    <span>Approved & Active</span>
                </span>`;
        } else if (req.status === 'rejected') {
            statusBadge = `
                <span class="px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200 flex items-center space-x-1.5 shadow-2xs">
                    <i class="fa-solid fa-circle-xmark text-rose-500"></i>
                    <span>Rejected</span>
                </span>`;
        } else {
            statusBadge = `
                <span class="px-3 py-1 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 border border-amber-200 flex items-center space-x-1.5 shadow-2xs">
                    <span class="w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                    <span>Pending Review</span>
                </span>`;
        }

        const dateStr = req.created_at ? new Date(req.created_at).toLocaleString() : 'N/A';

        html += `
            <div class="p-6 rounded-2xl bg-white border border-slate-200 shadow-sm hover:shadow-md transition-all">
                <!-- Order Card Top Bar -->
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100">
                    <div class="flex items-center space-x-3.5">
                        <div class="w-11 h-11 rounded-2xl bg-gradient-to-tr from-orange-600 via-orange-500 to-amber-500 text-white flex items-center justify-center font-bold text-base shadow-md shadow-orange-500/20">
                            <i class="fa-solid fa-building"></i>
                        </div>
                        <div>
                            <div class="flex items-center space-x-2">
                                <h4 class="text-base font-extrabold text-slate-900 tracking-tight">
                                    ${escapeHtml(req.company_name)}
                                </h4>
                                <span class="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                    Order #${req.id}
                                </span>
                            </div>
                            <div class="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                                <span><i class="fa-solid fa-user text-slate-400 mr-1 text-[11px]"></i><strong>${escapeHtml(req.contact_name)}</strong></span>
                                <span><i class="fa-solid fa-envelope text-slate-400 mr-1 text-[11px]"></i><a href="mailto:${escapeHtml(req.email)}" class="text-slate-600 hover:text-orange-600 underline decoration-slate-300">${escapeHtml(req.email)}</a></span>
                                <span><i class="fa-solid fa-phone text-slate-400 mr-1 text-[11px]"></i><span class="font-mono">${escapeHtml(req.phone || 'No phone')}</span></span>
                            </div>
                        </div>
                    </div>
                    <div class="shrink-0">
                        ${statusBadge}
                    </div>
                </div>

                <!-- 4 Metrics Spec Grid (Clean Enterprise Light Tiles) -->
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs mb-4">
                    <div class="p-3 rounded-xl bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 transition">
                        <span class="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-0.5">Plan Tier</span>
                        <div class="font-bold text-slate-900 flex items-center gap-1.5">
                            <i class="fa-solid fa-layer-group text-orange-500 text-[11px]"></i>
                            <span>${escapeHtml(req.plan_name || req.plan_id)}</span>
                        </div>
                    </div>
                    <div class="p-3 rounded-xl bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 transition">
                        <span class="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-0.5">Allocated Cameras</span>
                        <div class="font-bold text-slate-900 flex items-center gap-1.5">
                            <i class="fa-solid fa-video text-orange-500 text-[11px]"></i>
                            <span>${req.max_cameras || 4} Cameras</span>
                        </div>
                    </div>
                    <div class="p-3 rounded-xl bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 transition">
                        <span class="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-0.5">Max Staff Limit</span>
                        <div class="font-bold text-slate-900 flex items-center gap-1.5">
                            <i class="fa-solid fa-users text-sky-500 text-[11px]"></i>
                            <span>${req.max_employees || 200} Staff</span>
                        </div>
                    </div>
                    <div class="p-3 rounded-xl bg-slate-50 hover:bg-slate-100/80 border border-slate-200/80 transition">
                        <span class="text-[10px] text-slate-500 block uppercase font-bold tracking-wider mb-0.5">Order Received</span>
                        <div class="font-semibold text-slate-800 flex items-center gap-1.5 text-[11px]">
                            <i class="fa-regular fa-clock text-slate-400"></i>
                            <span>${dateStr}</span>
                        </div>
                    </div>
                </div>

                <!-- Customer Note -->
                ${req.notes ? `
                    <div class="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 text-xs text-amber-900 mb-4 flex items-start space-x-2.5">
                        <i class="fa-solid fa-message text-amber-600 mt-0.5 text-xs shrink-0"></i>
                        <div>
                            <span class="font-bold text-amber-950">Customer Requirement Note:</span>
                            <span class="ml-1 text-slate-700">${escapeHtml(req.notes)}</span>
                        </div>
                    </div>
                ` : ''}

                <!-- Approved Tenant Status -->
                ${req.status === 'approved' ? `
                    <div class="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-700">
                        <div class="flex items-center space-x-2">
                            <span class="font-semibold text-emerald-800">Provisioned Tenant:</span>
                            <code class="px-2 py-0.5 rounded bg-white border border-emerald-200 font-mono text-orange-600 font-bold">${escapeHtml(req.slug || req.company_id || '')}</code>
                            <span class="text-slate-400">|</span>
                            <span class="text-slate-600">Admin: <strong class="font-mono text-slate-900">${escapeHtml(req.admin_username || '')}</strong></span>
                        </div>
                        <span class="text-[11px] font-semibold text-emerald-700 flex items-center space-x-1">
                            <i class="fa-solid fa-circle-check text-emerald-600"></i>
                            <span>Approved on ${req.approved_at ? new Date(req.approved_at).toLocaleDateString() : 'N/A'}</span>
                        </span>
                    </div>
                ` : ''}

                <!-- Pending Actions -->
                ${req.status === 'pending' ? `
                    <div class="flex items-center justify-end space-x-3 pt-3 border-t border-slate-100">
                        <button type="button" onclick="rejectSubscription(${req.id})" class="px-4 py-2 rounded-xl border border-rose-200 bg-rose-50/60 hover:bg-rose-100 text-rose-700 text-xs font-semibold transition flex items-center space-x-1.5 cursor-pointer">
                            <i class="fa-solid fa-xmark"></i>
                            <span>Reject</span>
                        </button>
                        <button type="button" onclick="openApproveSubscriptionModal(${req.id})" class="px-5 py-2 rounded-xl bg-gradient-to-r from-orange-600 via-orange-500 to-amber-500 hover:from-orange-500 hover:to-amber-400 text-white text-xs font-bold shadow-md shadow-orange-500/25 transition flex items-center space-x-1.5 cursor-pointer">
                            <i class="fa-solid fa-check"></i>
                            <span>Approve &amp; Create Tenant</span>
                        </button>
                    </div>
                ` : ''}
            </div>
        `;
    });
    html += `</div>`;
    container.innerHTML = html;
}

// -------------------------------------------------------------------------
// Super Admin Approve Modal Logic
// -------------------------------------------------------------------------
let currentApprovingRequest = null;
window._lastProvisionedCreds = '';

function openApproveSubscriptionModal(reqIdOrJson) {
    if (typeof reqIdOrJson === 'number' || (typeof reqIdOrJson === 'string' && /^\d+$/.test(reqIdOrJson))) {
        const id = parseInt(reqIdOrJson, 10);
        currentApprovingRequest = allSubscriptionRequestsCache.find(r => r.id === id);
    } else if (typeof reqIdOrJson === 'string') {
        try {
            currentApprovingRequest = JSON.parse(decodeURIComponent(reqIdOrJson));
        } catch (e) {
            try { currentApprovingRequest = JSON.parse(reqIdOrJson); } catch (e2) {}
        }
    } else {
        currentApprovingRequest = reqIdOrJson;
    }

    if (!currentApprovingRequest) {
        showToast('Subscription request details not found. Please refresh list.', 'error');
        return;
    }

    const modal = document.getElementById('approveSubscriptionModal');
    if (!modal) return;

    // Reset sections
    const formSection = document.getElementById('approveFormSection');
    const successSection = document.getElementById('approveSuccessSection');
    if (formSection) formSection.classList.remove('hidden');
    if (successSection) successSection.classList.add('hidden');

    // Populate fields
    const reqIdInput = document.getElementById('approveSubReqId');
    if (reqIdInput) reqIdInput.value = currentApprovingRequest.id;

    const compNameEl = document.getElementById('approveSubCompanyName');
    if (compNameEl) compNameEl.innerText = currentApprovingRequest.company_name;

    const planBadgeEl = document.getElementById('approveSubPlanBadge');
    if (planBadgeEl) planBadgeEl.innerText = `${currentApprovingRequest.plan_name} (${currentApprovingRequest.billing_cycle || 'Monthly'})`;

    const contactEl = document.getElementById('approveSubContact');
    if (contactEl) contactEl.innerText = currentApprovingRequest.contact_name;

    const phoneEl = document.getElementById('approveSubPhone');
    if (phoneEl) phoneEl.innerText = currentApprovingRequest.phone || 'N/A';

    const emailEl = document.getElementById('approveSubEmail');
    if (emailEl) emailEl.innerText = currentApprovingRequest.email;

    const maxCamsInput = document.getElementById('approveMaxCameras');
    const packageCameras = currentApprovingRequest.max_cameras || 4;
    if (maxCamsInput) {
        maxCamsInput.value = packageCameras;
        maxCamsInput.max = packageCameras;  // Enforce package limit as max
        maxCamsInput.setAttribute('title', `Max ${packageCameras} cameras allowed by purchased plan`);
    }
    // Show camera limit badge
    const camBadge = document.getElementById('approveCameraLimitBadge');
    if (camBadge) {
        camBadge.textContent = `Plan: ${packageCameras} Cam${packageCameras > 1 ? 's' : ''}`;
        camBadge.classList.remove('hidden');
    }

    const maxEmpsInput = document.getElementById('approveMaxEmployees');
    if (maxEmpsInput) maxEmpsInput.value = currentApprovingRequest.max_employees || 200;

    // Auto-generate clean slug
    const cleanSlug = currentApprovingRequest.company_name
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '_')
        .replace(/_+/g, '_')
        .substring(0, 18);
    const randomSuffix = Math.floor(100 + Math.random() * 900);
    const finalSlug = `${cleanSlug}_${randomSuffix}`;

    const slugInput = document.getElementById('approveSlug');
    if (slugInput) slugInput.value = finalSlug;

    const userInput = document.getElementById('approveAdminUsername');
    if (userInput) userInput.value = `${cleanSlug}_admin`;

    regenerateRandomPassword();

    modal.classList.remove('hidden');
    modal.style.display = 'flex';
}

function closeApproveSubscriptionModal() {
    const modal = document.getElementById('approveSubscriptionModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }
    currentApprovingRequest = null;
}

function regenerateRandomPassword() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$';
    let pwd = '';
    for (let i = 0; i < 10; i++) {
        pwd += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const passInput = document.getElementById('approveAdminPassword');
    if (passInput) passInput.value = pwd;
}

async function confirmApproveSubscription(event) {
    if (event) event.preventDefault();
    if (!currentApprovingRequest) return;

    const reqId = currentApprovingRequest.id;
    const slug = document.getElementById('approveSlug')?.value.trim();
    const adminUsername = document.getElementById('approveAdminUsername')?.value.trim();
    const adminPassword = document.getElementById('approveAdminPassword')?.value;
    const maxCams = parseInt(document.getElementById('approveMaxCameras')?.value || '4', 10);
    const maxEmps = parseInt(document.getElementById('approveMaxEmployees')?.value || '200', 10);
    const btn = document.getElementById('btnConfirmApproveSub');

    if (!slug || !adminUsername || !adminPassword) {
        showToast('Please fill in slug, username, and password.', 'error');
        return;
    }

    // Enforce package camera cap
    const packageCameraLimit = currentApprovingRequest.max_cameras || 4;
    if (maxCams > packageCameraLimit) {
        showToast(`⚠️ Camera limit exceeded! This plan allows only ${packageCameraLimit} camera(s).`, 'error');
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Provisioning Tenant...</span>';
    }

    try {
        const payload = {
            slug: slug,
            admin_username: adminUsername,
            admin_password: adminPassword,
            max_cameras: maxCams,
            max_employees: maxEmps
        };

        const res = await fetch(`/api/super/subscriptions/${reqId}/approve`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const data = await res.json();
        if (res.ok && data.success) {
            if (data.email_sent) {
                showToast(`Tenant created & credentials emailed to ${data.recipient_email}!`, 'success');
            } else {
                showToast(`Tenant created! (Email not sent: ${data.email_message || 'SMTP not configured'})`, 'info');
            }

            // Format copyable credentials
            const loginUrl = window.location.origin;
            const credsText = 
`==============================================
🏢 DIGITALSOFTS VISIONATTEND AI ENTERPRISE
🎉 SUBSCRIPTION CREDENTIALS
==============================================
Company: ${currentApprovingRequest.company_name}
Tenant Slug: ${slug}
Portal URL: ${loginUrl}
Admin Username: ${adminUsername}
Admin Password: ${adminPassword}
Plan: ${currentApprovingRequest.plan_name} (${currentApprovingRequest.billing_cycle || 'Monthly'})
Max Cameras: ${maxCams}
Max Staff Limit: ${maxEmps}
Contact: ${currentApprovingRequest.contact_name} (${currentApprovingRequest.email})
Email Status: ${data.email_sent ? 'Sent to ' + data.recipient_email : 'Not sent (' + (data.email_message || 'SMTP not configured') + ')'}
==============================================`;

            window._lastProvisionedCreds = credsText;

            const credsBox = document.getElementById('readyCredentialsText');
            if (credsBox) {
                const emailStatusHtml = data.email_sent
                    ? `<div class="mt-2 px-2.5 py-1.5 rounded-lg bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 text-[11px]"><i class="fa-solid fa-envelope-circle-check mr-1"></i> Credentials automatically emailed to <strong>${escapeHtml(data.recipient_email)}</strong></div>`
                    : `<div class="mt-2 px-2.5 py-1.5 rounded-lg bg-amber-950/70 border border-amber-700/60 text-amber-300 text-[11px]"><i class="fa-solid fa-triangle-exclamation mr-1"></i> Auto-email skipped: ${escapeHtml(data.email_message || 'Configure SMTP in Settings')}</div>`;
                credsBox.innerHTML = `
                    <div class="text-orange-400 font-bold mb-1">Company: ${escapeHtml(currentApprovingRequest.company_name)}</div>
                    <div><strong>Portal URL:</strong> <a href="${loginUrl}" target="_blank" class="text-sky-400 underline">${loginUrl}</a></div>
                    <div><strong>Username:</strong> <span class="text-emerald-400">${escapeHtml(adminUsername)}</span></div>
                    <div><strong>Password:</strong> <span class="text-amber-400">${escapeHtml(adminPassword)}</span></div>
                    <div><strong>Tenant Slug:</strong> ${escapeHtml(slug)}</div>
                    <div><strong>Capacity:</strong> ${maxCams} Cameras • ${maxEmps} Staff Limit</div>
                    ${emailStatusHtml}
                `;
            }

            const formSection = document.getElementById('approveFormSection');
            const successSection = document.getElementById('approveSuccessSection');
            if (formSection) formSection.classList.add('hidden');
            if (successSection) successSection.classList.remove('hidden');

            loadSubscriptionRequests();
            if (typeof loadCompaniesFleet === 'function') loadCompaniesFleet();
        } else {
            showToast(data.detail || data.message || 'Failed to approve subscription.', 'error');
        }
    } catch (e) {
        showToast('Error approving subscription: ' + e.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-check"></i> <span>Approve & Create Tenant</span>';
        }
    }
}

function copyProvisionedCredentials() {
    if (!window._lastProvisionedCreds) {
        showToast('No credentials to copy.', 'error');
        return;
    }
    navigator.clipboard.writeText(window._lastProvisionedCreds).then(() => {
        showToast('Credentials copied to clipboard! Send to customer via WhatsApp/Email.', 'success');
    }).catch(err => {
        showToast('Failed to copy credentials: ' + err.message, 'error');
    });
}

async function rejectSubscription(reqId) {
    if (!confirm('Are you sure you want to reject this subscription order?')) return;
    try {
        const res = await fetch(`/api/super/subscriptions/${reqId}/reject`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: 'Rejected by Super Admin' })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast('Subscription order marked as rejected.', 'info');
            loadSubscriptionRequests();
        } else {
            showToast(data.detail || 'Failed to reject subscription.', 'error');
        }
    } catch (e) {
        showToast('Error: ' + e.message, 'error');
    }
}

// ==============================================================
// PUBLIC MARKETING LANDING PAGE INTERACTIVE CONTROLS
// ==============================================================

function openLoginModal() {
    showLoginFormView();
    const modal = document.getElementById('loginModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
        setTimeout(() => {
            document.getElementById('loginUsername')?.focus();
        }, 100);
    }
}

function showLoginFormView() {
    document.getElementById('loginViewSection')?.classList.remove('hidden');
    document.getElementById('forgotPasswordSection')?.classList.add('hidden');
    document.getElementById('loginError')?.classList.add('hidden');
}

function showForgotPasswordView() {
    document.getElementById('loginViewSection')?.classList.add('hidden');
    document.getElementById('forgotPasswordSection')?.classList.remove('hidden');
    document.getElementById('forgotRequestForm')?.classList.remove('hidden');
    document.getElementById('forgotResetForm')?.classList.add('hidden');
    const alertBox = document.getElementById('forgotAlertBox');
    if (alertBox) alertBox.classList.add('hidden');
    setTimeout(() => document.getElementById('forgotIdentifier')?.focus(), 100);
}

let _forgotResetIdentifier = '';

async function handleForgotPasswordRequest(event) {
    if (event) event.preventDefault();
    const identifier = document.getElementById('forgotIdentifier')?.value.trim();
    const alertBox = document.getElementById('forgotAlertBox');
    const btn = document.getElementById('forgotSendBtn');
    if (!identifier) return;

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Sending Code...</span>';
    }
    if (alertBox) alertBox.classList.add('hidden');

    try {
        const res = await fetch('/api/auth/forgot-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ identifier })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            _forgotResetIdentifier = identifier;
            if (alertBox) {
                alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-emerald-50 border border-emerald-200 text-emerald-700';
                alertBox.innerText = data.message;
                alertBox.classList.remove('hidden');
            }
            document.getElementById('forgotRequestForm')?.classList.add('hidden');
            document.getElementById('forgotResetForm')?.classList.remove('hidden');
            setTimeout(() => document.getElementById('resetOtpCode')?.focus(), 100);
        } else {
            if (alertBox) {
                alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-rose-50 border border-rose-200 text-rose-700';
                alertBox.innerText = data.detail || 'Could not send reset code.';
                alertBox.classList.remove('hidden');
            }
        }
    } catch (e) {
        if (alertBox) {
            alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-rose-50 border border-rose-200 text-rose-700';
            alertBox.innerText = 'Network error: ' + e.message;
            alertBox.classList.remove('hidden');
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-paper-plane"></i> <span>Send Verification Code</span>';
        }
    }
}

async function handleResetPasswordSubmit(event) {
    if (event) event.preventDefault();
    const code = document.getElementById('resetOtpCode')?.value.trim();
    const newPassword = document.getElementById('resetNewPassword')?.value;
    const confirmPassword = document.getElementById('resetConfirmPassword')?.value;
    const alertBox = document.getElementById('forgotAlertBox');
    const btn = document.getElementById('forgotResetBtn');

    if (newPassword !== confirmPassword) {
        if (alertBox) {
            alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-rose-50 border border-rose-200 text-rose-700';
            alertBox.innerText = 'Passwords do not match.';
            alertBox.classList.remove('hidden');
        }
        return;
    }

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i> <span>Updating Password...</span>';
    }

    try {
        const res = await fetch('/api/auth/reset-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                identifier: _forgotResetIdentifier || document.getElementById('forgotIdentifier')?.value.trim(),
                code,
                new_password: newPassword
            })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(data.message || 'Password updated! Please sign in.', 'success');
            document.getElementById('forgotResetForm')?.reset();
            document.getElementById('forgotRequestForm')?.reset();
            showLoginFormView();
        } else {
            if (alertBox) {
                alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-rose-50 border border-rose-200 text-rose-700';
                alertBox.innerText = data.detail || 'Invalid or expired code.';
                alertBox.classList.remove('hidden');
            }
        }
    } catch (e) {
        if (alertBox) {
            alertBox.className = 'p-3 rounded-xl text-xs mb-4 bg-rose-50 border border-rose-200 text-rose-700';
            alertBox.innerText = 'Network error: ' + e.message;
            alertBox.classList.remove('hidden');
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fa-solid fa-check-double"></i> <span>Reset Password</span>';
        }
    }
}

async function loadSmtpConfig() {
    try {
        const res = await fetch('/api/super/smtp');
        if (!res.ok) return;
        const data = await res.json();
        if (document.getElementById('cfgSmtpHost')) document.getElementById('cfgSmtpHost').value = data.host || '';
        if (document.getElementById('cfgSmtpPort')) document.getElementById('cfgSmtpPort').value = data.port || '587';
        if (document.getElementById('cfgSmtpUser')) document.getElementById('cfgSmtpUser').value = data.user || '';
        if (document.getElementById('cfgSmtpFrom')) document.getElementById('cfgSmtpFrom').value = data.sender || '';
        const badge = document.getElementById('smtpStatusBadge');
        if (badge) {
            if (data.configured) {
                badge.innerText = 'SMTP Active';
                badge.className = 'px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-emerald-50 text-emerald-700 border border-emerald-200';
            } else {
                badge.innerText = 'Not Configured';
                badge.className = 'px-2.5 py-1 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-600 border border-slate-200';
            }
        }
    } catch (e) {}
}

async function saveSmtpConfig(event) {
    if (event) event.preventDefault();
    const payload = {
        host: document.getElementById('cfgSmtpHost')?.value.trim() || '',
        port: document.getElementById('cfgSmtpPort')?.value.trim() || '587',
        user: document.getElementById('cfgSmtpUser')?.value.trim() || '',
        password: document.getElementById('cfgSmtpPass')?.value || '',
        sender: document.getElementById('cfgSmtpFrom')?.value.trim() || ''
    };
    try {
        const res = await fetch('/api/super/smtp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(data.message || 'SMTP settings saved!', 'success');
            if (document.getElementById('cfgSmtpPass')) document.getElementById('cfgSmtpPass').value = '';
            loadSmtpConfig();
        } else {
            showToast(data.detail || 'Failed to save SMTP settings.', 'error');
        }
    } catch (e) {
        showToast('Error saving SMTP settings: ' + e.message, 'error');
    }
}

async function testSmtpConfig() {
    const to_email = document.getElementById('cfgSmtpTestEmail')?.value.trim();
    if (!to_email) {
        showToast('Enter a test recipient email first.', 'error');
        return;
    }
    showToast('Sending test email...', 'info');
    try {
        const res = await fetch('/api/super/smtp/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ to_email })
        });
        const data = await res.json();
        if (res.ok && data.success) {
            showToast(data.message || 'Test email sent!', 'success');
        } else {
            showToast(data.detail || 'Test email failed.', 'error');
        }
    } catch (e) {
        showToast('Error: ' + e.message, 'error');
    }
}

function closeLoginModal() {
    const modal = document.getElementById('loginModal');
    if (modal) {
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }
}

// Close login modal when clicking backdrop
document.addEventListener('click', function(e) {
    const modal = document.getElementById('loginModal');
    if (modal && e.target === modal) {
        closeLoginModal();
    }
});

// Interactive Live Kiosk Demo Face Switcher & Stay-Time Clock
const demoKioskFaces = [
    {
        name: 'Sarah Jenkins',
        dept: 'Lead UI/UX Architect • Product Design',
        id: 'EMP-8924',
        photo: 'https://images.unsplash.com/photo-1573496359142-b8d87734a5a2?auto=format&fit=crop&w=600&q=80',
        confidence: '99.8%',
        timerBase: 27504 // (~7h 38m 24s)
    },
    {
        name: 'Alex Rivera',
        dept: 'Senior ML Engineer • Computer Vision AI',
        id: 'EMP-7310',
        photo: 'https://images.unsplash.com/photo-1560250097-0b93528c311a?auto=format&fit=crop&w=600&q=80',
        confidence: '99.9%',
        timerBase: 31215 // (~8h 40m 15s)
    },
    {
        name: 'Michael Chang',
        dept: 'Operations Director • Logistics & Supply',
        id: 'EMP-4421',
        photo: 'https://images.unsplash.com/photo-1472099645785-5658abf4ff4e?auto=format&fit=crop&w=600&q=80',
        confidence: '99.7%',
        timerBase: 19842 // (~5h 30m 42s)
    }
];

let currentDemoFaceIdx = 0;
let demoTimerSeconds = 27504;

function formatDemoSeconds(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${h.toString().padStart(2, '0')}h ${m.toString().padStart(2, '0')}m ${s.toString().padStart(2, '0')}s`;
}

setInterval(function() {
    demoTimerSeconds++;
    const timerEl = document.getElementById('demoKioskTimer');
    if (timerEl) {
        timerEl.innerText = formatDemoSeconds(demoTimerSeconds);
    }
}, 1000);

function nextDemoFace() {
    currentDemoFaceIdx = (currentDemoFaceIdx + 1) % demoKioskFaces.length;
    const item = demoKioskFaces[currentDemoFaceIdx];
    demoTimerSeconds = item.timerBase;

    const img = document.getElementById('demoKioskPhoto');
    const nameEl = document.getElementById('demoKioskName');
    const deptEl = document.getElementById('demoKioskDept');
    const overlayIdEl = document.getElementById('demoKioskOverlayId');
    const timerEl = document.getElementById('demoKioskTimer');

    if (img) img.src = item.photo;
    if (nameEl) nameEl.innerText = item.name;
    if (deptEl) deptEl.innerText = item.dept;
    if (overlayIdEl) overlayIdEl.innerText = item.id;
    if (timerEl) timerEl.innerText = formatDemoSeconds(demoTimerSeconds);
}

function demoPunch(action) {
    const badge = document.getElementById('demoKioskPunchBadge');
    if (badge) {
        if (action === 'IN') {
            badge.innerText = 'PUNCH IN';
            badge.className = 'text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-400 border border-emerald-500/30';
        } else {
            badge.innerText = 'PUNCH OUT';
            badge.className = 'text-[10px] font-bold px-2 py-0.5 rounded bg-rose-500/20 text-rose-400 border border-rose-500/30';
        }
    }
}

// ROI Savings Calculator
function updateRoiCalc() {
    const staffInput = document.getElementById('roiStaffInput');
    const salaryInput = document.getElementById('roiSalaryInput');
    const minutesInput = document.getElementById('roiMinutesInput');
    if (!staffInput || !salaryInput || !minutesInput) return;

    const staff = parseInt(staffInput.value, 10);
    const salary = parseInt(salaryInput.value, 10);
    const minutes = parseInt(minutesInput.value, 10);

    const staffLabel = document.getElementById('roiStaffCountLabel');
    const salaryLabel = document.getElementById('roiSalaryLabel');
    const minutesLabel = document.getElementById('roiMinutesLabel');

    if (staffLabel) staffLabel.innerText = `${staff} Staff`;
    if (salaryLabel) salaryLabel.innerText = `$${salary.toLocaleString()} / mo`;
    if (minutesLabel) minutesLabel.innerText = `${minutes} mins`;

    // Calculation: 26 working days, 8 hours/day (208 hours/mo)
    const hourlyRate = salary / 208;
    const hoursSavedMonth = Math.round((staff * minutes * 26) / 60);
    const monthlySavings = Math.round(hoursSavedMonth * hourlyRate);

    const hoursSavedEl = document.getElementById('roiHoursSaved');
    const totalSavingsEl = document.getElementById('roiTotalSavings');

    if (hoursSavedEl) hoursSavedEl.innerText = `${hoursSavedMonth.toLocaleString()} Hours`;
    if (totalSavingsEl) totalSavingsEl.innerText = `$${monthlySavings.toLocaleString()}`;
}

// Landing Page Top Header Tabs Navigation & Scrollspy
let currentLandingTab = 'overview';

function selectLandingTab(tabId) {
    currentLandingTab = tabId;
    updateLandingTabsUI(tabId);

    const sectionMap = {
        'overview': document.getElementById('hero'),
        'system-tour': document.getElementById('system-tour'),
        'calculator': document.getElementById('calculator'),
        'pricing': document.getElementById('pricing'),
        'faq': document.getElementById('faq')
    };

    const loginView = document.getElementById('loginView');
    const target = sectionMap[tabId];

    if (tabId === 'overview' || !target) {
        if (loginView) {
            loginView.scrollTo({ top: 0, behavior: 'smooth' });
        }
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
    }

    if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (loginView) {
            const headerOffset = 85;
            const targetTop = target.offsetTop - headerOffset;
            loginView.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        }
    }
}

function updateLandingTabsUI(tabId) {
    currentLandingTab = tabId;
    const tabKeys = ['overview', 'system-tour', 'calculator', 'pricing', 'faq'];
    tabKeys.forEach(key => {
        const navBtn = document.getElementById(`headerNavTab-${key}`);
        if (navBtn) {
            if (key === tabId) {
                navBtn.className = 'px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 bg-gradient-to-r from-orange-600 to-amber-500 text-white shadow-sm shadow-orange-500/25 cursor-pointer shrink-0';
            } else {
                navBtn.className = 'px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-white/80 transition-all flex items-center gap-1.5 cursor-pointer shrink-0';
            }
        }
    });
}

function initLandingTabsScrollspy() {
    const loginView = document.getElementById('loginView');
    const sections = [
        { id: 'faq', el: document.getElementById('faq') },
        { id: 'pricing', el: document.getElementById('pricing') },
        { id: 'calculator', el: document.getElementById('calculator') },
        { id: 'system-tour', el: document.getElementById('system-tour') },
        { id: 'overview', el: document.getElementById('hero') }
    ];

    const handleScroll = function() {
        const scrollPos = loginView ? loginView.scrollTop : (window.pageYOffset || document.documentElement.scrollTop);
        if (scrollPos < 120) {
            updateLandingTabsUI('overview');
            return;
        }

        for (const sec of sections) {
            if (sec.el) {
                const top = sec.el.offsetTop - 160;
                if (scrollPos >= top) {
                    updateLandingTabsUI(sec.id);
                    break;
                }
            }
        }
    };

    if (loginView) {
        loginView.addEventListener('scroll', handleScroll, { passive: true });
    }
    window.addEventListener('scroll', handleScroll, { passive: true });
}

function filterSidebarNav(rawQuery) {
    const query = (rawQuery || '').trim().toLowerCase();
    const clearBtn = document.getElementById('sidebarSearchClear');
    const emptyMsg = document.getElementById('sidebarSearchEmpty');
    if (clearBtn) clearBtn.classList.toggle('hidden', query.length === 0);

    const navContainers = ['superAdminSidebarNav', 'companySidebarNav'];
    let visibleCount = 0;

    navContainers.forEach(containerId => {
        const container = document.getElementById(containerId);
        if (!container || container.classList.contains('hidden')) return;

        const groups = Array.from(container.children);
        groups.forEach(group => {
            const items = group.querySelectorAll('.nav-item');
            if (items.length === 0) return;

            let groupVisible = 0;
            items.forEach(btn => {
                const labelEl = btn.querySelector('.nav-label');
                const labelText = (labelEl ? labelEl.innerText : btn.innerText || '').trim().toLowerCase();
                const matches = !query || labelText.includes(query);
                btn.classList.toggle('sidebar-search-hidden', !matches);

                const isRoleHidden = btn.classList.contains('hidden') || btn.style.display === 'none';
                if (matches && !isRoleHidden) {
                    groupVisible += 1;
                    visibleCount += 1;
                }
            });

            group.classList.toggle('sidebar-search-hidden', groupVisible === 0);
        });
    });

    if (emptyMsg) {
        emptyMsg.classList.toggle('hidden', !(query.length > 0 && visibleCount === 0));
    }
}

function clearSidebarSearch() {
    const input = document.getElementById('sidebarSearchInput');
    if (input) {
        input.value = '';
        input.focus();
    }
    filterSidebarNav('');
}

// =========================================================================
// WORKING HOURS & TIMESHEET ANALYTICS TAB
// =========================================================================

let whSearchTimer = null;
let whExpandedRows = new Set();

function formatStatusBadgeMinutes(statusText) {
    return String(statusText || '').replace(/\((\d+)m(\b[^)]*)\)/g, (_, minsStr, suffix) => {
        const total = parseInt(minsStr, 10);
        if (Number.isNaN(total) || total < 60) return `(${minsStr}m${suffix})`;
        const h = Math.floor(total / 60);
        const m = total % 60;
        return `(${h}h ${m}m${suffix})`;
    });
}

function formatMinutesHM(totalMins) {
    const mins = Math.max(0, parseInt(totalMins || 0, 10) || 0);
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
}

function formatWorkDuration(hoursFloat) {
    const val = parseFloat(hoursFloat || 0) || 0;
    const totalMins = Math.max(0, Math.round(val * 60));
    if (totalMins < 60) {
        return `${totalMins} mins`;
    }
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return `${h}h ${m}m`;
}

function openFacePreviewModal(imgUrl, caption) {
    const lb = document.getElementById('facePreviewLightbox');
    const img = document.getElementById('facePreviewImg');
    const cap = document.getElementById('facePreviewCaption');
    if (!lb || !img) return;
    img.src = imgUrl;
    if (cap) cap.innerText = caption || 'Enrolled Face Sample';
    lb.classList.remove('hidden');
    lb.style.display = 'flex';
}

function closeFacePreviewModal() {
    const lb = document.getElementById('facePreviewLightbox');
    if (lb) {
        lb.classList.add('hidden');
        lb.style.display = 'none';
    }
}

function escapeWhHtml(val) {
    return String(val ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function getPktDateString(offsetDays = 0) {
    const now = new Date();
    const pktMs = now.getTime() + (now.getTimezoneOffset() * 60000) + (5 * 3600000) + (offsetDays * 86400000);
    return new Date(pktMs).toISOString().slice(0, 10);
}

function highlightWhPreset(activeId) {
    ['whPresetToday', 'whPresetYesterday', 'whPresetWeek', 'whPresetMonth'].forEach(id => {
        const btn = document.getElementById(id);
        if (!btn) return;
        if (id === activeId) {
            btn.className = 'wh-preset-btn px-3 py-1.5 rounded-lg text-xs font-semibold bg-orange-500 text-white shadow-sm transition';
        } else {
            btn.className = 'wh-preset-btn px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition';
        }
    });
}

async function loadWorkingHoursShiftsFilter() {
    const sel = document.getElementById('whShiftFilter');
    if (!sel) return;
    const prev = sel.value;
    try {
        const res = await fetch('/api/shifts');
        if (!res.ok) return;
        const shifts = await res.json();
        let html = '<option value="">All Shifts</option>';
        if (Array.isArray(shifts)) {
            shifts.forEach(s => {
                html += `<option value="${escapeWhHtml(s.id)}">${escapeWhHtml(s.name)} (${escapeWhHtml(s.start_time)} - ${escapeWhHtml(s.end_time)})</option>`;
            });
        }
        sel.innerHTML = html;
        if (prev) sel.value = prev;
    } catch (e) {
        console.warn('Could not load shifts for Working Hours:', e);
    }
}

function initWorkingHoursTab() {
    const sInput = document.getElementById('whStartDate');
    const eInput = document.getElementById('whEndDate');
    loadWorkingHoursShiftsFilter();
    if (sInput && eInput && (!sInput.value || !eInput.value)) {
        setWorkingHoursPreset('today');
    } else {
        loadWorkingHours();
    }
}

function setWorkingHoursPreset(preset) {
    const sInput = document.getElementById('whStartDate');
    const eInput = document.getElementById('whEndDate');
    if (!sInput || !eInput) return;

    const today = getPktDateString(0);
    if (preset === 'today') {
        sInput.value = today;
        eInput.value = today;
        highlightWhPreset('whPresetToday');
    } else if (preset === 'yesterday') {
        const yest = getPktDateString(-1);
        sInput.value = yest;
        eInput.value = yest;
        highlightWhPreset('whPresetYesterday');
    } else if (preset === 'week') {
        sInput.value = getPktDateString(-6);
        eInput.value = today;
        highlightWhPreset('whPresetWeek');
    } else if (preset === 'month') {
        sInput.value = today.slice(0, 8) + '01';
        eInput.value = today;
        highlightWhPreset('whPresetMonth');
    }
    loadWorkingHours();
}

function onWorkingHoursDateChange() {
    highlightWhPreset('');
    loadWorkingHours();
}

function debounceLoadWorkingHours() {
    clearTimeout(whSearchTimer);
    whSearchTimer = setTimeout(() => loadWorkingHours(), 250);
}

function toggleWorkingHoursRow(empId) {
    const detailRow = document.getElementById(`wh-detail-${empId}`);
    const icon = document.getElementById(`wh-chevron-${empId}`);
    if (!detailRow) return;
    const isHidden = detailRow.classList.contains('hidden');

    // Accordion behavior: close any other open detail row first
    if (isHidden) {
        document.querySelectorAll('[id^="wh-detail-"]').forEach(el => el.classList.add('hidden'));
        document.querySelectorAll('[id^="wh-chevron-"]').forEach(el => el.classList.remove('rotate-180'));
        whExpandedRows.clear();
    }

    detailRow.classList.toggle('hidden', !isHidden);
    if (icon) {
        icon.classList.toggle('rotate-180', isHidden);
    }
    if (isHidden) whExpandedRows.add(empId);
    else whExpandedRows.delete(empId);
}

async function loadWorkingHours() {
    const tbody = document.getElementById('workingHoursTableBody');
    if (!tbody) return;

    const startDate = clampDateInputToToday(document.getElementById('whStartDate'), true) || getPktDateString(0);
    const endDate = clampDateInputToToday(document.getElementById('whEndDate'), true) || startDate;
    const search = document.getElementById('whSearchInput')?.value.trim() || '';
    const shift = document.getElementById('whShiftFilter')?.value || '';

    const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
    if (search) params.set('search', search);
    if (shift) params.set('shift', shift);

    try {
        const res = await fetch(`/api/working-hours?${params.toString()}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        const summary = data.summary || {};
        const employees = data.employees || [];
        const isDaily = summary.mode === 'daily';

        window._whEmployeesMap = {};

        const inHdr = document.getElementById('whColInHeader');
        const outHdr = document.getElementById('whColOutHeader');
        if (inHdr) inHdr.innerText = isDaily ? 'First In' : 'Days Worked';
        if (outHdr) outHdr.innerText = isDaily ? 'Last Out' : 'Last Active';

        const kpiStaff = document.getElementById('whKpiStaff');
        const kpiActive = document.getElementById('whKpiActiveSub');
        const kpiAvg = document.getElementById('whKpiAvgHours');
        const kpiFull = document.getElementById('whKpiFullDaysSub');
        const kpiOt = document.getElementById('whKpiOvertime');
        const kpiEarly = document.getElementById('whKpiEarlySub');

        if (kpiStaff) kpiStaff.innerText = `${summary.staff_with_hours || 0} / ${summary.total_staff_enrolled || 0}`;
        if (kpiActive) kpiActive.innerText = `${summary.active_onsite_count || 0} Active On-Site`;
        if (kpiAvg) kpiAvg.innerText = formatWorkDuration(summary.avg_hours_per_staff || 0);
        if (kpiFull) kpiFull.innerText = `${summary.full_day_count || 0} Full • ${summary.half_day_count || 0} Half • ${summary.short_count || 0} Short`;
        if (kpiOt) kpiOt.innerText = `+${summary.total_overtime_hours || 0}h`;
        if (kpiEarly) kpiEarly.innerText = `${summary.early_exit_count || 0} Early Exits`;

        if (employees.length === 0) {
            closeWhBreakdown();
            tbody.innerHTML = `
                <tr>
                    <td colspan="7" class="text-center py-14 text-slate-500">
                        <i class="fa-solid fa-business-time text-3xl mb-2 text-slate-400"></i>
                        <p class="font-medium">No working hours recorded for the selected period.</p>
                    </td>
                </tr>
            `;
            return;
        }

        let html = '';
        employees.forEach(emp => {
            const safeId = escapeWhHtml(emp.employee_id);
            const domId = String(emp.employee_id).replace(/[^a-zA-Z0-9_-]/g, '_');
            window._whEmployeesMap[domId] = emp;
            const pct = emp.required_hours > 0 ? Math.min(100, Math.round((emp.total_hours / emp.required_hours) * 100)) : 0;
            const barColor = pct >= 100 ? 'bg-emerald-500' : (pct >= 50 ? 'bg-orange-500' : 'bg-rose-500');

            let statusPill = '';
            if (emp.is_currently_in) {
                statusPill = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse mr-1"></span>Active On-Site</span>`;
            } else if (emp.work_day_status === 'Full Day') {
                statusPill = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">Full Day</span>`;
            } else if (emp.work_day_status === 'Half Day') {
                statusPill = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">Half Day</span>`;
            } else {
                statusPill = `<span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">Short Hours</span>`;
            }

            const earlyTag = emp.early_exit_info
                ? `<div class="mt-1"><span class="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-semibold bg-orange-50 text-orange-700 border border-orange-200"><i class="fa-solid fa-door-open mr-1"></i>${escapeWhHtml(emp.early_exit_info)}</span></div>`
                : '';

            const otOrDef = emp.overtime_hours > 0
                ? `<span class="text-[10px] text-emerald-600 font-mono font-bold">+${emp.overtime_hours}h OT</span>`
                : (emp.deficit_hours > 0 ? `<span class="text-[10px] text-slate-400 font-mono">-${emp.deficit_hours}h vs ${emp.required_hours}h</span>` : `<span class="text-[10px] text-emerald-600 font-mono">Target Met</span>`);

            const photoUrl = emp.photo_path ? (emp.photo_path.startsWith('/faces/') ? emp.photo_path : `/faces/${emp.photo_path}`) : '';
            const initialChar = escapeWhHtml((emp.name || 'E').charAt(0).toUpperCase());
            const whAvatar = photoUrl
                ? `<div class="w-9 h-9 rounded-xl overflow-hidden bg-orange-50 text-orange-600 border border-orange-200/80 flex items-center justify-center font-bold text-xs shrink-0">
                        <img src="${escapeWhHtml(photoUrl)}" alt="${escapeWhHtml(emp.name)}" class="w-full h-full object-cover" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';">
                        <span style="display:none;" class="w-full h-full items-center justify-center font-bold text-xs text-orange-600">${initialChar}</span>
                   </div>`
                : `<div class="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 border border-orange-200/80 flex items-center justify-center font-bold text-xs shrink-0">${initialChar}</div>`;

            const displayTotalDur = formatWorkDuration(emp.total_hours);
            const isSelected = String(window._selectedWhDomId || '') === String(domId);

            html += `
                <tr data-wh-id="${domId}" class="wh-employee-row cursor-pointer hover:bg-orange-50/40 transition border-l-4 ${isSelected ? 'bg-orange-50/70 border-l-orange-500' : 'border-l-transparent'}" onclick="selectWorkingHoursEmployee('${domId}')">
                    <td class="px-5 py-3.5">
                        <div class="flex items-center space-x-2.5">
                            ${whAvatar}
                            <div>
                                <div class="font-bold text-slate-900">${escapeWhHtml(emp.name || emp.employee_id)}</div>
                                <div class="text-[10px] font-mono text-orange-600">${safeId} • <span class="text-slate-500">${escapeWhHtml(emp.department || 'General')}</span></div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3.5">
                        <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap">${escapeWhHtml(emp.shift_name || 'General Shift')}</span>
                    </td>
                    <td class="px-4 py-3.5 font-mono font-bold text-emerald-600">${escapeWhHtml(emp.first_in)}</td>
                    <td class="px-4 py-3.5 font-mono font-bold text-rose-600">${escapeWhHtml(emp.last_out)}</td>
                    <td class="px-4 py-3.5 font-mono">
                        <div class="text-slate-800 font-semibold">${emp.completed_sessions} ${emp.completed_sessions === 1 ? 'session' : 'sessions'}</div>
                        <div class="text-[10px] text-amber-600">${formatMinutesHM(emp.break_minutes)} break</div>
                    </td>
                    <td class="px-5 py-3.5">
                        <div class="flex items-center justify-between mb-1">
                            <span class="font-mono font-bold text-slate-900">${escapeWhHtml(displayTotalDur)}</span>
                            ${otOrDef}
                        </div>
                        <div class="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div class="h-full ${barColor} rounded-full transition-all" style="width: ${pct}%"></div>
                        </div>
                    </td>
                    <td class="px-4 py-3.5">
                        ${statusPill}
                        ${earlyTag}
                    </td>
                </tr>
            `;
        });

        tbody.innerHTML = html;

        if (window._selectedWhDomId && window._whEmployeesMap[String(window._selectedWhDomId)]) {
            selectWorkingHoursEmployee(window._selectedWhDomId);
        } else if (window._selectedWhDomId) {
            closeWhBreakdown();
        }
    } catch (e) {
        console.error('Error loading working hours:', e);
        tbody.innerHTML = `
            <tr>
                <td colspan="7" class="text-center py-10 text-rose-500">Failed to load working hours: ${escapeWhHtml(e.message)}</td>
            </tr>
        `;
    }
}

function formatCompactDuration(hoursFloat) {
    const val = parseFloat(hoursFloat || 0) || 0;
    const totalMins = Math.max(0, Math.round(val * 60));
    if (totalMins < 60) return `${totalMins}m`;
    const h = Math.floor(totalMins / 60);
    const m = totalMins % 60;
    return m > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${h}h`;
}

function selectWorkingHoursEmployee(domId) {
    const emp = window._whEmployeesMap && window._whEmployeesMap[String(domId)];
    if (!emp) return;

    window._selectedWhDomId = String(domId);

    document.querySelectorAll('.wh-employee-row').forEach(row => {
        if (String(row.dataset.whId) === String(domId)) {
            row.classList.add('bg-orange-50/70', 'border-l-orange-500');
            row.classList.remove('border-l-transparent');
        } else {
            row.classList.remove('bg-orange-50/70', 'border-l-orange-500');
            row.classList.add('border-l-transparent');
        }
    });

    const panel = document.getElementById('whDetailPanel');
    const body = document.getElementById('whDetailBody');
    if (!panel || !body) return;

    const photoUrl = emp.photo_path ? (emp.photo_path.startsWith('/faces/') ? emp.photo_path : `/faces/${emp.photo_path}`) : '';
    const initialChar = escapeWhHtml((emp.name || 'E').charAt(0).toUpperCase());
    const avatarHtml = photoUrl
        ? `<img src="${escapeWhHtml(photoUrl)}" alt="${escapeWhHtml(emp.name)}" class="w-11 h-11 rounded-xl object-cover border border-slate-200 shadow-xs shrink-0" onerror="this.style.display='none'">`
        : `<div class="w-11 h-11 rounded-xl bg-orange-50 text-orange-600 border border-orange-200/80 flex items-center justify-center font-bold text-sm shrink-0">${initialChar}</div>`;

    const reqHrs = parseFloat(emp.required_hours || 8) || 8;
    const totHrs = parseFloat(emp.total_hours || 0) || 0;
    const pct = reqHrs > 0 ? Math.min(100, Math.round((totHrs / reqHrs) * 100)) : 0;
    const pctColor = pct >= 100 ? 'text-emerald-600' : 'text-orange-600';
    const barFill = pct >= 100 ? 'bg-emerald-500' : 'bg-orange-500';

    let subNote = '';
    if (emp.overtime_hours > 0) {
        subNote = `+${formatCompactDuration(emp.overtime_hours)} overtime`;
    } else if (emp.deficit_hours > 0) {
        subNote = `${formatCompactDuration(emp.deficit_hours)} remaining`;
    } else {
        subNote = 'Target met';
    }

    const dailyRecords = emp.daily_records || [];
    const showDateHeader = dailyRecords.length > 1;
    let completedCount = 0;
    let liveCount = 0;
    let sessionRowsHtml = '';
    let sessionIdx = 0;

    dailyRecords.forEach(dr => {
        const daySessions = dr.sessions || [];
        const hasLive = Boolean(dr.is_currently_in);
        if (daySessions.length === 0 && !hasLive) return;

        if (showDateHeader) {
            sessionRowsHtml += `
                <tr class="bg-slate-100/70">
                    <td colspan="4" class="px-3 py-1.5 text-[10px] font-bold font-mono text-slate-600 uppercase tracking-wide">${escapeWhHtml(dr.date)}</td>
                </tr>
            `;
        }

        daySessions.forEach(s => {
            sessionIdx += 1;
            completedCount += 1;
            sessionRowsHtml += `
                <tr class="border-t border-slate-100 bg-white">
                    <td class="px-3 py-2 font-mono font-semibold text-slate-700">${String(sessionIdx).padStart(2, '0')}</td>
                    <td class="px-3 py-2 font-mono font-semibold text-slate-800">${escapeWhHtml(s.in_time)}</td>
                    <td class="px-3 py-2 font-mono font-semibold text-slate-800">${escapeWhHtml(s.out_time)}</td>
                    <td class="px-3 py-2 font-mono font-bold text-slate-900 text-right">${escapeWhHtml(formatCompactDuration(s.duration_hours))}</td>
                </tr>
            `;
        });

        if (hasLive) {
            sessionIdx += 1;
            liveCount += 1;
            const liveInTime = dr.live_session_in || dr.first_in || '--';
            const liveDur = formatCompactDuration(dr.in_progress_hours || 0);
            sessionRowsHtml += `
                <tr class="border-t border-emerald-100 bg-emerald-50/70">
                    <td class="px-3 py-2 font-mono font-semibold text-slate-700">${String(sessionIdx).padStart(2, '0')}</td>
                    <td class="px-3 py-2 font-mono font-semibold text-slate-800">${escapeWhHtml(liveInTime)}</td>
                    <td class="px-3 py-2 font-semibold text-emerald-600">
                        <span class="inline-flex items-center gap-1.5"><span class="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>Live</span>
                    </td>
                    <td class="px-3 py-2 font-mono font-bold text-slate-900 text-right">${escapeWhHtml(liveDur)}</td>
                </tr>
            `;
        }
    });

    const sessionsSummaryText = liveCount > 0
        ? `${completedCount} completed • ${liveCount} live`
        : `${completedCount} completed`;

    body.innerHTML = `
        <div class="flex items-start justify-between gap-2 pb-4 mb-4 border-b border-slate-100">
            <div class="flex items-center gap-3 min-w-0">
                ${avatarHtml}
                <div class="min-w-0">
                    <div class="text-sm font-bold text-slate-900 truncate">${escapeWhHtml(emp.name || emp.employee_id)}</div>
                    <div class="text-[11px] font-mono text-orange-600 truncate">${escapeWhHtml(emp.employee_id)} <span class="text-slate-400">•</span> <span class="text-slate-500 font-sans">${escapeWhHtml(emp.department || 'General')}</span></div>
                </div>
            </div>
            <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-slate-100 text-slate-700 border border-slate-200 whitespace-nowrap shrink-0">${escapeWhHtml(emp.shift_name || 'General Shift')}</span>
        </div>

        <div class="mb-4">
            <div class="text-[11px] text-slate-500 mb-1">Net hours</div>
            <div class="flex items-baseline justify-between mb-2">
                <div>
                    <span class="text-lg font-bold text-slate-900 font-mono">${escapeWhHtml(formatWorkDuration(totHrs))}</span>
                    <span class="text-xs font-medium text-slate-400 ml-1">/ ${reqHrs}h</span>
                </div>
                <span class="text-sm font-bold font-mono ${pctColor}">${pct}%</span>
            </div>
            <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                <div class="h-full ${barFill} rounded-full transition-all duration-300" style="width: ${pct}%"></div>
            </div>
            <div class="text-right text-[11px] text-slate-500 mt-1.5">${escapeWhHtml(subNote)}</div>
        </div>

        <div class="grid grid-cols-2 divide-x divide-slate-200 border-y border-slate-100 py-2.5 mb-4 text-xs">
            <div class="flex items-center gap-2 pr-2">
                <i class="fa-solid fa-mug-hot text-orange-500 text-xs"></i>
                <span class="font-semibold text-orange-600">Breaks ${escapeWhHtml(formatMinutesHM(emp.break_minutes))}</span>
            </div>
            <div class="pl-3 text-right text-slate-600 font-medium">${sessionsSummaryText}</div>
        </div>

        <div class="rounded-xl border border-slate-200 overflow-hidden bg-white">
            <table class="w-full text-left text-[11px]">
                <thead class="bg-slate-50 text-slate-500 font-semibold border-b border-slate-200">
                    <tr>
                        <th class="px-3 py-2">Session</th>
                        <th class="px-3 py-2">In</th>
                        <th class="px-3 py-2">Out</th>
                        <th class="px-3 py-2 text-right">Duration</th>
                    </tr>
                </thead>
                <tbody>
                    ${sessionRowsHtml || `<tr><td colspan="4" class="px-3 py-4 text-center text-slate-400">No session records</td></tr>`}
                </tbody>
            </table>
        </div>
    `;

    panel.classList.remove('hidden');
}

function closeWhBreakdown() {
    window._selectedWhDomId = null;
    const panel = document.getElementById('whDetailPanel');
    if (panel) panel.classList.add('hidden');
    document.querySelectorAll('.wh-employee-row').forEach(row => {
        row.classList.remove('bg-orange-50/70', 'border-l-orange-500');
        row.classList.add('border-l-transparent');
    });
}

function exportWorkingHoursCSV() {
    const startDate = clampDateInputToToday(document.getElementById('whStartDate'), true) || getPktDateString(0);
    const endDate = clampDateInputToToday(document.getElementById('whEndDate'), true) || startDate;
    const search = document.getElementById('whSearchInput')?.value.trim() || '';
    const shift = document.getElementById('whShiftFilter')?.value || '';
    const params = new URLSearchParams({ start_date: startDate, end_date: endDate });
    if (search) params.set('search', search);
    if (shift) params.set('shift', shift);
    window.location.href = `/api/working-hours/export?${params.toString()}`;
}

document.addEventListener('click', function(e) {
    const btn = e.target.closest('button');
    if (!btn) return;
    const icon = btn.querySelector('i.fa-rotate, i.fa-rotate-right, i.fa-arrows-rotate');
    if (!icon) return;
    icon.classList.add('fa-spin');
    btn.classList.add('opacity-75');
    setTimeout(() => {
        icon.classList.remove('fa-spin');
        btn.classList.remove('opacity-75');
    }, 650);
    const title = (btn.getAttribute('title') || btn.innerText || '').toLowerCase();
    if (title.includes('refresh') || btn.innerText.trim().toLowerCase() === 'refresh') {
        showToast('Page data refreshed', 'info');
    }
});

document.addEventListener('DOMContentLoaded', function() {
    updateRoiCalc();
    initLandingTabsScrollspy();
    initSidebarHoverBehavior();
});

let _sidebarHoverCloseTimer = null;

function updateDesktopSidebarAutoHide(tabId) {
    const sidebar = document.getElementById('appSidebar');
    const trigger = document.getElementById('sidebarHoverTrigger');
    if (!sidebar) return;

    if (_sidebarHoverCloseTimer) {
        clearTimeout(_sidebarHoverCloseTimer);
        _sidebarHoverCloseTimer = null;
    }

    sidebar.classList.remove('sidebar-hover-open');

    if (tabId === 'dashboard') {
        sidebar.classList.remove('sidebar-auto-hide');
        if (trigger) {
            trigger.classList.remove('sidebar-trigger-active');
        }
    } else {
        sidebar.classList.add('sidebar-auto-hide');
        if (trigger) {
            trigger.classList.add('sidebar-trigger-active');
        }
    }
}

function initSidebarHoverBehavior() {
    const sidebar = document.getElementById('appSidebar');
    const trigger = document.getElementById('sidebarHoverTrigger');
    if (!sidebar || !trigger) return;

    const openHoverSidebar = () => {
        if (window.innerWidth < 768) return;
        if (!sidebar.classList.contains('sidebar-auto-hide')) return;
        if (_sidebarHoverCloseTimer) {
            clearTimeout(_sidebarHoverCloseTimer);
            _sidebarHoverCloseTimer = null;
        }
        sidebar.classList.add('sidebar-hover-open');
    };

    const scheduleCloseHoverSidebar = () => {
        if (window.innerWidth < 768) return;
        if (!sidebar.classList.contains('sidebar-auto-hide')) return;
        if (_sidebarHoverCloseTimer) clearTimeout(_sidebarHoverCloseTimer);
        _sidebarHoverCloseTimer = setTimeout(() => {
            sidebar.classList.remove('sidebar-hover-open');
        }, 180);
    };

    trigger.addEventListener('mouseenter', openHoverSidebar);
    trigger.addEventListener('click', openHoverSidebar);
    trigger.addEventListener('mouseleave', scheduleCloseHoverSidebar);
    sidebar.addEventListener('mouseenter', openHoverSidebar);
    sidebar.addEventListener('mouseleave', scheduleCloseHoverSidebar);

    // Reliable left-edge proximity detection even on fast cursor movement
    document.addEventListener('mousemove', (e) => {
        if (window.innerWidth < 768) return;
        if (!sidebar.classList.contains('sidebar-auto-hide')) return;
        if (e.clientX <= 20) {
            openHoverSidebar();
        } else if (sidebar.classList.contains('sidebar-hover-open') && e.clientX > 272) {
            scheduleCloseHoverSidebar();
        } else if (sidebar.classList.contains('sidebar-hover-open') && e.clientX <= 260) {
            if (_sidebarHoverCloseTimer) {
                clearTimeout(_sidebarHoverCloseTimer);
                _sidebarHoverCloseTimer = null;
            }
        }
    });
}
