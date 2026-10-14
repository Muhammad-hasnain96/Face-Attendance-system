import cv2
import time
import os
import threading
import base64
import numpy as np
from typing import Dict, Optional, List
from .face_engine import FaceEngine
from .tracker import FaceTracker
from .face_covering import FaceCoveringDetector
from .database import (
    get_employee_embeddings,
    is_in_cooldown,
    log_attendance,
    log_unknown_face,
    has_attendance_today,
    is_in_event_cooldown,
    log_detection_event,
    get_setting,
    SNAPSHOTS_DIR,
    UNKNOWN_DIR
)


def crop_to_base64(crop: np.ndarray) -> str:
    try:
        if crop is not None and crop.size > 0:
            ret, buf = cv2.imencode('.jpg', crop, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
            if ret:
                return "data:image/jpeg;base64," + base64.b64encode(buf).decode('utf-8')
    except Exception:
        pass
    return ""


class EmployeeEmbeddingCache:
    _lock = threading.Lock()
    _embeddings: List[Dict] = []
    _last_loaded: float = 0.0
    _ttl: float = 3.0  # Reload at most every 3 seconds

    @classmethod
    def get_embeddings(cls, force: bool = False) -> List[Dict]:
        now = time.time()
        with cls._lock:
            if force or (now - cls._last_loaded > cls._ttl) or not cls._embeddings:
                try:
                    cls._embeddings = get_employee_embeddings()
                    cls._last_loaded = now
                except Exception:
                    pass
            return cls._embeddings

    @classmethod
    def invalidate(cls):
        with cls._lock:
            cls._last_loaded = 0.0


class SettingsCache:
    _lock = threading.Lock()
    _settings: Dict[str, str] = {}
    _last_loaded: float = 0.0
    _ttl: float = 3.0

    @classmethod
    def get(cls, key: str, default: str = "") -> str:
        now = time.time()
        with cls._lock:
            if (now - cls._last_loaded > cls._ttl) or not cls._settings:
                try:
                    cls._settings = {
                        "cosine_threshold": get_setting("cosine_threshold", "0.36"),
                        "detector_score_threshold": get_setting("detector_score_threshold", "0.58"),
                        "cooldown_minutes": get_setting("cooldown_minutes", "30"),
                        "attendance_mode": get_setting("attendance_mode", "daily_once"),
                        "event_cooldown_minutes": get_setting("event_cooldown_minutes", "3")
                    }
                    cls._last_loaded = now
                except Exception:
                    pass
            return cls._settings.get(key, default)

    @classmethod
    def invalidate(cls):
        with cls._lock:
            cls._last_loaded = 0.0


class CameraStream:
    def __init__(self, cam_id: str, name: str, source: str, frame_skip: int = 2, target_w: int = 640, target_h: int = 360, face_engine: Optional[FaceEngine] = None):
        self.cam_id = cam_id
        self.name = name
        self.source = source
        self.frame_skip = max(1, frame_skip)
        self.target_w = target_w
        self.target_h = target_h
        
        # Dedicated thread-isolated FaceEngine per stream to prevent multi-threading DNN corruption
        det_score = float(SettingsCache.get("detector_score_threshold", "0.58"))
        cos_score = float(SettingsCache.get("cosine_threshold", "0.38"))
        self.face_engine = FaceEngine.create_stream_engine(
            score_threshold=det_score,
            cosine_threshold=cos_score,
            target_w=self.target_w,
            target_h=self.target_h
        )


        self.running = False
        self.connected = False
        self.error_message = ""
        self.fps = 0.0

        # Frame buffers
        self.latest_raw_frame: Optional[np.ndarray] = None
        self.latest_annotated_frame: Optional[np.ndarray] = None
        self.latest_jpeg: Optional[bytes] = None
        self.lock = threading.Lock()

        # Threads
        self.capture_thread: Optional[threading.Thread] = None
        self.process_thread: Optional[threading.Thread] = None

        # Tracking & cache
        self.tracker = FaceTracker(max_missed_frames=12, iou_threshold=0.25)
        self.frame_counter = 0

    def start(self):
        if self.running:
            return
        self.running = True
        self.capture_thread = threading.Thread(target=self._capture_worker, daemon=True)
        self.process_thread = threading.Thread(target=self._process_worker, daemon=True)
        self.capture_thread.start()
        self.process_thread.start()

    def stop(self):
        self.running = False
        if self.capture_thread and self.capture_thread.is_alive():
            self.capture_thread.join(timeout=1.0)
        if self.process_thread and self.process_thread.is_alive():
            self.process_thread.join(timeout=1.0)
        self.connected = False

    def _get_capture_source(self):
        # Check if source is integer (e.g. "0" for webcam)
        src = self.source.strip()
        if src.isdigit():
            return int(src)
        return src

    def _capture_worker(self):
        """Continuously reads frames from RTSP / webcam without buffer lag."""
        while self.running:
            src = self._get_capture_source()
            # Set low buffer size via OpenCV backend flags
            if isinstance(src, str) and src.startswith("rtsp://"):
                # Use TCP transport for RTSP to prevent packet drop artifacts
                os.environ["OPENCV_FFMPEG_CAPTURE_OPTIONS"] = "rtsp_transport;tcp"
            
            cap = None
            try:
                cap = cv2.VideoCapture(src)
                if cap is not None:
                    cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
            except Exception as e:
                self.connected = False
                self.error_message = f"Cannot open camera: {e}"
                time.sleep(3.0)
                continue

            if cap is None or not cap.isOpened():
                self.connected = False
                self.error_message = f"Camera offline / unreachable: {self.source}"
                if cap is not None:
                    try:
                        cap.release()
                    except Exception:
                        pass
                time.sleep(3.0)  # Wait before retrying
                continue

            self.connected = True
            self.error_message = ""
            
            while self.running and cap.isOpened():
                try:
                    ret, frame = cap.read()
                except Exception:
                    ret, frame = False, None

                if not ret or frame is None:
                    self.connected = False
                    self.error_message = "Stream interrupted or disconnected"
                    break

                with self.lock:
                    self.latest_raw_frame = frame
                # Yield tiny slice to prevent CPU spinning on fast local cams
                time.sleep(0.005)

            try:
                cap.release()
            except Exception:
                pass
            if self.running:
                time.sleep(2.0)  # Wait before reconnecting

    def _process_worker(self):
        """Runs YuNet detection, FaceTracker, and SFace recognition on newest frames."""
        last_time = time.time()
        frame_count_fps = 0

        while self.running:
            raw_frame = None
            with self.lock:
                if self.latest_raw_frame is not None:
                    raw_frame = self.latest_raw_frame.copy()

            if raw_frame is None or not self.connected:
                # Generate a standby placeholder frame
                placeholder = np.zeros((self.target_h, self.target_w, 3), dtype=np.uint8)
                msg = self.error_message if self.error_message else "Connecting to Camera..."
                cv2.putText(placeholder, self.name, (20, 40), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (255, 255, 255), 2)
                cv2.putText(placeholder, msg, (20, self.target_h // 2), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (0, 165, 255), 2)
                _, jpeg = cv2.imencode(".jpg", placeholder, [int(cv2.IMWRITE_JPEG_QUALITY), 65])
                with self.lock:
                    self.latest_jpeg = jpeg.tobytes()
                    self.latest_annotated_frame = placeholder
                time.sleep(0.2)
                continue

            # Standard CCTV 16:9 Widescreen display (matching DVR monitor)
            orig_h, orig_w = raw_frame.shape[:2]
            # Handle Dahua / Hikvision 1080N (960x1080) anamorphic mode:
            # 1080N DVRs compress horizontal pixels to 960. The DVR hardware displays it as 16:9 widescreen!
            if orig_w == 960 and orig_h == 1080:
                cur_target_w = 960
                cur_target_h = 540
            else:
                # 16:9 widescreen CCTV format matching DVR monitor
                cur_target_w = max(640, self.target_w)
                cur_target_h = int(cur_target_w * 9.0 / 16.0)

            cur_target_h = cur_target_h - (cur_target_h % 2)
            cur_target_w = cur_target_w - (cur_target_w % 2)

            resized_frame = cv2.resize(raw_frame, (cur_target_w, cur_target_h), interpolation=cv2.INTER_LINEAR)

            self.frame_counter += 1
            annotated_frame = resized_frame.copy()

            if self.face_engine is not None:
                is_detection_frame = (self.frame_counter % self.frame_skip == 0)
                detected_faces = None
                if is_detection_frame:
                    detected_faces = self.face_engine.detect_faces(resized_frame)

                tracks = self.tracker.update(detected_faces, is_detection_frame=is_detection_frame)
                known_employees = EmployeeEmbeddingCache.get_embeddings()
                
                # Fetch threshold and cooldown settings from memory cache
                try:
                    cos_thresh = float(SettingsCache.get("cosine_threshold", "0.38"))
                    cooldown_mins = int(SettingsCache.get("cooldown_minutes", "30"))
                    att_mode = SettingsCache.get("attendance_mode", "daily_once")
                    event_cooldown_mins = int(SettingsCache.get("event_cooldown_minutes", "3"))
                except (ValueError, TypeError):
                    cos_thresh = 0.38
                    cooldown_mins = 30
                    att_mode = "daily_once"
                    event_cooldown_mins = 3

                # Process tracks
                for track in tracks:
                    x, y, w, h = map(int, track.bbox)
                    x = max(0, min(x, cur_target_w - 1))
                    y = max(0, min(y, cur_target_h - 1))
                    w = max(1, min(w, cur_target_w - x))
                    h = max(1, min(h, cur_target_h - y))

                    # 1. Real-time Face Covering Analysis (Mask / Hijab / Niqab)
                    if is_detection_frame:
                        cov_res = FaceCoveringDetector.analyze(resized_frame, track.bbox)
                        track.update_covering(cov_res)

                    # Process biometric recognition if on detection frame and face meets min size (14px)
                    min_face_dim = min(w, h)
                    if is_detection_frame and not track.is_recognized and known_employees and min_face_dim >= 14:
                        try:
                            # Align & extract 128-d feature
                            aligned_face, feature = self.face_engine.extract_feature(resized_frame, track.face_data)
                            match_emp, score = self.face_engine.match_face(feature, known_employees, cos_thresh, is_covered=track.is_covered)

                            # Multi-frame consensus verification
                            is_confirmed = track.add_recognition_observation(match_emp, score, cos_threshold=cos_thresh)

                            if is_confirmed and not track.logged_attendance:
                                today_str = time.strftime("%Y-%m-%d")
                                if att_mode == "daily_once":
                                    should_log_att = not has_attendance_today(track.employee_id, today_str)
                                else:
                                    should_log_att = not is_in_cooldown(track.employee_id, cooldown_mins)

                                snap_name = f"att_{track.employee_id}_{int(time.time())}.jpg"
                                snap_path = os.path.join(SNAPSHOTS_DIR, snap_name)
                                pad_x = int(w * 0.30)
                                pad_y = int(h * 0.30)
                                sx1 = max(0, x - pad_x)
                                sy1 = max(0, y - pad_y)
                                sx2 = min(cur_target_w, x + w + pad_x)
                                sy2 = min(cur_target_h, y + h + pad_y)
                                face_crop = resized_frame[sy1:sy2, sx1:sx2]
                                snap_b64 = ""
                                if face_crop.size > 0:
                                    cv2.imwrite(snap_path, face_crop)
                                    snap_b64 = crop_to_base64(face_crop)

                                if should_log_att:
                                    # FIRST DETECTION TODAY / NEW INTERVAL: Save to official ATTENDANCE LOG!
                                    log_attendance(
                                        employee_id=track.employee_id,
                                        employee_name=track.recognized_name,
                                        camera_id=self.cam_id,
                                        camera_name=self.name,
                                        confidence=track.confidence,
                                        snapshot_path=snap_name,
                                        snapshot_image=snap_b64,
                                        covering_type=track.covering_type
                                    )
                                    ev_type = "First Check-In (Attendance Marked)"
                                    if track.covering_type != "Normal":
                                        ev_type += f" [{track.covering_type}]"

                                    log_detection_event(
                                        employee_id=track.employee_id,
                                        employee_name=track.recognized_name,
                                        camera_id=self.cam_id,
                                        camera_name=self.name,
                                        confidence=track.confidence,
                                        snapshot_path=snap_name,
                                        event_type=ev_type,
                                        snapshot_image=snap_b64,
                                        covering_type=track.covering_type,
                                        is_alert=0
                                    )
                                else:
                                    # REAPPEARED IN FRONT OF CAMERA LATER: Save in Surveillance "detection_events" section
                                    if not is_in_event_cooldown(track.employee_id, event_cooldown_mins):
                                        ev_type = "Re-detection / Passage"
                                        if track.covering_type != "Normal":
                                            ev_type += f" [{track.covering_type}]"

                                        log_detection_event(
                                            employee_id=track.employee_id,
                                            employee_name=track.recognized_name,
                                            camera_id=self.cam_id,
                                            camera_name=self.name,
                                            confidence=track.confidence,
                                            snapshot_path=snap_name,
                                            event_type=ev_type,
                                            snapshot_image=snap_b64,
                                            covering_type=track.covering_type,
                                            is_alert=0
                                        )
                                track.logged_attendance = True
                        except Exception:
                            pass

                    # Capture & store unknown face snapshot once per track (confirmed across 8+ frames, dim >= 18px)
                    if not track.is_recognized and not track.logged_unknown and track.frames_seen >= 8 and min_face_dim >= 18:
                        try:
                            u_snap_name = f"unknown_{self.cam_id}_{int(time.time() * 1000)}.jpg"
                            u_snap_path = os.path.join(UNKNOWN_DIR, u_snap_name)
                            pad_x = int(w * 0.30)
                            pad_y = int(h * 0.30)
                            sx1 = max(0, x - pad_x)
                            sy1 = max(0, y - pad_y)
                            sx2 = min(cur_target_w, x + w + pad_x)
                            sy2 = min(cur_target_h, y + h + pad_y)
                            u_crop = resized_frame[sy1:sy2, sx1:sx2]
                            u_b64 = ""
                            if u_crop.size > 0:
                                cv2.imwrite(u_snap_path, u_crop)
                                u_b64 = crop_to_base64(u_crop)

                                is_alert_flag = 1 if track.covering_type == "Mask" else 0
                                log_unknown_face(
                                    camera_id=self.cam_id,
                                    camera_name=self.name,
                                    snapshot_path=u_snap_name,
                                    confidence=track.confidence,
                                    snapshot_image=u_b64,
                                    covering_type=track.covering_type,
                                    is_alert=is_alert_flag
                                )

                                # If unknown person is wearing a face mask, generate a SECURITY ALERT!
                                if track.covering_type == "Mask":
                                    alert_title = "SECURITY ALERT: Unknown Visitor (Mask Detected)"
                                    log_detection_event(
                                        employee_id="UNKNOWN",
                                        employee_name="Unknown (Mask)",
                                        camera_id=self.cam_id,
                                        camera_name=self.name,
                                        confidence=0.0,
                                        snapshot_path=u_snap_name,
                                        event_type=alert_title,
                                        snapshot_image=u_b64,
                                        covering_type="Mask",
                                        is_alert=1
                                    )
                            track.logged_unknown = True
                        except Exception:
                            pass

                    # Visual bounding boxes & status pills
                    if track.is_recognized:
                        if track.covering_type == "Mask":
                            color = (255, 180, 0)  # Cyan/Teal for Mask Verified
                            label = f"{track.recognized_name} ({track.confidence}%) [MASK]"
                        else:
                            color = (0, 230, 64)  # Confirmed: Emerald Green
                            label = f"{track.recognized_name} ({track.confidence}%)"
                    elif getattr(track, 'candidate_votes', None) and len(track.candidate_votes) > 0:
                        color = (0, 215, 255)  # Confirming: Amber/Gold
                        cov_suffix = " [MASK]" if track.covering_type == "Mask" else ""
                        label = f"Verifying {track.recognized_name}...{cov_suffix}"
                    else:
                        # Unknown visitor
                        if track.covering_type == "Mask":
                            color = (0, 0, 255)  # Crimson Red Alert for Mask
                            label = "[ALERT: UNKNOWN MASK]"
                        else:
                            color = (0, 140, 255)  # Tracking / Unidentified: Orange
                            label = f"Unknown ({track.confidence}%)" if track.confidence > 0 else "Unknown"

                    cv2.rectangle(annotated_frame, (x, y), (x + w, y + h), color, 2)
                    (lw, lh), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.45, 1)
                    bg_y1 = max(0, y - lh - 8)
                    cv2.rectangle(annotated_frame, (x, bg_y1), (x + lw + 8, y), color, -1)
                    text_color = (255, 255, 255) if color == (0, 0, 255) else (0, 0, 0)
                    cv2.putText(annotated_frame, label, (x + 4, y - 4), cv2.FONT_HERSHEY_SIMPLEX, 0.45, text_color, 1, cv2.LINE_AA)

            # Draw camera overlay details
            frame_count_fps += 1
            now = time.time()
            if now - last_time >= 1.0:
                self.fps = round(frame_count_fps / (now - last_time), 1)
                frame_count_fps = 0
                last_time = now

            cv2.putText(annotated_frame, f"{self.name} | {self.fps} FPS", (10, 25), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (0, 255, 0), 2, cv2.LINE_AA)
            cv2.putText(annotated_frame, time.strftime("%Y-%m-%d %H:%M:%S"), (10, cur_target_h - 12), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (220, 220, 220), 1, cv2.LINE_AA)

            # Encode JPEG for web streaming
            ret, jpeg = cv2.imencode(".jpg", annotated_frame, [int(cv2.IMWRITE_JPEG_QUALITY), 70])
            if ret:
                with self.lock:
                    self.latest_jpeg = jpeg.tobytes()
                    self.latest_annotated_frame = annotated_frame

            time.sleep(0.01)

    def get_jpeg_frame(self) -> Optional[bytes]:
        with self.lock:
            return self.latest_jpeg

class StreamManager:
    def __init__(self, face_engine: FaceEngine):
        self.face_engine = face_engine
        self.streams: Dict[str, CameraStream] = {}

    def init_streams(self, camera_configs: List[Dict]):
        self.stop_all()
        self.streams.clear()

        for cfg in camera_configs:
            cam_id = cfg["id"]
            if cfg.get("is_enabled", 1) == 1:
                stream = CameraStream(
                    cam_id=cam_id,
                    name=cfg["name"],
                    source=cfg["rtsp_url"],
                    frame_skip=cfg.get("frame_skip", 2),
                    target_w=cfg.get("target_width", 640),
                    target_h=cfg.get("target_height", 360),
                    face_engine=self.face_engine
                )
                stream.start()
                self.streams[cam_id] = stream

    def update_single_stream(self, cfg: Dict):
        cam_id = cfg["id"]
        if cam_id in self.streams:
            self.streams[cam_id].stop()
            del self.streams[cam_id]

        if cfg.get("is_enabled", 1) == 1:
            stream = CameraStream(
                cam_id=cam_id,
                name=cfg["name"],
                source=cfg["rtsp_url"],
                frame_skip=cfg.get("frame_skip", 2),
                target_w=cfg.get("target_width", 640),
                target_h=cfg.get("target_height", 360),
                face_engine=self.face_engine
            )
            stream.start()
            self.streams[cam_id] = stream

    def get_stream(self, cam_id: str) -> Optional[CameraStream]:
        return self.streams.get(cam_id)

    def stop_all(self):
        for stream in self.streams.values():
            stream.stop()
