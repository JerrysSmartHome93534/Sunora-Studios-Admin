# EMAIL -- real mailboxes on each site's domain, synced with the admin console

Purpose: every client site gets real mailboxes (support@clientdomain) that work in Apple Mail and Outlook.
The console reads inbound mail into D1 as tickets and sends replies. No mail exists on these domains yet.
Facts checked 2026-12-04 from the URLs in Sources ([n] = source number). "unverified" = not proven; test before relying on it.

**Mail host: undecided — Jerry decides (see Recommendation).**

Today: `site.config.jsonc` has `"email": { "provider": null, "from": null }`; mail waits in the `email_outbox` D1 table.

## 1. Inbound options

### 1a. Cloudflare Email Routing -> Email Worker
| Question | Answer |
|---|---|
| What it is | Cloudflare receives mail (it becomes the MX), then forwards it or runs a Worker `email()` handler [1][2] |
| Mailbox storage | None. It forwards or processes; it does not keep mail for Apple Mail or Outlook to open [1] |
| Needs | The domain on Cloudflare DNS; Cloudflare adds MX, SPF and DKIM records [3] |
| Inbound size | 25 MiB; larger mail is rejected [4] |
| Rules | 200 rules per domain; each rule maps one pattern to one destination or one Worker [4] |
| Cost | Inbound unlimited on Free and Paid; a Worker is billed as a normal Worker [5] |
| Auth checks | Cloudflare prepends `Authentication-Results` (SPF, DKIM, DMARC). Read only the first field from `message.raw` [2] |
| Parse | `message.raw` is a one-time stream; parse with `postal-mime` [2] |
| Process AND forward? | Yes. One Worker can write to D1 and also call `message.forward(addr)`. The address must be a verified destination on the account (200 per account, shared by all domains) [2][4]. Worker forwarding to several addresses is shown in the docs [2] |
| Can't | Hold a mailbox; give Sent/Drafts sync; let a client log in over IMAP |

### 1b. Mail host owns the mailbox; we get the mail another way
| Method | How | Fits a Worker? |
|---|---|---|
| Pull over HTTP | JMAP (Fastmail), Gmail API, Microsoft Graph. A cron Worker asks "what changed since state X" and writes tickets to D1 | Yes: plain HTTPS + token |
| Webhook / push | Gmail: Pub/Sub topic that can push to a webhook [6]. Graph: change-notification webhooks [7]. JMAP defines push (EventSource) in its spec [8]; Fastmail support: unverified | Yes (receiver is a Worker route) |
| IMAP | A Worker would need a raw TCP socket (`cloudflare:sockets`). IMAP over it: **unverified** for every host here; no proof found | Risky; avoid |
| Forward a copy | Host rule forwards a copy to an ingest address handled by Email Routing -> Worker (see MX below) | Yes |

### MX conflict
A domain (or subdomain) has one set of MX records. Email Routing and a mail host cannot both receive for the same name.
Cloudflare counts subdomains toward the zone limit (30 domains per zone) [4], so a subdomain for ingest is allowed.

| Pattern | MX owner | Flow | Catch |
|---|---|---|---|
| A. Host first (preferred) | Mail host on `clientdomain` | Host stores mail. Console pulls (JMAP/Gmail/Graph) or host forwards a copy to `ingest.clientdomain` (Email Routing -> Worker -> D1) | Host-side forward rule: confirm per host (unverified). Pull needs no forward |
| B. Cloudflare first | Email Routing on `clientdomain` | Worker saves to D1, then `forward()` to a mailbox at the host | Forward target must be a verified address on another domain, not `support@clientdomain` (it would loop back to Cloudflare). Mailbox users reply from the host's own address unless the host can send as `support@clientdomain`. Forwarded mail loses original DKIM alignment; ARC helps but is unverified at each host. Sent mail from Apple Mail never reaches the console |

Replies: a reply sent through Cloudflare/SES/Postmark will not appear in the mailbox's Sent folder.
To keep Sent in sync, reply through the host (JMAP submission, SMTP, Gmail/Graph send), or Bcc the mailbox.

## 2. Mail host comparison
Prices are per mailbox per month unless stated; checked 2026-12-04. "Worker API" = usable over HTTPS from a Worker.

| Host | Price | Sync API from a Worker | Webhook / push | IMAP via `cloudflare:sockets` | Apple Mail / Outlook | Many client domains, one admin | Notes |
|---|---|---|---|---|---|---|---|
| Fastmail Business | Basic $4, Standard $6, Professional $10 (2024 help page; recheck on the pricing page) [9] | JMAP over HTTPS, Bearer API token, session at `api.fastmail.com/jmap/session`, **verified** [10] | JMAP push in spec [8]; Fastmail's own push/webhook: unverified | unverified | Yes. Third-party apps are in Business Standard and up [9] (Apple Mail, Outlook named for Individual [11]); Basic: check | Unverified. Each Business account has its own admin; assume one account per client | Open standards: JMAP, IMAP, SMTP, CalDAV [10]. Send via JMAP or SMTP [10]. Best fit for Sent sync |
| Google Workspace | Starter $7, Standard $14, Plus $22 per user per month, flexible plan, promos shown [12] | Gmail API (REST), **verified** [6]; OAuth needed | Yes: `watch` + Cloud Pub/Sub push [6]. Needs a Google Cloud project per tenant (extra setup) | unverified | Yes (IMAP/Gmail; Outlook support: unverified) | Reseller program: unverified. Otherwise one tenant per client domain | Heaviest setup. Strong deliverability |
| Microsoft 365 | Business Basic about $7 (third-party page, **unverified** on Microsoft's site) [13] | Microsoft Graph (REST), **verified** [7]; OAuth app registration | Yes: Graph change-notification webhooks, subscriptions expire and need renewal [7] | unverified | Outlook native; Apple Mail via Exchange account (unverified) | Partner/CSP route: unverified | Needs Entra app per tenant. Most steps |
| Zoho Mail | Free: 5 users, 1 domain, **no IMAP/POP** [14]. Lite $1, Premium $4 (third-party, unverified) [15] | Zoho Mail API: **unverified** (not read) | unverified | unverified | Paid plans: IMAP/POP [14]; Free: web and app only | unverified | Cheapest paid. Free plan cannot feed Apple Mail |
| Migadu | Flat per account: Micro $19/yr, Mini $90/yr, Standard $290/yr, Maxi $990/yr (third-party figures, unverified on official page) [16][17]. Official page: unlimited mailboxes and domains per plan [16] | None found (IMAP/SMTP host). Admin REST API: unverified | None found | unverified | Yes (IMAP/SMTP) | **Yes by design**: official FAQ says agencies host clients' domains under one account [16] | Flat price suits many clients. Needs Pattern A forward or B for console ingest |
| Purelymail | $10/yr "simple pricing", multiple domains and users, no extra charge [18] | No mail-reading API found. Admin API for users/domains/routing exists [19] (mail access: no) | None found | unverified | Yes (IMAP/POP3/SMTP) [18] | Yes: many domains and users on one account [18] | ToS bans marketing mail and mailing lists; transactional is allowed. No 24/7 support [18] |

Left out (not verified): iCloud+ custom domain. A search for its limits returned nothing usable.

## 3. Outbound options for `email.provider`
| Option | Price | Worker-friendly HTTP | Deliverability notes |
|---|---|---|---|
| Cloudflare Email Sending (Beta) | Free plan: verified destination addresses only. Paid: 3,000/month included, then $0.35 per 1,000 [5] | Yes: REST `POST /accounts/{id}/email/sending/send`, Workers binding, or SMTP [20] | Beta. New accounts start with a low daily quota [4]. 25 MiB per message, 50 recipients [4]. Needs Cloudflare DNS and an onboarded sending domain [4] |
| Amazon SES | Basic plan $0.16 per 1,000 up to 10M/month (price shown on the AWS page, which redirected to a Chinese-language page; recheck) [21] | Yes (AWS SigV4 HTTPS API) | Mature. Needs production-access request. Dedicated IP extra |
| Postmark | Basic $15/mo for 10,000; Pro $16.50 (adds inbound processing); Platform $18 (unlimited domains); overage $1.20 to $1.80 per 1,000 [22] | Yes (HTTPS) | Strong transactional reputation. Free: 100/month [22] |
| Resend | Free 3,000/mo (100/day); Pro $20 for 50,000 [23] | Yes (HTTPS) | Domain verification gives SPF/DKIM. Per-plan domain limits: unverified |
| The mail host's own send | Included in the mailbox price | Fastmail: JMAP submission over HTTPS [10]. Gmail/Graph: send APIs [6][7]. Migadu/Purelymail: SMTP only (needs raw TCP: unverified) | Sent folder stays in sync. Not for bulk or marketing; Purelymail forbids it [18] |

All outbound: SPF must list the sender, DKIM must sign as the From domain, and DMARC starts at `p=none` with an `rua` report address, then tightens.

## 4. Per-client setup steps
1. Confirm the domain is on Cloudflare DNS and in `domains` in `site.config.jsonc`.
2. Create the mail host account (or add the domain to the agency account). Add the domain there.
3. DNS (host's exact values win; template):

| Record | Name | Value |
|---|---|---|
| MX | `@` | Host's MX (Pattern A) or Cloudflare's (Pattern B). One owner only |
| TXT SPF | `@` | One record only: `v=spf1 include:<host> include:<outbound provider> ~all` |
| DKIM | selector from host and from outbound provider | CNAME or TXT as given. Mailbox host and outbound provider each sign |
| TXT DMARC | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@<domain>`; move to quarantine after clean reports |
| MX / routing | `ingest` subdomain | Only if Pattern A uses a forwarded copy |

4. Create mailboxes (support@, and others) at the host. Test send and receive in Apple Mail and Outlook.
5. Secrets (never in git; local copy in `13_secrets/` mode 600):
   `wrangler secret put EMAIL_HOST_TOKEN` (JMAP/API token), `wrangler secret put EMAIL_OUTBOUND_KEY`.
6. Config keys in `site.config.jsonc` (proposed, not built yet):
   `email.provider` (`"cloudflare" | "ses" | "postmark" | "resend" | "host"`), `email.from`, `email.mailHost`
   (`"fastmail" | "migadu" | ...`), `email.inbound` (`"pull" | "routing"`), `email.mailboxes[]`, `email.ingestHost`.
7. Inbound job: cron Worker (shared cron, dispatched by hour per LIMITS.md) calls the host for changes, writes tickets with a stored state token.
   D1 write budget applies (`budget.d1_writes_per_day`). Store the message id to dedupe.
8. Switch `email_outbox` to send for real; keep unsent rows queued on failure.
9. Check headers: `spf=pass dkim=pass dmarc=pass` on a test mail to a Gmail address.

## Recommendation (Jerry decides)
**Primary: Fastmail Business (Standard tier) as the mailbox host, Pattern A.**
- The only host here with a **verified** plain-HTTPS sync API (JMAP, Bearer token) that works from a Worker [10], so no raw TCP and no per-client cloud project.
- JMAP also sends, so replies land in the mailbox's Sent folder and Apple Mail/Outlook stay in sync.
- Real mailboxes with IMAP for Apple Mail and Outlook; third-party app access starts at Standard [9].
- Console pulls on a cron by "changes since state"; the host owns MX; nothing forwards.
- Cost: $6 per mailbox per month (2024 page, recheck). Multi-client admin: **unverified**; plan on one Fastmail account per client or one owner-run account per client domain.
- Unverified before we commit: Fastmail push/webhook, Basic-tier third-party app access, one account for many client domains.

**Fallback: Cloudflare-native with a cheap flat-price mailbox host (Pattern B).**
- Email Routing owns MX. A Worker saves each message to D1 (ticket) and calls `forward()` to a mailbox at Migadu (flat price, many client domains) [2][16].
- Replies via Cloudflare Email Sending (beta; $0.35 per 1,000 after 3,000 on Paid) [5].
- Matches the native preference and costs least. Weak points: Sent mail from Apple Mail is not in the console; forward-target loop and DKIM alignment (unverified); Email Sending is Beta.

Not recommended first: Google Workspace and Microsoft 365 (verified APIs and webhooks, but a cloud app per client domain and $7+ per mailbox).

## Open questions
1. Who pays for mailboxes: Jerry, or the client site owner? Decides one account vs one per client.
2. Do clients need Sent mail visible in the console (favours JMAP/host send)?
3. Mailboxes per client (1 shared support@ or several people)? Drives price.
4. Is Workers Paid bought? Email Sending to non-verified recipients needs it [5].
5. Does Fastmail allow many client domains under one agency account, and does it offer push? Ask Fastmail support.
6. Can the chosen host forward a copy to an ingest address on a subdomain (Pattern A without pull)?
7. Any client domain not on Cloudflare DNS? Email Routing then does not work for it [3].
8. Marketing/newsletter mail: separate provider (Purelymail and others forbid it from mailboxes).
9. Retention and privacy: how long does D1 keep message bodies and attachments (R2)?

## Sources
1. https://developers.cloudflare.com/email-service/
2. https://developers.cloudflare.com/email-service/api/route-emails/email-handler/
3. https://developers.cloudflare.com/email-service/get-started/route-emails/
4. https://developers.cloudflare.com/email-service/platform/limits/
5. https://developers.cloudflare.com/email-service/platform/pricing/
6. https://developers.google.com/workspace/gmail/api/guides/push
7. https://learn.microsoft.com/en-us/graph/outlook-change-notifications-overview
8. https://jmap.io/spec/index.html
9. https://www.fastmail.help/hc/en-us/articles/8033939068815-2024-pricing-and-plan-updates
10. https://www.fastmail.com/dev/
11. https://www.fastmail.com/pricing/
12. https://workspace.google.com/pricing
13. https://www.aguidetocloud.com/licensing/microsoft-365-business-basic/ (third party)
14. https://www.zoho.com/mail/zohomail-pricing.html
15. https://fanpino.com/en/blog/zoho-mail-pricing-2026-plans-explained/ (third party)
16. https://www.migadu.com/pricing/
17. https://fanpino.com/en/blog/migadu-pricing-2026-flat-per-account-plans-explained/ (third party)
18. https://purelymail.com/
19. https://news.purelymail.com/api/index.html
20. https://developers.cloudflare.com/email-service/api/send-emails/rest-api/
21. https://aws.amazon.com/ses/pricing/
22. https://postmarkapp.com/pricing
23. https://resend.com/pricing
