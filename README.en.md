# Campus Planner

Campus Planner is a Korean-language web app for organizing classes and assignments by term. [한국어 안내](README.md)

## Start locally

Install Node.js 22 or later and Docker Compose. From the repository root, run the following commands.

```sh
npm run setup
docker compose up -d --build --wait
```

Open [the planner](http://localhost:3000) and use 회원가입 to create an account. The setup script creates random local secrets in a private `.env` file and preserves existing files. Keep it together with the database backup. Run `docker compose down` to stop the stack. Deleting the data volume erases your classes and accounts.

## Work with a term

Under 학기와 계정, choose your timezone and create a term or keep the initial undated term. Add one or more weekly meetings per course in 시간표. The planner rejects overlaps and accepts adjacent classes. Create tasks in 과제, optionally as up to 16 independent weekly assignments. Use the dashboard to check off tasks. Deleted tasks can be restored from the trash. Removing a course keeps its assignments.

Download an ICS file for term meetings and dated pending assignments. The initial term includes 16 weeks of meetings starting today. Calendar exports are snapshots. Use 다른 학기 자료 to download another term without switching. Each download link keeps the term shown on that page. A JSON download contains one term, notes and trash. Load it into a new term with a different name using the same account timezone. Imports support up to 4 MB, 100 courses and 2,000 tasks.

## Find a study period

Use **공강 찾기** on the dashboard. Pick a week, a same-day time range and a minimum duration of 5–720 minutes. Optionally limit results to class days. The search includes time before the first and after the last class in the term, and reflects cancellations and make-up classes. Undated class times, commutes, deadlines and personal events do not block time. A clock change that makes class times invalid or overlaps the search interval can exclude that day.

Choose a free interval to download one private study event as an ICS file. The server checks the active term, time zone and interval again. Imported events do not synchronize with later changes.

## Assignments by class day

Open 과제 → 수업일별 추가. Choose a course and up to 112 days in the term. Each actual class day, including a make-up day, can create one assignment. Set the deadline 0–7 days before class. Leave the time blank to use the first class time. Review the dates and uncheck any you want to skip. An existing title on the same course and due date prevents duplicates, including completed and discarded tasks. Revisit the preview if the schedule or timezone changes before saving. The batch is rolled back if it exceeds the term import limits. Later timetable edits leave saved deadlines in place.

## Change one class

Open a date on the home page and select a class. Use 이날만 휴강 to skip the class, or choose a date, time and room and select 보강 저장 to move it. Use 정규 수업으로 복원 to revert. The weekly timetable keeps the standard pattern. The home page, change list and new ICS downloads reflect the exceptions. Existing task deadlines stay in place. Changes that overlap another class are rejected, including attempts to restore an occupied slot.

Backups with exceptions use format 2. This version accepts formats 1 and 2. Restore the original occurrence before changing its regular weekday or start time. Deleting a course removes its exceptions.

## Existing MySQL database

Back up the database before upgrading. Use a dedicated schema and configure `.env` with `DB_USER`, `DB_PASSWORD`, `DB_NAME`, a random `SESSION_SECRET` of at least 32 characters and the full `APP_ORIGIN`. Use a local `DB_SOCKET` or set `DB_HOST`, `DB_PORT` and `DB_SSL_CA` for remote TLS. Run `npm ci`, `npm run migrate` and `npm start`. The migrator moves legacy courses and tasks into a default term and adds the v3 meeting_changes table. Run it on a copy first.

External access requires HTTPS and `NODE_ENV=production`. Use `TRUST_PROXY=1` only behind a trusted single proxy that overwrites forwarding headers. Accounts support password changes. Registration is open and email verification and recovery emails are not configured.

## API and tests

Keep the session cookie and get a CSRF token from `GET /api/session`. Send `_csrf` in forms and `X-CSRF-Token` for JSON writes. Refresh the token after sign-in, switching terms or restoring a term. An older tab can no longer submit changes to the new term. Copy any draft before refreshing. Get your term IDs and assignment counts from `GET /api/terms`. Use the optional `term_id` query parameter on `/export.json` and `/calendar.ics` to choose a specific term. Use `/api/tasks` and `/api/timetable` for the selected term. Pass the current `term_id` and record `version` when editing. Reload after a 409 response.

Run `npm test` for unit tests. For integration tests configure a separate migrated database with a name ending in `_qa` or `_test` and run `PLANNER_TEST_DB=1 npm run test:db`.
