import type { ScanResponse, ScanTone } from '../check-in-types.ts';
import { announcementFor } from './announce.ts';

const ICONS: Record<ScanTone, string> = { ok: '✓', warn: '!', bad: '✕', neutral: 'i' };

export type CardAction = { kind: 'undo' | 'register'; attendeeId: number; invitationId: number };

function byId<T extends HTMLElement>(id: string): T {
	const element = document.getElementById(id);
	if (!element) throw new Error(`Missing #${id}`);
	return element as T;
}

/** Every server string goes in with textContent: names are typed by people. */
function setText(element: HTMLElement, text: string | null): void {
	element.textContent = text ?? '';
	element.hidden = text === null || text === '';
}

export type ResultView = {
	render(response: ScanResponse, options?: { loginLink?: boolean }): void;
	showChecking(): void;
	focusHeading(): void;
	onAction(handler: (action: CardAction) => void): void;
};

export function createResultView(): ResultView {
	const card = byId('scanner-result');
	const icon = byId('result-icon');
	const title = byId('result-title');
	const name = byId('result-name');
	const role = byId('result-role');
	const table = byId('result-table');
	const arrival = byId('result-arrival');
	const detail = byId('result-detail');
	const notes = byId('result-notes');
	const party = byId('result-party');
	const partyTitle = byId('result-party-title');
	const partyList = byId<HTMLUListElement>('result-party-list');
	const undo = byId<HTMLButtonElement>('result-undo');
	const open = byId<HTMLAnchorElement>('result-open');
	const login = byId('result-login');
	const search = byId('result-search');
	const partyRow = byId<HTMLTemplateElement>('party-row');
	const noteItem = byId<HTMLTemplateElement>('note-item');
	const regions = { status: byId('scanner-announce-status'), alert: byId('scanner-announce-alert') };
	let handler: (action: CardAction) => void = () => {};
	let current: { attendeeId: number; invitationId: number } | null = null;

	undo.addEventListener('click', () => {
		if (current) handler({ kind: 'undo', ...current });
	});
	partyList.addEventListener('click', (event) => {
		const button = (event.target as HTMLElement).closest('button');
		const row = button?.closest('li');
		if (!button || !row) return;
		handler({ kind: 'register', attendeeId: Number(row.dataset.attendeeId), invitationId: Number(row.dataset.invitationId) });
	});

	/** One line into the right hidden live region; a fresh node makes a repeated line be read again. */
	function announce(response: ScanResponse): void {
		const { channel, text } = announcementFor(response);
		const line = document.createElement('span');
		line.textContent = text;
		regions.status.replaceChildren();
		regions.alert.replaceChildren();
		regions[channel].replaceChildren(line);
	}

	function paint(tone: ScanTone, checking: boolean): void {
		card.dataset.tone = tone;
		card.dataset.checking = String(checking);
		icon.textContent = checking ? '' : ICONS[tone];
		card.dataset.fresh = 'false';
		void card.offsetWidth;
		card.dataset.fresh = String(!checking);
	}

	return {
		showChecking() {
			paint('neutral', true);
			title.textContent = 'Revisando…';
			for (const element of [name, role, table, arrival, detail, notes, party, undo, open, login, search]) element.hidden = true;
		},
		render(response, options = {}) {
			const person = response.person;
			paint(response.tone, false);
			title.textContent = response.title;
			setText(name, person?.fullName ?? null);
			setText(role, person?.roleLine ?? null);
			setText(table, person?.tableLine ?? null);
			setText(arrival, person?.arrivalLine ?? null);
			setText(detail, response.detail);

			notes.replaceChildren(
				...response.notes.map((text) => {
					const item = noteItem.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
					item.textContent = text;
					return item;
				}),
			);
			notes.hidden = response.notes.length === 0;

			partyList.replaceChildren();
			party.hidden = response.party.length === 0;
			if (response.party.length > 0) {
				partyTitle.textContent = `Grupo de ${response.party.length} personas`;
				for (const member of response.party) {
					const row = partyRow.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
					row.dataset.attendeeId = String(member.attendeeId);
					row.dataset.invitationId = String(person?.invitationId ?? 0);
					row.classList.toggle('current', member.current);
					row.querySelector('.mark')!.textContent = member.arrived ? '✓' : '○';
					row.querySelector('.sr-only')!.textContent = member.arrived ? 'Llegó: ' : 'Aún no llega: ';
					row.querySelector('.party-name')!.textContent = member.fullName;
					row.querySelector('button')!.hidden = member.arrived || !response.canRegisterParty;
					partyList.appendChild(row);
				}
			}

			current = person ? { attendeeId: person.attendeeId, invitationId: person.invitationId } : null;
			undo.hidden = !(response.canUndo && current);
			open.hidden = !(response.tone !== 'ok' && person);
			if (person) open.href = `/admin/invitations/${Number(person.invitationId)}`;
			login.hidden = !options.loginLink;
			search.hidden = response.outcome !== 'unknown';
			announce(response);
		},
		focusHeading() {
			title.focus();
		},
		onAction(next) {
			handler = next;
		},
	};
}
