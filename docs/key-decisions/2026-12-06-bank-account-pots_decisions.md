# 2026-12-06 key decisions: several bank accounts into one account

**Related:** [bank connection](../features/bank-connection_feature.md)

**Engineer** is the person who works on the app. The **Coding Agent** built it.

Some banks split a customer's money into pots, and BankSync sends each pot as its own account. The Engineer asked to assign more than one fetched bank account to one of their accounts.

## 1. The links hold a list of bank accounts per account

- **Context:** the links in the keychain file were `account id -> one BankSync key`, and linking a bank account to an account that already had one silently took the account away from the first.
- **Decision:** `links` is `account id -> list of keys`. `link(key, accountId)` removes the key from wherever it was and adds it to the new account's list. A file saved before reads each string as a list of one (`readLinks` in `main/bank/credentials.ts`), so nothing needs redoing, and an account that disappears from BankSync leaves its list.
- **Alternatives:** invert the file to `key -> account id` (it matches the status the screen reads, but breaks the files already saved); a separate "pot" entity.
- **Why:** the Settings screen already offers one dropdown per bank account, so the screen needed nothing new: only the rule that stopped two bank accounts sharing one account had to go. A list keeps the old files readable.
- **Decided by:** Engineer asked; Coding Agent chose the shape.

## 2. One fetch per account, one file, rows numbered once

- **Decision:** the Fetch from bank button groups the ticked bank accounts by the account they fetch into and makes one fetch per account, passing the keys. The main process reads each of those bank accounts and joins their transactions into one list, numbered from 0 across all of them, which becomes one "Bank, YYYY-MM" file for that account.
- **Alternatives:** one file per bank account.
- **Why:** each file is an account's statement, and a transfer between two pots then sits in one file as the outgoing and the incoming row it is. The first version joined the lists without renumbering, and the database refused two rows with the same number in one file; the numbering is in `fetchRows`.
- **Decided by:** Coding Agent.
