# Gosu Gym Constitution

## Purpose

Gosu Gym helps people organize workouts, record training, and understand their
progress. Product and engineering decisions must protect the user's training
history, keep workout flows easy to use, and favor dependable changes over
unnecessary complexity.

## Core Principles

### I. User Ownership and Privacy

- Every user's profile, settings, plan, sets, and photos are private to that
  authenticated account.
- Every API operation that reads or changes user data must enforce ownership at
  the server boundary; hiding data in the UI is not authorization.
- Do not add analytics, external data sharing, or third-party services that
  process user data without an explicit product decision.

### II. Training History Is Durable

- Logged sets and workout photos are user records. Plan edits or removals must
  not silently erase their history.
- Prefer the existing soft-removal and history-preservation behavior when
  changing groups, workouts, or exercises.
- Treat dates, reps, weights, and exercise/workout associations as meaningful
  record data. Changes to their interpretation or storage require a deliberate,
  tested compatibility plan.
- Store set weights in kilograms in the database; convert to the user's chosen
  unit at API/UI boundaries. Keep volume calculations consistent with that
  convention.

### III. Clear, Accessible Workout Flows

- Optimize for the common tasks: choosing a workout, finding an exercise,
  logging a set, and reviewing progress.
- Interfaces must work on narrow screens and support keyboard navigation,
  visible focus, semantic controls, and clear labels for interactive elements.
- Provide understandable loading, empty, success, and error states. Do not
  silently disguise failures as successful or empty results.
- Keep muscle and exercise selection aligned with the user's existing plan
  unless a feature explicitly defines another source.

### IV. Preserve User Intent and Existing Behavior

- Make the smallest change that fully satisfies the requested behavior.
- Do not replace or restructure an established flow without an explicit
  product decision.
- Avoid destructive defaults. Ask or provide a clear confirmation when an
  action can remove or materially change user data.
- Keep frontend navigation, API contracts, and persisted data consistent when
  changing a feature.

### V. Secure, Explicit API and Data Boundaries

- Keep business validation and authorization in the FastAPI backend; frontend
  validation is for usability, not a substitute for server enforcement.
- Validate external input and return clear, appropriate errors for invalid,
  missing, conflicting, or unauthorized data.
- Parameterize SQL statements and avoid leaking credentials, tokens, or
  personal data through errors or logs.
- Keep API responses and frontend types aligned, and handle non-success
  responses explicitly.

### VI. Simple, Maintainable Architecture

- Use the established stack and patterns: React, TypeScript, and Vite in the
  frontend; FastAPI and SQLite in the backend.
- Prefer existing helpers and conventions over duplicate abstractions or new
  dependencies. Add a dependency only when it materially simplifies or enables
  the required behavior.
- Keep concerns in their existing layers: presentation and interaction in the
  frontend, authentication and domain rules in the backend, and durable records
  in SQLite.
- Keep directly related documentation accurate when behavior, setup, data
  handling, or user workflows change.

### VII. Verify Behavior, Not Just Compilation

- Add focused tests for new or changed behavior, especially authorization,
  history preservation, data conversions, and edge cases.
- Run the narrowest relevant checks first. At minimum, frontend changes must
  pass `cd frontend && npm run build`; backend behavior changes must run the
  relevant pytest coverage (including `backend/tests_smoke.py` when applicable).
- For user-facing interaction changes, verify the expected flow and states,
  including keyboard/mobile considerations when relevant.
- Report checks that could not be run and distinguish pre-existing warnings
  from failures introduced by the change.

## Technical Context

- Frontend: React 18, TypeScript, React Router, Vite.
- Backend: Python 3.12+, FastAPI, SQLite; pytest and HTTPX are used for
  backend testing.
- The database schema is defined in `backend/app/db.py`; API behavior is
  implemented in `backend/app/main.py`.
- Workout history is backed by `workout_sets`; plan templates are sourced from
  `backend/data/workouts.csv`.
- Uploaded exercise photos are stored as files beside the configured database
  and referenced by metadata in SQLite.

These are current project constraints, not a requirement to preserve a
particular implementation when a justified, backward-compatible improvement
is needed.

## Change Governance

- A feature or implementation that conflicts with this constitution must
  identify the conflict and its user/data impact in its specification before
  implementation.
- Amend this constitution when product principles or durable technical
  constraints change; do not silently bypass a principle for an individual
  feature.
- Keep specifications, plans, and implementation aligned with the principles
  above. Where principles appear to conflict, prioritize user privacy and
  training-history integrity, then accessibility and clarity, then
  implementation simplicity.
