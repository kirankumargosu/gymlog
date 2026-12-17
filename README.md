# Gosu Gym

Run it:

    cp .env.example .env          # then set SECRET_KEY:  openssl rand -hex 32
    docker compose up -d --build  # app on http://<server>:80

The SQLite database is stored outside the project in `/home/user/data/gymlog.db`
by default. Set `DB_DIR` in `.env` to choose another host directory. `DB_PATH`
defaults to `/data/gymlog.db` inside the container; if overridden, keep it under
`/data` so the database remains on the host-mounted directory.

Images (nginx serves ./images, no rebuild needed):

    images/exercises/<workout-name-slug>.png   e.g. barbell-bench-press.png
    images/muscles/<muscle-slug>.png           e.g. mid-chest.png

Slug = lowercase, non-alphanumerics replaced by "-". Missing images show a placeholder.

Workout photos uploaded on an exercise detail page are stored under
`gymlog/exercise_photos/` beside the SQLite database (for Docker, in the
configured `DB_DIR`). JPEG, PNG, and WebP files up to 10 MB are supported.
Photos saved in the previous `exercise_photos/` directory remain accessible.

Local dev:

    cd backend && uv run uvicorn app.main:app --reload
    cd frontend && npm install && npm run dev

To enable Google sign-in, create an OAuth 2.0 web client in Google Cloud,
authorize the app's origin, and set `GOOGLE_CLIENT_ID` in `.env`. Rebuild the
web container after changing it. For local development, set
`VITE_GOOGLE_CLIENT_ID` in `frontend/.env` to the same client ID. Password
registration and login remain available if Google sign-in is not configured.
Google sign-in reuses an existing account with the same verified email address.

The web container exposes `/health` as an alias for the API's `/api/health`
response. To monitor GymLog from the Dashboard container, configure the probe
host as `host.docker.internal`, its port as GymLog's `WEB_PORT` (default `8080`),
and its path as `/health`.

Local development also defaults to `/home/user/data/gymlog.db`; set `DB_PATH`
to use a different file.

New accounts start with an empty plan. From **My plan**, users can create groups,
add or move workouts between groups, and edit, reorder, or create exercises.
The workout log selects a group and then a workout/day within that group.
Users can also make a group public for others to import. Importing creates a
separate private copy of its sessions and exercises; edits to the source or
imported copy do not sync, and workout history is never copied. Removed items
keep their logged set history. `backend/data/workouts.csv` remains available as
a starter-template dataset but is not automatically added to new accounts.

**History → Reports** summarizes workout consistency, lifting volume, exercise
progress and personal bests, current-plan coverage, muscle-group balance, and
workout averages. Reports can be shared as an image where the browser supports
file sharing, or downloaded as PNG. Session duration and scheduled workout
adherence are not tracked; plan coverage is based on logged exercises compared
with the current plan.

## Database schema

The schema is created by `backend/app/db.py`; API reads and writes are
implemented in `backend/app/main.py`. The diagram below shows application
foreign-key relationships. `1 ── 0..*` means one parent row can have zero or
more child rows.

```mermaid
erDiagram
    users {
        int id PK
        text email UK
        text password_hash
    }
    profiles {
        int user_id PK, FK
        text name
        text date_of_birth
        real height_cm
        real weight_kg
        text goal
    }
    settings {
        int user_id PK, FK
        text unit
        int auto_advance
    }
    workout_groups {
        int id PK
        int user_id FK
        text name
        int position
        int active
        boolean is_public
    }
    workouts {
        int id PK
        int user_id FK
        int group_id FK
        text name
        int position
        int active
    }
    plan_exercises {
        int id PK
        int workout_id FK
        text name
        text muscle_group
        text muscle
        text description
        int position
        int active
    }
    workout_sets {
        int id PK
        int user_id FK
        int plan_exercise_id FK
        int workout_id FK
        text performed_on
        int set_no
        int reps
        real weight_kg
    }
    exercise_photos {
        text id PK
        int user_id FK
        int plan_exercise_id FK
        text performed_on
        text caption
        text filename
        text media_type
        text created_at
    }
    users ||--o| profiles : has
    users ||--o| settings : has
    users ||--o{ workout_groups : owns
    users ||--o{ workouts : owns
    users ||--o{ workout_sets : logs
    users ||--o{ exercise_photos : uploads
    workout_groups ||--o{ workouts : contains
    workouts ||--o{ plan_exercises : contains
    workouts ||--o{ workout_sets : records
    plan_exercises ||--o{ workout_sets : has
    plan_exercises ||--o{ exercise_photos : has
```

Age is calculated from `date_of_birth` for display and is not stored.

### Application tables

| Table | Purpose |
|---|---|
| `users` | Login accounts and password hashes. |
| `profiles` | One-to-one personal details for each account. |
| `settings` | One-to-one workout preferences, including weight unit and auto-advance. |
| `workout_groups` | User-owned plan sections, such as Drive and Refine; `position` controls display order and `is_public` allows importing a copy. |
| `workouts` | User-owned workout sessions within a group. `active` marks removed sessions without discarding history. |
| `plan_exercises` | Exercises within a workout, including instructions and target muscles. `active` supports removal while preserving past sets. |
| `workout_sets` | **Current logged set data.** Each row records one set, its date, reps, and weight (stored in kilograms), linked to the account, workout, and plan exercise. The Workout and History pages read this table. |
| `exercise_photos` | Photo metadata and captions associated with an account, exercise, and workout date. The image bytes are stored as files in `exercise_photos/` beside the SQLite database, not as blobs in this table. |

The CSV at `backend/data/workouts.csv` is a starter-template dataset; its rows
are not automatically copied into newly registered accounts.

The `workout_sets.workout_id` column records the session as well as the
`plan_exercise_id`; the API uses it to produce workout-level reports efficiently.
Both references are associated with the same account. App queries also filter
records by the authenticated `user_id`.

SQLite may create internal tables such as `sqlite_stat1` for query-planner
statistics. They are managed by SQLite and are not GymLog application tables.

Outside access: forward 80/443 to this host and terminate TLS in front (certbot or Cloudflare Tunnel / Nginx Proxy Manager pointing at port 80).
