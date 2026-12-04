---
name: astro-7
description: >
  Select rendering, hydration and data boundaries for Astro 7 sites.
  Trigger: When changing Astro routes, interactive islands, content collections, forms or adapter-backed features.
license: Apache-2.0
metadata:
  author: Zesh-One
  version: "1.0"
  inspired-by: "https://github.com/incluud/astro-agent-skills/tree/4b4355ecea8e; https://github.com/cloudflare/skills/tree/47dfc2ce969bf62acf8bc231198ade4bb02712e0"
  catalog:
    descriptionEs: "Se aplica al definir los límites de renderizado, hidratación y acceso a datos en rutas, islas interactivas, colecciones de contenido y formularios de Astro 7."
allowed-tools: Read Edit Write Bash Glob Grep
---

## When to Use

First read `package.json` and the lockfile for the resolved `astro` and adapter versions. Inspect `astro.config.*` for output mode, registered adapter and UI integrations. Use that stack as the baseline, not the latest package tag.

Use this profile when an Astro change crosses a build-time, request-time or browser boundary. If the project is not on Astro 7, identify which instructions depend on the major or adapter version before applying them. Do not migrate without explicit approval.

## Critical Patterns

### Rule 1 — Do: check version-sensitive APIs; Don't: port a recipe by major number alone

Static-first rendering is a project default, not a new v7 requirement. For a concrete v7 difference, `@astrojs/db` was removed: do not recommend it for a new collection or form action. Check the matching upgrade guide for the affected API; do not replace storage as part of an unrelated edit.

**Why**: a recipe can describe the right boundary but call an integration the installed version no longer supports.

### Rule 2 — Do: Prerender by default; Don't: change site-wide output for one route

With static output, opt out with `export const prerender = false` only on the route that needs request-time data. On-demand rendering requires a configured adapter. For a personalized fragment such as an account badge on a shared article, consider a `server:defer` island with a useful fallback; the surrounding page can stay static.

**Why**: generating a shared article once costs less than rendering it for every reader, while the badge still sees the individual request.

### Rule 3 — Do: hydrate the widget; Don't: hydrate the whole page

Start with `.astro` and native HTML. Add a framework component with a `client:*` directive only for interaction that needs browser code. Pick the least eager directive that meets the interaction deadline: `client:visible` for an offscreen widget, `client:load` when it must respond immediately. Apply React 19 conventions only inside an installed React 19 island.

**Why**: rendering a framework component to HTML and shipping its runtime to the browser are separate decisions.

### Rule 4 — Do: model repeated content as a collection; Don't: scatter ad-hoc glob reads across pages

For build-time content, declare the loader and Zod schema in `src/content.config.ts` (or its existing equivalent). Import `z` from `astro/zod`. Use typed queries from `astro:content`: `getCollection()` for a list, `getEntry()` for one known ID.

**Why**: readers share the validated entry shape instead of guessing at frontmatter in each template.

### Rule 5 — Do: validate input server-side; Don't: trust the form or expose its credentials

When on-demand rendering is available, use Astro Actions for new form mutations. Define the input schema at the action; for a native form POST, use `accept: 'form'` and render the submitting page on demand. Authorize the operation in the handler before writing. Keep secrets in `astro:env/server` secret fields or adapter runtime env; never use `PUBLIC_` variables or pass secrets as island props.

**Why**: a caller can bypass the form, and HTML and hydrated props are visible to the browser.

### Rule 6 — Do: read runtime bindings through the adapter; Don't: assume a Node process

With `@astrojs/cloudflare`, check the documented binding access path for the resolved adapter version. The current adapter imports `env` from `cloudflare:workers` in server code; do not transplant legacy `Astro.locals.runtime.env` access. Send Worker binding configuration and local runtime checks to the Workers skill.

**Why**: a build-time variable is not a request-time service binding.

### Rule 7 — Do: reserve image space; Don't: trade layout stability for optimization

Use `Image` from `astro:assets` with the project's image service. Preserve intrinsic dimensions or supply the intended dimensions when they cannot be inferred. Route changed controls, feedback and image alternatives to the shared accessibility skill.

**Why**: reserving the rendered aspect ratio prevents layout shift while image bytes arrive.

## Constraints & Tradeoffs

- Preserve existing server output where it is intentional; static-first is not a mandate to rewrite working routes.
- Dependency installation, remote migrations, deployment, remote data deletion and secret rotation each require explicit approval.
- For volatile APIs, limits and pricing, retrieve the applicable official documentation rather than relying on memory.

## Anti-Patterns

- Reading a visitor's cookie in a prerendered page and expecting per-visitor HTML.
- Adding a client island for markup that a native disclosure control already handles.
- Moving a secret into public configuration to make a build succeed.

## Progressive Disclosure

- If request timing is unclear, compare the on-demand and server-island guides before choosing between route and fragment rendering.
- When changing collection imports or adapter bindings, check the corresponding reference against the installed version.
- On review, inspect generated HTML and the shipped island scripts using existing project tooling; a passing build alone does not show that hydration was necessary.

## Resources

- [Astro 7 upgrade guide](https://docs.astro.build/en/guides/upgrade-to/v7/) · [On-demand rendering](https://docs.astro.build/en/guides/on-demand-rendering/) · [Server islands](https://docs.astro.build/en/guides/server-islands/)
- [Content collections](https://docs.astro.build/en/guides/content-collections/) · [Actions](https://docs.astro.build/en/guides/actions/) · [Environment variables](https://docs.astro.build/en/guides/environment-variables/)
- [Client directives](https://docs.astro.build/en/reference/directives-reference/) · [Images](https://docs.astro.build/en/guides/images/) · [Cloudflare adapter](https://docs.astro.build/en/guides/integrations-guide/cloudflare/)
- [Workers runtime](https://github.com/zeshone/zesh-one-skills/blob/ad7325f701d782f587bfe90779affa71a64b411c/skills/cloudflare/workers/SKILL.md) · [React 19 island internals](https://github.com/zeshone/zesh-one-skills/blob/ad7325f701d782f587bfe90779affa71a64b411c/skills/frontend/react-19/SKILL.md) · [Accessibility](../../shared/accessibility/SKILL.md) · [Shared security baseline](../../shared/security/baseline.md)
- Conceptual sources: [Incluud](https://github.com/incluud/astro-agent-skills/tree/4b4355ecea8e) and [frameworks on Cloudflare](https://github.com/cloudflare/skills/tree/47dfc2ce969bf62acf8bc231198ade4bb02712e0/skills/frameworks-on-cloudflare). Topic discovery only: [Astrolicious](https://github.com/astrolicious/agent-skills/tree/cb4839f3794189ebf35c55d3ba5d3876dff7acf0).

## Changelog

### v1.0 — 2026-12-04
- Establish rendering, hydration and data boundaries for Astro 7 projects.
