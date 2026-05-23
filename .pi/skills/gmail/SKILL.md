---
name: gmail
description: Use the Gmail Pi extension to search, read, and send email through Gmail IMAP/SMTP with an app password.
---

# Gmail Skill

Use this skill when the user wants to work with their Gmail inbox in pi.

## Requirements

- `GMAIL_USER`
- `GMAIL_APP_PASSWORD`

## Available tools

- `gmail_search`
- `gmail_read`
- `gmail_send`

## Usage

1. Search for messages with `gmail_search`
2. Read a message with `gmail_read`
3. Send email with `gmail_send`

## Notes

- Use a Gmail app password, not the normal Google account password.
- The extension stores no credentials in the repo.
