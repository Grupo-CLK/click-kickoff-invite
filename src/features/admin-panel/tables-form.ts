import { createSeatingTable, deleteSeatingTable, updateSeatingTableCapacity } from '../seating/seating-repository.ts';
import { conflict, invalid, notFound, textField, wholeNumberField, type FormOutcome } from './form-fields.ts';

export type TablesIntent = 'create' | 'capacity' | 'delete';

export const TABLES_NOTICES: Record<TablesIntent, string> = {
	create: 'Table created.',
	capacity: 'Capacity updated.',
	delete: 'Table deleted.',
};

const MISSING = 'Table not found.';

export async function handleTablesForm(db: D1Database, form: FormData, actor: string): Promise<FormOutcome<TablesIntent>> {
	switch (textField(form, 'intent')) {
		case 'create': {
			const name = textField(form, 'name').replace(/\s+/g, ' ');
			const capacity = wholeNumberField(form, 'capacity', 1);
			if (name === '' || name.length > 80) return invalid('Give the table a name of up to 80 characters.');
			if (capacity === null) return invalid('Capacity must be a whole number, 1 or more.');
			const result = await createSeatingTable(db, { name, capacity }, actor);
			return result.ok ? { ok: true, done: 'create' } : conflict('A table with that name already exists.');
		}
		case 'capacity': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			const capacity = wholeNumberField(form, 'capacity', 1);
			if (tableId === null) return notFound(MISSING);
			if (capacity === null) return invalid('Capacity must be a whole number, 1 or more.');
			const result = await updateSeatingTableCapacity(db, tableId, capacity, actor);
			if (result.ok) return { ok: true, done: 'capacity' };
			return result.reason === 'not_found' ? notFound(MISSING) : conflict('More people are already seated at that table.');
		}
		case 'delete': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			if (tableId === null) return notFound(MISSING);
			const result = await deleteSeatingTable(db, tableId, actor);
			if (result.ok) return { ok: true, done: 'delete' };
			return result.reason === 'not_found' ? notFound(MISSING) : conflict('Move the parties seated at that table before deleting it.');
		}
		default:
			return invalid('Unknown action.');
	}
}
