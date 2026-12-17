# Kupa inbox API — automated sync

Kupa keeps all data encrypted in the browser. An automated sync (for example a weekly GitHub Action running
[israeli-bank-scrapers](https://github.com/eshaham/israeli-bank-scrapers)) cannot write into the vault directly.
Instead it **drops sealed files into the inbox**; Kupa opens and imports them the next time its owner unlocks it.
The sync can add data but cannot read anything.

## 1. The upload link (the only secret the sync needs from Kupa)

Created in Kupa → הגדרות → "תיבת קבלה" → "יצירת קישור העלאה". It looks like:

```
https://kupa.noamharelnim.workers.dev/inbox.html#t=<TOKEN>&k=<PUBLIC_KEY>
```

* `TOKEN` — authorises adding files (store it as a secret, e.g. `KUPA_INBOX_TOKEN`).
* `PUBLIC_KEY` — the vault's P-256 public key, base64url (store it too, e.g. `KUPA_INBOX_PUBKEY`; it is not secret, but keep them together).
* "קישור חדש" in Kupa replaces both and kills the old link — update the secrets after that.

## 2. Sealing a file

Use the reference implementation, unchanged: `public/inbox-crypto.js` in this repo
(`https://raw.githubusercontent.com/Liornim/Liorfinancial/main/public/inbox-crypto.js`).
It works in Node ≥ 20 (`globalThis.crypto.subtle`) and exports `seal(publicKey, fileName, bytes)`.

Algorithm, for reference: ephemeral ECDH P-256 key per file → shared secret → HKDF-SHA-256
(salt = ephemeral public key raw bytes, info = `kupa-inbox-v1`) → AES-GCM-256, 12-byte random IV.
Plaintext = `[uint32 big-endian: name length][name UTF-8][file bytes]`. All fields base64url without padding.

## 3. Sending

```
POST https://kupa.noamharelnim.workers.dev/api/inbox/drop
x-inbox-token: <TOKEN>
content-type: application/json

{ "v": 1, "epk": "...", "iv": "...", "ct": "..." }        ← exactly what seal() returns
```

* `200 {"ok":true,"id":"..."}` — stored.
* `GET` on the same URL with the same header → `{"ok":true,"waiting":N}` (a cheap link check).
* `401 bad_link` (revoked/wrong token) · `413 too_large` (keep each file < 4 MB) · `429 inbox_full` (80 files waiting — the owner must open Kupa) · `429 locked` (too many bad tokens from this IP; 1 hour).
* 10 wrong tokens per IP per hour lock that IP. Don't retry a 401.

## 4. File content: `kupa-txns` v1 (JSON, file name ending in `.json`)

```json
{
  "format": "kupa-txns",
  "v": 1,
  "issuer": "cal",
  "source": "israeli-bank-scrapers",
  "range": { "from": "2026-09-01", "to": "2026-12-17" },
  "cards": [
    {
      "card": "1234",
      "name": "ויזה כאל",
      "txns": [
        { "date": "2026-12-03", "billingDate": "2027-01-02", "merchant": "שופרסל דיל", "amount": 245.9,
          "amountOrig": 245.9, "currency": "ILS", "inst": null, "pending": false, "id": "123456789" },
        { "date": "2026-11-20", "billingDate": "2026-12-02", "merchant": "ACE", "amount": 300,
          "amountOrig": 900, "currency": "ILS", "inst": { "n": 1, "of": 3 }, "pending": false, "id": "987654321" },
        { "date": "2026-12-16", "billingDate": null, "merchant": "WOLT", "amount": 88, "currency": "ILS", "pending": true }
      ]
    }
  ]
}
```

| field | meaning |
|---|---|
| `issuer` | `cal` (Visa Cal / Diners / Mastercard via Cal), `isracard`, `amex` |
| `range` | the purchase-date window the sync fetched. Kupa removes its earlier **pending** rows of these cards in this window that are no longer reported (declined / cancelled). |
| `card` | last 4 digits |
| `name` | card name as the issuer shows it (used for the label on first import) |
| `date` | purchase date `YYYY-MM-DD` (local Israel date) |
| `billingDate` | charge date `YYYY-MM-DD`; `null` for pending |
| `amount` | ₪ actually charged **for this row** — positive = charge, negative = refund. For installments: this installment only. |
| `amountOrig`, `currency` | original amount / ISO currency (optional) |
| `inst` | `{ "n": 2, "of": 6 }` or `null` |
| `pending` | `true` for not-yet-recorded transactions |
| `id` | the issuer's transaction identifier if it has one (strongly recommended — it is the dedupe key) |
| `category` | optional, the issuer's sector name |

Mapping from israeli-bank-scrapers: `date` ← `txn.date` (to local date), `billingDate` ← `txn.processedDate` (local date; `null` when `status === 'pending'`),
`merchant` ← `txn.description`, `amount` ← `-txn.chargedAmount`, `amountOrig` ← `-txn.originalAmount`, `currency` ← `txn.originalCurrency` (map `₪`/`ILS`/`NIS` → `ILS`),
`inst` ← `txn.installments ? { n: number, of: total } : null`, `pending` ← `txn.status === 'pending'`, `id` ← `txn.identifier`, `card` ← `account.accountNumber` (last 4).

### Dedupe — safe to send overlapping weeks

* Same `id` (or same card+date+merchant+amount+installment when there is no id) → ignored.
* Already imported from a downloaded file (any format) with the same card + purchase date + amount + installment → ignored.
* A `pending` row becomes final when the billed row arrives (from the sync or from a file).
* So: always send the whole `range` (e.g. the last 90 days), not only "new" rows.

## 5. What the sync must never do

* Never log or upload transaction data anywhere except sealed into this inbox (GitHub Actions logs: print counts only).
* Never store the card-site credentials or the inbox token in code — repository secrets only, in a **private** repository.
* Never touch the Kupa repository (public) — no secrets, no data there.
