import { createSeatingTable, deleteSeatingTable, updateSeatingTableCapacity } from '../seating/seating-repository.ts';
import { conflict, invalid, notFound, textField, wholeNumberField, type FormOutcome } from './form-fields.ts';

export type TablesIntent = 'create' | 'capacity' | 'delete';

export const TABLES_NOTICES: Record<TablesIntent, string> = {
	create: 'Se creó la mesa.',
	capacity: 'Se actualizó la capacidad.',
	delete: 'Se eliminó la mesa.',
};

const MISSING = 'No se encontró la mesa.';

export async function handleTablesForm(db: D1Database, form: FormData, actor: string): Promise<FormOutcome<TablesIntent>> {
	switch (textField(form, 'intent')) {
		case 'create': {
			const name = textField(form, 'name').replace(/\s+/g, ' ');
			const capacity = wholeNumberField(form, 'capacity', 1);
			if (name === '' || name.length > 80) return invalid('Escribe un nombre para la mesa de hasta 80 caracteres.');
			if (capacity === null) return invalid('La capacidad debe ser un número entero de 1 o más.');
			const result = await createSeatingTable(db, { name, capacity }, actor);
			return result.ok ? { ok: true, done: 'create' } : conflict('Ya existe una mesa con ese nombre.');
		}
		case 'capacity': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			const capacity = wholeNumberField(form, 'capacity', 1);
			if (tableId === null) return notFound(MISSING);
			if (capacity === null) return invalid('La capacidad debe ser un número entero de 1 o más.');
			const result = await updateSeatingTableCapacity(db, tableId, capacity, actor);
			if (result.ok) return { ok: true, done: 'capacity' };
			return result.reason === 'not_found' ? notFound(MISSING) : conflict('Ya hay más personas sentadas en esa mesa que esa capacidad. Cambia de mesa a algún grupo antes de reducirla.');
		}
		case 'delete': {
			const tableId = wholeNumberField(form, 'table_id', 1);
			if (tableId === null) return notFound(MISSING);
			const result = await deleteSeatingTable(db, tableId, actor);
			if (result.ok) return { ok: true, done: 'delete' };
			return result.reason === 'not_found' ? notFound(MISSING) : conflict('Cambia de mesa a los grupos sentados ahí antes de eliminarla.');
		}
		default:
			return invalid('Acción desconocida.');
	}
}
