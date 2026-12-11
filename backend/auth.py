import hashlib
import secrets
from datetime import datetime, timedelta
from typing import Optional, Tuple, Dict, Any, List
from backend.database import get_connection, get_pkt_now


def hash_password(password: str, salt: Optional[str] = None) -> Tuple[str, str]:
    """Hashes password with PBKDF2-HMAC-SHA256 and 120,000 rounds."""
    if not salt:
        salt = secrets.token_hex(16)
    hashed = hashlib.pbkdf2_hmac(
        'sha256',
        password.encode('utf-8'),
        salt.encode('utf-8'),
        120_000
    ).hex()
    return hashed, salt


def verify_password(password: str, salt: str, expected_hash: str) -> bool:
    """Verifies a plain-text password against stored salt and hash."""
    hashed, _ = hash_password(password, salt)
    return secrets.compare_digest(hashed, expected_hash)


def init_auth_tables():
    """Initializes users and sessions tables in SQLite with role-based access control."""
    conn = get_connection()
    cursor = conn.cursor()

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        role TEXT DEFAULT 'admin',
        full_name TEXT DEFAULT 'Administrator',
        employee_id TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        role TEXT DEFAULT 'admin',
        employee_id TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)

    cursor.execute("""
    CREATE TABLE IF NOT EXISTS password_reset_codes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        username TEXT NOT NULL,
        email TEXT NOT NULL,
        code TEXT NOT NULL,
        used INTEGER DEFAULT 0,
        expires_at TIMESTAMP NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
    """)

    # Migrations for existing databases
    try:
        cursor.execute("ALTER TABLE users ADD COLUMN employee_id TEXT DEFAULT NULL")
    except Exception:
        pass

    try:
        cursor.execute("ALTER TABLE user_sessions ADD COLUMN employee_id TEXT DEFAULT NULL")
    except Exception:
        pass

    try:
        cursor.execute("ALTER TABLE users ADD COLUMN company_id TEXT DEFAULT NULL")
    except Exception:
        pass

    try:
        cursor.execute("ALTER TABLE user_sessions ADD COLUMN company_id TEXT DEFAULT NULL")
    except Exception:
        pass

    try:
        cursor.execute("ALTER TABLE users ADD COLUMN email TEXT DEFAULT NULL")
    except Exception:
        pass

    conn.commit()
    conn.close()

    ensure_default_admin()


def ensure_default_admin():
    """Ensures at least one default administrator account exists (admin / digitalsoft) with super_admin privileges."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, role FROM users WHERE username = 'admin' LIMIT 1")
    user = cursor.fetchone()

    if not user:
        p_hash, salt = hash_password("digitalsoft")
        cursor.execute("""
        INSERT INTO users (username, password_hash, salt, role, full_name, employee_id, company_id)
        VALUES (?, ?, ?, 'super_admin', 'System Super Administrator', NULL, NULL)
        """, ("admin", p_hash, salt))
        conn.commit()
        print(" -> [Auth] Initialized default super admin account: Username: 'admin'")
    elif user["role"] == "admin":
        cursor.execute("UPDATE users SET role = 'super_admin' WHERE id = ?", (user["id"],))
        conn.commit()

    conn.close()


def authenticate_user(username: str, password: str) -> Optional[Dict[str, Any]]:
    """Authenticates username and password; returns user dict if valid."""
    username = username.strip().lower()
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE LOWER(username) = ?", (username,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None

    if verify_password(password, row["salt"], row["password_hash"]):
        emp_id = None
        try:
            emp_id = row["employee_id"]
        except Exception:
            pass

        company_id = None
        try:
            company_id = row["company_id"]
        except Exception:
            pass

        return {
            "id": row["id"],
            "username": row["username"],
            "role": row["role"],
            "full_name": row["full_name"],
            "employee_id": emp_id,
            "company_id": company_id
        }
    return None


def create_session(user_id: int, username: str, role: str = "admin", employee_id: Optional[str] = None, company_id: Optional[str] = None, days_valid: int = 7) -> str:
    """Creates a cryptographically secure session token valid for days_valid days."""
    token = secrets.token_urlsafe(36)
    expires_at = (get_pkt_now() + timedelta(days=days_valid)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO user_sessions (token, user_id, username, role, employee_id, company_id, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (token, user_id, username, role, employee_id, company_id, expires_at))
    conn.commit()
    conn.close()

    return token


def verify_session(token: str) -> Optional[Dict[str, Any]]:
    """Checks if token is valid and unexpired. Returns user session info or None."""
    if not token:
        return None

    now_str = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT s.token, s.user_id, s.username, s.role, s.employee_id, s.company_id, s.expires_at, u.full_name
    FROM user_sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.token = ? AND s.expires_at > ?
    """, (token, now_str))
    row = cursor.fetchone()
    conn.close()

    if row:
        emp_id = None
        try:
            emp_id = row["employee_id"]
        except Exception:
            pass

        comp_id = None
        try:
            comp_id = row["company_id"]
        except Exception:
            pass

        return {
            "token": row["token"],
            "user_id": row["user_id"],
            "username": row["username"],
            "role": row["role"],
            "full_name": row["full_name"],
            "employee_id": emp_id,
            "company_id": comp_id,
            "expires_at": row["expires_at"]
        }
    return None


def delete_session(token: str):
    """Logs out by deleting the session token."""
    if not token:
        return
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM user_sessions WHERE token = ?", (token,))
    conn.commit()
    conn.close()


def change_user_password(user_id: int, current_pass: str, new_pass: str) -> Tuple[bool, str]:
    """Allows user to change password after verifying current password."""
    if len(new_pass) < 6:
        return False, "New password must be at least 6 characters long."

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT password_hash, salt FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()

    if not row:
        conn.close()
        return False, "User not found."

    if not verify_password(current_pass, row["salt"], row["password_hash"]):
        conn.close()
        return False, "Current password is incorrect."

    new_hash, new_salt = hash_password(new_pass)
    cursor.execute("""
    UPDATE users SET password_hash = ?, salt = ? WHERE id = ?
    """, (new_hash, new_salt, user_id))

    # Invalidate other sessions for security
    cursor.execute("DELETE FROM user_sessions WHERE user_id = ?", (user_id,))

    conn.commit()
    conn.close()
    return True, "Password changed successfully. Please login again with your new password."


# --- User & Account Management (Admin & HR operations) ---

def create_user(username: str, password: str, role: str = "hr", full_name: str = "", employee_id: Optional[str] = None, company_id: Optional[str] = "default-company", email: Optional[str] = None) -> Tuple[bool, str, Optional[int]]:
    """Creates a new user (HR or Employee) with hashed credentials."""
    username = username.strip().lower()
    clean_email = (email or "").strip().lower() or None
    if not username:
        return False, "Username is required.", None
    if len(password) < 6:
        return False, "Password must be at least 6 characters.", None

    if role not in ["admin", "hr", "employee"]:
        return False, f"Invalid role: {role}", None

    conn = get_connection()
    cursor = conn.cursor()

    # Check if username exists
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = ?", (username,))
    if cursor.fetchone():
        conn.close()
        return False, f"Username '{username}' is already in use.", None

    # Check if email is already used by another account
    if clean_email:
        cursor.execute("SELECT id, username FROM users WHERE LOWER(email) = ?", (clean_email,))
        existing_em = cursor.fetchone()
        if existing_em:
            conn.close()
            return False, f"Email '{clean_email}' is already registered to account '{existing_em['username']}'.", None

    # If employee_id is specified, check if this employee already has an account
    if employee_id:
        cursor.execute("SELECT id, username FROM users WHERE employee_id = ?", (employee_id.strip().upper(),))
        existing = cursor.fetchone()
        if existing:
            conn.close()
            return False, f"An account ({existing['username']}) already exists for Employee {employee_id}.", None

    p_hash, salt = hash_password(password)
    clean_emp_id = employee_id.strip().upper() if employee_id else None
    clean_cid = (company_id or "default-company").strip()

    cursor.execute("""
    INSERT INTO users (username, password_hash, salt, role, full_name, employee_id, company_id, email)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """, (username, p_hash, salt, role, full_name or username.title(), clean_emp_id, clean_cid, clean_email))
    conn.commit()
    new_id = cursor.lastrowid
    conn.close()

    return True, f"Account for {username} ({role.upper()}) created successfully.", new_id


def set_employee_credentials(employee_id: str, username: str, password: str, full_name: str = "", company_id: Optional[str] = None) -> Tuple[bool, str]:
    """Creates or updates portal credentials for a specific employee."""
    employee_id = employee_id.strip().upper()
    username = username.strip().lower()

    if not company_id:
        conn_temp = get_connection()
        cur_t = conn_temp.cursor()
        cur_t.execute("SELECT company_id FROM employees WHERE employee_id = ?", (employee_id,))
        emp_r = cur_t.fetchone()
        conn_temp.close()
        company_id = emp_r["company_id"] if emp_r and emp_r["company_id"] else "default-company"

    if not username or not password:
        return False, "Username and password cannot be empty."
    if len(password) < 6:
        return False, "Password must be at least 6 characters."

    conn = get_connection()
    cursor = conn.cursor()

    # Check if this username is taken by a DIFFERENT user
    cursor.execute("SELECT id, employee_id FROM users WHERE LOWER(username) = ?", (username,))
    existing_user = cursor.fetchone()
    if existing_user and existing_user["employee_id"] != employee_id:
        conn.close()
        return False, f"Username '{username}' is already taken by another account."

    # Check if this employee already has an account
    cursor.execute("SELECT id FROM users WHERE employee_id = ?", (employee_id,))
    emp_user = cursor.fetchone()

    p_hash, salt = hash_password(password)

    if emp_user:
        # Update existing employee account
        cursor.execute("""
        UPDATE users 
        SET username = ?, password_hash = ?, salt = ?, full_name = ?, company_id = ?
        WHERE id = ?
        """, (username, p_hash, salt, full_name or username.title(), company_id, emp_user["id"]))
        cursor.execute("DELETE FROM user_sessions WHERE user_id = ?", (emp_user["id"],))
        conn.commit()
        conn.close()
        return True, f"Credentials updated for Employee {employee_id} ({username})."
    else:
        # Insert new employee account
        cursor.execute("""
        INSERT INTO users (username, password_hash, salt, role, full_name, employee_id, company_id)
        VALUES (?, ?, ?, 'employee', ?, ?, ?)
        """, (username, p_hash, salt, full_name or username.title(), employee_id, company_id))
        conn.commit()
        conn.close()
        return True, f"Portal access created for Employee {employee_id} ({username})."


def list_users(role_filter: Optional[str] = None, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Returns list of users without revealing password hashes."""
    conn = get_connection()
    cursor = conn.cursor()

    query = """
    SELECT u.id, u.username, u.role, u.full_name, u.employee_id, u.company_id, u.email, u.created_at,
           e.department, e.photo_path
    FROM users u
    LEFT JOIN employees e
      ON u.employee_id = e.employee_id
     AND COALESCE(u.company_id, 'default-company') = COALESCE(e.company_id, 'default-company')
    """
    where_clauses = []
    params = []
    if role_filter:
        where_clauses.append("u.role = ?")
        params.append(role_filter)
    if company_id:
        where_clauses.append("u.company_id = ?")
        params.append(company_id)

    if where_clauses:
        query += " WHERE " + " AND ".join(where_clauses)

    query += " ORDER BY CASE u.role WHEN 'super_admin' THEN 1 WHEN 'admin' THEN 1 WHEN 'company_admin' THEN 2 WHEN 'hr' THEN 3 ELSE 4 END, u.id ASC"

    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]


def delete_user(user_id: int, company_id: Optional[str] = None) -> Tuple[bool, str]:
    """Deletes a user account. Cannot delete primary admin or users outside the tenant."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT username, role, company_id FROM users WHERE id = ?", (user_id,))
    user = cursor.fetchone()

    if not user:
        conn.close()
        return False, "User not found."

    if user["username"].lower() == "admin" or user["role"] == "super_admin":
        conn.close()
        return False, "Cannot delete the primary administrator account."

    if company_id and user["company_id"] != company_id:
        conn.close()
        return False, "Access denied: user belongs to a different company."

    cursor.execute("DELETE FROM user_sessions WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM users WHERE id = ?", (user_id,))
    conn.commit()
    conn.close()
    return True, f"User account '{user['username']}' deleted successfully."


def get_user_by_employee_id(employee_id: str) -> Optional[Dict[str, Any]]:
    """Checks if an employee has a login account."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, username, role, full_name, created_at FROM users WHERE employee_id = ?", (employee_id.strip().upper(),))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def is_username_taken(username: str) -> bool:
    """Checks if a username is already taken by any user."""
    if not username:
        return False
    conn = get_connection()
    c = conn.cursor()
    c.execute("SELECT id FROM users WHERE LOWER(username) = ?", (username.strip().lower(),))
    row = c.fetchone()
    conn.close()
    return row is not None


def create_company_admin_user(company_id: str, username: str, password: str, full_name: str = "Company Admin") -> Tuple[bool, str]:
    """Registers a new administrative user assigned strictly to a specific company."""
    username = username.strip().lower()
    if len(username) < 3:
        return False, "Username must be at least 3 characters long."
    if len(password) < 6:
        return False, "Password must be at least 6 characters long."

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM users WHERE LOWER(username) = ?", (username,))
    if cursor.fetchone():
        conn.close()
        return False, f"Username '{username}' is already in use."

    p_hash, salt = hash_password(password)
    cursor.execute("""
    INSERT INTO users (username, password_hash, salt, role, full_name, company_id)
    VALUES (?, ?, ?, 'company_admin', ?, ?)
    """, (username, p_hash, salt, full_name.strip(), company_id))
    conn.commit()
    conn.close()
    return True, f"Admin account '{username}' successfully created."


def find_user_for_password_reset(identifier: str) -> Tuple[Optional[Dict[str, Any]], str]:
    """Finds a user by username, personal email (users.email), or registered company contact_email. Returns (user_dict, target_email)."""
    ident = (identifier or "").strip().lower()
    if not ident:
        return None, ""

    conn = get_connection()
    cursor = conn.cursor()

    # 1. Try matching by exact username OR personal user email
    cursor.execute("""
        SELECT u.id, u.username, u.role, u.company_id, u.email AS user_email, c.contact_email
        FROM users u
        LEFT JOIN companies c ON u.company_id = c.id
        WHERE LOWER(u.username) = ?
           OR (u.email IS NOT NULL AND LOWER(u.email) = ?)
        LIMIT 1
    """, (ident, ident))
    row = cursor.fetchone()

    # 2. If not found and looks like an email, fallback to company contact_email (prioritizing company_admin/admin)
    if not row and "@" in ident:
        cursor.execute("""
            SELECT u.id, u.username, u.role, u.company_id, u.email AS user_email, c.contact_email
            FROM users u
            INNER JOIN companies c ON u.company_id = c.id
            WHERE LOWER(c.contact_email) = ?
            ORDER BY CASE WHEN u.role IN ('company_admin', 'admin') THEN 0 ELSE 1 END, u.id ASC
            LIMIT 1
        """, (ident,))
        row = cursor.fetchone()

    conn.close()
    if not row:
        return None, ""

    user_dict = dict(row)
    # Prefer user's personal email; fallback to company contact_email only if user has no personal email
    target_email = (user_dict.get("user_email") or "").strip() or (user_dict.get("contact_email") or "").strip()
    if not target_email and "@" in ident:
        target_email = ident
    return user_dict, target_email


def create_password_reset_code(user_id: int, username: str, email: str) -> str:
    """Generates a 6-digit OTP code valid for 15 minutes and invalidates older codes for this user."""
    code = f"{secrets.randbelow(900000) + 100000}"
    expires_at = (get_pkt_now() + timedelta(minutes=15)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE password_reset_codes SET used = 1 WHERE user_id = ? AND used = 0", (user_id,))
    cursor.execute("""
        INSERT INTO password_reset_codes (user_id, username, email, code, used, expires_at)
        VALUES (?, ?, ?, ?, 0, ?)
    """, (user_id, username, email, code, expires_at))
    conn.commit()
    conn.close()
    return code


def verify_and_reset_password(identifier: str, code: str, new_password: str) -> Tuple[bool, str]:
    """Verifies OTP code and resets the user's password."""
    code = (code or "").strip()
    if not code or len(code) != 6:
        return False, "Please enter a valid 6-digit verification code."
    if not new_password or len(new_password) < 6:
        return False, "New password must be at least 6 characters long."

    user, _ = find_user_for_password_reset(identifier)
    if not user:
        return False, "Account not found."

    now_str = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, expires_at
        FROM password_reset_codes
        WHERE user_id = ? AND code = ? AND used = 0
        ORDER BY id DESC
        LIMIT 1
    """, (user["id"], code))
    row = cursor.fetchone()

    if not row:
        conn.close()
        return False, "Invalid or already used verification code."

    if row["expires_at"] < now_str:
        cursor.execute("UPDATE password_reset_codes SET used = 1 WHERE id = ?", (row["id"],))
        conn.commit()
        conn.close()
        return False, "Verification code has expired. Please request a new code."

    new_hash, new_salt = hash_password(new_password)
    cursor.execute("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?", (new_hash, new_salt, user["id"]))
    cursor.execute("UPDATE password_reset_codes SET used = 1 WHERE id = ?", (row["id"],))
    cursor.execute("DELETE FROM user_sessions WHERE user_id = ?", (user["id"],))
    conn.commit()
    conn.close()

    return True, f"Password reset successful for '{user['username']}'! You can now sign in with your new password."
