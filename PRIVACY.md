# Privacy

House Budget is a desktop app that keeps your budget on your own computer. There is no House Budget server, no account and no analytics. The developer receives none of your data.

*Last updated: 2026-11-29*

## What stays on your computer

Everything you enter or import: plans, entries, categories, accounts, uploaded statements and backups. It is stored in a SQLite file in the app's data folder on your machine.

## When the app uses the network

- **Update checks.** The app asks GitHub whether a newer release exists. GitHub sees the request as it would for any download. Nothing from your budget is sent. Updates are never downloaded without your say-so.
- **Bank connection (optional).** Only if you choose to link a bank account. See below.

There is no telemetry and no other network traffic.

## Bank connection

If you link a bank account, House Budget uses the [Enable Banking](https://enablebanking.com/) service to fetch **account details and transactions** for the accounts you select and approve at your bank.

- The data goes from your bank, through Enable Banking, to your computer, and is stored only in your local database.
- You approve access at your bank's own login page. House Budget never sees your bank password.
- Enable Banking processes the data as part of providing the connection. See its [Privacy Notice](https://enablebanking.com/privacy).
- The app reads data only. It cannot move money.
- The application key and the bank session are kept in your computer's keychain, not in the budget file or its backups.
- Nothing is fetched until you press Fetch from bank in an upload, and only for the accounts you linked.

## Stopping and deleting

- **Revoke access** at your bank (usually under connected apps or open banking permissions), or unlink the account in the app.
- **Delete your data** by removing the app's data folder, including any backups you made.

## Questions

Open an issue at <https://github.com/JoseSilva1997/zero-based-budget-app/issues>.
