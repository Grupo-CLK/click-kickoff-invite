// Shared by the server and the browser. It has no runtime imports (the client
// uses `import type` only), so it never pulls D1 code into the page.

export type CheckInSource = 'scanner' | 'admin';
export type CheckInTarget = { code: string } | { attendeeId: number; invitationId: number };

export type DoorPerson = {
	attendeeId: number;
	invitationId: number;
	role: 'host' | 'companion';
	fullName: string;
	invitationStatus: 'pending' | 'attending' | 'declined' | 'standby';
	tableName: string | null;
	checkedInAt: string | null;
	/** Age of the arrival, computed by the database clock; null when not arrived. */
	secondsAgo: number | null;
};

export type DoorPartyMember = {
	attendeeId: number;
	role: 'host' | 'companion';
	fullName: string;
	arrived: boolean;
};

export type CheckInResult =
	| { outcome: 'admitted'; person: DoorPerson; party: DoorPartyMember[] }
	| { outcome: 'already'; person: DoorPerson; party: DoorPartyMember[] }
	| { outcome: 'not_attending'; person: DoorPerson }
	| { outcome: 'unknown' }
	| { outcome: 'malformed' };

export type UndoResult =
	| { outcome: 'undone'; person: DoorPerson }
	| { outcome: 'not_checked_in'; person: DoorPerson }
	| { outcome: 'unknown' };

export type ScanTone = 'ok' | 'warn' | 'bad' | 'neutral';

/** What the door screen shows and says for one scan or undo; carries no scanned code. */
export type ScanResponse = {
	outcome: CheckInResult['outcome'] | UndoResult['outcome'];
	tone: ScanTone;
	title: string;
	detail: string | null;
	notes: string[];
	speech: string | null;
	canUndo: boolean;
	person: {
		attendeeId: number;
		invitationId: number;
		fullName: string;
		roleLine: string;
		tableLine: string | null;
		arrivalLine: string | null;
	} | null;
	party: { attendeeId: number; fullName: string; role: 'host' | 'companion'; arrived: boolean; current: boolean }[];
	canRegisterParty: boolean;
};
