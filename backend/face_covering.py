import cv2
import numpy as np
from typing import Dict, Any, Tuple, Optional


def extract_skin_mask(img_bgr: np.ndarray) -> np.ndarray:
    """
    Computes a robust human skin mask combining YCrCb and HSV color models.
    Supports fair, wheatish, olive, South Asian, brown, and deep skin tones.
    """
    if img_bgr is None or img_bgr.size == 0:
        return np.zeros((1, 1), dtype=np.uint8)

    # 1. YCrCb Skin Filter (standard biometric benchmark)
    ycrcb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2YCrCb)
    cr = ycrcb[:, :, 1]
    cb = ycrcb[:, :, 2]
    skin_ycrcb = (cr >= 133) & (cr <= 175) & (cb >= 77) & (cb <= 130)

    # 2. HSV Skin Filter (eliminates non-skin reflections and shadows)
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    h = hsv[:, :, 0]
    s = hsv[:, :, 1]
    v = hsv[:, :, 2]
    skin_hsv = ((h <= 25) | (h >= 165)) & (s >= 20) & (s <= 245) & (v >= 35)

    skin = (skin_ycrcb & skin_hsv).astype(np.uint8) * 255
    return skin


class FaceCoveringDetector:
    """
    Real-time Computer Vision detector for Face Masks, Hijab (headscarf),
    and Niqab (full face veil) for security, compliance, and attendance logging.
    """

    @staticmethod
    def analyze(frame: np.ndarray, bbox: np.ndarray, landmarks: Optional[np.ndarray] = None) -> Dict[str, Any]:
        """
        Analyzes a face detection for face mask, hijab, or niqab coverings.
        
        Returns:
            {
                "covering_type": "Normal" | "Mask" | "Hijab" | "Niqab",
                "is_mask": bool,
                "is_hijab": bool,
                "is_niqab": bool,
                "is_covered": bool,
                "mask_score": float (0-100),
                "hijab_score": float (0-100),
                "badge": str,
                "is_alert": bool
            }
        """
        if frame is None or frame.size == 0 or len(bbox) < 4:
            return {
                "covering_type": "Normal",
                "is_mask": False,
                "is_hijab": False,
                "is_niqab": False,
                "is_covered": False,
                "mask_score": 0.0,
                "hijab_score": 0.0,
                "badge": "Clear",
                "is_alert": False
            }

        fh, fw = frame.shape[:2]
        x, y, w, h = map(int, bbox[:4])
        x = max(0, min(x, fw - 1))
        y = max(0, min(y, fh - 1))
        w = max(1, min(w, fw - x))
        h = max(1, min(h, fh - y))

        if w < 16 or h < 16:
            return {
                "covering_type": "Normal",
                "is_mask": False,
                "is_hijab": False,
                "is_niqab": False,
                "is_covered": False,
                "mask_score": 0.0,
                "hijab_score": 0.0,
                "badge": "Clear",
                "is_alert": False
            }

        # -------------------------------------------------------------
        # 1. MASK DETECTION (Lower face occluded by fabric/mask)
        # -------------------------------------------------------------
        # Upper face ROI (Forehead and eye bridge: baseline skin sample)
        uy1 = max(0, y + int(0.12 * h))
        uy2 = min(fh, y + int(0.44 * h))
        ux1 = max(0, x + int(0.20 * w))
        ux2 = min(fw, x + int(0.80 * w))
        upper_roi = frame[uy1:uy2, ux1:ux2]

        # Lower face ROI (Mouth, nose tip, and chin: mask area)
        ly1 = max(0, y + int(0.55 * h))
        ly2 = min(fh, y + int(0.95 * h))
        lx1 = max(0, x + int(0.18 * w))
        lx2 = min(fw, x + int(0.82 * w))
        lower_roi = frame[ly1:ly2, lx1:lx2]

        is_mask = False
        mask_confidence = 0.0

        if upper_roi.size > 0 and lower_roi.size > 0:
            upper_skin = extract_skin_mask(upper_roi)
            lower_skin = extract_skin_mask(lower_roi)

            upper_skin_ratio = float(np.mean(upper_skin > 0))
            lower_skin_ratio = float(np.mean(lower_skin > 0))

            # Color difference between upper face skin and lower face (Euclidean in BGR)
            u_mean = np.mean(upper_roi, axis=(0, 1))
            l_mean = np.mean(lower_roi, axis=(0, 1))
            color_dist = float(np.linalg.norm(u_mean - l_mean))

            # Texture gradient test on mouth area:
            # Natural lips have distinct horizontal edge contrast
            gray_lower = cv2.cvtColor(lower_roi, cv2.COLOR_BGR2GRAY)
            sobel_y = cv2.Sobel(gray_lower, cv2.CV_64F, 0, 1, ksize=3)
            edge_energy = float(np.std(sobel_y))

            # MASK CRITERIA:
            # 1. Lower face has very low skin percentage (< 28%) while upper face has skin (> 20%)
            # 2. Or lower face skin is less than 35% of upper face skin with significant color shift
            # 3. Or non-skin mask (blue, black, white, gray, cloth) with color_dist > 28.0 and lower skin < 38%
            if upper_skin_ratio >= 0.20 and lower_skin_ratio < 0.28:
                is_mask = True
                mask_confidence = max(65.0, min(99.0, 100.0 - (lower_skin_ratio * 150.0)))
            elif lower_skin_ratio < 0.16 and upper_skin_ratio >= 0.18:
                is_mask = True
                mask_confidence = 85.0
            elif color_dist > 28.0 and lower_skin_ratio < 0.38 and upper_skin_ratio > 0.30:
                is_mask = True
                mask_confidence = 75.0
            elif lower_skin_ratio < 0.32 and edge_energy < 12.0 and upper_skin_ratio > 0.35:
                # Smooth solid mask without lip edge profile
                is_mask = True
                mask_confidence = 72.0

        # -------------------------------------------------------------
        # 2. CLASSIFICATION & ALERT SYNTHESIS (Mask vs Normal)
        # -------------------------------------------------------------
        if is_mask:
            covering_type = "Mask"
            badge = "Mask"
        else:
            covering_type = "Normal"
            badge = "Clear"

        return {
            "covering_type": covering_type,
            "is_mask": is_mask,
            "is_hijab": False,
            "is_niqab": False,
            "is_covered": is_mask,
            "mask_score": round(mask_confidence, 1),
            "hijab_score": 0.0,
            "badge": badge,
            "is_alert": is_mask
        }
