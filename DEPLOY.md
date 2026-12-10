# Putting Aura online

Aura runs free on Cloudflare: the app is served from Cloudflare's network, and accounts use Cloudflare's database (D1) and file storage (R2). Once it's connected, a push to `main` goes live by itself.

This takes about 15 minutes, once.

## 1. Connect the repository

1. Create a free account at [dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up) and verify your email.
2. In the dashboard, open **Workers & Pages** and choose **Create** → **Import a repository**.
3. Connect your GitHub account, and allow Cloudflare to see the `Aura` repository.
4. Keep the suggested settings:
   - **Project name:** `aura`
   - **Production branch:** `main`
   - **Build command:** leave empty
   - **Deploy command:** `npx wrangler deploy`
5. Turn on **builds for non-production branches**, so that `dev` gets its own preview address.
6. Choose **Create and deploy**.

The first deploy creates the database (`aura`) and the file storage (`aura-books`) for you, from `wrangler.toml`. When it finishes, Aura is live at an address like:

```
https://aura.<your-account>.workers.dev
```

Open it, then open `…/api/health`. It should show `"accounts":true`.

> [!NOTE]
> Cloudflare says R2's free tier needs no card. If the dashboard asks you to enable R2 or add a payment method before the first bucket, nothing is charged within the free 10 GB, and Aura stops taking new books at 9 GB (`AURA_TOTAL_MB`) to stay inside it.

## 2. Let Google sign-in work on the new address

In [Google Cloud Console](https://console.cloud.google.com/) → **APIs & Services** → **Credentials**, open the **Aura web** client:

1. Under **Authorized JavaScript origins**, add your new address, for example `https://aura.<your-account>.workers.dev`. Keep `http://localhost:8090` for working on your own computer.
2. Save. It can take a few minutes to take effect.

When you're ready for anyone to sign in, not only the test users you listed:

1. Open **Google Auth Platform** → **Branding**. Set:
   - **Application home page:** your Aura address
   - **Privacy policy:** `https://<your address>/privacy.html`
   - **Terms of service:** `https://<your address>/terms.html`
2. Open **Audience** and choose **Publish app**. Aura only asks for name, email and profile picture, so there's no paid security review. Google may still check the name and logo, which can take a few days.

## 3. Turn on backups

1. Make a long random admin token, for example with `node -e "console.log(crypto.randomUUID()+crypto.randomUUID())"`.
2. In Cloudflare, open the `aura` Worker → **Settings** → **Variables and Secrets** → **Add**:
   - **Type:** Secret
   - **Name:** `AURA_ADMIN_TOKEN`
   - **Value:** the token
3. Keep the token in your password manager.

To make a backup, run this from the repository on your own computer:

```sh
node tools/migrate.mjs --from https://aura.<your-account>.workers.dev --to backups/2026-12-11 --from-token <token>
```

A backup holds only encrypted data, so it's safe to keep anywhere. Backing up into an existing folder copies only what changed.

For the database, Cloudflare also keeps point-in-time history for the last 7 days on the free plan ("Time Travel"). To roll it back:

```sh
npx wrangler d1 time-travel restore aura --timestamp=<when>
```

## 4. Get told if it goes down

1. Create a free account at [uptimerobot.com](https://uptimerobot.com).
2. Add a monitor:
   - **Type:** Keyword
   - **URL:** `https://<your address>/api/health`
   - **Keyword:** `"accounts":true`
   - **Interval:** 5 minutes

It emails you if Aura stops answering, or if accounts stop working.

## Everyday work

| You do | What happens |
|---|---|
| Push to `dev` | Checks run on GitHub. Cloudflare builds a preview address for `dev`, so you can try the change online. |
| Merge `dev` into `main` | Checks run again, and Cloudflare publishes the new version in about a minute. |
| Release a new version | Raise the version in both `package.json` and `sw.js` (`npm test` checks they match). Installed copies notice the new `sw.js`, fetch the new files in the background and switch over. |
| Something went wrong | In Cloudflare, open the Worker → **Deployments** and roll back to the previous version. |

Before pushing, run `npm test` (about 10 seconds). To try the Cloudflare version locally, with a local database and storage, run `npm run dev:cloudflare`.

## What the free plan covers

| Limit (free plan) | What Aura uses |
|---|---|
| Opening the app: unlimited | The app's files never count against anything |
| 100,000 server requests a day | Opening Aura makes 1–2. A sync where nothing changed makes 1. |
| D1 database: 5 million rows read and 100,000 written a day, 5 GB | A login reads about 3 rows and writes 1–2. An idle sync reads 2. |
| R2 storage: 10 GB, 1 million uploads and 10 million downloads a month | Books (500 MB per account by default), stored once each |
| 10 ms of processor time per request | Logins take about 0.6 ms. Uploads stream straight into storage, so even a 90 MB book costs almost nothing. |

If a daily limit is ever reached, server requests fail until midnight UTC. Readers can keep reading in the meantime, because everything is in their browser, and sync catches up afterwards. If Aura outgrows the free plan, Cloudflare's paid plan starts at $5 a month.

## Moving somewhere else

Nothing ties Aura to Cloudflare. To run it on any computer or server with Node.js 22.13 or later:

```sh
npm start -- 8090 --host 0.0.0.0     # put it behind HTTPS
```

Then move everyone over with one command. Accounts, libraries and book files are copied, and people stay signed in:

```sh
node tools/migrate.mjs --from https://old-address --from-token <token> --to https://new-address --to-token <token>
```

To support another platform (Deno Deploy, Vercel, Netlify, a Docker host), write a connector like `server/worker.js` (about 40 lines). Add an adapter in `server/store/` only if that platform stores data differently.
