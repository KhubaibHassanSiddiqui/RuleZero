// TEST ONLY. Local test servers listen on 'localhost', which binds one address (on Windows, ::1),
// while a client tries every address of that name in turn. Node gives each address but the last only
// 500 ms by default. When a busy test process stalls for longer than that during a connection, the
// one address that works is abandoned, the other is refused, and `fetch` reports
// UND_ERR_CONNECT_TIMEOUT after well under a second. A refused address still fails at once, so a
// longer allowance changes nothing else.
import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

setDefaultAutoSelectFamilyAttemptTimeout(5_000);
