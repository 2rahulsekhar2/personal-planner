// The look of the planner on this device: two settings, kept apart in localStorage.
//   The theme of the page itself (cards, text, buttons), "theme":
//     auto:  light while the sun is up (6 AM to 6 PM), dark after.   light, grey, dark: that theme always.
//   The background sky, "sky-hour": absent, it keeps the real time; a number, it is held at that hour.
// app/layout.tsx applies the same rule before first paint, so the page never flashes the wrong theme.

export type ThemeMode = "auto" | "light" | "grey" | "dark";

/** The theme an hour of the day gives: light while the sun is up. */
export const themeAt = (hour: number) => (hour >= 6 && hour < 18 ? "light" : "dark");

/** How dark the background sky is at an hour: 0 by day, 1 by night, easing through dawn and dusk (half at 6 and 18). */
export function skyDarkness(hour: number) {
  const el = Math.sin((Math.PI * (hour - 6)) / 12); // the sun's height: 1 at noon, -1 at midnight
  const t = Math.min(1, Math.max(0, (el + 0.25) / 0.5));
  return 1 - t * t * (3 - 2 * t);
}

/** A 24-hour dial with midnight at the bottom, sunrise (6) on the left, noon at the top, sunset (18) on the right. */
export function dialPoint(hour: number, r: number) {
  const a = (hour / 24) * 2 * Math.PI;
  return { x: -r * Math.sin(a), y: r * Math.cos(a) };
}
/** The hour at a point on the dial (relative to its centre, y downwards), snapped to `step` hours. */
export function hourAt(dx: number, dy: number, step = 0.25) {
  const h = ((Math.atan2(-dx, dy) / (2 * Math.PI)) * 24 + 24) % 24;
  return (Math.round(h / step) * step) % 24;
}

/** What that part of the day is called. */
export function partOfDay(hour: number) {
  if (hour < 5) return "Night";
  if (hour < 7) return "Dawn";
  if (hour < 11) return "Morning";
  if (hour < 14) return "Midday";
  if (hour < 17) return "Afternoon";
  if (hour < 19) return "Dusk";
  if (hour < 22) return "Evening";
  return "Night";
}

/** "6:30 PM" for 18.5. */
export function clockOf(hour: number) {
  const h = Math.floor(hour), m = Math.round((hour - h) * 60);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

/** The sky's colour through the day, for the dial's ring. Hour, colour. */
export const SKY_STOPS: [number, string][] = [
  [0, "#0b0f2e"], [4, "#1a1a45"], [5.5, "#5b3a6e"], [6.3, "#f29a7a"], [7.5, "#ffd2a1"], [9, "#bcd8f6"],
  [12, "#d9ecff"], [15, "#bcd8f6"], [17.2, "#ffc27a"], [18.2, "#f0866a"], [19, "#6a3c78"], [20.5, "#23214f"], [24, "#0b0f2e"],
];

/** The sky's colour at an hour, blended between SKY_STOPS: the dial's centre takes it. */
export function skyColorAt(hour: number) {
  const h = ((hour % 24) + 24) % 24;
  const i = SKY_STOPS.findIndex(([at]) => at > h);
  const [h0, c0] = SKY_STOPS[i - 1], [h1, c1] = SKY_STOPS[i];
  const t = (h - h0) / (h1 - h0);
  const rgb = (c: string) => [1, 3, 5].map((k) => parseInt(c.slice(k, k + 2), 16));
  const a = rgb(c0), b = rgb(c1);
  return `#${a.map((v, k) => Math.round(v + (b[k] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** The dial's ring: SKY_STOPS laid round from noon at the top, clockwise. */
export const SKY_RING = `conic-gradient(${[...SKY_STOPS.map(([h, c]) => [h < 12 ? h + 24 : h, c] as const), [36, SKY_STOPS.find(([h]) => h === 12)![1]] as const]
  .sort((a, b) => a[0] - b[0]).map(([h, c]) => `${c} ${(h - 12) * 15}deg`).join(", ")})`;

export function readTheme(): { mode: ThemeMode; skyHour: number | null } {
  try {
    const t = localStorage.getItem("theme");
    const h = localStorage.getItem("sky-hour");
    return { mode: t === "light" || t === "grey" || t === "dark" ? t : "auto", skyHour: h !== null && h !== "" && Number.isFinite(Number(h)) ? Number(h) % 24 : null };
  } catch {
    return { mode: "auto", skyHour: null };
  }
}

export function saveTheme(mode: ThemeMode) {
  if (mode === "auto") localStorage.removeItem("theme");
  else localStorage.setItem("theme", mode);
}

/** Holds the background sky at an hour, or (null) lets it keep the real time again. */
export function saveSkyHour(hour: number | null) {
  if (hour === null) localStorage.removeItem("sky-hour");
  else localStorage.setItem("sky-hour", String(hour));
}

/** Puts the saved look on the page; the sky reads data-sky-hour. Auto is re-applied as the day goes on. */
export function applyTheme(now = new Date()) {
  const d = document.documentElement;
  const { mode, skyHour } = readTheme();
  delete d.dataset.skyPreview;
  if (skyHour !== null) d.dataset.skyHour = String(skyHour);
  else delete d.dataset.skyHour;
  d.dataset.theme = mode === "auto" ? themeAt(now.getHours() + now.getMinutes() / 60) : mode;
}

/** Shows the background sky at an hour without saving it: the dial's preview. The page's theme stays as it is. */
export function previewHour(hour: number) {
  const d = document.documentElement;
  d.dataset.skyPreview = "1"; // the sky's minute-by-minute upkeep leaves a preview alone
  d.dataset.skyHour = String(hour);
}
