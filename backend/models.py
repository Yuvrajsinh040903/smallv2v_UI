from pydantic import BaseModel, Field
from typing import Dict, List, Optional
from datetime import datetime

class StepDetail(BaseModel):
    status: str = "pending"  # pending, running, completed, failed, skipped
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    inputs: Dict[str, str] = {}
    outputs: Dict[str, str] = {}
    error: Optional[str] = None
    commands_run: List[str] = []

class JobConfig(BaseModel):
    asr_backend: str = "eleven"
    translate_engine: str = "ssmt"
    source_lang: str = "eng"
    target_lang: str = "hin"
    tts_lang: str = "hin"
    tts_gender: str = "female"
    domain_terms: Optional[str] = None
    domain_term_prefix: str = "[ROMAN:"
    domain_term_suffix: str = "]"
    run_latentsync: bool = False
    combine_threshold: int = 4

class Job(BaseModel):
    id: str
    video_name: str
    video_path: Optional[str] = None
    status: str = "pending"  # pending, running, completed, failed
    created_at: datetime = Field(default_factory=datetime.utcnow)
    config: JobConfig = Field(default_factory=JobConfig)
    steps: Dict[str, StepDetail] = {
        "step1": StepDetail(),
        "step2": StepDetail(),
        "step3": StepDetail(),
        "step4": StepDetail()
    }
    current_step: Optional[str] = None
    completed_steps: List[str] = []

class StepRunRequest(BaseModel):
    step_id: str  # step1, step2, step3, step4
    inputs: Dict[str, str]  # input files mapping
    config: JobConfig
