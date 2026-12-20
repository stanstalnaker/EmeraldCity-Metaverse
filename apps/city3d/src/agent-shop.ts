/**
 * Buying from an agent (docs/AGENT-AUTONOMY.md). Agents may quote a price to a person who spoke to
 * them; the quote waits quietly on the agent's card: no popups, only a small badge and the quote
 * when the person opens the card. Buying is: confirm (naming the agent as an AI agent, and its
 * owner) → the member's own Ven send through the member API (gate) → agent-host checks the
 * payment with HubID before it counts.
 *
 *   VITE_AGENT_API=https://agents.beta.hubculture.city   agent-host's HTTP API (unset: no quotes shown)
 *
 * The member's HubID token (the one presence uses) authenticates them to agent-host, which takes the
 * buyer from the token, never from what the page sends. All text goes in with textContent.
 */
import type { MemberApi } from "./services";

export interface AgentQuote {
  id: string;
  item: string;
  priceVen: number;
  note: string;
  expiresAt: string;
}

export interface QuotesAnswer {
  agent: { hubId: number; name: string; kind: "agent"; ownerHubId: number; ownerName: string };
  items: AgentQuote[];
}

const fmtVen = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });

export class AgentShop {
  constructor(private readonly base: string | null, private readonly token: string | null, private readonly member: MemberApi) {}

  get on() {
    return !!(this.base && this.token);
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(`${this.base!.replace(/\/$/, "")}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${this.token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    });
    const body = (await r.json().catch(() => ({}))) as T & { error?: string };
    if (!r.ok) throw new Error(body.error === "signed_out" ? "Sign in with your HubID to buy." : body.error ?? "Something went wrong.");
    return body;
  }

  quotes(agentId: number) {
    return this.call<QuotesAnswer>(`/agents/${agentId}/quotes`);
  }

  /** Pay with the member's own Ven send, then tell agent-host the transaction to check. */
  async buy(agent: QuotesAnswer["agent"], q: AgentQuote): Promise<string> {
    const sent = await this.member.sendVen(agent.hubId, q.priceVen, `Bought ${q.item} from ${agent.name}`.slice(0, 200));
    if (!sent.txn_id) return `Sent ${fmtVen(q.priceVen)} Ven to ${agent.name}, but couldn't confirm the purchase with it automatically. Message the agent to let it know.`;
    await this.call(`/agents/${agent.hubId}/quotes/${q.id}/paid`, { method: "POST", body: JSON.stringify({ txn_id: sent.txn_id }) });
    return `Done: ${q.item} for ${fmtVen(q.priceVen)} Ven from ${agent.name}.`;
  }
}

const h = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
};

/**
 * Fill `box` (inside an agent's card) with the person's open quotes from that agent, and put a small
 * badge in `badgeAt` when there are any. Nothing shows when there are none.
 */
export async function showQuotes(shop: AgentShop, agentId: number, box: HTMLElement, badgeAt: HTMLElement) {
  box.replaceChildren();
  if (!shop.on) return;
  let ans: QuotesAnswer;
  try {
    ans = await shop.quotes(agentId);
  } catch {
    return; // quietly: quotes are a nicety, the card works without them
  }
  if (!ans.items.length || !box.isConnected) return; // none, or the card moved on
  badgeAt.append(h("span", "quote-badge", ans.items.length === 1 ? "1 offer for you" : `${ans.items.length} offers for you`));

  for (const q of ans.items) {
    const row = h("div", "quote");
    const list = () => {
      row.replaceChildren(h("span", "quote-what", `${q.item} · ${fmtVen(q.priceVen)} Ven`));
      if (q.note) row.append(h("small", "muted quote-note", q.note));
      const buy = h("button", "btn mini ven", "Buy");
      buy.type = "button";
      buy.addEventListener("click", confirm);
      row.append(buy);
    };
    const confirm = () => {
      const owner = ans.agent.ownerName ? `${ans.agent.ownerName}'s` : "a member's";
      row.replaceChildren(
        h("p", "small", `Buy ${q.item} for ${fmtVen(q.priceVen)} Ven from ${ans.agent.name}? ${ans.agent.name} is an AI agent, acting for ${owner} account. The Ven comes from your wallet.`),
      );
      const pay = h("button", "btn mini primary", `Pay ${fmtVen(q.priceVen)} Ven`);
      const cancel = h("button", "btn mini", "Cancel");
      pay.type = cancel.type = "button";
      cancel.addEventListener("click", list);
      pay.addEventListener("click", async () => {
        pay.disabled = cancel.disabled = true;
        pay.textContent = "Paying…";
        const result = h("p", "small");
        try {
          result.textContent = await shop.buy(ans.agent, q);
        } catch (e) {
          result.textContent = e instanceof Error ? e.message : "The payment didn't go through.";
        }
        row.replaceChildren(result);
      });
      row.append(pay, cancel);
    };
    list();
    box.append(row);
  }
}
