// VisionAttend Enterprise SaaS Logic & State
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
    const token = localStorage.getItem('auth_token');
    if (token) {
        config = config || {};
        config.headers = config.headers || {};
        if (config.headers instanceof Headers) {
            if (!config.headers.has('Authorization')) {
                config.headers.set('Authorization', `Bearer ${token}`);
            }
        } else if (!config.headers['Authorization']) {
            config.headers['Authorization'] = `Bearer ${token}`;
        }
        args[1] = config;
    }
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
    const loginView = document.getElementById('loginView');
    const appRoot = document.getElementById('appRoot');
    const empPortal = document.getElementById('employeePortalView');
    if (loginView) {
        loginView.style.display = 'flex';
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

    if (role === 'hr') {
        if (navSettings) navSettings.classList.add('hidden');
        if (adminUserMgmt) adminUserMgmt.classList.add('hidden');
    } else {
        if (navSettings) navSettings.classList.remove('hidden');
        if (adminUserMgmt) adminUserMgmt.classList.remove('hidden');
    }
}

function showEmployeePortalView() {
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

    if (roleEl) {
        if (user.role === 'admin') {
            roleEl.innerText = 'Super Admin';
            roleEl.className = 'text-[10px] text-indigo-400 font-mono leading-tight';
        } else if (user.role === 'hr') {
            roleEl.innerText = 'HR Manager';
            roleEl.className = 'text-[10px] text-emerald-400 font-mono leading-tight';
        } else {
            roleEl.innerText = 'Staff Member';
            roleEl.className = 'text-[10px] text-cyan-400 font-mono leading-tight';
        }
    }
}

function routeByRole(user) {
    if (!user) {
        showLoginView();
        return;
    }
    if (user.role === 'employee') {
        stopDashboardIntervals();
        showEmployeePortalView();
        loadMyAttendance();
    } else {
        showAdminOrHrView(user.role);
        initAppAfterLogin();
        if (user.role === 'admin') {
            loadSystemUsers();
        }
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


// Digital Clock
function updateClock() {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('en-US', { hour12: false });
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
        if (data.profile) {
            const p = data.profile;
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

        if (data.today_record) {
            const tr = data.today_record;
            if (todayTimeEl) todayTimeEl.innerText = `Checked in at ${tr.time}`;
            if (todayLocEl) todayLocEl.innerText = `${tr.camera_name} • ${tr.confidence}% match`;
            if (todayIcon) {
                todayIcon.className = 'w-10 h-10 rounded-xl bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center justify-center text-lg';
                todayIcon.innerHTML = '<i class="fa-solid fa-circle-check"></i>';
            }
            if (kpiStatus) {
                kpiStatus.innerText = 'Present Today';
                kpiStatus.className = 'text-lg font-bold text-emerald-400';
            }
        } else {
            if (todayTimeEl) todayTimeEl.innerText = 'Not Marked Today';
            if (todayLocEl) todayLocEl.innerText = 'Walk in front of any camera';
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
        if (data.stats) {
            const kpiMonth = document.getElementById('empKpiMonth');
            const kpiTotal = document.getElementById('empKpiTotal');
            if (kpiMonth) kpiMonth.innerText = `${data.stats.days_present_this_month || 0} Days`;
            if (kpiTotal) kpiTotal.innerText = `${data.stats.total_days_present || 0} Days`;
        }

        // History logs table
        const logs = data.history || [];
        if (logs.length === 0) {
            tbody.innerHTML = `
                <tr>
                    <td colspan="6" class="py-10 text-center text-slate-500">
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
            html += `
                <tr class="hover:bg-slate-900/50 transition">
                    <td class="py-3 px-3 font-mono font-medium text-slate-300">${log.date}</td>
                    <td class="py-3 px-3 font-mono font-bold text-indigo-400">${log.time}</td>
                    <td class="py-3 px-3 text-slate-300">
                        <i class="fa-solid fa-video text-slate-500 text-[10px] mr-1"></i>
                        <span>${log.camera_name}</span>
                    </td>
                    <td class="py-3 px-3">
                        ${getCoveringBadge(log.covering_type)}
                    </td>
                    <td class="py-3 px-3">
                        <span class="px-2 py-0.5 rounded font-mono text-[11px] bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            ${log.confidence}% match
                        </span>
                    </td>
                    <td class="py-3 px-3 text-right">
                        ${snapImg ? `
                            <button onclick="openSnapshotModal('${snapImg}', 'Verified Check-in: ${log.date} ${log.time}', '${log.camera_name} • Confidence: ${log.confidence}%')" class="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] border border-slate-700 transition" title="View Snapshot">
                                <i class="fa-regular fa-image text-indigo-400"></i>
                                <span>Photo</span>
                            </button>
                        ` : `<span class="text-slate-600 text-[11px]">No photo</span>`}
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
    const password = document.getElementById('hrPassword').value;
    const errBox = document.getElementById('hrModalError');

    try {
        const res = await fetch('/api/users/hr', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                full_name: fullName,
                username: username,
                password: password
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
            }
        }
    } catch (e) {
        if (errBox) {
            errBox.innerText = "Network error: " + e.message;
            errBox.classList.remove('hidden');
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
            if (u.role === 'admin') {
                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/20 text-indigo-400 border border-indigo-500/30">Super Admin</span>`;
            } else if (u.role === 'hr') {
                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">HR Manager</span>`;
            } else {
                roleBadge = `<span class="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/30">Staff Employee</span>`;
            }

            const canDelete = u.username.toLowerCase() !== 'admin';
            html += `
                <tr class="hover:bg-slate-900/50 transition">
                    <td class="py-3 px-3 font-mono font-bold text-white">${u.username}</td>
                    <td class="py-3 px-3">${roleBadge}</td>
                    <td class="py-3 px-3 text-slate-300">${u.full_name || '--'}</td>
                    <td class="py-3 px-3 font-mono text-indigo-300">${u.employee_id || '<span class="text-slate-600 font-sans">System User</span>'}</td>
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
    events: 'Surveillance Movement Events',
    unknown: 'Unrecognized Visitors',
    employees: 'Staff Directory',
    settings: 'System Configuration'
};

function switchTab(tabId) {
    // If leaving cameras tab, pause video streams to save CPU and network
    if (currentTab === 'cameras' && tabId !== 'cameras') {
        document.querySelectorAll('.camera-feed-img').forEach(img => {
            img.dataset.streamSrc = img.src;
            img.src = '';
        });
    }

    currentTab = tabId;
    document.querySelectorAll('.nav-item').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(section => section.classList.add('hidden'));

    const navBtn = document.getElementById(`nav-${tabId}`);
    const section = document.getElementById(`tab-${tabId}`);
    const breadcrumb = document.getElementById('breadcrumbCurrent');

    if (navBtn) navBtn.classList.add('active');
    if (section) section.classList.remove('hidden');
    if (breadcrumb && tabTitles[tabId]) breadcrumb.innerText = tabTitles[tabId];

    if (tabId === 'dashboard') {
        loadStats();
    } else if (tabId === 'cameras') {
        loadCameras();
    } else if (tabId === 'attendance') {
        loadAttendanceLogs();
    } else if (tabId === 'events') {
        loadDetectionEvents();
    } else if (tabId === 'unknown') {
        loadUnknownFaces();
    } else if (tabId === 'employees') {
        loadEmployees();
    } else if (tabId === 'settings') {
        loadSettings();
    }
}

// Toast Notifications
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    const toast = document.createElement('div');
    const bgColors = {
        success: 'bg-emerald-600/95 text-white border-emerald-500/40',
        error: 'bg-rose-600/95 text-white border-rose-500/40',
        info: 'bg-indigo-600/95 text-white border-indigo-500/40',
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

        // Top KPI Cards
        const rateEl = document.getElementById('kpiAttendanceRate');
        const rateBar = document.getElementById('kpiRateBar');
        if (rateEl) rateEl.innerText = `${data.attendance_rate || 0}%`;
        if (rateBar) rateBar.style.width = `${Math.min(100, data.attendance_rate || 0)}%`;

        const presentEl = document.getElementById('kpiPresentCount');
        const totalStaffEl = document.getElementById('kpiTotalStaff');
        if (presentEl) presentEl.innerText = data.present_today || 0;
        if (totalStaffEl) totalStaffEl.innerText = data.total_employees || 0;

        const activeCamsEl = document.getElementById('kpiActiveCams');
        const totalCamsEl = document.getElementById('kpiTotalCams');
        if (activeCamsEl) activeCamsEl.innerText = data.active_cameras || 0;
        if (totalCamsEl) totalCamsEl.innerText = data.total_cameras || 3;

        const unknownCountEl = document.getElementById('kpiUnknownCount');
        if (unknownCountEl) unknownCountEl.innerText = data.unknown_today || 0;

        const alertCountEl = document.getElementById('kpiAlertCount');
        const alertSubEl = document.getElementById('kpiAlertSubtext');
        if (alertCountEl) alertCountEl.innerText = data.security_alerts_today || 0;
        if (alertSubEl) {
            alertSubEl.innerText = `${data.mask_alerts_today || 0} Mask Alert${(data.mask_alerts_today || 0) === 1 ? '' : 's'}`;
        }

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
            <div class="p-3 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-slate-700 transition flex items-center justify-between">
                <div class="flex items-center space-x-3">
                    <span class="w-2.5 h-2.5 rounded-full ${statusDot}"></span>
                    <div>
                        <div class="font-bold text-xs text-white tracking-wide">${cam.name}</div>
                        <div class="text-[10px] text-slate-400 font-mono truncate max-w-[280px]" title="${cam.rtsp_url}">
                            ${cam.rtsp_url === '0' ? 'Local USB Webcam' : cam.rtsp_url}
                        </div>
                    </div>
                </div>
                <div class="flex items-center space-x-3">
                    <span class="px-2.5 py-1 rounded-full text-[10px] font-mono font-bold ${isOnline ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-400'}">
                        ${statusLabel}
                    </span>
                    <button onclick="switchTab('cameras')" class="px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-indigo-600 text-slate-300 hover:text-white border border-slate-700/60 text-[11px] font-medium transition flex items-center space-x-1">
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
        <div class="p-2.5 rounded-xl bg-slate-950/60 border ${isMask ? 'border-rose-500/30 bg-rose-950/10' : 'border-slate-800/80'} hover:border-slate-700 transition flex items-center justify-between text-xs">
            <div class="flex items-center space-x-3">
                <img src="${snapUrl}" class="w-10 h-10 rounded-lg object-cover ${isMask ? 'border border-rose-500/40' : 'border border-amber-500/30'} shadow-sm" alt="Unknown" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' width=\\'40\\' height=\\'40\\'><rect fill=\\'%231e293b\\' width=\\'40\\' height=\\'40\\'/></svg>'">
                <div>
                    <div class="font-bold ${isMask ? 'text-rose-300' : 'text-amber-300'} flex items-center space-x-1.5">
                        <span>Unknown Visitor</span>
                        ${badgeTag}
                    </div>
                    <div class="text-[10px] text-slate-400 font-mono flex items-center space-x-1.5">
                        <span>${u.camera_name}</span>
                        <span>•</span>
                        <span>${u.time}</span>
                    </div>
                </div>
            </div>
            <button onclick="quickEnrollUnknown('${u.snapshot_path}')" class="px-2.5 py-1 bg-amber-600/20 hover:bg-amber-600 text-amber-300 hover:text-white border border-amber-500/30 rounded-lg text-[11px] font-medium transition flex items-center space-x-1">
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
        <div class="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-slate-700 transition flex items-center justify-between text-xs">
            <div class="flex items-center space-x-3">
                ${snapUrl ? `
                    <img src="${snapUrl}" class="w-9 h-9 rounded-lg object-cover border border-slate-700 shadow-sm" alt="${ev.employee_name}" onerror="this.style.display='none'">
                ` : `
                    <div class="w-9 h-9 rounded-lg bg-slate-800 flex items-center justify-center text-slate-400 text-xs">
                        <i class="fa-solid fa-user"></i>
                    </div>
                `}
                <div>
                    <div class="font-bold text-white tracking-tight flex items-center">
                        <span>${ev.employee_name}</span>
                        ${covBadge}
                    </div>
                    <div class="text-[10px] text-slate-400 font-mono flex items-center space-x-1.5">
                        <span class="text-indigo-400 font-medium">${ev.employee_id}</span>
                        <span>•</span>
                        <span>${ev.camera_name}</span>
                    </div>
                </div>
            </div>
            <div class="text-right">
                <span class="font-mono text-slate-300 font-medium">${ev.time}</span>
                <div class="text-[10px] text-emerald-400 font-medium font-mono">${ev.confidence}% match</div>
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
            btn.classList.remove('bg-indigo-600', 'text-white');
            btn.classList.add('text-slate-400');
        }
    });

    if (mode === 'single') {
        grid.className = 'grid grid-cols-1 gap-6 max-w-5xl mx-auto';
        if (btnSingle) {
            btnSingle.classList.add('bg-indigo-600', 'text-white');
            btnSingle.classList.remove('text-slate-400');
        }
    } else if (mode === 'grid') {
        grid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3 gap-5';
        if (btnGrid) {
            btnGrid.classList.add('bg-indigo-600', 'text-white');
            btnGrid.classList.remove('text-slate-400');
        }
    } else { // 'large' (default)
        grid.className = 'grid grid-cols-1 xl:grid-cols-2 gap-6';
        if (btnLarge) {
            btnLarge.classList.add('bg-indigo-600', 'text-white');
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
                    <button onclick="switchTab('settings')" class="text-xs text-indigo-400 hover:text-indigo-300 flex items-center space-x-1">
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
        const dateVal = document.getElementById('filterDate').value;
        const searchVal = document.getElementById('searchAttendance').value;
        
        let url = '/api/attendance?';
        if (dateVal) url += `date=${encodeURIComponent(dateVal)}&`;
        if (searchVal) url += `search=${encodeURIComponent(searchVal)}&`;

        const res = await fetch(url);
        const logs = await res.json();
        const tbody = document.getElementById('attendanceTableBody');

        if (logs.length === 0) {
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
            const snapUrl = log.snapshot_image || (log.snapshot_path ? `/snapshots/${log.snapshot_path}` : '');
            html += `
            <tr class="hover:bg-slate-800/30 transition">
                <td class="px-5 py-3.5">
                    ${snapUrl ? `
                        <img src="${snapUrl}" class="w-10 h-10 object-cover rounded-lg border border-slate-700 shadow-sm" alt="Snapshot" onerror="this.style.display='none'">
                    ` : `
                        <div class="w-10 h-10 rounded-lg bg-slate-800 flex items-center justify-center text-slate-500 text-xs">
                            <i class="fa-solid fa-user"></i>
                        </div>
                    `}
                </td>
                <td class="px-5 py-3.5 font-bold text-white">${log.employee_name}</td>
                <td class="px-5 py-3.5 font-mono text-indigo-400 font-semibold">${log.employee_id}</td>
                <td class="px-5 py-3.5 text-slate-300">
                    <span class="inline-flex items-center space-x-1.5">
                        <i class="fa-solid fa-video text-slate-500 text-[10px]"></i>
                        <span>${log.camera_name}</span>
                    </span>
                </td>
                <td class="px-5 py-3.5">
                    ${getCoveringBadge(log.covering_type)}
                </td>
                <td class="px-5 py-3.5 text-slate-400 font-mono">${log.date}</td>
                <td class="px-5 py-3.5 text-slate-200 font-mono font-bold">${log.time}</td>
                <td class="px-5 py-3.5">
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30">
                        ${log.confidence}% match
                    </span>
                </td>
                <td class="px-5 py-3.5">
                    <span class="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-950/80 text-emerald-300 border border-emerald-800/80">
                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5"></span>
                        Verified Present
                    </span>
                </td>
                <td class="px-5 py-3.5 text-right">
                    <button onclick="deleteAttendance(${log.id})" class="text-slate-500 hover:text-rose-400 p-1.5 rounded-lg hover:bg-slate-800/80 transition" title="Delete Record">
                        <i class="fa-regular fa-trash-can text-xs"></i>
                    </button>
                </td>
            </tr>
            `;
        });
        tbody.innerHTML = html;
    } catch (e) {
        console.error("Error loading attendance:", e);
    }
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

// --- TAB: SURVEILLANCE EVENTS (PASSAGE & RE-DETECTIONS) ---
let eventsDebounceTimeout = null;

async function loadDetectionEvents() {
    try {
        const dateInput = document.getElementById('filterEventsDate');
        const searchInput = document.getElementById('searchEvents');
        const dateVal = dateInput ? dateInput.value : '';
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
                ? `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-emerald-950/80 text-emerald-300 border border-emerald-800/80"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400 mr-1.5"></span>First Check-In</span>`
                : `<span class="inline-flex items-center px-2 py-0.5 rounded text-[10px] font-medium bg-indigo-950/80 text-indigo-300 border border-indigo-800/80"><span class="w-1.5 h-1.5 rounded-full bg-indigo-400 mr-1.5"></span>Re-detection / Passage</span>`;

            const rowClass = ev.is_alert === 1 ? 'bg-rose-950/20 border-l-2 border-rose-500 hover:bg-rose-950/30' : 'hover:bg-slate-800/30';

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
                <td class="px-5 py-3 font-bold text-white">${ev.employee_name}</td>
                <td class="px-5 py-3 font-mono text-indigo-400 font-semibold">${ev.employee_id}</td>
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
                    <span class="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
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
                        <button onclick="quickEnrollUnknown('${u.snapshot_path}')" class="flex-1 bg-indigo-600/80 hover:bg-indigo-600 text-white text-[10px] py-1 px-1.5 rounded-lg font-medium transition flex items-center justify-center space-x-1 shadow-sm" title="Register as a brand new employee">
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

        employeesMap = {};
        if (employees.length === 0) {
            grid.innerHTML = `
                <div class="col-span-full text-center py-16 saas-card">
                    <i class="fa-solid fa-user-group text-3xl mb-3 text-slate-600"></i>
                    <h4 class="text-sm font-semibold text-slate-300">No staff registered yet</h4>
                    <p class="text-xs text-slate-500 mb-4">Enroll your first staff member with multi-angle face photos.</p>
                    <button type="button" onclick="openEnrollModal()" class="bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-4 py-2 rounded-lg font-medium shadow transition">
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
            const faceCount = emp.face_count || 1;
            html += `
            <div class="saas-card p-4 flex flex-col items-center text-center relative group">
                <button type="button" onclick="deleteStaff('${emp.employee_id}')" class="absolute top-3 right-3 text-slate-500 hover:text-rose-400 transition" title="Delete Staff">
                    <i class="fa-regular fa-trash-can text-xs"></i>
                </button>
                
                <div class="w-20 h-20 rounded-full overflow-hidden border-2 border-indigo-500/40 mb-3 shadow-md relative">
                    ${photoUrl ? `
                        <img src="${photoUrl}" class="w-full h-full object-cover" alt="${emp.name}" onerror="this.src='data:image/svg+xml;utf8,<svg xmlns=\\'http://www.w3.org/2000/svg\\' viewBox=\\'0 0 24 24\\' fill=\\'%2364748b\\'><path d=\\'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z\\'/></svg>'">
                    ` : `
                        <div class="w-full h-full bg-slate-800 flex items-center justify-center text-slate-500">
                            <i class="fa-solid fa-user text-2xl"></i>
                        </div>
                    `}
                </div>

                <h4 class="font-bold text-sm text-white mb-0.5">${emp.name}</h4>
                <p class="text-xs font-mono text-indigo-400 font-semibold mb-1">${emp.employee_id}</p>
                <div class="flex items-center space-x-1.5 mb-2.5">
                    <span class="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700/60">
                        ${emp.department || 'General'}
                    </span>
                    <span class="text-[11px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30 font-semibold">
                        <i class="fa-solid fa-camera mr-1 text-[10px]"></i>${faceCount} ${faceCount === 1 ? 'Angle' : 'Angles'}
                    </span>
                </div>

                ${emp.login_username ? `
                    <div class="w-full mb-2 p-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between text-[11px]">
                        <span class="text-emerald-400 font-mono truncate text-left" title="Portal Username: ${emp.login_username}"><i class="fa-solid fa-key text-[10px] mr-1"></i>${emp.login_username}</span>
                        <button type="button" onclick="openSetEmployeeLoginModal('${emp.employee_id}')" class="text-slate-400 hover:text-white ml-1 shrink-0 p-1" title="Edit Portal Password">
                            <i class="fa-solid fa-pen-to-square"></i>
                        </button>
                    </div>
                ` : `
                    <button type="button" onclick="openSetEmployeeLoginModal('${emp.employee_id}')" class="w-full mb-2 text-xs py-1 px-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-indigo-300 border border-indigo-500/30 transition flex items-center justify-center space-x-1.5 shadow-sm">
                        <i class="fa-solid fa-user-lock text-[10px]"></i>
                        <span>Create Portal Login</span>
                    </button>
                `}

                <button type="button" onclick="openManageFacesModal('${emp.employee_id}')" class="w-full text-xs py-1.5 px-3 bg-slate-800/80 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 transition flex items-center justify-center space-x-1.5 mb-2 shadow-sm">
                    <i class="fa-solid fa-camera-rotate text-indigo-400"></i>
                    <span>Manage / Add Angles</span>
                </button>
                
                <div class="w-full border-t border-slate-800/80 pt-2 text-[10px] text-slate-500">
                    Enrolled: ${emp.created_at ? emp.created_at.split(' ')[0] : 'Recently'}
                </div>
            </div>
            `;
        });
        grid.innerHTML = html;
    } catch (e) {
        console.error("Error loading employees:", e);
    }
}

async function deleteStaff(empId) {
    if (!confirm(`Are you sure you want to delete staff ID ${empId}?`)) return;
    try {
        const res = await fetch(`/api/employees/${empId}`, { method: 'DELETE' });
        if (res.ok) {
            showToast(`Deleted employee ${empId}`, 'info');
            loadEmployees();
            loadStats();
        }
    } catch (e) {
        showToast("Error deleting employee", 'error');
    }
}

// --- MULTI-PHOTO ENROLLMENT & WEBCAM ---
function setPhotoSource(mode) {
    const uploadBtn = document.getElementById('srcBtn-upload');
    const webcamBtn = document.getElementById('srcBtn-webcam');
    const uploadSec = document.getElementById('uploadInputSection');
    const webcamSec = document.getElementById('webcamSection');

    if (mode === 'upload') {
        uploadBtn.className = 'px-2.5 py-0.5 rounded text-[11px] font-medium bg-indigo-600 text-white transition';
        webcamBtn.className = 'px-2.5 py-0.5 rounded text-[11px] font-medium bg-slate-800 text-slate-300 hover:text-white transition';
        uploadSec.classList.remove('hidden');
        webcamSec.classList.add('hidden');
        stopWebcam();
    } else {
        webcamBtn.className = 'px-2.5 py-0.5 rounded text-[11px] font-medium bg-indigo-600 text-white transition';
        uploadBtn.className = 'px-2.5 py-0.5 rounded text-[11px] font-medium bg-slate-800 text-slate-300 hover:text-white transition';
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
        <div class="relative w-14 h-14 rounded-lg overflow-hidden border border-indigo-500/50 shadow group shrink-0">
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

function openEnrollModal() {
    const modal = document.getElementById('enrollModal');
    if (modal) {
        modal.classList.remove('hidden');
        modal.style.display = 'flex';
    }
    document.getElementById('enrollForm')?.reset();
    clearSelectedPhotos();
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
        return;
    }

    const formData = new FormData();
    formData.append('name', name);
    formData.append('employee_id', empId);
    formData.append('department', dept);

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
            <div class="relative rounded-xl overflow-hidden border border-slate-700 bg-slate-900 shadow group aspect-square flex items-center justify-center">
                <img src="/faces/${f.photo_path}" class="w-full h-full object-cover">
                <button onclick="deleteFaceSample(${f.id})" class="absolute top-1.5 right-1.5 w-6 h-6 bg-rose-600/90 hover:bg-rose-600 text-white rounded-full flex items-center justify-center text-xs shadow transition" title="Delete this face angle">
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
    try {
        const resSys = await fetch('/api/settings');
        const settings = await resSys.json();
        document.getElementById('cfgDetectorThresh').value = settings.detector_score_threshold;
        document.getElementById('cfgCosineThresh').value = settings.cosine_threshold;
        document.getElementById('cfgCooldown').value = settings.cooldown_minutes;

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

        const resCam = await fetch('/api/cameras');
        const cameras = await resCam.json();
        const container = document.getElementById('cameraConfigList');

        let html = '';
        cameras.forEach(cam => {
            html += `
            <div class="bg-slate-950/80 border border-slate-800/80 p-4 rounded-xl space-y-3">
                <div class="flex items-center justify-between">
                    <span class="text-xs font-bold text-white uppercase font-mono tracking-wider">${cam.id}</span>
                    <div class="flex items-center space-x-3">
                        <label class="flex items-center space-x-2 text-xs text-slate-300 cursor-pointer">
                            <input type="checkbox" id="cam-enable-${cam.id}" ${cam.is_enabled ? 'checked' : ''} class="rounded bg-slate-900 border-slate-700 text-indigo-600 focus:ring-0">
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
                    <button type="button" onclick="saveSingleCamera('${cam.id}')" class="bg-indigo-600 hover:bg-indigo-500 text-white text-xs px-3.5 py-1.5 rounded-lg transition font-medium shadow-sm">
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
    const nextNum = document.querySelectorAll('#cameraConfigList > div').length + 1;
    const name = prompt(`Enter camera name (e.g. Camera ${nextNum} - Office):`, `Camera ${nextNum}`);
    if (!name) return;
    const defaultUrl = `rtsp://admin:12345abc@119.156.138.49:5554/cam/realmonitor?channel=${nextNum}&subtype=1`;
    const rtsp_url = prompt(`Enter RTSP URL for ${name}:`, defaultUrl);
    if (rtsp_url === null) return;
    
    try {
        const res = await fetch('/api/cameras', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                id: `cam_${nextNum}`,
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
    const name = document.getElementById(`cam-name-${camId}`).value.trim();
    const url = document.getElementById(`cam-url-${camId}`).value.trim();
    const enabled = document.getElementById(`cam-enable-${camId}`).checked ? 1 : 0;
    const skip = parseInt(document.getElementById(`cam-skip-${camId}`).value);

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
            showToast(`Camera ${name} updated and stream restarted!`, 'success');
            loadStats();
        }
    } catch (e) {
        showToast("Error updating camera", 'error');
    }
}

async function saveSettings(event) {
    event.preventDefault();
    const detThresh = document.getElementById('cfgDetectorThresh').value;
    const cosThresh = document.getElementById('cfgCosineThresh').value;
    const cooldown = document.getElementById('cfgCooldown').value;

    try {
        const res = await fetch('/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                detector_score_threshold: detThresh,
                cosine_threshold: cosThresh,
                cooldown_minutes: cooldown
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
        if (dot) dot.className = "w-2 h-2 rounded-full bg-indigo-400 animate-spin";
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
            descEl.innerHTML = `<span class="w-2 h-2 rounded-full ${isSyncing ? 'bg-indigo-400 animate-spin' : 'bg-emerald-400'}"></span><span class="text-emerald-400">${isSyncing ? 'Syncing...' : 'Connected & Online'}</span>`;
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
    resultBox.classList.add('bg-indigo-500/10', 'border', 'border-indigo-500/30', 'text-indigo-300');
    resultBox.innerHTML = `<i class="fa-solid fa-spinner fa-spin mr-1.5"></i> Testing connection to Supabase cloud...`;

    try {
        const res = await fetch('/api/sync/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ url, key })
        });
        const data = await res.json();
        resultBox.classList.remove('bg-indigo-500/10', 'border-indigo-500/30', 'text-indigo-300');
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
        resultBox.classList.remove('bg-indigo-500/10', 'border-indigo-500/30', 'text-indigo-300');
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

function initAppAfterLogin() {
    const today = new Date().toISOString().split('T')[0];
    const filterDate = document.getElementById('filterDate');
    if (filterDate && !filterDate.value) filterDate.value = today;
    const filterEvents = document.getElementById('filterEventsDate');
    if (filterEvents && !filterEvents.value) filterEvents.value = today;
    const filterUnknown = document.getElementById('filterUnknownDate');
    if (filterUnknown && !filterUnknown.value) filterUnknown.value = today;

    // Start on Executive Overview
    switchTab('dashboard');
    startDashboardIntervals();
}

// Initial Boot & Authentication Gate
document.addEventListener('DOMContentLoaded', async () => {
    const isAuthed = await checkAuth();
    if (isAuthed) {
        initAppAfterLogin();
    }
});

