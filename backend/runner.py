import os
import sys
import asyncio
import shlex
import logging
from datetime import datetime
from typing import Dict, List, Optional, Callable
from pathlib import Path
from config import SMALLV2V_ROOT, WORK_ROOT
from models import Job, StepDetail, JobConfig
from database import db_client

logger = logging.getLogger("runner")

# WebSockets connections for real-time logs
active_listeners: Dict[str, List[Callable[[str], None]]] = {}

def register_listener(job_id: str, callback: Callable[[str], None]):
    if job_id not in active_listeners:
        active_listeners[job_id] = []
    active_listeners[job_id].append(callback)

def unregister_listener(job_id: str, callback: Callable[[str], None]):
    if job_id in active_listeners:
        if callback in active_listeners[job_id]:
            active_listeners[job_id].remove(callback)
        if not active_listeners[job_id]:
            del active_listeners[job_id]

async def broadcast_log(job_id: str, line: str):
    # Print to system log
    logger.info(f"[{job_id}] {line.strip()}")
    # Save to database
    await db_client.append_job_log(job_id, line)
    # Broadcast to active WebSockets
    if job_id in active_listeners:
        # Create a list copy to avoid modification during iteration
        callbacks = list(active_listeners[job_id])
        for cb in callbacks:
            try:
                cb(line)
            except Exception as e:
                logger.error(f"Error sending log callback: {e}")

def load_dotenv_values() -> dict:
    env_path = SMALLV2V_ROOT / ".env"
    values = {}
    if os.path.exists(env_path):
        with open(env_path, "r") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#"):
                    continue
                if "=" in line:
                    k, v = line.split("=", 1)
                    k = k.strip()
                    v = v.strip()
                    if (v.startswith('"') and v.endswith('"')) or (v.startswith("'") and v.endswith("'")):
                        v = v[1:-1]
                    values[k] = v
    return values

async def run_command_async(job_id: str, cmd: List[str], env_overrides: dict, cwd: str) -> int:
    # Build complete environment
    full_env = os.environ.copy()
    
    # Load keys from smallvideo2video/.env (without overriding existing environment variables)
    dotenv_keys = load_dotenv_values()
    for k, v in dotenv_keys.items():
        if k not in full_env:
            full_env[k] = v
    
    # Ensure PYTHON points to conda env or system default (Docker-safe)
    default_python = os.getenv("PYTHON", sys.executable)
    conda_python = "/home/yuvraj/miniconda3/envs/v2v/bin/python"
    if not os.path.exists(conda_python):
        conda_python = default_python
    full_env["PYTHON"] = conda_python
    full_env["SMALLV2V_VENV_PYTHON"] = conda_python
    
    # Configure LD_LIBRARY_PATH for PyTorch CUDA dependencies if path exists
    cuda_lib_dir = "/home/yuvraj/miniconda3/envs/v2v/lib/python3.11/site-packages/nvidia/cu13/lib"
    if os.path.exists(cuda_lib_dir):
        existing_ld = os.environ.get("LD_LIBRARY_PATH", "")
        if existing_ld:
            full_env["LD_LIBRARY_PATH"] = f"{cuda_lib_dir}:{existing_ld}"
        else:
            full_env["LD_LIBRARY_PATH"] = cuda_lib_dir
    
    # Merge custom overrides
    for k, v in env_overrides.items():
        if v is not None:
            full_env[k] = str(v)
            
    # Prepend the conda environment's bin folder to PATH if it exists
    conda_bin = "/home/yuvraj/miniconda3/envs/v2v/bin"
    if os.path.exists(conda_bin):
        full_env["PATH"] = f"{conda_bin}:{full_env.get('PATH', '')}"
    
    cmd_str = " ".join(shlex.quote(c) for c in cmd)
    await broadcast_log(job_id, f"Running: {cmd_str}\n")
    await broadcast_log(job_id, f"Working Dir: {cwd}\n")
    
    try:
        process = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
            cwd=cwd,
            env=full_env
        )
        
        # Read output line-by-line
        while True:
            line = await process.stdout.readline()
            if not line:
                break
            decoded_line = line.decode('utf-8', errors='replace')
            await broadcast_log(job_id, decoded_line)
            
        return_code = await process.wait()
        await broadcast_log(job_id, f"Process finished with exit code {return_code}\n\n")
        return return_code
    except Exception as e:
        await broadcast_log(job_id, f"Exception occurred during execution: {e}\n\n")
        return -1

class JobRunner:
    @staticmethod
    def get_job_work_dir(job_id: str) -> Path:
        return WORK_ROOT / f"job_{job_id}"

    @staticmethod
    def get_job_output_dir(job_id: str, video_name: str) -> Path:
        stem = Path(video_name).stem
        return JobRunner.get_job_work_dir(job_id) / stem

    @classmethod
    async def run_step(cls, job_id: str, step_id: str, inputs: dict, config: JobConfig) -> bool:
        job = await db_client.get_job(job_id)
        if not job:
            return False

        # Set job status to running if not already
        await db_client.update_job_status(job_id, "running", step_id)
        
        step_detail = job.steps.get(step_id, StepDetail())
        step_detail.status = "running"
        step_detail.started_at = datetime.utcnow()
        step_detail.inputs = inputs
        step_detail.error = None
        await db_client.update_job_step(job_id, step_id, step_detail)
        
        # Setup specific directories
        job_dir = cls.get_job_work_dir(job_id)
        os.makedirs(job_dir, exist_ok=True)
        
        video_name = Path(job.video_name).name
        stem = Path(video_name).stem
        output_dir = job_dir / stem
        os.makedirs(output_dir, exist_ok=True)

        env_overrides = {
            "WORK_ROOT": str(job_dir),
            "ASR_BACKEND": config.asr_backend,
            "TRANSLATE_ENGINE": config.translate_engine,
            "SOURCE_LANG": config.source_lang,
            "TARGET_LANG": config.target_lang,
            "TTS_LANG": config.tts_lang,
            "TTS_GENDER": config.tts_gender,
            "DOMAIN_TERMS": config.domain_terms,
            "DOMAIN_TERM_PREFIX": config.domain_term_prefix,
            "DOMAIN_TERM_SUFFIX": config.domain_term_suffix,
            "RUN_LATENTSYNC": "1" if config.run_latentsync else "0",
            "COMBINE_THRESHOLD": str(config.combine_threshold)
        }

        # Select corresponding shell script and arguments
        cmd = []
        try:
            if step_id == "step1":
                # Step 1: Video ASR -> WebVTT
                # Args: <input.mp4> <output.vtt> [eleven|oneasr]
                video_input = inputs.get("video_path")
                output_vtt = output_dir / "01_asr_sentences.vtt"
                
                cmd = ["bash", str(SMALLV2V_ROOT / "01_asr.sh"), video_input, str(output_vtt), config.asr_backend]
                step_detail.commands_run = [f"01_asr.sh {Path(video_input).name} 01_asr_sentences.vtt {config.asr_backend}"]
                
                # Check prerequisites
                if not video_input or not os.path.exists(video_input):
                    raise ValueError(f"Input video file not found: {video_input}")

            elif step_id == "step2":
                # Step 2: Preprocess LLM
                # Args: <in.vtt> <out.vtt>
                in_vtt = inputs.get("srt_path") or inputs.get("vtt_path")
                output_vtt = output_dir / "02_preprocessed.vtt"
                
                cmd = ["bash", str(SMALLV2V_ROOT / "02_preprocess_llm.sh"), in_vtt, str(output_vtt)]
                step_detail.commands_run = [f"02_preprocess_llm.sh {Path(in_vtt).name} 02_preprocessed.vtt"]
                
                # Check prerequisites
                if not in_vtt or not os.path.exists(in_vtt):
                    raise ValueError(f"Input VTT file not found: {in_vtt}")

            elif step_id == "step3":
                # Step 3: Translate
                # Args: <in.vtt> <out.vtt> <engine> <source_lang> <target_lang>
                in_vtt = inputs.get("vtt_path")
                output_vtt = output_dir / f"03_translated_{config.target_lang}.vtt"
                
                cmd = [
                    "bash", 
                    str(SMALLV2V_ROOT / "03_translate.sh"), 
                    in_vtt, 
                    str(output_vtt), 
                    config.translate_engine, 
                    config.source_lang, 
                    config.target_lang
                ]
                step_detail.commands_run = [
                    f"03_translate.sh {Path(in_vtt).name} 03_translated_{config.target_lang}.vtt {config.translate_engine} {config.source_lang} {config.target_lang}"
                ]
                
                # Check prerequisites
                if not in_vtt or not os.path.exists(in_vtt):
                    raise ValueError(f"Input VTT file not found: {in_vtt}")

            elif step_id == "step4":
                # Step 4: TTS + Lipsync
                # Args: <original.mp4> <translated.vtt> <work_dir> <out_video.mp4> <out_vtt>
                video_input = inputs.get("video_path")
                trans_vtt = inputs.get("vtt_path")
                
                stage4_work = output_dir / "04_ssmt_tts"
                out_video = output_dir / f"{stem}_{config.target_lang}_lipsync.mp4"
                out_vtt = output_dir / f"{stem}_{config.target_lang}.vtt"
                
                cmd = [
                    "bash", 
                    str(SMALLV2V_ROOT / "04_tts_lipsync_ssmt.sh"), 
                    video_input, 
                    trans_vtt, 
                    str(stage4_work), 
                    str(out_video), 
                    str(out_vtt)
                ]
                step_detail.commands_run = [
                    f"04_tts_lipsync_ssmt.sh {Path(video_input).name} {Path(trans_vtt).name} 04_ssmt_tts final_video final_vtt"
                ]
                
                # Check prerequisites
                if not video_input or not os.path.exists(video_input):
                    raise ValueError(f"Input video file not found: {video_input}")
                if not trans_vtt or not os.path.exists(trans_vtt):
                    raise ValueError(f"Translated VTT/SRT file not found: {trans_vtt}")

            else:
                raise ValueError(f"Unknown step_id: {step_id}")

            # Run the command inside the v2v environment
            ret_code = await run_command_async(job_id, cmd, env_overrides, str(SMALLV2V_ROOT))
            
            if ret_code == 0:
                step_detail.status = "completed"
                # Map outputs
                if step_id == "step1":
                    step_detail.outputs = {"vtt_path": str(output_dir / "01_asr_sentences.vtt")}
                elif step_id == "step2":
                    step_detail.outputs = {"vtt_path": str(output_dir / "02_preprocessed.vtt")}
                elif step_id == "step3":
                    step_detail.outputs = {"vtt_path": str(output_dir / f"03_translated_{config.target_lang}.vtt")}
                elif step_id == "step4":
                    step_detail.outputs = {
                        "video_path": str(output_dir / f"{stem}_{config.target_lang}_lipsync.mp4"),
                        "vtt_path": str(output_dir / f"{stem}_{config.target_lang}.vtt")
                    }
            else:
                step_detail.status = "failed"
                step_detail.error = f"Script execution failed with exit code {ret_code}"

        except Exception as e:
            step_detail.status = "failed"
            step_detail.error = str(e)
            await broadcast_log(job_id, f"Error executing step {step_id}: {e}\n")

        step_detail.completed_at = datetime.utcnow()
        await db_client.update_job_step(job_id, step_id, step_detail)
        
        # Check overall job completion status
        # If running individually, we only change job status to completed if this step is done
        job = await db_client.get_job(job_id)
        if step_detail.status == "completed":
            # Check if all steps in job are completed
            all_done = all(job.steps[s].status == "completed" for s in ["step1", "step2", "step3", "step4"])
            new_status = "completed" if all_done else "pending"
            await db_client.update_job_status(job_id, new_status, None)
            return True
        else:
            await db_client.update_job_status(job_id, "failed", None)
            return False

    @classmethod
    async def run_e2e(cls, job_id: str, video_path: str, config: JobConfig):
        # Starts the end to end execution script
        job = await db_client.get_job(job_id)
        if not job:
            return

        await db_client.update_job_status(job_id, "running", "e2e")
        await broadcast_log(job_id, f"Starting End-to-End translation for {job.video_name}...\n")
        
        job_dir = cls.get_job_work_dir(job_id)
        os.makedirs(job_dir, exist_ok=True)
        
        video_name = Path(job.video_name).name
        stem = Path(video_name).stem
        output_dir = job_dir / stem

        env_overrides = {
            "WORK_ROOT": str(job_dir),
            "ASR_BACKEND": config.asr_backend,
            "TRANSLATE_ENGINE": config.translate_engine,
            "SOURCE_LANG": config.source_lang,
            "TARGET_LANG": config.target_lang,
            "TTS_LANG": config.tts_lang,
            "TTS_GENDER": config.tts_gender,
            "DOMAIN_TERMS": config.domain_terms,
            "DOMAIN_TERM_PREFIX": config.domain_term_prefix,
            "DOMAIN_TERM_SUFFIX": config.domain_term_suffix,
            "RUN_LATENTSYNC": "1" if config.run_latentsync else "0",
            "COMBINE_THRESHOLD": str(config.combine_threshold)
        }

        # Command: bash run_smallvideo2video.sh <video_path>
        cmd = ["bash", str(SMALLV2V_ROOT / "run_smallvideo2video.sh"), video_path]
        
        # Mark all steps as running/pending in detail
        for sid in ["step1", "step2", "step3", "step4"]:
            job.steps[sid].status = "running"
            job.steps[sid].started_at = datetime.utcnow()
            job.steps[sid].error = None
        await db_client.save_job(job)

        ret_code = await run_command_async(job_id, cmd, env_overrides, str(SMALLV2V_ROOT))

        job = await db_client.get_job(job_id)
        if ret_code == 0:
            job.status = "completed"
            job.current_step = None
            # Update all steps as completed and map their outputs
            job.steps["step1"].status = "completed"
            job.steps["step1"].completed_at = datetime.utcnow()
            job.steps["step1"].outputs = {"vtt_path": str(output_dir / "01_asr_sentences.vtt")}
            
            job.steps["step2"].status = "completed"
            job.steps["step2"].completed_at = datetime.utcnow()
            job.steps["step2"].outputs = {"vtt_path": str(output_dir / "02_preprocessed.vtt")}
            
            job.steps["step3"].status = "completed"
            job.steps["step3"].completed_at = datetime.utcnow()
            job.steps["step3"].outputs = {"vtt_path": str(output_dir / f"03_translated_{config.target_lang}.vtt")}
            
            job.steps["step4"].status = "completed"
            job.steps["step4"].completed_at = datetime.utcnow()
            job.steps["step4"].outputs = {
                "video_path": str(output_dir / f"{stem}_{config.target_lang}_lipsync.mp4"),
                "vtt_path": str(output_dir / f"{stem}_{config.target_lang}.vtt")
            }
            job.completed_steps = ["step1", "step2", "step3", "step4"]
            await broadcast_log(job_id, "End-to-End translation finished successfully!\n")
        else:
            job.status = "failed"
            job.current_step = None
            # Mark all non-completed steps as failed
            for sid in ["step1", "step2", "step3", "step4"]:
                if job.steps[sid].status == "running":
                    job.steps[sid].status = "failed"
                    job.steps[sid].error = f"E2E script run failed with exit code {ret_code}"
                    job.steps[sid].completed_at = datetime.utcnow()
            await broadcast_log(job_id, f"End-to-End translation failed with exit code {ret_code}\n")

        await db_client.save_job(job)
