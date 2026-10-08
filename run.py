import uvicorn
import os
import sys

# Ensure current directory is in Python path
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

if __name__ == "__main__":
    print("=" * 65)
    print("   VisionAttend | Multi-Camera AI Face Attendance System")
    print("   Engine: OpenCV DNN YuNet (Detection) + SFace (Recognition)")
    print("=" * 65)
    print(" -> Server starting on: http://localhost:8000")
    print(" -> Real-time Multi-Stream & Attendance Dashboard ready.")
    print("=" * 65)
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=False)
