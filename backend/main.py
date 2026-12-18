import logging
logger = logging.getLogger('digitalsofts')
from datetime import datetime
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

    get_deleted_employees,

    soft_delete_employee,

    restore_employee,

    delete_employee,

    get_employee_attendance_portal,

    get_attendance_logs,

    delete_attendance_log,

    calculate_employee_daily_hours,

    get_daily_attendance_summary,
    get_working_hours_report,
    get_absent_employees_summary,

    add_manual_attendance,
    get_employee_by_id,

    check_and_update_short_leaves,

    auto_checkout_expired_days,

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

    get_pkt_now,

    DB_DIR,

    FACES_DIR,

    SNAPSHOTS_DIR,

    UNKNOWN_DIR,

    get_companies,

    get_company_by_id,

    create_company,

    update_company,

    delete_company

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

    get_user_by_employee_id,

    create_company_admin_user,

    is_username_taken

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



_daemon_shutdown_event = threading.Event()



def _run_short_leave_daemon():

    """Runs short leave evaluation every 30 seconds to catch early departures exceeding 30 mins."""

    while not _daemon_shutdown_event.is_set():

        try:

            check_and_update_short_leaves()
            auto_checkout_expired_days()

        except Exception:

            pass

        _daemon_shutdown_event.wait(30)



@app.on_event("startup")

def on_startup():

    supabase_sync.start_background_worker(interval=25)

    short_leave_thread = threading.Thread(target=_run_short_leave_daemon, daemon=True, name="ShortLeaveDaemon")

    short_leave_thread.start()



@app.on_event("shutdown")

def on_shutdown():

    _daemon_shutdown_event.set()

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

        "/api/auth/forgot-password",

        "/api/auth/reset-password",

        "/api/public",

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

    """Helper to extract active user session from headers, cookies, or query params."""

    auth_h = request.headers.get("Authorization")

    token = None

    if auth_h and auth_h.startswith("Bearer "):

        token = auth_h.split(" ", 1)[1].strip()

    if not token:

        token = request.cookies.get("access_token")

    if not token:

        token = request.query_params.get("token")

    return verify_session(token) if token else None

def _resolve_company_id(request: Request, override_company_id: Optional[str] = None) -> str:
    """Resolves the effective company tenant ID for the request."""
    session = _get_session_from_request(request)
    if session:
        role = session.get("role", "")
        # Scoped roles are strictly locked to their assigned company
        if role in ["company_admin", "hr", "employee", "operator"] and session.get("company_id"):
            return session["company_id"]
        # Super admin can switch or inspect any company via query param or header
        if role in ["super_admin", "admin"]:
            cid = override_company_id or request.query_params.get("company_id") or request.headers.get("X-Company-ID")
            if cid:
                return cid
    return override_company_id or "default-company"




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

        return FileResponse(index_path, headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0"
        })

    return {"message": "Face Attendance System Backend is Running"}





@app.get("/api/health")

def health_check():

    return {"status": "ok", "service": "DigitalSofts"}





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

    token = create_session(user["id"], user["username"], user["role"], user.get("employee_id"), company_id=user.get("company_id"), days_valid=days)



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


@app.post("/api/auth/forgot-password")
def forgot_password_endpoint(data: dict):
    """Public endpoint: Sends a 6-digit password reset code to the company's registered email."""
    from backend.auth import find_user_for_password_reset, create_password_reset_code
    from backend.email_service import send_password_reset_email

    identifier = str(data.get("identifier", "")).strip()
    if not identifier:
        raise HTTPException(status_code=400, detail="Please enter your username or registered company email.")

    user, target_email = find_user_for_password_reset(identifier)
    if not user:
        raise HTTPException(status_code=404, detail="No registered account found with that username or email.")
    if not target_email or "@" not in target_email:
        raise HTTPException(status_code=400, detail="No recovery email is linked to this account. Please contact your Super Admin.")

    otp_code = create_password_reset_code(user["id"], user["username"], target_email)
    sent, msg = send_password_reset_email(target_email, user["username"], otp_code)
    if not sent:
        raise HTTPException(status_code=503, detail=msg)

    # Mask email for privacy in UI feedback (e.g. jo***@company.com)
    local_part, domain_part = target_email.split("@", 1)
    masked = (local_part[:2] + "***@" + domain_part) if len(local_part) > 2 else ("***@" + domain_part)
    return {
        "success": True,
        "message": f"6-digit verification code sent to {masked}. Check your inbox/spam folder.",
        "masked_email": masked,
    }


@app.post("/api/auth/reset-password")
def reset_password_endpoint(data: dict):
    """Public endpoint: Verifies 6-digit OTP code and updates password."""
    from backend.auth import verify_and_reset_password

    identifier = str(data.get("identifier", "")).strip()
    code = str(data.get("code", "")).strip()
    new_password = str(data.get("new_password", ""))

    if not identifier or not code or not new_password:
        raise HTTPException(status_code=400, detail="Username/email, verification code, and new password are required.")

    ok, msg = verify_and_reset_password(identifier, code, new_password)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)

    return {"success": True, "message": msg}





# --- User & Account Management (Admin & HR) ---



@app.get("/api/users")

def get_system_users(request: Request):

    session = _get_session_from_request(request)

    if not session or session.get("role") not in ["admin", "super_admin", "company_admin"]:

        raise HTTPException(status_code=403, detail="Only System Administrators can manage system accounts.")

    if session.get("role") == "company_admin":
        return list_users(company_id=_resolve_company_id(request))
    return list_users()





@app.post("/api/users/hr")

def create_hr_account(data: dict, request: Request):

    session = _get_session_from_request(request)

    if not session or session.get("role") not in ["admin", "super_admin", "company_admin"]:

        raise HTTPException(status_code=403, detail="Only System Administrators can create HR accounts.")



    username = data.get("username", "").strip()

    password = data.get("password", "").strip()

    full_name = data.get("full_name", "").strip() or f"HR Manager ({username})"

    email = (data.get("email") or "").strip().lower() or None

    cid = _resolve_company_id(request, override_company_id=data.get("company_id"))

    success, msg, user_id = create_user(username, password, role="hr", full_name=full_name, company_id=cid, email=email)

    if not success:

        raise HTTPException(status_code=400, detail=msg)

    return {"success": True, "message": msg, "user_id": user_id}





@app.post("/api/users/employee")

def set_employee_account(data: dict, request: Request):

    session = _get_session_from_request(request)

    if not session or session.get("role") not in ["admin", "super_admin", "company_admin", "hr"]:

        raise HTTPException(status_code=403, detail="Only Administrators and HR can assign employee credentials.")



    employee_id = data.get("employee_id", "").strip().upper()

    username = data.get("username", "").strip()

    password = data.get("password", "").strip()

    full_name = data.get("full_name", "").strip()



    if not employee_id:

        raise HTTPException(status_code=400, detail="Employee ID is required.")



    cid = _resolve_company_id(request)
    success, msg = set_employee_credentials(employee_id, username, password, full_name, company_id=cid)

    if not success:

        raise HTTPException(status_code=400, detail=msg)

    return {"success": True, "message": msg}





@app.delete("/api/users/{user_id}")

def delete_system_user(user_id: int, request: Request):

    session = _get_session_from_request(request)

    if not session or session.get("role") not in ["admin", "super_admin", "company_admin"]:

        raise HTTPException(status_code=403, detail="Only System Administrators can delete accounts.")

    if session.get("user_id") == user_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own active account.")

    scope_cid = _resolve_company_id(request) if session.get("role") == "company_admin" else None
    success, msg = delete_user(user_id, company_id=scope_cid)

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

    elif session.get("role") in ["admin", "company_admin", "super_admin", "hr"]:

        target_emp_id = employee_id or session.get("employee_id")

        if not target_emp_id:

            raise HTTPException(status_code=400, detail="Employee ID parameter required for administrative preview.")



    data = get_employee_attendance_portal(target_emp_id, date_filter=date, company_id=session.get("company_id"))

    if not data or "error" in data:

        raise HTTPException(status_code=404, detail=(data or {}).get("error", "Employee profile not found."))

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
def list_cameras(request: Request):
    cid = _resolve_company_id(request)
    cam_configs = get_cameras(company_id=cid)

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
def edit_camera(cam_id: str, data: dict, request: Request):
    cid = _resolve_company_id(request)
    name = data.get("name", "")
    rtsp_url = data.get("rtsp_url", "")
    is_enabled = int(data.get("is_enabled", 1))
    frame_skip = int(data.get("frame_skip", 2))
    updated_cam = update_camera(cam_id, name, rtsp_url, is_enabled, frame_skip, company_id=cid)
    if not updated_cam:
        return JSONResponse(status_code=403, content={"detail": f"Camera '{cam_id}' not found or belongs to another company tenant."})

    # Restart the stream with the camera's true tenant configuration
    stream_manager.update_single_stream(updated_cam)

    return {"success": True, "message": f"Camera {cam_id} updated successfully"}



@app.post("/api/cameras")

def create_camera(data: dict, request: Request):
    cid = _resolve_company_id(request)

    cam_id = data.get("id") or f"cam_{int(time.time())}"

    name = data.get("name", "New Camera")

    rtsp_url = data.get("rtsp_url", "")

    is_enabled = int(data.get("is_enabled", 1))

    frame_skip = int(data.get("frame_skip", 2))

    

    final_cam_id = add_camera(cam_id, name, rtsp_url, is_enabled, frame_skip, company_id=cid)

    stream_manager.update_single_stream({

        "id": final_cam_id,

        "name": name,

        "rtsp_url": rtsp_url,

        "is_enabled": is_enabled,

        "frame_skip": frame_skip,

        "company_id": cid

    })

    return {"success": True, "message": f"Camera {final_cam_id} added successfully", "id": final_cam_id}



@app.delete("/api/cameras/{cam_id}")

def remove_camera(cam_id: str, request: Request):
    cid = _resolve_company_id(request)
    delete_camera(cam_id, company_id=cid)

    stream_manager.update_single_stream({

        "id": cam_id,

        "is_enabled": 0,

        "company_id": cid

    })

    return {"success": True, "message": f"Camera {cam_id} deleted successfully"}



@app.post("/api/test_rtsp")

def test_rtsp(data: dict):

    url = data.get("rtsp_url", "").strip()

    if not url:

        raise HTTPException(status_code=400, detail="RTSP URL cannot be empty")

        

    src = int(url) if url.isdigit() else url

    if isinstance(src, str) and src.startswith("rtsp://"):
        import os
        os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp|stimeout;5000000"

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
def list_employees(request: Request):
    cid = _resolve_company_id(request)
    return get_all_employees(company_id=cid)

@app.get("/api/employees/deleted")
def list_deleted_employees(request: Request):
    cid = _resolve_company_id(request)
    return get_deleted_employees(company_id=cid)



@app.post("/api/employees")

async def register_employee(
    request: Request,
    name: str = Form(...),
    employee_id: str = Form(...),
    department: str = Form("General"),
    assigned_shift_id: Optional[str] = Form("auto"),
    company_id: Optional[str] = Form(None),
    login_username: Optional[str] = Form(None),
    login_password: Optional[str] = Form(None),
    photos: List[UploadFile] = File(...)
):
    cid = _resolve_company_id(request, override_company_id=company_id)

    # Quota check: Ensure company has not exceeded max_employees limit
    comp = get_company_by_id(cid)
    if comp:
        current_emp_count = comp.get("employee_count", 0)
        max_emps = comp.get("max_employees", 100)
        if current_emp_count >= max_emps:
            raise HTTPException(
                status_code=400,
                detail=f"Company employee quota exceeded ({current_emp_count}/{max_emps}). Please upgrade plan to enroll more staff."
            )

    name = name.strip()

    employee_id = employee_id.strip().upper()

    if not name or not employee_id:

        raise HTTPException(status_code=400, detail="Name and Employee ID are required")

    existing_emp = get_employee_by_id(employee_id, company_id=cid, include_deleted=True)
    if existing_emp:
        if existing_emp.get("is_deleted"):
            raise HTTPException(
                status_code=409,
                detail=f"Employee ID '{employee_id}' is in Recently Deleted. Please restore or permanently delete it first."
            )
        raise HTTPException(
            status_code=409,
            detail=f"Employee ID '{employee_id}' already exists. Please use a unique ID or use Edit / Angles on the existing staff card."
        )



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



    # Insert employee record with tenant company_id and assigned shift
    try:
        new_id = add_employee(name, employee_id, department, first_photo, company_id=cid, assigned_shift_id=assigned_shift_id or "auto")
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Error adding employee: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=f"Failed to save staff record: {str(e)}")

    # Insert face embeddings into employee_faces table with company_id
    for photo_filename, feature in processed_faces:
        add_employee_face(employee_id, photo_filename, feature, company_id=cid)
        enrolled_count += 1



    # Optional: Create portal login credentials for employee

    credentials_msg = None

    if login_username and login_password:

        cred_ok, cred_msg = set_employee_credentials(employee_id, login_username, login_password, name, company_id=cid)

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
    request: Request,
    photos: List[UploadFile] = File(...)
):
    cid = _resolve_company_id(request)
    employee_id = employee_id.strip().upper()
    existing_faces = get_employee_faces(employee_id, company_id=cid)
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
            add_employee_face(employee_id, photo_filename, feature, company_id=cid)
            enrolled_count += 1
        else:
            errors.append(f"Photo {idx+1}: {msg}")

    if enrolled_count == 0:
        raise HTTPException(status_code=400, detail="; ".join(errors) if errors else "No face detected.")

    EmployeeEmbeddingCache.invalidate(company_id=cid)
    return {"success": True, "enrolled_faces_count": enrolled_count, "warnings": errors if errors else None}

@app.get("/api/employees/{employee_id}/faces")
def list_employee_faces(employee_id: str, request: Request):
    cid = _resolve_company_id(request)
    return get_employee_faces(employee_id.strip().upper(), company_id=cid)



@app.delete("/api/faces/{face_id}")

def remove_face(face_id: int):

    delete_employee_face(face_id)

    EmployeeEmbeddingCache.invalidate()

    return {"success": True, "message": "Face sample deleted"}



@app.put("/api/employees/{employee_id}")
def update_employee_endpoint(employee_id: str, data: dict, request: Request):
    """Updates staff profile details (name, department, assigned shift)."""
    from backend.database import update_employee_profile
    cid = _resolve_company_id(request)
    emp_clean = employee_id.strip().upper()
    name = str(data.get("name", "")).strip()
    department = str(data.get("department", "General")).strip() or "General"
    assigned_shift_id = str(data.get("assigned_shift_id", "auto")).strip() or "auto"

    if not name:
        raise HTTPException(status_code=400, detail="Employee full name is required.")

    ok = update_employee_profile(
        employee_id=emp_clean,
        name=name,
        department=department,
        assigned_shift_id=assigned_shift_id,
        company_id=cid,
    )
    if not ok:
        raise HTTPException(status_code=404, detail=f"Employee {emp_clean} not found.")

    EmployeeEmbeddingCache.invalidate(company_id=cid)
    return {"success": True, "message": f"Profile updated for {name} ({emp_clean})."}


@app.delete("/api/employees/{employee_id}")

def remove_employee(employee_id: str, request: Request):
    cid = _resolve_company_id(request)
    emp_clean = employee_id.strip().upper()

    soft_delete_employee(emp_clean, company_id=cid)

    EmployeeEmbeddingCache.invalidate(company_id=cid)

    return {"success": True, "message": f"Employee {emp_clean} moved to Recently Deleted"}


@app.post("/api/employees/{employee_id}/restore")
def restore_deleted_employee(employee_id: str, request: Request):
    cid = _resolve_company_id(request)
    emp_clean = employee_id.strip().upper()

    restore_employee(emp_clean, company_id=cid)
    EmployeeEmbeddingCache.invalidate(company_id=cid)
    return {"success": True, "message": f"Employee {emp_clean} restored"}


@app.delete("/api/employees/{employee_id}/permanent")
def permanently_remove_employee(employee_id: str, request: Request):
    cid = _resolve_company_id(request)
    emp_clean = employee_id.strip().upper()

    delete_employee(emp_clean, company_id=cid)
    EmployeeEmbeddingCache.invalidate(company_id=cid)
    supabase_sync.sync_delete_record("employees", {"company_id": cid, "employee_id": emp_clean})
    return {"success": True, "message": f"Employee {emp_clean} permanently deleted"}





# --- Attendance Logs Endpoints ---



@app.get("/api/attendance")
def list_attendance(request: Request, date: Optional[str] = None, search: Optional[str] = None, shift: Optional[str] = None, limit: int = 150):
    cid = _resolve_company_id(request)
    if date and date > get_pkt_now().strftime("%Y-%m-%d"):
        return []
    return get_attendance_logs(date_filter=date, search=search, shift_filter=shift, limit=limit, company_id=cid)



@app.get("/api/attendance/export")
def export_attendance_csv(request: Request, date: Optional[str] = None):
    cid = _resolve_company_id(request)
    logs = get_attendance_logs(date_filter=date, limit=2000, company_id=cid)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Log ID", "Employee ID", "Employee Name", "Punch Type", "Shift Status", "Work Hours", "Camera Name", "Covering Status", "Date", "Time", "Confidence", "Timestamp"])
    for r in logs:
        writer.writerow([
            r["id"],
            r["employee_id"],
            r["employee_name"],
            r.get("punch_type", "IN"),
            r.get("shift_status", "On-Time"),
            f"{r.get('work_hours', 0.0)}h",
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

@app.get("/api/attendance/summary")
def get_daily_timesheet_summary_endpoint(request: Request, date: Optional[str] = None, shift: Optional[str] = None):
    cid = _resolve_company_id(request)
    return get_daily_attendance_summary(date_str=date, shift_filter=shift, company_id=cid)

@app.get("/api/attendance/summary/export")
def export_daily_timesheet_csv(request: Request, date: Optional[str] = None):
    cid = _resolve_company_id(request)
    if not date:
        date = get_pkt_now().strftime("%Y-%m-%d")
    summary = get_daily_attendance_summary(date_str=date, company_id=cid)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Date", "Employee ID", "Employee Name", "Department", "First In", "Last Out", "Completed Sessions", "Break (Mins)", "Total Work Hours", "Total Formatted", "Status"])
    for r in summary:
        writer.writerow([
            r["date"],
            r["employee_id"],
            r["name"],
            r["department"],
            r["first_in"],
            r["last_out"],
            r["completed_sessions"],
            f"{r['break_minutes']} mins",
            r["total_hours"],
            r["total_hours_formatted"],
            r["status"]
        ])
    output.seek(0)
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=daily_timesheet_{date}.csv"}
    )

@app.get("/api/working-hours")
def get_working_hours_endpoint(
    request: Request,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    shift: Optional[str] = None
):
    cid = _resolve_company_id(request)
    return get_working_hours_report(
        start_date=start_date,
        end_date=end_date,
        search=search,
        shift_filter=shift,
        company_id=cid
    )

@app.get("/api/working-hours/export")
def export_working_hours_csv(
    request: Request,
    start_date: Optional[str] = None,
    end_date: Optional[str] = None,
    search: Optional[str] = None,
    shift: Optional[str] = None
):
    cid = _resolve_company_id(request)
    report = get_working_hours_report(
        start_date=start_date,
        end_date=end_date,
        search=search,
        shift_filter=shift,
        company_id=cid
    )
    meta = report["summary"]
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Start Date", "End Date", "Employee ID", "Employee Name", "Department",
        "Shift", "Days Worked", "Sessions", "Break (Mins)",
        "Total Hours", "Total Formatted", "Required Hours", "Overtime Hours",
        "Deficit Hours", "Work Day Status", "Early Exit Notes"
    ])
    for r in report["employees"]:
        writer.writerow([
            meta["start_date"],
            meta["end_date"],
            r["employee_id"],
            r["name"],
            r["department"],
            r["shift_name"],
            r["days_worked"],
            r["completed_sessions"],
            r["break_minutes"],
            r["total_hours"],
            r["total_hours_formatted"],
            r["required_hours"],
            r["overtime_hours"],
            r["deficit_hours"],
            r["work_day_status"],
            r["early_exit_info"] or "--"
        ])
    output.seek(0)
    fname = f"working_hours_{meta['start_date']}_to_{meta['end_date']}.csv"
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename={fname}"}
    )

@app.get("/api/attendance/absent")
def get_absent_employees_endpoint(request: Request, date: Optional[str] = None, search: Optional[str] = None, shift: Optional[str] = None):
    cid = _resolve_company_id(request)
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    if not date:
        date = today_str
    all_employees = get_all_employees(company_id=cid)
    eligible_employees = [
        e for e in all_employees
        if not (e.get("created_at") and len(str(e["created_at"]).strip()) >= 10 and date < str(e["created_at"]).strip()[:10])
    ]
    if date > today_str:
        return {
            "date": date,
            "company_id": cid,
            "total_enrolled": len(eligible_employees),
            "total_present": 0,
            "total_absent": 0,
            "absent_rate": 0.0,
            "absent_employees": []
        }
    absent_list = get_absent_employees_summary(date_str=date, search=search, shift_filter=shift, company_id=cid)
    total_staff = len(eligible_employees)
    total_absent = len(absent_list)
    total_present = max(0, total_staff - total_absent)
    rate = round((total_absent / total_staff * 100), 1) if total_staff > 0 else 0.0
    return {
        "date": date,
        "company_id": cid,
        "total_enrolled": total_staff,
        "total_present": total_present,
        "total_absent": total_absent,
        "absent_rate": rate,
        "absent_employees": absent_list
    }

@app.get("/api/attendance/absent/export")
def export_absent_employees_csv(request: Request, date: Optional[str] = None, search: Optional[str] = None, shift: Optional[str] = None):
    cid = _resolve_company_id(request)
    if not date:
        date = get_pkt_now().strftime("%Y-%m-%d")
    absent_list = get_absent_employees_summary(date_str=date, search=search, shift_filter=shift, company_id=cid)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow(["Date", "Employee ID", "Employee Name", "Department", "Assigned Shift", "Status", "Company ID"])
    for r in absent_list:
        writer.writerow([
            r["date"],
            r["employee_id"],
            r["name"],
            r["department"],
            r.get("assigned_shift_id", "auto"),
            r["status"],
            r.get("company_id", cid)
        ])
    output.seek(0)
    return Response(
        content=output.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f"attachment; filename=absent_staff_{date}.csv"}
    )

@app.post("/api/attendance/manual")
def record_manual_attendance(data: dict, request: Request):
    cid = _resolve_company_id(request)
    emp_id = str(data.get("employee_id", "")).strip()
    punch_type = str(data.get("punch_type", "IN")).strip().upper()
    date_val = data.get("date")
    time_val = data.get("time")
    reason = str(data.get("reason", "Manual Entry (Camera Offline)")).strip()

    if not emp_id:
        raise HTTPException(status_code=400, detail="Employee ID is required.")
    if punch_type not in ["IN", "OUT"]:
        raise HTTPException(status_code=400, detail="Punch type must be 'IN' or 'OUT'.")

    emp = get_employee_by_id(emp_id, company_id=cid)
    emp_name = emp.get("name") if emp else None

    pkt_now = datetime.now()
    if not date_val or not str(date_val).strip():
        date_val = pkt_now.strftime("%Y-%m-%d")
    if not time_val or not str(time_val).strip():
        time_val = pkt_now.strftime("%H:%M:%S")

    result = add_manual_attendance(
        employee_id=emp_id,
        employee_name=emp_name,
        date_str=date_val,
        time_str=time_val,
        punch_type=punch_type,
        reason=reason,
        company_id=cid
    )
    if not result.get("success"):
        raise HTTPException(status_code=400, detail=result.get("error", "Failed to mark manual attendance"))
    return result

@app.delete("/api/attendance/{log_id}")
def remove_attendance(log_id: int):
    delete_attendance_log(log_id)
    supabase_sync.sync_delete_record("attendance_logs", {"local_id": log_id})
    return {"success": True, "message": f"Attendance record {log_id} deleted"}

# --- Surveillance Events Endpoints (Passage & Re-detections) ---

@app.get("/api/events")
def list_detection_events(request: Request, date: Optional[str] = None, search: Optional[str] = None, limit: int = 200):
    cid = _resolve_company_id(request)
    if date and date > get_pkt_now().strftime("%Y-%m-%d"):
        return []
    return get_detection_events(date_filter=date, search=search, limit=limit, company_id=cid)

@app.delete("/api/events/{event_id}")
def remove_detection_event(event_id: int):
    delete_detection_event(event_id)
    supabase_sync.sync_delete_record("detection_events", {"local_id": event_id})
    return {"success": True, "message": f"Event {event_id} deleted"}

@app.get("/api/events/export")
def export_events_csv(request: Request, date: Optional[str] = None):
    cid = _resolve_company_id(request)
    events = get_detection_events(date_filter=date, limit=2000, company_id=cid)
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

def list_unknown_faces(request: Request, date: Optional[str] = None, limit: int = 150):
    cid = _resolve_company_id(request)
    return get_unknown_faces(date_filter=date, limit=limit, company_id=cid)



@app.delete("/api/unknown/{unknown_id}")

def remove_unknown_face(unknown_id: int):

    delete_unknown_face(unknown_id)

    supabase_sync.sync_delete_record("unknown_faces", {"local_id": unknown_id})

    return {"success": True, "message": f"Unknown face record {unknown_id} deleted"}



@app.post("/api/unknown/{unknown_id}/assign")
def assign_unknown_to_employee(unknown_id: int, data: dict, request: Request):
    cid = _resolve_company_id(request)
    emp_id = str(data.get("employee_id", "")).strip().upper()
    if not emp_id:
        raise HTTPException(status_code=400, detail="Employee ID is required")
        
    row = get_unknown_face_by_id(unknown_id)
    if not row:
        raise HTTPException(status_code=404, detail="Unknown face snapshot not found")

    rec_cid = row.get("company_id") or cid
    snap_file = row.get("snapshot_path")
    img = None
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
        
    existing = get_employee_faces(emp_id, company_id=rec_cid)
    if len(existing) >= 15:
        raise HTTPException(status_code=400, detail="Employee already reached maximum 15 face angles limit")
        
    success, msg, aligned_face, feature, final_img = face_engine.enroll_face(img)
    if not success or feature is None:
        raise HTTPException(status_code=400, detail=f"Cannot extract face landmarks: {msg}")
    
    save_filename = f"{emp_id}_{int(time.time()*1000)}_cctv.jpeg"
    save_path = os.path.join(FACES_DIR, save_filename)
    cv2.imwrite(save_path, aligned_face if aligned_face is not None else (final_img if final_img is not None else img))
    
    add_employee_face(emp_id, save_filename, feature, company_id=rec_cid)
    delete_unknown_face(unknown_id)
    try:
        supabase_sync.sync_delete_record("unknown_faces", {"local_id": unknown_id})
    except Exception:
        pass
    
    EmployeeEmbeddingCache.invalidate(company_id=rec_cid)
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
def get_system_settings(request: Request):
    cid = _resolve_company_id(request)
    tenant_cams = get_cameras(company_id=cid)
    tenant_cam_ids = [c["id"] for c in tenant_cams]

    entry_cam = get_setting("entry_camera_id", "", company_id=cid)
    if not entry_cam or (tenant_cam_ids and entry_cam not in tenant_cam_ids):
        for c in tenant_cams:
            if any(term in c["name"].lower() for term in ["entrance", "entry", "gate 1", "in"]):
                entry_cam = c["id"]
                break
        if not entry_cam and tenant_cam_ids:
            entry_cam = tenant_cam_ids[0]
        if not entry_cam:
            entry_cam = "cam_1"

    exit_cam = get_setting("exit_camera_id", "", company_id=cid)
    if not exit_cam or (tenant_cam_ids and exit_cam not in tenant_cam_ids):
        for c in tenant_cams:
            if any(term in c["name"].lower() for term in ["exit", "out"]):
                exit_cam = c["id"]
                break
        if not exit_cam and tenant_cam_ids:
            exit_cam = tenant_cam_ids[-1]
        if not exit_cam:
            exit_cam = "cam_3"

    return {
        "cosine_threshold": get_setting("cosine_threshold", "0.36", company_id=cid),
        "cooldown_minutes": get_setting("cooldown_minutes", "30", company_id=cid),
        "detector_score_threshold": get_setting("detector_score_threshold", "0.58", company_id=cid),
        "shift_name": get_setting("shift_name", "General Morning Shift", company_id=cid),
        "shift_start": get_setting("shift_start", "09:00", company_id=cid),
        "shift_end": get_setting("shift_end", "18:00", company_id=cid),
        "grace_minutes": get_setting("grace_minutes", "15", company_id=cid),
        "short_leave_minutes": get_setting("short_leave_minutes", "30", company_id=cid),
        "full_day_hours": get_setting("full_day_hours", "8.0", company_id=cid),
        "half_day_hours": get_setting("half_day_hours", "4.0", company_id=cid),
        "entry_camera_id": entry_cam,
        "exit_camera_id": exit_cam,
        "punch_cooldown_minutes": get_setting("punch_cooldown_minutes", "5", company_id=cid),
        "break_enabled": get_setting("break_enabled", "1", company_id=cid) == "1",
        "break_start": get_setting("break_start", "13:00", company_id=cid),
        "break_end": get_setting("break_end", "14:00", company_id=cid),
        "break_auto_deduct": get_setting("break_auto_deduct", "1", company_id=cid) == "1",
        "supabase_url": get_setting("supabase_url", "", company_id=cid),
        "supabase_key": get_setting("supabase_key", "", company_id=cid),
        "supabase_sync_enabled": get_setting("supabase_sync_enabled", "1", company_id=cid) == "1",
        "last_sync_time": get_setting("last_sync_time", "", company_id=cid)
    }

@app.post("/api/settings")
def update_system_settings(data: dict, request: Request):
    cid = _resolve_company_id(request)
    if "cosine_threshold" in data:
        update_setting("cosine_threshold", data["cosine_threshold"], company_id=cid)
        c_val = float(data["cosine_threshold"])
        for stream in stream_manager.streams.values():
            if stream.company_id == cid and stream.face_engine:
                stream.face_engine.cosine_threshold = c_val
    if "cooldown_minutes" in data:
        update_setting("cooldown_minutes", data["cooldown_minutes"], company_id=cid)
    if "detector_score_threshold" in data:
        update_setting("detector_score_threshold", data["detector_score_threshold"], company_id=cid)
        d_val = float(data["detector_score_threshold"])
        for stream in stream_manager.streams.values():
            if stream.company_id == cid and stream.face_engine:
                stream.face_engine.set_score_threshold(d_val)
    if "shift_start" in data:
        update_setting("shift_start", str(data["shift_start"]).strip(), company_id=cid)
    if "shift_end" in data:
        update_setting("shift_end", str(data["shift_end"]).strip(), company_id=cid)
    if "grace_minutes" in data:
        update_setting("grace_minutes", str(data["grace_minutes"]).strip(), company_id=cid)
    if "entry_camera_id" in data:
        update_setting("entry_camera_id", str(data["entry_camera_id"]).strip(), company_id=cid)
    if "exit_camera_id" in data:
        update_setting("exit_camera_id", str(data["exit_camera_id"]).strip(), company_id=cid)
    if "shift_name" in data:
        update_setting("shift_name", str(data["shift_name"]).strip(), company_id=cid)
    if "short_leave_minutes" in data:
        update_setting("short_leave_minutes", str(data["short_leave_minutes"]).strip(), company_id=cid)
    if "full_day_hours" in data:
        update_setting("full_day_hours", str(data["full_day_hours"]).strip(), company_id=cid)
    if "break_enabled" in data:
        update_setting("break_enabled", "1" if data["break_enabled"] else "0", company_id=cid)
    if "break_start" in data:
        update_setting("break_start", str(data["break_start"]).strip(), company_id=cid)
    if "break_end" in data:
        update_setting("break_end", str(data["break_end"]).strip(), company_id=cid)
    if "break_auto_deduct" in data:
        update_setting("break_auto_deduct", "1" if data["break_auto_deduct"] else "0", company_id=cid)
    if "half_day_hours" in data:
        update_setting("half_day_hours", str(data["half_day_hours"]).strip(), company_id=cid)
    if "punch_cooldown_minutes" in data:
        update_setting("punch_cooldown_minutes", str(data["punch_cooldown_minutes"]).strip(), company_id=cid)
    if "supabase_url" in data:
        update_setting("supabase_url", data["supabase_url"].strip(), company_id=cid)
    if "supabase_key" in data:
        update_setting("supabase_key", data["supabase_key"].strip(), company_id=cid)
    if "supabase_sync_enabled" in data:
        update_setting("supabase_sync_enabled", "1" if data["supabase_sync_enabled"] else "0", company_id=cid)

    SettingsCache.invalidate(company_id=cid)
    supabase_sync.get_client(force_refresh=True)
    return {"success": True, "message": "Settings updated successfully"}

@app.get("/api/shift")
def get_shift_config(request: Request):
    """Returns the current enterprise shift timing configuration & rules."""
    cid = _resolve_company_id(request)
    return {
        "shift_name": get_setting("shift_name", "General Morning Shift", company_id=cid),
        "shift_start": get_setting("shift_start", "09:00", company_id=cid),
        "shift_end": get_setting("shift_end", "18:00", company_id=cid),
        "grace_minutes": int(get_setting("grace_minutes", "15", company_id=cid)),
        "short_leave_minutes": int(get_setting("short_leave_minutes", "30", company_id=cid)),
        "full_day_hours": float(get_setting("full_day_hours", "8.0", company_id=cid)),
        "half_day_hours": float(get_setting("half_day_hours", "4.0", company_id=cid)),
        "entry_camera_id": get_setting("entry_camera_id", "cam_1", company_id=cid),
        "exit_camera_id": get_setting("exit_camera_id", "cam_3", company_id=cid),
        "punch_cooldown_minutes": int(get_setting("punch_cooldown_minutes", "5", company_id=cid)),
    }

@app.post("/api/shift")
def update_shift_config(data: dict, request: Request):
    """Updates enterprise shift timing configuration & rules with live cache invalidation."""
    cid = _resolve_company_id(request)
    if "shift_name" in data:
        update_setting("shift_name", str(data["shift_name"]).strip(), company_id=cid)
    if "shift_start" in data:
        update_setting("shift_start", str(data["shift_start"]).strip(), company_id=cid)
    if "shift_end" in data:
        update_setting("shift_end", str(data["shift_end"]).strip(), company_id=cid)
    if "grace_minutes" in data:
        update_setting("grace_minutes", str(data["grace_minutes"]).strip(), company_id=cid)
    if "short_leave_minutes" in data:
        update_setting("short_leave_minutes", str(data["short_leave_minutes"]).strip(), company_id=cid)
    if "full_day_hours" in data:
        update_setting("full_day_hours", str(data["full_day_hours"]).strip(), company_id=cid)
    if "break_enabled" in data:
        update_setting("break_enabled", "1" if data["break_enabled"] else "0", company_id=cid)
    if "break_start" in data:
        update_setting("break_start", str(data["break_start"]).strip(), company_id=cid)
    if "break_end" in data:
        update_setting("break_end", str(data["break_end"]).strip(), company_id=cid)
    if "break_auto_deduct" in data:
        update_setting("break_auto_deduct", "1" if data["break_auto_deduct"] else "0", company_id=cid)
    if "half_day_hours" in data:
        update_setting("half_day_hours", str(data["half_day_hours"]).strip(), company_id=cid)
    if "entry_camera_id" in data:
        update_setting("entry_camera_id", str(data["entry_camera_id"]).strip(), company_id=cid)
    if "exit_camera_id" in data:
        update_setting("exit_camera_id", str(data["exit_camera_id"]).strip(), company_id=cid)
    if "punch_cooldown_minutes" in data:
        update_setting("punch_cooldown_minutes", str(data["punch_cooldown_minutes"]).strip(), company_id=cid)

    SettingsCache.invalidate(company_id=cid)
    return {"success": True, "message": "Shift configuration saved successfully"}








# --- ENTERPRISE MULTI-SHIFT MANAGEMENT ENDPOINTS ---

@app.get("/api/shifts")
def list_all_shifts(request: Request, enabled_only: bool = False):
    """Returns list of all configured plant/office shifts for this tenant."""
    from backend.database import get_shifts
    cid = _resolve_company_id(request)
    return get_shifts(enabled_only=enabled_only, company_id=cid)

@app.post("/api/shifts")
def create_or_update_shift_api(data: dict, request: Request):
    """Creates a new shift or updates an existing shift for this tenant."""
    from backend.database import add_or_update_shift
    cid = _resolve_company_id(request)
    data["company_id"] = cid
    sid = add_or_update_shift(data)
    SettingsCache.invalidate(company_id=cid)
    return {"success": True, "id": sid, "message": "Shift configured successfully"}

@app.post("/api/shifts/{shift_id}/toggle")
def toggle_shift_api(shift_id: str, data: dict, request: Request):
    """Enables or disables a shift (e.g. switching between 2-shift and 3-shift operation)."""
    from backend.database import toggle_shift_enabled
    cid = _resolve_company_id(request)
    is_en = 1 if data.get("is_enabled", True) else 0
    toggle_shift_enabled(shift_id, is_en)
    SettingsCache.invalidate(company_id=cid)
    return {"success": True, "shift_id": shift_id, "is_enabled": is_en}

@app.delete("/api/shifts/{shift_id}")
def delete_shift_api(shift_id: str, request: Request):
    """Removes a shift configuration."""
    from backend.database import delete_shift
    cid = _resolve_company_id(request)
    delete_shift(shift_id)
    SettingsCache.invalidate(company_id=cid)
    return {"success": True, "message": "Shift deleted"}

@app.post("/api/employees/{employee_id}/shift")
def assign_emp_shift_api(employee_id: str, data: dict, request: Request):
    """Assigns an employee to a specific shift, or 'auto' for arrival window matching."""
    from backend.database import assign_employee_shift
    cid = _resolve_company_id(request)
    shift_id = data.get("shift_id", "auto")
    assign_employee_shift(employee_id, shift_id, company_id=cid)
    return {"success": True, "employee_id": employee_id, "shift_id": shift_id}


# --- Overall Stats ---



@app.get("/api/stats")
def get_dashboard_stats(request: Request):
    cid = _resolve_company_id(request)
    today_str = get_pkt_now().strftime("%Y-%m-%d")
    employees = get_all_employees(company_id=cid)
    today_logs = get_attendance_logs(date_filter=today_str, limit=1000, company_id=cid)
    today_events = get_detection_events(date_filter=today_str, limit=1000, company_id=cid)
    today_unknown = get_unknown_faces(date_filter=today_str, limit=1000, company_id=cid)

    active_emp_ids = set(str(e["employee_id"]) for e in employees)
    unique_present_today = len(set(str(log["employee_id"]) for log in today_logs if str(log["employee_id"]) in active_emp_ids))

    

    total_staff = len(employees)
    rate = round((unique_present_today / total_staff * 100), 1) if total_staff > 0 else 0.0

    tenant_cams = get_cameras(company_id=cid)
    tenant_cam_ids = set(c["id"] for c in tenant_cams)
    active_cameras = sum(1 for cam_id, cam in stream_manager.streams.items() if cam_id in tenant_cam_ids and getattr(cam, 'connected', False))

    avg_conf = round(sum(l["confidence"] for l in today_logs) / len(today_logs), 1) if today_logs else 96.5
    recent_activity = today_events[:8] if today_events else today_logs[:8]

    mask_alerts_today = sum(1 for u in today_unknown if u.get("covering_type") == "Mask")
    covered_attendance_today = sum(1 for l in today_logs if l.get("covering_type") == "Mask")
    security_alerts_today = sum(1 for e in today_events if e.get("is_alert", 0) == 1) + sum(1 for u in today_unknown if u.get("is_alert", 0) == 1)

    offline_cameras = []
    for c in tenant_cams:
        if int(c.get("is_enabled", 1)) == 1:
            st = stream_manager.get_stream(c["id"])
            if not st or not getattr(st, "connected", False):
                offline_cameras.append({
                    "id": c["id"],
                    "name": c["name"],
                    "rtsp_url": c["rtsp_url"],
                    "error": getattr(st, "error_message", "Stream offline / disconnected") if st else "Offline"
                })



    return {

        "offline_cameras": offline_cameras,

        "total_employees": total_staff,

        "present_today": unique_present_today,

        "absent_today": max(0, total_staff - unique_present_today),

        "attendance_rate": rate,

        "total_logs_today": len(today_logs),

        "total_events_today": len(today_events),

        "unknown_today": len(today_unknown),

        "mask_alerts_today": mask_alerts_today,

        "hijab_count_today": 0,

        "covered_attendance_today": covered_attendance_today,

        "security_alerts_today": security_alerts_today,

        "active_cameras": active_cameras,

        "total_cameras": len(tenant_cams),

        "avg_confidence": avg_conf,

        "recent_events": recent_activity,

        "recent_unknowns": today_unknown[:6],

        "date": today_str,

        "cloud_sync": supabase_sync.get_status()

    }







if __name__ == "__main__":

    import uvicorn

    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=False)



# ====================================================================
# Super Admin Tenant Management Endpoints
# ====================================================================

@app.get("/api/super/companies")
def list_companies_endpoint(request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")
    return {"success": True, "companies": get_companies()}


@app.post("/api/super/companies")
def create_company_endpoint(data: dict, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    name = str(data.get("name", "")).strip()
    slug = str(data.get("slug", "")).strip().lower()
    max_cameras = int(data.get("max_cameras", 4))
    max_employees = int(data.get("max_employees", 100))
    contact_email = str(data.get("contact_email", "")).strip()
    contact_phone = str(data.get("contact_phone", "")).strip()
    plan = str(data.get("plan", "Enterprise Pro")).strip()
    admin_username = str(data.get("admin_username", "")).strip().lower()
    admin_password = str(data.get("admin_password", "")).strip()

    if not name or not slug:
        raise HTTPException(status_code=400, detail="Company name and slug code are required.")

    # 1. Pre-validate admin credentials before creating company
    admin_info = None
    if admin_username:
        if len(admin_username) < 3:
            raise HTTPException(status_code=400, detail="Admin username must be at least 3 characters.")
        if is_username_taken(admin_username):
            raise HTTPException(
                status_code=400,
                detail=f"Admin username '{admin_username}' is already in use. Please choose a different username (e.g. {slug}_admin)."
            )
        if not admin_password or len(admin_password) < 6:
            raise HTTPException(status_code=400, detail="Initial admin password must be at least 6 characters.")

    # 2. Create company tenant safely
    try:
        company = create_company(
            name=name,
            slug=slug,
            max_cameras=max_cameras,
            max_employees=max_employees,
            contact_email=contact_email,
            contact_phone=contact_phone,
            plan=plan
        )
    except ValueError as ve:
        raise HTTPException(status_code=400, detail=str(ve))
    except Exception as e:
        logger.error(f"Error creating company: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=f"Failed to create company: {str(e)}")

    # 3. Create company admin user and rollback company on failure
    if admin_username and admin_password:
        ok, msg = create_company_admin_user(
            company_id=company["id"],
            username=admin_username,
            password=admin_password,
            full_name=f"{name} Admin"
        )
        if not ok:
            delete_company(company["id"])
            raise HTTPException(status_code=400, detail=msg)
        admin_info = {"username": admin_username}

    return {
        "success": True,
        "company": company,
        "admin": admin_info,
        "message": f"Company '{name}' onboarded successfully."
    }


@app.put("/api/super/companies/{company_id}")
def update_company_endpoint(company_id: str, data: dict, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    updated = update_company(company_id, data)
    if not updated:
        raise HTTPException(status_code=404, detail="Company not found or update failed.")
    return {"success": True, "company": get_company_by_id(company_id)}


@app.delete("/api/super/companies/{company_id}")
def delete_company_endpoint(company_id: str, request: Request):
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    if company_id == "default-company":
        raise HTTPException(status_code=400, detail="Cannot delete default primary company.")

    deleted = delete_company(company_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Company not found.")
    return {"success": True, "message": "Company and its assigned records removed."}


# ====================================================================
# Public Subscriptions & Super Admin Approval Pipeline
# ====================================================================

@app.post("/api/public/subscriptions")
def submit_public_subscription_request(data: dict):
    """Public endpoint: Allows customers to request a SaaS subscription plan."""
    from backend.database import create_subscription_request

    company_name = str(data.get("company_name", "")).strip()
    contact_name = str(data.get("contact_name", "")).strip()
    email = str(data.get("email", "")).strip().lower()
    phone = str(data.get("phone", "")).strip()
    plan_id = str(data.get("plan_id", "pro")).strip().lower()

    if not company_name:
        raise HTTPException(status_code=400, detail="Company / Organization name is required.")
    if not contact_name:
        raise HTTPException(status_code=400, detail="Contact person name is required.")
    if not email or "@" not in email:
        raise HTTPException(status_code=400, detail="Valid business email is required.")
    if not phone:
        raise HTTPException(status_code=400, detail="Contact phone or WhatsApp number is required.")

    # Plan defaults
    plan_presets = {
        "starter": {"name": "Starter Plan", "cameras": 2, "employees": 50},
        "pro": {"name": "Business Pro Plan", "cameras": 4, "employees": 200},
        "enterprise": {"name": "Enterprise Unlimited", "cameras": 8, "employees": 500}
    }
    preset = plan_presets.get(plan_id, plan_presets["pro"])

    payload = {
        "company_name": company_name,
        "contact_name": contact_name,
        "email": email,
        "phone": phone,
        "plan_id": plan_id,
        "plan_name": data.get("plan_name") or preset["name"],
        "billing_cycle": data.get("billing_cycle", "monthly"),
        "max_employees": int(data.get("max_employees") or preset["employees"]),
        "max_cameras": int(data.get("max_cameras") or preset["cameras"]),
        "notes": str(data.get("notes", "")).strip()
    }

    req_id = create_subscription_request(payload)
    return {
        "success": True,
        "message": "Subscription request received! Our Super Admin team is reviewing your order.",
        "request_id": req_id
    }


@app.get("/api/super/subscriptions")
def list_subscription_requests_endpoint(request: Request, status: Optional[str] = None):
    """Super Admin: Lists all customer subscription requests."""
    from backend.database import get_subscription_requests
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")
    return {"success": True, "requests": get_subscription_requests(status_filter=status)}


@app.post("/api/super/subscriptions/{req_id}/approve")
def approve_subscription_endpoint(req_id: int, data: dict, request: Request):
    """Super Admin: Approves request, provisions isolated company tenant, and generates admin credentials."""
    import secrets
    from backend.database import (
        get_subscription_request_by_id,
        update_subscription_request_status,
        create_company
    )
    from backend.auth import create_company_admin_user, is_username_taken

    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    req = get_subscription_request_by_id(req_id)
    if not req:
        raise HTTPException(status_code=404, detail="Subscription request not found.")
    if req.get("status") == "approved":
        raise HTTPException(status_code=400, detail="This request has already been approved.")

    company_name = req["company_name"]
    slug = str(data.get("slug") or req.get("slug") or "comp").strip().lower()
    max_cameras = int(data.get("max_cameras") or req.get("max_cameras", 4))
    max_employees = int(data.get("max_employees") or req.get("max_employees", 100))
    plan_name = req.get("plan_name", "Business Pro Plan")

    # Admin credentials
    admin_username = str(data.get("admin_username") or f"{slug[:8]}_admin").strip().lower()
    admin_password = str(data.get("admin_password") or f"Pass#{secrets.randbelow(8999)+1000}").strip()

    if len(admin_username) < 3:
        raise HTTPException(status_code=400, detail="Admin username must be at least 3 characters.")
    if is_username_taken(admin_username):
        raise HTTPException(status_code=400, detail=f"Username '{admin_username}' is already taken. Please choose another.")
    if len(admin_password) < 6:
        raise HTTPException(status_code=400, detail="Admin password must be at least 6 characters.")

    # 1. Provision Company Tenant
    try:
        new_company = create_company(
            name=company_name,
            slug=slug,
            max_cameras=max_cameras,
            max_employees=max_employees,
            contact_email=req.get("email", ""),
            contact_phone=req.get("phone", ""),
            plan=plan_name
        )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Failed to create company tenant: {str(e)}")

    # 2. Provision Company Admin User
    cid = new_company["id"]
    u_ok, u_msg = create_company_admin_user(
        company_id=cid,
        username=admin_username,
        password=admin_password,
        full_name=f"{company_name} Administrator"
    )
    if not u_ok:
        raise HTTPException(status_code=400, detail=f"Company created but user creation failed: {u_msg}")

    # 3. Mark Subscription Request as Approved
    update_subscription_request_status(
        req_id=req_id,
        status="approved",
        company_id=cid,
        admin_username=admin_username
    )

    # 4. Automatically send credentials email to requester
    from backend.email_service import send_credentials_email
    origin = request.headers.get("origin") or str(request.base_url).rstrip("/")
    portal_url = origin.rstrip("/")
    requester_email = (req.get("email") or "").strip()
    email_sent, email_msg = send_credentials_email(
        to_email=requester_email,
        company_name=company_name,
        slug=slug,
        username=admin_username,
        password=admin_password,
        plan_name=plan_name,
        max_cameras=max_cameras,
        max_employees=max_employees,
        portal_url=portal_url,
    )

    return {
        "success": True,
        "message": f"Company '{company_name}' provisioned and admin user created!",
        "email_sent": email_sent,
        "email_message": email_msg,
        "recipient_email": requester_email,
        "company": new_company,
        "credentials": {
            "company_id": cid,
            "company_name": company_name,
            "username": admin_username,
            "password": admin_password,
            "plan": plan_name,
            "max_cameras": max_cameras,
            "max_employees": max_employees,
            "dashboard_url": portal_url
        }
    }


@app.get("/api/super/smtp")
def get_super_smtp_config(request: Request):
    """Super Admin: Returns current SMTP configuration (password masked)."""
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")
    from backend.email_service import get_smtp_config
    cfg = get_smtp_config()
    return {
        "success": True,
        "host": cfg["host"],
        "port": cfg["port"],
        "user": cfg["user"],
        "sender": cfg["sender"],
        "has_password": bool(cfg["password"]),
        "configured": cfg["configured"],
    }


@app.post("/api/super/smtp")
def save_super_smtp_config(data: dict, request: Request):
    """Super Admin: Saves SMTP email configuration in system settings."""
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    for key, field in [
        ("smtp_host", "host"),
        ("smtp_port", "port"),
        ("smtp_user", "user"),
        ("smtp_from", "sender"),
    ]:
        if field in data:
            update_setting(key, str(data.get(field, "")).strip(), company_id="default-company")

    if data.get("password"):
        update_setting("smtp_pass", str(data["password"]).strip(), company_id="default-company")

    return {"success": True, "message": "SMTP email settings saved successfully!"}


@app.post("/api/super/smtp/test")
def test_super_smtp_config(data: dict, request: Request):
    """Super Admin: Sends a test email to verify SMTP delivery."""
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    to_email = str(data.get("to_email", "")).strip()
    if not to_email or "@" not in to_email:
        raise HTTPException(status_code=400, detail="Please enter a valid recipient email for the test.")

    from backend.email_service import send_email
    ok, msg = send_email(
        to_email=to_email,
        subject="VisionAttend AI — SMTP Test Email",
        html_body="<div style='font-family:sans-serif;padding:20px;'><h3>SMTP Configured Successfully!</h3><p>Your VisionAttend AI server can now automatically email tenant credentials and password reset codes.</p></div>",
        text_body="SMTP Configured Successfully! Your VisionAttend AI server can now send emails.",
    )
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"success": True, "message": msg}


@app.post("/api/super/subscriptions/{req_id}/reject")
def reject_subscription_endpoint(req_id: int, request: Request):
    """Super Admin: Rejects a subscription request."""
    from backend.database import get_subscription_request_by_id, update_subscription_request_status
    session = _get_session_from_request(request)
    if not session or session.get("role") not in ["super_admin", "admin"]:
        raise HTTPException(status_code=403, detail="Super Admin privileges required.")

    req = get_subscription_request_by_id(req_id)
    if not req:
        raise HTTPException(status_code=404, detail="Subscription request not found.")

    update_subscription_request_status(req_id=req_id, status="rejected")
    return {"success": True, "message": "Subscription request marked as rejected."}
