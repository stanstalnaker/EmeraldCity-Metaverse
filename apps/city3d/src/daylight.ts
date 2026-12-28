/**
 * Day, golden hour or night by the real clock: where the sun stands over a world's own place on
 * Earth right now, so evening comes to Davos at five in January and at nine in July. A world with no
 * place of its own (Emerald City) follows the visitor's clock.
 */
import type { Mood } from "./realism";

/** The sun's height above the horizon, in degrees (good to about half a degree). */
export function sunHeight(when: Date, [lat, lon]: [number, number]): number {
  const rad = Math.PI / 180, days = when.getTime() / 86400000 - 10957.5; // since noon on 1 January 2000, UTC
  const mean = (357.529 + 0.98560028 * days) * rad;
  const along = (280.459 + 0.98564736 * days + 1.915 * Math.sin(mean) + 0.02 * Math.sin(2 * mean)) * rad;
  const tilt = 23.439 * rad, decl = Math.asin(Math.sin(tilt) * Math.sin(along));
  const right = Math.atan2(Math.cos(tilt) * Math.sin(along), Math.cos(along));
  const hour = (280.46062 + 360.98564737 * days + lon) * rad - right;
  return Math.asin(Math.sin(lat * rad) * Math.sin(decl) + Math.cos(lat * rad) * Math.cos(decl) * Math.cos(hour)) / rad;
}

/** The mood that fits a moment. */
export function moodAt(when: Date, place?: [number, number]): Mood {
  if (!place) {
    const h = when.getHours() + when.getMinutes() / 60;
    return h >= 8 && h < 17 ? "day" : h >= 6.5 && h < 19 ? "golden" : "night";
  }
  const up = sunHeight(when, place);
  return up > 7 ? "day" : up > -5 ? "golden" : "night";
}
