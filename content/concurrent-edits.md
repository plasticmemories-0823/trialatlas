# Where did the missing inventory update go?

Two volunteers edit the same stock counter in a synthetic theatre. It starts at eight. One desk adds three spare chairs while the other removes one. Each reads a balance and writes a new total. The guard checks a version and recalculates only a rejected edit against the latest balance.

The target is 10 chairs. Blind writes lost an update in 4 of 6 legal interleavings, leaving as few as 7 or as many as 11. The guarded version needed 4 fresh reads and reached the target in 6 schedules.

Inspect the final inventory alongside both success messages. This guard handles a detected stale write. If a desk loses contact after a successful write, replaying a delta could count it twice.
