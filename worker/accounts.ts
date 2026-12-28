// Who may use the site: accounts, the devices they're logged in on, and invitations.
// Kept in one Durable Object, so every change is seen everywhere at once.
import { hashOf, newToken, passwordHash, passwordMatches, same, sign } from "./auth.ts";

export const OWNER = "owner", SESSION_DAYS = 30, INVITE_DAYS = 3;
const DAY = 864e5, HOUR = 36e5, MISSES = 20, WIDE_MISSES = 100, MOST_DEVICES = 50, MOST_ALLOWED = 5, SHORTEST = 10, LONGEST = 200;
/** Logins note when they were last used, but not more often than this. */
const NOTE_EVERY = 5 * 60_000;
type Sql = { exec(query: string, ...values: unknown[]): { toArray(): any[] } };
type Result = { status: number; body: any };
type Args = Record<string, any>;
const ok = (body: unknown = {}): Result => ({ status: 200, body });
const no = (status: number, error: string): Result => ({ status, body: { error } });
const words = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, "").trim().slice(0, max) : "");
const nameOf = (v: unknown) => words(v, 60).toLowerCase();
const short = () => crypto.randomUUID().slice(0, 13);

const GONE = "This link has expired or was already used. Ask for a new one.";
const USED = "This link was already used. Log in with the username and password you chose.";
function badName(username: string): string | null {
  if (!/^[a-z0-9][a-z0-9._-]{2,19}$/.test(username)) return "Choose a username of 3 to 20 letters, numbers, dots or dashes.";
  return null;
}
function badPassword(password: unknown, username: string): string | null {
  if (typeof password !== "string" || password.length < SHORTEST) return `Choose a password of at least ${SHORTEST} characters.`;
  if (password.length > LONGEST) return `Choose a password of at most ${LONGEST} characters.`;
  if (password.toLowerCase().includes(username) || new Set(password).size < 4) return "That password is too easy to guess. Choose another one.";
  return null;
}

export class Accounts {
  sql: Sql; ownerPassword: string;
  constructor(sql: Sql, ownerPassword: string) {
    this.sql = sql; this.ownerPassword = ownerPassword;
    sql.exec("CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, label TEXT NOT NULL, salt TEXT, hash TEXT, created INTEGER NOT NULL, seen INTEGER, blocked INTEGER NOT NULL DEFAULT 0, allowed INTEGER NOT NULL DEFAULT 1)");
    sql.exec("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, person TEXT NOT NULL, proof TEXT, name TEXT NOT NULL DEFAULT '', device TEXT NOT NULL, place TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER NOT NULL, expires INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, person TEXT, label TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS misses (who TEXT NOT NULL, wide TEXT NOT NULL, at INTEGER NOT NULL)");
    // Links that were used, for a while: on a bad connection the answer can get lost, and the browser sends the form again.
    sql.exec("CREATE TABLE IF NOT EXISTS spent (token TEXT PRIMARY KEY, person TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("INSERT OR IGNORE INTO people (id, username, label, created) VALUES (?, ?, ?, ?)", OWNER, OWNER, "You", Date.now());
  }
  all(query: string, ...values: unknown[]) { return this.sql.exec(query, ...values).toArray(); }
  one(query: string, ...values: unknown[]) { return this.all(query, ...values)[0]; }
  tidy() { this.sql.exec("DELETE FROM sessions WHERE expires <= ?", Date.now()); this.sql.exec("DELETE FROM invites WHERE expires <= ?", Date.now()); this.sql.exec("DELETE FROM spent WHERE at <= ?", Date.now() - INVITE_DAYS * DAY); }

  async handle(what: string, a: Args): Promise<Result> {
    switch (what) {
      case "login": return this.login(a);
      case "check": return this.check(a);
      case "logout": this.sql.exec("DELETE FROM sessions WHERE token = ?", await hashOf(String(a.token))); return ok();
      case "devices": { const p = this.one("SELECT * FROM people WHERE id = ?", a.person); return ok({ username: p?.username, allowed: this.limit(p), devices: this.devices(a.person, a.session) }); }
      case "nameDevice": this.sql.exec("UPDATE sessions SET name = ? WHERE id = ? AND person = ?", words(a.name, 40), a.id, a.person); return ok();
      case "dropDevice": this.sql.exec("DELETE FROM sessions WHERE id = ? AND person = ?", a.id, a.person); return ok();
      case "dropOthers": this.sql.exec("DELETE FROM sessions WHERE person = ? AND id != ?", a.person, a.session); return ok();
      case "invited": { const i = await this.invite(a.token); return i ? ok({ label: i.label, username: i.username ?? null }) : await this.usedBy(a.token) ? no(409, USED) : no(410, GONE); }
      case "accept": return this.accept(a);
      // Everything below is for the owner only, which the Worker checks first.
      case "people": return ok(this.people(a.session));
      case "makeInvite": return this.makeInvite(words(a.label, 40), null);
      case "dropInvite": this.sql.exec("DELETE FROM invites WHERE id = ?", a.id); return ok();
      case "resetLink": {
        const p = this.guest(a.id);
        if (!p) return no(404, "That account doesn't exist any more.");
        if (p.blocked) return no(400, "Unblock this account first.");
        this.sql.exec("DELETE FROM invites WHERE person = ?", p.id); // only the newest link works
        return this.makeInvite(p.label, p.id);
      }
      case "block": {
        const p = this.guest(a.id);
        if (!p) return no(404, "That account doesn't exist any more.");
        this.sql.exec("UPDATE people SET blocked = ? WHERE id = ?", a.on ? 1 : 0, p.id);
        if (a.on) this.leave(p.id);
        return ok();
      }
      case "allow": {
        const p = this.guest(a.id);
        if (!p) return no(404, "That account doesn't exist any more.");
        if (!Number.isInteger(a.allowed) || a.allowed < 1 || a.allowed > MOST_ALLOWED) return no(400, `Choose 1 to ${MOST_ALLOWED} devices.`);
        this.sql.exec("UPDATE people SET allowed = ? WHERE id = ?", a.allowed, p.id);
        this.keepNewest(p.id, a.allowed);
        return ok();
      }
      case "remove": { const p = this.guest(a.id); if (p) { this.leave(p.id); this.sql.exec("DELETE FROM people WHERE id = ?", p.id); } return ok(); }
      case "rename": {
        const username = nameOf(a.username), wrong = badName(username);
        if (wrong) return no(400, wrong);
        if (this.one("SELECT id FROM people WHERE username = ? AND id != ?", username, OWNER)) return no(409, "That username is taken. Choose another one.");
        this.sql.exec("UPDATE people SET username = ? WHERE id = ?", username, OWNER);
        return ok();
      }
      case "dropAnyDevice": this.sql.exec("DELETE FROM sessions WHERE id = ?", a.id); return ok();
    }
    return no(404, "Not found");
  }

  /** Anyone but the owner, who can't be blocked or removed. */
  guest(id: unknown) { return id === OWNER ? undefined : this.one("SELECT * FROM people WHERE id = ?", String(id)); }
  /** Logs a person out everywhere and cancels links made for them. */
  leave(person: string) { this.sql.exec("DELETE FROM sessions WHERE person = ?", person); this.sql.exec("DELETE FROM invites WHERE person = ?", person); this.sql.exec("DELETE FROM spent WHERE person = ?", person); }
  /** How many devices may be logged in at once. An invited person starts with one, so a login can't be passed around. No limit for the owner. */
  limit(p: any): number | null { return !p || p.id === OWNER ? null : p.allowed; }
  keepNewest(person: string, count: number) { this.sql.exec("DELETE FROM sessions WHERE person = ? AND id NOT IN (SELECT id FROM sessions WHERE person = ? ORDER BY used DESC, created DESC LIMIT ?)", person, person, count); }
  /** "owner" always works for the owner, also after choosing another username. */
  named(username: string) { return this.one("SELECT * FROM people WHERE username = ?", username) ?? (username === OWNER ? this.one("SELECT * FROM people WHERE id = ?", OWNER) : undefined); }

  async login(a: Args): Promise<Result> {
    const now = Date.now(), username = nameOf(a.username), password = String(a.password ?? "").slice(0, LONGEST + 1), p = this.named(username);
    // Counted for each account, so one person's mistakes don't shut out the others at home. A higher limit covers all
    // names together, and a whole range of the longer addresses, which one attacker can have.
    const who = `${a.who}|${p?.id ?? username}`, wide = String(a.who).split(":").slice(0, 3).join(":");
    this.sql.exec("DELETE FROM misses WHERE at < ?", now - HOUR);
    if (this.one("SELECT COUNT(*) AS n FROM misses WHERE who = ?", who).n >= MISSES || this.one("SELECT COUNT(*) AS n FROM misses WHERE wide = ?", wide).n >= WIDE_MISSES) return no(429, "Too many wrong attempts. Try again in an hour.");
    // Counted before checking, so many guesses sent at once count too. Only a right one is taken back:
    // otherwise someone with an account could log in now and then to go on guessing another person's password.
    const { miss } = this.one("INSERT INTO misses (who, wide, at) VALUES (?, ?, ?) RETURNING rowid AS miss", who, wide, now);
    // The same work for a name that doesn't exist, so the time taken gives nothing away.
    const hash = await passwordHash(password, p?.salt ?? "none");
    const right = p?.id === OWNER ? await passwordMatches(this.ownerPassword, password) : !!p?.hash && same(p.hash, hash);
    const still = right ? this.one("SELECT * FROM people WHERE id = ?", p.id) : undefined; // may have changed meanwhile
    if (!still || still.hash !== p.hash) return no(401, "Wrong username or password.");
    this.sql.exec("DELETE FROM misses WHERE rowid = ?", miss);
    if (still.blocked) return no(403, "This account is blocked. Ask the person who runs this site.");
    return this.enter(still.id, still.hash, a);
  }

  /** Starts a login on this device. Only a fingerprint of the token is kept, so the stored data can't be used to log in. */
  async enter(person: string, knownHash: string | null, a: Args): Promise<Result> {
    const now = Date.now(), id = short(), token = newToken(), hash = await hashOf(token);
    // The owner's logins end when the site's password is changed.
    const proof = person === OWNER ? await sign(this.ownerPassword, `session:${id}`) : null;
    const before = a.before ? await hashOf(String(a.before)) : null;
    // From here on nothing waits, so two devices can't both take the last place.
    this.tidy();
    const p = this.one("SELECT * FROM people WHERE id = ? AND blocked = 0", person), limit = this.limit(p);
    if (!p) return no(403, "This account is blocked. Ask the person who runs this site.");
    if (p.hash !== knownHash) return no(401, "Wrong username or password."); // a new password was set at this very moment
    // The login this browser had until now ends, so logging in again doesn't count as another device. Neither does a login
    // that no browser ever came back with: its answer got lost on the way.
    this.sql.exec("DELETE FROM sessions WHERE person = ? AND used = created", person);
    if (limit !== null && this.one("SELECT COUNT(*) AS n FROM sessions WHERE person = ? AND token != ?", person, before ?? "").n >= limit)
      return no(409, `This account is already in use on ${limit === 1 ? "another device" : `${limit} other devices`}. Log out there first, or ask the person who runs this site.`);
    if (before) this.sql.exec("DELETE FROM sessions WHERE token = ?", before);
    this.sql.exec("INSERT INTO sessions (id, token, person, proof, device, place, created, used, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, hash, person, proof, words(a.device, 60), words(a.place, 80), now, now, now + SESSION_DAYS * DAY);
    this.keepNewest(person, MOST_DEVICES);
    this.sql.exec("UPDATE people SET seen = ? WHERE id = ?", now, person);
    return ok({ token, person });
  }

  async check(a: Args): Promise<Result> {
    const now = Date.now(), hash = await hashOf(String(a.token));
    const s = this.one("SELECT s.id, s.person, s.proof, s.used, s.created, s.place FROM sessions s JOIN people p ON p.id = s.person WHERE s.token = ? AND s.expires > ? AND p.blocked = 0", hash, now);
    if (!s) return no(401, "Log in first");
    if (s.person === OWNER && !same(String(s.proof), await sign(this.ownerPassword, `session:${s.id}`))) {
      this.sql.exec("DELETE FROM sessions WHERE id = ?", s.id);
      return no(401, "Log in first");
    }
    if (now - s.used > NOTE_EVERY || s.used === s.created) {
      this.sql.exec("UPDATE sessions SET used = ?, place = ? WHERE id = ?", Math.max(now, s.created + 1), words(a.place, 80) || s.place, s.id);
      this.sql.exec("UPDATE people SET seen = ? WHERE id = ?", now, s.person);
    }
    return ok({ person: s.person, session: s.id });
  }

  devices(person: string, current?: string) {
    this.tidy();
    return this.all("SELECT id, name, device, place, created, used FROM sessions WHERE person = ? ORDER BY used DESC", person).map((d) => ({ ...d, current: d.id === current }));
  }
  people(session: string) {
    this.tidy();
    return {
      inviteDays: INVITE_DAYS,
      people: this.all("SELECT id, username, label, created, seen, blocked, allowed FROM people ORDER BY id != ?, created", OWNER).map((p) => ({ ...p, owner: p.id === OWNER, blocked: !!p.blocked, allowed: this.limit(p), devices: this.devices(p.id, session) })),
      invites: this.all("SELECT id, label, person, created, expires FROM invites ORDER BY created DESC").map((i) => ({ ...i, reset: i.person !== null, person: undefined })),
    };
  }

  async makeInvite(label: string, person: string | null): Promise<Result> {
    if (!label) return no(400, "Write who the link is for.");
    const now = Date.now(), id = short(), token = newToken(), hash = await hashOf(token), expires = now + INVITE_DAYS * DAY;
    this.tidy();
    this.sql.exec("INSERT INTO invites (id, token, person, label, created, expires) VALUES (?, ?, ?, ?, ?, ?)", id, hash, person, label, now, expires);
    return ok({ id, token, label, expires });
  }
  async invite(token: unknown) {
    const hash = await hashOf(String(token));
    return this.one("SELECT i.*, p.username FROM invites i LEFT JOIN people p ON p.id = i.person WHERE i.token = ? AND i.expires > ?", hash, Date.now());
  }
  async usedBy(token: unknown) { return this.one("SELECT p.* FROM spent s JOIN people p ON p.id = s.person WHERE s.token = ?", await hashOf(String(token))); }
  /** The form of a link that was just used, sent once more. That's an ordinary login, with the same password and the same limits. */
  async repeated(a: Args): Promise<Result> {
    const p = await this.usedBy(a.token);
    if (!p) return no(410, GONE);
    return nameOf(a.username) === p.username ? this.login(a) : no(409, USED);
  }
  /** Uses up a link: a new account, or a new password for one that exists. */
  async accept(a: Args): Promise<Result> {
    const first = await this.invite(a.token);
    if (!first) return this.repeated(a);
    const username = first.username ?? nameOf(a.username), wrong = (first.person ? null : badName(username)) ?? badPassword(a.password, username);
    if (wrong) return no(400, wrong);
    if (!first.person && (username === OWNER || username === "admin" || this.one("SELECT id FROM people WHERE username = ?", username))) return no(409, "That username is taken. Choose another one.");
    const salt = newToken(), hash = await passwordHash(a.password, salt), now = Date.now(), again = await this.invite(a.token);
    // From here on nothing waits, so two people can't use the same link or name.
    if (!again) return this.repeated(a);
    let person: string = again.person;
    if (person) {
      this.sql.exec("UPDATE people SET salt = ?, hash = ? WHERE id = ?", salt, hash, person);
      this.sql.exec("DELETE FROM sessions WHERE person = ?", person);
    } else {
      if (this.one("SELECT id FROM people WHERE username = ?", username)) return no(409, "That username is taken. Choose another one.");
      person = crypto.randomUUID();
      this.sql.exec("INSERT INTO people (id, username, label, salt, hash, created) VALUES (?, ?, ?, ?, ?, ?)", person, username, again.label, salt, hash, now);
    }
    this.sql.exec("DELETE FROM invites WHERE id = ?", again.id);
    this.sql.exec("INSERT OR REPLACE INTO spent (token, person, at) VALUES (?, ?, ?)", again.token, person, now);
    return this.enter(person, hash, a);
  }
}
