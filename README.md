# NEXUS

NEXUS is a Cloudflare Workers + D1 TypeScript starter for consent-based visitor analytics and public IP registration research. It includes a responsive React console, Cloudflare Access JWT authentication, database-backed roles, IP investigation records, an audit trail, privacy controls, and a consent-gated visitor collector.

This is an initial working foundation, not the full product described in the master specification. Reputation providers, precise city-level geolocation, scheduled network checks, notifications, user-management UI, and other intelligence modules are not implemented or represented as active. The only configured IP source is public RDAP. The geographic display deliberately does not pretend registration data is a physical location. No dashboard metrics are seeded or fabricated.

## Requirements

- Node.js 20.19+ or 22.12+
- A Cloudflare account with Workers, D1, and Cloudflare Access
- A verified identity-provider account for each user

## Local development

```sh
npm install
npm run db:local
npm run dev
```

In another terminal, run the Worker locally:

```sh
npx wrangler dev
```

The Vite development server proxies `/api` to the Worker at `127.0.0.1:8787`. Set `CF_ACCESS_AUD` and `CF_ACCESS_TEAM_DOMAIN` in `.dev.vars` for authenticated API development. Protect the deployed site with Cloudflare Access; local browser routes will require a valid Access JWT as well.

Build and type-check:

```sh
npm run build
```

## Cloudflare deployment

1. Create a D1 database and replace `REPLACE_WITH_CLOUDFLARE_D1_DATABASE_ID` in `wrangler.toml` with its ID.
2. Configure `CF_ACCESS_AUD` and `CF_ACCESS_TEAM_DOMAIN` as Worker secrets:

   ```sh
   npx wrangler secret put CF_ACCESS_AUD
   npx wrangler secret put CF_ACCESS_TEAM_DOMAIN
   ```

3. Apply the schema and deploy:

   ```sh
   npm run db:remote
   npm run deploy
   ```

4. In Cloudflare Zero Trust, create an Access self-hosted application for the deployed Workers URL and require an identity-provider policy. The team domain must be the Access team hostname (for example `your-team.cloudflareaccess.com`); the audience must be the application's AUD tag. Configure the Access application to protect the complete site, not just `/api`.
5. Add a custom domain and DNS record in Workers, then update the Access application to use that HTTPS hostname. TLS is provided by Cloudflare.
6. Configure Cloudflare rate limiting for `/api/ip/lookup`, `/api/investigations`, `/api/visitor/collect`, and export routes before exposing the service publicly.

Do not publish the app as an unprotected public service. The Worker verifies the Access JWT signature, issuer, audience, and expiry on the server. It then loads the user's role from D1; a frontend email or role value never grants permissions. Visitor collection is intentionally an unauthenticated, consent-gated endpoint and should be rate-limited at the edge.

## Provision the initial administrator

Cloudflare Access must authenticate the administrator using an identity provider that verifies control of `goatchand2@gmail.com`. Then explicitly provision the verified identity in D1 using an administrative Cloudflare account:

```sh
npx wrangler d1 execute nexus-db --remote --command \
  "INSERT INTO users (id, email, role) VALUES ('primary-super-admin', 'goatchand2@gmail.com', 'super_admin');"
```

The email alone does not grant administrator access. The matching database row is required, and the request must also carry a valid Cloudflare Access JWT. Provision additional administrators only through an authorized, audited operational process. Avoid exposing D1 administrative credentials or API keys to application users.

## Privacy and data behavior

- The analytics notice describes the collected public IP, Cloudflare approximate location/network metadata, browser, operating system, device category, page path, referrer, and visit timestamps.
- The browser sends no analytics request until the visitor chooses **Accept analytics**. Declining does not create an analytics session; withdrawing consent deletes the current tab's visitor record.
- IP retention can be disabled by a super administrator. Data retention defaults to 30 days and is configurable from 1 to 365 days; a scheduled Worker cleanup removes expired visitor sessions.
- Cloudflare country/region/city fields are approximate and may be absent. RDAP records describe IP registration, not a person's identity or physical position.
- IP investigations are limited to public IP addresses. RDAP is used without an API key. Reputation, reverse DNS, monitoring, and alerting remain unavailable until implemented and configured.
- The visitor collector currently measures the NEXUS site's own consented visits. Do not install it on other sites without first implementing and configuring per-site authorization, domain allowlists, and the appropriate consent disclosures.

## GitHub source control

Create an empty GitHub repository, then from this directory:

```sh
git init
git add .
git commit -m "Initialize NEXUS intelligence workspace"
git branch -M main
git remote add origin https://github.com/OWNER/REPOSITORY.git
git push -u origin main
```

Keep `.dev.vars`, Worker secrets, D1 credentials, and provider API keys out of Git. `.env.example` contains names and placeholders only.
