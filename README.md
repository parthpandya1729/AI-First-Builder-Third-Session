# AI First Builder Third Session

A Pi extension for Gmail access using a Gmail app password.

## What it provides

- `gmail_search` - search messages by subject, sender, body text, and date range
- `gmail_read` - fetch a single email by UID or sequence number
- `gmail_send` - send an email through Gmail SMTP

## Setup

1. Install dependencies:

```bash
cd .pi/extensions/gmail
npm install
```

2. Configure credentials.

Copy `.env.example` to `.env` if you want to keep the values in a file, or export them in your shell session.

Then set:

- `GMAIL_USER`
- `GMAIL_APP_PASSWORD`

3. Start pi from this project folder. Pi will auto-discover the extension from:

```text
.pi/extensions/gmail/index.ts
```

## Gmail note

Use a Gmail app password, not your normal account password.

## Repo name

This repository is intended to be published on GitHub as:

`AI-First-Builder-Third-Session`
