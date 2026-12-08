import type { Migration } from './apply-migrations.ts';

// Every file in `migrations/`, bundled into the Worker at build time.
const files = import.meta.glob<string>('/migrations/*.sql', { query: '?raw', import: 'default', eager: true });

export const MIGRATIONS: Migration[] = Object.entries(files).map(([path, sql]) => ({
	name: path.slice(path.lastIndexOf('/') + 1),
	sql,
}));
