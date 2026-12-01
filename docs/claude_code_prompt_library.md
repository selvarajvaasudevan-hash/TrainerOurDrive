# Prompt for Claude Code: library, phase 1 (backend)

Before pasting this, create the Supabase project and put its connection string into `k8s/secrets.env` as `LIBRARY_DATABASE_URL` (see the design doc, "Supabase setup"), and put the YouTube Data API key there as `YOUTUBE_API_KEY`. Put the design doc's content in the repo as `docs/library-design.md` if you want Claude Code to read it; this prompt is complete without it.

Paste everything below the line into Claude Code, from the repo root (WSL).

---

Create a new branch `library-phase1` from the current branch `captions-only-hosted-models`. Implement phase 1 of the library: a permanent, shared video library in Supabase (Postgres), filled by the transcript pipeline and read by new API endpoints. No page changes in this phase. You may commit and deploy at the end as described; do not push to the git remote. Show me the output of every check marked **Show**.

## Goal

- Every finished transcript-mode video is kept for good: its metadata in Supabase, its story JSON in MinIO under `library/yt/<video_id>/story.json` (no expiry).
- A job for a video already in the library finishes at once from the library, with no YouTube, model or story-worker call.
- Videos with an 18+ age limit never enter the app.
- A daily job removes videos that are gone, private, no longer embeddable, age-restricted or live.
- New API endpoints serve the dashboard rows, search, video details and each user's catalog, watchlist and progress.
- `LIBRARY_ENABLED=0` must behave exactly as the app does today.

## 1. Database

1. Add `psycopg[binary]` (version 3) to the backend's requirements. This is the one new dependency.
2. Write `db/library/001_init.sql`:
   - `videos`: `video_id text primary key`, `title`, `channel`, `channel_id`, `description`, `thumbnail_url`, `language`, `language_name` (text), `duration_s integer`, `published_on date`, `yt_categories text[]`, `tags text[]`, `category text not null default 'other'` (learning, news, music, entertainment, kids, other), `age_limit integer not null default 0`, `made_for_kids boolean`, `views bigint`, `likes bigint`, `caption_kind text`, `readability integer`, `sentences integer`, `words integer`, `unique_words integer`, `words_per_minute real`, `story_key text not null`, `status text not null default 'ready'` (ready, unavailable, removed), `added_by text`, `added_at timestamptz not null default now()`, `last_checked_at timestamptz not null default now()`, and `search tsvector` generated always from title (weight A), channel and tags (B) and description (C) with the `simple` text-search configuration (titles are in many languages).
   - Indexes: GIN on `search`; `(status, language, category)`; `(status, added_at desc)`; `(status, last_checked_at)`.
   - `user_videos`: `user_hash text`, `video_id text references videos on delete cascade`, primary key both, `added_at timestamptz default now()`, `on_watchlist boolean default false`, `last_position_s real`, `last_watched_at timestamptz`. Index `(user_hash, added_at desc)`.
   - `channel_rules`: `channel_id text primary key`, `category text not null`, `note text`.
   - `alter table ... enable row level security` on all three, with no policies (Supabase's public keys then read nothing; the app connects as the database owner).
   - A `schema_migrations(version text primary key, applied_at timestamptz default now())` row for `001`.
3. Write `ci/gpu/library-migrate.sh`: reads `LIBRARY_DATABASE_URL` from `k8s/secrets.env` (never prints it), applies every `db/library/*.sql` not yet in `schema_migrations`, in order, each in a transaction. Use `psql` if installed in WSL, else a small Python runner with psycopg.

## 2. `services/common/library.py`

One module owns all database access:

- Settings: `LIBRARY_ENABLED` (default `"0"`), `LIBRARY_DATABASE_URL` (Secret). Connect lazily with a small pool (psycopg_pool if it comes with the package, else one connection per call with a short connect timeout). `enabled()` is false when either is missing.
- `get_ready(video_id)` → the row or None.
- `upsert_video(row: dict)` → insert or update by `video_id` (keeps `added_by` and `added_at` of the first insert).
- `add_user_video(user_hash, video_id)`, `set_watchlist(user_hash, video_id, on)`, `set_progress(user_hash, video_id, seconds)`.
- `set_status(video_id, status, checked=True)`, `refresh_counts(video_id, views, likes)`.
- `rows(user_hash)`, `search(q, lang, category, caption, max_minutes, page)`, `languages()`, `video(video_id, user_hash)`, `my_catalog(user_hash)`, `watchlist(user_hash)`, `due_for_recheck(limit)`: plain SQL, only `status = 'ready'` rows except where noted. Search uses `websearch_to_tsquery('simple', q)` ranked with `ts_rank`; an empty `q` returns newest first.
- `remove_user_video(user_hash, video_id)`: deletes only that user's `user_videos` row. Nothing a user does can change or remove a `videos` row.
- `category_for(meta, channel_id, made_for_kids)`: a `channel_rules` row wins; else `made_for_kids` true → kids; else map YouTube's categories: Education → learning; News & Politics → news; Music → music; Entertainment, Comedy, Film & Animation → entertainment; anything else → other.
- Every function the worker or story worker calls is fail-soft: it logs and returns None or False on a database error, and never raises into a stage. The API functions may raise; the API turns that into a 503.

## 2b. `services/common/youtube_api.py`: YouTube Data API v3

A small client with plain `requests` (already a dependency), key from `YOUTUBE_API_KEY` (Secret; empty = the client is off and every caller falls back as described below).

- `videos(ids)` → `{video_id: info}` for up to 50 ids per request, one `videos.list` call with `part=status,contentDetails,statistics` (1 quota unit per request). `info` = `privacy_status`, `embeddable`, `made_for_kids`, `age_restricted` (`contentDetails.contentRating.ytRating == "ytAgeRestricted"`), `views`, `likes`. An id missing from the response = the video is gone.
- 403 with a quota reason → raise a `QuotaExceeded` error; any other error → a `YouTubeApiError`. Never log the key or the request URL with the key in it.
- Free quota is 10,000 units a day; this app uses about 1 unit per new video plus 1 per 50 videos re-checked.

## 3. Worker: `services/worker/transcript_stages.py` and `services/common/captions.py`

1. `captions.unusable_reason`: also return `"the video is age-restricted"` when `meta.get("age_limit") or 0` is 18 or more (raised as `NotAllowed` like the other reasons).
2. In `captions()`, right after the YouTube id check and before the shared-cache lookup: if `library.enabled()` and `library.get_ready(vid)` returns a row:
   - copy its story JSON (server side, `ctx.files.copy`) from `row["story_key"]` to this job's story location (`story.story_key(job_id)`), set this job's story state to `ready`, and add a `user_videos` row for the submitter (`user_key(job.email)`);
   - set `ctx.data` so that `english` and `story_handoff` do nothing for this job (for example `ctx.data["library_hit"] = True` and check it at the top of both), and `finalize` still makes the story link;
   - log `[library] <vid>: from the library, no YouTube or model calls`.
   If the copy fails, log it and fall through to the normal path. Keep the old `cache/yt/` lookup as a fallback after this.
3. After `unusable_reason` passes, when the YouTube API client is on, call `youtube_api.videos([vid])` once: `age_restricted` true → `NotAllowed("the video is age-restricted")`; keep `made_for_kids` for the save step. Any API error (including quota) is logged and ignored here: the job carries on with `made_for_kids` unknown.
4. Keep the metadata the stage already reads, for the save step: put `meta_for_library = {title, channel, channel_id, description (first 2000 characters), thumbnail (best thumbnail URL), upload_date, categories, tags, view_count, like_count, age_limit, duration, made_for_kids}` into `ctx.data`, plus `caption_kind` and `readability` (already there).
5. `story_handoff`: add `"library": ctx.data.get("meta_for_library")` and `"caption_kind"`, `"readability"` to `source.json`.
6. `finalize`: stop writing the two transcript files and drop the `en` / `src` links; keep the story link. Check the page code for anything that reads `links["en"]` or `links["src"]` and tell me what you found; if the page needs them, keep them and say so instead.

## 4. Story worker: `services/story/stages.py`

In `publish_stage`, after the story is written and its state set to ready, when `library.enabled()` and the source has `route == "captions"` and a `video_id`:

1. Copy the story JSON to `library/yt/<video_id>/story.json`.
2. Compute `sentences`, `words` (word tokens), `unique_words` (distinct `gloss.word_key`), and `words_per_minute` = words / (last word's `end_ms` − first word's `start_ms`) × 60 000, or None when there are no word times.
3. `upsert_video` with the metadata from `source.json` (`library` block), the category from `category_for`, `story_key`, `status='ready'`, `added_by` = the job's user hash, `last_checked_at=now()`.
4. `add_user_video` for the submitter.

All of it fail-soft: a library problem is logged and never fails the story. The job's own story files and their expiry stay exactly as today.

## 5. Daily re-check

1. `services/library/recheck.py` (a `python -m` entry point): takes up to `LIBRARY_RECHECK_DAILY_MAX` (default 500) rows from `due_for_recheck` (ready, `last_checked_at` older than 24 h, oldest first).
   - **With the YouTube API client on (the normal case):** ask `youtube_api.videos` 50 ids at a time. Missing from the response, not `public`, not embeddable, or age-restricted → `status='unavailable'` (log the reason). Otherwise refresh views, likes, `made_for_kids` (and the category if it changes to or from kids) and `last_checked_at`. On `QuotaExceeded` or another API error, switch to the yt-dlp path below for the rest of the run.
   - **yt-dlp path (no key, or the API failed):** for each video run `captions.fetch_meta`, one at a time, `LIBRARY_RECHECK_PAUSE_SECONDS` (default 2) apart, and apply the rules below.
   - `MetaError` whose message says the video is unavailable, private, removed or terminated → `status='unavailable'`.
   - Any other `MetaError` or a timeout → leave the status, do not update `last_checked_at`, count it as an error. Stop the run after 10 errors in a row (YouTube or the network is having trouble).
   - Metadata read: `unusable_reason(meta)` not None → `unavailable` (log the reason); else refresh views and likes and `last_checked_at`.
   - Log one summary line: checked, still ready, made unavailable, errors.
2. `k8s/39-library-recheck.yaml`: a CronJob in namespace `dubbing`, once a day at a quiet hour (pick 07:13 UTC), `concurrencyPolicy: Forbid`, the worker image, the same ConfigMap and Secret as the worker, small CPU and memory requests, `backoffLimit: 0`, keeping the last 3 finished jobs. Follow the style of the other manifests and make sure the deploy script applies it (or tell me the command).

## 6. API endpoints

In the api service, signed-in users only (same session check as the existing endpoints), all returning 404 with a clear message when `LIBRARY_ENABLED` is off:

| Endpoint | Behaviour |
| --- | --- |
| `GET /library/rows` | Continue watching (this user's `user_videos` with a position, newest), Recently added, then one row per category; up to 20 cards each; empty rows left out |
| `GET /library/search?q=&lang=&category=&caption=&max_minutes=&page=` | 24 cards per page, best match first |
| `GET /library/languages` | `[{language, language_name, count}]` |
| `GET /library/video/{video_id}` | Details for the info panel, plus this user's watchlist flag and position |
| `POST /library/add` with `{"url": ...}` | Valid YouTube link only. In the library: add to My Catalog and return `{"video_id", "in_library": true}`. Otherwise submit a normal transcript job through the existing submit path (same limits) and return `{"job_id", "in_library": false}` |
| `GET /me/catalog`, `GET /me/watchlist` | This user's cards, newest first |
| `DELETE /me/catalog/{video_id}` | Removes the video from this user's My Catalog only (`remove_user_video`); the shared catalog keeps it |
| `PUT /me/watchlist/{video_id}`, `DELETE /me/watchlist/{video_id}` | Add or remove; also adds the video to My Catalog |
| `PUT /me/progress/{video_id}` with `{"seconds": n}` | Saves the position (accept at most one write per user and video every 10 seconds) |
| `GET /story/by-video/{video_id}` | The library's story JSON (ready rows only) |

A card is: `video_id, title, channel, thumbnail_url, language, language_name, duration_s, category, caption_kind, words_per_minute, unique_words, on_watchlist, last_position_s`. Validate every `video_id` against the 11-character YouTube id pattern.

## 7. Settings

- `k8s/20-config.yaml`: `LIBRARY_ENABLED: "1"`, `LIBRARY_RECHECK_DAILY_MAX: "500"`, `LIBRARY_RECHECK_PAUSE_SECONDS: "2"`, each with a one-line comment.
- `k8s/secrets.env.example`: `LIBRARY_DATABASE_URL=` and `YOUTUBE_API_KEY=` (both empty). Never write the real value anywhere in the repo or the output.
- Do not add an expiry rule for `library/`. If the MinIO lifecycle code from the earlier change exists on this branch, make sure its rules cannot match `library/`.

## 8. Tests

Use an in-memory fake of `services/common/library.py`'s functions for the worker, story-worker and API tests; no real network or database in the normal test run. Add, at least:

- Library hit: the job copies the story, adds the user's catalog row, makes no `fetch_meta`, translate, gloss or story-queue call, and still gets a story link.
- Library miss: unchanged behaviour, and the story worker upserts the row with the right category, counts and story key.
- `LIBRARY_ENABLED=0`: no library call anywhere; behaviour as today.
- A database error during the save: logged, story still ready.
- `age_limit: 18` → `NotAllowed`, no model call.
- `category_for`: each mapping, `made_for_kids` → kids, and a `channel_rules` row overriding both.
- YouTube API (fake `post`/`get`): parses a `videos.list` reply; a missing id means gone; `ytAgeRestricted` → `NotAllowed` in the captions stage; a quota error in the captions stage is ignored; the key never appears in a log line or error message.
- Re-check with the API: one request per 50 videos; private, gone, embed off and age-restricted → `unavailable`; a quota error switches to the yt-dlp path.
- `DELETE /me/catalog/{video_id}` removes only that user's row; the `videos` row and other users' rows stay.
- Re-check: unavailable video → `unavailable`; embed turned off → `unavailable`; transient error → status kept, `last_checked_at` unchanged; 10 errors in a row stop the run.
- API: each endpoint's happy path, a signed-out request refused, a bad video id refused, `POST /library/add` for a library video vs a new one.
- Optional SQL test, skipped unless `LIBRARY_TEST_DATABASE_URL` is set: apply the migration to an empty database and run `search` and `rows` against a few rows.

Run the full test suite.

## 9. Commit, migrate, deploy

1. Commit on `library-phase1` with a clear message. Do not push.
2. If `k8s/secrets.env` has no `LIBRARY_DATABASE_URL`, stop here and tell me. If it has no `YOUTUBE_API_KEY`, carry on (the app falls back to yt-dlp) but say so.
3. `bash ci/gpu/library-migrate.sh`. **Show** its output and then the table list (`\dt` or an equivalent query), without printing the URL.
4. `bash ci/gpu/push-secrets.sh`
5. `bash ci/gpu/remote-deploy.sh library-phase1`, then apply the CronJob manifest if the script does not, and wait for `rollout status` of worker, story and api.
6. **Show** `kubectl --context ubuntu-gpu -n dubbing get cronjob` and one manual run of the re-check job (`kubectl create job --from=cronjob/<name> recheck-manual-<timestamp>`) with its log (it should report 0 checked on an empty library).

## Report back

The **Show** outputs, files changed, what you found about the page's use of the transcript links, anything you did differently from this prompt and why, and the test results. Then stop: I will submit a video myself and check that it appears in the library.
