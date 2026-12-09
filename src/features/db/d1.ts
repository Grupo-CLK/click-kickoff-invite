// Timestamp format must match the DEFAULT expressions in the migrations.
export const NOW_SQL = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Whether the statement at `index` of a `batch()` result changed at least one row. */
export function changedRows(results: D1Result[], index: number): boolean {
	return (results[index]?.meta.changes ?? 0) > 0;
}
