---
name: d1
description: >
  Choose D1 query, migration and consistency behavior for an existing Worker.
  Trigger: When changing D1 bindings, SQL queries, schema migrations or replicated reads.
license: Apache-2.0
metadata:
  author: Zesh-One
  version: "1.0"
  inspired-by: "https://github.com/cloudflare/skills/tree/47dfc2ce969bf62acf8bc231198ade4bb02712e0/skills/cloudflare/references/d1"
  catalog:
    topics: ["data-access"]
    descriptionEs: "Se aplica al modificar enlaces de D1, consultas SQL, migraciones de esquema o lecturas replicadas en un Worker existente."
allowed-tools: Read Edit Write Bash Glob Grep
---

## When to Use

- A Worker reads or writes relational data through D1, or a change needs a new SQL migration.
- A read is stale after a successful write, or a query reads many more rows than it returns.

## Critical Patterns

### Rule 1 — Do: identify the bound database; Don't: infer it from the binding name

Start with the installed Wrangler version, compatibility settings, Wrangler config and generated binding types. For each target environment match the binding to `database_name`, `database_id` and its migrations directory (`migrations_dir` if configured). Check the actual migration files.

**Why**: identical binding names can point to different databases; local state is separate from remote state.

### Rule 2 — Do: bind values; Don't: interpolate SQL

Preserve the existing ORM or query builder (such as Drizzle); do not introduce one. At the binding boundary use `prepare().bind()` with placeholders. For selectable sort columns, map choices to an allowlist of fixed statements; never build SQL from request strings.

**Why**: a bound value is data, not a column name or a fragment of SQL syntax.

### Rule 3 — Do: decode the method's result; Don't: cast it to the domain model

- `first()` yields one row or null; selecting one column yields its value instead.
- `all()` and `run()` yield a result object: read rows from `results` and execution information from `meta`, not from the wrapper as if it were an array.
- `raw()` yields positional row arrays; name the selected columns in a stable order.

**Why**: row types describe the result, not a conversion; bound booleans come back as numbers (0 or 1).

### Rule 4 — Do: group dependent statements in one batch; Don't: replay uncertain writes

Use `batch()` for statements that must all succeed or roll back together. After a transient failure, retry only idempotent writes; do not assume an increment failed just because its response was lost.

**Why**: splitting a logical change across batches also splits its rollback boundary.

### Rule 5 — Do: rehearse the next migration; Don't: rewrite database history

Create SQL migration files through the project's Wrangler migration workflow. Never edit an applied migration; add a corrective one. With approval, apply locally first and check the resulting schema. Before any remote apply, including staging, obtain explicit user approval for the named environment and confirm its database ID. For destructive changes, agree on a backup/export plan and how to restore before applying.

**Why**: a successful local apply neither updates production nor demonstrates that production data can survive a destructive change.

### Rule 6 — Do: carry consistency across related reads; Don't: assume replica freshness

When replication is enabled and read-after-write matters, use the Sessions API for the write and dependent reads. Across requests, resume from the previous session's bookmark.

**Why**: the bookmark tells D1 how far the next read must have progressed.

### Rule 7 — Do: justify indexes with measured scans; Don't: index every filter

Use query insights to identify expensive statements, then compare the query plan and rows read before and after an index on representative data.

**Why**: returning few rows does not mean the database scanned few rows.

## Constraints & Tradeoffs

- Use installed types and the project's migration tooling as the baseline. Check current API docs before recommending a method or flag.
- Dependency installation, deployment, secret rotation and remote data deletion each require explicit user approval.

## Anti-Patterns

- Treating a passing local schema test as evidence that a remote environment has applied the same migrations.
- Using a TypeScript boolean annotation instead of decoding a numeric database value.

## Progressive Disclosure

- When changing a result mapper, check [prepared statements](https://developers.cloudflare.com/d1/worker-api/prepared-statements/index.md) and [binding conversions](https://developers.cloudflare.com/d1/worker-api/index.md).
- Before migration or replica changes, read [migration tracking](https://developers.cloudflare.com/d1/reference/migrations/index.md) or [session constraints](https://developers.cloudflare.com/d1/best-practices/read-replication/index.md), respectively.
- For capacity or cost estimates, retrieve current [limits](https://developers.cloudflare.com/d1/platform/limits/index.md) and [pricing](https://developers.cloudflare.com/d1/platform/pricing/index.md); do not quote remembered allowances.

## Resources

- [Worker binding configuration](https://github.com/zeshone/zesh-one-skills/blob/ad7325f701d782f587bfe90779affa71a64b411c/skills/cloudflare/workers/SKILL.md)
- [Cloudflare security controls](https://github.com/zeshone/zesh-one-skills/blob/ad7325f701d782f587bfe90779affa71a64b411c/skills/cloudflare/security/SKILL.md) and [shared security baseline](../../shared/security/baseline.md)
- [Pinned upstream D1 references](https://github.com/cloudflare/skills/tree/47dfc2ce969bf62acf8bc231198ade4bb02712e0/skills/cloudflare/references/d1)

## Changelog

### v1.0 — 2026-12-04
- Established D1 query, migration and consistency rules.
