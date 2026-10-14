import os
import sqlite3
import base64
import numpy as np
from datetime import datetime
from typing import List, Dict, Any, Optional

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
    
    # Employees table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS employees (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        employee_id TEXT UNIQUE NOT NULL,
        department TEXT DEFAULT 'General',
        photo_path TEXT,
        embedding BLOB DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Employee faces table for multiple face angles per employee
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS employee_faces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        employee_id TEXT NOT NULL,
        photo_path TEXT NOT NULL,
        embedding BLOB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)
    
    # Attendance logs table (Official Daily Attendance)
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
        date TEXT NOT NULL,
        time TEXT NOT NULL,
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)

    # Surveillance Events table (Re-detection / Passage when employees reappear)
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
        timestamp TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    )
    """)
    
    # Cameras configuration table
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
    
    # Settings table
    cursor.execute("""
    CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    )
    """)
    
    # Safe schema migration for existing SQLite databases (adds is_synced column if missing)
    for table in ["employees", "employee_faces", "attendance_logs", "detection_events", "unknown_faces"]:
        try:
            cursor.execute(f"ALTER TABLE {table} ADD COLUMN is_synced INTEGER DEFAULT 0")
        except Exception:
            pass

    # Safe schema migration for snapshot_image in database tables
    for table in ["attendance_logs", "detection_events", "unknown_faces"]:
        try:
            cursor.execute(f"ALTER TABLE {table} ADD COLUMN snapshot_image TEXT DEFAULT ''")
        except Exception:
            pass

    # Safe schema migration for covering_type and is_alert (Mask / Hijab / Niqab compliance)
    for col, tbl, col_type, default_val in [
        ("covering_type", "attendance_logs", "TEXT", "'Normal'"),
        ("covering_type", "detection_events", "TEXT", "'Normal'"),
        ("is_alert", "detection_events", "INTEGER", "0"),
        ("covering_type", "unknown_faces", "TEXT", "'Normal'"),
        ("is_alert", "unknown_faces", "INTEGER", "0"),
    ]:
        try:
            cursor.execute(f"ALTER TABLE {tbl} ADD COLUMN {col} {col_type} DEFAULT {default_val}")
        except Exception:
            pass

    # Default settings calibrated for multi-camera CCTV environments + Supabase Sync
    default_settings = {
        "cosine_threshold": "0.36",   # Calibrated SFace threshold: recognizes CCTV room & corridor faces smoothly
        "cooldown_minutes": "30",     # Do not re-log same person within 30 mins
        "detector_score_threshold": "0.58", # Robust surveillance detection threshold for moving corridor faces
        "attendance_mode": "daily_once", # can be 'daily_once' or 'interval'
        "supabase_url": "",           # Cloud project URL (e.g. https://xyz.supabase.co)
        "supabase_key": "",           # Anon public / service key
        "supabase_sync_enabled": "1", # 1 = Enabled, 0 = Offline only
        "last_sync_time": ""          # Timestamp of last successful sync
    }
    
    for k, v in default_settings.items():
        cursor.execute("INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)", (k, v))

    # Auto-calibrate if legacy over-strict thresholds exist in database
    try:
        cursor.execute("SELECT value FROM system_settings WHERE key = 'cosine_threshold'")
        c_row = cursor.fetchone()
        if c_row and float(c_row["value"]) >= 0.375:
            cursor.execute("UPDATE system_settings SET value = '0.36' WHERE key = 'cosine_threshold'")

        cursor.execute("SELECT value FROM system_settings WHERE key = 'detector_score_threshold'")
        d_row = cursor.fetchone()
        if d_row and float(d_row["value"]) >= 0.65:
            cursor.execute("UPDATE system_settings SET value = '0.58' WHERE key = 'detector_score_threshold'")
    except Exception:
        pass
        
    # Default 4 cameras (RTSP templates ready for Dahua/Hikvision NVRs)
    default_cameras = [
        ("cam_1", "Camera 1 (Main Entrance)", "rtsp://admin:12345abc@YOUR_ROUTER_IP:5554/cam/realmonitor?channel=2&subtype=1", 0, 2, 640, 360),
        ("cam_2", "Camera 2 (Lobby / Hallway)", "rtsp://admin:12345abc@YOUR_ROUTER_IP:5554/cam/realmonitor?channel=1&subtype=1", 0, 3, 640, 360),
        ("cam_3", "Camera 3 (Exit Gate)", "rtsp://admin:12345abc@YOUR_ROUTER_IP:5554/cam/realmonitor?channel=3&subtype=1", 0, 3, 640, 360),
        ("cam_4", "Camera 4 (Staff Area)", "rtsp://admin:12345abc@YOUR_ROUTER_IP:5554/cam/realmonitor?channel=4&subtype=1", 0, 3, 640, 360)
    ]
    
    for cam in default_cameras:
        cursor.execute("""
        INSERT OR IGNORE INTO camera_configs (id, name, rtsp_url, is_enabled, frame_skip, target_width, target_height)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        """, cam)
        
    conn.commit()
    conn.close()

    # Backfill base64 snapshot images for any existing rows that have disk files
    backfill_all_snapshots_to_db()

def backfill_all_snapshots_to_db():
    """Populates snapshot_image in SQLite for existing rows where snapshot_path exists on disk."""
    try:
        conn = get_connection()
        cursor = conn.cursor()
        
        # 1. attendance_logs
        cursor.execute("SELECT id, snapshot_path FROM attendance_logs WHERE (snapshot_image IS NULL OR snapshot_image = '') AND snapshot_path IS NOT NULL AND snapshot_path != ''")
        for r in cursor.fetchall():
            p = os.path.join(SNAPSHOTS_DIR, r["snapshot_path"])
            b64 = image_file_to_base64(p)
            if b64:
                cursor.execute("UPDATE attendance_logs SET snapshot_image = ?, is_synced = 0 WHERE id = ?", (b64, r["id"]))
                
        # 2. detection_events
        cursor.execute("SELECT id, snapshot_path FROM detection_events WHERE (snapshot_image IS NULL OR snapshot_image = '') AND snapshot_path IS NOT NULL AND snapshot_path != ''")
        for r in cursor.fetchall():
            p = os.path.join(SNAPSHOTS_DIR, r["snapshot_path"])
            b64 = image_file_to_base64(p)
            if b64:
                cursor.execute("UPDATE detection_events SET snapshot_image = ?, is_synced = 0 WHERE id = ?", (b64, r["id"]))
                
        # 3. unknown_faces
        cursor.execute("SELECT id, snapshot_path FROM unknown_faces WHERE (snapshot_image IS NULL OR snapshot_image = '') AND snapshot_path IS NOT NULL AND snapshot_path != ''")
        for r in cursor.fetchall():
            p = os.path.join(UNKNOWN_DIR, r["snapshot_path"])
            b64 = image_file_to_base64(p)
            if b64:
                cursor.execute("UPDATE unknown_faces SET snapshot_image = ?, is_synced = 0 WHERE id = ?", (b64, r["id"]))
                
        conn.commit()
        conn.close()
    except Exception as e:
        print(f"Snapshot backfill warning: {e}")

# Employee operations
def add_employee(name: str, employee_id: str, department: str, photo_path: str = ""):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO employees (name, employee_id, department, photo_path, embedding)
    VALUES (?, ?, ?, ?, ?)
    """, (name, employee_id, department, photo_path, b""))
    conn.commit()
    inserted_id = cursor.lastrowid
    conn.close()
    return inserted_id

def add_employee_face(employee_id: str, photo_path: str, embedding: np.ndarray):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO employee_faces (employee_id, photo_path, embedding)
    VALUES (?, ?, ?)
    """, (employee_id, photo_path, embedding.astype(np.float32).tobytes()))
    conn.commit()
    face_id = cursor.lastrowid
    
    # Also update primary photo_path in employees table if empty
    cursor.execute("""
    UPDATE employees SET photo_path = ? WHERE employee_id = ? AND (photo_path IS NULL OR photo_path = '')
    """, (photo_path, employee_id))
    conn.commit()
    conn.close()
    return face_id

def get_employee_faces(employee_id: str) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT id, employee_id, photo_path, created_at 
    FROM employee_faces 
    WHERE employee_id = ? 
    ORDER BY id ASC
    """, (employee_id,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_employee_face(face_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT photo_path, employee_id FROM employee_faces WHERE id = ?", (face_id,))
    row = cursor.fetchone()
    if row:
        photo_path = row["photo_path"]
        emp_id = row["employee_id"]
        full_path = os.path.join(FACES_DIR, photo_path)
        if os.path.exists(full_path):
            try:
                os.remove(full_path)
            except Exception:
                pass
        cursor.execute("DELETE FROM employee_faces WHERE id = ?", (face_id,))
        # Update primary photo if needed
        cursor.execute("SELECT photo_path FROM employee_faces WHERE employee_id = ? LIMIT 1", (emp_id,))
        next_face = cursor.fetchone()
        new_primary = next_face["photo_path"] if next_face else ""
        cursor.execute("UPDATE employees SET photo_path = ? WHERE employee_id = ?", (new_primary, emp_id))
        conn.commit()
    conn.close()

def get_all_employees():
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT e.id, e.name, e.employee_id, e.department, e.photo_path, e.created_at,
           COUNT(f.id) as face_count,
           u.username as login_username,
           u.id as user_account_id
    FROM employees e
    LEFT JOIN employee_faces f ON e.employee_id = f.employee_id
    LEFT JOIN users u ON e.employee_id = u.employee_id
    GROUP BY e.id
    ORDER BY e.id DESC
    """)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_employee_embeddings():
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT f.id as face_id, e.id as emp_id, e.name, e.employee_id, f.embedding
    FROM employee_faces f
    JOIN employees e ON f.employee_id = e.employee_id
    """)
    rows = cursor.fetchall()
    conn.close()
    
    records = []
    for r in rows:
        emb = np.frombuffer(r["embedding"], dtype=np.float32)
        records.append({
            "face_id": r["face_id"],
            "id": r["emp_id"],
            "name": r["name"],
            "employee_id": r["employee_id"],
            "embedding": emb
        })
    return records

def get_employee_attendance_portal(employee_id: str, date_filter: Optional[str] = None) -> Dict[str, Any]:
    employee_id = employee_id.strip().upper()
    conn = get_connection()
    cursor = conn.cursor()

    # Employee Profile
    cursor.execute("""
    SELECT e.id, e.name, e.employee_id, e.department, e.photo_path, e.created_at,
           u.username as login_username
    FROM employees e
    LEFT JOIN users u ON e.employee_id = u.employee_id
    WHERE e.employee_id = ?
    """, (employee_id,))
    emp_row = cursor.fetchone()
    if not emp_row:
        conn.close()
        return {"error": f"Employee profile not found for {employee_id}"}

    today = datetime.now().strftime("%Y-%m-%d")
    current_month_prefix = datetime.now().strftime("%Y-%m")

    # Today's check-in
    cursor.execute("""
    SELECT id, camera_id, camera_name, confidence, snapshot_path, snapshot_image, date, time, timestamp
    FROM attendance_logs
    WHERE employee_id = ? AND date = ?
    ORDER BY id ASC LIMIT 1
    """, (employee_id, today))
    today_row = cursor.fetchone()

    # Monthly attendance count (distinct days present in this month)
    cursor.execute("""
    SELECT COUNT(DISTINCT date) as days_present
    FROM attendance_logs
    WHERE employee_id = ? AND date LIKE ?
    """, (employee_id, f"{current_month_prefix}%"))
    month_stats = cursor.fetchone()
    days_present = month_stats["days_present"] if month_stats else 0

    # Total lifetime attendance days
    cursor.execute("""
    SELECT COUNT(DISTINCT date) as total_days
    FROM attendance_logs
    WHERE employee_id = ?
    """, (employee_id,))
    total_stats = cursor.fetchone()
    total_days = total_stats["total_days"] if total_stats else 0

    # History logs query
    history_query = """
    SELECT id, camera_id, camera_name, confidence, snapshot_path, snapshot_image, date, time, timestamp
    FROM attendance_logs
    WHERE employee_id = ?
    """
    params = [employee_id]
    if date_filter:
        history_query += " AND date = ?"
        params.append(date_filter)

    history_query += " ORDER BY id DESC LIMIT 100"
    cursor.execute(history_query, params)
    history_rows = cursor.fetchall()

    conn.close()

    return {
        "profile": dict(emp_row),
        "today_record": dict(today_row) if today_row else None,
        "stats": {
            "days_present_this_month": days_present,
            "total_days_present": total_days,
            "today_date": today
        },
        "history": [dict(r) for r in history_rows]
    }

def delete_employee(employee_id: str):
    conn = get_connection()
    cursor = conn.cursor()
    # Delete all photos from employee_faces
    cursor.execute("SELECT photo_path FROM employee_faces WHERE employee_id = ?", (employee_id,))
    faces = cursor.fetchall()
    for f in faces:
        p = os.path.join(FACES_DIR, f["photo_path"])
        if os.path.exists(p):
            try:
                os.remove(p)
            except Exception:
                pass
    cursor.execute("DELETE FROM employee_faces WHERE employee_id = ?", (employee_id,))
    cursor.execute("DELETE FROM employees WHERE employee_id = ?", (employee_id,))
    # Delete user login account if linked
    cursor.execute("DELETE FROM users WHERE employee_id = ?", (employee_id,))
    conn.commit()
    conn.close()



# Attendance operations
def is_in_cooldown(employee_id: str, cooldown_minutes: int = 30) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT timestamp FROM attendance_logs 
    WHERE employee_id = ? 
    ORDER BY id DESC LIMIT 1
    """, (employee_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        return False
        
    last_time = datetime.fromisoformat(row["timestamp"])
    diff = (datetime.now() - last_time).total_seconds() / 60.0
    return diff < cooldown_minutes

def log_attendance(employee_id: str, employee_name: str, camera_id: str, camera_name: str, confidence: float, snapshot_path: str = "", snapshot_image: str = "", covering_type: str = "Normal"):
    now = datetime.now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    
    # If snapshot_image is not provided but snapshot_path exists, generate base64
    if not snapshot_image and snapshot_path:
        p = os.path.join(SNAPSHOTS_DIR, snapshot_path)
        snapshot_image = image_file_to_base64(p)

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO attendance_logs (employee_id, employee_name, camera_id, camera_name, confidence, snapshot_path, snapshot_image, covering_type, date, time, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (employee_id, employee_name, camera_id, camera_name, confidence, snapshot_path, snapshot_image, covering_type, date_str, time_str, now.isoformat()))
    conn.commit()
    log_id = cursor.lastrowid
    conn.close()
    return log_id

def get_attendance_logs(date_filter: Optional[str] = None, search: Optional[str] = None, limit: int = 200):
    conn = get_connection()
    cursor = conn.cursor()
    query = "SELECT * FROM attendance_logs WHERE 1=1"
    params = []
    
    if date_filter:
        query += " AND date = ?"
        params.append(date_filter)
    if search:
        query += " AND (employee_name LIKE ? OR employee_id LIKE ? OR camera_name LIKE ?)"
        wildcard = f"%{search}%"
        params.extend([wildcard, wildcard, wildcard])
        
    query += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_attendance_log(log_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT employee_id, date, snapshot_path FROM attendance_logs WHERE id = ?", (log_id,))
    row = cursor.fetchone()
    if row:
        emp_id = row["employee_id"]
        d_str = row["date"]
        snap_path = row["snapshot_path"]
        if snap_path:
            snap_file = os.path.join(SNAPSHOTS_DIR, snap_path)
            if os.path.exists(snap_file):
                try:
                    os.remove(snap_file)
                except Exception:
                    pass
            # Remove associated entry from detection_events
            cursor.execute("DELETE FROM detection_events WHERE snapshot_path = ?", (snap_path,))
        cursor.execute("DELETE FROM detection_events WHERE employee_id = ? AND date = ? AND event_type LIKE '%First Check-In%'", (emp_id, d_str))

    cursor.execute("DELETE FROM attendance_logs WHERE id = ?", (log_id,))
    conn.commit()
    conn.close()

def has_attendance_today(employee_id: str, date_str: Optional[str] = None) -> bool:
    if not date_str:
        date_str = datetime.now().strftime("%Y-%m-%d")
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id FROM attendance_logs WHERE employee_id = ? AND date = ? LIMIT 1", (employee_id, date_str))
    row = cursor.fetchone()
    conn.close()
    return row is not None

# Detection Events Operations (when person reappears in front of camera)
def is_in_event_cooldown(employee_id: str, cooldown_minutes: int = 5) -> bool:
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    SELECT timestamp FROM detection_events 
    WHERE employee_id = ? 
    ORDER BY id DESC LIMIT 1
    """, (employee_id,))
    row = cursor.fetchone()
    conn.close()
    
    if not row:
        return False
        
    try:
        last_time = datetime.fromisoformat(row["timestamp"])
        diff = (datetime.now() - last_time).total_seconds() / 60.0
        return diff < cooldown_minutes
    except Exception:
        return False

def log_detection_event(employee_id: str, employee_name: str, camera_id: str, camera_name: str, confidence: float, snapshot_path: str = "", event_type: str = "Passage / Re-entry", snapshot_image: str = "", covering_type: str = "Normal", is_alert: int = 0) -> int:
    now = datetime.now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    
    # If snapshot_image is not provided but snapshot_path exists, generate base64
    if not snapshot_image and snapshot_path:
        p = os.path.join(SNAPSHOTS_DIR, snapshot_path)
        snapshot_image = image_file_to_base64(p)

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO detection_events (employee_id, employee_name, camera_id, camera_name, confidence, snapshot_path, snapshot_image, covering_type, is_alert, date, time, event_type, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (employee_id, employee_name, camera_id, camera_name, confidence, snapshot_path, snapshot_image, covering_type, is_alert, date_str, time_str, event_type, now.isoformat()))
    conn.commit()
    event_id = cursor.lastrowid
    conn.close()
    return event_id

def get_detection_events(date_filter: Optional[str] = None, search: Optional[str] = None, limit: int = 200) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    query = "SELECT * FROM detection_events WHERE 1=1"
    params = []
    
    if date_filter:
        query += " AND date = ?"
        params.append(date_filter)
    if search:
        query += " AND (employee_name LIKE ? OR employee_id LIKE ? OR camera_name LIKE ?)"
        wildcard = f"%{search}%"
        params.extend([wildcard, wildcard, wildcard])
        
    query += " ORDER BY id DESC LIMIT ?"
    params.append(limit)
    
    cursor.execute(query, params)
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def delete_detection_event(event_id: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT employee_id, date, snapshot_path, event_type FROM detection_events WHERE id = ?", (event_id,))
    row = cursor.fetchone()
    if row:
        snap_path = row["snapshot_path"]
        emp_id = row["employee_id"]
        d_str = row["date"]
        ev_type = row["event_type"] or ""

        if snap_path:
            snap_file = os.path.join(SNAPSHOTS_DIR, snap_path)
            if os.path.exists(snap_file):
                try:
                    os.remove(snap_file)
                except Exception:
                    pass
            # If this event was tied to an attendance log, purge it from attendance_logs as well
            cursor.execute("DELETE FROM attendance_logs WHERE snapshot_path = ?", (snap_path,))

        if "First Check-In" in ev_type:
            cursor.execute("DELETE FROM attendance_logs WHERE employee_id = ? AND date = ?", (emp_id, d_str))

    cursor.execute("DELETE FROM detection_events WHERE id = ?", (event_id,))
    conn.commit()
    conn.close()

# Unknown faces operations
def log_unknown_face(camera_id: str, camera_name: str, snapshot_path: str, confidence: float = 0.0, snapshot_image: str = "", covering_type: str = "Normal", is_alert: int = 0) -> int:
    now = datetime.now()
    date_str = now.strftime("%Y-%m-%d")
    time_str = now.strftime("%H:%M:%S")
    
    if not snapshot_image and snapshot_path:
        p = os.path.join(UNKNOWN_DIR, snapshot_path)
        snapshot_image = image_file_to_base64(p)

    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT INTO unknown_faces (camera_id, camera_name, snapshot_path, snapshot_image, confidence, covering_type, is_alert, date, time, timestamp)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (camera_id, camera_name, snapshot_path, snapshot_image, confidence, covering_type, is_alert, date_str, time_str, now.isoformat()))
    conn.commit()
    u_id = cursor.lastrowid
    conn.close()
    return u_id

def get_unknown_faces(date_filter: Optional[str] = None, limit: int = 150) -> List[Dict[str, Any]]:
    conn = get_connection()
    cursor = conn.cursor()
    query = "SELECT * FROM unknown_faces WHERE 1=1"
    params = []
    if date_filter:
        query += " AND date = ?"
        params.append(date_filter)
    query += " ORDER BY id DESC LIMIT ?"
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
    if row and row["snapshot_path"]:
        snap_file = os.path.join(UNKNOWN_DIR, row["snapshot_path"])
        if os.path.exists(snap_file):
            try:
                os.remove(snap_file)
            except Exception:
                pass
    cursor.execute("DELETE FROM unknown_faces WHERE id = ?", (unknown_id,))
    conn.commit()
    conn.close()


# Camera configs
def get_cameras():
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM camera_configs ORDER BY id ASC")
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def update_camera(cam_id: str, name: str, rtsp_url: str, is_enabled: int, frame_skip: int):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    UPDATE camera_configs 
    SET name = ?, rtsp_url = ?, is_enabled = ?, frame_skip = ?
    WHERE id = ?
    """, (name, rtsp_url, is_enabled, frame_skip, cam_id))
    conn.commit()
    conn.close()

def add_camera(cam_id: str, name: str, rtsp_url: str, is_enabled: int = 1, frame_skip: int = 2):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("""
    INSERT OR REPLACE INTO camera_configs (id, name, rtsp_url, is_enabled, frame_skip, target_width, target_height)
    VALUES (?, ?, ?, ?, ?, 640, 360)
    """, (cam_id, name, rtsp_url, is_enabled, frame_skip))
    conn.commit()
    conn.close()

def delete_camera(cam_id: str):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM camera_configs WHERE id = ?", (cam_id,))
    conn.commit()
    conn.close()

# System settings
def get_setting(key: str, default: str = "") -> str:
    try:
        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("SELECT value FROM system_settings WHERE key = ?", (key,))
        row = cursor.fetchone()
        conn.close()
        return row["value"] if row else default
    except Exception:
        return default

def update_setting(key: str, value: str):
    try:
        conn = get_connection()
        cursor = conn.cursor()
        cursor.execute("INSERT OR REPLACE INTO system_settings (key, value) VALUES (?, ?)", (key, str(value)))
        conn.commit()
        conn.close()
    except Exception:
        pass

# --- Supabase Cloud Sync Operations ---

def get_unsynced_employees(limit: int = 100):
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT id, employee_id, name, department, photo_path, created_at FROM employees WHERE is_synced = 0 LIMIT ?", (limit,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def mark_employees_synced(emp_ids: List[str]):
    if not emp_ids:
        return
    conn = get_connection()
    cursor = conn.cursor()
    placeholders = ",".join(["?"] * len(emp_ids))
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

# Auto-initialize database tables on module import
try:
    init_db()
except Exception as _e:
    pass

if __name__ == "__main__":
    init_db()
    print("Database initialized successfully at:", DB_PATH)
