// Online course client: Supabase login (plain REST, no library) and calls to the `arabic` grading function.
// The browser never decides what is unlocked or passed. It asks the function, which checks the rules and saves progress.
import { CLOUD } from "./config.js";
import { sessionFresh, authErrorKey } from "./online-logic.js";

export const cloudEnabled = () => !!(CLOUD.url && CLOUD.anonKey);
export class CloudError extends Error { constructor(message, code = "") { super(message); this.code = code; } }

const KEY = "kal.cloud";
let session = null;
try { session = JSON.parse(localStorage.getItem(KEY) || "null"); } catch { session = null; }
const keep = s => { session = s; try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch { /* private mode: login lasts until reload */ } };
export const currentSession = () => session;
const base = () => CLOUD.url.replace(/\/+$/, "");
const headers = token => ({ "Content-Type": "application/json", apikey: CLOUD.anonKey, Authorization: "Bearer " + (token || CLOUD.anonKey) });

async function post(url, body, token) {
  let r;
  try { r = await fetch(url, { method: "POST", headers: headers(token), body: JSON.stringify(body || {}) }); }
  catch { throw new CloudError("network", "network"); }
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data };
}
function toSession(d) {
  const u = d.user || {};
  return { access: d.access_token, refresh: d.refresh_token, expiresAt: d.expires_at ? d.expires_at * 1000 : Date.now() + (d.expires_in || 3600) * 1000,
    email: u.email || "", name: (u.user_metadata && u.user_metadata.full_name) || "" };
}
const fail = d => { throw new CloudError(authErrorKey(d.error_code || d.code || d.error, d.msg || d.error_description || d.message || ""), d.error_code || d.code || "error"); };

export async function signIn(email, password) {
  const { ok, data } = await post(`${base()}/auth/v1/token?grant_type=password`, { email, password });
  if (!ok) fail(data);
  keep(toSession(data)); return session;
}
/** Returns {signedIn:true} or {signedIn:false} when the project requires email confirmation first. */
export async function signUp(email, password, fullName) {
  const { ok, data } = await post(`${base()}/auth/v1/signup`, { email, password, data: { full_name: fullName } });
  if (!ok) fail(data);
  if (data.access_token) { keep(toSession(data)); return { signedIn: true }; }
  return { signedIn: false };
}
export async function resetPassword(email) { const { ok, data } = await post(`${base()}/auth/v1/recover`, { email }); if (!ok) fail(data); }
export async function signOut() {
  const s = session; keep(null);
  if (s) { try { await post(`${base()}/auth/v1/logout`, {}, s.access); } catch { /* already signed out locally */ } }
}
async function refresh() {
  if (!session || !session.refresh) { keep(null); throw new CloudError("signin", "signin"); }
  const { ok, data } = await post(`${base()}/auth/v1/token?grant_type=refresh_token`, { refresh_token: session.refresh });
  if (!ok) { keep(null); throw new CloudError("signin", "signin"); }
  keep({ ...toSession(data), name: session.name || toSession(data).name }); return session.access;
}
const freshToken = async () => { if (!session) throw new CloudError("signin", "signin"); return sessionFresh(session, Date.now()) ? session.access : refresh(); };

/** Calls one action of the grading function. Throws CloudError('signin') when the login has expired. */
export async function api(action, body = {}) {
  const url = `${base()}/functions/v1/arabic`;
  let token = await freshToken();
  let res = await post(url, { ...body, action }, token);
  if (res.status === 401) { token = await refresh(); res = await post(url, { ...body, action }, token); }
  if (!res.ok) throw new CloudError(res.data.error || "Request failed.", "server");
  return res.data;
}
