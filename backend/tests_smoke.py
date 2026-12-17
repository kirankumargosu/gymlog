import os
import re
import sqlite3
import tempfile
from pathlib import Path
from unittest.mock import ANY, patch

from fastapi import HTTPException

os.environ["DB_PATH"] = tempfile.mkdtemp() + "/t.db"
from fastapi.testclient import TestClient
from app import db as db_module
from app.main import PHOTO_DIR, app, verify_google_credential


def seed_starter_plan(email: str) -> None:
    db = db_module.connect()
    try:
        user = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
        db_module.create_user_plan(db, user["id"])
        db.commit()
    finally:
        db.close()


legacy_db = sqlite3.connect(os.environ["DB_PATH"])
legacy_db.executescript(
    """CREATE TABLE users(
           id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
       CREATE TABLE workout_groups(
           id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
           name TEXT NOT NULL, position INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1);"""
)
legacy_db.close()

with patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "test-client"}), patch(
    "app.main.id_token.verify_oauth2_token",
    return_value={
        "email": "Google@Example.com",
        "email_verified": True,
        "name": "Google User",
        "picture": "https://lh3.googleusercontent.com/avatar",
    },
) as verify_token:
    assert verify_google_credential("verified-token") == {
        "email": "google@example.com",
        "name": "Google User",
        "picture": "https://lh3.googleusercontent.com/avatar",
    }
    verify_token.assert_called_once_with(
        "verified-token", ANY, audience="test-client"
    )
    with patch(
        "app.main.id_token.verify_oauth2_token",
        return_value={"email": "google@example.com", "email_verified": False},
    ):
        try:
            verify_google_credential("unverified-token")
        except HTTPException as error:
            assert error.status_code == 401
        else:
            raise AssertionError("Unverified Google email was accepted")

with TestClient(app) as c:
    assert c.get("/api/health").json() == {"ok": True}
    schema_db = sqlite3.connect(os.environ["DB_PATH"])
    tables = {
        row[0] for row in schema_db.execute(
            "SELECT name FROM sqlite_master WHERE type='table'"
        )
    }
    assert "workout_sets" in tables
    assert "sets" not in tables and "exercises" not in tables
    workout_set_columns = {
        row[1] for row in schema_db.execute("PRAGMA table_info(workout_sets)")
    }
    assert "rest_seconds" in workout_set_columns
    group_columns = {
        row[1] for row in schema_db.execute("PRAGMA table_info(workout_groups)")
    }
    assert "is_public" in group_columns
    profile_columns = {
        row[1] for row in schema_db.execute("PRAGMA table_info(profiles)")
    }
    assert "avatar_url" in profile_columns
    assert "date_of_birth" in profile_columns
    assert "age" not in profile_columns
    plan_columns = {
        row[1] for row in schema_db.execute("PRAGMA table_info(plan_exercises)")
    }
    assert plan_columns == {
        "id", "workout_id", "name", "muscle_group", "muscle",
        "description", "position", "active",
    }
    schema_db.close()
    t = c.post("/api/auth/register", json={"email": "a@b.co", "password": "password1"}).json()["token"]
    h = {"Authorization": f"Bearer {t}"}
    assert c.get("/api/workout-groups", headers=h).json() == []
    assert c.get("/api/workouts", headers=h).json() == []
    assert c.post("/api/auth/register", json={"email": "a@b.co", "password": "password1"}).status_code == 409
    assert c.post("/api/auth/login", json={"email": "a@b.co", "password": "wrongpass1"}).status_code == 401
    with patch.dict(os.environ, {"GOOGLE_CLIENT_ID": "test-client"}), patch(
        "app.main.verify_google_credential",
        return_value={
            "email": "google@example.com",
            "name": "Google User",
            "picture": "https://lh3.googleusercontent.com/avatar",
        },
    ):
        google_first = c.post("/api/auth/google", json={"credential": "verified-token"}).json()
        assert google_first["is_new"] is True
        google_headers = {"Authorization": f"Bearer {google_first['token']}"}
        google_profile = c.get("/api/profile", headers=google_headers).json()
        assert google_profile["name"] == "Google User"
        assert google_profile["avatar_url"] == "https://lh3.googleusercontent.com/avatar"
        google_again = c.post("/api/auth/google", json={"credential": "verified-token"}).json()
        assert google_again["is_new"] is False
        assert c.get(
            "/api/profile", headers={"Authorization": f"Bearer {google_again['token']}"}
        ).json()["name"] == "Google User"
        with patch(
            "app.main.verify_google_credential",
            return_value={
                "email": "a@b.co",
                "name": "Google Name",
                "picture": "https://lh3.googleusercontent.com/avatar",
            },
        ):
            linked = c.post("/api/auth/google", json={"credential": "verified-token"}).json()
            assert linked["is_new"] is False
            linked_profile = c.get(
                "/api/profile", headers={"Authorization": f"Bearer {linked['token']}"}
            ).json()
            assert linked_profile["name"] == ""
            assert linked_profile["avatar_url"] == "https://lh3.googleusercontent.com/avatar"
    assert c.post("/api/auth/google", json={"credential": "verified-token"}).status_code == 503
    assert c.get("/api/profile").status_code == 401
    assert c.get("/api/reports").status_code == 401
    assert c.get("/api/profile", headers=h).json()["theme"] == "light"
    assert c.put("/api/profile/theme", json={"theme": "light"}, headers=h).json() == {"theme": "light"}
    assert c.get("/api/profile", headers=h).json()["theme"] == "light"
    profile = c.get("/api/profile", headers=h).json()
    profile.pop("theme")
    assert c.put("/api/profile", json=profile, headers=h).status_code == 200
    assert c.get("/api/profile", headers=h).json()["theme"] == "light"
    profile["date_of_birth"] = "1990-06-15"
    assert c.put("/api/profile", json=profile, headers=h).status_code == 200
    assert c.get("/api/profile", headers=h).json()["date_of_birth"] == "1990-06-15"
    assert "age" not in c.get("/api/profile", headers=h).json()
    assert c.put(
        "/api/profile", json={**profile, "date_of_birth": "2999-01-01"}, headers=h
    ).status_code == 422
    for theme in ("ocean", "forest", "ember", "lavender"):
        assert c.put(
            "/api/profile/theme", json={"theme": theme}, headers=h
        ).status_code == 200
        assert c.get("/api/profile", headers=h).json()["theme"] == theme
    assert c.put("/api/profile/theme", json={"theme": "pastel"}, headers=h).status_code == 422
    assert c.put("/api/profile/theme", json={"theme": "pastel"}, headers=h).status_code == 422
    settings = c.get("/api/settings", headers=h).json()
    assert settings["automatic_rest_timer"] is True
    assert settings["load_previous_data"] is True
    settings["automatic_rest_timer"] = True
    assert c.put("/api/settings", json=settings, headers=h).status_code == 200
    assert c.get("/api/settings", headers=h).json()["automatic_rest_timer"] is True
    assert c.put(
        "/api/settings", json={"unit": "kg", "auto_advance": True}, headers=h
    ).json()["automatic_rest_timer"] is True
    assert c.get("/api/settings", headers=h).json()["load_previous_data"] is True
    settings["load_previous_data"] = False
    assert c.put("/api/settings", json=settings, headers=h).status_code == 200
    assert c.get("/api/settings", headers=h).json()["load_previous_data"] is False

    seed_starter_plan("a@b.co")
    workouts = c.get("/api/workouts", headers=h).json()
    assert len(workouts) == 6, workouts
    groups = c.get("/api/workout-groups", headers=h).json()
    assert [group["name"] for group in groups] == ["Drive", "Refine"]
    assert workouts[0]["name"] == "Push" and workouts[0]["group_name"] == "Drive"
    assert workouts[3]["name"] == "Push" and workouts[3]["group_name"] == "Refine"
    drive_push, drive_pull, drive_legs, refine_push, _, refine_legs = workouts
    recommendation = c.get("/api/workouts/default?today=2026-11-02", headers=h).json()
    assert recommendation == {
        "workout_id": drive_push["id"], "group_id": groups[0]["id"]
    }

    exercises = c.get(
        f"/api/workouts/{drive_push['id']}/exercises?today=2026-11-02", headers=h
    ).json()
    assert len(exercises) == 6, exercises
    ex = exercises[0]["id"]
    for reps, weight in [(8, 60), (6, 70), (6, 65), (8, 22.75)]:
        assert c.post(
            f"/api/exercises/{ex}/sets",
            json={"reps": reps, "weight": weight, "performed_on": "2026-11-02"},
            headers=h,
        ).status_code == 201
    other_ex = exercises[1]["id"]
    assert c.post(
        f"/api/exercises/{other_ex}/sets",
        json={"reps": 10, "weight": 31.25, "performed_on": "2026-11-02"},
        headers=h,
    ).status_code == 201
    assert c.get("/api/workouts/default?today=2026-11-02", headers=h).json()["workout_id"] == drive_push["id"]
    assert c.get("/api/workouts/default?today=2026-11-03", headers=h).json()["workout_id"] == drive_pull["id"]

    history = c.get("/api/history", headers=h)
    assert history.status_code == 200
    assert history.json()["total_volume"] == 1784.5
    assert history.json()["daily_volume"] == [
        {"date": "2026-11-02", "volume": 1784.5}
    ]
    reports = c.get("/api/reports", headers=h)
    assert reports.status_code == 200
    assert reports.json()["name"] == c.get("/api/profile", headers=h).json()["name"]
    assert reports.json()["unit"] == "kg"
    assert len(reports.json()["sets"]) == 5
    report_set = next(
        row for row in reports.json()["sets"]
        if row["exercise_id"] == ex and row["set_no"] == 2
    )
    assert report_set == {
        "date": "2026-11-02",
        "exercise_id": ex,
        "exercise_name": exercises[0]["name"],
        "muscle_group": exercises[0]["muscle_group"],
        "muscle": exercises[0]["muscle"],
        "workout_id": drive_push["id"],
        "workout_name": "Push",
        "group_name": "Drive",
        "set_no": 2,
        "reps": 6,
        "weight": 70.0,
        "rest_seconds": None,
        "session_id": None,
    }
    assert any(row["exercise_id"] == ex for row in reports.json()["plan"])
    daily_report = c.get("/api/history/dates/2026-11-02", headers=h)
    assert daily_report.status_code == 200
    assert daily_report.json()["name"] == c.get("/api/profile", headers=h).json()["name"]
    assert daily_report.json()["total_volume"] == 1784.5
    assert len(daily_report.json()["workouts"]) == 1
    assert daily_report.json()["workouts"][0]["name"] == "Push"
    assert daily_report.json()["workouts"][0]["volume"] == 1784.5
    daily_exercises = daily_report.json()["workouts"][0]["exercises"]
    assert [exercise["volume"] for exercise in daily_exercises] == [1472, 312.5]
    assert [
        (set_row["set_no"], set_row["reps"], set_row["weight"], set_row["is_best"])
        for set_row in daily_exercises[0]["sets"]
    ] == [
        (1, 8, 60.0, False),
        (2, 6, 70.0, True),
        (3, 6, 65.0, False),
        (4, 8, 22.75, False),
    ]
    assert daily_exercises[1]["sets"][0]["is_best"] is True
    assert c.get("/api/history/dates/2026-02-30", headers=h).status_code == 422
    exercise_history = {item["id"]: item for item in history.json()["exercises"]}
    assert set(exercise_history) == {ex, other_ex}
    assert exercise_history[ex]["total_volume"] == 1472
    assert exercise_history[other_ex]["total_volume"] == 312.5
    assert exercise_history[ex]["history"] == [
        {"date": "2026-11-02", "max_weight": 70.0, "max_reps": 8}
    ]
    assert exercise_history[other_ex]["history"] == [
        {"date": "2026-11-02", "max_weight": 31.25, "max_reps": 10}
    ]
    report = c.get(f"/api/history/workouts/{drive_push['id']}", headers=h)
    assert report.status_code == 200
    assert report.json()["total_volume"] == 1784.5
    assert report.json()["history"][0]["date"] == "2026-11-02"
    assert report.json()["history"][0]["volume"] == 1784.5
    report_exercises = report.json()["history"][0]["exercises"]
    assert report_exercises[0]["volume"] == 1472
    assert report_exercises[1]["volume"] == 312.5
    assert [
        {key: value for key, value in set_row.items() if key not in {"id", "rest_seconds"}}
        for set_row in report.json()["history"][0]["exercises"][0]["sets"]
    ] == [
        {"set_no": 1, "reps": 8, "weight": 60.0},
        {"set_no": 2, "reps": 6, "weight": 70.0},
        {"set_no": 3, "reps": 6, "weight": 65.0},
        {"set_no": 4, "reps": 8, "weight": 22.75},
    ]

    d = c.get(f"/api/exercises/{ex}?today=2026-11-04", headers=h).json()
    assert d["best"]["weight"] == 70 and d["best"]["reps"] == 6, d["best"]
    assert d["history"][0]["sets"][1]["is_best"] and len(d["history"]) == 1
    assert d["history"][0]["sets"][3]["weight"] == 22.75
    assert d["workout_name"] == "Push" and d["group_name"] == "Drive"
    assert c.post(
        f"/api/exercises/{ex}/sets",
        json={"reps": 5, "weight": 45, "performed_on": "2026-11-01"},
        headers=h,
    ).status_code == 201
    nov_1_sets = (
        c.get("/api/history/dates/2026-11-01", headers=h)
        .json()["workouts"][0]["exercises"][0]["sets"]
    )
    assert nov_1_sets[0]["is_best"] is False
    nov_2_sets = c.get(
        "/api/history/dates/2026-11-02", headers=h
    ).json()["workouts"][0]["exercises"][0]["sets"]
    assert [set_row["is_best"] for set_row in nov_2_sets] == [False, True, False, False]
    exercise_report = c.get(f"/api/history/exercises/{ex}", headers=h)
    assert exercise_report.status_code == 200
    assert exercise_report.json()["images"]["exercise"] == "/images/exercises/barbell-bench-press.jpg"
    assert exercise_report.json()["total_volume"] == 1697
    assert [
        {
            **day,
            "sets": [
                {key: value for key, value in set_row.items() if key not in {"id", "rest_seconds"}}
                for set_row in day["sets"]
            ],
        }
        for day in exercise_report.json()["history"]
    ] == [
        {
            "date": "2026-11-02",
            "volume": 1472,
            "sessions": [
                {"workout_id": drive_push["id"], "workout_name": "Push", "group_name": "Drive"}
            ],
            "sets": [
                {"set_no": 1, "reps": 8, "weight": 60.0, "is_best": False},
                {"set_no": 2, "reps": 6, "weight": 70.0, "is_best": True},
                {"set_no": 3, "reps": 6, "weight": 65.0, "is_best": False},
                {"set_no": 4, "reps": 8, "weight": 22.75, "is_best": False},
            ],
            "photos": [],
        },
        {
            "date": "2026-11-01",
            "volume": 225,
            "sessions": [
                {"workout_id": drive_push["id"], "workout_name": "Push", "group_name": "Drive"}
            ],
            "sets": [{"set_no": 1, "reps": 5, "weight": 45.0, "is_best": False}],
            "photos": [],
        },
    ]
    image = b"\x89PNG\r\n\x1a\n" + b"smoke-test-image"
    photo = c.post(
        f"/api/exercises/{ex}/photos",
        params={"performed_on": "2026-11-02", "caption": "Bench PR"},
        content=image,
        headers={**h, "Content-Type": "image/png"},
    )
    assert photo.status_code == 201, photo.text
    photo_id = photo.json()["id"]
    schema_db = sqlite3.connect(os.environ["DB_PATH"])
    filename = schema_db.execute(
        "SELECT filename FROM exercise_photos WHERE id=?", (photo_id,)
    ).fetchone()[0]
    assert re.fullmatch(r"20261102_drive_push_[a-z0-9-]+_01\.png", filename), filename
    assert PHOTO_DIR == Path(os.environ["DB_PATH"]).parent / "gymlog" / "exercise_photos"
    assert (PHOTO_DIR / filename).is_file()
    second_photo = c.post(
        f"/api/exercises/{ex}/photos",
        params={"performed_on": "2026-11-02", "caption": "Second photo"},
        content=image,
        headers={**h, "Content-Type": "image/png"},
    )
    assert second_photo.status_code == 201, second_photo.text
    second_filename = schema_db.execute(
        "SELECT filename FROM exercise_photos WHERE id=?", (second_photo.json()["id"],)
    ).fetchone()[0]
    assert re.fullmatch(r"20261102_drive_push_[a-z0-9-]+_02\.png", second_filename), second_filename
    schema_db.close()
    d = c.get(f"/api/exercises/{ex}?today=2026-11-04", headers=h).json()
    assert d["history"][0]["date"] == "2026-11-02"
    assert {
        (photo["id"], photo["caption"]) for photo in d["history"][0]["photos"]
    } == {
        (photo_id, "Bench PR"),
        (second_photo.json()["id"], "Second photo"),
    }
    exercise_report = c.get(f"/api/history/exercises/{ex}", headers=h).json()
    assert exercise_report["history"][0]["date"] == "2026-11-02"
    assert {
        (photo["id"], photo["caption"])
        for photo in exercise_report["history"][0]["photos"]
    } == {
        (photo_id, "Bench PR"),
        (second_photo.json()["id"], "Second photo"),
    }
    db = sqlite3.connect(os.environ["DB_PATH"])
    edited_set_id = db.execute(
        """SELECT id FROM workout_sets
           WHERE plan_exercise_id=? AND performed_on=? AND set_no=4""",
        (ex, "2026-11-02"),
    ).fetchone()[0]
    db.close()
    edited = c.put(
        f"/api/sets/{edited_set_id}",
        json={"reps": 12, "weight": 25.75, "performed_on": "2026-11-03"},
        headers=h,
    )
    assert edited.status_code == 200, edited.text
    updated_detail = c.get(f"/api/history/exercises/{ex}", headers=h).json()
    assert updated_detail["total_volume"] == 1824
    assert updated_detail["history"][0]["date"] == "2026-11-03"
    assert updated_detail["history"][0]["volume"] == 1599
    assert updated_detail["history"][1]["volume"] == 225
    assert [
        (set_row["set_no"], set_row["reps"], set_row["weight"], set_row["is_best"])
        for set_row in updated_detail["history"][0]["sets"]
    ] == [
        (1, 8, 60.0, False),
        (2, 6, 70.0, True),
        (3, 6, 65.0, False),
        (4, 12, 25.75, False),
    ]
    assert [day["date"] for day in updated_detail["history"]] == [
        "2026-11-03", "2026-11-01"
    ]
    updated_workout = c.get(
        f"/api/history/workouts/{drive_push['id']}", headers=h
    ).json()
    assert updated_workout["total_volume"] == 2136.5
    assert updated_workout["history"][0]["date"] == "2026-11-03"
    assert updated_workout["history"][0]["volume"] == 1911.5
    assert any(
        exercise_row["id"] == other_ex
        for exercise_row in updated_workout["history"][0]["exercises"]
    )
    updated_history = c.get("/api/history", headers=h).json()
    assert updated_history["total_volume"] == 2136.5
    assert updated_history["daily_volume"] == [
        {"date": "2026-11-03", "volume": 1911.5},
        {"date": "2026-11-01", "volume": 225},
    ]
    assert {
        photo["id"] for photo in updated_detail["history"][0]["photos"]
    } == {photo_id, second_photo.json()["id"]}
    downloaded = c.get(f"/api/exercise-photos/{photo_id}/image", headers=h)
    assert downloaded.status_code == 200 and downloaded.content == image
    assert downloaded.headers["content-type"] == "image/png"
    assert c.post(
        f"/api/exercises/{ex}/photos",
        params={"performed_on": "2026-11-02"},
        content=b"not an image",
        headers={**h, "Content-Type": "image/png"},
    ).status_code == 415
    s = c.get("/api/settings", headers=h).json()
    s["unit"] = "lb"
    c.put("/api/settings", json=s, headers=h)
    assert abs(c.get(f"/api/exercises/{ex}?today=2026-11-04", headers=h).json()["best"]["weight"] - 154.3) < 0.1
    assert abs(
        c.get("/api/history/dates/2026-11-03", headers=h).json()["total_volume"]
        - 1911.5 * 2.20462
    ) < 0.001
    s["unit"] = "kg"
    c.put("/api/settings", json=s, headers=h)

    exercise_id = c.get(
        f"/api/workouts/{drive_legs['id']}/exercises?today=x", headers=h
    ).json()[0]["id"]
    c.post(
        f"/api/exercises/{exercise_id}/sets",
        json={"reps": 5, "weight": 50, "performed_on": "2026-11-05"},
        headers=h,
    )
    assert c.get("/api/workouts/default?today=2026-11-06", headers=h).json()["workout_id"] == refine_push["id"]
    exercise_id = c.get(
        f"/api/workouts/{refine_legs['id']}/exercises?today=x", headers=h
    ).json()[0]["id"]
    c.post(
        f"/api/exercises/{exercise_id}/sets",
        json={"reps": 5, "weight": 50, "performed_on": "2026-11-07"},
        headers=h,
    )
    assert c.get("/api/workouts/default?today=2026-11-08", headers=h).json()["workout_id"] == drive_push["id"]

    second_token = c.post(
        "/api/auth/register", json={"email": "x@y.co", "password": "password2"}
    ).json()["token"]
    second_h = {"Authorization": f"Bearer {second_token}"}
    assert c.get("/api/profile", headers=second_h).json()["theme"] == "light"
    assert c.get("/api/workout-groups", headers=second_h).json() == []
    assert c.get("/api/workouts", headers=second_h).json() == []
    second_settings = c.get("/api/settings", headers=second_h).json()
    assert second_settings["automatic_rest_timer"] is True
    assert second_settings["load_previous_data"] is True
    seed_starter_plan("x@y.co")
    second_workouts = c.get("/api/workouts", headers=second_h).json()
    assert len(second_workouts) == 6
    assert second_workouts[0]["name"] == "Push"
    assert second_workouts[0]["group_name"] == "Drive"
    second_daily_report = c.get(
        "/api/history/dates/2026-11-02", headers=second_h
    ).json()
    assert second_daily_report["total_volume"] == 0
    assert second_daily_report["workouts"] == []
    second_reports = c.get("/api/reports", headers=second_h).json()
    assert second_reports["sets"] == []
    assert second_reports["plan"]
    second_exercise = c.get(
        f"/api/workouts/{second_workouts[0]['id']}/exercises?today=x", headers=second_h
    ).json()[0]["id"]
    assert second_exercise != ex
    assert c.get(f"/api/exercises/{second_exercise}", headers=h, params={"today": "x"}).status_code == 404
    assert c.get(f"/api/history/workouts/{drive_push['id']}", headers=second_h).status_code == 404
    assert c.get(f"/api/history/exercises/{ex}", headers=second_h).status_code == 404

    shared_group = c.patch(
        f"/api/workout-groups/{groups[0]['id']}/visibility",
        json={"is_public": True},
        headers=h,
    )
    assert shared_group.status_code == 200 and shared_group.json()["is_public"] is True
    assert not c.get("/api/public/workout-groups", headers=h).json()
    public_groups = c.get("/api/public/workout-groups", headers=second_h).json()
    public_drive = next(group for group in public_groups if group["id"] == groups[0]["id"])
    assert public_drive["workout_count"] == 3 and public_drive["exercise_count"] > 0
    assert "owner_name" not in public_drive
    assert c.patch(
        f"/api/workout-groups/{groups[0]['id']}/visibility",
        json={"is_public": False},
        headers=second_h,
    ).status_code == 404
    imported = c.post(
        f"/api/public/workout-groups/{groups[0]['id']}/import", headers=second_h
    )
    assert imported.status_code == 201, imported.text
    imported_group = imported.json()
    assert imported_group["name"] == "Drive (imported)"
    assert imported_group["is_public"] is False
    imported_workouts = [
        workout for workout in c.get("/api/workouts", headers=second_h).json()
        if workout["group_id"] == imported_group["id"]
    ]
    assert len(imported_workouts) == 3
    imported_exercises = c.get(
        f"/api/workouts/{imported_workouts[0]['id']}/exercises",
        headers=second_h,
        params={"today": "2026-11-09"},
    ).json()
    original_exercises = c.get(
        f"/api/workouts/{drive_push['id']}/exercises",
        headers=h,
        params={"today": "2026-11-09"},
    ).json()
    assert imported_exercises[0]["name"] == original_exercises[0]["name"]
    assert imported_exercises[0]["id"] != original_exercises[0]["id"]
    imported_detail = c.get(
        f"/api/exercises/{imported_exercises[0]['id']}",
        headers=second_h,
        params={"today": "2026-11-09"},
    ).json()
    assert imported_detail["history"] == []
    assert c.put(
        f"/api/workout-groups/{imported_group['id']}",
        json={"name": "My Drive", "position": imported_group["position"]},
        headers=second_h,
    ).status_code == 200
    assert c.patch(
        f"/api/workout-groups/{groups[0]['id']}/visibility",
        json={"is_public": False},
        headers=h,
    ).status_code == 200
    assert not any(
        group["id"] == groups[0]["id"]
        for group in c.get("/api/public/workout-groups", headers=second_h).json()
    )
    assert any(
        group["id"] == imported_group["id"] and not group["is_public"]
        for group in c.get("/api/workout-groups", headers=second_h).json()
    )
    assert c.post(
        f"/api/public/workout-groups/{groups[0]['id']}/import", headers=second_h
    ).status_code == 404

    assert c.put(
        f"/api/sets/{edited_set_id}",
        json={"reps": 1, "weight": 1, "performed_on": "2026-11-03"},
        headers=second_h,
    ).status_code == 404
    assert c.get(f"/api/exercise-photos/{photo_id}/image", headers=second_h).status_code == 404
    assert c.post(
        f"/api/exercises/{ex}/photos",
        params={"performed_on": "2026-11-02"},
        content=image,
        headers={**second_h, "Content-Type": "image/png"},
    ).status_code == 404
    assert c.delete(f"/api/exercise-photos/{photo_id}", headers=h).status_code == 204

    custom_workout = c.post(
        "/api/workouts",
        json={"name": "Upper body", "group_id": second_workouts[0]["group_id"]},
        headers=second_h,
    )
    assert custom_workout.status_code == 201, custom_workout.text
    custom_exercise = c.post(
        f"/api/workouts/{custom_workout.json()['id']}/exercises",
        json={
            "name": "Ring row",
            "muscle_group": "Back",
            "muscle": "Lats",
            "description": "Pull the rings to your chest.",
        },
        headers=second_h,
    )
    assert custom_exercise.status_code == 201, custom_exercise.text
    custom_exercise_id = custom_exercise.json()["id"]
    assert c.get(
        f"/api/workouts/{custom_workout.json()['id']}/exercises", headers=second_h
    ).status_code == 200
    assert c.get(
        f"/api/workouts/{custom_workout.json()['id']}/exercises", headers=h
    ).status_code == 404
    assert c.post(
        f"/api/exercises/{custom_exercise_id}/sets",
        json={"reps": 10, "weight": 20, "performed_on": "2026-11-08"},
        headers=second_h,
    ).status_code == 201
    destination = second_workouts[1]
    moved = c.put(
        f"/api/plan-exercises/{custom_exercise_id}",
        json={
            "name": "Ring row",
            "muscle_group": "Back",
            "muscle": "Lats",
            "description": "Pull the rings to your chest.",
            "position": 0,
            "workout_id": destination["id"],
        },
        headers=second_h,
    )
    assert moved.status_code == 200, moved.text
    moved_exercises = c.get(
        f"/api/workouts/{destination['id']}/exercises", headers=second_h
    ).json()
    assert any(item["id"] == custom_exercise_id for item in moved_exercises)
    assert not c.get(
        f"/api/workouts/{custom_workout.json()['id']}/exercises", headers=second_h
    ).json()
    custom_detail = c.get(
        f"/api/exercises/{custom_exercise_id}",
        headers=second_h,
        params={"today": "2026-11-09"},
    ).json()
    assert len(custom_detail["history"]) == 1
    assert custom_detail["workout_name"] == destination["name"]
    assert c.delete(
        f"/api/plan-exercises/{custom_exercise_id}", headers=second_h
    ).status_code == 204
    custom_detail = c.get(
        f"/api/exercises/{custom_exercise_id}",
        headers=second_h,
        params={"today": "2026-11-09"},
    ).json()
    assert len(custom_detail["history"]) == 1
    assert c.post(
        f"/api/exercises/{custom_exercise_id}/sets",
        json={"reps": 10, "weight": 20, "performed_on": "2026-11-09"},
        headers=second_h,
    ).status_code == 404
    assert c.delete(
        f"/api/workouts/{destination['id']}", headers=second_h
    ).status_code == 204
    assert len(c.get(
        f"/api/exercises/{custom_exercise_id}",
        headers=second_h,
        params={"today": "2026-11-09"},
    ).json()["history"]) == 1
    assert c.get("/api/workouts", headers=h).json() == workouts

    custom_group = c.post(
        "/api/workout-groups", json={"name": "Recovery"}, headers=second_h
    )
    assert custom_group.status_code == 201, custom_group.text
    custom_group_id = custom_group.json()["id"]
    assert c.put(
        f"/api/workouts/{second_workouts[0]['id']}",
        json={
            "name": second_workouts[0]["name"],
            "position": 0,
            "group_id": custom_group_id,
        },
        headers=second_h,
    ).status_code == 200
    assert c.delete(
        f"/api/workout-groups/{custom_group_id}", headers=second_h
    ).status_code == 409
    groups_update = c.put(
        f"/api/workout-groups/{custom_group_id}",
        json={"name": "Rest", "position": custom_group.json()["position"]},
        headers=second_h,
    )
    assert groups_update.status_code == 200, groups_update.text
    assert c.get(
        "/api/workout-groups", headers=h
    ).json() == groups

    third_token = c.post(
        "/api/auth/register", json={"email": "order@test.co", "password": "password3"}
    ).json()["token"]
    third_h = {"Authorization": f"Bearer {third_token}"}
    assert c.get("/api/workout-groups", headers=third_h).json() == []
    seed_starter_plan("order@test.co")
    third_groups = c.get("/api/workout-groups", headers=third_h).json()
    third_workouts = c.get("/api/workouts", headers=third_h).json()
    first_group, second_group = third_groups
    c.put(
        f"/api/workout-groups/{second_group['id']}",
        json={"name": second_group["name"], "position": 0},
        headers=third_h,
    )
    c.put(
        f"/api/workout-groups/{first_group['id']}",
        json={"name": first_group["name"], "position": 1},
        headers=third_h,
    )
    ordered_workouts = c.get("/api/workouts", headers=third_h).json()
    assert ordered_workouts[0]["group_id"] == second_group["id"]
    assert c.get(
        "/api/workouts/default?today=2026-11-10", headers=third_h
    ).json()["workout_id"] == ordered_workouts[0]["id"]

    for index, workout in enumerate(ordered_workouts):
        exercise = c.get(
            f"/api/workouts/{workout['id']}/exercises", headers=third_h
        ).json()[0]
        assert c.post(
            f"/api/exercises/{exercise['id']}/sets",
            json={
                "reps": 5,
                "weight": 20,
                "performed_on": f"2026-11-{10 + index:02d}",
            },
            headers=third_h,
        ).status_code == 201
        next_workout = ordered_workouts[(index + 1) % len(ordered_workouts)]
        next_suggestion = c.get(
            f"/api/workouts/default?today=2026-11-{11 + index:02d}",
            headers=third_h,
        ).json()
        assert next_suggestion["workout_id"] == next_workout["id"]

    pull_exercises = c.get(
        f"/api/workouts/{drive_pull['id']}/exercises?today=2026-11-12", headers=h
    ).json()
    chin_ups = next(item for item in pull_exercises if item["name"] == "Chin-ups")
    for reps in (8, 12, 10):
        assert c.post(
            f"/api/exercises/{chin_ups['id']}/sets",
            json={"reps": reps, "weight": 0, "performed_on": "2026-11-12"},
            headers=h,
        ).status_code == 201
    chin_ups_history = c.get("/api/history", headers=h).json()["exercises"]
    chin_ups_history = next(item for item in chin_ups_history if item["id"] == chin_ups["id"])
    assert chin_ups_history["history"] == [
        {"date": "2026-11-12", "max_weight": 0, "max_reps": 12}
    ]

    repeated_exercise = c.post(
        f"/api/workouts/{refine_push['id']}/exercises",
        json={
            "name": exercises[0]["name"],
            "muscle_group": "Chest",
            "muscle": "Mid chest",
            "description": "Same exercise in a different workout group.",
        },
        headers=h,
    )
    assert repeated_exercise.status_code == 201, repeated_exercise.text
    repeated_exercise_id = repeated_exercise.json()["id"]
    assert groups[0]["id"] != groups[1]["id"]
    assert c.post(
        f"/api/exercises/{repeated_exercise_id}/sets",
        json={"reps": 10, "weight": 40, "performed_on": "2026-11-13"},
        headers=h,
    ).status_code == 201
    assert c.post(
        f"/api/exercises/{ex}/sets",
        json={"reps": 5, "weight": 20, "performed_on": "2026-11-13"},
        headers=h,
    ).status_code == 201

    repeated_history = c.get("/api/history", headers=h).json()["exercises"]
    same_named_exercises = [
        item for item in repeated_history
        if item["name"].casefold() == exercises[0]["name"].casefold()
    ]
    assert len(same_named_exercises) == 1, same_named_exercises
    assert same_named_exercises[0]["id"] == min(ex, repeated_exercise_id)
    assert same_named_exercises[0]["total_volume"] == 2324
    combined_report = c.get(
        f"/api/history/exercises/{repeated_exercise_id}", headers=h
    ).json()
    assert combined_report["total_volume"] == 2324
    assert combined_report["history"][0]["date"] == "2026-11-13"
    assert combined_report["history"][0]["volume"] == 500
    assert {
        set_row["weight"] for set_row in combined_report["history"][0]["sets"]
    } == {20, 40}
    assert {
        (session["group_name"], session["workout_name"])
        for session in combined_report["history"][0]["sessions"]
    } == {("Drive", "Push"), ("Refine", "Push")}
    cross_group_detail = c.get(
        f"/api/exercises/{repeated_exercise_id}",
        headers=h,
        params={"today": "2026-11-14"},
    ).json()
    assert cross_group_detail["history"][0]["date"] == "2026-11-13"
    same_day_sessions = [
        item for item in cross_group_detail["history"]
        if item["date"] == "2026-11-13"
    ]
    assert {
        (item["group_name"], item["workout_name"])
        for item in same_day_sessions
    } == {("Drive", "Push"), ("Refine", "Push")}
    assert {
        (item["group_name"], item["sets"][0]["weight"])
        for item in same_day_sessions
    } == {("Drive", 20), ("Refine", 40)}

    other_user_exercise = c.post(
        f"/api/workouts/{second_workouts[3]['id']}/exercises",
        json={
            "name": exercises[0]["name"],
            "muscle_group": "Chest",
            "muscle": "Mid chest",
            "description": "Same name owned by another user.",
        },
        headers=second_h,
    )
    assert other_user_exercise.status_code == 201, other_user_exercise.text
    assert c.post(
        f"/api/exercises/{other_user_exercise.json()['id']}/sets",
        json={"reps": 10, "weight": 30, "performed_on": "2026-11-13"},
        headers=second_h,
    ).status_code == 201
    assert c.get(
        f"/api/history/exercises/{ex}", headers=h
    ).json()["total_volume"] == 2324
    cross_group_detail = c.get(
        f"/api/exercises/{repeated_exercise_id}",
        headers=h,
        params={"today": "2026-11-14"},
    ).json()
    same_day_sessions = [
        item for item in cross_group_detail["history"]
        if item["date"] == "2026-11-13"
    ]
    assert len(same_day_sessions) == 2
    assert {
        (item["group_name"], item["workout_name"])
        for item in same_day_sessions
    } == {("Drive", "Push"), ("Refine", "Push")}
    second_user_history = c.get("/api/history", headers=second_h).json()["exercises"]
    second_user_same_name = [
        item for item in second_user_history
        if item["name"].casefold() == exercises[0]["name"].casefold()
    ]
    assert len(second_user_same_name) == 1
    assert second_user_same_name[0]["total_volume"] == 300

    rest_set = c.post(
        f"/api/exercises/{ex}/sets",
        json={"reps": 5, "weight": 20, "performed_on": "2026-11-15", "rest_seconds": 95},
        headers=h,
    )
    assert rest_set.status_code == 201, rest_set.text
    rest_set_id = rest_set.json()["id"]
    set_detail = c.get(
        f"/api/exercises/{ex}", headers=h, params={"today": "2026-11-15"}
    ).json()
    assert set_detail["today"][0]["rest_seconds"] == 95
    daily_rest = c.get("/api/history/dates/2026-11-15", headers=h).json()
    assert daily_rest["workouts"][0]["exercises"][0]["sets"][0]["rest_seconds"] == 95
    assert c.put(
        f"/api/sets/{rest_set_id}",
        json={"reps": 6, "weight": 20, "performed_on": "2026-11-15"},
        headers=h,
    ).status_code == 200
    preserved_set = c.get(
        f"/api/exercises/{ex}", headers=h, params={"today": "2026-11-15"}
    ).json()["today"][0]
    assert preserved_set["rest_seconds"] == 95
    assert c.put(
        f"/api/sets/{rest_set_id}",
        json={"reps": 6, "weight": 20, "performed_on": "2026-11-15", "rest_seconds": None},
        headers=h,
    ).status_code == 200
    cleared_set = c.get(
        f"/api/exercises/{ex}", headers=h, params={"today": "2026-11-15"}
    ).json()["today"][0]
    assert cleared_set["rest_seconds"] is None
    assert c.post(
        f"/api/exercises/{ex}/sets",
        json={"reps": 5, "weight": 20, "performed_on": "2026-11-16", "rest_seconds": -1},
        headers=h,
    ).status_code == 422

    migration_directory = tempfile.TemporaryDirectory()
    migration_db_path = Path(migration_directory.name) / "legacy.db"
    legacy_db = sqlite3.connect(migration_db_path)
    legacy_db.execute(
        """CREATE TABLE workout_sets(
             id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL,
             plan_exercise_id INTEGER NOT NULL, workout_id INTEGER NOT NULL,
             performed_on TEXT NOT NULL, set_no INTEGER NOT NULL,
             reps INTEGER NOT NULL, weight_kg REAL NOT NULL)"""
    )
    legacy_db.execute(
        """CREATE TABLE settings(
             user_id INTEGER PRIMARY KEY, unit TEXT NOT NULL DEFAULT 'kg',
             auto_advance INTEGER NOT NULL DEFAULT 1)"""
    )
    legacy_db.execute(
        """CREATE TABLE profiles(
             user_id INTEGER PRIMARY KEY, name TEXT DEFAULT '', age INTEGER,
             height_cm REAL, weight_kg REAL, goal TEXT DEFAULT '')"""
    )
    legacy_db.execute(
        "INSERT INTO profiles(user_id, name, age, height_cm) VALUES(1, 'Legacy', 34, 180)"
    )
    legacy_db.commit()
    legacy_db.close()
    original_db_path = db_module.DB_PATH
    try:
        db_module.DB_PATH = str(migration_db_path)
        db_module.init_db()
        legacy_db = sqlite3.connect(migration_db_path)
        migrated_columns = {
            row[1] for row in legacy_db.execute("PRAGMA table_info(workout_sets)")
        }
        migrated_settings_columns = {
            row[1] for row in legacy_db.execute("PRAGMA table_info(settings)")
        }
        migrated_profile_columns = {
            row[1] for row in legacy_db.execute("PRAGMA table_info(profiles)")
        }
        migrated_profile = legacy_db.execute(
            "SELECT name, date_of_birth, height_cm FROM profiles WHERE user_id=1"
        ).fetchone()
        legacy_db.close()
        assert "rest_seconds" in migrated_columns
        assert "automatic_rest_timer" in migrated_settings_columns
        assert "load_previous_data" in migrated_settings_columns
        assert "theme" in migrated_profile_columns
        assert "avatar_url" in migrated_profile_columns
        assert "date_of_birth" in migrated_profile_columns
        assert "age" not in migrated_profile_columns
        assert migrated_profile == ("Legacy", None, 180.0)
        assert "session_id" in migrated_columns
    finally:
        db_module.DB_PATH = original_db_path
        migration_directory.cleanup()

    started = c.post(
        "/api/workout-sessions",
        json={"workout_id": drive_push["id"], "performed_on": "2026-11-20"},
        headers=h,
    )
    assert started.status_code == 201, started.text
    active_session = started.json()
    assert active_session["workout_name"] == "Push"
    assert c.get("/api/workout-sessions/active", headers=h).json()["id"] == active_session["id"]
    assert c.post(
        "/api/workout-sessions",
        json={"workout_id": drive_pull["id"], "performed_on": "2026-11-20"},
        headers=h,
    ).status_code == 409
    logged_session_set = c.post(
        f"/api/exercises/{ex}/sets",
        json={
            "reps": 4,
            "weight": 50,
            "performed_on": "2026-11-20",
            "rest_seconds": 75,
        },
        headers=h,
    )
    assert logged_session_set.status_code == 201, logged_session_set.text
    assert c.get("/api/workout-sessions/active", headers=h).json()["rest_seconds"] == 75
    ended = c.post(
        f"/api/workout-sessions/{active_session['id']}/end", headers=h
    )
    assert ended.status_code == 200, ended.text
    assert ended.json()["rest_seconds"] == 75
    assert ended.json()["duration_seconds"] >= 0
    assert c.get("/api/workout-sessions/active", headers=h).json() is None
    session_day = c.get("/api/history/dates/2026-11-20", headers=h).json()
    assert session_day["total_rest_seconds"] == 75
    assert session_day["workouts"][0]["session_id"] == active_session["id"]
    assert session_day["workouts"][0]["rest_seconds"] == 75
    assert session_day["workouts"][0]["duration_seconds"] == ended.json()["duration_seconds"]
    session_report = c.get("/api/reports", headers=h).json()
    assert any(item["id"] == active_session["id"] and item["rest_seconds"] == 75
               for item in session_report["sessions"])
    assert c.get("/api/history", headers=h).json()["total_rest_seconds"] >= 75
    assert c.put(
        f"/api/sets/{logged_session_set.json()['id']}",
        json={"reps": 4, "weight": 50, "performed_on": "2026-11-21"},
        headers=h,
    ).status_code == 200
    moved_session_day = c.get("/api/history/dates/2026-11-21", headers=h).json()
    assert moved_session_day["total_session_seconds"] == ended.json()["duration_seconds"]
    moved_session = next(
        item for item in c.get("/api/reports", headers=h).json()["sessions"]
        if item["id"] == active_session["id"]
    )
    assert moved_session["date"] == "2026-11-21"

    print("backend OK")
