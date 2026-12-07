# Refund approvals + Store Manager panel (short design, approved 2026-12-08)

**Why:** agents sometimes need a manager's OK before refunding; the client wants a report of those decisions.

**Decided with Vhong**
- Agents choose per refund: **Log refund** (as today, counts at once) or **Ask manager to approve**.
- New role **Store manager**: sees everything read-only (tickets, reports, team) and approves/declines refund requests. Admins can approve too.
- Manager can write an internal note on each decision: optional on approve, required on decline. The note is added to the ticket as an internal note by the manager.
- **Approvals** page (managers + admins): Waiting / Approved / Declined / Refunded tabs, approve/decline with note, date range + store filter, **Download (Excel)** for the client.

**My calls (stated to Vhong)**
- After approval the agent refunds in Shopify, then clicks **Mark as refunded**; only logged and refunded entries count in refund totals (dated by when the money went out). Requested/approved/declined never count.
- One manager role covers all stores; no amount threshold.
- Agents (or admins) can cancel their own waiting request.
- Notifications: managers get a desk notification for each new request, the agent for each decision (live update stream).

**Approaches:** status column on the existing refunds table (chosen: one record from request to payout, existing totals just filter by status) vs a separate requests table (duplicates amount/reason, needs copying on approval).
