# Astro Starter Kit: Minimal

```sh
npm create astro@latest -- --template minimal
```

> 🧑‍🚀 **Seasoned astronaut?** Delete this file. Have fun!

## 🚀 Project Structure

Inside of your Astro project, you'll see the following folders and files:

```text
/
├── public/
├── src/
│   └── pages/
│       └── index.astro
└── package.json
```

Astro looks for `.astro` or `.md` files in the `src/pages/` directory. Each page is exposed as a route based on its file name.

There's nothing special about `src/components/`, but that's where we like to put any Astro/React/Vue/Svelte/Preact components.

Any static assets, like images, can be placed in the `public/` directory.

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:4321`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |

## 👀 Want to learn more?

Feel free to check [our documentation](https://docs.astro.build) or jump into our [Discord server](https://astro.build/chat).

## Cloudflare Workers + D1

- Runtime: Astro with `@astrojs/cloudflare`, deployed to Cloudflare Workers.
- Database: D1 (SQLite) bound as `env.DB` (see `wrangler.jsonc`). Import `env` from `cloudflare:workers` in server code.
- Migrations live in `migrations/`:
  - Create: `npx wrangler d1 migrations create DB <name>`
  - Apply locally: `npx wrangler d1 migrations apply DB --local`
  - Apply remotely: `npx wrangler d1 migrations apply DB --remote`
  - The Worker also applies pending migrations by itself on the first `/admin` request after a deploy (`src/features/schema/`), recording them in the same `d1_migrations` table as Wrangler, so a deploy from `main` needs no remote apply step. Each migration runs as one atomic batch. Never edit an applied migration; add a new one. Triggers are not supported by this runner.
- `GET /api/health` runs `SELECT 1` against D1 to check the binding.
- After changing `wrangler.jsonc`, run `npm run cf-typegen` to refresh binding types.
- The D1 database has no `database_id` yet; Wrangler provisions it on the first `npm run deploy`, or create it with `npx wrangler d1 create click-kickoff-invite-db` and add the id to `wrangler.jsonc`.

## Data model

`migrations/0001_initial_schema.sql` defines:

- `invitations`: one per guest from the marketing list. It is the party: the secret token of the personalized link, the RSVP status (`pending`, `attending`, `declined`, `standby`), the maximum of companions, the envelope opens used (limit `MAX_ENVELOPE_OPENS` = 3 in code) and the assigned table.
- `attendees`: the host and each companion, with the secret value of their QR code and their check-in time.
- `seating_tables`: tables and their seats. A table is assigned to a whole invitation, so a party is never split, and never above the table's seats. A declined invitation gives its seats back.
- `link_opens`: every envelope open, kept as history even after an admin resets the counter.
- `audit_log`: who changed what and when. Every admin change writes its row in the same D1 batch as the change.
- `admin_sessions` and `admin_sign_in_attempts`: admin panel sign-in (see below).

Code is organized by feature under `src/features/` (vertical slices); pages under `src/pages/` only wire requests to them.

## Admin panel

`/admin` lists invitations, imports the marketing list (CSV with name and email columns, UTF-8, comma or semicolon, up to 1,000 guests per file; a file with any invalid row imports nothing; existing emails are skipped), manages tables and seating, resets envelope opens and shows the audit log.

Admins sign in at `/admin/login` with a username and password; nothing is configured in the Cloudflare dashboard.

1. Run `npm run admin:password -- <username>` (lowercase letters, digits, `.`, `_` or `-`). It prints a new password once, and the line to add under `ADMINS` in `vars` in `wrangler.jsonc`. Give the password to that person privately.
2. Merge to `main`; the deploy picks it up. To remove an admin, delete their line; to change a password, replace the line. Either way their open sessions stop working at once.

- Only password hashes are in the repository. Because the repository is public, passwords are generated (100 random bits each) and never chosen by people; sign-in refuses any password not in the generated shape.
- A session lasts 12 hours in an HttpOnly, Secure cookie; D1 stores only a hash of its token. Five failed sign-ins from one address within 15 minutes block that address until the window passes.
- Every change is audited with the admin's username, including signing in and out.
- With no accounts configured nobody can sign in, except under `astro dev`, where the panel opens as `dev`.

Every admin page must set `export const prerender = false`; a prerendered admin route fails the build.

## Tests

- `npm test` runs `node --test` (Node 24 strips TypeScript types) against an in-memory local D1 from Wrangler's `getPlatformProxy`, with every migration applied by the Worker's own runner. No extra test dependencies.
- Type checking needs the generated types first: `npx astro sync && npm run cf-typegen`, then `npx -p typescript tsc --noEmit`.
