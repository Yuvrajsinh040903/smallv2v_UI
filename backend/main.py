import os
import uuid
import shutil
import logging
import asyncio
from typing import List, Dict, Optional
from datetime import datetime
from pathlib import Path
from contextlib import asynccontextmanager

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, WebSocket, WebSocketDisconnect, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse

from config import UPLOAD_DIR, WORK_ROOT, SMALLV2V_ROOT, HOST, PORT, LANGUAGES, ENGINES, ASR_BACKENDS, GENDERS
from models import Job, JobConfig, StepRunRequest, StepDetail
from database import db_client
from runner import JobRunner, register_listener, unregister_listener, broadcast_log

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
logger = logging.getLogger("main")

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Initialize DB connection on startup
    await db_client.connect()
    yield
    # Close connections on shutdown
    if db_client.sqlite_conn:
        db_client.sqlite_conn.close()

app = FastAPI(title="Video-to-Video Web UI API", lifespan=lifespan)

# Allow CORS for development
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve files from WORK_ROOT and UPLOAD_DIR
app.mount("/api/artifacts", StaticFiles(directory=str(WORK_ROOT)), name="artifacts")
app.mount("/api/uploads", StaticFiles(directory=str(UPLOAD_DIR)), name="uploads")

@app.get("/api/config")
async def get_sys_config():
    """Returns available config selections for dropdowns"""
    return {
        "languages": LANGUAGES,
        "engines": ENGINES,
        "asr_backends": ASR_BACKENDS,
        "genders": GENDERS,
        "work_root": str(WORK_ROOT)
    }

@app.get("/api/jobs", response_model=List[Job])
async def list_jobs(limit: int = 5, skip: int = 0):
    return await db_client.list_jobs(limit=limit, skip=skip)

@app.get("/api/jobs/{job_id}", response_model=Job)
async def get_job(job_id: str):
    job = await db_client.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return job

@app.post("/api/jobs", response_model=Job)
async def create_job(
    video_file: Optional[UploadFile] = File(None),
    existing_video_path: Optional[str] = Form(None),
    asr_backend: str = Form("eleven"),
    translate_engine: str = Form("ssmt"),
    source_lang: str = Form("eng"),
    target_lang: str = Form("hin"),
    tts_gender: str = Form("female"),
    domain_terms: Optional[str] = Form(None),
    run_latentsync: bool = Form(False),
    combine_threshold: int = Form(4)
):
    # Validate input video
    video_path = None
    original_name = ""

    if video_file:
        original_name = video_file.filename
        job_id = str(uuid.uuid4())[:8]
        job_dir = WORK_ROOT / f"job_{job_id}"
        os.makedirs(job_dir, exist_ok=True)
        video_path = job_dir / original_name
        
        with open(video_path, "wb") as f:
            shutil.copyfileobj(video_file.file, f)
        video_path = str(video_path)
    elif existing_video_path:
        if not os.path.exists(existing_video_path):
            raise HTTPException(status_code=400, detail=f"File not found: {existing_video_path}")
        original_name = Path(existing_video_path).name
        job_id = str(uuid.uuid4())[:8]
        video_path = existing_video_path
    else:
        # Create an empty job (can be used for step-by-step manually)
        job_id = str(uuid.uuid4())[:8]
        original_name = "Manual Run"

    config = JobConfig(
        asr_backend=asr_backend,
        translate_engine=translate_engine,
        source_lang=source_lang,
        target_lang=target_lang,
        tts_lang=target_lang,  # default matches target
        tts_gender=tts_gender,
        domain_terms=domain_terms,
        run_latentsync=run_latentsync,
        combine_threshold=combine_threshold
    )

    job = Job(
        id=job_id,
        video_name=original_name,
        video_path=video_path,
        status="pending",
        config=config
    )
    
    await db_client.save_job(job)
    await db_client.append_job_log(job_id, f"Job {job_id} created for {original_name}.\n")
    return job

@app.post("/api/jobs/{job_id}/run")
async def run_job_e2e(job_id: str, background_tasks: BackgroundTasks):
    job = await db_client.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status == "running":
        raise HTTPException(status_code=400, detail="Job is already running")
        
    if not job.video_path or not os.path.exists(job.video_path):
        raise HTTPException(status_code=400, detail="Job does not have a valid video source file")

    # Update state synchronously
    job.status = "running"
    job.current_step = "e2e"
    for sid in ["step1", "step2", "step3", "step4"]:
        job.steps[sid].status = "running"
        job.steps[sid].started_at = datetime.utcnow()
        job.steps[sid].error = None
    await db_client.save_job(job)

    # Queue background task
    background_tasks.add_task(JobRunner.run_e2e, job_id, job.video_path, job.config)
    return {"message": "Job run started", "status": "running"}

@app.post("/api/jobs/{job_id}/run-step")
async def run_job_step(job_id: str, request: StepRunRequest, background_tasks: BackgroundTasks):
    job = await db_client.get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job.status == "running":
        raise HTTPException(status_code=400, detail="Job is currently running another process")

    # Validate inputs based on step
    step_id = request.step_id
    if step_id == "step1":
        video_path = request.inputs.get("video_path")
        if not video_path or not os.path.exists(video_path):
            raise HTTPException(status_code=400, detail=f"Invalid video_path prerequisite: {video_path}")
    elif step_id in ["step2", "step3"]:
        vtt_path = request.inputs.get("vtt_path")
        if not vtt_path or not os.path.exists(vtt_path):
            raise HTTPException(status_code=400, detail=f"Invalid vtt_path prerequisite: {vtt_path}")
    elif step_id == "step4":
        video_path = request.inputs.get("video_path")
        vtt_path = request.inputs.get("vtt_path")
        if not video_path or not os.path.exists(video_path):
            raise HTTPException(status_code=400, detail=f"Invalid video_path prerequisite: {video_path}")
        if not vtt_path or not os.path.exists(vtt_path):
            raise HTTPException(status_code=400, detail=f"Invalid vtt_path prerequisite: {vtt_path}")

    # Update step state synchronously
    job.status = "running"
    job.current_step = step_id
    step_detail = job.steps.get(step_id, StepDetail())
    step_detail.status = "running"
    step_detail.started_at = datetime.utcnow()
    step_detail.inputs = request.inputs
    step_detail.error = None
    job.steps[step_id] = step_detail
    await db_client.save_job(job)

    # Start runner in background
    background_tasks.add_task(JobRunner.run_step, job_id, step_id, request.inputs, request.config)
    return {"message": f"Step {step_id} execution started", "status": "running"}

@app.get("/api/jobs/{job_id}/logs")
async def get_logs(job_id: str):
    return {"logs": await db_client.get_job_logs(job_id)}

@app.websocket("/api/jobs/{job_id}/ws-logs")
async def ws_logs(websocket: WebSocket, job_id: str):
    await websocket.accept()
    
    # Send historical logs first
    existing_logs = await db_client.get_job_logs(job_id)
    if existing_logs:
        await websocket.send_text(existing_logs)

    # Queue to buffer messages safely across threads/tasks
    queue = asyncio.Queue()

    def log_callback(line: str):
        # We run in synchronous context of callback
        # Put the message in the queue for the event loop to consume
        loop = asyncio.get_event_loop()
        if loop.is_running():
            loop.call_soon_threadsafe(queue.put_nowait, line)

    register_listener(job_id, log_callback)
    
    try:
        # Task to pull items from queue and send over WebSocket
        async def send_loop():
            while True:
                line = await queue.get()
                await websocket.send_text(line)
                queue.task_done()
                
        send_task = asyncio.create_task(send_loop())
        
        # Keep connection alive, listen for disconnect
        while True:
            await websocket.receive_text()
            
    except WebSocketDisconnect:
        logger.info(f"WebSocket client disconnected for job {job_id}")
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
    finally:
        unregister_listener(job_id, log_callback)
        if 'send_task' in locals():
            send_task.cancel()

@app.get("/api/files/browse")
async def browse_files(path: str = ""):
    """Browse workspace files so users can select input files for manual runs"""
    # Safe path validation
    base_path = Path(SMALLV2V_ROOT).resolve()
    target_path = (base_path / path).resolve()
    
    # Simple sandbox check
    if not str(target_path).startswith(str(base_path)):
        raise HTTPException(status_code=403, detail="Access denied: outside workspace bounds")
        
    if not target_path.exists():
        raise HTTPException(status_code=404, detail="Directory not found")
        
    folders = []
    files = []
    
    try:
        for entry in os.scandir(target_path):
            rel_path = os.path.relpath(entry.path, base_path)
            if entry.is_dir():
                if entry.name not in [".git", ".pytest_cache", "__pycache__", ".venv"]:
                    folders.append({
                        "name": entry.name,
                        "path": rel_path,
                        "absolute_path": entry.path
                    })
            elif entry.is_file():
                # Only show relevant extensions
                ext = Path(entry.name).suffix.lower()
                if ext in [".mp4", ".vtt", ".srt", ".wav", ".sh", ".txt"]:
                    stat = entry.stat()
                    files.append({
                        "name": entry.name,
                        "path": rel_path,
                        "absolute_path": entry.path,
                        "size": stat.st_size,
                        "modified": datetime.fromtimestamp(stat.st_mtime).isoformat()
                    })
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
        
    # Sort results
    folders.sort(key=lambda x: x["name"])
    files.sort(key=lambda x: x["name"])
    
    return {
        "current_path": path,
        "folders": folders,
        "files": files
    }

@app.post("/api/files/upload")
async def upload_general_file(file: UploadFile = File(...)):
    """General purpose file upload endpoint"""
    filename = file.filename
    # Clean file name and save to UPLOAD_DIR
    dest_path = UPLOAD_DIR / filename
    
    # Avoid overwriting with a numeric suffix if file already exists
    counter = 1
    while dest_path.exists():
        stem = Path(filename).stem
        ext = Path(filename).suffix
        dest_path = UPLOAD_DIR / f"{stem}_{counter}{ext}"
        counter += 1
        
    with open(dest_path, "wb") as f:
        shutil.copyfileobj(file.file, f)
        
    return {
        "filename": dest_path.name,
        "path": os.path.relpath(dest_path, SMALLV2V_ROOT),
        "absolute_path": str(dest_path),
        "size": dest_path.stat().st_size
    }

# Serve React static assets if built
frontend_dist = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if frontend_dist.exists() and frontend_dist.is_dir():
    app.mount("/", StaticFiles(directory=str(frontend_dist), html=True), name="frontend")
    logger.info("Serving frontend build files from dist folder.")
else:
    logger.warning("Frontend dist directory not found. Serving API only.")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host=HOST, port=PORT, reload=False)
