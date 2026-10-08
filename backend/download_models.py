import os
import urllib.request
import sys

MODELS_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "models"))
os.makedirs(MODELS_DIR, exist_ok=True)

MODELS = {
    "face_detection_yunet_2023mar.onnx": "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "face_recognition_sface_2021dec.onnx": "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx"
}

def download_models():
    print(f"Downloading models into: {MODELS_DIR}")
    for filename, url in MODELS.items():
        filepath = os.path.join(MODELS_DIR, filename)
        if os.path.exists(filepath) and os.path.getsize(filepath) > 100000:
            print(f"[OK] {filename} already exists ({os.path.getsize(filepath):,} bytes).")
            continue
        print(f"Downloading {filename} from {url}...")
        try:
            # Add user-agent header to avoid GitHub raw 403
            req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
            with urllib.request.urlopen(req) as response, open(filepath, 'wb') as out_file:
                data = response.read()
                out_file.write(data)
            print(f"[DONE] Successfully downloaded {filename} ({os.path.getsize(filepath):,} bytes).")
        except Exception as e:
            print(f"[ERROR] Failed to download {filename}: {e}")
            sys.exit(1)

if __name__ == "__main__":
    download_models()
