// Whose lists to open in this browser. The server sets this cookie at login and checks every request itself, so this only picks the drawer.
const read = () => (typeof document === "undefined" ? "" : /(?:^|;\s*)who=([\w-]+)/.exec(document.cookie ?? "")?.[1] ?? "");
export const who = read();
export const isOwner = who === "owner";
/** Where something is kept on this device. Two people sharing a browser each get their own. */
export const mine = (key: string) => (who === "" || isOwner ? key : `${key}:${who}`);
