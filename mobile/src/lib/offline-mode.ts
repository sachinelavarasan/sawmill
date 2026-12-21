/**
 * How the simple wood mill app (lib/lorry-mode.ts) works without signal.
 *
 * LOCAL_FIRST (on with LORRY_FLOW_ONLY): every Wood In, log and Wood Out is saved on the phone
 * first (lib/mill-store.ts) and shown as saved at once; lib/sync.ts sends it to the server in the
 * background whenever the server can be reached, and brings back wood types, stock and the
 * owner's decisions. Sign-in needs the server once; after that the app opens on the saved login
 * and the PIN, with or without signal.
 *
 * LOCAL_ONLY: no server at all. The first start asks for a name, the mill name and a PIN
 * (components/lorry-flow/Setup.tsx); nothing is synced. For trying the app without a server.
 */
import { LORRY_FLOW_ONLY } from './lorry-mode';

/** On: the phone works alone, with a local PIN (chosen 2026-12-21; the server sync is ready for later). */
export const LOCAL_ONLY = true;
export const LOCAL_FIRST = LORRY_FLOW_ONLY;
