# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

An Electron desktop app for Windows and Linux, drawn with web technology. It is not a website and has no phone version.

## Users

The owner's own household comes first: the people who live together and share one budget. Other households can use the app, but their needs do not decide a design choice.

The main job is planning the month: a longer sitting, around payday, to give all the income a job. Logging or importing spending, checking what is left, and reviewing past months are real jobs too, and come after it.

## Product Purpose

House Budget is a zero-based budgeting app. Each month, the household gives every unit of income a job until income minus allocations reaches zero, then records what it actually spends against that plan.

It succeeds when the household can sit down, plan the whole month, and see that nothing is left unassigned.

## Positioning

The whole budget is one SQLite file on the household's own computer, with no sign-up, no subscription and no telemetry.

## Operating Context

- Used on a desktop or laptop, in a window at least 1024px wide.
- A new month usually starts as a copy of an earlier one, sometimes before the income has arrived.
- Income is recorded per household member. Plan lines are funded from several accounts: main, joint, wallet and savings.
- Spending is typed in, uploaded from a bank statement, or fetched from the bank.

## Capabilities and Constraints

- Screens: Dashboard, Month Budget, History and Settings. Add spend, Income, Upload transactions and Wallet open as side panels over Month Budget.
- Terms: a month holds groups, a group holds items, and an item has an allocated amount and actual spending entries. Groups and items are shared between months.
- **Firm rule: data stays local.** The app has no accounts and no cloud service of its own. It uses the network only for update checks and, when the household sets it up, to read transactions through BankSync. Copying backups to a folder the household chooses is also optional.

## Evidence on Hand

- Invented sample budgets for design work: `scripts/preview/sample-data.cjs` (three months, used by `npm run preview`) and the `screenshot-app` skill's fixture.
- There are no testimonials, user numbers or research. Do not invent any.
- The repository is public. Real names, merchants, accounts and amounts must never appear in designs, fixtures or docs.

## Product Principles

1. **Planning comes first.** When planning the month competes with another job for space or attention, planning wins.
2. **Design for this household.** Do not add teaching, onboarding or options for users who are not there.
3. **Nothing leaves the computer unless the household set it up.** No feature may depend on an account or a service.

## Accessibility & Inclusion

No product-specific requirement was set. The automated tests already check text contrast and target size, and changes must keep passing them.
