# Fixiconics email and SMS setup

Account verification currently uses email only. Kenyan phone numbers are still collected for account and booking contact details. SMS verification is temporarily disabled; booking SMS notifications are optional.

## Configure email

1. Enable 2-Step Verification on the Gmail account used by Fixiconics.
2. Create a Google App Password for the website.
3. Copy `.env.example` to `.env` and set `GMAIL_USER`, `GMAIL_APP_PASSWORD`, and optionally `GMAIL_FROM`.

Use an App Password, not your normal Gmail password. Google Workspace administrators may need to allow SMTP access.

## Optional SMS notifications

1. Create an Africa's Talking account and obtain its API username and API key.
2. For initial testing, keep `AT_ENV=sandbox`, use the sandbox username/key, and use an allowed test phone number.
3. For live booking notifications, configure a production account, approved sender ID if you have one, and set `AT_ENV=production`.

A regular Safaricom SIM cannot send SMS directly from the website. Africa's Talking sends optional booking notifications to the registered Kenyan mobile number; a branded sender ID may require provider approval. SMS is not needed to register or verify an account.

## Optional site-owner alerts

Set `ADMIN_EMAIL` and/or `ADMIN_PHONE` in `.env` to receive alerts after a new account verifies. The phone number must be a Kenyan mobile number.

Restart the server after changing `.env`. Never commit `.env` or paste provider credentials into chat. Do not switch to production SMS until the provider account and sender configuration are approved.

Appointment reminders are not enabled because bookings currently store a date but no appointment time.
