# Sign a persona in on a test server (Chrome)

For simulated-user runs: an orchestrator signs a test user in, in the shared Chrome profile, then hands the
persona a tab that is already signed in. It uses Chrome tools (`javascript_tool`), so it isn't a script.
Shell paths are relative to `apps/frontend/`.

## Why this host

Serve persona runs on a `*.localhost` name, e.g.
`serve.sh --workspace --db vft_ust --port 3003 --host ust.localhost --with-report-server`:

- **Not `localhost`.** The shared profile holds the developer's own httpOnly `authjs.session-token` for
  `localhost` (cookies ignore the port). A script can't overwrite an httpOnly cookie, so the write below
  would silently fail, and the tab would stay signed in as the developer.
- **Not `127.0.0.1`.** Next.js rewrites `127.0.0.1` to `localhost` in request URLs, so Auth.js sends its
  redirects (sign-out, sign-in) to `http://localhost:PORT`, whatever `AUTH_URL` says. A persona who signs out
  lands on `localhost` as the developer.
- **`ust.localhost` works.** Chrome and curl resolve `*.localhost` to loopback, it shares no host-only
  cookies with `localhost`, and Next leaves the name alone, so sign-out stays on it. `serve.sh` binds
  127.0.0.1, so curl and server-side calls can also use `http://127.0.0.1:PORT`.

## Sign in

`BASE=http://ust.localhost:3003`. Test users must already exist in the DB (`session.sh --db vft_ust --list`).
`vft_ust` copied from `postgres1` has no Admin; the reset script seeds one (`ust-admin`), or insert a `User` with
`privilegeLevel` `Admin` and no jurisdictions.

1. Make a token for exactly the user you want:
   ```bash
   .claude/skills/run-frontend/session.sh --db vft_ust --jurisdiction "ROCHESTER 17" Leader
   .claude/skills/run-frontend/session.sh --db vft_ust --user <id> Admin
   ```
2. In an orchestrator tab on `$BASE/api/auth/session` (open the first URL in each new tab with
   `?qa_agent=1`), run this with `javascript_tool`, after filling in `TOK` and `want`. It sets the cookie and checks
   the privilege and jurisdictions. Go on only if it returns `ok: true`.
   ```js
   const TOK = "run-frontend-leader-…";
   const want = { privilegeLevel: "Leader", jurisdictions: ["ROCHESTER LD 17"] }; // Admin: []
   const session = () => fetch("/api/auth/session", { cache: "no-store" }).then(r => r.json());
   let out;
   if (await session() !== null) {
     out = { ok: false, why: "already signed in here: run Sign out first" };
   } else {
     document.cookie = `authjs.session-token=${TOK}; path=/; SameSite=Lax`;
     const s = await session();
     const r = s ? await fetch("/api/user/jurisdictions") : null; // Leader and above
     const j = r && r.ok ? await r.json() : [];
     const got = { privilegeLevel: s?.privilegeLevel ?? null,
       jurisdictions: j.map(x => `${x.cityTown} LD ${x.legDistrict ?? "*"}`).sort() };
     out = { ok: got.privilegeLevel === want.privilegeLevel &&
       JSON.stringify(got.jurisdictions) === JSON.stringify(want.jurisdictions), host: location.host, got };
   }
   out
   ```
   Jurisdictions are the user's for the active term. The `session` response also holds the user's name and
   email: don't copy those into run notes.
3. Close the orchestrator tab. The cookie applies to the whole host in the profile, so the persona's own tab
   (e.g. `$BASE/?qa_agent=1&qa_run=<run-id>`) opens signed in.

## Sign out, or swap users

A script can't replace the cookie once Auth.js has re-issued it as httpOnly (the guard in step 2 catches this).
To clear it:

1. `.claude/skills/run-frontend/session.sh --db vft_ust --cleanup` (or reset the DB), which deletes the Session
   rows. It deletes every `run-frontend-*` session in the DB, so run one orchestrator per DB at a time.
2. Load `$BASE/api/auth/session` once in a tab. Auth.js sees an invalid session and clears the cookie.
3. To swap, run Sign in again for the next user.

At the end of a run, steps 1 and 2 leave no session behind: `fetch("/api/auth/session")` returns `null`.

## Invitee (not a scripted flow)

Issuing an invite sends no email. `POST /api/admin/invites` (as Admin) returns `inviteUrl` on `$BASE`, and it
refuses an email that already has a User. Google sign-in can't be automated, so: issue the invite as Admin, then
insert a ReadAccess `User` with that email, sign it in as above, and give the persona the invite URL. The invite
page applies a matching invite for a signed-in user. The skipped "Sign in with Google" click is a known gap.
