// Pure helpers for the online course screens (no DOM, no network) so they can be unit-tested with plain Node.
export const isArabicText = s => /[\u0600-\u06FF]/.test(String(s));

/** Percent of MANDATORY items done in a level (optional items do not count). */
export function levelPct(level) {
  const m = (level.items || []).filter(i => i.mandatory);
  return m.length === 0 ? 0 : Math.round((m.filter(i => i.state === "done").length / m.length) * 100);
}

/** First item the learner can work on now, in the current level (or the first unlocked level). */
export function nextOpenItem(levels, currentLevelId) {
  const order = [...levels].sort((a, b) => a.order - b.order);
  const start = currentLevelId ? order.filter(l => l.id === currentLevelId) : order;
  for (const level of start) {
    if (!level.unlocked) continue;
    const item = level.items.find(i => i.state === "open" && i.mandatory) || level.items.find(i => i.state === "open");
    if (item) return { level, item };
  }
  return null;
}

/** Previous and next lesson in the same level; locked lessons are never offered. */
export function siblings(level, itemId) {
  const lessons = ((level && level.items) || []).filter(i => i.type === "lesson");
  const idx = lessons.findIndex(i => i.id === itemId);
  const ok = i => (i && i.state !== "locked" ? i : null);
  return { prev: idx > 0 ? ok(lessons[idx - 1]) : null, next: idx >= 0 ? ok(lessons[idx + 1]) : null };
}

export function formatStudyTime(seconds) {
  const m = Math.floor(seconds / 60);
  if (m < 1) return seconds > 0 ? "<1 min" : "0 min";
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

/** Seconds still to wait before a lesson can be completed, using the server's clock. */
export function secondsLeft(minSeconds, startedMs, serverNowMs) {
  if (!minSeconds) return 0;
  if (startedMs === null || startedMs === undefined) return minSeconds;
  return Math.max(0, Math.ceil(minSeconds - (serverNowMs - startedMs) / 1000));
}

/** A saved login is usable while it has at least `skewMs` left. */
export const sessionFresh = (s, nowMs, skewMs = 60000) => !!(s && s.access && s.expiresAt && s.expiresAt - skewMs > nowMs);

/** Maps a Supabase auth error to one of our translation keys. */
export function authErrorKey(code, message = "") {
  const c = String(code || "").toLowerCase(), m = String(message).toLowerCase();
  if (c === "network") return "on.err.network";
  if (c === "invalid_credentials" || m.includes("invalid login")) return "on.err.invalid";
  if (c === "email_not_confirmed" || m.includes("not confirmed")) return "on.err.unconfirmed";
  if (c === "user_already_exists" || m.includes("already registered")) return "on.err.exists";
  if (c === "weak_password" || m.includes("password should")) return "on.err.weak";
  if (c === "over_request_rate_limit" || c === "over_email_send_rate_limit") return "on.err.rate";
  return "on.err.generic";
}

/** Label for an option that may be a string, {id,text} or {text:{en,ar}, ar:boolean}. */
export function optionLabel(o, loc) {
  const text = typeof o === "string" ? o : loc(o && o.text !== undefined ? o.text : o);
  return { text, isAr: (o && o.ar === true) || isArabicText(text) };
}

export const mmss = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return [Math.floor(s / 60), String(s % 60).padStart(2, "0")]; };

/** Replaces a node's children. Flattens lists and drops null/false (the browser's own replaceChildren would print them as text). */
export const fill = (node, ...kids) => node.replaceChildren(...kids.flat(Infinity).filter(c => c != null && c !== false));
