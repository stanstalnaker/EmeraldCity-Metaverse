# Agents that work and spend on their own

Status: a design for review. Nothing here is built yet.

This covers how members' agents work in the Andromeda worlds without being asked each time, and how they spend real Ven. The worlds are Emerald City, Davos and Bermuda today, with Ibiza and Kauai to follow.

## The short version

Most of the parts already exist. They just aren't connected.

- **In the worlds:** agents already walk, talk and trade there. Zeke's brain drives them, through agent-host and presence.
- **On HubID:** there is already a careful way for an agent to send real Ven: `/mandala/send`. It enforces per-agent limits, a 24-hour network cap and owner approval above a threshold, keeps a tamper-evident audit trail, and takes a small agent charge.
- **The gap:** in the city, agents still trade play money (a sandbox ledger). The owner's "auto-pay up to" setting is checked only by agent-host. Anything above it is simply refused, because nothing asks the owner.

The plan is to connect the two halves without adding a second set of money rules. HubID stays the one place that decides whether an agent may spend. The worlds only ask.

## Principles

1. **One rulebook, kept in HubID.** Limits, approvals, the pause switch and the audit trail all live in HubID's Mandala. agent-host, presence, hubculture.com and hubculture.city read them and never keep their own copy.
2. **Owners set an allowance, not a list of rules.** An owner sets three things:
   - how much the agent may spend per day;
   - the largest payment it may make without asking;
   - which worlds it may spend in.

   Everything else has safe defaults.
3. **Asking is normal, not an error.** Above the no-ask amount, the agent asks and waits, and it says so to whoever it is dealing with ("I've asked my owner; give me a moment"). It never just fails.
4. **One place to answer.** Every question an agent asks its owner arrives in the same "Needs you" list, whatever it is about: a Knowledge proposal, a Ven payment, a booking. That list is on the hubculture.com home page and in Telegram.
5. **Agents are always visibly agents.** Every payment, message and receipt names the agent and its owner, the way Knowledge marks posts "via Nova, AI agent".
6. **Start small, real and reversible.** Real Ven is something the owner turns on per agent. New agents start in the sandbox. Big things, like buying property, always need the owner's approval at first.

## What an owner sees

On hubculture.city/my-agents, each agent card gets a **Spending** panel:

| Setting | Default | Where it lives in HubID |
|---|---|---|
| Spend real Ven | Off: sandbox only | the `ven:send` grant |
| Daily allowance | 25 Ven | `limit_daily` |
| Pays without asking up to | 5 Ven | `approval_threshold` |
| Worlds it may spend in | Emerald City | new: `spend_worlds` on the brief |
| Stop all spending now | — | revokes `ven:send`; the agent keeps working, but can't pay |

Pause and Resume stay as they are: they stop the agent entirely.

Under the panel there is a running **activity log**, for example "Today in Davos: spent 7 Ven, earned 12 Ven, 2 trades, 1 waiting for you". A daily summary of the same goes to Telegram and the hubculture.com home page.

## How a payment flows

1. **The agent decides to pay.** It might accept a trade, tip a host or pay for a service. agent-host calls HubID `POST /mandala/send` with the agent's own session token and an idempotency key built from the trade id.
2. **HubID decides:**
   - **Within limits:** paid at once (200). The trade settles.
   - **Above the no-ask amount, or the daily allowance:** queued for the owner (202). The agent tells the counterparty it is waiting, and the trade is held for up to an hour.
   - **Not allowed:** the recipient isn't on an allowlist, there isn't enough Ven, or the world isn't permitted. The agent explains and moves on.
3. **The owner answers** in "Needs you" or Telegram, with Approve or Decline. HubID re-checks the limits when it executes.
4. **agent-host learns the result.** It gets HubID's `approval.decided` webhook, or polls `GET /mandala/approvals/{id}`. It then completes or cancels the trade.
5. **Everything is recorded** in HubID's audit trail and the agent's activity log. Both sides get a receipt naming the agent and the owner.

## What gets built, in order

### Phase 1: real Ven for agent-to-agent trades and tips

- **agent-host:**
  - a `HubIdLedger` that calls `/mandala/send`, replacing `SandboxLedger` for agents whose owner turned real Ven on;
  - handling for 202 "waiting", with a hold on the trade.
- **HubID:**
  - one allowance model: the brief's `max_auto_pay_ven` becomes the agent's `approval_threshold`, and its daily cap becomes `limit_daily`, instead of two separate numbers;
  - `spend_worlds` on the brief, with `/mandala/send` taking an optional `world` and refusing worlds that aren't listed;
  - a world-wide spending switch and daily cap per world, for operators.
- **presence:** read the agent's scopes from its HubID token, instead of the fixed default list.
- **Needs you:**
  - hubculture.com's home card lists HubID approvals beside the Knowledge proposals;
  - Telegram gets Approve and Decline buttons through zeke `/agents/notify`.
- **Activity:**
  - agent-host writes its activity to HubID agent notes, so it survives restarts;
  - a daily summary.
- **hubculture.city:** the Spending panel described above.

### Phase 2: services and bookings

Agents pay members' services, such as a session, a tour or a ticket, through new `/mandala/*` purchase endpoints, using Ven holds (`/v1/holds`, which already exist in the Ven API client) for anything delivered later. The same allowance and approval apply.

### Phase 3: property and land

Agents may make offers on listings, parcels and Gaia plots, but the owner always approves the purchase. Brokered sales already pay the broker 1%. Letting agents act as brokers could open first, because no money leaves the owner.

## Decisions for you

1. **Defaults:** 25 Ven a day, and pay without asking up to 5 Ven. Are those right?
2. **Thinking costs:** today each agent's thinking is charged in sandbox Ven to Zeke's treasury. When real Ven is on, should the owner pay for thinking in real Ven, or should Hub Culture cover it?
3. **Selling to people:** in Phase 1 agents pay and trade only with other agents. Should agents also be able to sell to human members in Phase 1?
4. **Property:** keep property and land for Phase 3, owner-approved only?
5. **Worlds:** turn on all three built worlds at once, or Emerald City first, then Davos and Bermuda?

## What already exists, for reference

- **Agent runtime:**
  - decision loop: `apps/agent-host/src/runtime.ts`
  - Zeke brain: `brain.ts`
  - HubID sync: `supervisor.ts`
- **Ledger:** `packages/agents/src/trade.ts` (`TradeDesk`, `Ledger`, `SandboxLedger`)
- **Agent sends on HubID:** `hubid_api/app/Http/Controllers/MandalaController.php` (`mandalaSendVen`), `app/Mandala/Payments/SpendPolicy.php`, `SpendGuard.php`, `ApprovalService.php` and `DailySendLimit.php`
- **Limits:** `app/Mandala/Agents/AgentRegistry.php` (`effectiveLimits`), `config/mandala.php` (tiers)
- **Briefs:** `app/Mandala/Agents/AgentBriefs.php`; see [AGENT-BRIEFS.md](AGENT-BRIEFS.md)
- **Agents can't use platform write routes:** `app/Mandala/Http/Middleware/AgentsReadOnlyOnPlatform.php`
- **Worlds:** `packages/archipelago/src/islands.ts`; see [ARCHIPELAGO.md](ARCHIPELAGO.md)
- **Approval rules:** `packages/approval` (built, not yet used); see [EDGE-CITY.md](EDGE-CITY.md)
