# Click Kick Off 2027 invitations

Personalized invitations for the Click Seguros Kick Off 2027. Each guest opens a private link, watches the teaser, answers the RSVP, adds companions and gets a QR pass for the door. Admins manage the guest list, seating and the audit log from a Spanish-language panel. It is an Astro site on Cloudflare Workers with a D1 database; guest and admin copy is in Spanish (es-MX), code and comments are in English.

## Structure

Code is organized as vertical slices under `src/features/<slice>/`; `src/pages/` holds thin routes that only wire requests to the slices, `migrations/` the SQL schema, and `tests/` the `node --test` suite.

- Leaf slices import no other slice: `tokens` (secret tokens and their hashing), `db` (D1 helpers), `routing` (private-path matching), `http` (session-cookie policy), `event` (event facts and calendar links), `media` (the ranged teaser video) and `schema` (the migration runner).
- `audit` is also a leaf: the audit log and the statements that write it inside a D1 batch.
- `invitations` and `seating` import only `audit` and `db`.
- `guest` (the guest link flow), `guest-import` (CSV import) and `admin-auth` (admin sign-in) build on those slices.
- `check-in` (the door scanner: arrivals, spoken text, the page and its browser code) imports only `audit`, `db` and `tokens`; `admin-panel` imports it, never the other way round.
- `admin-panel` glues the repositories together for the admin pages.

## Commands

| Command                     | Action                                              |
| :-------------------------- | :-------------------------------------------------- |
| `npm run dev`               | Starts the local dev server at `localhost:4321`     |
| `npm run build`             | Builds the Worker to `./dist/`                      |
| `npm test`                  | Runs the test suite against an in-memory D1         |
| `npm run admin:password -- <username> [password]` | Generates an admin password, or hashes one you chose (see below) |

## Cloudflare Workers + D1

- Runtime: Astro with `@astrojs/cloudflare`, deployed to Cloudflare Workers.
- Database: D1 (SQLite) bound as `env.DB` (see `wrangler.jsonc`). Import `env` from `cloudflare:workers` in server code.
- Migrations live in `migrations/`:
  - Create: `npx wrangler d1 migrations create DB <name>`
  - Apply locally: `npx wrangler d1 migrations apply DB --local`
  - Apply remotely: `npx wrangler d1 migrations apply DB --remote`
  - The Worker also applies pending migrations by itself on the first `/admin` or `/i/...` request after a deploy (`src/features/schema/`), recording them in the same `d1_migrations` table as Wrangler, so a deploy from `main` needs no remote apply step. Each migration runs as one atomic batch. Never edit an applied migration; add a new one. Triggers are not supported by this runner.
- `GET /api/health` runs `SELECT 1` against D1 to check the binding.
- After changing `wrangler.jsonc`, run `npm run cf-typegen` to refresh binding types.
- The D1 database has no `database_id` yet; Wrangler provisions it on the first `npm run deploy`, or create it with `npx wrangler d1 create click-kickoff-invite-db` and add the id to `wrangler.jsonc`.

## Data model

`migrations/0001_initial_schema.sql` defines:

- `invitations`: one per guest from the marketing list. It is the party: the secret token of the personalized link, the RSVP status (`pending`, `attending`, `declined`, `standby`), the maximum of companions, the envelope opens used (limit `MAX_ENVELOPE_OPENS` = 3 in code) and the assigned table.
- `attendees`: the host and each companion, with the secret value of their QR code and their check-in time; the audit log records who checked someone in.
- `seating_tables`: tables and their seats. A table is assigned to a whole invitation, so a party is never split, and never above the table's seats. A declined invitation gives its seats back.
- `link_opens`: every envelope open, kept as history even after an admin resets the counter.
- `audit_log`: who changed what and when. Every admin change writes its row in the same D1 batch as the change.
- `admin_sessions` and `admin_sign_in_attempts`: admin panel sign-in (see below).
- `guest_view_sessions`: 24-hour view sessions of a guest link (see below).

Code is organized by feature under `src/features/` (vertical slices); pages under `src/pages/` only wire requests to them.

## Admin panel

`/admin` lists invitations, imports the marketing list (CSV with name and email columns, UTF-8, comma or semicolon, up to 1,000 guests per file; a file with any invalid row imports nothing; existing emails are skipped), manages tables and seating, resets envelope opens and shows the audit log. The interface is in Spanish (sections Invitados, Importar lista, Mesas and Bitácora), with a summary, a status filter and a search on the list, a copy button for each personal link, and the audit log written as sentences (`src/features/admin-panel/audit-sentence.ts`); routes, form fields, `intent` values and audit action codes stay in English.

Admins sign in at `/admin/login` with a username and password; nothing is configured in the Cloudflare dashboard.

1. Run `npm run admin:password -- <username>` (lowercase letters, digits, `.`, `_` or `-`). It prints a new password once, and the line to add under `ADMINS` in `vars` in `wrangler.jsonc`. Give the password to that person privately. To use a password you chose, add it as a second argument (in quotes if it has spaces): the script prints only the line with its hash. Upper and lower case and outer spaces do not count in a password, and a password typed as an argument stays in the shell history.
2. Merge to `main`; the deploy picks it up. To remove an admin, delete their line; to change a password, replace the line. Either way their open sessions stop working at once.

- Only password hashes are in the repository. Because the repository is public, anyone can test guesses against a hash on their own computer. A generated password (100 random bits) cannot be found that way. `npm run admin:password -- <username> <password>` hashes a password you chose instead, and that one is only as safe as it is hard to guess: a name, a date or a common word is found at once, and with it the panel and the guest list.
- A session lasts 12 hours in an HttpOnly, Secure cookie; D1 stores only a hash of its token. Five failed sign-ins from one address within 15 minutes block that address until the window passes.
- Every change is audited with the admin's username, including signing in and out.
- With no accounts configured nobody can sign in, except under `astro dev`, where the panel opens as `dev`.

Every admin page must set `export const prerender = false`; a prerendered admin route fails the build.

## Door scanner

`/admin/check-in` (nav entry «Escáner») is a page for a phone or laptop at the door. Staff sign in, tap «Iniciar escáner» and point the camera at a guest's pass QR. A valid pass is registered at once, the card shows who it is, the table and the group, and a Spanish voice reads a personalized welcome. The page keeps scanning by itself; a different code replaces the card immediately.

| Card | Meaning |
| :--- | :------ |
| «Invitación válida» (green) | First arrival of an `attending` guest or companion. The arrival is saved before the card turns green. «Falta mesa» (amber) means the party has no table yet. |
| «Ya registrado» (amber) | That person already arrived; nothing is written. It says when, and what to do. |
| «Invitación sin confirmar», «En lista de espera» (amber) | The invitation is `pending` or `standby`: not admitted. Open it, set «Asistirá» and scan again. |
| «No asistirá» (red) | The invitation is `declined`. The voice never says so aloud. |
| «Código no válido» (red) | A pass-shaped code that belongs to no current invitation (for example a removed companion). |
| «Esto no es un pase» (red) | Any other QR; nothing is sent to the database and nothing is spoken. |
| «No se pudo confirmar» (amber) | The request failed or timed out; the write may have happened. Scan again: «Ya registrado hace unos segundos» means let them pass. |
| «Tu sesión terminó» (red) | The admin session expired. Sign in from the link in another tab and scan again. |
| «Sin respuesta del servidor» (red) | Three requests in a row got no answer. Check the phone's connection and use the printed list until it is back. |

- Each person has their own QR; scanning the host does not register the companions. A companion without a pass is registered with the «Registrar» button next to their name in the group list.
- **Undo a test scan** with «Deshacer llegada» on the card, or on the person's row in the invitation page (`/admin/invitations/<id>`), which also registers an arrival by hand. After an undo the same QR stays blocked while it is in view and for about a second and a half after it leaves, so move the pass away before scanning it again.
- «Buscar al invitado» under the card is a plain search on the guest list, for a pass that will not scan.
- «Probar voz» speaks a sample and shows which voice the phone uses; «Voz» mutes the voice only (the tones stay, and the choice is remembered on that device).

How it works:

- Code reading is `BarcodeDetector` where the browser lists `qr_code`; everywhere else (every iPhone, desktop Firefox) the page downloads [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0, no dependencies) as its own chunk and decodes frames on a canvas. Only those devices download it.
- The code is sent as a `multipart/form-data` POST to `/admin/check-in/action`, which answers JSON. One request is in flight at a time and the timeout is 8 seconds. A code seen again within 5 seconds is ignored, and the timer restarts on every re-read, so a pass held in view is sent once.
- Speech and the audio context are unlocked inside the «Iniciar escáner» tap, which iPhones require. Server text is written into the page with `textContent` only.
- The screen is kept awake with the wake lock where the browser has it.

Before the event:

- Sign in right before doors open: an admin session lasts 12 hours.
- Use a normal Safari or Chrome tab, not a home-screen shortcut: iOS may ask for the camera again there.
- Ask guests to turn their screen brightness up; glare is the usual cause of a slow read.
- Keep a printed guest list and mobile data as a fallback: there is no offline mode, and the door stops if the connection is gone.
- Test on the real door phones: jsQR reading a phone screen at arm's length, which Spanish voice each phone has, whether the silent switch mutes it, and the camera permission. Local checks used a fake camera in headless Chromium, which exercises the jsQR path only; there is no speech voice there, so spoken text was checked by recording what the page asked to say.

## Tests

- `npm test` runs `node --test` (Node 24 strips TypeScript types) against an in-memory local D1 from Wrangler's `getPlatformProxy`, with every migration applied by the Worker's own runner. No extra test dependencies.
- Type checking needs the generated types first: `npx astro sync && npm run cf-typegen`, then `npx -p typescript tsc --noEmit`.

## Guest link

Each guest has a personalized link, `/i/<token>` (the secret token of their invitation). The screens never scroll the page. Event data (date, time, address, dress code) lives in `src/features/event/event-details.ts`.

- **Art screens.** The envelope, the convocatoria and the pass are MKT's exported Figma art (`public/guest/art/*.webp`, one per orientation: vertical when the viewport is portrait, horizontal when landscape), shown undistorted; controls are placed over the drawn ones with boxes in percent of MKT's frame (`src/features/guest/art-layout.ts`).
  - **Phones.** MKT's portrait frame is 1170 × 1740 (2:3), shorter than a phone screen. The vertical art is 1170 × 2532: the frame pixel for pixel in rows 396–2135, with the scene extended 396 px above and below it (generated with an image model from the frame's own edges, then faded into them). The art is centered and fills the screen; only the extension runs past the top and bottom, never the frame. To replace a vertical art, keep that layout or update `PORTRAIT_DESIGN`.
  - **Other shapes.** Where the screen is wider than the frame (tablets, landscape), the scene continues past the art's edges: each edge's own strip of pixels (`public/guest/art/edges/`, made with ffmpeg as noted in `art-layout.ts`) is stretched outwards, softened and faded into the dark. The frame is never cropped or stretched.
- **Calendar buttons** (`src/features/event/calendar-links.ts`): "Google" opens a Google Calendar template, "Outlook" the Outlook compose deeplink, "Cal" downloads `public/guest/kickoff-2027.ics` (a test keeps it equal to `buildIcs()`). The Figma gives no end time: the 19:00 end in `EVENT_SCHEDULE` is an assumption to be confirmed with Click.
- **Landscape-only buttons.** "Cerrar Sesión" ends the view session (deletes its row and clears the cookie; an attending guest still gets the pass, A1). "Enviarme mi código QR" has no email provider behind it yet, so for now it downloads that person's QR as an SVG (`GET /i/<token>/qr?pass=<attendeeId>`, 404 unless the invitation is attending and the attendee is its own).
- **Screens the Figma lacks** (intro, video, companions, main menu, program, declined, standby, opens used up, not found) reuse a crop of the logo and title (`public/guest/art/header.webp`) over the blurred art, in Lato (self-hosted in `public/guest/fonts/`).
- **Teaser video.** After the welcome screen the guest sees Click's teaser (`src/features/media/teaser.ts`), then the convocatoria; it can be skipped and the flow continues by itself when it ends. It tries to play with sound and, where the browser refuses, plays muted with an "Activar sonido" button; with reduced motion the guest starts it. Workers static assets cannot exceed 25 MiB and answer a Range request with the whole file, which Safari refuses for video, so the MP4 is committed as 4 MiB parts (`public/guest/video/*.bin`) and `GET /media/kickoff-teaser.mp4` joins the parts a request needs and answers 206 (`src/features/media/ranged-asset.ts`). To replace the video: encode it for the web (`ffmpeg -i master.mp4 -vf scale=-2:720 -c:v libx264 -preset slow -crf 25 -maxrate 2200k -bufsize 4400k -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart teaser.mp4`), run `node scripts/video-parts.mjs teaser.mp4`, copy the three numbers it prints into `teaser.ts` and replace the poster. Setting `GUEST_VIDEO` to `null` skips the step. The video has no captions.
- Forms marked `data-once` refuse a second submit, so a double tap on "Abrir expediente" spends one open.

Flow: envelope, "ABRIR EXPEDIENTE", a short welcome screen ("Saltar" to skip), the teaser video, the convocatoria, then "SÍ ASISTIRÉ" or "NO PODRÉ ASISTIR". After "Sí" the guest adds companions (when the invitation allows any), then gets the pass, one "INVITACIÓN INDIVIDUAL" per person. "Menú" under the pass opens the main menu (`?step=menu`), which leads back to the pass ("MI PASE") or to the program ("PROGRAMA", `?step=program`). The program is provisional text until MKT sends it; edit it in `src/pages/i/[token].astro`.

- **3-open rule.** The link can be opened `MAX_ENVELOPE_OPENS` = 3 times, counted when the envelope is opened. The count is one conditional `UPDATE`, so concurrent taps never pass 3, and each open writes a `link_opens` row (with the user agent) and an audit row in the same batch. An admin can reset the count.
- **A1.** An `attending` guest always goes straight to the pass (or the main menu and program it links to) and spends no open; other guests ignore those steps. `pending` and `declined` guests see the envelope and spend an open to continue; a `declined` guest can change to "Sí asistiré" from the convocatoria.
- **A2.** `standby` is set only by an admin. After opening, that guest sees a "tu lugar está en espera" screen and cannot answer.
- **A3.** An open also starts a 24-hour view session (cookie `__Host-guest_view_<invitation id>`, HttpOnly; only its SHA-256 is stored in `guest_view_sessions`). With it the guest can refresh and answer without spending another open. Answering and editing companions need it: without a valid session those requests are refused with 403. Opening the link in another browser needs another open.
- Companions: full name only (2 to 80 characters), up to the invitation's `max_companions`; adding one to a seated party never exceeds the table's seats (one conditional `INSERT`). They can be removed while the guest is attending.
- Guest changes are audited with the actor `guest`. Guest routes send `Cache-Control: no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`, and must not be prerendered.
- Each pass draws its person's QR code on the server as an inline SVG with `uqr` (error correction M, 4-module quiet zone, filling exactly the drawn sample QR), encoding that attendee's `qr_code`.
- Motion (`guest.css`, layout script in `GuestLayout.astro`): only `transform` and `opacity` change and the art is never redrawn. Art screens settle in once their image has loaded; "Abrir expediente" ignites the wax seal, pushes in through it and closes a dark red veil, and its request leaves about 0.6 s after the tap (still one request per tap, so one open); the next screen starts under the same veil. Drawn buttons get a glint and a press light blended over the art; screens without a design stagger in; pages crossfade with cross-document view transitions where the browser has them, and each screen fetches the next art ahead of time. With `prefers-reduced-motion` only short fades remain: no opening delay, no auto-advance.
