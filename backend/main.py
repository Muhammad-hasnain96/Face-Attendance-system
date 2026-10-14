import os
import cv2
import time
import io
import csv
import base64
import numpy as np
from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Response, Request
from fastapi.responses import StreamingResponse, FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from typing import Optional, List
from PIL import Image, ImageOps

from .database import (
    init_db,
    add_employee,
    add_employee_face,
    get_employee_faces,
    delete_employee_face,
    get_all_employees,
    delete_employee,
    get_employee_attendance_portal,
    get_attendance_logs,
    delete_attendance_log,
    get_detection_events,
    delete_detection_event,
    get_unknown_faces,
    get_unknown_face_by_id,
    delete_unknown_face,
    get_cameras,
    update_camera,
    add_camera,
    delete_camera,
    get_setting,
    update_setting,
    DB_DIR,
    FACES_DIR,
    SNAPSHOTS_DIR,
    UNKNOWN_DIR
)
from .auth import (
    init_auth_tables,
    authenticate_user,
    create_session,
    verify_session,
    delete_session,
    change_user_password,
    create_user,
    set_employee_credentials,
    list_users,
    delete_user,
    get_user_by_employee_id
)
import threading

# Initialize Database & Authentication System BEFORE importing sync / streaming services
init_db()
init_auth_tables()

from .face_engine import FaceEngine
from .stream_manager import StreamManager, EmployeeEmbeddingCache, SettingsCache
from .supabase_sync import supabase_sync

# Initialize Face Engine
detector_thresh = float(get_setting("detector_score_threshold", "0.58"))
cosine_thresh = float(get_setting("cosine_threshold", "0.38"))
face_engine = FaceEngine(score_threshold=detector_thresh, cosine_threshold=cosine_thresh)

# Initialize Stream Manager
stream_manager = StreamManager(face_engine=face_engine)
cameras = get_cameras()
stream_manager.init_streams(cameras)

app = FastAPI(title="Face Attendance Surveillance System")

@app.on_event("startup")
def on_startup():
    supabase_sync.start_background_worker(interval=25)

@app.on_event("shutdown")
def on_shutdown():
    supabase_sync.stop()
    stream_manager.stop_all()

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Authentication & Security Guard Middleware
@app.middleware("http")
async def auth_middleware(request: Request, call_next):
    path = request.url.path

    # Public white-listed endpoints
    public_paths = [
        "/api/auth/login",
        "/api/auth/me",
        "/api/health",
        "/static",
        "/favicon.ico"
    ]
    if path == "/" or any(path.startswith(p) for p in public_paths):
        response = await call_next(request)
        if path == "/" or path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-cache, no-store, must-revalidate"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
        return response

    # Protect all API, streaming, and media endpoints
    if path.startswith("/api/") or path.startswith("/snapshots/") or path.startswith("/faces/") or path.startswith("/unknown/"):
        token = request.cookies.get("access_token")
        if not token:
            auth_h = request.headers.get("Authorization")
            if auth_h and auth_h.startswith("Bearer "):
                token = auth_h.split(" ", 1)[1].strip()
        if not token:
            token = request.query_params.get("token")

        session = verify_session(token) if token else None
        if not session:
            return JSONResponse(
                status_code=401,
                content={"detail": "Unauthorized. Authentication required to access system.", "authenticated": False}
            )

        role = session.get("role", "employee")

        # 1. Employee Role Guard: Can only view personal portal endpoints
        if role == "employee":
            employee_allowed_prefixes = [
                "/api/auth/",
                "/api/my_attendance",
                "/snapshots/",
                "/faces/"
            ]
            if not any(path.startswith(p) for p in employee_allowed_prefixes):
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Access restricted. Staff accounts can only access their personal attendance portal."}
                )

        # 2. HR Role Guard: Can manage staff & surveillance, but cannot edit system settings or create HR
        elif role == "hr":
            hr_forbidden_prefixes = [
                "/api/settings",
                "/api/sync/",
                "/api/users/hr"
            ]
            if any(path.startswith(p) for p in hr_forbidden_prefixes):
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Access restricted. System settings and HR account management are reserved for Super Administrators."}
                )

    response = await call_next(request)
    return response

def _get_session_from_request(request: Request) -> Optional[dict]:
    """Helper to extract active user session from cookies or headers."""
    token = request.cookies.get("access_token")
    if not token:
        auth_h = request.headers.get("Authorization")
        if auth_h and auth_h.startswith("Bearer "):
            token = auth_h.split(" ", 1)[1].strip()
    if not token:
        token = request.query_params.get("token")
    return verify_session(token) if token else None

# Static file mounts
STATIC_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "static"))
os.makedirs(STATIC_DIR, exist_ok=True)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")
app.mount("/snapshots", StaticFiles(directory=SNAPSHOTS_DIR), name="snapshots")
app.mount("/faces", StaticFiles(directory=FACES_DIR), name="faces")
app.mount("/unknown", StaticFiles(directory=UNKNOWN_DIR), name="unknown")


@app.get("/")
def index():
    index_path = os.path.join(STATIC_DIR, "index.html")
    if os.path.exists(index_path):
        return FileResponse(index_path)
    return {"message": "Face Attendance System Backend is Running"}


@app.get("/api/health")
def health_check():
    return {"status": "ok", "service": "VisionAttend"}


# --- Authentication Endpoints ---

@app.post("/api/auth/login")
def login_endpoint(data: dict, response: Response):
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    remember = bool(data.get("remember_me", data.get("remember", True)))

    if not username or not password:
        raise HTTPException(status_code=400, detail="Username and password are required.")

    user = authenticate_user(username, password)
    if not user:
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    days = 30 if remember else 7
    token = create_session(user["id"], user["username"], user["role"], user.get("employee_id"), days_valid=days)

    max_age = days * 24 * 3600
    response.set_cookie(
        key="access_token",
        value=token,
        max_age=max_age,
        httponly=True,
        samesite="lax",
        path="/"
    )

    return {
        "success": True,
        "token": token,
        "user": user
    }


@app.post("/api/auth/logout")
def logout_endpoint(request: Request, response: Response):
    token = request.cookies.get("access_token")
    if not token:
        auth_h = request.headers.get("Authorization")
        if auth_h and auth_h.startswith("Bearer "):
            token = auth_h.split(" ", 1)[1].strip()

    if token:
        delete_session(token)

    response.delete_cookie(key="access_token", path="/")
    return {"success": True, "message": "Logged out successfully"}


@app.get("/api/auth/me")
def get_current_user_profile(request: Request):
    token = request.cookies.get("access_token")
    if not token:
        auth_h = request.headers.get("Authorization")
        if auth_h and auth_h.startswith("Bearer "):
            token = auth_h.split(" ", 1)[1].strip()
    if not token:
        token = request.query_params.get("token")

    session = verify_session(token) if token else None
    if not session:
        return {"authenticated": False, "user": None}

    return {"authenticated": True, "user": session}


@app.post("/api/auth/change_password")
def change_password_endpoint(data: dict, request: Request, response: Response):
    token = request.cookies.get("access_token")
    if not token:
        auth_h = request.headers.get("Authorization")
        if auth_h and auth_h.startswith("Bearer "):
            token = auth_h.split(" ", 1)[1].strip()
    session = verify_session(token) if token else None
    if not session:
        raise HTTPException(status_code=401, detail="Authentication required")

    current_pass = data.get("current_password", "")
    new_pass = data.get("new_password", "")

    success, msg = change_user_password(session["user_id"], current_pass, new_pass)
    if not success:
        raise HTTPException(status_code=400, detail=msg)

    response.delete_cookie(key="access_token", path="/")
    return {"success": True, "message": msg}


# --- User & Account Management (Admin & HR) ---

@app.get("/api/users")
def get_system_users(request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only System Administrators can manage system accounts.")
    return list_users()


@app.post("/api/users/hr")
def create_hr_account(data: dict, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only System Administrators can create HR accounts.")

    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    full_name = data.get("full_name", "").strip() or f"HR Manager ({username})"

    success, msg, user_id = create_user(username, password, role="hr", full_name=full_name)
    if not success:
        raise HTTPException(status_code=400, detail=msg)
    return {"success": True, "message": msg, "user_id": user_id}


@app.post("/api/users/employee")
def set_employee_account(data: dict, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["admin", "hr"]:
        raise HTTPException(status_code=403, detail="Only Administrators and HR can assign employee credentials.")

    employee_id = data.get("employee_id", "").strip().upper()
    username = data.get("username", "").strip()
    password = data.get("password", "").strip()
    full_name = data.get("full_name", "").strip()

    if not employee_id:
        raise HTTPException(status_code=400, detail="Employee ID is required.")

    success, msg = set_employee_credentials(employee_id, username, password, full_name)
    if not success:
        raise HTTPException(status_code=400, detail=msg)
    return {"success": True, "message": msg}


@app.delete("/api/users/{user_id}")
def delete_system_user(user_id: int, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only System Administrators can delete accounts.")

    success, msg = delete_user(user_id)
    if not success:
        raise HTTPException(status_code=400, detail=msg)
    return {"success": True, "message": msg}


# --- Employee Self-Service Attendance Portal ---

@app.get("/api/my_attendance")
def get_my_attendance(request: Request, date: Optional[str] = None, employee_id: Optional[str] = None):
    session = _get_session_from_request(request)
    if not session:
        raise HTTPException(status_code=401, detail="Authentication required.")

    target_emp_id = None
    if session.get("role") == "employee":
        target_emp_id = session.get("employee_id")
        if not target_emp_id:
            raise HTTPException(status_code=403, detail="No employee profile linked to this account.")
    elif session.get("role") in ["admin", "hr"]:
        target_emp_id = employee_id or session.get("employee_id")
        if not target_emp_id:
            raise HTTPException(status_code=400, detail="Employee ID parameter required for administrative preview.")

    data = get_employee_attendance_portal(target_emp_id, date_filter=date)
    if "error" in data:
        raise HTTPException(status_code=404, detail=data["error"])
    return data


# --- Camera Streaming Endpoints ---

def generate_frames(cam_id: str):
    while True:
        stream = stream_manager.get_stream(cam_id)
        if not stream or not stream.running:
            time.sleep(0.5)
            continue
        frame_bytes = stream.get_jpeg_frame()
        if frame_bytes is not None:
            yield (b"--frame\r\n"
                   b"Content-Type: image/jpeg\r\n\r\n" + frame_bytes + b"\r\n")
        time.sleep(0.04)  # ~25 FPS max stream output

@app.get("/api/stream/{cam_id}")
def video_feed(cam_id: str):
    return StreamingResponse(
        generate_frames(cam_id),
        media_type="multipart/x-mixed-replace; boundary=frame"
    )

@app.get("/api/cameras")
def list_cameras():
    cam_configs = get_cameras()
    result = []
    for c in cam_configs:
        cam_id = c["id"]
        stream = stream_manager.get_stream(cam_id)
        c_dict = dict(c)
        c_dict["connected"] = stream.connected if stream else False
        c_dict["fps"] = stream.fps if stream else 0.0
        c_dict["error_message"] = stream.error_message if stream else ""
        result.append(c_dict)
    return result

@app.put("/api/cameras/{cam_id}")
def edit_camera(cam_id: str, data: dict):
    name = data.get("name", "")
    rtsp_url = data.get("rtsp_url", "")
    is_enabled = int(data.get("is_enabled", 1))
    frame_skip = int(data.get("frame_skip", 2))
    
    update_camera(cam_id, name, rtsp_url, is_enabled, frame_skip)
    # Restart the stream
    stream_manager.update_single_stream({
        "id": cam_id,
        "name": name,
        "rtsp_url": rtsp_url,
        "is_enabled": is_enabled,
        "frame_skip": frame_skip
    })
    return {"success": True, "message": f"Camera {cam_id} updated successfully"}

@app.post("/api/cameras")
def create_camera(data: dict):
    cam_id = data.get("id") or f"cam_{int(time.time())}"
    name = data.get("name", "New Camera")
    rtsp_url = data.get("rtsp_url", "")
    is_enabled = int(data.get("is_enabled", 1))
    frame_skip = int(data.get("frame_skip", 2))
    
    add_camera(cam_id, name, rtsp_url, is_enabled, frame_skip)
    stream_manager.update_single_stream({
        "id": cam_id,
        "name": name,
        "rtsp_url": rtsp_url,
        "is_enabled": is_enabled,
        "frame_skip": frame_skip
    })
    return {"success": True, "message": f"Camera {cam_id} added successfully", "id": cam_id}

@app.delete("/api/cameras/{cam_id}")
def remove_camera(cam_id: str):
    delete_camera(cam_id)
    stream_manager.update_single_stream({
        "id": cam_id,
        "is_enabled": 0
    })
    return {"success": True, "message": f"Camera {cam_id} deleted successfully"}

@app.post("/api/test_rtsp")
def test_rtsp(data: dict):
    url = data.get("rtsp_url", "").strip()
    if not url:
        raise HTTPException(status_code=400, detail="RTSP URL cannot be empty")
        
    src = int(url) if url.isdigit() else url
    cap = None
    try:
        cap = cv2.VideoCapture(src)
        if cap is not None:
            cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
    except Exception as e:
        return {"success": False, "message": f"Failed to initialize stream: {str(e)}"}

    if cap is None or not cap.isOpened():
        if cap is not None:
            try:
                cap.release()
            except Exception:
                pass
        return {"success": False, "message": "Failed to connect to camera. Check IP/port/credentials."}
    
    success = False
    w, h, fps = 0, 0, 0
    start = time.time()
    while time.time() - start < 3.0:
        if cap.isOpened():
            try:
                ret, frame = cap.read()
            except Exception:
                ret, frame = False, None
            if ret and frame is not None:
                success = True
                h, w = frame.shape[:2]
                fps = cap.get(cv2.CAP_PROP_FPS) or 25
                break
        time.sleep(0.1)

    try:
        cap.release()
    except Exception:
        pass
    
    if success:
        return {"success": True, "resolution": f"{w}x{h}", "fps": round(fps, 1), "message": "Stream connected successfully!"}
    else:
        return {"success": False, "message": "Failed to connect or read frame from stream. Check network/credentials."}

# --- Employee Registration Endpoints ---

# --- Employee Registration Endpoints ---

async def _process_face_upload(photo: UploadFile, employee_id: str):
    contents = await photo.read()
    try:
        pil_img = Image.open(io.BytesIO(contents))
        pil_img = ImageOps.exif_transpose(pil_img)
        img = cv2.cvtColor(np.array(pil_img.convert("RGB")), cv2.COLOR_RGB2BGR)
    except Exception:
        nparr = np.frombuffer(contents, np.uint8)
        img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)

    if img is None:
        return False, "Invalid image file format", None, None

    success, msg, aligned_face, feature, final_img = face_engine.enroll_face(img)
    if not success or feature is None:
        return False, msg, None, None

    # Save photo file
    ext = os.path.splitext(photo.filename or "photo.jpg")[1] or ".jpg"
    photo_filename = f"{employee_id}_{int(time.time() * 1000)}_{np.random.randint(100, 999)}{ext}"
    photo_path = os.path.join(FACES_DIR, photo_filename)

    if aligned_face is not None:
        cv2.imwrite(photo_path, aligned_face)
    elif final_img is not None:
        cv2.imwrite(photo_path, final_img)
    else:
        cv2.imwrite(photo_path, img)

    return True, "Enrolled", photo_filename, feature

@app.get("/api/employees")
def list_employees():
    return get_all_employees()

@app.post("/api/employees")
async def register_employee(
    name: str = Form(...),
    employee_id: str = Form(...),
    department: str = Form("General"),
    login_username: Optional[str] = Form(None),
    login_password: Optional[str] = Form(None),
    photos: List[UploadFile] = File(...)
):
    name = name.strip()
    employee_id = employee_id.strip().upper()
    if not name or not employee_id:
        raise HTTPException(status_code=400, detail="Name and Employee ID are required")

    if not photos or len(photos) == 0:
        raise HTTPException(status_code=400, detail="At least one face photo is required")

    # Limit to maximum 15 face photos per employee
    if len(photos) > 15:
        photos = photos[:15]

    enrolled_count = 0
    errors = []
    first_photo = ""

    # Process all uploaded photos
    processed_faces = []
    for idx, photo in enumerate(photos):
        success, msg, photo_filename, feature = await _process_face_upload(photo, employee_id)
        if success and feature is not None:
            processed_faces.append((photo_filename, feature))
            if not first_photo:
                first_photo = photo_filename
        else:
            errors.append(f"Photo {idx+1}: {msg}")

    if len(processed_faces) == 0:
        error_summary = "; ".join(errors) if errors else "No face detected in uploaded photos."
        raise HTTPException(status_code=400, detail=error_summary)

    # Insert employee record
    try:
        new_id = add_employee(name, employee_id, department, first_photo)
    except Exception as e:
        # If employee already exists, we will attach to existing
        pass

    # Insert face embeddings into employee_faces table
    for photo_filename, feature in processed_faces:
        add_employee_face(employee_id, photo_filename, feature)
        enrolled_count += 1

    # Optional: Create portal login credentials for employee
    credentials_msg = None
    if login_username and login_password:
        cred_ok, cred_msg = set_employee_credentials(employee_id, login_username, login_password, name)
        credentials_msg = cred_msg

    EmployeeEmbeddingCache.invalidate()

    return {
        "success": True,
        "name": name,
        "employee_id": employee_id,
        "enrolled_faces_count": enrolled_count,
        "credentials_info": credentials_msg,
        "warnings": errors if errors else None
    }

@app.post("/api/employees/{employee_id}/faces")
async def add_faces_to_employee(
    employee_id: str,
    photos: List[UploadFile] = File(...)
):
    employee_id = employee_id.strip().upper()
    existing_faces = get_employee_faces(employee_id)
    if len(existing_faces) >= 15:
        raise HTTPException(status_code=400, detail="Maximum limit of 15 face angles already reached for this employee.")
    
    if len(existing_faces) + len(photos) > 15:
        allowed = 15 - len(existing_faces)
        photos = photos[:allowed]

    enrolled_count = 0
    errors = []

    for idx, photo in enumerate(photos):
        success, msg, photo_filename, feature = await _process_face_upload(photo, employee_id)
        if success and feature is not None:
            add_employee_face(employee_id, photo_filename, feature)
            enrolled_count += 1
        else:
            errors.append(f"Photo {idx+1}: {msg}")

    if enrolled_count == 0:
        raise HTTPException(status_code=400, detail="; ".join(errors) if errors else "No face detected.")

    EmployeeEmbeddingCache.invalidate()
    return {"success": True, "enrolled_faces_count": enrolled_count, "warnings": errors if errors else None}

@app.get("/api/employees/{employee_id}/faces")
def list_employee_faces(employee_id: str):
    return get_employee_faces(employee_id.strip().upper())

@app.delete("/api/faces/{face_id}")
def remove_face(face_id: int):
    delete_employee_face(face_id)
    EmployeeEmbeddingCache.invalidate()
    return {"success": True, "message": "Face sample deleted"}

@app.delete("/api/employees/{employee_id}")
def remove_employee(employee_id: str):
    emp_clean = employee_id.strip().upper()
    delete_employee(emp_clean)
    EmployeeEmbeddingCache.invalidate()
    supabase_sync.sync_delete_record("employees", {"employee_id": emp_clean})
    return {"success": True, "message": f"Employee {emp_clean} deleted"}


# --- Attendance Logs Endpoints ---

@app.get("/api/attendance")
def list_attendance(date: Optional[str] = None, search: Optional[str] = None, limit: int = 150):
    return get_attendance_logs(date_filter=date, search=search, limit=limit)

@app.get("/api/attendance/export")
def export_attendance_csv(date: Optional[str] = None):
    logs = get_attendance_logs(date_filter=date, limit=2000)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Log ID", "Employee ID", "Employee Name", "Camera Name", "Covering Status", "Date", "Time", "Confidence", "Timestamp"])
    for r in logs:
        writer.writerow([
            r["id"],
            r["employee_id"],
            r["employee_name"],
            r["camera_name"],
            r.get("covering_type", "Normal"),
            r["date"],
            r["time"],
            f"{r['confidence']}%",
            r["timestamp"]
        ])
    output.seek(0)
    filename = f"attendance_export_{date or 'all'}.csv"
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

@app.delete("/api/attendance/{log_id}")
def remove_attendance(log_id: int):
    delete_attendance_log(log_id)
    supabase_sync.sync_delete_record("attendance_logs", {"local_id": log_id})
    return {"success": True, "message": f"Attendance record {log_id} deleted"}


# --- Surveillance Events Endpoints (Passage & Re-detections) ---

@app.get("/api/events")
def list_detection_events(date: Optional[str] = None, search: Optional[str] = None, limit: int = 200):
    return get_detection_events(date_filter=date, search=search, limit=limit)

@app.delete("/api/events/{event_id}")
def remove_detection_event(event_id: int):
    delete_detection_event(event_id)
    supabase_sync.sync_delete_record("detection_events", {"local_id": event_id})
    return {"success": True, "message": f"Event {event_id} deleted"}

@app.get("/api/events/export")
def export_events_csv(date: Optional[str] = None):
    events = get_detection_events(date_filter=date, limit=2000)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Event ID", "Employee ID", "Employee Name", "Camera Name", "Event Type", "Covering Status", "Alert Flag", "Date", "Time", "Confidence", "Timestamp"])
    for r in events:
        writer.writerow([
            r["id"],
            r["employee_id"],
            r["employee_name"],
            r["camera_name"],
            r.get("event_type", "Passage / Re-entry"),
            r.get("covering_type", "Normal"),
            "YES" if r.get("is_alert") else "NO",
            r["date"],
            r["time"],
            f"{r['confidence']}%",
            r["timestamp"]
        ])
    output.seek(0)
    filename = f"events_export_{date or 'all'}.csv"
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )

# --- Unknown Faces Endpoints ---

@app.get("/api/unknown")
def list_unknown_faces(date: Optional[str] = None, limit: int = 150):
    return get_unknown_faces(date_filter=date, limit=limit)

@app.delete("/api/unknown/{unknown_id}")
def remove_unknown_face(unknown_id: int):
    delete_unknown_face(unknown_id)
    supabase_sync.sync_delete_record("unknown_faces", {"local_id": unknown_id})
    return {"success": True, "message": f"Unknown face record {unknown_id} deleted"}

@app.post("/api/unknown/{unknown_id}/assign")
def assign_unknown_to_employee(unknown_id: int, data: dict):
    emp_id = str(data.get("employee_id", "")).strip().upper()
    if not emp_id:
        raise HTTPException(status_code=400, detail="Employee ID is required")
        
    row = get_unknown_face_by_id(unknown_id)
    if not row:
        raise HTTPException(status_code=404, detail="Unknown face snapshot not found")
        
    img = None
    snap_file = row.get("snapshot_path")
    if snap_file:
        snap_full_path = os.path.join(UNKNOWN_DIR, snap_file)
        if os.path.exists(snap_full_path):
            img = cv2.imread(snap_full_path)
            
    # Fallback to base64 snapshot if file is missing on disk
    if img is None and row.get("snapshot_image"):
        try:
            b64_str = row["snapshot_image"]
            if "," in b64_str:
                b64_str = b64_str.split(",", 1)[1]
            img_bytes = base64.b64decode(b64_str)
            nparr = np.frombuffer(img_bytes, np.uint8)
            img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
        except Exception as e:
            print(f"[AssignUnknown] Error decoding base64 image: {e}")
            
    if img is None:
        raise HTTPException(status_code=404, detail="Snapshot image file or base64 data not found")
        
    existing = get_employee_faces(emp_id)
    if len(existing) >= 15:
        raise HTTPException(status_code=400, detail="Employee already reached maximum 15 face angles limit")
        
    success, msg, aligned_face, feature, final_img = face_engine.enroll_face(img)
    if not success or feature is None:
        raise HTTPException(status_code=400, detail=f"Cannot extract face landmarks: {msg}")
    
    save_filename = f"{emp_id}_{int(time.time()*1000)}_cctv.jpeg"
    save_path = os.path.join(FACES_DIR, save_filename)
    cv2.imwrite(save_path, aligned_face if aligned_face is not None else (final_img if final_img is not None else img))
    
    add_employee_face(emp_id, save_filename, feature)
    delete_unknown_face(unknown_id)
    try:
        supabase_sync.sync_delete_record("unknown_faces", {"local_id": unknown_id})
    except Exception:
        pass
    
    EmployeeEmbeddingCache.invalidate()
    return {"success": True, "message": f"Successfully enrolled CCTV angle for employee ID {emp_id}!"}


# --- Supabase Cloud Sync Endpoints ---

@app.get("/api/sync/status")
def get_sync_status():
    return supabase_sync.get_status()

@app.post("/api/sync/trigger")
def trigger_cloud_sync():
    return supabase_sync.sync_now()

@app.post("/api/sync/test")
def test_supabase_connection(data: dict):
    url = (data.get("supabase_url") or data.get("url") or "").strip()
    key = (data.get("supabase_key") or data.get("key") or "").strip()
    success, msg = supabase_sync.test_connection(url=url, key=key)
    return {"success": success, "message": msg}

@app.post("/api/sync/config")
def save_supabase_config(data: dict):
    url = data.get("supabase_url", "").strip()
    key = data.get("supabase_key", "").strip()
    enabled = "1" if data.get("supabase_sync_enabled", True) else "0"

    update_setting("supabase_url", url)
    update_setting("supabase_key", key)
    update_setting("supabase_sync_enabled", enabled)

    supabase_sync.get_client(force_refresh=True)
    if enabled == "1" and url and key:
        threading.Thread(target=supabase_sync.sync_now, daemon=True).start()

    return {"success": True, "message": "Supabase configuration updated.", "status": supabase_sync.get_status()}


# --- System Settings Endpoints ---

@app.get("/api/settings")
def get_system_settings():
    return {
        "cosine_threshold": get_setting("cosine_threshold", "0.36"),
        "cooldown_minutes": get_setting("cooldown_minutes", "30"),
        "detector_score_threshold": get_setting("detector_score_threshold", "0.58"),
        "supabase_url": get_setting("supabase_url", ""),
        "supabase_key": get_setting("supabase_key", ""),
        "supabase_sync_enabled": get_setting("supabase_sync_enabled", "1") == "1",
        "last_sync_time": get_setting("last_sync_time", "")
    }

@app.post("/api/settings")
def update_system_settings(data: dict):
    if "cosine_threshold" in data:
        update_setting("cosine_threshold", data["cosine_threshold"])
        c_val = float(data["cosine_threshold"])
        face_engine.cosine_threshold = c_val
        for stream in stream_manager.streams.values():
            if stream.face_engine:
                stream.face_engine.cosine_threshold = c_val
    if "cooldown_minutes" in data:
        update_setting("cooldown_minutes", data["cooldown_minutes"])
    if "detector_score_threshold" in data:
        update_setting("detector_score_threshold", data["detector_score_threshold"])
        d_val = float(data["detector_score_threshold"])
        face_engine.set_score_threshold(d_val)
        for stream in stream_manager.streams.values():
            if stream.face_engine:
                stream.face_engine.set_score_threshold(d_val)
    if "supabase_url" in data:
        update_setting("supabase_url", data["supabase_url"].strip())
    if "supabase_key" in data:
        update_setting("supabase_key", data["supabase_key"].strip())
    if "supabase_sync_enabled" in data:
        update_setting("supabase_sync_enabled", "1" if data["supabase_sync_enabled"] else "0")
        
    SettingsCache.invalidate()
    supabase_sync.get_client(force_refresh=True)
    return {"success": True, "message": "Settings updated successfully"}


# --- Overall Stats ---

@app.get("/api/stats")
def get_dashboard_stats():
    today_str = time.strftime("%Y-%m-%d")
    employees = get_all_employees()
    today_logs = get_attendance_logs(date_filter=today_str, limit=1000)
    today_events = get_detection_events(date_filter=today_str, limit=1000)
    today_unknown = get_unknown_faces(date_filter=today_str, limit=1000)
    unique_present_today = len(set(log["employee_id"] for log in today_logs))
    
    active_cameras = sum(1 for cam in stream_manager.streams.values() if getattr(cam, 'connected', False))
    total_staff = len(employees)
    rate = round((unique_present_today / total_staff * 100), 1) if total_staff > 0 else 0.0
    all_cams = get_cameras()
    avg_conf = round(sum(l["confidence"] for l in today_logs) / len(today_logs), 1) if today_logs else 96.5

    recent_activity = today_events[:8] if today_events else today_logs[:8]

    mask_alerts_today = sum(1 for u in today_unknown if u.get("covering_type") == "Mask")
    covered_attendance_today = sum(1 for l in today_logs if l.get("covering_type") == "Mask")
    security_alerts_today = sum(1 for e in today_events if e.get("is_alert", 0) == 1) + sum(1 for u in today_unknown if u.get("is_alert", 0) == 1)

    return {
        "total_employees": total_staff,
        "present_today": unique_present_today,
        "attendance_rate": rate,
        "total_logs_today": len(today_logs),
        "total_events_today": len(today_events),
        "unknown_today": len(today_unknown),
        "mask_alerts_today": mask_alerts_today,
        "hijab_count_today": 0,
        "covered_attendance_today": covered_attendance_today,
        "security_alerts_today": security_alerts_today,
        "active_cameras": active_cameras,
        "total_cameras": len(all_cams),
        "avg_confidence": avg_conf,
        "recent_events": recent_activity,
        "recent_unknowns": today_unknown[:6],
        "date": today_str,
        "cloud_sync": supabase_sync.get_status()
    }



if __name__ == "__main__":
    import uvicorn
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=False)
