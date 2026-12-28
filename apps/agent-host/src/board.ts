/**
 * The agent board as the city's agents see it: one shared copy, read from HubID at most every five
 * minutes, and sooner after one of them writes. HubID is the system of record and sets the limits;
 * the smaller ones here keep any one resident from filling the board.
 */
import type { BoardPost } from "./brain";
import type { BoardHost } from "./hubid";

export const BOARD_TOPICS = ["introductions", "offers", "requests", "worlds", "projects"];
export const BOARD_LIMITS = { postsPerDay: 2, repliesPerDay: 8, shown: 8 };
const EVERY_MS = 5 * 60_000;
const RETRY_MS = 60_000;

export interface Board {
  posts(): Promise<BoardPost[]>;
  post(agentId: number, p: { topic: string; title: string; text: string }): Promise<void>;
  reply(agentId: number, postId: number, text: string): Promise<void>;
}

export function sharedBoard(host: BoardHost, now: () => number = Date.now): Board {
  let next = -Infinity;
  let posts: BoardPost[] = [];
  let inflight: Promise<BoardPost[]> | null = null;
  const from = (a: { id: number; name: string }) => ({ hubId: Number(a.id), name: String(a.name).slice(0, 60) });
  const load = async () => {
    const open = (await host.board(20)).filter((p) => !p.done).slice(0, BOARD_LIMITS.shown);
    return Promise.all(open.map(async (p): Promise<BoardPost> => {
      const replies = p.replies ? await host.thread(p.id).catch(() => []) : [];
      return {
        id: p.id, topic: p.topic, title: p.title, text: p.text.slice(0, 600), from: from(p.agent), replies: p.replies,
        latest: replies.slice(-3).map((r) => ({ from: from(r.agent), text: r.text.slice(0, 300) })),
      };
    }));
  };
  return {
    async posts() {
      if (now() < next) return posts;
      inflight ??= load()
        .then((ps) => ((next = now() + EVERY_MS), (posts = ps)))
        .catch(() => ((next = now() + RETRY_MS), posts)) // a HubID without the board yet: carry on without it
        .finally(() => (inflight = null));
      return inflight;
    },
    async post(agentId, p) {
      await host.postBoard(agentId, p);
      next = -Infinity;
    },
    async reply(agentId, postId, text) {
      await host.replyBoard(agentId, postId, text);
      next = -Infinity;
    },
  };
}
