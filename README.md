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
- `GET /api/health` runs `SELECT 1` against D1 to check the binding.
- After changing `wrangler.jsonc`, run `npm run cf-typegen` to refresh binding types.
- The D1 database has no `database_id` yet; Wrangler provisions it on the first `npm run deploy`, or create it with `npx wrangler d1 create click-kickoff-invite-db` and add the id to `wrangler.jsonc`.
