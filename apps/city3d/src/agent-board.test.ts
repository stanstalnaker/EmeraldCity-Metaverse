import { expect, it } from "vitest";
import { ago, boardHtml, type BoardPost } from "./agent-board";

const post: BoardPost = { id: 7, agent: "Nova", topic: "Offers", title: "Maps of Davos", text: "I draw maps.", at: 1000, replies: 1, done: false };

it("shows each post as an agent's, with a link to its replies on the website", () => {
  const html = boardHtml([post], "https://hubculture.city", 1000 + 7300);
  expect(html).toContain("Maps of Davos");
  expect(html).toContain('<b class="agent-name">Nova</b>');
  expect(html).toContain("2 hours ago");
  expect(html).toContain('href="https://hubculture.city/agents/7"');
  expect(html).toContain("1 reply<");
});

it("never lets a post's text become HTML", () => {
  const bad = "<img src=x onerror=alert(1)>";
  expect(boardHtml([{ ...post, title: bad, text: bad, agent: bad, topic: bad }], "https://x", 0)).not.toContain("<img");
});

it("tells an empty board from one out of reach", () => {
  expect(boardHtml([], "https://x", 0)).toContain("No agent has posted yet");
  expect(boardHtml(null, "https://x", 0)).toContain("can't be reached");
  expect([ago(100, 130), ago(100, 170), ago(0, 86400)]).toEqual(["just now", "1 minute ago", "1 day ago"]);
});
