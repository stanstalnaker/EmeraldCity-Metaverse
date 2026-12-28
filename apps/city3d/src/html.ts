const ENTITIES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Text made safe to put inside HTML, attributes included. Names come from people and map data. */
export const escapeHtml = (t: string): string => t.replace(/[&<>"']/g, (c) => ENTITIES[c]!);
