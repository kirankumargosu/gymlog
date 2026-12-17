import hashlib
import hmac
import os
import re
import secrets
import sqlite3
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import jwt
from fastapi import Depends, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse
from google.auth.exceptions import GoogleAuthError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2 import id_token
from pydantic import BaseModel, Field, field_validator

from .db import DB_PATH, connect, create_workout_group, init_db, slug

SECRET = os.getenv("SECRET_KEY", "dev-secret-change-me")
LB = 2.20462
PHOTO_DIR = Path(DB_PATH).parent / "gymlog" / "exercise_photos"
LEGACY_PHOTO_DIR = Path(DB_PATH).parent / "exercise_photos"
MAX_PHOTO_BYTES = 10 * 1024 * 1024
PHOTO_TYPES = {
    "image/jpeg": (".jpg", lambda data: data.startswith(b"\xff\xd8\xff")),
    "image/png": (".png", lambda data: data.startswith(b"\x89PNG\r\n\x1a\n")),
    "image/webp": (".webp", lambda data: data.startswith(b"RIFF") and data[8:12] == b"WEBP"),
}


@asynccontextmanager
async def lifespan(_: FastAPI):
    init_db()
    yield


app = FastAPI(lifespan=lifespan)


def photo_file(filename: str) -> Path:
    current_path = PHOTO_DIR / filename
    if current_path.is_file():
        return current_path
    return LEGACY_PHOTO_DIR / filename


def get_db():
    db = connect()
    try:
        yield db
    finally:
        db.close()


DB = Annotated[sqlite3.Connection, Depends(get_db)]


# ---------- auth ----------
def hash_pw(pw: str) -> str:
    salt = secrets.token_bytes(16)
    return salt.hex() + ":" + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1).hex()


def check_pw(pw: str, stored: str) -> bool:
    salt, digest = stored.split(":")
    calc = hashlib.scrypt(pw.encode(), salt=bytes.fromhex(salt), n=2**14, r=8, p=1).hex()
    return hmac.compare_digest(calc, digest)


def make_token(uid: int) -> str:
    return jwt.encode({"sub": str(uid), "exp": int(time.time()) + 30 * 86400}, SECRET, algorithm="HS256")


def current_user(db: DB, authorization: Annotated[str | None, Header()] = None) -> int:
    try:
        token = (authorization or "").removeprefix("Bearer ")
        uid = int(jwt.decode(token, SECRET, algorithms=["HS256"])["sub"])
    except Exception:
        raise HTTPException(401, "Not authenticated")
    if not db.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
        raise HTTPException(401, "Not authenticated")
    return uid


UID = Annotated[int, Depends(current_user)]


class Credentials(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(min_length=8, max_length=128)


class GoogleCredential(BaseModel):
    credential: str = Field(min_length=1, max_length=8192)


def verify_google_credential(credential: str) -> dict[str, str]:
    client_id = os.getenv("GOOGLE_CLIENT_ID")
    if not client_id:
        raise HTTPException(503, "Google sign-in is not configured")
    try:
        claims = id_token.verify_oauth2_token(
            credential, GoogleRequest(), audience=client_id
        )
    except ValueError:
        raise HTTPException(401, "Invalid Google credential")
    except GoogleAuthError:
        raise HTTPException(502, "Could not verify Google credential")
    email = claims.get("email")
    email_verified = claims.get("email_verified")
    if (
        (email_verified is not True and email_verified != "true")
        or not isinstance(email, str)
        or not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email)
    ):
        raise HTTPException(401, "Google account must have a verified email")
    name = claims.get("name")
    picture = claims.get("picture")
    picture_url = None
    if isinstance(picture, str) and len(picture) <= 2048:
        parsed_picture = urlsplit(picture)
        if parsed_picture.scheme == "https" and parsed_picture.netloc:
            picture_url = picture
    return {
        "email": email.lower(),
        "name": name if isinstance(name, str) else "",
        "picture": picture_url or "",
    }


def get_or_create_google_user(
    db: sqlite3.Connection, email: str, name: str, picture: str | None
) -> tuple[int, bool]:
    row = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
    if row:
        if picture:
            db.execute(
                "UPDATE profiles SET avatar_url=? WHERE user_id=?",
                (picture, row["id"]),
            )
            db.commit()
        return row["id"], False

    try:
        cur = db.execute(
            "INSERT INTO users(email, password_hash) VALUES(?,?)",
            (email, hash_pw(secrets.token_urlsafe(32))),
        )
    except sqlite3.IntegrityError:
        row = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
        if row:
            return row["id"], False
        raise

    uid = cur.lastrowid
    db.execute(
        """INSERT INTO profiles(user_id, name, theme, avatar_url)
           VALUES(?, ?, 'light', ?)""",
        (uid, name[:100], picture),
    )
    db.execute(
        """INSERT INTO settings(user_id, automatic_rest_timer, load_previous_data)
           VALUES(?, 1, 1)""",
        (uid,),
    )
    db.commit()
    return uid, True


@app.post("/api/auth/register", status_code=201)
def register(body: Credentials, db: DB):
    try:
        cur = db.execute("INSERT INTO users(email, password_hash) VALUES(?,?)",
                         (body.email.lower(), hash_pw(body.password)))
    except sqlite3.IntegrityError:
        raise HTTPException(409, "Email already registered")
    db.execute(
        "INSERT INTO profiles(user_id, theme) VALUES(?, 'light')",
        (cur.lastrowid,),
    )
    db.execute(
        """INSERT INTO settings(user_id, automatic_rest_timer, load_previous_data)
           VALUES(?, 1, 1)""",
        (cur.lastrowid,),
    )
    db.commit()
    return {"token": make_token(cur.lastrowid)}


@app.post("/api/auth/login")
def login(body: Credentials, db: DB):
    row = db.execute("SELECT id, password_hash FROM users WHERE email=?", (body.email.lower(),)).fetchone()
    if not row or not check_pw(body.password, row["password_hash"]):
        raise HTTPException(401, "Wrong email or password")
    return {"token": make_token(row["id"])}


@app.post("/api/auth/google")
def google_login(body: GoogleCredential, db: DB):
    identity = verify_google_credential(body.credential)
    uid, is_new = get_or_create_google_user(
        db, identity["email"], identity.get("name", ""), identity.get("picture") or None
    )
    return {"token": make_token(uid), "is_new": is_new}


# ---------- profile & settings ----------
class Profile(BaseModel):
    name: str = Field("", max_length=100)
    date_of_birth: date | None = None
    height_cm: float | None = Field(None, ge=50, le=260)
    weight_kg: float | None = Field(None, ge=20, le=400)
    goal: str = Field("", max_length=200)

    @field_validator("date_of_birth")
    @classmethod
    def validate_date_of_birth(cls, value: date | None) -> date | None:
        if value is not None and value > date.today():
            raise ValueError("Date of birth cannot be in the future")
        return value


class ProfileTheme(BaseModel):
    theme: Literal["dark", "light", "ocean", "forest", "ember", "lavender"]


class Settings(BaseModel):
    unit: Literal["kg", "lb"] | None = None
    auto_advance: bool | None = None
    automatic_rest_timer: bool | None = None
    load_previous_data: bool | None = None


@app.get("/api/profile")
def get_profile(uid: UID, db: DB):
    return dict(db.execute(
        """SELECT name, date_of_birth, height_cm, weight_kg, goal, theme, avatar_url
           FROM profiles WHERE user_id=?""",
        (uid,),
    ).fetchone())


@app.put("/api/profile")
def put_profile(body: Profile, uid: UID, db: DB):
    db.execute(
        """UPDATE profiles SET name=?, date_of_birth=?, height_cm=?, weight_kg=?, goal=?
           WHERE user_id=?""",
        (body.name, body.date_of_birth.isoformat() if body.date_of_birth else None,
         body.height_cm, body.weight_kg, body.goal, uid),
    )
    db.commit()
    return body


@app.put("/api/profile/theme")
def put_profile_theme(body: ProfileTheme, uid: UID, db: DB):
    db.execute("UPDATE profiles SET theme=? WHERE user_id=?", (body.theme, uid))
    db.commit()
    return body


def load_settings(db: sqlite3.Connection, uid: int) -> dict:
    r = dict(db.execute(
        """SELECT unit, auto_advance, automatic_rest_timer, load_previous_data
           FROM settings WHERE user_id=?""",
        (uid,),
    ).fetchone())
    r["auto_advance"] = bool(r["auto_advance"])
    r["automatic_rest_timer"] = bool(r["automatic_rest_timer"])
    r["load_previous_data"] = bool(r["load_previous_data"])
    return r


@app.get("/api/settings")
def get_settings(uid: UID, db: DB):
    return load_settings(db, uid)


@app.put("/api/settings")
def put_settings(body: Settings, uid: UID, db: DB):
    db.execute(
        """UPDATE settings SET unit=COALESCE(?, unit),
               auto_advance=COALESCE(?, auto_advance),
               automatic_rest_timer=COALESCE(?, automatic_rest_timer),
               load_previous_data=COALESCE(?, load_previous_data)
           WHERE user_id=?""",
        (
            body.unit,
            int(body.auto_advance) if body.auto_advance is not None else None,
            int(body.automatic_rest_timer) if body.automatic_rest_timer is not None else None,
            int(body.load_previous_data) if body.load_previous_data is not None else None,
            uid,
        ),
    )
    db.commit()
    return load_settings(db, uid)


# ---------- workouts ----------
class WorkoutCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    group_id: int


class WorkoutUpdate(WorkoutCreate):
    position: int = Field(ge=0, le=1000)


class PlanExerciseIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    muscle_group: str = Field("", max_length=100)
    muscle: str = Field("", max_length=100)
    description: str = Field("", max_length=4000)
    position: int = Field(0, ge=0, le=1000)
    workout_id: int | None = None


class WorkoutGroupIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class WorkoutGroupUpdate(WorkoutGroupIn):
    position: int = Field(ge=0, le=1000)


class WorkoutGroupVisibility(BaseModel):
    is_public: bool


class WorkoutSessionStart(BaseModel):
    workout_id: int
    performed_on: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")


def session_duration_seconds(started_at: str, ended_at: str | None) -> int:
    start = datetime.fromisoformat(started_at)
    end = datetime.fromisoformat(ended_at) if ended_at else datetime.now(timezone.utc)
    return max(0, int((end - start).total_seconds()))


def session_response(row: sqlite3.Row, rest_seconds: int = 0) -> dict:
    return {
        "id": row["id"],
        "workout_id": row["workout_id"],
        "workout_name": row["workout_name"],
        "group_name": row["group_name"] or "",
        "date": row["performed_on"],
        "started_at": row["started_at"],
        "ended_at": row["ended_at"],
        "duration_seconds": session_duration_seconds(row["started_at"], row["ended_at"]),
        "rest_seconds": rest_seconds,
    }


@app.get("/api/workout-sessions/active")
def active_workout_session(uid: UID, db: DB):
    row = db.execute(
        """SELECT s.id, s.workout_id, s.performed_on, s.started_at, s.ended_at,
                  w.name AS workout_name, g.name AS group_name
           FROM workout_sessions s
           JOIN workouts w ON w.id=s.workout_id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           WHERE s.user_id=? AND s.ended_at IS NULL""",
        (uid,),
    ).fetchone()
    if not row:
        return None
    rest_seconds = db.execute(
        "SELECT COALESCE(SUM(rest_seconds), 0) FROM workout_sets WHERE session_id=?",
        (row["id"],),
    ).fetchone()[0]
    return session_response(row, rest_seconds)


@app.post("/api/workout-sessions", status_code=201)
def start_workout_session(body: WorkoutSessionStart, uid: UID, db: DB):
    try:
        parsed_date = date.fromisoformat(body.performed_on)
    except ValueError:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if parsed_date.isoformat() != body.performed_on:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if not db.execute(
        "SELECT 1 FROM workouts WHERE id=? AND user_id=? AND active=1",
        (body.workout_id, uid),
    ).fetchone():
        raise HTTPException(404, "Workout not found")
    if db.execute(
        "SELECT 1 FROM workout_sessions WHERE user_id=? AND ended_at IS NULL",
        (uid,),
    ).fetchone():
        raise HTTPException(409, "End the active workout session before starting another")
    started_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    try:
        cur = db.execute(
            """INSERT INTO workout_sessions(user_id, workout_id, performed_on, started_at)
               VALUES(?,?,?,?)""",
            (uid, body.workout_id, body.performed_on, started_at),
        )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "A workout session is already active")
    db.commit()
    row = db.execute(
        """SELECT s.id, s.workout_id, s.performed_on, s.started_at, s.ended_at,
                  w.name AS workout_name, g.name AS group_name
           FROM workout_sessions s
           JOIN workouts w ON w.id=s.workout_id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           WHERE s.id=? AND s.user_id=?""",
        (cur.lastrowid, uid),
    ).fetchone()
    return session_response(row)


@app.post("/api/workout-sessions/{session_id}/end")
def end_workout_session(session_id: int, uid: UID, db: DB):
    db.execute("BEGIN IMMEDIATE")
    row = db.execute(
        """SELECT s.id, s.workout_id, s.performed_on, s.started_at, s.ended_at,
                  w.name AS workout_name, g.name AS group_name
           FROM workout_sessions s
           JOIN workouts w ON w.id=s.workout_id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           WHERE s.id=? AND s.user_id=?""",
        (session_id, uid),
    ).fetchone()
    if not row:
        db.rollback()
        raise HTTPException(404, "Workout session not found")
    if row["ended_at"] is not None:
        db.rollback()
        raise HTTPException(409, "Workout session has already ended")
    ended_at = datetime.now(timezone.utc).isoformat(timespec="seconds")
    db.execute(
        "UPDATE workout_sessions SET ended_at=? WHERE id=? AND user_id=?",
        (ended_at, session_id, uid),
    )
    db.commit()
    result = dict(row)
    result["ended_at"] = ended_at
    rest_seconds = db.execute(
        "SELECT COALESCE(SUM(rest_seconds), 0) FROM workout_sets WHERE session_id=?",
        (session_id,),
    ).fetchone()[0]
    return session_response(result, rest_seconds)


@app.get("/api/workout-groups")
def list_workout_groups(uid: UID, db: DB):
    rows = db.execute(
        """SELECT g.id, g.name, g.position, g.is_public, COUNT(w.id) AS workout_count
           FROM workout_groups g LEFT JOIN workouts w
             ON w.group_id=g.id AND w.active=1
           WHERE g.user_id=? AND g.active=1
           GROUP BY g.id ORDER BY g.position, g.id""",
        (uid,),
    ).fetchall()
    return [{**dict(row), "is_public": bool(row["is_public"])} for row in rows]


@app.get("/api/public/workout-groups")
def list_public_workout_groups(uid: UID, db: DB):
    rows = db.execute(
        """SELECT g.id, g.name,
                  COUNT(DISTINCT w.id) AS workout_count,
                  COUNT(e.id) AS exercise_count
           FROM workout_groups g
           LEFT JOIN workouts w
             ON w.group_id=g.id AND w.user_id=g.user_id AND w.active=1
           LEFT JOIN plan_exercises e ON e.workout_id=w.id AND e.active=1
           WHERE g.is_public=1 AND g.active=1 AND g.user_id!=?
           GROUP BY g.id ORDER BY g.name COLLATE NOCASE, g.id""",
        (uid,),
    ).fetchall()
    return [dict(row) for row in rows]


@app.patch("/api/workout-groups/{group_id}/visibility")
def set_workout_group_visibility(
    group_id: int, body: WorkoutGroupVisibility, uid: UID, db: DB
):
    cur = db.execute(
        """UPDATE workout_groups SET is_public=?
           WHERE id=? AND user_id=? AND active=1""",
        (int(body.is_public), group_id, uid),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "Workout group not found")
    db.commit()
    return {"id": group_id, "is_public": body.is_public}


@app.post("/api/public/workout-groups/{group_id}/import", status_code=201)
def import_public_workout_group(group_id: int, uid: UID, db: DB):
    db.execute("BEGIN IMMEDIATE")
    source = db.execute(
        """SELECT id, user_id, name FROM workout_groups
           WHERE id=? AND is_public=1 AND active=1 AND user_id!=?""",
        (group_id, uid),
    ).fetchone()
    if not source:
        raise HTTPException(404, "Public workout group not found")

    name = source["name"]
    existing_names = {
        row["name"].casefold()
        for row in db.execute(
            "SELECT name FROM workout_groups WHERE user_id=? AND active=1", (uid,)
        )
    }
    if name.casefold() in existing_names:
        base_name = f"{name[:68].rstrip()} (imported)"
        name = base_name
        suffix = 2
        while name.casefold() in existing_names:
            marker = f" (imported {suffix})"
            name = f"{source['name'][:80 - len(marker)].rstrip()}{marker}"
            suffix += 1

    position = db.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM workout_groups WHERE user_id=? AND active=1",
        (uid,),
    ).fetchone()[0]
    group_id_new = create_workout_group(db, uid, name, position)
    source_workouts = db.execute(
        """SELECT id, name, position FROM workouts
           WHERE group_id=? AND user_id=? AND active=1 ORDER BY position, id""",
        (source["id"], source["user_id"]),
    ).fetchall()
    for workout in source_workouts:
        workout_id_new = db.execute(
            """INSERT INTO workouts(user_id, name, position, group_id)
               VALUES(?,?,?,?)""",
            (uid, workout["name"], workout["position"], group_id_new),
        ).lastrowid
        exercises = db.execute(
            """SELECT name, muscle_group, muscle, description, position
               FROM plan_exercises WHERE workout_id=? AND active=1
               ORDER BY position, id""",
            (workout["id"],),
        ).fetchall()
        db.executemany(
            """INSERT INTO plan_exercises(
                   workout_id, name, muscle_group, muscle, description, position
               ) VALUES(?,?,?,?,?,?)""",
            [
                (
                    workout_id_new, exercise["name"], exercise["muscle_group"],
                    exercise["muscle"], exercise["description"], exercise["position"],
                )
                for exercise in exercises
            ],
        )
    db.commit()
    return {
        "id": group_id_new,
        "name": name,
        "position": position,
        "is_public": False,
        "workout_count": len(source_workouts),
    }


@app.post("/api/workout-groups", status_code=201)
def add_workout_group(body: WorkoutGroupIn, uid: UID, db: DB):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Group name cannot be empty")
    position = db.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM workout_groups WHERE user_id=? AND active=1",
        (uid,),
    ).fetchone()[0]
    try:
        group_id = create_workout_group(db, uid, name, position)
    except sqlite3.IntegrityError:
        raise HTTPException(409, "A group with that name already exists")
    db.commit()
    return {"id": group_id, "name": name, "position": position, "workout_count": 0}


@app.put("/api/workout-groups/{group_id}")
def update_workout_group(group_id: int, body: WorkoutGroupUpdate, uid: UID, db: DB):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Group name cannot be empty")
    try:
        cur = db.execute(
            """UPDATE workout_groups SET name=?, position=?
               WHERE id=? AND user_id=? AND active=1""",
            (name, body.position, group_id, uid),
        )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "A group with that name already exists")
    if cur.rowcount == 0:
        raise HTTPException(404, "Workout group not found")
    db.commit()
    return {"id": group_id, "name": name, "position": body.position}


@app.delete("/api/workout-groups/{group_id}", status_code=204)
def delete_workout_group(group_id: int, uid: UID, db: DB):
    group = db.execute(
        "SELECT id FROM workout_groups WHERE id=? AND user_id=? AND active=1",
        (group_id, uid),
    ).fetchone()
    if not group:
        raise HTTPException(404, "Workout group not found")
    if db.execute(
        "SELECT 1 FROM workouts WHERE group_id=? AND active=1 LIMIT 1",
        (group_id,),
    ).fetchone():
        raise HTTPException(409, "Move or remove this group's workouts before deleting it")
    db.execute("UPDATE workout_groups SET active=0 WHERE id=?", (group_id,))
    db.commit()


@app.get("/api/workouts")
def list_workouts(uid: UID, db: DB):
    rows = db.execute(
        """SELECT w.id, w.name, w.position, w.group_id, g.name AS group_name,
                  COUNT(e.id) AS exercise_count
           FROM workouts w LEFT JOIN plan_exercises e ON e.workout_id=w.id AND e.active=1
           JOIN workout_groups g ON g.id=w.group_id
           WHERE w.user_id=? AND w.active=1 AND g.active=1
           GROUP BY w.id ORDER BY g.position, w.position, w.id""",
        (uid,),
    ).fetchall()
    return [dict(row) for row in rows]


@app.post("/api/workouts", status_code=201)
def create_workout(body: WorkoutCreate, uid: UID, db: DB):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Workout name cannot be empty")
    if not db.execute(
        "SELECT 1 FROM workout_groups WHERE id=? AND user_id=? AND active=1",
        (body.group_id, uid),
    ).fetchone():
        raise HTTPException(404, "Workout group not found")
    position = db.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM workouts WHERE group_id=? AND active=1",
        (body.group_id,),
    ).fetchone()[0]
    try:
        cur = db.execute(
            "INSERT INTO workouts(user_id, name, position, group_id) VALUES(?,?,?,?)",
            (uid, name, position, body.group_id),
        )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "A workout with that name already exists")
    db.commit()
    return {
        "id": cur.lastrowid, "name": name, "position": position,
        "group_id": body.group_id, "exercise_count": 0,
    }


@app.put("/api/workouts/{workout_id}")
def update_workout(workout_id: int, body: WorkoutUpdate, uid: UID, db: DB):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Workout name cannot be empty")
    if not db.execute(
        "SELECT 1 FROM workout_groups WHERE id=? AND user_id=? AND active=1",
        (body.group_id, uid),
    ).fetchone():
        raise HTTPException(404, "Workout group not found")
    try:
        cur = db.execute(
            """UPDATE workouts SET name=?, position=?, group_id=?
               WHERE id=? AND user_id=? AND active=1""",
            (name, body.position, body.group_id, workout_id, uid),
        )
    except sqlite3.IntegrityError:
        raise HTTPException(409, "A workout with that name already exists")
    if cur.rowcount == 0:
        raise HTTPException(404, "Workout not found")
    db.commit()
    return {"id": workout_id, "name": name, "position": body.position}


@app.delete("/api/workouts/{workout_id}", status_code=204)
def delete_workout(workout_id: int, uid: UID, db: DB):
    cur = db.execute(
        "UPDATE workouts SET active=0 WHERE id=? AND user_id=? AND active=1",
        (workout_id, uid),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "Workout not found")
    db.execute("UPDATE plan_exercises SET active=0 WHERE workout_id=?", (workout_id,))
    db.commit()


@app.post("/api/workouts/{workout_id}/exercises", status_code=201)
def create_plan_exercise(workout_id: int, body: PlanExerciseIn, uid: UID, db: DB):
    workout = db.execute(
        "SELECT id FROM workouts WHERE id=? AND user_id=? AND active=1",
        (workout_id, uid),
    ).fetchone()
    if not workout:
        raise HTTPException(404, "Workout not found")
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Exercise name cannot be empty")
    position = db.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM plan_exercises WHERE workout_id=? AND active=1",
        (workout_id,),
    ).fetchone()[0]
    cur = db.execute(
        """INSERT INTO plan_exercises(workout_id, name, muscle_group, muscle, description, position)
           VALUES(?,?,?,?,?,?)""",
        (workout_id, name, body.muscle_group.strip(), body.muscle.strip(),
         body.description.strip(), position),
    )
    db.commit()
    return {"id": cur.lastrowid}


@app.put("/api/plan-exercises/{exercise_id}")
def update_plan_exercise(exercise_id: int, body: PlanExerciseIn, uid: UID, db: DB):
    name = body.name.strip()
    if not name:
        raise HTTPException(422, "Exercise name cannot be empty")
    existing = db.execute(
        """SELECT e.workout_id FROM plan_exercises e JOIN workouts w ON w.id=e.workout_id
           WHERE e.id=? AND e.active=1 AND w.user_id=? AND w.active=1""",
        (exercise_id, uid),
    ).fetchone()
    if not existing:
        raise HTTPException(404, "Exercise not found")
    workout_id = body.workout_id if body.workout_id is not None else existing["workout_id"]
    if not db.execute(
        "SELECT 1 FROM workouts WHERE id=? AND user_id=? AND active=1",
        (workout_id, uid),
    ).fetchone():
        raise HTTPException(404, "Workout not found")
    position = body.position
    if workout_id != existing["workout_id"]:
        position = db.execute(
            "SELECT COALESCE(MAX(position), -1) + 1 FROM plan_exercises WHERE workout_id=? AND active=1",
            (workout_id,),
        ).fetchone()[0]
    cur = db.execute(
        """UPDATE plan_exercises
           SET workout_id=?, name=?, muscle_group=?, muscle=?, description=?, position=?
           WHERE id=? AND active=1""",
        (workout_id, name, body.muscle_group.strip(), body.muscle.strip(),
         body.description.strip(), position, exercise_id),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "Exercise not found")
    db.commit()
    return {"id": exercise_id}


@app.delete("/api/plan-exercises/{exercise_id}", status_code=204)
def delete_plan_exercise(exercise_id: int, uid: UID, db: DB):
    cur = db.execute(
        """UPDATE plan_exercises SET active=0
           WHERE id=? AND active=1 AND workout_id IN
             (SELECT id FROM workouts WHERE user_id=? AND active=1)""",
        (exercise_id, uid),
    )
    if cur.rowcount == 0:
        raise HTTPException(404, "Exercise not found")
    db.commit()


@app.get("/api/workouts/default")
def default_workout(uid: UID, db: DB, today: str):
    s = load_settings(db, uid)
    order = [row["id"] for row in db.execute(
        """SELECT w.id FROM workouts w
           JOIN workout_groups g ON g.id=w.group_id
           WHERE w.user_id=? AND w.active=1 AND g.active=1
           ORDER BY g.position, g.id, w.position, w.id""",
        (uid,),
    )]
    if not order:
        raise HTTPException(409, "Create a workout before logging exercises")
    last = db.execute(
        """SELECT s.workout_id, s.performed_on FROM workout_sets s
           JOIN workouts w ON w.id=s.workout_id
           WHERE s.user_id=? AND w.active=1 ORDER BY s.id DESC LIMIT 1""",
        (uid,),
    ).fetchone()
    pick = order[0]
    if last and s["auto_advance"] and last["workout_id"] in order:
        cur = last["workout_id"]
        # same calendar day: stay on it; a later day: move to the next workout in the cycle
        pick = cur if last["performed_on"] >= today else order[(order.index(cur) + 1) % len(order)]
    group_id = db.execute(
        "SELECT group_id FROM workouts WHERE id=?", (pick,)
    ).fetchone()["group_id"]
    return {"workout_id": pick, "group_id": group_id}


@app.get("/api/workouts/{workout_id}/exercises")
def workout_exercises(workout_id: int, uid: UID, db: DB, today: str | None = None):
    if not db.execute(
        "SELECT 1 FROM workouts WHERE id=? AND user_id=? AND active=1",
        (workout_id, uid),
    ).fetchone():
        raise HTTPException(404, "Workout not found")
    rows = db.execute(
        """SELECT e.id, e.workout_id, e.name, e.muscle_group, e.muscle, e.description, e.position,
                  (SELECT COUNT(*) FROM workout_sets s WHERE s.plan_exercise_id=e.id
                   AND s.user_id=? AND s.performed_on=?) AS sets_today
           FROM plan_exercises e
           WHERE e.workout_id=? AND e.active=1 ORDER BY e.position, e.id""",
        (uid, today, workout_id),
    ).fetchall()
    return [dict(r) for r in rows]


# ---------- exercise detail & logging ----------
def to_unit(kg: float, unit: str) -> float:
    return kg if unit == "kg" else kg * LB


def e1rm(r: sqlite3.Row) -> tuple[float, int]:
    return (r["weight_kg"] * (1 + r["reps"] / 30), r["reps"])


@app.get("/api/exercises/{ex_id}")
def exercise(ex_id: int, uid: UID, db: DB, today: str):
    ex = db.execute(
        """SELECT e.*, w.name AS workout_name, g.name AS group_name
           FROM plan_exercises e JOIN workouts w ON w.id=e.workout_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE e.id=? AND w.user_id=?""",
        (ex_id, uid),
    ).fetchone()
    if not ex:
        raise HTTPException(404, "Exercise not found")
    unit = load_settings(db, uid)["unit"]
    rows = db.execute(
        """SELECT s.*, w.name AS session_name, g.name AS session_group_name
           FROM workout_sets s
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           JOIN workouts owner_workout ON owner_workout.id=e.workout_id
             AND owner_workout.user_id=s.user_id
           JOIN workouts w ON w.id=s.workout_id AND w.user_id=s.user_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE s.user_id=? AND e.name=? COLLATE NOCASE
           ORDER BY s.performed_on DESC, s.workout_id, s.set_no, s.id""",
        (uid, ex["name"]),
    ).fetchall()
    best = max(rows, key=e1rm, default=None)

    def fmt(r: sqlite3.Row) -> dict:
        return {"id": r["id"], "set_no": r["set_no"], "reps": r["reps"], "date": r["performed_on"],
                "weight": to_unit(r["weight_kg"], unit), "rest_seconds": r["rest_seconds"],
                "is_best": best is not None and r["id"] == best["id"]}

    photos = db.execute(
        """SELECT p.id, p.performed_on AS date, p.caption,
                  w.id AS session_id, w.name AS session_name, g.name AS session_group_name
           FROM exercise_photos p
           JOIN plan_exercises e ON e.id=p.plan_exercise_id
           JOIN workouts w ON w.id=e.workout_id AND w.user_id=p.user_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE p.user_id=? AND e.name=? COLLATE NOCASE
           ORDER BY p.performed_on DESC, w.id, p.created_at DESC""",
        (uid, ex["name"]),
    ).fetchall()
    history: dict[tuple[str, int], dict] = {}

    def history_entry(performed_on: str, workout_id: int, workout_name: str, group_name: str) -> dict:
        return history.setdefault((performed_on, workout_id), {
            "date": performed_on,
            "workout_id": workout_id,
            "workout_name": workout_name,
            "group_name": group_name,
            "sets": [],
            "photos": [],
        })

    for photo in photos:
        if photo["date"] != today:
            history_entry(
                photo["date"], photo["session_id"], photo["session_name"], photo["session_group_name"]
            )["photos"].append({"id": photo["id"], "caption": photo["caption"]})
    for r in rows:
        if r["performed_on"] != today:
            history_entry(
                r["performed_on"], r["workout_id"], r["session_name"], r["session_group_name"]
            )["sets"].append(fmt(r))
    return {
        "id": ex["id"], "name": ex["name"], "workout_name": ex["workout_name"],
        "group_name": ex["group_name"],
        "muscle_group": ex["muscle_group"], "muscle": ex["muscle"], "description": ex["description"],
        "unit": unit,
        "images": {"muscle": f"/images/muscles/{slug(ex['muscle'])}.jpg",
                   "exercise": f"/images/exercises/{slug(ex['name'])}.jpg"},
        "today": [fmt(r) for r in rows if r["performed_on"] == today],
        "today_photos": [
            {"id": photo["id"], "caption": photo["caption"]}
            for photo in photos if photo["date"] == today
        ],
        "history": sorted(
            history.values(),
            key=lambda entry: (entry["date"], entry["workout_id"]),
            reverse=True,
        ),
        "best": fmt(best) if best else None,
    }


@app.get("/api/history")
def exercise_history(uid: UID, db: DB):
    unit = load_settings(db, uid)["unit"]
    total_volume_kg = db.execute(
        "SELECT COALESCE(SUM(weight_kg * reps), 0) FROM workout_sets WHERE user_id=?",
        (uid,),
    ).fetchone()[0]
    total_rest_seconds = db.execute(
        "SELECT COALESCE(SUM(rest_seconds), 0) FROM workout_sets WHERE user_id=?",
        (uid,),
    ).fetchone()[0]
    workout_sessions = db.execute(
        "SELECT started_at, ended_at FROM workout_sessions WHERE user_id=?",
        (uid,),
    ).fetchall()
    rows = db.execute(
        """SELECT (SELECT MIN(e2.id) FROM plan_exercises e2
                    JOIN workouts w2 ON w2.id=e2.workout_id
                    WHERE w2.user_id=s.user_id AND e2.name=e.name COLLATE NOCASE) AS id,
                  MIN(e.name) AS name, s.performed_on AS date,
                  MAX(s.weight_kg) AS max_weight_kg,
                  MAX(s.reps) AS max_reps,
                  SUM(COALESCE(s.weight_kg, 0) * s.reps) AS volume_kg
           FROM workout_sets s
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           JOIN workouts w ON w.id=e.workout_id AND w.user_id=s.user_id
           WHERE s.user_id=?
           GROUP BY e.name COLLATE NOCASE, s.performed_on
           ORDER BY e.name COLLATE NOCASE, s.performed_on""",
        (uid,),
    ).fetchall()
    exercises: dict[int, dict] = {}
    daily_volume: dict[str, float] = {}
    for row in rows:
        daily_volume[row["date"]] = daily_volume.get(row["date"], 0) + to_unit(row["volume_kg"], unit)
        exercise = exercises.setdefault(row["id"], {
            "id": row["id"],
            "name": row["name"],
            "total_volume": 0,
            "history": [],
        })
        exercise["total_volume"] += to_unit(row["volume_kg"], unit)
        max_weight_kg = row["max_weight_kg"]
        exercise["history"].append({
            "date": row["date"],
            "max_weight": to_unit(max_weight_kg, unit) if max_weight_kg is not None else 0,
            "max_reps": row["max_reps"],
        })
    return {
        "unit": unit,
        "total_volume": to_unit(total_volume_kg, unit),
        "total_session_seconds": sum(
            session_duration_seconds(row["started_at"], row["ended_at"])
            for row in workout_sessions
        ),
        "total_rest_seconds": total_rest_seconds,
        "daily_volume": [
            {"date": performed_on, "volume": volume}
            for performed_on, volume in sorted(daily_volume.items(), reverse=True)
        ],
        "exercises": list(exercises.values()),
    }


@app.get("/api/reports")
def workout_reports(uid: UID, db: DB):
    unit = load_settings(db, uid)["unit"]
    profile_name = db.execute(
        "SELECT name FROM profiles WHERE user_id=?",
        (uid,),
    ).fetchone()["name"]
    set_rows = db.execute(
        """SELECT s.performed_on AS date, s.plan_exercise_id AS exercise_id,
                  e.name AS exercise_name, e.muscle_group, e.muscle,
                  s.workout_id, w.name AS workout_name, g.name AS group_name,
                  s.set_no, s.reps, s.weight_kg, s.rest_seconds, s.session_id
           FROM workout_sets s
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           JOIN workouts w ON w.id=s.workout_id AND w.user_id=s.user_id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           WHERE s.user_id=?
           ORDER BY s.performed_on, s.workout_id, e.position, s.set_no, s.id""",
        (uid,),
    ).fetchall()
    plan_rows = db.execute(
        """SELECT e.id AS exercise_id, e.name AS exercise_name,
                  e.muscle_group, e.muscle, w.id AS workout_id,
                  w.name AS workout_name, g.name AS group_name
           FROM workouts w
           JOIN plan_exercises e ON e.workout_id=w.id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           WHERE w.user_id=? AND w.active=1 AND e.active=1
           ORDER BY g.position, w.position, e.position, e.id""",
        (uid,),
    ).fetchall()
    session_rows = db.execute(
        """SELECT s.id, s.performed_on, s.workout_id, s.started_at, s.ended_at,
                  w.name AS workout_name, g.name AS group_name,
                  COALESCE(SUM(ws.rest_seconds), 0) AS rest_seconds
           FROM workout_sessions s
           JOIN workouts w ON w.id=s.workout_id
           LEFT JOIN workout_groups g ON g.id=w.group_id
           LEFT JOIN workout_sets ws ON ws.session_id=s.id
           WHERE s.user_id=?
           GROUP BY s.id
           ORDER BY s.performed_on, s.id""",
        (uid,),
    ).fetchall()
    return {
        "name": profile_name,
        "unit": unit,
        "sets": [
            {
                "date": row["date"],
                "exercise_id": row["exercise_id"],
                "exercise_name": row["exercise_name"],
                "muscle_group": row["muscle_group"],
                "muscle": row["muscle"],
                "workout_id": row["workout_id"],
                "workout_name": row["workout_name"],
                "group_name": row["group_name"] or "",
                "set_no": row["set_no"],
                "reps": row["reps"],
                "weight": to_unit(row["weight_kg"], unit),
                "rest_seconds": row["rest_seconds"],
                "session_id": row["session_id"],
            }
            for row in set_rows
        ],
        "sessions": [session_response(row, row["rest_seconds"]) for row in session_rows],
        "plan": [
            {
                "exercise_id": row["exercise_id"],
                "exercise_name": row["exercise_name"],
                "muscle_group": row["muscle_group"],
                "muscle": row["muscle"],
                "workout_id": row["workout_id"],
                "workout_name": row["workout_name"],
                "group_name": row["group_name"] or "",
            }
            for row in plan_rows
        ],
    }


@app.get("/api/history/dates/{performed_on}")
def daily_workout_history(performed_on: str, uid: UID, db: DB):
    try:
        parsed_date = date.fromisoformat(performed_on)
    except ValueError:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if parsed_date.isoformat() != performed_on:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")

    unit = load_settings(db, uid)["unit"]
    daily_sessions = db.execute(
        """SELECT started_at, ended_at FROM workout_sessions
           WHERE user_id=? AND performed_on=?""",
        (uid, performed_on),
    ).fetchall()
    total_session_seconds = sum(
        session_duration_seconds(row["started_at"], row["ended_at"])
        for row in daily_sessions
    )
    total_rest_seconds = db.execute(
        """SELECT COALESCE(SUM(rest_seconds), 0) FROM workout_sets
           WHERE user_id=? AND performed_on=?""",
        (uid, performed_on),
    ).fetchone()[0]
    rows = db.execute(
        """SELECT s.id, s.set_no, s.reps, s.weight_kg, s.rest_seconds, s.session_id,
                  ws.started_at, ws.ended_at,
                  w.id AS workout_id, w.name AS workout_name,
                  g.name AS group_name, e.id AS exercise_id, e.name AS exercise_name
           FROM workout_sets s
           JOIN workouts w ON w.id=s.workout_id
           JOIN workout_groups g ON g.id=w.group_id
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           LEFT JOIN workout_sessions ws ON ws.id=s.session_id
           WHERE s.user_id=? AND s.performed_on=?
           ORDER BY g.position, w.position, w.id, e.position, e.id, s.set_no""",
        (uid, performed_on),
    ).fetchall()
    best_by_exercise: dict[str, sqlite3.Row] = {}
    exercise_names = {row["exercise_name"].casefold(): row["exercise_name"] for row in rows}
    if exercise_names:
        placeholders = ",".join("?" for _ in exercise_names)
        all_sets = db.execute(
            f"""SELECT s.id, s.reps, s.weight_kg, e.name AS exercise_name
                FROM workout_sets s
                JOIN plan_exercises e ON e.id=s.plan_exercise_id
                JOIN workouts owner_workout ON owner_workout.id=e.workout_id
                  AND owner_workout.user_id=s.user_id
                JOIN workouts w ON w.id=s.workout_id AND w.user_id=s.user_id
                WHERE s.user_id=? AND e.name COLLATE NOCASE IN ({placeholders})
                ORDER BY s.performed_on DESC, s.workout_id, s.set_no, s.id""",
            (uid, *exercise_names.values()),
        ).fetchall()
        for row in all_sets:
            key = row["exercise_name"].casefold()
            if key not in best_by_exercise or e1rm(row) > e1rm(best_by_exercise[key]):
                best_by_exercise[key] = row

    profile = db.execute("SELECT name FROM profiles WHERE user_id=?", (uid,)).fetchone()
    workouts: dict[str, dict] = {}
    total_volume = 0
    for row in rows:
        weight = to_unit(row["weight_kg"], unit)
        volume = weight * row["reps"]
        total_volume += volume
        session_key = (
            f"session:{row['session_id']}" if row["session_id"] is not None
            else f"legacy:{row['workout_id']}"
        )
        workout = workouts.setdefault(session_key, {
            "id": row["session_id"] if row["session_id"] is not None else -row["workout_id"],
            "session_id": row["session_id"],
            "name": row["workout_name"],
            "group_name": row["group_name"],
            "volume": 0,
            "duration_seconds": (
                session_duration_seconds(row["started_at"], row["ended_at"])
                if row["started_at"] is not None else None
            ),
            "rest_seconds": 0,
            "exercises": {},
        })
        workout["volume"] += volume
        workout["rest_seconds"] += row["rest_seconds"] or 0
        exercise = workout["exercises"].setdefault(row["exercise_id"], {
            "id": row["exercise_id"],
            "name": row["exercise_name"],
            "volume": 0,
            "sets": [],
        })
        exercise["volume"] += volume
        exercise["sets"].append({
            "id": row["id"],
            "set_no": row["set_no"],
            "reps": row["reps"],
            "weight": weight,
            "rest_seconds": row["rest_seconds"],
            "is_best": best_by_exercise[row["exercise_name"].casefold()]["id"] == row["id"],
        })

    return {
        "date": performed_on,
        "name": profile["name"],
        "unit": unit,
        "total_volume": total_volume,
        "total_session_seconds": total_session_seconds,
        "total_rest_seconds": total_rest_seconds,
        "workouts": [
            {
                **workout,
                "exercises": list(workout["exercises"].values()),
            }
            for workout in workouts.values()
        ],
    }


@app.get("/api/history/exercises/{exercise_id}")
def exercise_history_detail(exercise_id: int, uid: UID, db: DB):
    exercise = db.execute(
        """SELECT e.id, e.name, e.muscle FROM plan_exercises e
           JOIN workouts w ON w.id=e.workout_id
           WHERE e.id=? AND w.user_id=?""",
        (exercise_id, uid),
    ).fetchone()
    if not exercise:
        raise HTTPException(404, "Exercise not found")
    unit = load_settings(db, uid)["unit"]
    rows = db.execute(
        """SELECT s.id, s.performed_on, s.set_no, s.reps, s.weight_kg, s.rest_seconds,
                  w.id AS workout_id, w.name AS workout_name, g.name AS group_name
           FROM workout_sets s
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           JOIN workouts w ON w.id=s.workout_id AND w.user_id=s.user_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE s.user_id=? AND e.name=? COLLATE NOCASE
           ORDER BY s.performed_on DESC, s.set_no, s.id""",
        (uid, exercise["name"]),
    ).fetchall()
    best = max(rows, key=e1rm, default=None)
    total_volume = sum(to_unit(row["weight_kg"], unit) * row["reps"] for row in rows)
    history: dict[str, dict] = {}
    for row in rows:
        day = history.setdefault(
            row["performed_on"], {"sets": [], "photos": [], "volume": 0, "sessions": []}
        )
        if not any(session["workout_id"] == row["workout_id"] for session in day["sessions"]):
            day["sessions"].append({
                "workout_id": row["workout_id"],
                "workout_name": row["workout_name"],
                "group_name": row["group_name"],
            })
        day["volume"] += to_unit(row["weight_kg"], unit) * row["reps"]
        day["sets"].append({
            "id": row["id"],
            "set_no": row["set_no"],
            "reps": row["reps"],
            "weight": to_unit(row["weight_kg"], unit),
            "rest_seconds": row["rest_seconds"],
            "is_best": best is not None and row["id"] == best["id"],
        })
    photos = db.execute(
        """SELECT p.id, p.performed_on, p.caption,
                  w.id AS workout_id, w.name AS workout_name, g.name AS group_name
           FROM exercise_photos p
           JOIN plan_exercises e ON e.id=p.plan_exercise_id
           JOIN workouts w ON w.id=e.workout_id AND w.user_id=p.user_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE p.user_id=? AND e.name=? COLLATE NOCASE
           ORDER BY p.performed_on DESC, p.created_at DESC""",
        (uid, exercise["name"]),
    ).fetchall()
    for photo in photos:
        day = history.setdefault(
            photo["performed_on"], {"sets": [], "photos": [], "volume": 0, "sessions": []}
        )
        if not any(session["workout_id"] == photo["workout_id"] for session in day["sessions"]):
            day["sessions"].append({
                "workout_id": photo["workout_id"],
                "workout_name": photo["workout_name"],
                "group_name": photo["group_name"],
            })
        day["photos"].append({
            "id": photo["id"],
            "caption": photo["caption"],
        })
    return {
        "id": exercise["id"],
        "name": exercise["name"],
        "images": {
            "muscle": f"/images/muscles/{slug(exercise['muscle'])}.jpg",
            "exercise": f"/images/exercises/{slug(exercise['name'])}.jpg",
        },
        "unit": unit,
        "total_volume": total_volume,
        "history": [
            {"date": performed_on, **entry}
            for performed_on, entry in sorted(history.items(), reverse=True)
        ],
    }


@app.get("/api/history/workouts/{workout_id}")
def workout_history_detail(workout_id: int, uid: UID, db: DB):
    workout = db.execute(
        "SELECT id, name FROM workouts WHERE id=? AND user_id=?",
        (workout_id, uid),
    ).fetchone()
    if not workout:
        raise HTTPException(404, "Workout not found")
    unit = load_settings(db, uid)["unit"]
    rows = db.execute(
        """SELECT s.id, e.id AS exercise_id, e.name AS exercise_name,
                  s.performed_on, s.set_no, s.reps, s.weight_kg, s.rest_seconds
           FROM workout_sets s
           JOIN plan_exercises e ON e.id=s.plan_exercise_id
           WHERE s.user_id=? AND s.workout_id=?
           ORDER BY s.performed_on DESC, e.position, e.id, s.set_no""",
        (uid, workout_id),
    ).fetchall()
    total_volume = sum(to_unit(row["weight_kg"], unit) * row["reps"] for row in rows)
    dates: dict[str, dict[int, dict]] = {}
    for row in rows:
        date_entry = dates.setdefault(row["performed_on"], {})
        exercise = date_entry.setdefault(row["exercise_id"], {
            "id": row["exercise_id"],
            "name": row["exercise_name"],
            "sets": [],
            "volume": 0,
        })
        exercise["volume"] += to_unit(row["weight_kg"], unit) * row["reps"]
        exercise["sets"].append({
            "id": row["id"],
            "set_no": row["set_no"],
            "reps": row["reps"],
            "weight": to_unit(row["weight_kg"], unit),
            "rest_seconds": row["rest_seconds"],
        })
    history = []
    for performed_on, exercises in dates.items():
        exercise_list = list(exercises.values())
        history.append({
            "date": performed_on,
            "volume": sum(exercise["volume"] for exercise in exercise_list),
            "exercises": exercise_list,
        })
    return {
        "id": workout["id"],
        "name": workout["name"],
        "unit": unit,
        "total_volume": total_volume,
        "history": history,
    }


@app.post("/api/exercises/{ex_id}/photos", status_code=201)
async def upload_exercise_photo(
    ex_id: int,
    uid: UID,
    db: DB,
    request: Request,
    performed_on: str,
    caption: str = "",
):
    exercise = db.execute(
        """SELECT e.name AS exercise_name, w.name AS workout_name, g.name AS group_name
           FROM plan_exercises e
           JOIN workouts w ON w.id=e.workout_id
           JOIN workout_groups g ON g.id=w.group_id
           WHERE e.id=? AND w.user_id=?""",
        (ex_id, uid),
    ).fetchone()
    if not exercise:
        raise HTTPException(404, "Exercise not found")
    try:
        parsed_date = date.fromisoformat(performed_on)
    except ValueError:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if parsed_date.isoformat() != performed_on:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if len(caption) > 500:
        raise HTTPException(422, "Caption must be 500 characters or fewer")

    media_type = request.headers.get("content-type", "").lower()
    photo_type = PHOTO_TYPES.get(media_type)
    if not photo_type:
        raise HTTPException(415, "Upload a JPEG, PNG, or WebP image")
    content_length = request.headers.get("content-length")
    if content_length:
        try:
            if int(content_length) > MAX_PHOTO_BYTES:
                raise HTTPException(413, "Image must be 10 MB or smaller")
        except ValueError:
            raise HTTPException(400, "Invalid Content-Length header")

    content = bytearray()
    async for chunk in request.stream():
        content.extend(chunk)
        if len(content) > MAX_PHOTO_BYTES:
            raise HTTPException(413, "Image must be 10 MB or smaller")
    if not photo_type[1](content):
        raise HTTPException(415, "The uploaded file does not match its image type")

    photo_id = uuid.uuid4().hex
    PHOTO_DIR.mkdir(parents=True, exist_ok=True)
    date_prefix = performed_on.replace("-", "")
    name_prefix = "_".join((
        date_prefix,
        slug(exercise["group_name"]),
        slug(exercise["workout_name"]),
        slug(exercise["exercise_name"]),
    ))
    sequence = 1
    while True:
        filename = f"{name_prefix}_{sequence:02d}{photo_type[0]}"
        photo_path = PHOTO_DIR / filename
        try:
            with photo_path.open("xb") as photo_file:
                photo_file.write(content)
            break
        except FileExistsError:
            sequence += 1
    try:
        db.execute(
            """INSERT INTO exercise_photos(
                   id, user_id, plan_exercise_id, performed_on, caption, filename, media_type
               ) VALUES(?,?,?,?,?,?,?)""",
            (photo_id, uid, ex_id, performed_on, caption.strip(), filename, media_type),
        )
        db.commit()
    except sqlite3.Error:
        photo_path.unlink(missing_ok=True)
        raise
    return {"id": photo_id, "date": performed_on, "caption": caption.strip()}


@app.get("/api/exercise-photos/{photo_id}/image")
def get_exercise_photo(photo_id: str, uid: UID, db: DB):
    photo = db.execute(
        "SELECT filename, media_type FROM exercise_photos WHERE id=? AND user_id=?",
        (photo_id, uid),
    ).fetchone()
    if not photo:
        raise HTTPException(404, "Photo not found")
    photo_path = photo_file(photo["filename"])
    if not photo_path.is_file():
        raise HTTPException(404, "Photo file not found")
    return FileResponse(
        photo_path,
        media_type=photo["media_type"],
        headers={"X-Content-Type-Options": "nosniff"},
    )


@app.delete("/api/exercise-photos/{photo_id}", status_code=204)
def delete_exercise_photo(photo_id: str, uid: UID, db: DB):
    photo = db.execute(
        "SELECT filename FROM exercise_photos WHERE id=? AND user_id=?",
        (photo_id, uid),
    ).fetchone()
    if not photo:
        raise HTTPException(404, "Photo not found")
    photo_path = photo_file(photo["filename"])
    db.execute("DELETE FROM exercise_photos WHERE id=? AND user_id=?", (photo_id, uid))
    db.commit()
    photo_path.unlink(missing_ok=True)


class SetIn(BaseModel):
    reps: int = Field(gt=0, le=1000)
    weight: float = Field(ge=0, le=2000)
    performed_on: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    rest_seconds: int | None = Field(None, ge=0)


class SetUpdate(SetIn):
    pass


@app.post("/api/exercises/{ex_id}/sets", status_code=201)
def log_set(ex_id: int, body: SetIn, uid: UID, db: DB):
    ex = db.execute(
        """SELECT e.workout_id FROM plan_exercises e
           JOIN workouts w ON w.id=e.workout_id
           WHERE e.id=? AND e.active=1 AND w.user_id=? AND w.active=1""",
        (ex_id, uid),
    ).fetchone()
    if not ex:
        raise HTTPException(404, "Exercise not found")
    active_session = db.execute(
        """SELECT id, workout_id, performed_on FROM workout_sessions
           WHERE user_id=? AND ended_at IS NULL""",
        (uid,),
    ).fetchone()
    if active_session and active_session["workout_id"] != ex["workout_id"]:
        raise HTTPException(409, "The active session is for a different workout")
    if active_session and active_session["performed_on"] != body.performed_on:
        raise HTTPException(409, "Logged set date must match the active session date")
    unit = load_settings(db, uid)["unit"]
    if active_session:
        n = db.execute(
            """SELECT COUNT(*) FROM workout_sets
               WHERE user_id=? AND plan_exercise_id=? AND session_id=?""",
            (uid, ex_id, active_session["id"]),
        ).fetchone()[0]
    else:
        n = db.execute(
            """SELECT COUNT(*) FROM workout_sets
               WHERE user_id=? AND plan_exercise_id=? AND performed_on=? AND session_id IS NULL""",
            (uid, ex_id, body.performed_on),
        ).fetchone()[0]
    kg = body.weight if unit == "kg" else body.weight / LB
    cur = db.execute(
        """INSERT INTO workout_sets(
               user_id, plan_exercise_id, workout_id, performed_on, set_no, reps,
               weight_kg, rest_seconds, session_id
           ) VALUES(?,?,?,?,?,?,?,?,?)""",
        (
            uid, ex_id, ex["workout_id"], body.performed_on, n + 1, body.reps,
            kg, body.rest_seconds, active_session["id"] if active_session else None,
        ),
    )
    db.commit()
    return {"id": cur.lastrowid}


@app.put("/api/sets/{set_id}")
def update_set(set_id: int, body: SetUpdate, uid: UID, db: DB):
    try:
        parsed_date = date.fromisoformat(body.performed_on)
    except ValueError:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")
    if parsed_date.isoformat() != body.performed_on:
        raise HTTPException(422, "Date must be a valid YYYY-MM-DD date")

    db.execute("BEGIN IMMEDIATE")
    existing = db.execute(
        """SELECT plan_exercise_id, workout_id, performed_on, session_id
           FROM workout_sets WHERE id=? AND user_id=?""",
        (set_id, uid),
    ).fetchone()
    if not existing:
        db.rollback()
        raise HTTPException(404, "Set not found")

    unit = load_settings(db, uid)["unit"]
    kg = body.weight if unit == "kg" else body.weight / LB
    date_changed = existing["performed_on"] != body.performed_on
    if "rest_seconds" in body.model_fields_set:
        db.execute(
            """UPDATE workout_sets
               SET reps=?, weight_kg=?, rest_seconds=?
               WHERE id=? AND user_id=?""",
            (body.reps, kg, body.rest_seconds, set_id, uid),
        )
    else:
        db.execute(
            """UPDATE workout_sets
               SET reps=?, weight_kg=?
               WHERE id=? AND user_id=?""",
            (body.reps, kg, set_id, uid),
        )
    if date_changed:
        exercise_ids = [
            row["plan_exercise_id"] for row in db.execute(
                """SELECT DISTINCT plan_exercise_id FROM workout_sets
                   WHERE user_id=? AND workout_id=? AND performed_on=? AND session_id IS ?""",
                (uid, existing["workout_id"], existing["performed_on"], existing["session_id"]),
            ).fetchall()
        ]
        db.execute(
            """UPDATE workout_sets SET performed_on=?
               WHERE user_id=? AND workout_id=? AND performed_on=? AND session_id IS ?""",
            (
                body.performed_on, uid, existing["workout_id"],
                existing["performed_on"], existing["session_id"],
            ),
        )
        if existing["session_id"] is not None:
            db.execute(
                "UPDATE workout_sessions SET performed_on=? WHERE id=? AND user_id=?",
                (body.performed_on, existing["session_id"], uid),
            )
        db.execute(
            """UPDATE exercise_photos SET performed_on=?
               WHERE user_id=? AND performed_on=? AND plan_exercise_id IN
                 (SELECT id FROM plan_exercises WHERE workout_id=?)""",
            (body.performed_on, uid, existing["performed_on"], existing["workout_id"]),
        )
        for exercise_id in exercise_ids:
            for performed_on in {existing["performed_on"], body.performed_on}:
                date_sets = db.execute(
                    """SELECT id FROM workout_sets
                       WHERE user_id=? AND plan_exercise_id=? AND performed_on=? AND session_id IS ?
                       ORDER BY set_no, id""",
                    (uid, exercise_id, performed_on, existing["session_id"]),
                ).fetchall()
                for index, row in enumerate(date_sets, 1):
                    db.execute("UPDATE workout_sets SET set_no=? WHERE id=?", (index, row["id"]))
    set_no = db.execute(
        "SELECT set_no FROM workout_sets WHERE id=?", (set_id,)
    ).fetchone()["set_no"]
    db.commit()
    return {"id": set_id, "set_no": set_no}


@app.delete("/api/sets/{set_id}", status_code=204)
def delete_set(set_id: int, uid: UID, db: DB):
    db.execute("DELETE FROM workout_sets WHERE id=? AND user_id=?", (set_id, uid))
    db.commit()


@app.get("/api/health")
def health():
    return {"ok": True}
