-- Migration number: 0002 	 2026-12-05T19:56:33.252Z
-- Admin panel sign-in with username and password (replaces Cloudflare Access).
-- From here on, audit_log.actor holds the admin's username.

-- One row per open session. Only the SHA-256 of the cookie token is stored,
-- so reading this table does not give anyone a working session. The
-- account's password hash at sign-in is kept so a new password ends the
-- sessions opened with the old one.
CREATE TABLE admin_sessions (
	token_hash TEXT PRIMARY KEY,
	username TEXT NOT NULL,
	account_hash TEXT NOT NULL,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	expires_at TEXT NOT NULL
);

CREATE INDEX admin_sessions_expires_at ON admin_sessions (expires_at);

-- Recent sign-in attempts, to refuse an address after repeated failures.
-- Rows older than a day are deleted on each successful sign-in.
CREATE TABLE admin_sign_in_attempts (
	id INTEGER PRIMARY KEY,
	client_address TEXT NOT NULL,
	username TEXT NOT NULL,
	succeeded INTEGER NOT NULL CHECK (succeeded IN (0, 1)),
	attempted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX admin_sign_in_attempts_address_time ON admin_sign_in_attempts (client_address, attempted_at);
