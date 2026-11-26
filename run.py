import uvicorn
import os
import sys

# Ensure current directory is in Python path
sys.path.insert(0, os.path.abspath(os.path.dirname(__file__)))

if __name__ == "__main__":
    print("=" * 65)
    print("   DigitalSofts | Multi-Camera AI Face Attendance System")
    print("   Engine: OpenCV DNN YuNet (Detection) + SFace (Recognition)")
    print("=" * 65)
    port = int(os.environ.get("PORT", 8000))
    print(f" -> Server starting on: http://0.0.0.0:{port}")
    uvicorn.run("backend.main:app", host="0.0.0.0", port=port, reload=False)
