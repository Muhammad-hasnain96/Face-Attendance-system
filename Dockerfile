# Production Dockerfile for VisionAttend AI Face Attendance
FROM python:3.10-slim

# Prevent Python from writing .pyc files and enable unbuffered output
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PORT=8000

# Install system dependencies required by OpenCV and video processing
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    libgomp1 \
    ffmpeg \
    curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install Python dependencies
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Copy models, backend, static files, and application entrypoints
COPY models/ ./models/
COPY backend/ ./backend/
COPY static/ ./static/
COPY run.py .

# Create necessary persistent storage directories
RUN mkdir -p /app/data /app/static/snapshots /app/static/unknown /app/data/faces

# Expose FastAPI application port
EXPOSE 8000

# Health check to ensure service is alive
HEALTHCHECK --interval=30s --timeout=10s --start-period=15s --retries=3 \
  CMD curl -f http://localhost:8000/api/settings || exit 1

# Start the VisionAttend server
CMD ["python", "run.py"]

