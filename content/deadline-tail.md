# Where did the slowest lookups go in the latency report?

A mock desk stops waiting after three seconds, including results at the deadline. Ten lookups take one second, seven take two, and the remaining three take three, eight and ten. A separate shadow run lets every lookup finish. Use the nearest rank for the 95th percentile, rounding the requested rank up.

Only 18 of 20 lookups reached the desk in time. The p95 latency for successful lookups was 3 seconds. The shadow p95 was 8 seconds. Removing the 2 timeouts hid the tail.

Record the timeout fraction beside the success percentile. If you lack the shadow run, report only what the deadline tells you about late requests. Replacing every missing duration with the deadline creates a different statistic.
