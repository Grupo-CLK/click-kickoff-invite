-- Migration number: 0001 	 2026-12-04T20:52:09.549Z
-- Initial schema for the kickoff invitations.
-- An invitation is a party: one host plus the companions the host adds.
-- Seating is assigned to the whole invitation so a party is never split.

CREATE TABLE seating_tables (
	id INTEGER PRIMARY KEY,
	name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(name)) > 0),
	capacity INTEGER NOT NULL CHECK (capacity > 0),
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE invitations (
	id INTEGER PRIMARY KEY,
	-- Secret token of the personalized link.
	token TEXT NOT NULL UNIQUE,
	guest_name TEXT NOT NULL CHECK (length(trim(guest_name)) > 0),
	email TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(trim(email)) > 0),
	status TEXT NOT NULL DEFAULT 'pending'
		CHECK (status IN ('pending', 'attending', 'declined', 'standby')),
	responded_at TEXT,
	max_companions INTEGER NOT NULL DEFAULT 0 CHECK (max_companions >= 0),
	-- Envelope opens used; the limit lives in application code.
	open_count INTEGER NOT NULL DEFAULT 0 CHECK (open_count >= 0),
	seating_table_id INTEGER REFERENCES seating_tables (id) ON DELETE RESTRICT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX invitations_seating_table ON invitations (seating_table_id);

CREATE TABLE attendees (
	id INTEGER PRIMARY KEY,
	invitation_id INTEGER NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
	role TEXT NOT NULL CHECK (role IN ('host', 'companion')),
	full_name TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
	email TEXT COLLATE NOCASE,
	-- Secret value encoded in this person's QR code.
	qr_code TEXT NOT NULL UNIQUE,
	checked_in_at TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX attendees_invitation ON attendees (invitation_id);
CREATE UNIQUE INDEX attendees_one_host_per_invitation ON attendees (invitation_id) WHERE role = 'host';

CREATE TABLE link_opens (
	id INTEGER PRIMARY KEY,
	invitation_id INTEGER NOT NULL REFERENCES invitations (id) ON DELETE CASCADE,
	opened_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
	user_agent TEXT
);

CREATE INDEX link_opens_invitation ON link_opens (invitation_id);

CREATE TABLE audit_log (
	id INTEGER PRIMARY KEY,
	-- Admin email, 'guest', or 'system'.
	actor TEXT NOT NULL,
	action TEXT NOT NULL,
	entity TEXT NOT NULL,
	entity_id INTEGER,
	-- JSON object with the relevant before/after values.
	details TEXT,
	created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX audit_log_entity ON audit_log (entity, entity_id);
CREATE INDEX audit_log_created_at ON audit_log (created_at);
