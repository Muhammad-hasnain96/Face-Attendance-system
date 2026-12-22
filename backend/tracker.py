import time
import numpy as np
from typing import Dict, List, Optional, Tuple, Any

class TrackedFace:
    def __init__(self, track_id: int, bbox: np.ndarray, face_data: np.ndarray):
        self.track_id = track_id
        self.bbox = bbox  # [x, y, w, h]
        self.face_data = face_data  # 15-d YuNet output
        self.last_seen = time.time()
        self.consecutive_misses = 0
        
        # Recognition state
        self.recognized_name = "Unknown"
        self.employee_id = ""
        self.confidence = 0.0
        self.is_recognized = False
        self.logged_attendance = False
        self.logged_unknown = False
        self.frames_seen = 1
        self.best_score = float(face_data[14]) if len(face_data) > 14 else 0.0

        # Multi-frame consensus accumulator:
        self.candidate_votes: Dict[str, int] = {}
        self.candidate_info: Dict[str, Dict] = {}
        self.consecutive_unknowns = 0

        # Face covering state (Mask / Hijab / Niqab)
        self.covering_type = "Normal"
        self.is_covered = False
        self.is_mask = False
        self.is_hijab = False
        self.is_niqab = False
        self.badge_text = "Clear"
        self.covering_votes: Dict[str, int] = {"Normal": 0, "Mask": 0, "Hijab": 0, "Niqab": 0}

    def update(self, bbox: np.ndarray, face_data: np.ndarray):
        self.bbox = bbox
        self.face_data = face_data
        self.last_seen = time.time()
        self.consecutive_misses = 0
        self.frames_seen += 1
        score = float(face_data[14]) if len(face_data) > 14 else 0.0
        if score > self.best_score:
            self.best_score = score

    def update_covering(self, cov: Dict[str, Any]):
        """Accumulates covering classifications across frames for stability."""
        ctype = cov.get("covering_type", "Normal")
        self.covering_votes[ctype] = self.covering_votes.get(ctype, 0) + 1
        # Dominant covering across recent observations
        dominant = max(self.covering_votes.items(), key=lambda x: x[1])[0]
        self.covering_type = dominant
        self.is_mask = dominant == "Mask"
        self.is_hijab = False
        self.is_niqab = False
        self.is_covered = self.is_mask
        self.badge_text = "Mask" if self.is_mask else "Clear"

    def add_recognition_observation(self, match_emp: Optional[Dict], score: float, cos_threshold: float = 0.36) -> bool:
        """
        Accumulates recognition observations across video frames.
        Returns True when an employee's identity is confirmed.
        """
        if self.is_recognized:
            return True

        if match_emp is None:
            self.consecutive_unknowns += 1
            if self.consecutive_unknowns >= 6:
                self.candidate_votes.clear()
                self.candidate_info.clear()
            return False

        self.consecutive_unknowns = 0
        emp_id = match_emp["employee_id"]
        self.candidate_votes[emp_id] = self.candidate_votes.get(emp_id, 0) + 1
        if emp_id not in self.candidate_info:
            self.candidate_info[emp_id] = {"name": match_emp["name"], "scores": []}
        self.candidate_info[emp_id]["scores"].append(score)

        votes = self.candidate_votes[emp_id]
        scores = self.candidate_info[emp_id]["scores"]
        max_score = max(scores)

        # Map SFace cosine score (0.30 - 0.60) to human-readable UI confidence (60% - 99%)
        conf_pct = round(min(99.0, max(60.0, ((max_score - 0.25) / 0.35) * 35.0 + 64.0)), 1)

        avg_score = sum(scores) / len(scores)

        # Dynamic confirmation rule (strict against borderline/side-profile false positives):
        # 1. Immediate confirmation only for strong clear match (>= cos_threshold + 0.12)
        # 2. 2 consistent frames for solid match (>= cos_threshold + 0.05)
        # 3. 3 consistent frames with solid average (>= cos_threshold + 0.02) for borderline scores
        if (
            max_score >= (cos_threshold + 0.12)
            or (votes >= 2 and max_score >= (cos_threshold + 0.05))
            or (votes >= 3 and avg_score >= (cos_threshold + 0.02))
        ):
            self.recognized_name = match_emp["name"]
            self.employee_id = emp_id
            self.confidence = conf_pct
            self.is_recognized = True
            return True

        # Tentative display on frame 1
        self.recognized_name = match_emp["name"]
        self.employee_id = emp_id
        tentative_pct = round(min(95.0, max(55.0, ((score - 0.25) / 0.35) * 35.0 + 60.0)), 1)
        self.confidence = tentative_pct
        return False

def calculate_iou(box1: np.ndarray, box2: np.ndarray) -> float:
    # box: [x, y, w, h]
    x1, y1, w1, h1 = box1[0], box1[1], box1[2], box1[3]
    x2, y2, w2, h2 = box2[0], box2[1], box2[2], box2[3]
    
    xA = max(x1, x2)
    yA = max(y1, y2)
    xB = min(x1 + w1, x2 + w2)
    yB = min(y1 + h1, y2 + h2)
    
    inter_area = max(0, xB - xA) * max(0, yB - yA)
    if inter_area == 0:
        return 0.0
        
    box1_area = w1 * h1
    box2_area = w2 * h2
    iou = inter_area / float(box1_area + box2_area - inter_area)
    return iou

def calculate_box_similarity(box1: np.ndarray, box2: np.ndarray) -> float:
    iou = calculate_iou(box1, box2)
    if iou >= 0.20:
        return iou
    # Centroid distance fallback for small distant corridor faces
    cx1, cy1 = box1[0] + box1[2] / 2.0, box1[1] + box1[3] / 2.0
    cx2, cy2 = box2[0] + box2[2] / 2.0, box2[1] + box2[3] / 2.0
    dist = ((cx1 - cx2) ** 2 + (cy1 - cy2) ** 2) ** 0.5
    ref_dim = max(box1[2], box1[3], box2[2], box2[3], 15.0)
    max_dist = max(40.0, 2.2 * ref_dim)
    if dist < max_dist:
        return 0.20 + 0.70 * (1.0 - (dist / max_dist))
    return 0.0

class FaceTracker:
    def __init__(self, max_missed_frames: int = 15, iou_threshold: float = 0.20):
        self.tracks: Dict[int, TrackedFace] = {}
        self.next_track_id = 1
        self.max_missed_frames = max_missed_frames
        self.iou_threshold = iou_threshold

    def update(self, detected_faces: Optional[np.ndarray], is_detection_frame: bool = True) -> List[TrackedFace]:
        if not is_detection_frame:
            # Detection was skipped on this frame to save CPU: preserve active tracks smoothly
            return list(self.tracks.values())

        if detected_faces is None or len(detected_faces) == 0:
            # Increment misses for all tracks
            to_delete = []
            for track_id, track in self.tracks.items():
                track.consecutive_misses += 1
                if track.consecutive_misses > self.max_missed_frames:
                    to_delete.append(track_id)
            for track_id in to_delete:
                del self.tracks[track_id]
            return list(self.tracks.values())

        current_tracks = list(self.tracks.values())
        num_dets = len(detected_faces)
        num_tracks = len(current_tracks)

        assigned_tracks = set()
        assigned_dets = set()

        if num_tracks > 0:
            # Build similarity matrix (IoU + centroid proximity)
            sim_matrix = np.zeros((num_tracks, num_dets))
            for t_idx, track in enumerate(current_tracks):
                for d_idx in range(num_dets):
                    det_bbox = detected_faces[d_idx][:4]
                    sim_matrix[t_idx, d_idx] = calculate_box_similarity(track.bbox, det_bbox)

            # Greedy match highest similarity pairs
            while True:
                max_val = np.max(sim_matrix) if sim_matrix.size > 0 else 0
                if max_val < self.iou_threshold:
                    break
                t_idx, d_idx = np.unravel_index(np.argmax(sim_matrix), sim_matrix.shape)
                if t_idx in assigned_tracks or d_idx in assigned_dets:
                    sim_matrix[t_idx, d_idx] = 0
                    continue

                track = current_tracks[t_idx]
                det_face = detected_faces[d_idx]
                track.update(det_face[:4], det_face)

                assigned_tracks.add(t_idx)
                assigned_dets.add(d_idx)
                sim_matrix[t_idx, :] = 0
                sim_matrix[:, d_idx] = 0

            # Increment misses for unmatched tracks
            to_delete = []
            for t_idx, track in enumerate(current_tracks):
                if t_idx not in assigned_tracks:
                    track.consecutive_misses += 1
                    if track.consecutive_misses > self.max_missed_frames:
                        to_delete.append(track.track_id)
            for track_id in to_delete:
                if track_id in self.tracks:
                    del self.tracks[track_id]

        # Register new tracks for unmatched detections
        for d_idx in range(num_dets):
            if d_idx not in assigned_dets:
                det_face = detected_faces[d_idx]
                new_track = TrackedFace(self.next_track_id, det_face[:4], det_face)
                self.tracks[self.next_track_id] = new_track
                self.next_track_id += 1

        return list(self.tracks.values())
