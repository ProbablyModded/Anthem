# CCLI / SongSelect partnership notes

Goal: get Anthem approved to use CCLI's current SongSelect API for song search, lyric/chord import, and (if allowed) usage auto-reporting.

## What is true today

- SongSelect uses an app-level integration plus a church-level authorization. The church's normal SongSelect username/password is not enough by itself.
- CCLI's legacy SongSelect API was retired in 2023. Existing integrations (ProPresenter, Planning Center, ChurchTools, MediaShout, WorshipTools, etc.) use the current API at `api.ccli.com`.
- CCLI's public SongSelect Partner API documentation says the partner **program** is not accepting new API partners. That is different from the current API being dead: the current API is operational for existing partners.
- Therefore the correct request is: "What is the process for access to the current `api.ccli.com` SongSelect API?" Not "Can we use the old API?"
- `partner@ccli.com` is a support mailbox for **current active partners**, not a general new-partner application channel.
- Community reports mention annual partner fees (roughly $1,200–$5,000/year) and an NDA, but CCLI has not published current pricing or terms. Treat those numbers as unconfirmed.
- CCLI auto-reporting is offered through participating software. There is no public self-serve reporting API. The `reporting.ccli.com` web endpoints are session-based internal endpoints, not a supported API.

## The hard problems to solve with CCLI

1. **New-partner access is the actual question.** The current API exists and is used by existing partners. We need the current application/access process for a new partner, or a written answer that new access is permanently closed and whether an exception/pilot is possible.
2. **Anthem is self-hosted and open source.** A confidential OAuth client secret cannot be shipped in a public AGPL repository. We need either:
   - OAuth Authorization Code + PKCE with a public client, or
   - per-install/per-church credentials, or
   - an optional connector service that holds the secret outside the public repo.
3. **Offline caching.** The presenter caches the service for offline use. CCLI must confirm whether SongSelect lyrics/chords may be cached locally, and for how long, under a church subscription.
4. **No redistribution.** Anthem must never share one church's SongSelect content or tokens with another church. Imported content has to stay inside the licensed church's installation.
5. **Business eligibility.** CCLI partners are usually established software companies with support, security, and commercial terms. A single-church open-source project may not fit their partner model. We may need a legal entity, a support plan, and a clear multi-church product story.
6. **Fees/NDA.** Be prepared for an annual fee, contract, rate limits, security review, and possibly a prohibition on open-sourcing the connector code.

## Recommended outreach path

1. **Send a short partner inquiry to `partner@ccli.com`.** Ask to be routed to the person responsible for SongSelect API partnerships/business development. Even though the mailbox is for active partners, it is the most relevant public address.
2. **Submit the CCLI contact form** and ask that it be forwarded to the SongSelect product/partnership team.
3. **Call CCLI US** at 1 (360) 553-7500 or 1 (800) 234-2446 (6am–5pm PT) and ask for the SongSelect partnership/API team.
4. **Find the current SongSelect product manager or partnerships lead on LinkedIn** and send a short, non-spammy business message pointing to the one-pager and email.
5. **Ask the church's CCLI account representative** to advocate for the integration. A customer request can carry more weight than a cold developer email.
6. If the answer is no, ask for:
   - written confirmation of the program status,
   - any future interest list,
   - whether a church can use an existing partner's API indirectly,
   - whether manual ChordPro/paste import and CSV reporting are acceptable alternatives.

## One-page pitch outline

- **Product:** Anthem, self-hosted worship planning/presentation for one church; open source, AGPL.
- **Request:** SongSelect OAuth integration for search and lyric/chord import; optional usage reporting.
- **Who authorizes:** each church connects its own SongSelect subscription. Anthem never shares credentials or content between churches.
- **User flow:** church clicks Connect SongSelect → CCLI login/consent → search SongSelect → import a song into its own local library → display under its CCLI license.
- **Security:** OAuth tokens encrypted at rest, revocable, never logged, no password handling, server-side token exchange, least-privilege scopes, audit log.
- **Content controls:** CCLI number and copyright shown, no bulk export/redistribution, no public sharing of SongSelect lyrics, delete imported content on disconnect if required.
- **Offline:** ask for explicit approval for the presenter's local service cache; offer a "stream-only" or "cache duration" mode if required.
- **Reporting:** submit only song usage metadata (service date, CCLI song number, counts) through the approved reporting API; no lyrics.
- **Technical:** Authorization Code + PKCE preferred; list required endpoints and rate limits; staging/production environments; webhook/usage report format.
- **Commercial:** willing to discuss NDA, annual fee, support terms, and a pilot with one church.
- **Open-source constraint:** explain the client-secret problem up front and propose PKCE or a self-hosted connector.

## Draft outreach email

Subject: Request: current SongSelect API access for Anthem worship software

Hello CCLI SongSelect team,

I maintain Anthem, a self-hosted, open-source worship planning and presentation application. A church uses it to plan services, import songs, design slides, and present on projectors and tablets. We would like to add an official SongSelect integration for song search and lyric/chord import, and optionally CCLI usage reporting.

I understand the legacy SongSelect API has been retired; this request is for the current API at `api.ccli.com`. Could you send the current process and requirements for new API access, or confirm whether new partner access is permanently closed? If there is a team that handles new integrations, I would appreciate being routed to them.

A few details about the proposed integration:

- Each church would connect its own SongSelect subscription through OAuth; Anthem would not share credentials or content between churches.
- We would store tokens encrypted, never handle SongSelect passwords, and respect rate limits and content-protection requirements.
- The app is self-hosted and open source, so we would prefer OAuth Authorization Code with PKCE/public-client support. If CCLI requires a confidential client secret, we would need to discuss a connector architecture that keeps the secret out of the public repository.
- We would also like to discuss whether the presenter's offline service cache is permitted, or whether SongSelect content must remain online-only.
- If approved, we are open to an NDA, an annual partner fee, a security review, and a pilot with a local church.

Could you send me the current partnership requirements, technical documentation, and commercial terms, or point me to the right person?

Thank you,
[Name]
[Church / project]
[Email]
[Phone]
[Repository or demo link]

## What we need from the church before sending

- Church name, CCLI account number, and confirmation of an active SongSelect subscription.
- Whether the church will act as the pilot/reference customer.
- A legal contact/entity for an NDA and contract.
- Whether they are willing to pay an annual partner fee, and roughly what budget.
- Confirmation that they understand the integration may be denied or delayed.

## If CCLI says no

Ship the safe fallbacks:

1. **ChordPro / SongSelect paste import** — lyrics, sections, chords, key, tempo, CCLI number.
2. **CCLI report helper** — the existing CSV export plus a "mark as reported" history.
3. **ProPresenter import** — churches already using SongSelect through ProPresenter can export/import `.pro` files.

Do not build a cookie/session scraper against `reporting.ccli.com`. It is brittle, against the spirit of the licensing relationship, and would make approval harder if CCLI sees it.
