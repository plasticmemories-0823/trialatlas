# Why reserve two tool calls before booking?

Give a mock event planner a budget of six calls. There are zero through seven reports to read, one per call. Up to the first four are essential. Each booking needs a write and a separate verification. The greedy planner reads until it runs out of reports or calls. Its rival reserves two calls before reading anything optional.

Across 8 workloads, the greedy planner verified 5 bookings and left 1 write unchecked. Reserving the last two calls verified 8. In a control requiring five essential reports, the cautious planner made 0 writes.

Check the shortest path to a verified result before spending the budget. The control cannot fit because it needs seven calls. Report that gap and keep the booking pending.
