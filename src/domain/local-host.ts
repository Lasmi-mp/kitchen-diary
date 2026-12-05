// The developer's own machine. The test switches of the address (`?emu=`, `?device=`) work only
// here; on the real site they must do nothing. One list, so the two checks can never drift apart.
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1'])

/** `hostname` as the browser reports it: lower-cased, without the port and the userinfo. */
export const isLocalDevHost = (hostname: string): boolean => LOCAL_HOSTS.has(hostname)
