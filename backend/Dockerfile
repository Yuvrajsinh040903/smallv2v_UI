FROM python:3.10-slim

# Install system dependencies for audio/video processing and library compilation
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    sox \
    libsox-fmt-all \
    build-essential \
    python3-dev \
    && rm -rf /var/lib/apt/lists/*

# Set working directory inside container
WORKDIR /app

# Copy requirements and install backend packages
COPY smallv2v_UI/backend/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

# Copy translation project and install it in editable mode to get dependencies
COPY smallvideo2video /app/smallvideo2video
RUN pip install --no-cache-dir -e /app/smallvideo2video

# Copy backend source files
COPY smallv2v_UI/backend /app/backend

WORKDIR /app/backend

# Default port
EXPOSE 8000

# Execute server
CMD ["python", "main.py"]
