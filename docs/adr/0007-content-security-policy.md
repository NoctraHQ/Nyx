# ADR 0007 — Content-Security-Policy and companion security headers

- **Status:** proposed
- **Date:** 2026-12-23
- **Deciders:** @maintainer (approves) · @author (proposes)
- **Issue:** #18
- **Supersedes:** —
- **Superseded by:** —

> Numbering note: issue #18 names `docs/adr/0002-content-security-policy.md`,
> but ADR 0002 is already used by
> [the anchor allowlist ADR](0002-anchor-allowlist-is-trust-root.md), and
> [the ADR index](README.md) requires numbers never to be reused. This record
> therefore takes the next free number, 0007.

## Context

A browser wallet's XSS blast radius is largely decided by its
Content-Security-Policy (CSP). Nyx already ships a production CSP in
`next.config.mjs` (`headers()`), and `docs/security.md` threat **7**
describes it, but the policy and its companions have no decision record, and
the current policy has three known weaknesses:

- `script-src` allows `'unsafe-inline'` because every route is prerendered
  and Next.js injects inline bootstrap and RSC payload scripts.
  `next.config.mjs` explains that a build-time nonce cannot work; removing
  inline capability needs per-request nonces and dynamic rendering.
- `connect-src` allows `https:` because SEP-0002 federation fetches
  `stellar.toml` and federation servers on arbitrary user-entered domains.
  That is deliberate for federation, but it is wider than the Horizon/RPC
  origins the rest of the app needs.
- `style-src` allows `'unsafe-inline'` for inline `style` attributes in a
  few components, although the built CSS is now an external stylesheet.

Changing CSP/build/deploy configuration is **maintainer-only**
(`docs/wave.md`, `docs/architecture.md`). This ADR is the design a
maintainer can implement without repeating the inventory. It changes no
configuration in this PR.

### Observed inventory (production build, 2026-12-23)

Method: `npm run build` on `main` at `84320d2`, then inspection of the
emitted `.next/server/app/*.html` documents and the production response
headers from `npm start` on `http://localhost:3000`. Build: Next.js 16.4.3,
Turbopack, 15 app routes (14 prerendered + `/contracts` dynamic). Routes
checked in generated HTML: `/`, `/create`, `/status`; other routes share the
root layout and chunk graph.

| Need                       | Observed source                                                                                                                                                                                 | Directives it requires                                                              |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Framework scripts          | 14–16 external chunks per document under `/_next/static/chunks/*.js` (same origin)                                                                                                              | `script-src 'self'`                                                                 |
| Framework inline bootstrap | 3 inline scripts per document: Turbopack `_R_` chunk map, `self.__next_f` init, RSC flight payload                                                                                              | `script-src` inline allowance (nonce/hash) — not remote                             |
| App inline scripts         | 3 fixed inline scripts from `app/layout.tsx`: `DISPLAY_PREFERENCES_SCRIPT`, `THEME_INIT_SCRIPT`, `LOCALE_PREFERENCE_SCRIPT`                                                                     | `script-src` inline allowance (hash or nonce)                                       |
| Stylesheet                 | One external stylesheet per document under `/_next/static/chunks/*.css`; no `<style>` tag in generated HTML                                                                                     | `style-src 'self'`                                                                  |
| Inline style attributes    | React inline styles in `components/SorobanTxPreview.tsx`, `components/TrustlineLimitsDashboard.tsx`, `components/OrderbookViewer.tsx`                                                           | `style-src 'unsafe-inline'` until converted to classes, or `style-src-attr` scoping |
| Fonts                      | Inter self-hosted by `next/font/google` at build: 7 `.woff2` files under `/_next/static/media/`; no runtime request to Google                                                                   | `font-src 'self' data:`                                                             |
| Images                     | `app/icon.svg`, `/icons/*.svg`, QR rendered locally by `qrcode.react` and SVG download in `components/ReceiveCard.tsx`; no remote image                                                         | `img-src 'self' data:`                                                              |
| Manifest / icons           | `/manifest.webmanifest` (self)                                                                                                                                                                  | `manifest-src 'self'`                                                               |
| Horizon                    | `https://horizon-testnet.stellar.org`, `https://horizon.stellar.org` from `lib/stellar/config.ts` and `lib/env.ts`                                                                              | `connect-src` exact origins                                                         |
| Soroban RPC                | `https://soroban-testnet.stellar.org`, `https://soroban.stellar.org` from `lib/stellar/config.ts`; read-only calls in `lib/stellar/health.ts`, `lib/stellar/streampay.ts`, `lib/soroban/rpc.ts` | `connect-src` exact origins                                                         |
| Friendbot                  | `https://friendbot.stellar.org` (`config.ts`, testnet only; `lib/stellar/friendbot.ts`)                                                                                                         | `connect-src` exact origin (testnet)                                                |
| Asset metadata             | `https://<home-domain>/.well-known/stellar.toml` from `lib/stellar/asset-metadata.ts` (issuer-declared domain)                                                                                  | `connect-src` `https:` for that feature                                             |
| Federation (SEP-0002)      | `https://<domain>/.well-known/stellar.toml` and federation server from `lib/stellar/federation.ts` (arbitrary user-entered domain)                                                              | `connect-src` `https:`                                                              |
| Anchor allowlist           | `https://testanchor.stellar.org` (auth + SEP-24, from `lib/anchors/sep24.ts`)                                                                                                                   | `connect-src` exact anchor origin                                                   |
| Existing links (not fetch) | Explorer links, GitHub docs, Friendbot URL in `ExternalLink` / `NetworkBanner` (top-level navigation, not CSP-governed)                                                                         | none for `connect-src`; `form-action 'self'` stays                                  |
| No other sources           | No `eval`, no remote scripts, no third-party analytics/error reporting, no frames, no service worker (worker-src left at `'self'` for future safety)                                            | —                                                                                   |

Production headers observed from `npm start` match `next.config.mjs`:
`Content-Security-Policy` (current value below), `Strict-Transport-Security`,
`X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`,
`Cross-Origin-Opener-Policy`, and `X-Frame-Options`.

Current production CSP:

```text
default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline';
img-src 'self' data:; font-src 'self' data:; connect-src 'self'
https://horizon-testnet.stellar.org https://horizon.stellar.org
https://friendbot.stellar.org https:; manifest-src 'self'; worker-src 'self';
object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';
frame-src 'none'; upgrade-insecure-requests
```

## Decision

Nyx will enforce a strict CSP per route, with companion headers, through
`next.config.mjs` `headers()` (maintainer-only). The target policy has one
shared baseline plus one explicit, tracked exception for federation and
asset-metadata lookups.

### Target baseline policy (all routes)

```text
default-src 'self';
script-src 'self' <inline allowance>;
style-src 'self' 'unsafe-inline';
img-src 'self' data:;
font-src 'self' data:;
connect-src 'self' <configured Horizon origin> <configured RPC origin> <configured Friendbot origin, testnet only> <allowlisted anchor origin(s)>;
manifest-src 'self';
worker-src 'self';
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'none';
frame-src 'none';
upgrade-insecure-requests
```

- `<configured Horizon origin>` is derived from the active network in
  `lib/stellar/config.ts` (`stellarConfig.horizonUrl`), not copied from a
  template: `https://horizon-testnet.stellar.org` on testnet,
  `https://horizon.stellar.org` on mainnet. RPC and Friendbot follow the same
  rule from `stellarConfig.rpcUrl` and `stellarConfig.friendbotUrl`.
- The allowlisted anchor origin is `https://testanchor.stellar.org` from
  `lib/anchors/sep24.ts`, testnet only. If a future allowlisted anchor is
  added, its exact origin is added here in the same reviewed change.
- **No `https:` wildcard** in the baseline `connect-src`. Routes that do not
  perform federation or asset-metadata lookups (for example `/create`,
  `/unlock`, `/status`, `/receive`, `/trustlines`, `/market`, `/streams`,
  `/anchors`) use only the pinned origins.
- **`/send` (and other asset-lookup surfaces) exception:** federation
  (`name*domain`) and issuer home-domain metadata need arbitrary HTTPS
  origins by design (`docs/security.md` threat 10). Two options are left
  for the maintainer to choose at implementation time:
  1. **Preferred, broader fix:** keep the pinned baseline for every route
     and remove or gate client-side federation/metadata lookups behind a
     reviewed allowlist or user action that does not need `https:`. This
     needs product/design sign-off because it changes federation.
  2. **Interim exception:** use `headers()` source matching so only `/send`
     (and any route that calls federation/metadata) carries
     `connect-src ... https:`. The exception is recorded in this ADR, in
     `docs/security.md`, and re-reviewed each release until option 1 lands.
     The baseline requirement in issue #18 — pinned Horizon origin, no
     wildcard — is met for all routes; option 2 keeps an explicit, visible
     exception rather than a silent one.
- `<inline allowance>` is the report-only investigation target described
  under Alternatives; until that lands, `script-src` keeps
  `'self' 'unsafe-inline'` exactly as today. The rollout plan below does
  **not** tighten `script-src` until nonce/hash support is proven on a
  deploy preview.
- `style-src 'unsafe-inline'` is justified by the three components with
  inline `style` attributes; converting those to tokens/classes lets a later
  change remove it. It is kept in the target because `style-src-attr` has
  uneven browser support and inline style is not script execution.

### Companion header matrix

| Header                                | Target value                                                       | Why / reference                                                                                                                                                       |
| ------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Security-Policy`             | Baseline above (+ per-route federation exception if needed)        | XSS blast-radius control; inventory above                                                                                                                             |
| `Content-Security-Policy-Report-Only` | Same policy + violation reporting plan during rollout              | Observe violations before enforce; no third-party collector                                                                                                           |
| `Strict-Transport-Security`           | `max-age=63072000; includeSubDomains; preload`                     | Pin HTTPS; already in `next.config.mjs`; deploy must verify                                                                                                           |
| `X-Content-Type-Options`              | `nosniff`                                                          | Prevent MIME sniffing of chunks/JSON; already present                                                                                                                 |
| `Referrer-Policy`                     | `no-referrer`                                                      | Avoid leaking paths/queries to external links and fetch hosts; already present                                                                                        |
| `Permissions-Policy`                  | `camera=(self), microphone=(), geolocation=(), payment=(), usb=()` | QR scanning uses same-origin camera; deny the rest; already present                                                                                                   |
| `Cross-Origin-Opener-Policy`          | `same-origin`                                                      | Isolate the opener; the SEP-24 anchor popup is a documented, allowlisted exception in `lib/anchors/sep24.ts` — verify it still works under this header on the preview |
| `X-Frame-Options`                     | `DENY`                                                             | Defensive duplicate of `frame-ancestors 'none'` for older browsers; prevents clickjacking of unlock/send                                                              |
| `frame-ancestors 'none'` (CSP)        | `'none'`                                                           | Clickjacking protection for `/unlock`, `/create`, and signing review; not all routes need frames                                                                      |
| `frame-src 'none'` (CSP)              | `'none'`                                                           | Nyx embeds no frames; anchor flow is a popup window, not an iframe                                                                                                    |

No new analytics, error reporter, or third-party script is added by this
decision. Adding one later requires a new ADR and an explicit CSP origin.

## Alternatives considered

- **Keep `'unsafe-inline'` scripts and the `https:` connect-src forever.**
  Rejected: it leaves the wallet's XSS blast radius at today's level and
  contradicts the point of recording a CSP. Kept only as the current interim
  state until the report-only rollout proves a replacement.
- **Per-request nonce with `'strict-dynamic'` and dynamic rendering.** The
  standard Next.js path: middleware generates a nonce per request, the app
  renders dynamically, and `script-src 'self' 'nonce-…' 'strict-dynamic'`
  replaces `'unsafe-inline'`. It removes inline-script capability and keeps
  `'self'` chunks working through strict-dynamic. Cost: all routes become
  dynamic (no static prerender/CDN HTML caching), middleware adds a moving
  part, and every inline script must carry the nonce. This is the leading
  candidate for the strict target once a preview run shows zero violations.
- **Static hashes for the known inline scripts.** The three app scripts are
  fixed (`app/layout.tsx`), so hashes can cover them. However the three
  Next.js/Turbopack bootstrap and RSC flight scripts change with build
  output and per-page payload, so a build-time hash list would be large and
  brittle. Viable for app scripts only; not sufficient alone.
- **Remove all inline scripts instead of a nonce.** Would require replacing
  Next.js inline bootstrap/RSC payload behavior, which the framework does
  not support without internal changes. Rejected.
- **External violation collector (Sentry, report-uri service).** Rejected:
  it adds a third-party trust and leaks page URLs, blocked URIs, and possibly
  query strings or wallet metadata. See the violation-report handling below.
- **Tighten `script-src` without report-only first.** Rejected: a single
  missed inline script or dev/prod difference would blank a page or block
  unlock/send in production. Rollout must observe first.

## Report-only rollout plan

All steps below are **maintainer-only** (`next.config.mjs`, deploy, headers).
Nothing in this list is implemented by this docs PR.

1. **Preview header (report-only).** Add the target policy as a second
   `Content-Security-Policy-Report-Only` header on the deploy preview,
   keeping the current enforced CSP unchanged. Do not add a report endpoint
   yet (see below).
2. **Exercise every route and core action** on the preview, in Chromium and
   Firefox desktop and one mobile browser: `/`, `/create`, `/unlock`, `/send`
   (including a federated destination), `/receive`, `/trustlines`, `/status`,
   `/market`, `/swap`, `/streams`, `/contracts`, `/anchors`,
   `/receive-request`, and the error boundary (`app/error.tsx`). Record each
   violation from DevTools Console with directive, blocked URI, and source.
3. **Fix first:** replace inline `style` attributes in
   `SorobanTxPreview.tsx`, `TrustlineLimitsDashboard.tsx`, and
   `OrderbookViewer.tsx` with Tailwind classes/tokens if removing
   `style-src 'unsafe-inline'` is pursued. Resolve any font/image/chunk
   origin violations by updating the directive justification, not by
   widening to a wildcard.
4. **Tighten in stages:** first enforce the pinned `connect-src` baseline
   (keeping any documented `/send` exception) and companion headers; then
   enforce the nonce/hash `script-src` policy only after a build has zero
   report-only script violations on all routes for a full preview cycle.
5. **Promote to production** via the release runbook gate in
   `docs/release.md` (zero report-only violations across all routes, headers
   verified on the published document).
6. **Rollback:** revert the header block in `next.config.mjs` to the previous
   known-good policy (or switch the new policy back to Report-Only) and
   redeploy the last good deploy. Users on a cached old build keep working;
   tightened headers do not break already-loaded pages, and the next request
   gets the reverted headers. Verify `/status` and the document headers after
   rollback.

### Violation-report handling (privacy)

- During rollout, violations are read locally from the browser console on
  the preview. No report is sent to a third party and no collector is added.
- If a maintainer later adds a same-origin collector, it must accept only:
  directive name, blocked origin (scheme + host, **no path/query**),
  document path (no query string), and a timestamp. It must drop
  `script-sample`, `referrer`, cookies, user agent, and any URL containing a
  query string, and it must never log request bodies from wallet forms.
- Collector responses and logs must not include account addresses, memos,
  transaction XDR, or any keystore material. A collector is optional; the
  gate can be met with local observation only.

### Known breakage risks and mitigations

| Risk                                                         | Why it happens                                                                                                    | Mitigation                                                                                                                                                                               |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dev mode needs `'unsafe-eval'`                               | HMR evaluates scripts at runtime (`next.config.mjs`)                                                              | Keep `IS_PROD` conditional adding `'unsafe-eval'` only in development; never add it to production                                                                                        |
| Prerendered routes cannot use a per-request nonce            | A build-time nonce in static HTML will not match the response header (`next.config.mjs` comment)                  | Make routes dynamic before enabling nonce; otherwise stay on report-only / hash approach                                                                                                 |
| Federation or asset metadata blocked by pinned `connect-src` | Feature fetches arbitrary HTTPS domains                                                                           | Use the explicit `/send` exception or approve option 1 in Decision before enforcing                                                                                                      |
| SEP-24 popup affected by COOP / `frame-src`                  | Interactive flow uses a popup and `window.opener` callbacks                                                       | COOP is `same-origin`; the popup is a separate window, not an iframe; verify the allowlisted testnet flow on the preview. Keep the documented `noopener` exception in `docs/security.md` |
| Error page blank when scripts fail                           | `app/error.tsx` is a client component; if the bundle or inline bootstraps are blocked, recovery UI may not render | Keep `script-src 'self'` chunks intact; test the error page under report-only; ensure static HTML fallback text works without JS                                                         |
| Old cached build after headers tighten                       | A user may have old HTML in memory                                                                                | Headers apply per response; a reload gets the new policy. Document that a hard reload may be needed; do not cache HTML aggressively                                                      |
| Wallet gate / locked routes                                  | `WalletGate` renders nothing until status resolves; a blocked chunk could strand a page                           | Verify `/`, `/unlock`, `/create` under the candidate policy; errors must go to recovery text, not a blank screen                                                                         |
| Inline styles / dynamic style attributes                     | Three components set `style={{...}}`                                                                              | Keep `style-src 'unsafe-inline'` in target or convert those components first                                                                                                             |
| QR camera permission                                         | `Permissions-Policy` camera=(self)                                                                                | Already configured; verify scan flow still works after header changes                                                                                                                    |

### Manual verification matrix to run on preview

| Route/action                                                   | Load observed in build inventory                                       | Under Report-Only (Chromium / Firefox / mobile) | Violations recorded |
| -------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------- | ------------------- |
| `/` (unlocked dashboard)                                       | Yes — 6 inline scripts, chunks, CSS, font, no inline `<style>`         | To run on preview                               | —                   |
| `/create`                                                      | Yes — same layout scripts/chunks                                       | To run on preview                               | —                   |
| `/unlock`                                                      | Shares root layout; static route in build output                       | To run on preview                               | —                   |
| `/send` (plain + federated)                                    | Static route; federation fetch origin from `lib/stellar/federation.ts` | To run on preview                               | —                   |
| `/receive` (address, QR, copy)                                 | Static route; local QR/canvas                                          | To run on preview                               | —                   |
| `/trustlines`                                                  | Static route                                                           | To run on preview                               | —                   |
| `/status`                                                      | Yes — 6 inline scripts, status fetches Horizon                         | To run on preview                               | —                   |
| `/contracts` (dynamic)                                         | Dynamic route in build output; RPC calls                               | To run on preview                               | —                   |
| `/anchors`, `/market`, `/swap`, `/streams`, `/receive-request` | Static routes in build output                                          | To run on preview                               | —                   |
| Error boundary (`app/error.tsx`)                               | Client component                                                       | To run on preview                               | —                   |
| SEP-24 anchor popup (`testanchor.stellar.org`)                 | Allowlisted anchor origin                                              | To run on preview                               | —                   |

Browser versions tested and dates must be filled in by the maintainer who
runs the preview pass. This docs PR did not deploy or change headers, so it
records build-time inventory only; the preview pass remains required before
enforcement.

## Consequences

**Good:** the policy is justified directive by directive from observed
loads; `connect-src` is pinned to configured origins with a visible
federation exception instead of a silent wildcard; clickjacking of unlock
and signing screens is blocked by `frame-ancestors 'none'` and
`X-Frame-Options: DENY`; the rollout plan and rollback are explicit; no
third-party collector leaks wallet metadata.

**Bad:** enforcing a nonce policy requires dynamic rendering and removes
static prerendering for the affected routes; maintaining per-route CSP and
anchor allowlist origins adds a review step when endpoints change; keeping
`style-src 'unsafe-inline'` leaves a small injection surface until three
components are cleaned up.

**Deferred:** the exact choice between federation option 1 (remove/gate
client-side federation) and option 2 (per-route exception); nonce/hash
implementation; removal of `style-src 'unsafe-inline'`; any reporting
collector.

## Security and privacy impact

- Key material, password derivation, or signing: not touched by this ADR.
- What leaves the device: no new endpoints. Tightening `connect-src` reduces
  the origins script on the origin could reach; any future collector is
  constrained as described above.
- What is stored locally: nothing new.
- New trust in third parties: none; no analytics or error reporter added.
- Mainnet implications: the policy must pin the mainnet Horizon/RPC origins
  and omit Friendbot (no Friendbot URL on mainnet); HSTS and `frame-ancestors`
  apply equally. Mainnet still waits for the professional review of
  `lib/wallet/`.

## Maintainer-only boundaries

- `next.config.mjs` (CSP and companion headers), `netlify.toml`, and
  `.github/**`: **maintainer-only** (`docs/wave.md`, `docs/architecture.md`).
  The contributor part is this ADR, the inventory, the header matrix, the
  rollout plan, and the release-gate checklist text.
- `lib/wallet/**` (keystore, session, signing): not touched. `lib/stellar/config.ts`
  is read-only reference for origins; a future pinned-origin helper there
  would be a maintainer-reviewed change.
- No dependency additions, no transaction-builder changes, and no changes to
  what the app sends to the network.
- Implementing any step requires a maintainer as decider and reviewer;
  this ADR does not authorise a contributor to edit the CSP, build, or
  deploy configuration.
