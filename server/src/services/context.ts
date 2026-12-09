import type { Config } from '../config.js';
import type { Db } from '../db/pg.js';
import type { Bus } from '../events/bus.js';
import type { EventStore } from '../events/store.js';
import type { SessionUser } from '../auth/auth.js';

export interface Ctx { cfg: Config; pool: Db; events: EventStore; bus: Bus }
/** The acting user: a person, or the NiFi integration (id null). */
export type Actor = Pick<SessionUser, 'id' | 'username'> | { id: null; username: string };
export const SYSTEM_NIFI: Actor = { id: null, username: 'nifi' };
