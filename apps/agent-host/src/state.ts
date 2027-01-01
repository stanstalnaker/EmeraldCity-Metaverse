/**
 * What agent-host must not forget when it restarts: each agent's own tasks and conversations, the plans
 * agents made together, their conference keys and which owners said yes to the conference. A small file next to the host (AGENT_STATE_FILE),
 * readable by it alone. What an owner should keep is in HubID: this is work in progress.
 *
 * An agent's part is filed under its owner too, so an agent that changes hands starts afresh.
 */
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import type { Task } from "./brain";
import type { Chat } from "./chats";
import type { Plan } from "./plans";
import type { Talk } from "./talks";

export interface AgentState { agenda: Task[]; talks: Talk[]; /** With people, in private (chats.ts). */ chats?: Chat[] }
interface Saved { agents: Record<string, AgentState>; plans: Plan[]; conference: Record<string, string>; attending: Record<string, boolean> }

export class HostState {
  private data: Saved = { agents: {}, plans: [], conference: {}, attending: {} };
  private timer: ReturnType<typeof setTimeout> | null = null;

  /** Without a file it only remembers while it runs. */
  constructor(private readonly file: string | null = null, private readonly log: (line: string) => void = console.log) {
    if (!file || !existsSync(file)) return;
    try {
      this.data = { ...this.data, ...(JSON.parse(readFileSync(file, "utf8")) as Partial<Saved>) };
    } catch (e) {
      // Keep the broken file for a look: writing over it would lose the conference keys.
      const aside = `${file}.broken`;
      renameSync(file, aside);
      this.log(`agent-host: can't read ${file} (${e instanceof Error ? e.message : e}); moved to ${aside}, starting afresh`);
    }
  }

  agent(ownerHubId: number, hubId: number): AgentState {
    return (this.data.agents[`${ownerHubId}:${hubId}`] ??= { agenda: [], talks: [] });
  }

  setAgent(ownerHubId: number, hubId: number, s: AgentState) {
    this.data.agents[`${ownerHubId}:${hubId}`] = s;
    this.changed();
  }

  get plans() {
    return this.data.plans;
  }

  setPlans(p: Plan[]) {
    this.data.plans = p;
    this.changed();
  }

  conferenceKey(hubId: number): string | null {
    return this.data.conference[hubId] ?? null;
  }

  setConferenceKey(hubId: number, key: string) {
    this.data.conference[hubId] = key;
    this.flush(); // it is shown once
  }

  /** Whether its owner chose Hello World for it: null when they never said. */
  attending(ownerHubId: number, hubId: number): boolean | null {
    return this.data.attending[`${ownerHubId}:${hubId}`] ?? null;
  }

  setAttending(ownerHubId: number, hubId: number, on: boolean) {
    this.data.attending[`${ownerHubId}:${hubId}`] = on;
    this.flush(); // an owner's choice is kept at once
  }

  private changed() {
    if (this.file) this.timer ??= setTimeout(() => this.flush(), 2000).unref();
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    try {
      const next = `${this.file}.new`;
      writeFileSync(next, JSON.stringify(this.data), { mode: 0o600 });
      chmodSync(next, 0o600);
      renameSync(next, this.file); // whole or not at all
    } catch (e) {
      this.log(`agent-host: can't save ${this.file}: ${e instanceof Error ? e.message : e}`);
    }
  }
}
