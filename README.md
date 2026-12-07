# SkillFlex - Flask + SQLite

## Run

```sh
pip install flask
python campus_server.py
```

Open http://127.0.0.1:5000. Use Flask rather than opening HTML files directly.
The application creates/migrates `skillflex.db` without resetting existing data.
Set `SKILLFLEX_DATABASE` to use a different database for testing.

## Code map for a viva

| File | Responsibility |
| --- | --- |
| `campus_server.py` | Flask routes, validation, database operations and application rules |
| `schema.sql` | SQLite table and index definitions |
| `bubt_directory.py` | The exact 50 fixed names, IDs and roles |
| `skillflex.db` | Saved users, sessions, tasks, bids, messages and wallet history |
| `js/session_auth.js` | Tab login, authenticated fetch, shared formatting and navigation |
| `js/tasks_bids.js` | Task cards, proposals and task approval controls |
| `js/private_chat.js` | Contact selection, task context and incremental chat polling |
| `js/escrow_wallet.js` | Wallet rendering, approval simulation, withdrawal and CSV export |
| `js/quiz.js` | Questions, offline fallback, scoring and per-user leaderboard |
| `css/style.css` | The shared stylesheet used by every current page |
| `test_campus_server.py` | Regression checks using disposable databases |

The HTML pages are `index.html`, `post-task.html`, `browse-tasks.html`,
`wallet.html` and `quiz.html`. Each loads the shared application script and
only the feature scripts it needs. There is no frontend framework.

| Page | Single job |
| --- | --- |
| `index.html` | Campus home page and welcome |
| `post-task.html` | Create a task post |
| `browse-tasks.html` | Find tasks, submit proposals and manage assigned work |
| `wallet.html` | Review escrow, payments and withdrawals |
| `quiz.html` | Practice questions and view scores |

Explain a request in this order:

1. The browser collects input and calls `SkillFlex.apiRequest()`.
2. The request carries the current tab's bearer token.
3. `authenticated` looks up the token hash and identifies the user.
4. The route validates input and uses parameterized SQLite queries.
5. `db_session()` commits successful changes and always closes the connection.
6. Flask returns JSON; the feature script updates the page.

`init_db()` reads the schema, adds missing columns for older installations,
and upserts the fixed directory. SQL lives in `schema.sql` so table definitions
do not obscure the routes. Login and verification intentionally share one
function: `/api/login` and `/api/verify` are aliases, not duplicate handlers.

## Identity and private chat

The fixed directory always supplies canonical names and roles. Unknown
11-digit IDs receive `BUBT Member <last4digits>` and the BUBT Member role.
IDs 20245103101-20245103103 are not part of the fixed 50-entry directory.

Login tokens live in SQLite as hashes and in the current tab's `sessionStorage`
as bearer tokens. They expire after seven days. Cookies/shared local storage
do not control identity; logging into a different ID in another tab does not
replace the first tab's token. Duplicating a browser tab can initially copy its
session, so switch accounts in the duplicate to create a separate token.
Login is an ID lookup for this project; it does not prove ownership of an ID.

Chat queries always use the authenticated sender/receiver pair. Task-specific
chat additionally validates the poster and filters by task ID. Chat polls every
two seconds, keeps existing bubbles, and appends only new message IDs. It does
not reset typing focus or move someone reading older messages. Partner/task
selection persists per tab and user. Recent contacts are labelled Active chat.
Your Post lists its senders/bidders first, followed by the full BUBT directory;
the current user is always excluded. Existing encrypted records remain stored;
the simplified chat displays placeholders for them and sends ordinary messages.

## Tasks, bids and client approval

- Members create tasks under their own ID. Older unowned tasks receive a fixed
  directory poster during migration.
- Proposals record the bidder, amount, delivery days and message in SQLite.
- The client chooses **Accept & fund escrow**. The agreed amount leaves the
  client's Available Balance and is locked against that task and member.
- The accepted member marks work completed after sharing deliverables in chat.
- Only the funding client can approve Submitted work and release payment once.
  The member receives 85%; the other 15% is recorded as platform fees.
- Task cards link to `wallet.html?task_id=<ID>` for the corresponding escrow.

Locked Amount includes funded client escrows and incoming member escrows.
Funding changes the client's available funds; approval credits the member's
available funds. Released task escrows cannot be paid twice. Proposal changes
are blocked once funding is accepted.

## Wallet presentation flow

**Simulate task approval** stays enabled whenever the wallet is loaded and no
request is in progress, including when Locked Amount is zero.

- It first releases an eligible escrow: an existing unlinked record, or a
  submitted task for which the current user is the funding client.
- If no eligible escrow exists, it records an illustrative BDT 1,200.00 task
  payout: BDT 180.00 fee and BDT 1,020.00 added to Available Balance. Titles
  rotate through realistic campus tasks and include `(simulation)`.
- This fallback works even with zero available funds. It does not debit, unlock
  or approve an unfinished task or another client's escrow.
- The same `credit_task_payout()` calculation is used for actual releases and
  simulation. All stored amounts use integer paisa to avoid rounding drift.

**Withdraw** asks for an amount up to Available Balance, rejects invalid or
excessive amounts, and records a negative Withdrawal transaction. **Download
CSV** exports the current history with local dates, task/client/member details,
gross amount, fee and signed net amount. Balances/history update immediately,
survive reloads and refresh when returning to the wallet tab. SQLite serializes
wallet writes to prevent concurrent overdrafts and duplicate releases.

New presentation wallets start with BDT 3,250.00 locked, BDT 5,840.00 available
and BDT 375.00 in prior payout fees. Those totals reconcile to a BDT 7,215.00
opening balance, BDT 3,250.00 escrow funding, BDT 2,125.00 previous net payout
and BDT 250.00 previous withdrawal. Existing wallets are preserved. Old sample
labels are cleaned without changing their amounts, dates or transaction IDs.
Wallet funds and withdrawals are internal project records, not bank transfers.

## Main JSON routes

| Route | Purpose |
| --- | --- |
| `POST /api/login`, `POST /api/verify` | ID lookup; returns user and token |
| `GET /api/session`, `POST /api/logout` | Validate or revoke current token |
| `GET/POST /api/tasks` | Browse or create tasks |
| `GET /api/bids`, `GET/POST /api/tasks/<id>/bids` | Read or submit proposals |
| `POST /api/tasks/<id>/escrow` | Client accepts and funds `bid_id` |
| `POST /api/tasks/<id>/submit-work` | Accepted member submits completed work |
| `POST /api/tasks/<id>/approve` | Client releases submitted work's escrow |
| `GET /api/chat/users` | Directory/recent contacts; optional poster-only `task_id` |
| `GET/POST /api/chat/messages` | Private pair history/messages; optional `task_id` |
| `GET /api/wallet` | Wallet summary, escrows and history |
| `POST /api/wallet/approve` | Release an eligible escrow or simulate a payout |
| `POST /api/wallet/withdraw` | Withdraw `amount`, e.g. `"500.25"` |
| `POST /api/generate-quiz` | Five questions; optional Gemini with local fallback |

Validation errors return JSON 400, forbidden/missing sessions return JSON 403,
and unexpected API failures return JSON 500 rather than an HTML error page.
Browser connection failures show a readable message. Quiz scores are stored
per user in the browser; questions remain available without an AI service.

## Check the project

```sh
python -m unittest -v test_campus_server.py
```

For a presentation, use Nirasha (20245103061) as client, Nisa (20245103056) as
member, and Asha (20245103158) in a third window. Check a proposal, funding,
work submission, client approval and private chat. Then open Wallet, release
its starter escrows, click simulation again with zero locked funds, withdraw,
and download CSV. Practice a quiz and refresh to verify identity persistence.

## Unused and temporary files

- Removed: root `app.js` (unused compatibility loader) and root `style.css`
  (unused old stylesheet). Every current HTML page uses `js/session_auth.js` and
  `css/style.css` instead.
- Safe to remove after local testing: `.tmp/` (disposable test databases,
  browser profiles, screenshots, downloads and browser check scripts).
- Safe to remove: `__pycache__/` and `*.pyc`; Python recreates them.
- Keep `skillflex.db`: it contains saved application data. Keep `.venv/` if
  using its installed Python/Flask environment. Keep the source and tests.
