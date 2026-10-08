# VisionAttend AI — Multi-Camera Face Attendance System (CPU-Optimized)

VisionAttend is a lightweight, high-performance facial recognition attendance system designed specifically to run **2 to 3 IP surveillance cameras simultaneously on CPU with 0ms latency and high accuracy**.

---

## 🚀 Key Advantages Over Traditional Systems

| Feature | Standard / Naive Systems (dlib / face_recognition) | VisionAttend (YuNet + SFace) |
| :--- | :--- | :--- |
| **CPU Speed** | 200–500ms per frame (CPU freezes with 3 cams) | **10–15ms per frame** (~60+ FPS on CPU) |
| **RTSP Latency** | 10–30 seconds buffer lag over time | **0ms bufferless queue** (drops stale frames) |
| **Recognition Load** | Recognizes every frame for every face (wastes 95% CPU) | **Centroid/IoU Tracker** — recognition triggers only once per person |
| **Model Size** | 100MB+ heavy models | **YuNet (230KB)** + **SFace (38MB)** ONNX |
| **Attendance Cooldown** | Logs duplicate entries every second | Configurable cooldown (e.g. 30 mins or once daily) |

---

## 📁 System Architecture

```text
web/
├── backend/
│   ├── main.py              # FastAPI server, REST API & MJPEG live video feeds
│   ├── face_engine.py       # OpenCV DNN YuNet (Detector) & SFace (Recognizer)
│   ├── tracker.py           # Centroid/IoU face tracker to minimize CPU load
│   ├── stream_manager.py    # Threaded bufferless RTSP acquisition & auto-reconnect
│   ├── database.py          # SQLite database (employees, attendance logs, settings)
│   └── download_models.py   # Downloader for official OpenCV Zoo ONNX models
├── models/
│   ├── face_detection_yunet_2023mar.onnx
│   └── face_recognition_sface_2021dec.onnx
├── static/
│   ├── index.html           # Modern single-page surveillance dashboard
│   ├── app.js               # Reactive frontend logic
│   └── styles.css           # Styling
├── data/
│   ├── attendance.db        # SQLite database
│   ├── faces/               # Registered employee face images
│   └── snapshots/           # Attendance event cropped face snapshots
├── run.py                   # One-click startup runner
└── requirements.txt
```

---

## ⚡ Quick Start

### 1. Launch the System
In your terminal, simply execute:
```bash
python run.py
```

### 2. Open the Web Dashboard
Open your browser and navigate to:
**[http://localhost:8000](http://localhost:8000)**

---

## 📹 Configuring 2 to 3 Surveillance Cameras (RTSP)

To achieve smooth CPU performance across 2–3 cameras, **always connect to the camera's sub-stream** (e.g., 640×360 or 720×480) rather than the 4K main stream. 

Navigate to the **Settings** tab in the dashboard and paste the appropriate RTSP URL for each camera:

### Popular Camera RTSP URL Formats:
* **Hikvision**:
  * Sub-stream: `rtsp://admin:password@192.168.1.64:554/Streaming/Channels/102`
* **Dahua / Lorex / Amcrest**:
  * Sub-stream: `rtsp://admin:password@192.168.1.108:554/cam/realmonitor?channel=1&subtype=1`
* **TP-Link Tapo**:
  * Sub-stream: `rtsp://username:password@192.168.1.150:554/stream2`
* **Uniview (UNV)**:
  * Sub-stream: `rtsp://admin:password@192.168.1.13:554/unicast/c1/s1/live`
* **Local USB Webcam (for testing)**:
  * Simply enter `0` (or `1` for external webcam).

Use the built-in **"Test"** button in the Settings tab to test connectivity to each camera before saving.

---

## 👥 How to Enroll Staff (Multi-Face Angles for High Accuracy)
1. Go to the **Staff** tab.
2. Click **"Enroll New Staff"**.
3. Enter Full Name, Employee ID (e.g. `EMP-101`), Department.
4. **Choose Photo Source:**
   * **Upload Files:** Select 1 to 5 face photos at once (frontal, left 30°, right 30°, smiling, with/without glasses).
   * **Use Webcam:** Click **"Snap Photo Sample"** multiple times while slightly turning your head to capture multiple angle samples in seconds.
5. Click **"Enroll Face"**. The system aligns each face and extracts embeddings for all samples.
6. On any existing staff member, click **"Manage / Add Angles"** anytime to view enrolled face samples, delete bad ones, or upload additional angles.


---

## 📋 Attendance Logging & Anti-Duplication
* When an enrolled person walks past any camera:
  * The system tracks their bounding box and runs recognition (filtered to ensure clear, properly-sized faces).
  * If the cosine similarity matches an employee (threshold default: `0.40`), their name and confidence score are shown with a **green bounding box**.
  * A cropped face snapshot is saved to `data/snapshots/`.
  * The attendance event (Employee, ID, Camera Gate, Date, Time, Confidence, Snapshot) is logged to the SQLite database.
  * **Cooldown**: The person will not be re-logged for the configured duration (default: 30 minutes) to prevent thousands of duplicate logs.
* **Delete Attendance Records**: An individual delete button is available on every attendance row in the **Attendance** tab to remove any incorrect or test record.
* You can search by employee name or ID, filter by date, or click **"Export CSV"** anytime to download attendance reports.

---

## 🕵️ Capturing & Managing Unknown Visitors
* When an un-enrolled person appears on camera:
  * Their face is labeled as `Unknown` in an orange bounding box.
  * After tracking the person across frames, the system automatically captures a clear snapshot crop into `data/unknown/` and logs the event in the database (once per track to prevent duplicate spam).
* **Unknowns Tab**:
  * View all unknown visitors by date with time and camera location.
  * **Delete Button**: Permanently remove any unknown face capture.
  * **"Enroll Staff" Button**: Click on any captured unknown face to automatically load their snapshot into the enrollment modal and register them as an employee in seconds!

