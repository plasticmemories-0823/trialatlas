# A cancelled room can still have a live invitation

Stop a simulated event agent before work starts, after the room hold, after preparing the notice or just after commit. Release every uncommitted hold. One version sends the invitation immediately. The other records a pending message in a transactional outbox, then dispatches it only after commit.

Across 4 stopping points there were 3 aborted bookings. Early delivery left 1 invitation to a room with no reservation. The outbox left 0 such invitations and delivered 1 committed notice.

Check the notification log when testing rollback. A restored room count can conceal an irreversible side effect. The dispatcher here runs once to completion. Duplicate delivery after a dispatcher crash needs its own test.
