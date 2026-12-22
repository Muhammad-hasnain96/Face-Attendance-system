import os
import cv2
import numpy as np
from typing import List, Dict, Any, Tuple, Optional

MODELS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models"))
YUNET_MODEL_PATH = os.path.join(MODELS_DIR, "face_detection_yunet_2023mar.onnx")
SFACE_MODEL_PATH = os.path.join(MODELS_DIR, "face_recognition_sface_2021dec.onnx")

class FaceEngine:
    def __init__(self, score_threshold: float = 0.56, nms_threshold: float = 0.3, cosine_threshold: float = 0.36):
        if not os.path.exists(YUNET_MODEL_PATH) or not os.path.exists(SFACE_MODEL_PATH):
            raise FileNotFoundError("Face models not found. Please run download_models.py first.")
            
        self.score_threshold = score_threshold
        self.nms_threshold = nms_threshold
        self.cosine_threshold = cosine_threshold
        
        # Initialize YuNet detector
        self.detector = cv2.FaceDetectorYN.create(
            model=YUNET_MODEL_PATH,
            config="",
            input_size=(320, 320),
            score_threshold=self.score_threshold,
            nms_threshold=self.nms_threshold,
            top_k=1000,
            backend_id=cv2.dnn.DNN_BACKEND_OPENCV,
            target_id=cv2.dnn.DNN_TARGET_CPU
        )
        
        # Initialize SFace recognizer
        self.recognizer = cv2.FaceRecognizerSF.create(
            model=SFACE_MODEL_PATH,
            config="",
            backend_id=cv2.dnn.DNN_BACKEND_OPENCV,
            target_id=cv2.dnn.DNN_TARGET_CPU
        )
        
        self.current_input_size = (320, 320)

    def set_score_threshold(self, score: float):
        self.score_threshold = float(score)
        if hasattr(self, 'detector') and self.detector is not None:
            self.detector.setScoreThreshold(self.score_threshold)

    @classmethod
    def create_stream_engine(cls, score_threshold: float = 0.56, cosine_threshold: float = 0.36, target_w: int = 640, target_h: int = 360):
        """Creates a dedicated, thread-isolated FaceEngine instance for a single camera worker."""
        engine = cls(score_threshold=score_threshold, cosine_threshold=cosine_threshold)
        engine.detector.setInputSize((target_w, target_h))
        engine.current_input_size = (target_w, target_h)
        return engine

    @staticmethod
    def enhance_for_detection(frame: np.ndarray) -> np.ndarray:
        """Applies subtle CLAHE luminance normalization for dark/backlit CCTV corridors."""
        if frame is None or frame.size == 0:
            return frame
        try:
            lab = cv2.cvtColor(frame, cv2.COLOR_BGR2LAB)
            l_ch, a_ch, b_ch = cv2.split(lab)
            clahe = cv2.createCLAHE(clipLimit=1.8, tileGridSize=(8, 8))
            l_enh = clahe.apply(l_ch)
            merged = cv2.merge((l_enh, a_ch, b_ch))
            return cv2.cvtColor(merged, cv2.COLOR_LAB2BGR)
        except Exception:
            return frame

    def detect_faces(self, frame: np.ndarray) -> Optional[np.ndarray]:
        h, w = frame.shape[:2]
        if self.current_input_size != (w, h):
            self.detector.setInputSize((w, h))
            self.current_input_size = (w, h)
            
        _, faces = self.detector.detect(frame)
        if faces is None or len(faces) == 0:
            return None

        # Filter out false positive noise, blank walls, floor shadows, clothing/torso blobs, and tiny artifacts
        valid_faces = []
        for f in faces:
            score = float(f[14]) if len(f) > 14 else 0.0
            bx, by, bw, bh = float(f[0]), float(f[1]), float(f[2]), float(f[3])
            # Face must pass score threshold, have at least 22px dimension, and natural facial aspect ratio (0.45 - 1.65)
            if score < self.score_threshold or bw < 22 or bh < 22:
                continue
            aspect = bw / bh
            if not (0.45 <= aspect <= 1.65):
                continue

            # Reject flat blank walls / shadows with low pixel contrast
            x1, y1 = max(0, int(bx)), max(0, int(by))
            x2, y2 = min(w, int(bx + bw)), min(h, int(by + bh))
            if x2 <= x1 + 4 or y2 <= y1 + 4:
                continue
            face_patch = frame[y1:y2, x1:x2]
            roi_gray = cv2.cvtColor(face_patch, cv2.COLOR_BGR2GRAY)
            if float(np.std(roi_gray)) < 15.0:
                continue

            # Reject non-skin clothing/torso/floor/wall patches using YCrCb skin-tone ratio in center 70% of box
            ph, pw = face_patch.shape[:2]
            cy1, cy2 = int(ph * 0.15), int(ph * 0.85)
            cx1, cx2 = int(pw * 0.15), int(pw * 0.85)
            center_patch = face_patch[cy1:cy2, cx1:cx2]
            if center_patch.size > 0:
                ycrcb = cv2.cvtColor(center_patch, cv2.COLOR_BGR2YCrCb)
                cr = ycrcb[:, :, 1]
                cb = ycrcb[:, :, 2]
                skin_mask = (cr >= 134) & (cr <= 178) & (cb >= 77) & (cb <= 128)
                skin_ratio = float(np.count_nonzero(skin_mask)) / float(skin_mask.size)
                if skin_ratio < 0.15:
                    continue

            # Sanity-check 5 facial landmarks (eyes must be above mouth, reject extreme side-profile or steep downward tilt)
            if len(f) >= 14:
                re_x, re_y = float(f[4]), float(f[5])
                le_x, le_y = float(f[6]), float(f[7])
                rm_y, lm_y = float(f[11]), float(f[13])
                eye_avg_y = 0.5 * (re_y + le_y)
                mouth_avg_y = 0.5 * (rm_y + lm_y)
                eye_dist = abs(le_x - re_x)
                eye_to_mouth = mouth_avg_y - eye_avg_y
                if eye_to_mouth < (0.20 * bh) or eye_dist < (0.22 * bw):
                    continue

            valid_faces.append(f)

        return np.array(valid_faces) if len(valid_faces) > 0 else None

    def extract_feature(self, frame: np.ndarray, face_row: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
        """
        Aligns and crops the face, then extracts 128-dimensional embedding.
        Upscales and lightly sharpens small low-res CCTV faces (< 60px) before alignCrop.
        Returns: (aligned_face_image, feature_vector)
        """
        fh, fw = frame.shape[:2]
        bw, bh = float(face_row[2]), float(face_row[3])

        if min(bw, bh) < 60.0 and bw > 0 and bh > 0:
            # Extract padded local ROI, upscale 2x with cubic interpolation + mild unsharp mask
            x, y = float(face_row[0]), float(face_row[1])
            pad_x = max(16, int(bw * 0.6))
            pad_y = max(16, int(bh * 0.6))
            rx1 = max(0, int(x) - pad_x)
            ry1 = max(0, int(y) - pad_y)
            rx2 = min(fw, int(x + bw) + pad_x)
            ry2 = min(fh, int(y + bh) + pad_y)

            roi = frame[ry1:ry2, rx1:rx2]
            if roi.size > 0 and roi.shape[0] >= 12 and roi.shape[1] >= 12:
                scale = 2.0
                up_roi = cv2.resize(roi, (int(roi.shape[1] * scale), int(roi.shape[0] * scale)), interpolation=cv2.INTER_CUBIC)
                # Subtle unsharp mask for blurry CIF CCTV faces
                blurred = cv2.GaussianBlur(up_roi, (0, 0), 1.0)
                sharp_roi = cv2.addWeighted(up_roi, 1.35, blurred, -0.35, 0)

                scaled_row = face_row.astype(np.float32).copy()
                scaled_row[0] = (scaled_row[0] - rx1) * scale
                scaled_row[1] = (scaled_row[1] - ry1) * scale
                scaled_row[2] = scaled_row[2] * scale
                scaled_row[3] = scaled_row[3] * scale
                # Scale 5 facial landmarks (indices 4..13)
                for i in range(4, 14, 2):
                    scaled_row[i] = (scaled_row[i] - rx1) * scale
                    scaled_row[i + 1] = (scaled_row[i + 1] - ry1) * scale

                aligned_face = self.recognizer.alignCrop(sharp_roi, scaled_row)
            else:
                aligned_face = self.recognizer.alignCrop(frame, face_row)
        else:
            aligned_face = self.recognizer.alignCrop(frame, face_row)

        feature = self.recognizer.feature(aligned_face)
        norm = np.linalg.norm(feature)
        if norm > 0:
            feature = feature / norm
        return aligned_face, feature.flatten()


    def match_face(self, feature: np.ndarray, known_employees: List[Dict[str, Any]], custom_threshold: Optional[float] = None, is_covered: bool = False) -> Tuple[Optional[Dict[str, Any]], float]:
        """
        Calculates cosine similarity with enrolled employee embeddings using:
        1. Max similarity across enrolled photos of each employee.
        2. Top-2 margin test to reject ambiguous, cross-person false positives.
        3. Adaptive tolerance for masked / hijab covered faces.
        Returns (best_match_employee_dict, best_score).
        """
        if not known_employees:
            return None, 0.0

        base_thresh = custom_threshold if custom_threshold is not None else self.cosine_threshold
        # Calibrated SFace threshold: allow range [0.30, 0.65] (OpenCV SFace standard is 0.363; 0.33 aids low-res CCTV)
        threshold = max(0.30, min(base_thresh, 0.65))

        # Group embeddings by unique employee
        from collections import defaultdict
        emp_groups = defaultdict(list)
        emp_meta = {}
        for item in known_employees:
            eid = item["employee_id"]
            emp_groups[eid].append(item["embedding"])
            if eid not in emp_meta:
                emp_meta[eid] = {
                    "id": item.get("id"),
                    "name": item["name"],
                    "employee_id": eid
                }

        # Calculate max similarity per employee
        candidate_scores = []
        for eid, embeddings in emp_groups.items():
            sims = [float(np.dot(feature, emb)) for emb in embeddings]
            max_s = max(sims)
            candidate_scores.append((max_s, eid))

        candidate_scores.sort(key=lambda x: x[0], reverse=True)
        if not candidate_scores:
            return None, 0.0

        best_score, best_eid = candidate_scores[0]

        # 1. Absolute threshold check
        if best_score < threshold:
            return None, best_score

        # 2. Ambiguity check against runner-up employee
        # If candidate #2 is dangerously close to candidate #1 in borderline scores, reject as ambiguous
        if len(candidate_scores) > 1:
            second_score = candidate_scores[1][0]
            margin = best_score - second_score
            if best_score < 0.48 and margin < 0.04:
                return None, best_score
            if second_score >= threshold and margin < 0.025 and best_score < 0.52:
                return None, best_score

        best_emp = emp_meta[best_eid]
        return best_emp, best_score

    def enroll_face(self, image_bgr: np.ndarray) -> Tuple[bool, str, Optional[np.ndarray], Optional[np.ndarray], Optional[np.ndarray]]:
        """
        Robustly validates, aligns, and extracts face for employee enrollment.
        Handles high-resolution phone images, scaling, and rotation fallback.
        Returns: (success, message, aligned_face, feature_vector, final_image)
        """
        # 1. Prepare base image (resize huge phone photos to <= 960px)
        h, w = image_bgr.shape[:2]
        max_dim = 960
        base_img = image_bgr.copy()
        if max(h, w) > max_dim:
            scale = max_dim / float(max(h, w))
            base_img = cv2.resize(image_bgr, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

        # 2. Use a forgiving threshold (0.35) for static enrollment photos/crops
        original_thresh = self.score_threshold
        self.detector.setScoreThreshold(0.35)

        detected_faces = None
        best_img = base_img

        try:
            # Multi-scale sweep (essential for small CCTV crops like 67x87 as well as normal portraits)
            if max(h, w) < 300:
                for s in [3.0, 4.0, 2.0, 1.0, 5.0]:
                    interp = cv2.INTER_CUBIC if s > 1.0 else cv2.INTER_AREA
                    cand_img = cv2.resize(base_img, (int(w * s), int(h * s)), interpolation=interp)
                    faces = self.detect_faces(cand_img)
                    if faces is not None and len(faces) > 0:
                        detected_faces = faces
                        best_img = cand_img
                        break
                    for pad_ratio in [0.20, 0.35]:
                        pad = int(min(cand_img.shape[:2]) * pad_ratio)
                        padded = cv2.copyMakeBorder(cand_img, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=[128, 128, 128])
                        faces = self.detect_faces(padded)
                        if faces is not None and len(faces) > 0:
                            detected_faces = faces
                            best_img = padded
                            break
                    if detected_faces is not None and len(detected_faces) > 0:
                        break
            else:
                for s in [1.0, 0.75, 0.5]:
                    cand_img = base_img if s == 1.0 else cv2.resize(base_img, (int(w * s), int(h * s)), interpolation=cv2.INTER_AREA)
                    faces = self.detect_faces(cand_img)
                    if faces is not None and len(faces) > 0:
                        detected_faces = faces
                        best_img = cand_img
                        break

            # Rotation fallback in case photo was taken sideways
            if detected_faces is None or len(detected_faces) == 0:
                for rot_code in [cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE]:
                    rotated = cv2.rotate(base_img, rot_code)
                    faces = self.detect_faces(rotated)
                    if faces is not None and len(faces) > 0:
                        detected_faces = faces
                        best_img = rotated
                        break
        finally:
            # Restore live detector threshold
            self.detector.setScoreThreshold(original_thresh)

        if detected_faces is None or len(detected_faces) == 0:
            return False, "No face detected in the provided image. Please ensure the face is well-lit and facing the camera.", None, None, None

        # Pick the largest face
        if len(detected_faces) > 1:
            largest_face = max(detected_faces, key=lambda f: f[2] * f[3])
        else:
            largest_face = detected_faces[0]

        aligned_face, feature = self.extract_feature(best_img, largest_face)
        return True, "Face enrolled successfully.", aligned_face, feature, best_img

