# Can retrying a timed-out booking reserve two seats?

In a simulated box office, a timeout hides whether a booking reached the server. The agent retries while the first attempt can still run. Both attempts check for the same intent and then reserve a seat. Preserve that local order but allow either request to reach the desk first.

Of 6 possible schedules, 4 produced duplicate reservations when the read and write were separate. An atomic insert with one idempotency key per intent produced duplicates in 0. A fresh key on every retry produced duplicates in 6. Two intentional purchases with identical details yielded 2 bookings by intent and only 1 by content.

Track distinct customer decisions as well as network attempts. This simulation assumes the store can enforce uniqueness throughout the retry window.
