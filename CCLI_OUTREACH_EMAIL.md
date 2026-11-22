# CCLI / SongSelect outreach

## Send to

**Primary:** `partner@ccli.com`

This is CCLI's partner mailbox. It is mainly for active partners, so the first line should ask to be routed to the person responsible for SongSelect API partnerships / business development.

**If there is no reply:** submit the form at <https://ccli.com/us/en/contact-ccli> and ask that it be forwarded to the SongSelect partnership team. Copy `support@ccli.com` only if you need a customer-service route.

**Phone:** 1 (800) 234-2446 or 1 (360) 553-7500, 6am–5pm PT, Monday–Friday.

Do not send partnership requests to `ip@ccli.com`; that address is for song-sheet / intellectual-property requests.

## Subject

Request: current SongSelect API access for Anthem, an open-source worship app

## Draft email

Hello SongSelect Partnerships Team,

I maintain **Anthem**, a self-hosted, open-source worship planning and presentation application. Churches use it to plan services, manage their song library, and present lyrics and chord charts on projectors, stage displays, and tablets. Anthem is licensed under AGPL-3.0.

I understand the **legacy** SongSelect API has been retired; this inquiry is about access to the **current API at `api.ccli.com`**, not the legacy endpoints.

I would like to propose a limited SongSelect integration for Anthem users:

- A church connects its **own active SongSelect subscription** through OAuth.
- Anthem can search SongSelect and import lyrics, chord charts, and CCLI metadata into that church's own local installation.
- Anthem never shares accounts, tokens, or song content between churches.
- Anthem never asks for or stores a SongSelect password.
- Tokens would be encrypted at rest, revocable, and rate-limited.
- Imported songs would retain the CCLI number and copyright information.
- There would be no bulk export, public sharing, or redistribution of SongSelect content.
- The integration would be opt-in per church; the church's existing SongSelect subscription would govern access.

This is not a request for a blanket content license. It is a request to let a subscribing church use its own account to bring its licensed lyrics and chord charts into the planning tool it already uses.

Could you send the current process and requirements for requesting access to the current SongSelect API? I have seen public references saying the SongSelect API Partner Program is not accepting new partners. If that is still true, would CCLI consider a narrowly scoped open-source partnership or a pilot with one church? If new access is permanently closed, I would appreciate written confirmation and any future interest list we could join.

One important technical point: because Anthem is open source, we cannot ship a confidential OAuth client secret in the public repository. We would prefer **OAuth Authorization Code with PKCE and a public client**. If CCLI requires a confidential client, we are open to discussing a self-hosted connector or per-church credentials that keep the secret outside the public source tree.

We would also like guidance on whether a church may cache imported SongSelect content locally for offline presentation on Sunday, or whether it must remain online-only.

If this is possible, we are willing to sign an NDA, complete a security review, pay a reasonable annual partner fee, and provide a pilot church and reference. We would also be interested in adding approved CCLI usage reporting later, if the partnership allows it.

Could you point me to the correct person and send the current partnership requirements, technical documentation, and commercial terms?

Thank you,
[Your name]
[Anthem project / church]
[Email]
[Phone]
[Repository or demo link]

## Short version for LinkedIn / contact form

I maintain Anthem, an open-source, self-hosted worship planning and presentation app. I am asking about access to the **current SongSelect API at api.ccli.com** (not the retired legacy API). I would like to discuss a limited integration where each church connects its own subscription via OAuth to import its licensed lyrics and chords into its own installation. No credential or content sharing between churches, no bulk export, and no password handling. What is the current process for requesting API access, and is CCLI considering any new open-source or small-partner integrations? I am happy to sign an NDA and discuss fees, security review, and a one-church pilot.

## Before sending

- Confirm the church has an active SongSelect subscription and a CCLI account number.
- Decide whether the church can act as the pilot/reference.
- Have a legal name and contact for an NDA.
- Decide on a rough annual-fee budget.
- Accept that CCLI may say no or may take months to reply.

## If they ask for more detail

Send the one-page pitch and technical notes in `CCLI_PARTNERSHIP.md`. Key points to emphasize:

- Per-church OAuth, not shared credentials.
- Public-client PKCE preferred for open source.
- Encrypted, revocable tokens.
- No bulk export or cross-church content sharing.
- CCLI number and copyright displayed.
- Offline-cache policy must be approved explicitly.
- Usage reporting only through the approved API.
