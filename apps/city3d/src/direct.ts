import type { Actor, CallAction } from "@emerald-city/core";
import type { People } from "./people";
import { hush, speak, speakButton } from "./speak";
import { showQuotes, type AgentShop } from "./agent-shop";

/**
 * One-to-one with someone you can see: click their avatar for a card (Message, Call, Send Ven),
 * then a private conversation panel. People get private messages and voice calls through the
 * presence server (which checks you're in the same place, and stamps who sent what); agents get
 * requests, and always show as agents.
 */
export interface Direct {
  /** Show the card for someone, near where they were clicked (screen px). */
  card(hubId: number, x: number, y: number): void;
  /** Open the private conversation with someone. `actor`: an agent that isn't here; it is asked wherever it is. */
  open(hubId: number, call?: boolean, actor?: Actor): void;
  onWhisper(from: Actor, to: number, text: string): void;
  onCall(from: Actor | null, action: CallAction | "connected" | "ended" | "failed", detail?: string): void;
}

interface Thread {
  actor: Actor;
  lines: { mine: boolean; text: string; who?: string }[];
  unread: number;
}

type CallState = { with: number; state: "ringing-out" | "ringing-in" | "connecting" | "on"; since: number } | null;

export function setupDirect(o: {
  people: () => People | null;
  /** Open the wallet's send form for someone. */
  sendVen: (hubId: number, name: string, kind?: Actor["kind"]) => void;
  /** Leave a message for an agent of yours that isn't in the city; it reads it when it next is. */
  leave?: (hubId: number, text: string) => Promise<unknown>;
  log: (line: string, kind?: "chat" | "system" | "zeke") => void;
  /** Quotes an agent made to this person, shown quietly on the agent's card (buying from agents). */
  shop?: AgentShop | null;
}): Direct {
  const threads = new Map<number, Thread>();
  let current: number | null = null;
  let call: CallState = null;

  const el = (html: string) => {
    const d = document.createElement("div");
    d.innerHTML = html.trim();
    return d.firstElementChild as HTMLElement;
  };
  const esc = (t: string) => t.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);
  const isMine = (a: Actor) => a.kind === "agent" && a.ownerHubId === o.people()?.me?.hubId;
  const tone = (a: Actor) => (a.kind === "agent" ? ` class="agent-name"` : "");
  const badge = (a: Actor) => (a.kind === "agent" ? `<i class="ai" title="An AI agent, owned by a member">AI</i>` : "");

  const cardEl = el(`<div id="avatar-card" class="glass hair" role="dialog" aria-label="Person"></div>`);
  const panel = el(`<div id="dm" class="glass hair" role="dialog" aria-label="Private conversation">
    <div class="dm-head"><span class="dm-who"></span><span class="dm-status"></span>
      <button type="button" class="btn mini" data-act="call">Call</button>
      <button type="button" class="btn mini ven" data-act="ven" aria-label="Send Ven">Ven</button>
      <button type="button" class="btn mini icon" data-speak></button>
      <button type="button" class="btn mini icon" data-act="close" aria-label="Close">×</button></div>
    <div class="dm-log" aria-live="polite"></div>
    <form class="dm-form"><input maxlength="2000" autocomplete="off" placeholder="Message privately…" /><button class="btn primary mini">Send</button></form>
  </div>`);
  const speaker = panel.querySelector<HTMLButtonElement>("[data-speak]")!;
  speakButton(speaker);
  const canSpeak = !speaker.hidden;
  const toast = el(`<div id="dm-toast" class="glass hair" role="alert"></div>`);
  document.body.append(cardEl, panel, toast);
  const input = panel.querySelector<HTMLInputElement>("input")!;
  // Typing here must not walk the avatar.
  for (const e of [panel, cardEl, toast]) e.addEventListener("keydown", (ev) => ev.stopPropagation());

  const thread = (hubId: number, actor?: Actor | null): Thread | null => {
    let t = threads.get(hubId);
    const a = actor ?? o.people()?.actor(hubId) ?? null;
    if (!t && a) threads.set(hubId, (t = { actor: a, lines: [], unread: 0 }));
    return t ?? null;
  };

  const sendVen = (id: number) => {
    const a = thread(id)?.actor;
    o.sendVen(id, a?.displayName ?? `HubID ${id}`, a?.kind);
  };

  // ---- The card
  const hideCard = () => cardEl.classList.remove("open");
  let shownAt = 0;
  document.addEventListener("pointerdown", (e) => {
    // The click that opened the card reaches the document right after the canvas: ignore it.
    if (!cardEl.contains(e.target as Node) && performance.now() - shownAt > 80) hideCard();
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      hideCard();
      toast.classList.remove("open");
    }
  });
  cardEl.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b) return;
    const id = Number(cardEl.dataset.id);
    hideCard();
    if (b.dataset.act === "message") open(id);
    if (b.dataset.act === "call") open(id, true);
    if (b.dataset.act === "ven") sendVen(id);
  });

  function card(hubId: number, x: number, y: number) {
    const a = o.people()?.actor(hubId);
    if (!a) return;
    const human = a.kind === "human";
    cardEl.dataset.id = String(hubId);
    cardEl.innerHTML = `<div class="who"><b${tone(a)}>${esc(a.displayName)}</b> ${badge(a)}</div>
      <small class="muted">${human ? "Here now" : "An agent, acting for its owner"}</small>
      <div class="acts"><button class="btn mini" data-act="message">Message</button>
      ${human ? `<button class="btn mini" data-act="call">Call</button>` : ""}<button class="btn mini ven" data-act="ven">Send Ven</button></div>`;
    cardEl.classList.add("open");
    shownAt = performance.now();
    const place = () => {
      const w = cardEl.offsetWidth, h = cardEl.offsetHeight;
      cardEl.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x - w / 2))}px`;
      cardEl.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, y - h - 18))}px`;
    };
    place();
    if (!human && o.shop?.on) {
      // Anything this agent quoted to you: a small badge and the quote, only here, only when you look.
      const box = document.createElement("div");
      box.className = "quotes";
      cardEl.append(box);
      void showQuotes(o.shop, hubId, box, cardEl.querySelector<HTMLElement>(".who")!).then(place);
    }
  }

  // ---- The conversation panel
  function render() {
    const t = current === null ? null : threads.get(current);
    if (!t) return panel.classList.remove("open");
    t.unread = 0;
    const human = t.actor.kind === "human";
    panel.querySelector(".dm-who")!.innerHTML = `<b${tone(t.actor)}>${esc(t.actor.displayName)}</b> ${badge(t.actor)} <small class="muted">${human ? "private" : "ask this agent"}</small>`;
    const callBtn = panel.querySelector<HTMLButtonElement>("[data-act=call]")!;
    callBtn.hidden = !human;
    speaker.hidden = human || !canSpeak;
    const mine = call?.with === current;
    callBtn.textContent = mine ? (call!.state === "ringing-in" ? "Answer" : "Hang up") : "Call";
    callBtn.classList.toggle("danger", mine && call!.state !== "ringing-in");
    panel.querySelector(".dm-status")!.textContent = !mine ? "" : call!.state === "ringing-out" ? "Ringing…" : call!.state === "ringing-in" ? "Calling you" : call!.state === "connecting" ? "Connecting…" : `On a call · ${clock(Date.now() - call!.since)}`;
    const log = panel.querySelector(".dm-log")!;
    log.innerHTML = t.lines.length
      ? t.lines.map((l) => `<div class="msg${l.mine ? " mine" : ""}">${l.who ? `<small>${esc(l.who)}</small>` : ""}${esc(l.text)}</div>`).join("")
      : `<p class="muted small">${human ? `Only ${esc(t.actor.displayName)} sees what you write here.` : isMine(t.actor) ? `${esc(t.actor.displayName)} is your AI agent. It gets this wherever it is.` : `${esc(t.actor.displayName)} is an AI agent. It answers for its owner, and may pass on what you say.`}</p>`;
    log.scrollTop = log.scrollHeight;
    panel.classList.add("open");
  }
  const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
  setInterval(() => call?.state === "on" && current === call.with && render(), 1000);

  function open(hubId: number, startCall = false, actor?: Actor) {
    if (!thread(hubId, actor)) return;
    current = hubId;
    render();
    if (startCall) ring(hubId);
    else input.focus();
  }

  function ring(hubId: number) {
    const p = o.people();
    if (!p || call) return;
    call = { with: hubId, state: "ringing-out", since: Date.now() };
    p.callAction(hubId, "ring");
    render();
    // Nobody picks up in a minute: stop ringing.
    setTimeout(() => {
      if (call?.with === hubId && call.state === "ringing-out") {
        p.callAction(hubId, "hangup");
        note(hubId, "No answer.");
        call = null;
        render();
      }
    }, 60_000);
  }

  function hangup() {
    if (!call) return;
    o.people()?.callAction(call.with, call.state === "ringing-in" ? "decline" : "hangup");
    call = null;
    toast.classList.remove("open");
    render();
  }

  function answer(hubId: number) {
    toast.classList.remove("open");
    if (call?.with !== hubId || call.state !== "ringing-in") return;
    call = { with: hubId, state: "connecting", since: Date.now() };
    o.people()?.callAction(hubId, "accept");
    open(hubId);
  }

  const note = (hubId: number, text: string) => thread(hubId)?.lines.push({ mine: false, text, who: "·" });

  panel.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b || current === null) return;
    if (b.dataset.act === "close") {
      current = null;
      panel.classList.remove("open");
    } else if (b.dataset.act === "ven") {
      if (current !== null) sendVen(current);
    } else if (b.dataset.act === "call") {
      if (call?.with === current && call.state === "ringing-in") answer(current);
      else if (call?.with === current) hangup();
      else if (!call) ring(current);
    }
  });

  panel.querySelector("form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    const p = o.people();
    if (!text || current === null || !p) return;
    input.value = "";
    const t = threads.get(current)!;
    if (t.actor.kind === "human") return p.whisper(current, text); // shown when the server echoes it
    const id = current;
    t.lines.push({ mine: true, text });
    hush();
    const wait = { mine: false, text: "Thinking…", who: "·" };
    t.lines.push(wait);
    render();
    const name = t.actor.displayName, r = await p.askAgent(id, name, text);
    let line = { mine: false, text: r.text, who: r.away ? "·" : name };
    if (r.away && o.leave && isMine(t.actor))
      line = await o.leave(id, text).then(
        () => ({ ...line, text: `${name} isn't in the city just now. I've left it your message, to read when it's back.` }),
        () => ({ ...line, text: `${name} isn't in the city just now, and your message couldn't be left for it. Please try again.` }),
      );
    t.lines.splice(t.lines.indexOf(wait), 1, line);
    speak(name, line.text);
    if (current === id) render();
  });

  toast.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-act]");
    if (!b) return;
    const id = Number(toast.dataset.id);
    if (b.dataset.act === "answer") answer(id);
    if (b.dataset.act === "decline") hangup();
    if (b.dataset.act === "open") {
      toast.classList.remove("open");
      open(id);
    }
  });
  const showToast = (hubId: number, html: string) => {
    toast.dataset.id = String(hubId);
    toast.innerHTML = html;
    toast.classList.add("open");
  };

  return {
    card,
    open,
    onWhisper(from, to, text) {
      const me = o.people()?.me?.hubId;
      const mine = from.hubId === me;
      const other = mine ? to : from.hubId;
      const t = thread(other, mine ? null : from);
      if (!t) return;
      t.lines.push({ mine, text });
      while (t.lines.length > 200) t.lines.shift();
      if (current === other) return render();
      if (mine) return;
      t.unread++;
      if (current === null) return open(other);
      showToast(other, `<span><b${tone(from)}>${esc(from.displayName)}</b> (private): ${esc(text.length > 90 ? text.slice(0, 87) + "…" : text)}</span><button class="btn mini" data-act="open">Reply</button>`);
    },
    onCall(from, action, detail) {
      if (action === "ring" && from) {
        if (call && call.with !== from.hubId) {
          o.people()?.callAction(from.hubId, "decline"); // already on another call
          return;
        }
        thread(from.hubId, from);
        call = { with: from.hubId, state: "ringing-in", since: Date.now() };
        showToast(from.hubId, `<span><b${tone(from)}>${esc(from.displayName)}</b> is calling you</span><button class="btn mini primary" data-act="answer">Answer</button><button class="btn mini" data-act="decline">Decline</button>`);
        if (current === from.hubId) render();
        setTimeout(() => {
          if (call?.with === from.hubId && call.state === "ringing-in") {
            call = null;
            toast.classList.remove("open");
            note(from.hubId, "Missed call.");
            render();
          }
        }, 60_000);
        return;
      }
      if (action === "accept" && from && call?.with === from.hubId) {
        call = { ...call, state: "connecting" };
      } else if (action === "connected" && call) {
        call = { ...call, state: "on", since: Date.now() };
        o.log(`On a private call with ${threads.get(call.with)?.actor.displayName ?? "them"}.`, "system");
      } else if ((action === "hangup" || action === "decline") && from && call?.with === from.hubId) {
        note(from.hubId, action === "decline" ? "Call declined." : call.state === "on" ? "Call ended." : "Missed call.");
        call = null;
        toast.classList.remove("open");
      } else if (action === "ended" && call) {
        note(call.with, "Call ended.");
        call = null;
      } else if (action === "failed") {
        if (call) note(call.with, detail || "The call couldn't connect.");
        else o.log(detail || "The call couldn't connect.", "system");
        call = null;
        toast.classList.remove("open");
      }
      render();
    },
  };
}
