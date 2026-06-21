import json
import sqlite3
import logging
from typing import List, Optional
from datetime import datetime
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo.errors import ConnectionFailure, ServerSelectionTimeoutError
from config import MONGO_URI, DB_NAME, SQLITE_PATH
from models import Job, StepDetail, JobConfig

logger = logging.getLogger("db")

class Database:
    def __init__(self):
        self.use_mongo = False
        self.mongo_client = None
        self.db = None
        self.sqlite_conn = None

    async def connect(self):
        try:
            logger.info(f"Connecting to MongoDB at {MONGO_URI}...")
            # Set a very short timeout (2s) so we fallback to SQLite quickly if Mongo is down
            self.mongo_client = AsyncIOMotorClient(MONGO_URI, serverSelectionTimeoutMS=2000)
            self.db = self.mongo_client[DB_NAME]
            # Trigger connection and authorization test
            await self.db.command('dbStats')
            self.use_mongo = True
            logger.info("Connected to MongoDB successfully!")
        except Exception as e:
            logger.warning(f"MongoDB connection or authorization failed: {e}. Falling back to SQLite...")
            self.use_mongo = False
            self.init_sqlite()

    def init_sqlite(self):
        try:
            self.sqlite_conn = sqlite3.connect(SQLITE_PATH, check_same_thread=False)
            cursor = self.sqlite_conn.cursor()
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    data TEXT,
                    created_at TIMESTAMP
                )
            """)
            cursor.execute("""
                CREATE TABLE IF NOT EXISTS logs (
                    job_id TEXT PRIMARY KEY,
                    content TEXT
                )
            """)
            self.sqlite_conn.commit()
            logger.info(f"SQLite database initialized at {SQLITE_PATH}")
        except Exception as e:
            logger.error(f"Failed to initialize SQLite: {e}")

    async def save_job(self, job: Job):
        if self.use_mongo:
            # Upsert in MongoDB
            job_dict = job.dict()
            # Convert datetime objects if any, Pydantic handles it, but motor needs it or strings
            await self.db.jobs.update_one(
                {"id": job.id},
                {"$set": job_dict},
                upsert=True
            )
        else:
            job_json = job.json()
            cursor = self.sqlite_conn.cursor()
            cursor.execute(
                "INSERT OR REPLACE INTO jobs (id, data, created_at) VALUES (?, ?, ?)",
                (job.id, job_json, job.created_at.isoformat())
            )
            self.sqlite_conn.commit()

    async def get_job(self, job_id: str) -> Optional[Job]:
        if self.use_mongo:
            doc = await self.db.jobs.find_one({"id": job_id})
            if doc:
                # Remove mongo _id
                doc.pop("_id", None)
                return Job(**doc)
            return None
        else:
            cursor = self.sqlite_conn.cursor()
            cursor.execute("SELECT data FROM jobs WHERE id = ?", (job_id,))
            row = cursor.fetchone()
            if row:
                data = json.loads(row[0])
                return Job(**data)
            return None

    async def list_jobs(self, limit: int = 100, skip: int = 0) -> List[Job]:
        if self.use_mongo:
            jobs = []
            async for doc in self.db.jobs.find().sort("created_at", -1).skip(skip).limit(limit):
                doc.pop("_id", None)
                jobs.append(Job(**doc))
            return jobs
        else:
            cursor = self.sqlite_conn.cursor()
            cursor.execute("SELECT data FROM jobs ORDER BY created_at DESC LIMIT ? OFFSET ?", (limit, skip))
            rows = cursor.fetchall()
            jobs = []
            for row in rows:
                data = json.loads(row[0])
                jobs.append(Job(**data))
            return jobs

    async def update_job_status(self, job_id: str, status: str, current_step: Optional[str] = None):
        job = await self.get_job(job_id)
        if job:
            job.status = status
            if current_step is not None:
                job.current_step = current_step
            await self.save_job(job)

    async def update_job_step(self, job_id: str, step_id: str, step_detail: StepDetail):
        job = await self.get_job(job_id)
        if job:
            job.steps[step_id] = step_detail
            if step_detail.status == "completed" and step_id not in job.completed_steps:
                job.completed_steps.append(step_id)
            await self.save_job(job)

    async def get_job_logs(self, job_id: str) -> str:
        if self.use_mongo:
            doc = await self.db.logs.find_one({"job_id": job_id})
            return doc.get("content", "") if doc else ""
        else:
            cursor = self.sqlite_conn.cursor()
            cursor.execute("SELECT content FROM logs WHERE job_id = ?", (job_id,))
            row = cursor.fetchone()
            return row[0] if row else ""

    async def append_job_log(self, job_id: str, text: str):
        if self.use_mongo:
            await self.db.logs.update_one(
                {"job_id": job_id},
                {"$set": {"job_id": job_id}, "$strCat": ["$content", text]}, # wait, simpler:
                # Let's use standard push or append:
                upsert=True
            )
            # MongoDB $setOnInsert + $set append is usually done using $set with string concat or simple update
            # A clean way is:
            doc = await self.db.logs.find_one({"job_id": job_id})
            content = doc.get("content", "") if doc else ""
            content += text
            await self.db.logs.update_one(
                {"job_id": job_id},
                {"$set": {"content": content}},
                upsert=True
            )
        else:
            cursor = self.sqlite_conn.cursor()
            cursor.execute("SELECT content FROM logs WHERE job_id = ?", (job_id,))
            row = cursor.fetchone()
            content = row[0] if row else ""
            content += text
            cursor.execute(
                "INSERT OR REPLACE INTO logs (job_id, content) VALUES (?, ?)",
                (job_id, content)
            )
            self.sqlite_conn.commit()

db_client = Database()
