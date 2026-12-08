-- Migration number: 0003 	 2026-12-07T00:00:00.000Z
-- Guest view sessions: opening the envelope of a personalized link spends one
-- of the invitation's opens and starts a 24-hour session, so the guest can
-- refresh the page and answer without spending another open. Only the
-- SHA-256 of the cookie token is stored.
CREATE TABLE guest_view_sessions (
	token_hash TEXT PRIMARY KEY,
	invitation_id INTEGER NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	expires_at TEXT NOT NULL
);

CREATE INDEX guest_view_sessions_expires_at ON guest_view_sessions (expires_at);
CREATE INDEX guest_view_sessions_invitation ON guest_view_sessions (invitation_id);
