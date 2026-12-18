import os
import sqlite3
import base64
import numpy as np
from datetime import datetime, timezone, timedelta
from typing import List, Dict, Any, Optional, Tuple

# Pakistan Standard Time (PKT = UTC+5 / Asia/Karachi)
PKT = timezone(timedelta(hours=5))

def get_pkt_now() -> datetime:
    """Returns the current datetime in Pakistan Standard Time (PKT, UTC+5)."""
    return datetime.now(PKT)

DB_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "data"))
DB_PATH = os.path.join(DB_DIR, "attendance.db")
FACES_DIR = os.path.join(DB_DIR, "faces")
SNAPSHOTS_DIR = os.path.join(DB_DIR, "snapshots")
UNKNOWN_DIR = os.path.join(DB_DIR, "unknown")

os.makedirs(DB_DIR, exist_ok=True)
os.makedirs(FACES_DIR, exist_ok=True)
os.makedirs(SNAPSHOTS_DIR, exist_ok=True)
os.makedirs(UNKNOWN_DIR, exist_ok=True)

def image_file_to_base64(file_path: str) -> str:
    """Converts local image file to base64 data URI string for database storage."""
    try:
        if os.path.exists(file_path):
            with open(file_path, "rb") as f:
                b64 = base64.b64encode(f.read()).decode("utf-8")
                ext = os.path.splitext(file_path)[1].lower()
                mime = "image/jpeg" if ext in [".jpg", ".jpeg"] else "image/png"
                return f"data:{mime};base64,{b64}"
    except Exception:
        pass
    return ""

def get_connection():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn

def init_db():
    conn = get_connection()
    cursor = conn.cursor()

    # Companies / Multi-Tenant Master Table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS companies (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        license_key TEXT UNIQUE NOT NULL,
        max_cameras INTEGER DEFAULT 4,
        max_employees INTEGER DEFAULT 100,
        status TEXT DEFAULT 'active',
        contact_email TEXT DEFAULT '',
        contact_phone TEXT DEFAULT '',
        plan TEXT DEFAULT 'Enterprise Pro',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Subscription Requests / Customer Onboarding Queue
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS subscription_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_name TEXT NOT NULL,
        slug TEXT NOT NULL,
        contact_name TEXT NOT NULL,
        email TEXT NOT NULL,
        phone TEXT NOT NULL,
        plan_id TEXT NOT NULL DEFAULT 'pro',
        plan_name TEXT NOT NULL DEFAULT 'Business Pro Plan',
        billing_cycle TEXT NOT NULL DEFAULT 'monthly',
        max_employees INTEGER DEFAULT 100,
        max_cameras INTEGER DEFAULT 4,
        notes TEXT DEFAULT '',
        status TEXT DEFAULT 'pending',
        admin_username TEXT DEFAULT NULL,
        company_id TEXT DEFAULT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        approved_at TIMESTAMP DEFAULT NULL
    )
    """)

    # Seed Default Tenant for existing employees, shifts, and camera feeds
    cursor.execute("""
    INSERT OR IGNORE INTO companies (id, name, slug, license_key, max_cameras, max_employees, status, contact_email, plan)
    VALUES ('default-company', 'DigitalSofts Enterprise', 'digitalsofts', 'DS-ENTERPRISE-MASTER', 8, 500, 'active', 'admin@digitalsofts.com', 'Enterprise Pro')
    """)


    # Employees table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        department TEXT DEFAULT 'General',
        photo_path TEXT,
        embedding BLOB DEFAULT '',
        is_synced INTEGER DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Employee faces table for multi-angle biometric embeddings
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS employee_faces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id TEXT NOT NULL,
        photo_path TEXT NOT NULL,
        embedding BLOB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Attendance logs table (Official Daily Punches Ledger)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS attendance_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        camera_id TEXT NOT NULL,
        camera_name TEXT NOT NULL,
        confidence REAL NOT NULL,
        snapshot_path TEXT,
        snapshot_image TEXT DEFAULT '',
        covering_type TEXT DEFAULT 'Normal',
        punch_type TEXT DEFAULT 'IN',
        shift_status TEXT DEFAULT 'On-Time',
        work_hours REAL DEFAULT 0.0,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        is_synced INTEGER DEFAULT 0,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Surveillance Events table (Passage / Re-detection)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS detection_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        camera_id TEXT NOT NULL,
        camera_name TEXT NOT NULL,
        confidence REAL NOT NULL,
        snapshot_path TEXT,
        snapshot_image TEXT DEFAULT '',
        covering_type TEXT DEFAULT 'Normal',
        is_alert INTEGER DEFAULT 0,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        event_type TEXT DEFAULT 'Passage / Re-entry',
        is_synced INTEGER DEFAULT 0,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Unknown faces captured table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS unknown_faces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        camera_id TEXT NOT NULL,
        camera_name TEXT NOT NULL,
        snapshot_path TEXT NOT NULL,
        snapshot_image TEXT DEFAULT '',
        confidence REAL DEFAULT 0.0,
        covering_type TEXT DEFAULT 'Normal',
        is_alert INTEGER DEFAULT 0,
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        is_synced INTEGER DEFAULT 0,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Camera configurations table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS camera_configs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        rtsp_url TEXT NOT NULL,
        is_enabled INTEGER DEFAULT 1,
        frame_skip INTEGER DEFAULT 2,
        target_width INTEGER DEFAULT 640,
        target_height INTEGER DEFAULT 360
    )
    """)

    # Shifts Master Table (Supports 1, 2, or 3 Shifts: Morning, Evening, Night, General)
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS shifts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        start_time TEXT NOT NULL,
        end_time TEXT NOT NULL,
        grace_minutes INTEGER DEFAULT 15,
        short_leave_minutes INTEGER DEFAULT 30,
        full_day_hours REAL DEFAULT 8.0,
        half_day_hours REAL DEFAULT 4.0,
        is_night_shift INTEGER DEFAULT 0,
        is_enabled INTEGER DEFAULT 1,
        color_code TEXT DEFAULT 'orange',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Settings table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        company_id TEXT DEFAULT 'default-company',
        PRIMARY KEY (key, company_id)
    )
    """)

    cursor.execute("PRAGMA table_info(system_settings)")
    ss_cols = [r[1] for r in cursor.fetchall()]
    if "company_id" not in ss_cols:
        try:
            cursor.execute("""
            CREATE TABLE system_settings_new (
                key TEXT NOT NULL,
                value TEXT NOT NULL,
                company_id TEXT DEFAULT 'default-company',
                PRIMARY KEY (key, company_id)
            )
            """)
            cursor.execute("INSERT INTO system_settings_new (key, value, company_id) SELECT key, value, 'default-company' FROM system_settings")
            cursor.execute("DROP TABLE system_settings")
            cursor.execute("ALTER TABLE system_settings_new RENAME TO system_settings")
        except Exception:
            pass

    # Schema migration safeguards
    for col, tbl, col_type, default_val in [
        ("covering_type", "attendance_logs", "TEXT", "'Normal'"),
        ("covering_type", "detection_events", "TEXT", "'Normal'"),
        ("covering_type", "unknown_faces", "TEXT", "'Normal'"),
        ("snapshot_image", "attendance_logs", "TEXT", "''"),
        ("snapshot_image", "detection_events", "TEXT", "''"),
        ("snapshot_image", "unknown_faces", "TEXT", "''"),
        ("is_alert", "detection_events", "INTEGER", "0"),
        ("is_alert", "unknown_faces", "INTEGER", "0"),
        ("is_synced", "employees", "INTEGER", "0"),
        ("is_deleted", "employees", "INTEGER", "0"),
        ("deleted_at", "employees", "TEXT", "NULL"),
        ("is_synced", "attendance_logs", "INTEGER", "0"),
        ("is_synced", "detection_events", "INTEGER", "0"),
        ("is_synced", "unknown_faces", "INTEGER", "0"),
        ("punch_type", "attendance_logs", "TEXT", "'IN'"),
        ("shift_status", "attendance_logs", "TEXT", "'On-Time'"),
        ("work_hours", "attendance_logs", "REAL", "0.0"),
        ("assigned_shift_id", "employees", "TEXT", "'auto'"),
        ("shift_id", "attendance_logs", "TEXT", "''"),
        ("shift_name", "attendance_logs", "TEXT", "''"),
        ("company_id", "shifts", "TEXT", "'default-company'"),
        ("company_id", "camera_configs", "TEXT", "'default-company'"),
        ("company_id", "unknown_faces", "TEXT", "'default-company'"),
        ("company_id", "detection_events", "TEXT", "'default-company'"),
        ("company_id", "attendance_logs", "TEXT", "'default-company'"),
        ("company_id", "employee_faces", "TEXT", "'default-company'"),
        ("company_id", "employees", "TEXT", "'default-company'"),
    ]:
        try:
            cursor.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {col_type} DEFAULT {default_val}")
        except Exception:
            pass

    # Default system settings calibrated for Enterprise Shift Management & AI Surveillance
    default_settings = {
        "cosine_threshold": "0.36",
        "cooldown_minutes": "30",
        "detector_score_threshold": "0.56",
        "attendance_mode": "entry_exit",
        "shift_name": "General Morning Shift",
        "shift_start": "09:00",
        "shift_end": "18:00",
        "grace_minutes": "15",
        "short_leave_minutes": "30",
        "full_day_hours": "8.0",
        "half_day_hours": "4.0",
        "entry_camera_id": "cam_1",
        "exit_camera_id": "cam_3",
        "punch_cooldown_minutes": "5",
        "supabase_url": "",
        "supabase_key": "",
        "supabase_sync_enabled": "1",
        "last_sync_time": ""
    }

    for k, v in default_settings.items():
        cursor.execute("INSERT OR IGNORE INTO system_settings (key, value, company_id) VALUES (?, ?, 'default-company')", (k, v))

    # Auto-calibrate thresholds so distant 15px faces pass while jacket/wall/shadow false positives are blocked
    try:
        cursor.execute("UPDATE system_settings SET value = '0.36' WHERE key = 'cosine_threshold' AND (CAST(value AS REAL) < 0.355 OR CAST(value AS REAL) >= 0.38)")
        cursor.execute("UPDATE system_settings SET value = '0.56' WHERE key = 'detector_score_threshold' AND (CAST(value AS REAL) < 0.54 OR CAST(value AS REAL) >= 0.60)")
    except Exception:
        pass

    # Default Cameras
    default_cams = [
        ("cam_1", "Main Entrance Gate (In)", "0", 1, 2, 640, 360),
        ("cam_2", "Lobby / Corridor (Passage)", "http://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4", 1, 3, 640, 360),
        ("cam_3", "Exit Turnstile Gate (Out)", "http://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ElephantsDream.mp4", 1, 3, 640, 360),
        ("cam_4", "Staff Cafeteria / Hall", "0", 0, 4, 640, 360)
    ]
    for cid, cname, curl, cen, cskip, cw, ch in default_cams:
        cursor.execute("""
        INSERT OR IGNORE INTO camera_configs (id, name, rtsp_url, is_enabled, frame_skip, target_width, target_height)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """, (cid, cname, curl, cen, cskip, cw, ch))

    # Seed Default Industrial Shifts: Morning (A), Evening (B), Night (C), and General
    default_shifts = [
        ("shift_morning", "Morning Shift (A)", "06:00", "14:00", 15, 30, 8.0, 4.0, 0, 1, "emerald"),
        ("shift_evening", "Evening Shift (B)", "14:00", "22:00", 15, 30, 8.0, 4.0, 0, 1, "amber"),
        ("shift_night", "Night Shift (C)", "22:00", "06:00", 15, 30, 8.0, 4.0, 1, 1, "indigo"),
        ("shift_general", "General Office Shift", "09:00", "18:00", 15, 30, 8.0, 4.0, 0, 0, "orange")
    ]
    for sid, sname, sstart, send, sgrace, ssl, sfull, shalf, snight, sen, scolor in default_shifts:
        cursor.execute("""
        INSERT OR IGNORE INTO shifts (id, name, start_time, end_time, grace_minutes, short_leave_minutes, full_day_hours, half_day_hours, is_night_shift, is_enabled, color_code)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """, (sid, sname, sstart, send, sgrace, ssl, sfull, shalf, snight, sen, scolor))

    conn.commit()
    conn.close()

# Employee CRUD & Face Angles
def add_employee(name: str, employee_id: str, department: str = "General", photo_path: str = "", embedding: np.ndarray = None, company_id: str = "default-company", assigned_shift_id: str = "auto"):
    conn = get_connection()
    cursor = conn.cursor()
    emb_blob = embedding.tobytes() if embedding is not None else b""
    shift_val = assigned_shift_id or "auto"
    
    cursor.execute("SELECT id FROM employees WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    existing = cursor.fetchone()
    if existing:
        cursor.execute("""
        UPDATE employees 
        SET name = ?, department = ?, photo_path = COALESCE(NULLIF(?, ''), photo_path), embedding = COALESCE(NULLIF(?, ''), embedding), assigned_shift_id = ?, is_synced = 0
        WHERE id = ?
        """, (name, department, photo_path, emb_blob, shift_val, existing["id"]))
        emp_db_id = existing["id"]
    else:
        pkt_now_str = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute("""
        INSERT INTO employees (name, employee_id, department, photo_path, embedding, company_id, assigned_shift_id, is_synced, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
        """, (name, employee_id, department, photo_path, emb_blob, company_id, shift_val, pkt_now_str))
        emp_db_id = cursor.lastrowid

    if photo_path and embedding is not None:
        cursor.execute("""
        INSERT INTO employee_faces (employee_id, photo_path, embedding, company_id)
        VALUES (?, ?, ?, ?)
        """, (employee_id, photo_path, emb_blob, company_id))
    conn.commit()
    conn.close()
    return emp_db_id

def add_employee_face(employee_id: str, photo_path: str, embedding: np.ndarray, company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if not company_id:
        cursor.execute("SELECT company_id FROM employees WHERE employee_id = ?", (employee_id,))
        row = cursor.fetchone()
        company_id = row["company_id"] if row and row["company_id"] else "default-company"
    emb_blob = embedding.tobytes() if embedding is not None else b""
    cursor.execute("""
    INSERT INTO employee_faces (employee_id, photo_path, embedding, company_id)
    VALUES (?, ?, ?, ?)
    """, (employee_id, photo_path, emb_blob, company_id))
    cursor.execute("UPDATE employees SET is_synced = 0 WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    conn.commit()
    conn.close()

def get_employee_faces(employee_id: str, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT id, employee_id, photo_path, created_at, company_id FROM employee_faces WHERE employee_id = ? AND company_id = ? ORDER BY id ASC", (employee_id, company_id))
    else:
        cursor.execute("SELECT id, employee_id, photo_path, created_at, company_id FROM employee_faces WHERE employee_id = ? ORDER BY id ASC", (employee_id,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_employee_face(face_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT employee_id, photo_path, company_id FROM employee_faces WHERE id = ?", (face_id,))
    row = cursor.fetchone()
    if row:
        emp_id = row["employee_id"]
        cid = row["company_id"] if "company_id" in row.keys() else "default-company"
        p_path = row["photo_path"]
        if p_path and os.path.exists(p_path):
            try:
                os.remove(p_path)
            except Exception:
                pass
        cursor.execute("DELETE FROM employee_faces WHERE id = ?", (face_id,))
        cursor.execute("UPDATE employees SET is_synced = 0 WHERE employee_id = ? AND company_id = ?", (emp_id, cid))
        conn.commit()
    conn.close()

def get_all_employees(company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
            SELECT e.*,
                   COALESCE(s.name, CASE WHEN e.assigned_shift_id LIKE 'gen_%' THEN 'General Shift' ELSE '' END) AS assigned_shift_name,
                   (SELECT COUNT(*) FROM employee_faces ef WHERE ef.employee_id = e.employee_id AND COALESCE(ef.company_id, '') = COALESCE(e.company_id, '')) AS face_count
            FROM employees e
            LEFT JOIN shifts s ON e.assigned_shift_id = s.id
            WHERE e.company_id = ? AND COALESCE(e.is_deleted, 0) = 0
            ORDER BY e.id DESC
        """, (company_id,))
    else:
        cursor.execute("""
            SELECT e.*,
                   COALESCE(s.name, CASE WHEN e.assigned_shift_id LIKE 'gen_%' THEN 'General Shift' ELSE '' END) AS assigned_shift_name,
                   (SELECT COUNT(*) FROM employee_faces ef WHERE ef.employee_id = e.employee_id AND COALESCE(ef.company_id, '') = COALESCE(e.company_id, '')) AS face_count
            FROM employees e
            LEFT JOIN shifts s ON e.assigned_shift_id = s.id
            WHERE COALESCE(e.is_deleted, 0) = 0
            ORDER BY e.id DESC
        """)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_deleted_employees(company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
            SELECT e.*, COALESCE(s.name, CASE WHEN e.assigned_shift_id LIKE 'gen_%' THEN 'General Shift' ELSE '' END) AS assigned_shift_name
            FROM employees e
            LEFT JOIN shifts s ON e.assigned_shift_id = s.id
            WHERE e.company_id = ? AND COALESCE(e.is_deleted, 0) = 1
            ORDER BY e.deleted_at DESC, e.id DESC
        """, (company_id,))
    else:
        cursor.execute("""
            SELECT e.*, COALESCE(s.name, CASE WHEN e.assigned_shift_id LIKE 'gen_%' THEN 'General Shift' ELSE '' END) AS assigned_shift_name
            FROM employees e
            LEFT JOIN shifts s ON e.assigned_shift_id = s.id
            WHERE COALESCE(e.is_deleted, 0) = 1
            ORDER BY e.deleted_at DESC, e.id DESC
        """)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_employee_by_id(employee_id: str, company_id: Optional[str] = None, include_deleted: bool = False):
    conn = get_connection()
    cursor = conn.cursor()
    del_clause = "" if include_deleted else " AND COALESCE(is_deleted, 0) = 0"
    if company_id:
        cursor.execute(f"SELECT * FROM employees WHERE employee_id = ? AND company_id = ?{del_clause}", (employee_id, company_id))
    else:
        cursor.execute(f"SELECT * FROM employees WHERE employee_id = ?{del_clause}", (employee_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def soft_delete_employee(employee_id: str, company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    del_ts = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
    if company_id:
        cursor.execute("UPDATE employees SET is_deleted = 1, deleted_at = ?, is_synced = 0 WHERE employee_id = ? AND company_id = ?", (del_ts, employee_id, company_id))
    else:
        cursor.execute("UPDATE employees SET is_deleted = 1, deleted_at = ?, is_synced = 0 WHERE employee_id = ?", (del_ts, employee_id))
    conn.commit()
    conn.close()

def restore_employee(employee_id: str, company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("UPDATE employees SET is_deleted = 0, deleted_at = NULL, is_synced = 0 WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    else:
        cursor.execute("UPDATE employees SET is_deleted = 0, deleted_at = NULL, is_synced = 0 WHERE employee_id = ?", (employee_id,))
    conn.commit()
    conn.close()

def get_all_employee_embeddings(company_id: Optional[str] = None) -> Tuple[List[str], List[str], List[np.ndarray]]:
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
        SELECT ef.employee_id, e.name, ef.embedding
        FROM employee_faces ef
        JOIN employees e ON ef.employee_id = e.employee_id AND ef.company_id = e.company_id
        WHERE ef.embedding IS NOT NULL AND length(ef.embedding) > 0 AND ef.company_id = ? AND COALESCE(e.is_deleted, 0) = 0
        """, (company_id,))
    else:
        cursor.execute("""
        SELECT ef.employee_id, e.name, ef.embedding
        FROM employee_faces ef
        JOIN employees e ON ef.employee_id = e.employee_id AND ef.company_id = e.company_id
        WHERE ef.embedding IS NOT NULL AND length(ef.embedding) > 0 AND COALESCE(e.is_deleted, 0) = 0
        """)
    rows = cursor.fetchall()
    conn.close()
    ids, names, embeddings = [], [], []
    for r in rows:
        ids.append(r["employee_id"])
        names.append(r["name"])
        embeddings.append(np.frombuffer(r["embedding"], dtype=np.float32))
    return ids, names, embeddings

def get_employee_embeddings(company_id: Optional[str] = None):
    ids, names, embeddings = get_all_employee_embeddings(company_id=company_id)
    result = []
    for emp_id, name, emb in zip(ids, names, embeddings):
        result.append({
            "employee_id": emp_id,
            "name": name,
            "embedding": emb
        })
    return result

# Multi-Session Daily Working Hours & Timesheet Engine
def calculate_employee_daily_hours(employee_id: str, date_str: str, company_id: Optional[str] = None) -> Dict[str, Any]:
    """Computes accurate multi-session working hours, breaks, and shift status for an employee on a date."""
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
        SELECT id, punch_type, time, timestamp, shift_status, camera_name, shift_id, shift_name
        FROM attendance_logs
        WHERE employee_id = ? AND date = ? AND company_id = ?
        ORDER BY timestamp ASC, id ASC
        """, (employee_id, date_str, company_id))
    else:
        cursor.execute("""
        SELECT id, punch_type, time, timestamp, shift_status, camera_name, shift_id, shift_name
        FROM attendance_logs
        WHERE employee_id = ? AND date = ?
        ORDER BY timestamp ASC, id ASC
        """, (employee_id, date_str))
    punches = cursor.fetchall()
    conn.close()

    # Determine matched shift from punches or employee profile
    shift_id = ""
    shift_name = "General Shift"
    full_day_hours = 8.0
    half_day_hours = 4.0
    shift_end = "18:00"

    if punches and punches[0]["shift_id"]:
        s_obj = get_shift_by_id(punches[0]["shift_id"])
        if s_obj:
            shift_id = s_obj["id"]
            shift_name = s_obj["name"]
            full_day_hours = float(s_obj.get("full_day_hours", 8.0))
            half_day_hours = float(s_obj.get("half_day_hours", 4.0))
            shift_end = s_obj.get("end_time", "18:00")
    else:
        # Fallback to system settings
        shift_end = get_setting("shift_end", "18:00", company_id=company_id).strip()
        full_day_hours = float(get_setting("full_day_hours", "8.0", company_id=company_id))
        half_day_hours = float(get_setting("half_day_hours", "4.0", company_id=company_id))
        shift_name = get_setting("shift_name", "General Morning Shift", company_id=company_id)

    if not punches:
        return {
            "first_in": None,
            "last_out": None,
            "completed_hours": 0.0,
            "in_progress_hours": 0.0,
            "total_hours": 0.0,
            "total_hours_formatted": "0h 0m",
            "break_minutes": 0,
            "completed_sessions": 0,
            "is_currently_in": False,
            "current_status": "Absent",
            "work_day_status": "Absent",
            "overtime_hours": 0.0,
            "required_hours": full_day_hours,
            "half_day_hours": half_day_hours,
            "sessions": []
        }

    now = get_pkt_now()
    today_str = now.strftime("%Y-%m-%d")
    now_dt = now.replace(tzinfo=None)

    sessions = []
    current_in = None
    all_ins = []
    all_outs = []

    def parse_dt(ts_val, fallback_time):
        try:
            if ts_val and "T" in ts_val:
                return datetime.fromisoformat(ts_val)
            elif ts_val:
                return datetime.strptime(ts_val, "%Y-%m-%d %H:%M:%S")
        except Exception:
            pass
        try:
            return datetime.strptime(f"{date_str} {fallback_time}", "%Y-%m-%d %H:%M:%S")
        except Exception:
            return now_dt

    session_intervals = []
    for p in punches:
        ptype = (p["punch_type"] or "IN").upper()
        if ptype == "IN":
            all_ins.append(p)
            if current_in is None:
                current_in = p
        elif ptype == "OUT":
            all_outs.append(p)
            if current_in is not None:
                dt_in = parse_dt(current_in["timestamp"], current_in["time"])
                dt_out = parse_dt(p["timestamp"], p["time"])
                dur_seconds = max(0.0, (dt_out - dt_in).total_seconds())
                dur_hours = round(dur_seconds / 3600.0, 2)
                session_intervals.append((dt_in, dt_out))
                sessions.append({
                    "in_time": current_in["time"],
                    "out_time": p["time"],
                    "duration_hours": dur_hours,
                    "duration_minutes": int(dur_seconds / 60.0)
                })
                current_in = None

    is_currently_in = False
    in_prog_hours = 0.0
    if current_in is not None:
        is_currently_in = True
        dt_in = parse_dt(current_in["timestamp"], current_in["time"])
        comp_dt = now_dt if date_str == today_str else parse_dt(f"{date_str} {shift_end}:00", f"{shift_end}:00")
        if comp_dt > dt_in:
            in_prog_seconds = max(0.0, (comp_dt - dt_in).total_seconds())
            in_prog_hours = round(in_prog_seconds / 3600.0, 2)
            session_intervals.append((dt_in, comp_dt))

    completed_hours = round(sum(s["duration_hours"] for s in sessions), 2)
    total_hours = round(completed_hours + in_prog_hours, 2)

    break_minutes = 0
    for i in range(len(sessions) - 1):
        try:
            prev_out_dt = datetime.strptime(f"{date_str} {sessions[i]['out_time']}", "%Y-%m-%d %H:%M:%S")
            next_in_dt = datetime.strptime(f"{date_str} {sessions[i+1]['in_time']}", "%Y-%m-%d %H:%M:%S")
            diff_mins = max(0.0, (next_in_dt - prev_out_dt).total_seconds() / 60.0)
            break_minutes += int(diff_mins)
        except Exception:
            pass

    if sessions and current_in is not None:
        try:
            last_out_dt = datetime.strptime(f"{date_str} {sessions[-1]['out_time']}", "%Y-%m-%d %H:%M:%S")
            curr_in_dt = parse_dt(current_in["timestamp"], current_in["time"])
            diff_mins = max(0.0, (curr_in_dt - last_out_dt).total_seconds() / 60.0)
            break_minutes += int(diff_mins)
        except Exception:
            pass

    # Official Scheduled Break Window Auto-Deduct (e.g. 13:00 - 14:00)
    try:
        brk_enabled = get_setting("break_enabled", "1", company_id=company_id) == "1"
        brk_auto = get_setting("break_auto_deduct", "1", company_id=company_id) == "1"
        if brk_enabled and brk_auto and session_intervals:
            b_start_str = get_setting("break_start", "13:00", company_id=company_id).strip()
            b_end_str = get_setting("break_end", "14:00", company_id=company_id).strip()
            b_start_dt = datetime.strptime(f"{date_str} {b_start_str}:00", "%Y-%m-%d %H:%M:%S")
            b_end_dt = datetime.strptime(f"{date_str} {b_end_str}:00", "%Y-%m-%d %H:%M:%S")
            if b_end_dt > b_start_dt:
                overlap_secs = 0.0
                for iv_start, iv_end in session_intervals:
                    ov_s = max(iv_start, b_start_dt)
                    ov_e = min(iv_end, b_end_dt)
                    if ov_e > ov_s:
                        overlap_secs += (ov_e - ov_s).total_seconds()
                if overlap_secs > 0:
                    deduct_hrs = overlap_secs / 3600.0
                    total_hours = round(max(0.0, total_hours - deduct_hrs), 2)
                    break_minutes += int(round(overlap_secs / 60.0))
    except Exception:
        pass

    tot_mins = int(total_hours * 60)
    h = tot_mins // 60
    m = tot_mins % 60
    total_hours_formatted = f"{h}h {m}m"

    first_in = all_ins[0]["time"] if all_ins else None
    last_out = all_outs[-1]["time"] if all_outs else None

    last_punch = punches[-1]
    last_ptype = (last_punch["punch_type"] or "IN").upper()
    last_sstatus = last_punch["shift_status"] or ""

    if last_ptype == "IN":
        current_status = "Active On-Site"
    else:
        if "Short Leave" in last_sstatus:
            current_status = last_sstatus
        else:
            current_status = "Checked-Out"

    work_day_status = "Absent"
    if total_hours >= full_day_hours:
        work_day_status = "Full Day"
    elif total_hours >= half_day_hours:
        work_day_status = "Half Day"
    elif total_hours > 0:
        work_day_status = "Short Attendance"

    overtime_hours = round(max(0.0, total_hours - full_day_hours), 2)

    return {
        "first_in": first_in,
        "last_out": last_out,
        "completed_hours": completed_hours,
        "in_progress_hours": in_prog_hours,
        "total_hours": total_hours,
        "total_hours_formatted": total_hours_formatted,
        "break_minutes": break_minutes,
        "completed_sessions": len(sessions),
        "is_currently_in": is_currently_in,
        "live_session_in": current_in["time"] if current_in is not None else None,
        "current_status": current_status,
        "work_day_status": work_day_status,
        "overtime_hours": overtime_hours,
        "required_hours": full_day_hours,
        "half_day_hours": half_day_hours,
        "sessions": sessions
    }

def get_daily_attendance_summary(date_str: Optional[str] = None, shift_filter: Optional[str] = None, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Generates day-end consolidated timesheet summary for all enrolled employees on a date."""
    check_and_update_short_leaves()
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    if not date_str:
        date_str = today_str
    elif date_str > today_str:
        return []

    employees = get_all_employees(company_id=company_id)
    summary_list = []
    for emp in employees:
        emp_id = emp["employee_id"]
        emp_cid = emp.get("company_id") or company_id
        daily_data = calculate_employee_daily_hours(emp_id, date_str, company_id=emp_cid)
        if daily_data["first_in"] is not None:
            if shift_filter and daily_data.get("shift_id") != shift_filter:
                continue
            summary_list.append({
                "employee_id": emp_id,
                "name": emp["name"],
                "department": emp.get("department", "General"),
                "date": date_str,
                "first_in": daily_data["first_in"],
                "last_out": daily_data["last_out"] or "--",
                "completed_sessions": daily_data["completed_sessions"],
                "break_minutes": daily_data["break_minutes"],
                "total_hours": daily_data["total_hours"],
                "total_hours_formatted": daily_data["total_hours_formatted"],
                "is_currently_in": daily_data["is_currently_in"],
                "status": daily_data["current_status"],
                "work_day_status": daily_data.get("work_day_status", "Full Day"),
                "overtime_hours": daily_data.get("overtime_hours", 0.0),
                "required_hours": daily_data.get("required_hours", 8.0),
                "shift_id": daily_data.get("shift_id", ""),
                "shift_name": daily_data.get("shift_name", "General Shift"),
                "sessions": daily_data["sessions"],
                "company_id": emp_cid
            })
    return summary_list

def _format_hours_hm(hours_float: float) -> str:
    tot_mins = max(0, int(round(hours_float * 60)))
    return f"{tot_mins // 60}h {tot_mins % 60}m"

def get_working_hours_report(
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    shift_filter: Optional[str] = None,
    company_id: Optional[str] = None
) -> Dict[str, Any]:
    """Computes daily or multi-day consolidated working hours, breaks, overtime, and session breakdowns per employee."""
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    s_str = (start_date or today_str).strip()
    e_str = (end_date or s_str).strip()
    try:
        s_dt = datetime.strptime(s_str, "%Y-%m-%d")
        e_dt = datetime.strptime(e_str, "%Y-%m-%d")
    except ValueError:
        s_dt = e_dt = datetime.strptime(today_str, "%Y-%m-%d")
        s_str = e_str = today_str

    if s_dt > e_dt:
        s_dt, e_dt = e_dt, s_dt
        s_str, e_str = e_str, s_str

    # Cap range to 62 days to avoid excessive queries
    if (e_dt - s_dt).days > 61:
        s_dt = e_dt - timedelta(days=61)
        s_str = s_dt.strftime("%Y-%m-%d")

    date_list = [(s_dt + timedelta(days=i)).strftime("%Y-%m-%d") for i in range((e_dt - s_dt).days + 1)]
    is_single_day = (len(date_list) == 1)

    employees = get_all_employees(company_id=company_id)
    q = (search or "").strip().lower()
    if q:
        employees = [
            emp for emp in employees
            if q in str(emp.get("name", "")).lower()
            or q in str(emp.get("employee_id", "")).lower()
            or q in str(emp.get("department", "")).lower()
        ]

    # Preload early-exit flags per (employee_id, date) in one query
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
            SELECT employee_id, date, shift_status
            FROM attendance_logs
            WHERE company_id = ? AND date >= ? AND date <= ? AND shift_status LIKE 'Early Exit%'
        """, (company_id, s_str, e_str))
    else:
        cursor.execute("""
            SELECT employee_id, date, shift_status
            FROM attendance_logs
            WHERE date >= ? AND date <= ? AND shift_status LIKE 'Early Exit%'
        """, (s_str, e_str))
    early_exit_map: Dict[Tuple[str, str], str] = {}
    for r in cursor.fetchall():
        early_exit_map[(str(r["employee_id"]), str(r["date"]))] = str(r["shift_status"])
    conn.close()

    rows = []
    tot_hours_all = 0.0
    tot_ot_all = 0.0
    tot_break_all = 0
    full_day_count = 0
    half_day_count = 0
    short_count = 0
    active_onsite_count = 0
    early_exit_count = 0

    for emp in employees:
        emp_id = str(emp["employee_id"])
        emp_cid = emp.get("company_id") or company_id
        daily_records = []
        emp_total_hrs = 0.0
        emp_req_hrs = 0.0
        emp_ot_hrs = 0.0
        emp_break_mins = 0
        emp_full = 0
        emp_half = 0
        emp_short = 0
        emp_early = 0
        emp_sessions_count = 0
        last_shift_name = emp.get("assigned_shift_id") or "General Shift"
        last_status = "Absent"
        currently_in = False

        for d_str in date_list:
            d_data = calculate_employee_daily_hours(emp_id, d_str, company_id=emp_cid)
            if d_data["first_in"] is None:
                continue
            if shift_filter and d_data.get("shift_id") != shift_filter:
                continue

            req_h = float(d_data.get("required_hours", 8.0))
            tot_h = float(d_data.get("total_hours", 0.0))
            ot_h = float(d_data.get("overtime_hours", 0.0))
            def_h = round(max(0.0, req_h - tot_h), 2)
            early_txt = early_exit_map.get((emp_id, d_str), "")

            if early_txt:
                emp_early += 1
            wd_stat = d_data.get("work_day_status", "Short Attendance")
            if wd_stat == "Full Day":
                emp_full += 1
            elif wd_stat == "Half Day":
                emp_half += 1
            else:
                emp_short += 1

            emp_total_hrs += tot_h
            emp_req_hrs += req_h
            emp_ot_hrs += ot_h
            emp_break_mins += int(d_data.get("break_minutes", 0))
            emp_sessions_count += int(d_data.get("completed_sessions", 0))
            last_shift_name = d_data.get("shift_name") or last_shift_name
            last_status = d_data.get("current_status") or last_status
            if d_str == e_str and d_data.get("is_currently_in"):
                currently_in = True

            daily_records.append({
                "date": d_str,
                "first_in": d_data["first_in"],
                "last_out": d_data["last_out"] or "--",
                "completed_sessions": d_data["completed_sessions"],
                "break_minutes": d_data["break_minutes"],
                "total_hours": tot_h,
                "total_hours_formatted": d_data["total_hours_formatted"],
                "required_hours": req_h,
                "overtime_hours": ot_h,
                "deficit_hours": def_h,
                "work_day_status": wd_stat,
                "status": d_data["current_status"],
                "early_exit_info": early_txt,
                "is_currently_in": d_data["is_currently_in"],
                "live_session_in": d_data.get("live_session_in"),
                "in_progress_hours": d_data.get("in_progress_hours", 0.0),
                "shift_id": d_data.get("shift_id", ""),
                "shift_name": d_data.get("shift_name", "General Shift"),
                "sessions": d_data["sessions"]
            })

        if not daily_records:
            continue

        emp_total_hrs = round(emp_total_hrs, 2)
        emp_req_hrs = round(emp_req_hrs, 2)
        emp_ot_hrs = round(emp_ot_hrs, 2)
        emp_def_hrs = round(max(0.0, emp_req_hrs - emp_total_hrs), 2)
        days_worked = len(daily_records)
        avg_hrs = round(emp_total_hrs / days_worked, 2)

        tot_hours_all += emp_total_hrs
        tot_ot_all += emp_ot_hrs
        tot_break_all += emp_break_mins
        full_day_count += emp_full
        half_day_count += emp_half
        short_count += emp_short
        early_exit_count += emp_early
        if currently_in:
            active_onsite_count += 1

        first_day = daily_records[0]
        last_day = daily_records[-1]
        rows.append({
            "employee_id": emp_id,
            "name": emp["name"],
            "department": emp.get("department", "General"),
            "photo_path": emp.get("photo_path", ""),
            "shift_name": last_day["shift_name"] or last_shift_name,
            "days_worked": days_worked,
            "first_in": first_day["first_in"] if is_single_day else f"{days_worked}d",
            "last_out": last_day["last_out"] if is_single_day else last_day["date"],
            "completed_sessions": emp_sessions_count,
            "break_minutes": emp_break_mins,
            "total_hours": emp_total_hrs,
            "total_hours_formatted": _format_hours_hm(emp_total_hrs),
            "avg_hours_per_day": avg_hrs,
            "avg_hours_formatted": _format_hours_hm(avg_hrs),
            "required_hours": emp_req_hrs,
            "overtime_hours": emp_ot_hrs,
            "deficit_hours": emp_def_hrs,
            "full_days": emp_full,
            "half_days": emp_half,
            "short_days": emp_short,
            "early_exit_count": emp_early,
            "early_exit_info": last_day["early_exit_info"] if is_single_day else (f"{emp_early}x Early Exit" if emp_early else ""),
            "is_currently_in": currently_in,
            "status": last_status,
            "work_day_status": last_day["work_day_status"] if is_single_day else (
                "Full Day" if emp_full >= days_worked else ("Half Day" if emp_total_hrs >= (emp_req_hrs * 0.5) else "Short Attendance")
            ),
            "daily_records": daily_records
        })

    rows.sort(key=lambda x: x["total_hours"], reverse=True)
    staff_count = len(rows)
    avg_staff_hrs = round(tot_hours_all / staff_count, 2) if staff_count > 0 else 0.0

    return {
        "summary": {
            "mode": "daily" if is_single_day else "range",
            "start_date": s_str,
            "end_date": e_str,
            "days_in_range": len(date_list),
            "total_staff_enrolled": len(employees),
            "staff_with_hours": staff_count,
            "total_hours": round(tot_hours_all, 2),
            "total_hours_formatted": _format_hours_hm(tot_hours_all),
            "avg_hours_per_staff": avg_staff_hrs,
            "avg_hours_formatted": _format_hours_hm(avg_staff_hrs),
            "total_overtime_hours": round(tot_ot_all, 2),
            "total_break_minutes": tot_break_all,
            "full_day_count": full_day_count,
            "half_day_count": half_day_count,
            "short_count": short_count,
            "active_onsite_count": active_onsite_count,
            "early_exit_count": early_exit_count
        },
        "employees": rows
    }

def get_absent_employees_summary(date_str: Optional[str] = None, search: Optional[str] = None, shift_filter: Optional[str] = None, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Generates a list of all enrolled employees who have NOT punched in on a given date for a specific company tenant."""
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    if not date_str:
        date_str = today_str
    elif date_str > today_str:
        return []

    employees = get_all_employees(company_id=company_id)
    if not employees:
        return []

    # Get all employee IDs who have punched on date_str for this company tenant
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT DISTINCT employee_id FROM attendance_logs WHERE date = ? AND company_id = ?", (date_str, company_id))
    else:
        cursor.execute("SELECT DISTINCT employee_id FROM attendance_logs WHERE date = ?", (date_str,))
    punched_ids = set(str(r["employee_id"]) for r in cursor.fetchall())
    conn.close()

    absent_list = []
    for emp in employees:
        emp_id = str(emp.get("employee_id", ""))
        # Do not mark an employee as absent on dates before they were enrolled
        enroll_date = str(emp.get("created_at") or "").strip()[:10]
        if enroll_date and len(enroll_date) == 10 and date_str < enroll_date:
            continue

        if emp_id not in punched_ids:
            # Shift filter
            emp_shift = emp.get("assigned_shift_id") or "auto"
            if shift_filter and emp_shift != "auto" and emp_shift != shift_filter:
                continue

            # Search filter (name, employee_id, department)
            if search:
                s = search.lower().strip()
                name = (emp.get("name") or "").lower()
                dept = (emp.get("department") or "").lower()
                if s not in name and s not in emp_id.lower() and s not in dept:
                    continue

            absent_list.append({
                "id": emp.get("id"),
                "employee_id": emp_id,
                "name": emp.get("name"),
                "department": emp.get("department") or "General",
                "photo_path": emp.get("photo_path") or "",
                "assigned_shift_id": emp_shift,
                "company_id": emp.get("company_id") or company_id or "default-company",
                "date": date_str,
                "status": "Absent"
            })

    return absent_list

def get_employee_attendance_portal(employee_id: str, date_filter: Optional[str] = None, company_id: Optional[str] = None) -> Dict[str, Any]:
    """Retrieves authenticated employee profile, today check-in & check-out stats, and punch history."""
    check_and_update_short_leaves()
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT id, name, employee_id, department, photo_path, created_at, company_id FROM employees WHERE employee_id = ? AND company_id = ? AND COALESCE(is_deleted, 0) = 0", (employee_id, company_id))
    else:
        cursor.execute("SELECT id, name, employee_id, department, photo_path, created_at, company_id FROM employees WHERE employee_id = ? AND COALESCE(is_deleted, 0) = 0", (employee_id,))
    emp_row = cursor.fetchone()
    if not emp_row:
        conn.close()
        return {}

    emp_profile = dict(emp_row)
    cid = emp_profile.get("company_id") or company_id or "default-company"
    now = get_pkt_now()
    today_str = now.strftime("%Y-%m-%d")

    # Accurate multi-session work hours
    daily_summary = calculate_employee_daily_hours(employee_id, today_str, company_id=cid)

    cursor.execute("""
    SELECT count(DISTINCT date) as total_days
    FROM attendance_logs
    WHERE employee_id = ? AND company_id = ?
    """, (employee_id, cid))
    total_days_row = cursor.fetchone()
    total_days = total_days_row["total_days"] if total_days_row else 0

    month_prefix = now.strftime("%Y-%m")
    cursor.execute("""
    SELECT count(DISTINCT date) as month_days
    FROM attendance_logs
    WHERE employee_id = ? AND company_id = ? AND date LIKE ?
    """, (employee_id, cid, f"{month_prefix}%"))
    month_days_row = cursor.fetchone()
    month_days = month_days_row["month_days"] if month_days_row else 0

    if date_filter:
        cursor.execute("""
        SELECT id, camera_id, camera_name, confidence, snapshot_path, snapshot_image, date, time, timestamp, punch_type, shift_status, work_hours, company_id
        FROM attendance_logs
        WHERE employee_id = ? AND date = ? AND company_id = ?
        ORDER BY timestamp DESC, id DESC
        """, (employee_id, date_filter, cid))
    else:
        cursor.execute("""
        SELECT id, camera_id, camera_name, confidence, snapshot_path, snapshot_image, date, time, timestamp, punch_type, shift_status, work_hours, company_id
        FROM attendance_logs
        WHERE employee_id = ? AND company_id = ?
        ORDER BY timestamp DESC, id DESC
        LIMIT 100
        """, (employee_id, cid))
    logs = cursor.fetchall()
    conn.close()

    return {
        "employee": emp_profile,
        "today_stats": {
            "date": today_str,
            "check_in": daily_summary["first_in"],
            "check_out": daily_summary["last_out"],
            "total_days": total_days,
            "status": "Checked-In" if daily_summary["is_currently_in"] else ("Checked-Out" if daily_summary["last_out"] else "Absent"),
            "work_hours": daily_summary["total_hours_formatted"]
        },
        "stats": {
            "days_present_this_month": month_days,
            "total_days_present": total_days
        },
        "daily_summary": daily_summary,
        "logs": [dict(l) for l in logs]
    }

def update_employee_profile(employee_id: str, name: str, department: str = "General", assigned_shift_id: str = "auto", company_id: Optional[str] = None) -> bool:
    """Updates an employee's name, department, and assigned shift, marking the record for cloud re-sync."""
    conn = get_connection()
    cursor = conn.cursor()
    shift_val = assigned_shift_id or "auto"
    dept_val = department.strip() or "General"
    if company_id:
        cursor.execute("""
        UPDATE employees
        SET name = ?, department = ?, assigned_shift_id = ?, is_synced = 0
        WHERE employee_id = ? AND company_id = ?
        """, (name.strip(), dept_val, shift_val, employee_id, company_id))
    else:
        cursor.execute("""
        UPDATE employees
        SET name = ?, department = ?, assigned_shift_id = ?, is_synced = 0
        WHERE employee_id = ?
        """, (name.strip(), dept_val, shift_val, employee_id))
    updated = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return updated


def delete_employee(employee_id: str, company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT photo_path FROM employees WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    else:
        cursor.execute("SELECT photo_path FROM employees WHERE employee_id = ?", (employee_id,))
    row = cursor.fetchone()
    if row and row["photo_path"] and os.path.exists(row["photo_path"]):
        try:
            os.remove(row["photo_path"])
        except Exception:
            pass
    if company_id:
        cursor.execute("SELECT photo_path FROM employee_faces WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    else:
        cursor.execute("SELECT photo_path FROM employee_faces WHERE employee_id = ?", (employee_id,))
    faces = cursor.fetchall()
    for f in faces:
        if f["photo_path"] and os.path.exists(f["photo_path"]):
            try:
                os.remove(f["photo_path"])
            except Exception:
                pass
    if company_id:
        cursor.execute("DELETE FROM employee_faces WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
        cursor.execute("DELETE FROM employees WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
        cursor.execute("DELETE FROM users WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
    else:
        cursor.execute("DELETE FROM employee_faces WHERE employee_id = ?", (employee_id,))
        cursor.execute("DELETE FROM employees WHERE employee_id = ?", (employee_id,))
        cursor.execute("DELETE FROM users WHERE employee_id = ?", (employee_id,))
    conn.commit()
    conn.close()


# --- Multi-Shift Enterprise Management (CRUD & Assignment) ---

def get_shifts(enabled_only: bool = False, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    """Retrieves all configured shifts or only enabled ones, optionally filtered by company."""
    conn = get_connection()
    cursor = conn.cursor()
    query = "SELECT * FROM shifts"
    conditions = []
    params = []
    if enabled_only:
        conditions.append("is_enabled = 1")
    if company_id:
        conditions.append("company_id = ?")
        params.append(company_id)
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY is_enabled DESC, start_time ASC"
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_shift_by_id(shift_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves a single shift definition by its ID."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM shifts WHERE id = ?", (shift_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def add_or_update_shift(data: Dict[str, Any]) -> str:
    """Creates a new shift or updates an existing shift."""
    sid = data.get("id") or f"shift_{datetime.now().strftime('%M%S%f')[:8]}"
    name = data.get("name", "Custom Shift").strip()
    start_time = data.get("start_time", "09:00").strip()
    end_time = data.get("end_time", "18:00").strip()
    grace_minutes = int(data.get("grace_minutes", 15))
    short_leave_minutes = int(data.get("short_leave_minutes", 30))
    full_day_hours = float(data.get("full_day_hours", 8.0))
    half_day_hours = float(data.get("half_day_hours", 4.0))
    is_night_shift = int(data.get("is_night_shift", 0))
    is_enabled = int(data.get("is_enabled", 1))
    color_code = data.get("color_code", "orange")

    # Auto-detect if start_time > end_time -> cross-midnight night shift
    try:
        s_h, s_m = map(int, start_time.split(':')[:2])
        e_h, e_m = map(int, end_time.split(':')[:2])
        if (s_h * 60 + s_m) > (e_h * 60 + e_m):
            is_night_shift = 1
    except Exception:
        pass

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO shifts (id, name, start_time, end_time, grace_minutes, short_leave_minutes, full_day_hours, half_day_hours, is_night_shift, is_enabled, color_code)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        start_time = excluded.start_time,
        end_time = excluded.end_time,
        grace_minutes = excluded.grace_minutes,
        short_leave_minutes = excluded.short_leave_minutes,
        full_day_hours = excluded.full_day_hours,
        half_day_hours = excluded.half_day_hours,
        is_night_shift = excluded.is_night_shift,
        is_enabled = excluded.is_enabled,
        color_code = excluded.color_code
    """, (sid, name, start_time, end_time, grace_minutes, short_leave_minutes, full_day_hours, half_day_hours, is_night_shift, is_enabled, color_code))
    conn.commit()
    conn.close()
    return sid

def toggle_shift_enabled(shift_id: str, is_enabled: int):
    """Enables or disables a shift (e.g. for switching between 2-shift and 3-shift operations)."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("UPDATE shifts SET is_enabled = ? WHERE id = ?", (is_enabled, shift_id))
    conn.commit()
    conn.close()

def delete_shift(shift_id: str):
    """Deletes a shift configuration."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM shifts WHERE id = ?", (shift_id,))
    conn.commit()
    conn.close()

def assign_employee_shift(employee_id: str, shift_id: str, company_id: Optional[str] = None):
    """Assigns an employee to a specific shift, or 'auto' for dynamic arrival-based matching."""
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("UPDATE employees SET assigned_shift_id = ?, is_synced = 0 WHERE employee_id = ? AND company_id = ?", (shift_id, employee_id, company_id))
    else:
        cursor.execute("UPDATE employees SET assigned_shift_id = ?, is_synced = 0 WHERE employee_id = ?", (shift_id, employee_id))
    conn.commit()
    conn.close()

def match_shift_for_punch(time_str: str, employee_id: Optional[str] = None, company_id: Optional[str] = None) -> Tuple[Dict[str, Any], int]:
    """
    Intelligently matches a punch time to the correct shift using circular 24h clock math.
    Returns (matched_shift_dict, diff_minutes_from_start).
    diff > 0 means arrived after shift start (late if > grace).
    diff < 0 means arrived early.
    """
    # 1. Check if employee has a fixed assigned shift
    if employee_id:
        conn = get_connection()
        cursor = conn.cursor()
        if company_id:
            cursor.execute("SELECT assigned_shift_id FROM employees WHERE employee_id = ? AND company_id = ?", (employee_id, company_id))
        else:
            cursor.execute("SELECT assigned_shift_id FROM employees WHERE employee_id = ?", (employee_id,))
        emp_row = cursor.fetchone()
        conn.close()
        if emp_row and emp_row["assigned_shift_id"] and emp_row["assigned_shift_id"] != "auto":
            assigned_shift = get_shift_by_id(emp_row["assigned_shift_id"])
            if assigned_shift and assigned_shift.get("is_enabled", 1):
                try:
                    p_h, p_m = map(int, time_str.split(':')[:2])
                    s_h, s_m = map(int, assigned_shift["start_time"].split(':')[:2])
                    diff = (p_h * 60 + p_m - (s_h * 60 + s_m)) % 1440
                    if diff > 720:
                        diff -= 1440
                    return assigned_shift, diff
                except Exception:
                    pass

    # 2. Auto-Detect: Find closest enabled shift
    enabled_shifts = get_shifts(enabled_only=True, company_id=company_id)
    if not enabled_shifts:
        # Fallback to system settings default shift
        return {
            "id": "shift_default",
            "name": get_setting("shift_name", "General Shift", company_id=company_id),
            "start_time": get_setting("shift_start", "09:00", company_id=company_id),
            "end_time": get_setting("shift_end", "18:00", company_id=company_id),
            "grace_minutes": int(get_setting("grace_minutes", "15", company_id=company_id)),
            "short_leave_minutes": int(get_setting("short_leave_minutes", "30", company_id=company_id)),
            "full_day_hours": float(get_setting("full_day_hours", "8.0", company_id=company_id)),
            "half_day_hours": float(get_setting("half_day_hours", "4.0", company_id=company_id)),
            "is_night_shift": 0,
            "color_code": "orange"
        }, 0

    try:
        p_h, p_m = map(int, time_str.split(':')[:2])
        p_mins = p_h * 60 + p_m
        best_shift = None
        min_dist = 999999
        best_diff = 0

        for s in enabled_shifts:
            s_h, s_m = map(int, s["start_time"].split(':')[:2])
            s_mins = s_h * 60 + s_m
            diff = (p_mins - s_mins) % 1440
            if diff > 720:
                diff -= 1440
            abs_diff = abs(diff)
            if abs_diff < min_dist:
                min_dist = abs_diff
                best_diff = diff
                best_shift = s

        return best_shift or enabled_shifts[0], best_diff
    except Exception:
        return enabled_shifts[0], 0

# Dynamic Multi-Shift Status Engine
def calculate_shift_status(punch_time_str: str, punch_type: str = "IN", employee_id: Optional[str] = None, date_str: Optional[str] = None, company_id: Optional[str] = None) -> Tuple[str, str, str]:
    """
    Calculates On-Time, Late, Early Exit, or Re-entry based on matched shift.
    Returns Tuple: (shift_status, shift_id, shift_name).
    """
    try:
        matched_shift, diff_mins = match_shift_for_punch(punch_time_str, employee_id, company_id=company_id)
        shift_id = matched_shift.get("id", "")
        shift_name = matched_shift.get("name", "General Shift")
        grace_mins = int(matched_shift.get("grace_minutes", 15))
        half_day_hours = float(matched_shift.get("half_day_hours", 4.0))
        half_day_mins = int(half_day_hours * 60)

        if punch_type == "IN":
            if employee_id and date_str:
                conn_chk = get_connection()
                c_chk = conn_chk.cursor()
                if company_id:
                    c_chk.execute("""
                    SELECT id FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND (punch_type = 'IN' OR punch_type IS NULL) AND company_id = ?
                    LIMIT 1
                    """, (employee_id, date_str, company_id))
                else:
                    c_chk.execute("""
                    SELECT id FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND (punch_type = 'IN' OR punch_type IS NULL)
                    LIMIT 1
                    """, (employee_id, date_str))
                first_in = c_chk.fetchone()
                if company_id:
                    c_chk.execute("""
                    SELECT id, shift_status FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND punch_type = 'OUT' AND company_id = ?
                    ORDER BY id DESC LIMIT 1
                    """, (employee_id, date_str, company_id))
                else:
                    c_chk.execute("""
                    SELECT id, shift_status FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND punch_type = 'OUT'
                    ORDER BY id DESC LIMIT 1
                    """, (employee_id, date_str))
                last_out = c_chk.fetchone()
                conn_chk.close()
                if first_in:
                    if last_out and "Short Leave" in (last_out["shift_status"] or ""):
                        return "Re-entry (Post Short Leave)", shift_id, shift_name
                    return "Re-entry", shift_id, shift_name

            if diff_mins <= grace_mins:
                if diff_mins < -30:
                    status = f"Early Arrival ({abs(diff_mins)}m)"
                else:
                    status = "On-Time"
            elif diff_mins > half_day_mins:
                dur_str = f"{diff_mins // 60}h {diff_mins % 60}m" if diff_mins >= 60 else f"{diff_mins}m"
                status = f"Late - Half Day ({dur_str})"
            else:
                dur_str = f"{diff_mins // 60}h {diff_mins % 60}m" if diff_mins >= 60 else f"{diff_mins}m"
                status = f"Late ({dur_str})"

            return status, shift_id, shift_name

        elif punch_type == "OUT":
            # If employee checked in today, check against their checked-in shift
            if employee_id and date_str:
                conn_chk = get_connection()
                c_chk = conn_chk.cursor()
                if company_id:
                    c_chk.execute("""
                    SELECT shift_id, shift_name FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND punch_type = 'IN' AND company_id = ?
                    ORDER BY id DESC LIMIT 1
                    """, (employee_id, date_str, company_id))
                else:
                    c_chk.execute("""
                    SELECT shift_id, shift_name FROM attendance_logs
                    WHERE employee_id = ? AND date = ? AND punch_type = 'IN'
                    ORDER BY id DESC LIMIT 1
                    """, (employee_id, date_str))
                last_in_row = c_chk.fetchone()
                conn_chk.close()
                if last_in_row and last_in_row["shift_id"]:
                    in_shift = get_shift_by_id(last_in_row["shift_id"])
                    if in_shift:
                        matched_shift = in_shift
                        shift_id = in_shift.get("id", shift_id)
                        shift_name = in_shift.get("name", shift_name)

            # Compare against shift end time
            p_h, p_m = map(int, punch_time_str.split(':')[:2])
            s_h, s_m = map(int, matched_shift.get("start_time", "09:00").split(':')[:2])
            e_h, e_m = map(int, matched_shift.get("end_time", "18:00").split(':')[:2])
            p_mins = p_h * 60 + p_m
            s_mins = s_h * 60 + s_m
            e_mins = e_h * 60 + e_m

            if e_mins >= s_mins:
                # Same-day shift (including >12h shifts like 09:00-23:00): direct comparison without wrap-around
                out_diff = p_mins - e_mins
            else:
                # Overnight night shift (e.g. 22:00-06:00)
                out_diff = (p_mins - e_mins) % 1440
                if out_diff > 720:
                    out_diff -= 1440

            if out_diff >= 0:
                status = "Completed Shift"
            else:
                mins_early = abs(out_diff)
                dur_str = f"{mins_early // 60}h {mins_early % 60}m" if mins_early >= 60 else f"{mins_early}m"
                status = f"Early Exit ({dur_str})"

            return status, shift_id, shift_name

        return "Normal", shift_id, shift_name
    except Exception:
        return ("On-Time" if punch_type == "IN" else "Normal"), "", ""


def check_and_update_short_leaves():
    """Background check: If an employee checked OUT before shift end and hasn't re-entered within configured duration, mark Short Leave."""
    try:
        now = get_pkt_now()
        today = now.strftime("%Y-%m-%d")
        now_dt = now.replace(tzinfo=None)

        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("""
        SELECT id, employee_id, employee_name, time, timestamp, shift_status, company_id
        FROM attendance_logs
        WHERE date = ? AND punch_type = 'OUT' AND (
            shift_status LIKE 'Early Exit%'
            OR shift_status LIKE 'Break%'
            OR shift_status LIKE 'Short Leave%'
        )
        ORDER BY id ASC
        """, (today,))
        out_rows = cursor.fetchall()
        for row in out_rows:
            log_id = row["id"]
            emp_id = row["employee_id"]
            emp_name = row["employee_name"]
            ts_str = row["timestamp"]
            cid = row["company_id"] if "company_id" in row.keys() else "default-company"
            short_leave_thresh = int(get_setting("short_leave_minutes", "30", company_id=cid))
            current_status = row["shift_status"] or ""
            try:
                out_dt = datetime.fromisoformat(ts_str) if "T" in ts_str else datetime.strptime(ts_str, "%Y-%m-%d %H:%M:%S")
            except Exception:
                continue

            cursor.execute("""
            SELECT id, time, timestamp FROM attendance_logs
            WHERE employee_id = ? AND date = ? AND punch_type = 'IN' AND timestamp > ? AND company_id = ?
            ORDER BY id ASC LIMIT 1
            """, (emp_id, today, ts_str, cid))
            re_in = cursor.fetchone()
            brk_enabled = get_setting("break_enabled", "1", company_id=cid) == "1"
            in_official_break = False
            b_end_dt = None
            if brk_enabled:
                try:
                    b_start_str = get_setting("break_start", "13:00", company_id=cid).strip()
                    b_end_str = get_setting("break_end", "14:00", company_id=cid).strip()
                    b_start_dt = datetime.strptime(f"{today} {b_start_str}:00", "%Y-%m-%d %H:%M:%S")
                    b_end_dt = datetime.strptime(f"{today} {b_end_str}:00", "%Y-%m-%d %H:%M:%S")
                    if (b_start_dt - timedelta(minutes=10)) <= out_dt <= b_end_dt:
                        in_official_break = True
                except Exception:
                    pass

            if re_in:
                re_in_ts = re_in["timestamp"]
                try:
                    re_in_dt = datetime.fromisoformat(re_in_ts) if "T" in re_in_ts else datetime.strptime(re_in_ts, "%Y-%m-%d %H:%M:%S")
                    away_mins = int((re_in_dt - out_dt).total_seconds() / 60.0)
                except Exception:
                    away_mins = 0
                if in_official_break and b_end_dt is not None and re_in_dt <= (b_end_dt + timedelta(minutes=short_leave_thresh)):
                    new_status = f"Break ({away_mins}m)"
                elif away_mins >= short_leave_thresh:
                    new_status = f"Short Leave ({away_mins}m)"
                else:
                    new_status = f"Break ({away_mins}m)"
                if current_status != new_status:
                    cursor.execute("UPDATE attendance_logs SET shift_status = ? WHERE id = ?", (new_status, log_id))
                    conn.commit()
            else:
                if in_official_break and b_end_dt is not None and now_dt <= (b_end_dt + timedelta(minutes=short_leave_thresh)):
                    continue
                mins_since_out = (now_dt - out_dt).total_seconds() / 60.0
                if mins_since_out >= float(short_leave_thresh):
                    mins_away = int(mins_since_out)
                    new_status = f"Short Leave ({mins_away}m away)"
                    if current_status != new_status:
                        cursor.execute("UPDATE attendance_logs SET shift_status = ? WHERE id = ?", (new_status, log_id))
                        conn.commit()
        conn.close()
    except Exception:
        pass

_last_auto_checkout_ts = 0.0

def auto_checkout_expired_days(max_days_back: int = 30, force: bool = False) -> int:
    """After midnight PKT, automatically checks out any previous-day open IN punches that never checked out."""
    global _last_auto_checkout_ts
    now_epoch = datetime.now().timestamp()
    if not force and (now_epoch - _last_auto_checkout_ts) < 60.0:
        return 0
    _last_auto_checkout_ts = now_epoch

    created_count = 0
    try:
        now = get_pkt_now()
        today_str = now.strftime("%Y-%m-%d")
        cutoff_str = (now - timedelta(days=max_days_back)).strftime("%Y-%m-%d")

        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("""
            SELECT a.id, a.employee_id, a.employee_name, a.time, a.timestamp,
                   a.shift_id, a.shift_name, a.date, COALESCE(a.company_id, 'default-company') AS cid
            FROM attendance_logs a
            INNER JOIN (
                SELECT employee_id, date, COALESCE(company_id, 'default-company') AS cid, MAX(id) AS max_id
                FROM attendance_logs
                WHERE date < ? AND date >= ?
                GROUP BY employee_id, date, COALESCE(company_id, 'default-company')
            ) latest ON a.id = latest.max_id
            WHERE UPPER(COALESCE(a.punch_type, 'IN')) = 'IN'
        """, (today_str, cutoff_str))
        open_rows = cursor.fetchall()

        for row in open_rows:
            d_str = row["date"]
            cid = row["cid"]
            emp_id = row["employee_id"]
            emp_name = row["employee_name"]
            s_id = row["shift_id"] or ""
            s_name = row["shift_name"] or "General Shift"

            end_time = "18:00"
            is_night = 0
            if s_id:
                s_obj = get_shift_by_id(s_id)
                if s_obj:
                    end_time = (s_obj.get("end_time") or "18:00").strip()
                    is_night = int(s_obj.get("is_night_shift", 0) or 0)
                    s_name = s_obj.get("name", s_name)
            else:
                end_time = get_setting("shift_end", "18:00", company_id=cid).strip()

            # Do not auto-close overnight night shifts at midnight
            if is_night == 1:
                continue

            ts_val = row["timestamp"] or ""
            try:
                in_dt = datetime.fromisoformat(ts_val) if "T" in ts_val else datetime.strptime(ts_val, "%Y-%m-%d %H:%M:%S")
            except Exception:
                try:
                    in_dt = datetime.strptime(f"{d_str} {row['time']}", "%Y-%m-%d %H:%M:%S")
                except Exception:
                    continue

            try:
                shift_end_dt = datetime.strptime(f"{d_str} {end_time}:00", "%Y-%m-%d %H:%M:%S")
            except Exception:
                shift_end_dt = datetime.strptime(f"{d_str} 18:00:00", "%Y-%m-%d %H:%M:%S")

            out_dt = shift_end_dt if shift_end_dt > in_dt else datetime.strptime(f"{d_str} 23:59:00", "%Y-%m-%d %H:%M:%S")
            work_hrs = round(max(0.0, (out_dt - in_dt).total_seconds() / 3600.0), 2)
            out_time_str = out_dt.strftime("%H:%M:%S")
            out_ts_str = out_dt.strftime("%Y-%m-%d %H:%M:%S")

            cursor.execute("""
                INSERT INTO attendance_logs (
                    employee_id, employee_name, camera_id, camera_name, confidence,
                    snapshot_path, snapshot_image, covering_type, punch_type, shift_status,
                    work_hours, shift_id, shift_name, date, time, timestamp, company_id, is_synced
                ) VALUES (?, ?, 'system_auto', 'System Auto-Checkout', 100.0, '', '', 'Normal', 'OUT', 'Auto Check-Out', ?, ?, ?, ?, ?, ?, ?, 0)
            """, (emp_id, emp_name, work_hrs, s_id, s_name, d_str, out_time_str, out_ts_str, cid))
            created_count += 1

        if created_count > 0:
            conn.commit()
        conn.close()
    except Exception:
        pass
    return created_count

def get_last_punch_today(employee_id: str, date_str: str, company_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("""
        SELECT id, punch_type, time, timestamp, shift_status, camera_name
        FROM attendance_logs
        WHERE employee_id = ? AND date = ? AND company_id = ?
        ORDER BY timestamp DESC, id DESC
        LIMIT 1
        """, (employee_id, date_str, company_id))
    else:
        cursor.execute("""
        SELECT id, punch_type, time, timestamp, shift_status, camera_name
        FROM attendance_logs
        WHERE employee_id = ? AND date = ?
        ORDER BY timestamp DESC, id DESC
        LIMIT 1
        """, (employee_id, date_str))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def is_in_punch_cooldown(employee_id: str, cooldown_minutes: int = 5, required_punch_type: Optional[str] = None, company_id: Optional[str] = None) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        if required_punch_type:
            cursor.execute("""
            SELECT timestamp FROM attendance_logs
            WHERE employee_id = ? AND punch_type = ? AND company_id = ?
            ORDER BY id DESC LIMIT 1
            """, (employee_id, required_punch_type, company_id))
        else:
            cursor.execute("""
            SELECT timestamp FROM attendance_logs
            WHERE employee_id = ? AND company_id = ?
            ORDER BY id DESC LIMIT 1
            """, (employee_id, company_id))
    else:
        if required_punch_type:
            cursor.execute("""
            SELECT timestamp FROM attendance_logs
            WHERE employee_id = ? AND punch_type = ?
            ORDER BY id DESC LIMIT 1
            """, (employee_id, required_punch_type))
        else:
            cursor.execute("""
            SELECT timestamp FROM attendance_logs
            WHERE employee_id = ?
            ORDER BY id DESC LIMIT 1
            """, (employee_id,))
    row = cursor.fetchone()
    conn.close()
    if not row or not row["timestamp"]:
        return False
    try:
        last_time_str = row["timestamp"]
        if "T" in last_time_str:
            last_time = datetime.fromisoformat(last_time_str)
        else:
            last_time = datetime.strptime(last_time_str, "%Y-%m-%d %H:%M:%S")
        diff = (datetime.now() - last_time).total_seconds() / 60.0
        return diff < cooldown_minutes
    except Exception:
        return False

def is_in_cooldown(employee_id: str, cooldown_minutes: int = 30) -> bool:
    return is_in_punch_cooldown(employee_id, cooldown_minutes)

def log_attendance(
    employee_id: str,
    employee_name: str,
    camera_id: str,
    camera_name: str,
    confidence: float,
    snapshot_path: str = "",
    snapshot_image: str = "",
    covering_type: str = "Normal",
    punch_type: str = "IN",
    company_id: Optional[str] = None
):
    if not company_id:
        emp = get_employee_by_id(employee_id)
        company_id = emp.get("company_id", "default-company") if emp else "default-company"

    check_and_update_short_leaves()
    now = get_pkt_now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    timestamp_str = now.strftime("%Y-%m-%d %H:%M:%S")

    # Calculate shift status dynamically based on matched shift
    shift_status, shift_id, shift_name = calculate_shift_status(time_str, punch_type, employee_id=employee_id, date_str=date_str, company_id=company_id)

    # Calculate work hours for this session if checking out
    work_hours = 0.0
    if punch_type == "OUT":
        last_punch = get_last_punch_today(employee_id, date_str, company_id=company_id)
        if last_punch and last_punch.get("punch_type") == "IN":
            try:
                in_ts = last_punch["timestamp"]
                in_dt = datetime.fromisoformat(in_ts) if "T" in in_ts else datetime.strptime(in_ts, "%Y-%m-%d %H:%M:%S")
                work_seconds = max(0.0, (now.replace(tzinfo=None) - in_dt).total_seconds())
                work_hours = round(work_seconds / 3600.0, 2)
            except Exception:
                work_hours = 0.0

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO attendance_logs (
        employee_id, employee_name, camera_id, camera_name,
        confidence, snapshot_path, snapshot_image, covering_type,
        punch_type, shift_status, work_hours, shift_id, shift_name,
        date, time, is_synced, timestamp, company_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    """, (
        employee_id, employee_name, camera_id, camera_name,
        confidence, snapshot_path, snapshot_image, covering_type,
        punch_type, shift_status, work_hours, shift_id, shift_name,
        date_str, time_str, timestamp_str, company_id
    ))
    log_id = cursor.lastrowid
    conn.commit()
    conn.close()
    return log_id

def add_manual_attendance(
    employee_id: str,
    employee_name: Optional[str] = None,
    date_str: Optional[str] = None,
    time_str: Optional[str] = None,
    punch_type: str = "IN",
    reason: str = "Manual Admin Punch",
    camera_name: str = "Admin Manual Entry",
    company_id: Optional[str] = None
) -> Dict[str, Any]:
    """Records manual attendance with dynamic shift compliance calculation."""
    try:
        employee_id = str(employee_id).strip()
        if not company_id:
            emp = get_employee_by_id(employee_id)
            company_id = emp.get("company_id", "default-company") if emp else "default-company"

        if not employee_name or not str(employee_name).strip():
            emp = get_employee_by_id(employee_id, company_id=company_id)
            if emp and emp.get("name"):
                employee_name = emp["name"]
            else:
                employee_name = f"Staff #{employee_id}"
        else:
            employee_name = str(employee_name).strip()

        now = datetime.now()
        if not date_str or not str(date_str).strip():
            date_str = now.strftime("%Y-%m-%d")
        else:
            date_str = str(date_str).strip()
            if "/" in date_str:
                for fmt in ["%m/%d/%Y", "%d/%m/%Y", "%Y/%m/%d"]:
                    try:
                        date_str = datetime.strptime(date_str, fmt).strftime("%Y-%m-%d")
                        break
                    except ValueError:
                        pass

        if not time_str or not str(time_str).strip():
            time_str = now.strftime("%H:%M:%S")
        else:
            time_str = str(time_str).strip()
            if "AM" in time_str.upper() or "PM" in time_str.upper():
                for tfmt in ["%I:%M:%S %p", "%I:%M %p", "%I:%M:%S%p", "%I:%M%p"]:
                    try:
                        time_str = datetime.strptime(time_str.upper().strip(), tfmt).strftime("%H:%M:%S")
                        break
                    except ValueError:
                        pass
            if len(time_str) == 5:
                time_str += ":00"

        timestamp_str = f"{date_str} {time_str}"
        shift_status, shift_id, shift_name = calculate_shift_status(time_str, punch_type, employee_id=employee_id, date_str=date_str, company_id=company_id)
        if reason:
            shift_status = f"{shift_status} - {reason}"

        work_hours = 0.0
        if punch_type == "OUT":
            conn_prev = get_connection()
            c_prev = conn_prev.cursor()
            c_prev.execute("""
            SELECT time, timestamp FROM attendance_logs
            WHERE employee_id = ? AND date = ? AND (punch_type = 'IN' OR punch_type IS NULL) AND company_id = ?
            ORDER BY timestamp ASC LIMIT 1
            """, (employee_id, date_str, company_id))
            in_row = c_prev.fetchone()
            conn_prev.close()
            if in_row:
                try:
                    in_dt = datetime.strptime(f"{date_str} {in_row['time']}", "%Y-%m-%d %H:%M:%S")
                    out_dt = datetime.strptime(timestamp_str, "%Y-%m-%d %H:%M:%S")
                    diff = max(0.0, (out_dt - in_dt).total_seconds())
                    work_hours = round(diff / 3600.0, 2)
                except Exception:
                    work_hours = 0.0

        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("""
        INSERT INTO attendance_logs (
            employee_id, employee_name, camera_id, camera_name,
            confidence, snapshot_path, snapshot_image, covering_type,
            punch_type, shift_status, work_hours, shift_id, shift_name,
            date, time, is_synced, timestamp, company_id
        )
        VALUES (?, ?, 'manual_entry', ?, 1.0, '', '', 'Normal', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
        """, (
            employee_id, employee_name, camera_name,
            punch_type, shift_status, work_hours, shift_id, shift_name,
            date_str, time_str, timestamp_str, company_id
        ))
        new_id = cursor.lastrowid
        conn.commit()
        conn.close()

        return {
            "success": True,
            "id": new_id,
            "employee_id": employee_id,
            "employee_name": employee_name,
            "punch_type": punch_type,
            "shift_status": shift_status,
            "date": date_str,
            "time": time_str,
            "work_hours": work_hours
        }
    except Exception as e:
        logger.error(f"Error in add_manual_attendance: {e}", exc_info=True)
        return {
            "success": False,
            "error": str(e)
        }

def get_attendance_logs(date_filter: Optional[str] = None, search: Optional[str] = None, shift_filter: Optional[str] = None, limit: int = 200, company_id: Optional[str] = None):
    check_and_update_short_leaves()
    conn = get_connection()
    cursor = conn.cursor()
    query = """
    SELECT a.id, a.employee_id, a.employee_name, a.camera_id, a.camera_name, a.confidence,
           a.snapshot_path, a.snapshot_image, a.covering_type, a.punch_type, a.shift_status, a.work_hours,
           a.shift_id, a.shift_name, a.date, a.time, a.timestamp, a.company_id,
           e.photo_path AS employee_photo
    FROM attendance_logs a
    LEFT JOIN employees e
      ON a.employee_id = e.employee_id
     AND COALESCE(a.company_id, 'default-company') = COALESCE(e.company_id, 'default-company')
    """
    params = []
    conditions = []
    if company_id:
        conditions.append("a.company_id = ?")
        params.append(company_id)
    if date_filter:
        conditions.append("a.date = ?")
        params.append(date_filter)
    if search:
        conditions.append("(a.employee_name LIKE ? OR a.employee_id LIKE ? OR COALESCE(e.department, '') LIKE ?)")
        params.extend([f"%{search}%", f"%{search}%", f"%{search}%"])
    if shift_filter:
        conditions.append("a.shift_id = ?")
        params.append(shift_filter)
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY a.timestamp DESC, a.id DESC LIMIT ?"
    params.append(limit)
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_attendance_log(log_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT snapshot_path FROM attendance_logs WHERE id = ?", (log_id,))
    row = cursor.fetchone()
    if row and row["snapshot_path"] and os.path.exists(row["snapshot_path"]):
        try:
            os.remove(row["snapshot_path"])
        except Exception:
            pass
    cursor.execute("DELETE FROM attendance_logs WHERE id = ?", (log_id,))
    conn.commit()
    conn.close()

def has_attendance_today(employee_id: str, date_str: Optional[str] = None, company_id: Optional[str] = None) -> bool:
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    if not date_str:
        date_str = today_str
    elif date_str > today_str:
        return False
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT id FROM attendance_logs WHERE employee_id = ? AND date = ? AND company_id = ? LIMIT 1", (employee_id, date_str, company_id))
    else:
        cursor.execute("SELECT id FROM attendance_logs WHERE employee_id = ? AND date = ? LIMIT 1", (employee_id, date_str))
    row = cursor.fetchone()
    conn.close()
    return row is not None

# Detection Events CRUD
def is_in_event_cooldown(employee_id: str, cooldown_minutes: int = 5, company_id: Optional[str] = None) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT timestamp FROM detection_events WHERE employee_id = ? AND company_id = ? ORDER BY id DESC LIMIT 1", (employee_id, company_id))
        ev_row = cursor.fetchone()
        cursor.execute("SELECT timestamp FROM attendance_logs WHERE employee_id = ? AND company_id = ? ORDER BY id DESC LIMIT 1", (employee_id, company_id))
        att_row = cursor.fetchone()
    else:
        cursor.execute("SELECT timestamp FROM detection_events WHERE employee_id = ? ORDER BY id DESC LIMIT 1", (employee_id,))
        ev_row = cursor.fetchone()
        cursor.execute("SELECT timestamp FROM attendance_logs WHERE employee_id = ? ORDER BY id DESC LIMIT 1", (employee_id,))
        att_row = cursor.fetchone()
    conn.close()

    now_pkt = get_pkt_now().replace(tzinfo=None)
    for row, min_mins in ((ev_row, cooldown_minutes), (att_row, max(2, cooldown_minutes))):
        if not row or not row["timestamp"]:
            continue
        try:
            last_time_str = row["timestamp"]
            if "T" in last_time_str:
                last_time = datetime.fromisoformat(last_time_str).replace(tzinfo=None)
            else:
                last_time = datetime.strptime(last_time_str[:19], "%Y-%m-%d %H:%M:%S")
            diff = (now_pkt - last_time).total_seconds() / 60.0
            if diff < min_mins:
                return True
        except Exception:
            continue
    return False

def log_detection_event(
    employee_id: str,
    employee_name: str,
    camera_id: str,
    camera_name: str,
    confidence: float,
    snapshot_path: str = "",
    event_type: str = "Passage / Re-entry",
    snapshot_image: str = "",
    covering_type: str = "Normal",
    is_alert: int = 0,
    company_id: Optional[str] = None
) -> int:
    now = get_pkt_now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    timestamp_str = now.strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()

    if not company_id:
        cursor.execute("SELECT company_id FROM camera_configs WHERE id = ?", (camera_id,))
        c_row = cursor.fetchone()
        if c_row and c_row["company_id"]:
            company_id = c_row["company_id"]
        elif employee_id and employee_id != "UNKNOWN":
            cursor.execute("SELECT company_id FROM employees WHERE employee_id = ?", (employee_id,))
            e_row = cursor.fetchone()
            if e_row and e_row["company_id"]:
                company_id = e_row["company_id"]
        if not company_id:
            company_id = "default-company"

    cursor.execute("""
    INSERT INTO detection_events (
        employee_id, employee_name, camera_id, camera_name,
        confidence, snapshot_path, snapshot_image, covering_type,
        is_alert, date, time, event_type, is_synced, timestamp, company_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    """, (
        employee_id, employee_name, camera_id, camera_name,
        confidence, snapshot_path, snapshot_image, covering_type,
        is_alert, date_str, time_str, event_type, timestamp_str, company_id
    ))
    event_id = cursor.lastrowid
    conn.commit()
    conn.close()
    return event_id

def get_detection_events(date_filter: Optional[str] = None, search: Optional[str] = None, limit: int = 200, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    query = """
    SELECT d.id, d.employee_id, d.employee_name, d.camera_id, d.camera_name, d.confidence,
           d.snapshot_path, d.snapshot_image, d.covering_type, d.is_alert, d.date, d.time, d.event_type, d.timestamp, d.company_id
    FROM detection_events d
    LEFT JOIN employees e
      ON d.employee_id = e.employee_id
     AND COALESCE(d.company_id, 'default-company') = COALESCE(e.company_id, 'default-company')
    """
    params = []
    conditions = []
    if company_id:
        conditions.append("d.company_id = ?")
        params.append(company_id)
    if date_filter:
        conditions.append("d.date = ?")
        params.append(date_filter)
    if search:
        conditions.append("(d.employee_name LIKE ? OR d.employee_id LIKE ? OR COALESCE(e.department, '') LIKE ? OR d.camera_name LIKE ?)")
        params.extend([f"%{search}%", f"%{search}%", f"%{search}%", f"%{search}%"])
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY d.timestamp DESC, d.id DESC LIMIT ?"
    params.append(limit)
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_detection_event(event_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT snapshot_path FROM detection_events WHERE id = ?", (event_id,))
    row = cursor.fetchone()
    if row and row["snapshot_path"] and os.path.exists(row["snapshot_path"]):
        try:
            os.remove(row["snapshot_path"])
        except Exception:
            pass
    cursor.execute("DELETE FROM detection_events WHERE id = ?", (event_id,))
    conn.commit()
    conn.close()

# Unknown Faces CRUD
def log_unknown_face(
    camera_id: str,
    camera_name: str,
    snapshot_path: str,
    confidence: float = 0.0,
    snapshot_image: str = "",
    covering_type: str = "Normal",
    is_alert: int = 0,
    company_id: Optional[str] = None
) -> int:
    now = get_pkt_now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    timestamp_str = now.strftime("%Y-%m-%d %H:%M:%S")

    conn = get_connection()
    cursor = conn.cursor()

    if not company_id:
        cursor.execute("SELECT company_id FROM camera_configs WHERE id = ?", (camera_id,))
        c_row = cursor.fetchone()
        company_id = c_row["company_id"] if c_row and c_row["company_id"] else "default-company"

    cursor.execute("""
    INSERT INTO unknown_faces (
        camera_id, camera_name, snapshot_path, snapshot_image,
        confidence, covering_type, is_alert, date, time, is_synced, timestamp, company_id
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
    """, (
        camera_id, camera_name, snapshot_path, snapshot_image,
        confidence, covering_type, is_alert, date_str, time_str, timestamp_str, company_id
    ))
    unknown_id = cursor.lastrowid
    conn.commit()
    conn.close()
    return unknown_id

def get_unknown_faces(date_filter: Optional[str] = None, limit: int = 150, company_id: Optional[str] = None) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    query = """
    SELECT id, camera_id, camera_name, snapshot_path, snapshot_image, confidence, covering_type, is_alert, date, time, timestamp, company_id
    FROM unknown_faces
    """
    params = []
    conditions = []
    if company_id:
        conditions.append("company_id = ?")
        params.append(company_id)
    if date_filter:
        conditions.append("date = ?")
        params.append(date_filter)
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY timestamp DESC, id DESC LIMIT ?"
    params.append(limit)
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_unknown_face_by_id(unknown_id: int) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM unknown_faces WHERE id = ?", (unknown_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def delete_unknown_face(unknown_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT snapshot_path FROM unknown_faces WHERE id = ?", (unknown_id,))
    row = cursor.fetchone()
    if row and row["snapshot_path"] and os.path.exists(row["snapshot_path"]):
        try:
            os.remove(row["snapshot_path"])
        except Exception:
            pass
    cursor.execute("DELETE FROM unknown_faces WHERE id = ?", (unknown_id,))
    conn.commit()
    conn.close()

# Cameras CRUD
def get_cameras(company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("SELECT * FROM camera_configs WHERE company_id = ? ORDER BY id ASC", (company_id,))
    else:
        cursor.execute("SELECT * FROM camera_configs ORDER BY id ASC")
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def update_camera(cam_id: str, name: str, rtsp_url: str, is_enabled: int, frame_skip: int, company_id: Optional[str] = None) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, company_id FROM camera_configs WHERE id = ?", (cam_id,))
    row = cursor.fetchone()
    if not row:
        conn.close()
        return None

    cam_cid = row["company_id"] or "default-company"
    # If company_id is provided and caller is scoped tenant admin, ensure they own this camera
    if company_id and company_id != "default-company" and cam_cid != company_id:
        conn.close()
        return None

    cursor.execute("""
    UPDATE camera_configs
    SET name = ?, rtsp_url = ?, is_enabled = ?, frame_skip = ?
    WHERE id = ?
    """, (name, rtsp_url, is_enabled, frame_skip, cam_id))
    conn.commit()
    conn.close()
    return {
        "id": cam_id,
        "name": name,
        "rtsp_url": rtsp_url,
        "is_enabled": is_enabled,
        "frame_skip": frame_skip,
        "company_id": cam_cid
    }

def add_camera(cam_id: str, name: str, rtsp_url: str, is_enabled: int = 1, frame_skip: int = 2, company_id: str = "default-company"):
    conn = get_connection()
    cursor = conn.cursor()
    # Safeguard: Never overwrite a camera belonging to a different company
    cursor.execute("SELECT id, company_id FROM camera_configs WHERE id = ?", (cam_id,))
    existing = cursor.fetchone()
    if existing and existing["company_id"] != company_id:
        import time
        clean_cid = company_id.replace('-', '_')[:10]
        cam_id = f"cam_{clean_cid}_{int(time.time())}"

    cursor.execute("""
    INSERT OR REPLACE INTO camera_configs (id, name, rtsp_url, is_enabled, frame_skip, target_width, target_height, company_id)
    VALUES (?, ?, ?, ?, ?, 640, 360, ?)
    """, (cam_id, name, rtsp_url, is_enabled, frame_skip, company_id))
    conn.commit()
    conn.close()
    return cam_id

def delete_camera(cam_id: str, company_id: Optional[str] = None):
    conn = get_connection()
    cursor = conn.cursor()
    if company_id:
        cursor.execute("DELETE FROM camera_configs WHERE id = ? AND company_id = ?", (cam_id, company_id))
    else:
        cursor.execute("DELETE FROM camera_configs WHERE id = ?", (cam_id,))
    conn.commit()
    conn.close()

# System Settings
def get_setting(key: str, default: str = "", company_id: Optional[str] = "default-company") -> str:
    try:
        conn = get_connection()
        cursor = conn.cursor()
        target_cid = company_id or "default-company"
        cursor.execute("SELECT value FROM system_settings WHERE key = ? AND company_id = ?", (key, target_cid))
        row = cursor.fetchone()
        if not row and target_cid != "default-company":
            cursor.execute("SELECT value FROM system_settings WHERE key = ? AND company_id = 'default-company'", (key,))
            row = cursor.fetchone()
        conn.close()
        return row["value"] if row else default
    except Exception:
        return default

def update_setting(key: str, value: str, company_id: Optional[str] = "default-company"):
    try:
        conn = get_connection()
        cursor = conn.cursor()
        target_cid = company_id or "default-company"
        cursor.execute("""
        INSERT INTO system_settings (key, value, company_id)
        VALUES (?, ?, ?)
        ON CONFLICT(key, company_id) DO UPDATE SET value = excluded.value
        """, (key, str(value), target_cid))
        conn.commit()
        conn.close()
    except Exception:
        pass

# Cloud Sync Helpers
def get_unsynced_employees(limit: int = 200):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, employee_id, name, department, photo_path, company_id, created_at FROM employees WHERE is_synced = 0 ORDER BY id ASC LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def mark_employees_synced(emp_ids: List[Any]):
    if not emp_ids:
        return
    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join(["?"] * len(emp_ids))
    # Support integer primary keys (preferred, tenant-safe) or legacy string employee_id
    if isinstance(emp_ids[0], int):
        cursor.execute(f"UPDATE employees SET is_synced = 1 WHERE id IN ({placeholders})", emp_ids)
    else:
        cursor.execute(f"UPDATE employees SET is_synced = 1 WHERE employee_id IN ({placeholders})", emp_ids)
    conn.commit()
    conn.close()

def get_unsynced_attendance_logs(limit: int = 250):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM attendance_logs WHERE is_synced = 0 ORDER BY id ASC LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def mark_attendance_logs_synced(log_ids: List[int]):
    if not log_ids:
        return
    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join(["?"] * len(log_ids))
    cursor.execute(f"UPDATE attendance_logs SET is_synced = 1 WHERE id IN ({placeholders})", log_ids)
    conn.commit()
    conn.close()

def get_unsynced_detection_events(limit: int = 250):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM detection_events WHERE is_synced = 0 ORDER BY id ASC LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def mark_detection_events_synced(event_ids: List[int]):
    if not event_ids:
        return
    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join(["?"] * len(event_ids))
    cursor.execute(f"UPDATE detection_events SET is_synced = 1 WHERE id IN ({placeholders})", event_ids)
    conn.commit()
    conn.close()

def get_unsynced_unknown_faces(limit: int = 200):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM unknown_faces WHERE is_synced = 0 ORDER BY id ASC LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def mark_unknown_faces_synced(unknown_ids: List[int]):
    if not unknown_ids:
        return
    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join(["?"] * len(unknown_ids))
    cursor.execute(f"UPDATE unknown_faces SET is_synced = 1 WHERE id IN ({placeholders})", unknown_ids)
    conn.commit()
    conn.close()

def get_sync_summary():
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT count(*) as count FROM attendance_logs WHERE is_synced = 0")
    pending_att = cursor.fetchone()["count"]
    cursor.execute("SELECT count(*) as count FROM detection_events WHERE is_synced = 0")
    pending_events = cursor.fetchone()["count"]
    cursor.execute("SELECT count(*) as count FROM unknown_faces WHERE is_synced = 0")
    pending_unknown = cursor.fetchone()["count"]
    cursor.execute("SELECT count(*) as count FROM employees WHERE is_synced = 0")
    pending_emp = cursor.fetchone()["count"]
    conn.close()
    total_pending = pending_att + pending_events + pending_unknown + pending_emp
    return {
        "pending_attendance": pending_att,
        "pending_events": pending_events,
        "pending_unknown": pending_unknown,
        "pending_employees": pending_emp,
        "total_pending": total_pending
    }

try:
    init_db()
except Exception:
    pass

if __name__ == "__main__":
    init_db()
    print("Database initialized successfully at:", DB_PATH)


# ====================================================================
# Multi-Tenant Company Management Functions
# ====================================================================

def get_companies() -> List[Dict[str, Any]]:
    """Retrieves all registered client companies with live counts."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT c.*,
           (SELECT COUNT(*) FROM employees e WHERE e.company_id = c.id AND COALESCE(e.is_deleted, 0) = 0) as employee_count,
           (SELECT COUNT(*) FROM camera_configs cam WHERE cam.company_id = c.id) as camera_count,
           (SELECT COUNT(*) FROM shifts s WHERE s.company_id = c.id) as shift_count
    FROM companies c
    ORDER BY c.created_at ASC
    """)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_company_by_id(company_id: str) -> Optional[Dict[str, Any]]:
    """Retrieves a single company profile with statistics."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT c.*,
           (SELECT COUNT(*) FROM employees e WHERE e.company_id = c.id AND COALESCE(e.is_deleted, 0) = 0) as employee_count,
           (SELECT COUNT(*) FROM camera_configs cam WHERE cam.company_id = c.id) as camera_count,
           (SELECT COUNT(*) FROM shifts s WHERE s.company_id = c.id) as shift_count
    FROM companies c
    WHERE c.id = ?
    """, (company_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def create_company(
    name: str,
    slug: str,
    max_cameras: int = 4,
    max_employees: int = 100,
    license_key: Optional[str] = None,
    contact_email: str = "",
    contact_phone: str = "",
    plan: str = "Enterprise Pro"
) -> Dict[str, Any]:
    """Registers a new company tenant with isolated quota and license key."""
    import secrets
    clean_slug = slug.strip().lower()
    cid = f"comp_{clean_slug[:10]}_{secrets.token_hex(2)}"
    if not license_key:
        license_key = f"DS-{clean_slug.upper()[:4]}-{secrets.token_hex(3).upper()}"

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM companies WHERE LOWER(slug) = ?", (clean_slug,))
    if cursor.fetchone():
        conn.close()
        raise ValueError(f"Company slug code '{clean_slug}' is already registered. Please choose another slug.")

    cursor.execute("""
    INSERT INTO companies (id, name, slug, license_key, max_cameras, max_employees, status, contact_email, contact_phone, plan)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
    """, (cid, name.strip(), clean_slug, license_key, max_cameras, max_employees, contact_email.strip(), contact_phone.strip(), plan))

    # Also automatically create a default General Shift for the new company
    shift_id = f"gen_{cid}"
    cursor.execute("""
    INSERT OR IGNORE INTO shifts (id, name, start_time, end_time, grace_minutes, short_leave_minutes, full_day_hours, half_day_hours, is_night_shift, is_enabled, color_code, company_id)
    VALUES (?, 'General Shift', '09:00', '18:00', 15, 30, 8.0, 4.0, 0, 1, 'orange', ?)
    """, (shift_id, cid))

    conn.commit()
    conn.close()
    return get_company_by_id(cid)


def update_company(company_id: str, data: Dict[str, Any]) -> bool:
    """Updates company quota, status or details."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE companies
    SET name = COALESCE(?, name),
        max_cameras = COALESCE(?, max_cameras),
        max_employees = COALESCE(?, max_employees),
        status = COALESCE(?, status),
        contact_email = COALESCE(?, contact_email),
        contact_phone = COALESCE(?, contact_phone),
        plan = COALESCE(?, plan)
    WHERE id = ?
    """, (
        data.get("name"),
        data.get("max_cameras"),
        data.get("max_employees"),
        data.get("status"),
        data.get("contact_email"),
        data.get("contact_phone"),
        data.get("plan"),
        company_id
    ))
    updated = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return updated


def delete_company(company_id: str) -> bool:
    """Deletes a company and cascades its associated records (protects default company)."""
    if company_id == "default-company":
        return False
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM companies WHERE id = ?", (company_id,))
    deleted = cursor.rowcount > 0
    cursor.execute("DELETE FROM users WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM employees WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM camera_configs WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM shifts WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM attendance_logs WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM detection_events WHERE company_id = ?", (company_id,))
    cursor.execute("DELETE FROM unknown_faces WHERE company_id = ?", (company_id,))
    conn.commit()
    conn.close()
    return deleted


# ====================================================================
# Subscription Requests / Customer Onboarding Pipeline
# ====================================================================

def create_subscription_request(data: Dict[str, Any]) -> int:
    """Inserts a new self-service customer subscription request."""
    import re
    company_name = str(data.get("company_name", "")).strip()
    contact_name = str(data.get("contact_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    plan_id = str(data.get("plan_id", "pro")).strip().lower()
    plan_name = str(data.get("plan_name", "Business Pro Plan")).strip()
    billing_cycle = str(data.get("billing_cycle", "monthly")).strip().lower()
    max_employees = int(data.get("max_employees", 100))
    max_cameras = int(data.get("max_cameras", 4))
    notes = str(data.get("notes", "")).strip()

    # Generate clean suggested slug
    raw_slug = re.sub(r'[^a-z0-9]', '', company_name.lower())[:12] or "company"
    slug = data.get("slug") or raw_slug

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO subscription_requests (
        company_name, slug, contact_name, email, phone,
        plan_id, plan_name, billing_cycle, max_employees, max_cameras, notes, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
    """, (company_name, slug, contact_name, email, phone, plan_id, plan_name, billing_cycle, max_employees, max_cameras, notes))
    req_id = cursor.lastrowid
    conn.commit()
    conn.close()
    return req_id


def get_subscription_requests(status_filter: Optional[str] = None) -> List[Dict[str, Any]]:
    """Fetches all subscription requests for Super Admin review."""
    conn = get_connection()
    cursor = conn.cursor()
    if status_filter and status_filter.lower() not in ["all", ""]:
        cursor.execute("SELECT * FROM subscription_requests WHERE status = ? ORDER BY id DESC", (status_filter.lower(),))
    else:
        cursor.execute("SELECT * FROM subscription_requests ORDER BY id DESC")
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]


def get_subscription_request_by_id(req_id: int) -> Optional[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM subscription_requests WHERE id = ?", (req_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None


def update_subscription_request_status(req_id: int, status: str, company_id: Optional[str] = None, admin_username: Optional[str] = None) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    now_str = get_pkt_now().strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute("""
    UPDATE subscription_requests
    SET status = ?, company_id = COALESCE(?, company_id), admin_username = COALESCE(?, admin_username), approved_at = ?
    WHERE id = ?
    """, (status, company_id, admin_username, now_str if status == "approved" else None, req_id))
    ok = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return ok
