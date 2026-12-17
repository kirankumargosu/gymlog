import csv
import os
import re
import sqlite3
from pathlib import Path

DB_PATH = os.getenv("DB_PATH", "/home/kiran/data/gymlog.db")
CSV_PATH = Path(__file__).resolve().parent.parent / "data" / "workouts.csv"

SCHEMA = """
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS profiles(
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  name TEXT DEFAULT '', date_of_birth TEXT, height_cm REAL, weight_kg REAL, goal TEXT DEFAULT '',
  theme TEXT NOT NULL DEFAULT 'light', avatar_url TEXT);
CREATE TABLE IF NOT EXISTS settings(
  user_id INTEGER PRIMARY KEY REFERENCES users(id),
  unit TEXT NOT NULL DEFAULT 'kg', auto_advance INTEGER NOT NULL DEFAULT 1,
  automatic_rest_timer INTEGER NOT NULL DEFAULT 1,
  load_previous_data INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS workout_groups(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  is_public INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_groups_user_name
  ON workout_groups(user_id, name COLLATE NOCASE) WHERE active=1;
CREATE TABLE IF NOT EXISTS workouts(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  name TEXT NOT NULL, position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  group_id INTEGER REFERENCES workout_groups(id));
CREATE TABLE IF NOT EXISTS plan_exercises(
  id INTEGER PRIMARY KEY, workout_id INTEGER NOT NULL REFERENCES workouts(id),
  name TEXT NOT NULL, muscle_group TEXT NOT NULL DEFAULT '', muscle TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS workout_sets(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  plan_exercise_id INTEGER NOT NULL REFERENCES plan_exercises(id),
  workout_id INTEGER NOT NULL REFERENCES workouts(id),
  performed_on TEXT NOT NULL, set_no INTEGER NOT NULL, reps INTEGER NOT NULL, weight_kg REAL NOT NULL,
  rest_seconds INTEGER CHECK(rest_seconds >= 0),
  session_id INTEGER REFERENCES workout_sessions(id));
CREATE TABLE IF NOT EXISTS workout_sessions(
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  workout_id INTEGER NOT NULL REFERENCES workouts(id),
  performed_on TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT);
CREATE INDEX IF NOT EXISTS idx_workout_sets_user_ex
  ON workout_sets(user_id, plan_exercise_id, performed_on);
CREATE INDEX IF NOT EXISTS idx_workout_sessions_user_date
  ON workout_sessions(user_id, performed_on);
CREATE UNIQUE INDEX IF NOT EXISTS idx_workout_sessions_one_active_per_user
  ON workout_sessions(user_id) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS exercise_photos(
  id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
  plan_exercise_id INTEGER NOT NULL REFERENCES plan_exercises(id),
  performed_on TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '',
  filename TEXT NOT NULL, media_type TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE INDEX IF NOT EXISTS idx_exercise_photos_user_ex_date
  ON exercise_photos(user_id, plan_exercise_id, performed_on);
"""


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def connect() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def create_user_plan(conn: sqlite3.Connection, user_id: int) -> None:
    with open(CSV_PATH, newline="", encoding="utf-8-sig") as f:
        templates = list(csv.DictReader(f))
    day_names = {1: "Push", 2: "Pull", 3: "Legs & core"}
    grouped: dict[tuple[str, int], list[dict[str, str]]] = {}
    for template in templates:
        key = (template["Week"], int(template["Day"]))
        grouped.setdefault(key, []).append(template)

    group_ids = {
        "A": create_workout_group(conn, user_id, "Drive", 0),
        "B": create_workout_group(conn, user_id, "Refine", 1),
    }
    week_order = {"A": 0, "B": 1}
    ordered_groups = sorted(grouped.items(), key=lambda item: (week_order.get(item[0][0], 2), item[0][1]))
    for position, ((week, day), exercises) in enumerate(ordered_groups):
        name = day_names.get(day, f"Day {day}")
        workout_id = conn.execute(
            "INSERT INTO workouts(user_id, name, position, group_id) VALUES(?,?,?,?)",
            (user_id, name, position, group_ids.get(week, group_ids["A"])),
        ).lastrowid
        for exercise_position, exercise in enumerate(exercises):
            conn.execute(
                """INSERT INTO plan_exercises(
                       workout_id, name, muscle_group, muscle, description, position
                   ) VALUES(?,?,?,?,?,?)""",
                (workout_id, exercise["Workout name"], exercise["Muscle Group"],
                 exercise["Muscle"], exercise["Description on how to perform"],
                 exercise_position),
            )


def create_workout_group(
    conn: sqlite3.Connection, user_id: int, name: str, position: int
) -> int:
    cur = conn.execute(
        "INSERT INTO workout_groups(user_id, name, position) VALUES(?,?,?)",
        (user_id, name, position),
    )
    return cur.lastrowid


def init_db() -> None:
    Path(DB_PATH).parent.mkdir(parents=True, exist_ok=True)
    conn = connect()
    conn.executescript(SCHEMA)
    group_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(workout_groups)")
    }
    if "is_public" not in group_columns:
        conn.execute(
            "ALTER TABLE workout_groups ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0"
        )
    workout_set_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(workout_sets)")
    }
    if "rest_seconds" not in workout_set_columns:
        conn.execute(
            "ALTER TABLE workout_sets ADD COLUMN rest_seconds INTEGER CHECK(rest_seconds >= 0)"
        )
    if "session_id" not in workout_set_columns:
        conn.execute(
            "ALTER TABLE workout_sets ADD COLUMN session_id INTEGER REFERENCES workout_sessions(id)"
        )
    settings_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(settings)")
    }
    if "automatic_rest_timer" not in settings_columns:
        conn.execute(
            "ALTER TABLE settings ADD COLUMN automatic_rest_timer INTEGER NOT NULL DEFAULT 0"
        )
    if "load_previous_data" not in settings_columns:
        conn.execute(
            "ALTER TABLE settings ADD COLUMN load_previous_data INTEGER NOT NULL DEFAULT 0"
        )
    profile_columns = {
        row["name"] for row in conn.execute("PRAGMA table_info(profiles)")
    }
    if "date_of_birth" not in profile_columns:
        conn.execute("ALTER TABLE profiles ADD COLUMN date_of_birth TEXT")
    if "age" in profile_columns:
        conn.execute("ALTER TABLE profiles DROP COLUMN age")
    if "theme" not in profile_columns:
        conn.execute(
            "ALTER TABLE profiles ADD COLUMN theme TEXT NOT NULL DEFAULT 'light'"
        )
    if "avatar_url" not in profile_columns:
        conn.execute("ALTER TABLE profiles ADD COLUMN avatar_url TEXT")
    conn.execute(
        """CREATE UNIQUE INDEX IF NOT EXISTS idx_workouts_user_group_name
           ON workouts(user_id, group_id, name COLLATE NOCASE) WHERE active=1"""
    )
    conn.commit()
    conn.close()
