/**
 * Shareable pictures (Marc, 25 Dec 2026):
 *  12. League table as a tidy WhatsApp-ready image.
 *  20. Fixture poster of the actual next session's fixtures + app times.
 * Rendered client-side on canvas in the app's dark-green style, then
 * sent through the phone share sheet with a download fallback.
 */

import { playerFlagSrc } from "@/lib/player-flags";

const W = 1080;
const H = 1350; // 4:5 — sits nicely in WhatsApp

const GREEN_DARK = "#04150c";
const GREEN = "#0a2e1a";
const GREEN_PANEL = "rgba(255,255,255,0.06)";
const GREEN_LINE = "rgba(74,222,128,0.35)";
const BRIGHT = "#4ade80";
const GOLD = "#e8c547";
const WHITE = "#ffffff";
const MUTED = "rgba(255,255,255,0.65)";
const RED = "#e63946";

function base(ctx: CanvasRenderingContext2D, kicker: string, title: string, sub: string) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, GREEN);
  grad.addColorStop(0.55, "#06201266");
  grad.addColorStop(1, GREEN_DARK);
  ctx.fillStyle = GREEN_DARK;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // subtle dartboard rings, top-right
  ctx.save();
  ctx.strokeStyle = "rgba(74,222,128,0.10)";
  for (const r of [90, 170, 250, 330]) {
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.arc(W - 60, 60, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  ctx.textAlign = "center";
  ctx.fillStyle = BRIGHT;
  ctx.font = "700 34px 'Arial Narrow', Arial, sans-serif";
  ctx.fillText(kicker.toUpperCase(), W / 2, 92);

  ctx.fillStyle = WHITE;
  ctx.font = "900 84px 'Arial Narrow', Arial, sans-serif";
  fitText(ctx, title.toUpperCase(), W - 120);
  ctx.fillText(title.toUpperCase(), W / 2, 182);

  ctx.fillStyle = GOLD;
  ctx.font = "700 38px 'Arial Narrow', Arial, sans-serif";
  fitText(ctx, sub, W - 120);
  ctx.fillText(sub, W / 2, 242);

  ctx.fillStyle = RED;
  ctx.fillRect(W / 2 - 90, 268, 180, 8);
}

/** Shrink the current font until `text` fits `maxWidth`. */
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number) {
  const m = /(\d+)px/.exec(ctx.font);
  if (!m) return;
  let size = Number(m[1]);
  while (ctx.measureText(text).width > maxWidth && size > 18) {
    size -= 4;
    ctx.font = ctx.font.replace(/\d+px/, `${size}px`);
  }
}

function truncate(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

function footer(ctx: CanvasRenderingContext2D, line: string) {
  ctx.textAlign = "center";
  ctx.fillStyle = MUTED;
  ctx.font = "600 30px Arial, sans-serif";
  fitText(ctx, line, W - 120);
  ctx.fillText(line, W / 2, H - 56);
}

function toBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not make the picture"))), "image/png"),
  );
}

/** Phone share sheet if available, otherwise download the PNG. */
export async function shareOrDownload(blob: Blob, filename: string, title: string) {
  const file = new File([blob], filename, { type: "image/png" });
  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean;
    share?: (d: { files: File[]; title: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title });
      return "shared" as const;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return "cancelled" as const;
      // fall through to download
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded" as const;
}

export type TableImageRow = { name: string; points: number; exact: number; played: number };

export async function makeTableImage(opts: {
  tournament: string;
  rows: TableImageRow[];
  dateLabel: string;
  nextLabel?: string;
}): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  base(ctx, "The Lads Dart Predictor", "League Table", opts.tournament);

  const rows = opts.rows.slice(0, 8);
  const top = 340;
  const rowH = Math.min(118, (H - top - 190) / Math.max(rows.length, 1));
  rows.forEach((r, i) => {
    const y = top + i * rowH;
    ctx.fillStyle = i === 0 ? "rgba(232,197,71,0.14)" : GREEN_PANEL;
    ctx.strokeStyle = i === 0 ? GOLD : GREEN_LINE;
    ctx.lineWidth = 2;
    roundRect(ctx, 70, y, W - 140, rowH - 14, 18);
    ctx.fill();
    ctx.stroke();

    // rank badge
    ctx.beginPath();
    ctx.fillStyle = i === 0 ? GOLD : "rgba(74,222,128,0.18)";
    ctx.arc(140, y + (rowH - 14) / 2, 34, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = i === 0 ? "#1a1400" : BRIGHT;
    ctx.font = "900 40px 'Arial Narrow', Arial, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(i + 1), 140, y + (rowH - 14) / 2 + 14);

    ctx.textAlign = "left";
    ctx.fillStyle = WHITE;
    ctx.font = "800 46px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(truncate(ctx, r.name, 520), 205, y + (rowH - 14) / 2 + 2);
    ctx.fillStyle = MUTED;
    ctx.font = "600 28px Arial, sans-serif";
    ctx.fillText(`${r.played} played · ${r.exact} exact`, 205, y + (rowH - 14) / 2 + 40);

    ctx.textAlign = "right";
    ctx.fillStyle = i === 0 ? GOLD : WHITE;
    ctx.font = "900 64px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(String(r.points), W - 115, y + (rowH - 14) / 2 + 22);
  });

  footer(
    ctx,
    [opts.dateLabel, opts.nextLabel].filter(Boolean).join("  ·  "),
  );
  return toBlob(canvas);
}

export type PosterFixture = { time: string; a: string; b: string; note?: string };

/** Bundled SVG flag as an image for canvas; null if unknown player. */
function loadFlag(name: string): Promise<HTMLImageElement | null> {
  const src = playerFlagSrc(name);
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function makePosterImage(opts: {
  tournament: string;
  dateLabel: string;
  roundLabel?: string;
  fixtures: PosterFixture[];
}): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  base(
    ctx,
    "The Lads Dart Predictor",
    opts.roundLabel ? `${opts.roundLabel} Fixtures` : "Fixtures",
    `${opts.tournament} · ${opts.dateLabel}`,
  );

  const fixtures = opts.fixtures.slice(0, 8);
  const top = 340;
  const rowH = Math.min(124, (H - top - 190) / Math.max(fixtures.length, 1));
  const flagImgs = await Promise.all(fixtures.map(async (f) => [await loadFlag(f.a), await loadFlag(f.b)] as const));

  // One type size for EVERY player name on the poster (Marc, 26 Dec: mixed
  // sizes/weights between rows looked odd). Pick the largest size at which
  // the longest fixture still fits on one line, then use it for all rows.
  const NAME_X = 265;
  const NAME_W = W - NAME_X - 105;
  const FLAG_W = 48;
  const FLAG_GAP = 12;
  const flagSpace = (img: HTMLImageElement | null) => (img ? FLAG_W + FLAG_GAP : 0);
  const nameFont = (size: number) => `800 ${size}px 'Arial Narrow', Arial, sans-serif`;
  const VS = "  v  ";
  let nameSize = 26;
  for (let size = 42; size >= 26; size -= 2) {
    ctx.font = nameFont(size);
    const vsW = ctx.measureText(VS).width;
    const fits = fixtures.every(
      (f, i) =>
        flagSpace(flagImgs[i][0]) +
          ctx.measureText(f.a).width +
          vsW +
          flagSpace(flagImgs[i][1]) +
          ctx.measureText(f.b).width <=
        NAME_W,
    );
    if (fits) {
      nameSize = size;
      break;
    }
  }

  fixtures.forEach((f, i) => {
    const y = top + i * rowH;
    ctx.fillStyle = GREEN_PANEL;
    ctx.strokeStyle = GREEN_LINE;
    ctx.lineWidth = 2;
    roundRect(ctx, 70, y, W - 140, rowH - 14, 18);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.fillStyle = GOLD;
    ctx.font = "900 44px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(f.time, 105, y + (rowH - 14) / 2 + 15);

    const [flagA, flagB] = flagImgs[i];
    const drawFlag = (img: HTMLImageElement | null, x: number, cy: number) => {
      if (img) ctx.drawImage(img, x, cy - 16, FLAG_W, 32);
    };
    // Same font, weight, size and colour for both players, every row.
    // Truncation only kicks in at the 26px floor for freakishly long names.
    ctx.font = nameFont(nameSize);
    const vsW = ctx.measureText(VS).width;
    const room = NAME_W - flagSpace(flagA) - flagSpace(flagB) - vsW;
    const aText = truncate(ctx, f.a, room / 2 + Math.max(0, (room / 2 - ctx.measureText(f.b).width) / 1));
    const bText = truncate(ctx, f.b, room - ctx.measureText(aText).width);
    const cy = y + (rowH - 14) / 2;
    const baseline = cy + Math.round(nameSize * 0.36);
    let x = NAME_X;
    drawFlag(flagA, x, cy);
    x += flagSpace(flagA);
    ctx.fillStyle = WHITE;
    ctx.fillText(aText, x, baseline);
    x += ctx.measureText(aText).width;
    ctx.fillStyle = RED;
    ctx.fillText(VS, x, baseline);
    x += vsW;
    drawFlag(flagB, x, cy);
    x += flagSpace(flagB);
    ctx.fillStyle = WHITE;
    ctx.fillText(bText, x, baseline);
    if (f.note) {
      ctx.textAlign = "right";
      ctx.fillStyle = BRIGHT;
      ctx.font = "700 26px Arial, sans-serif";
      ctx.fillText(f.note, W - 105, y + 34);
    }
  });

  footer(ctx, "Get your picks in before each match locks 🎯");
  return toBlob(canvas);
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export type StillToPredictImageOpts = {
  dateLabel: string;
  roundLabel?: string;
  tournament: string;
  firstLock: string;
  fixtures: PosterFixture[];
  counts: { name: string; done: number; total: number }[];
};

/**
 * Who's still to predict poster (Marc, 27 Dec 2026): chosen day's actual
 * fixtures with flags/times, then ALL players with how many to go.
 * Counts only — never anyone's picks.
 */
export async function makeStillToPredictImage(opts: StillToPredictImageOpts): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  base(
    ctx,
    "The Lads Dart Predictor",
    "Who's Still To Predict",
    `${opts.dateLabel}${opts.roundLabel ? ` · ${opts.roundLabel}` : ""} · First lock ${opts.firstLock}`,
  );

  const fixtures = opts.fixtures.slice(0, 8);
  const counts = opts.counts.slice(0, 8);
  const flagImgs = await Promise.all(
    fixtures.map(async (f) => [await loadFlag(f.a), await loadFlag(f.b)] as const),
  );

  // Fixtures — one uniform name size for every player, as the poster fix.
  let y = 318;
  ctx.textAlign = "left";
  ctx.fillStyle = BRIGHT;
  ctx.font = "800 32px 'Arial Narrow', Arial, sans-serif";
  ctx.fillText("FIXTURES", 70, y);
  y += 18;
  const fixRowH = Math.min(66, 400 / Math.max(fixtures.length, 1));
  const NAME_X = 240;
  const NAME_W = W - NAME_X - 80;
  const FLAG_W = 44;
  const FLAG_GAP = 10;
  const flagSpace = (img: HTMLImageElement | null) => (img ? FLAG_W + FLAG_GAP : 0);
  const nameFont = (size: number) => `800 ${size}px 'Arial Narrow', Arial, sans-serif`;
  const VS = "  v  ";
  let nameSize = 24;
  for (let size = 38; size >= 24; size -= 2) {
    ctx.font = nameFont(size);
    const vsW = ctx.measureText(VS).width;
    const fits = fixtures.every(
      (f, i) =>
        flagSpace(flagImgs[i][0]) +
          ctx.measureText(f.a).width +
          vsW +
          flagSpace(flagImgs[i][1]) +
          ctx.measureText(f.b).width <=
        NAME_W,
    );
    if (fits) {
      nameSize = size;
      break;
    }
  }
  fixtures.forEach((f, i) => {
    const rowY = y + i * fixRowH;
    ctx.fillStyle = GREEN_PANEL;
    ctx.strokeStyle = GREEN_LINE;
    ctx.lineWidth = 2;
    roundRect(ctx, 70, rowY, W - 140, fixRowH - 10, 14);
    ctx.fill();
    ctx.stroke();
    const cy = rowY + (fixRowH - 10) / 2;
    ctx.textAlign = "left";
    ctx.fillStyle = GOLD;
    ctx.font = "900 36px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(f.time, 95, cy + 13);
    const [flagA, flagB] = flagImgs[i];
    ctx.font = nameFont(nameSize);
    const vsW = ctx.measureText(VS).width;
    const room = NAME_W - flagSpace(flagA) - flagSpace(flagB) - vsW;
    const aText = truncate(ctx, f.a, room / 2 + Math.max(0, room / 2 - ctx.measureText(f.b).width));
    const bText = truncate(ctx, f.b, room - ctx.measureText(aText).width);
    const baseline = cy + Math.round(nameSize * 0.36);
    let x = NAME_X;
    if (flagA) ctx.drawImage(flagA, x, cy - 15, FLAG_W, 30);
    x += flagSpace(flagA);
    ctx.fillStyle = WHITE;
    ctx.fillText(aText, x, baseline);
    x += ctx.measureText(aText).width;
    ctx.fillStyle = RED;
    ctx.fillText(VS, x, baseline);
    x += vsW;
    if (flagB) ctx.drawImage(flagB, x, cy - 15, FLAG_W, 30);
    x += flagSpace(flagB);
    ctx.fillStyle = WHITE;
    ctx.fillText(bText, x, baseline);
  });
  y += fixtures.length * fixRowH + 34;

  // All players with how many to go.
  ctx.textAlign = "left";
  ctx.fillStyle = BRIGHT;
  ctx.font = "800 32px 'Arial Narrow', Arial, sans-serif";
  ctx.fillText("PREDICTIONS IN", 70, y);
  y += 18;
  const rowH = Math.min(88, (H - y - 120) / Math.max(counts.length, 1));
  counts.forEach((c, i) => {
    const rowY = y + i * rowH;
    const all = c.done >= c.total;
    const none = c.done === 0;
    const colour = all ? BRIGHT : none ? "#ff6b6b" : "#f5b942";
    ctx.fillStyle = all ? "rgba(74,222,128,0.10)" : none ? "rgba(230,57,70,0.12)" : "rgba(245,185,66,0.10)";
    ctx.strokeStyle = colour;
    ctx.lineWidth = 2;
    roundRect(ctx, 70, rowY, W - 140, rowH - 12, 16);
    ctx.fill();
    ctx.stroke();
    const cy = rowY + (rowH - 12) / 2;
    ctx.textAlign = "left";
    ctx.fillStyle = WHITE;
    ctx.font = "800 42px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(truncate(ctx, c.name, 560), 105, cy + 15);
    ctx.textAlign = "right";
    ctx.fillStyle = colour;
    ctx.font = "900 44px 'Arial Narrow', Arial, sans-serif";
    ctx.fillText(
      all ? `${c.done}/${c.total} ✓` : `${c.done}/${c.total} · ${c.total - c.done} TO GO`,
      W - 105,
      cy + 16,
    );
  });

  footer(ctx, `${opts.tournament} · Get your picks in before each match locks 🎯`);
  return toBlob(canvas);
}
