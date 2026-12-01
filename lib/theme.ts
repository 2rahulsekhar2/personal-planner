// The look of the planner on this device, kept in localStorage:
//   auto:  light while the sun is up (6 AM to 6 PM), dark after; the sky keeps the real time.
//   light, dark: that theme always; the sky keeps the real time.
//   fixed: the sky held at one hour of the day, and the theme that hour gives.
// app/layout.tsx applies the same rule before first paint, so the page never flashes the wrong theme.

export type ThemeMode = "auto" | "light" | "dark" | "fixed";

/** The theme an hour of the day gives: light while the sun is up. */
export const themeAt = (hour: number) => (hour >= 6 && hour < 18 ? "light" : "dark");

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

export function readTheme(): { mode: ThemeMode; hour: number } {
  try {
    const h = localStorage.getItem("sky-hour");
    if (h !== null && h !== "" && Number.isFinite(Number(h))) return { mode: "fixed", hour: Number(h) % 24 };
    const t = localStorage.getItem("theme");
    return { mode: t === "light" || t === "dark" ? t : "auto", hour: 12 };
  } catch {
    return { mode: "auto", hour: 12 };
  }
}

export function saveTheme(mode: ThemeMode, hour = 12) {
  localStorage.removeItem("sky-hour");
  localStorage.removeItem("theme");
  if (mode === "fixed") localStorage.setItem("sky-hour", String(hour));
  else if (mode !== "auto") localStorage.setItem("theme", mode);
}

/** Puts the saved look on the page; the sky reads data-sky-hour. Auto is re-applied as the day goes on. */
export function applyTheme(now = new Date()) {
  const d = document.documentElement;
  const { mode, hour } = readTheme();
  delete d.dataset.skyPreview;
  if (mode === "fixed") d.dataset.skyHour = String(hour);
  else delete d.dataset.skyHour;
  d.dataset.theme = mode === "fixed" ? themeAt(hour) : mode === "auto" ? themeAt(now.getHours() + now.getMinutes() / 60) : mode;
}

/** Shows an hour on the page without saving it: the dial's preview. */
export function previewHour(hour: number) {
  const d = document.documentElement;
  d.dataset.skyPreview = "1"; // the sky's minute-by-minute upkeep leaves a preview alone
  d.dataset.skyHour = String(hour);
  d.dataset.theme = themeAt(hour);
}
