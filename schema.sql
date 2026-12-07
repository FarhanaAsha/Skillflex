-- Tables used by SkillFlex. Existing data is preserved on startup.

CREATE TABLE IF NOT EXISTS users (
    student_id TEXT PRIMARY KEY,
    name TEXT,
    department TEXT,
    semester TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT,
    category TEXT,
    budget INTEGER,
    deadline TEXT,
    description TEXT
);

CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    student_id TEXT NOT NULL REFERENCES users(student_id),
    expires_at TEXT NOT NULL DEFAULT (datetime('now', '+7 days'))
);
CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id TEXT NOT NULL REFERENCES users(student_id),
    receiver_id TEXT NOT NULL REFERENCES users(student_id),
    message_text TEXT NOT NULL,
    is_encrypted INTEGER NOT NULL DEFAULT 0 CHECK (is_encrypted IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS messages_pair ON messages(sender_id, receiver_id, id);
CREATE TABLE IF NOT EXISTS bids (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL REFERENCES tasks(id),
    bidder_id TEXT NOT NULL REFERENCES users(student_id),
    amount INTEGER NOT NULL,
    delivery_days INTEGER NOT NULL,
    message TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(task_id, bidder_id)
);
CREATE TABLE IF NOT EXISTS wallet_accounts (
    student_id TEXT PRIMARY KEY REFERENCES users(student_id)
);
CREATE TABLE IF NOT EXISTS wallet_escrows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES users(student_id),
    title TEXT NOT NULL,
    amount_paisa INTEGER NOT NULL CHECK(amount_paisa > 0),
    status TEXT NOT NULL CHECK(status IN ('Locked', 'Released'))
);
CREATE TABLE IF NOT EXISTS wallet_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id TEXT NOT NULL REFERENCES users(student_id),
    escrow_id INTEGER REFERENCES wallet_escrows(id),
    title TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    amount_paisa INTEGER NOT NULL,
    gross_paisa INTEGER NOT NULL DEFAULT 0 CHECK(gross_paisa >= 0),
    fee_paisa INTEGER NOT NULL DEFAULT 0 CHECK(fee_paisa >= 0),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS wallet_transactions_user ON wallet_transactions(student_id, id);
