# A late callback can reopen a cancelled event

A synthetic service reports draft, confirmed and cancelled as revisions one through three of the same event. Deliver every permutation to a dashboard. Compare last arrival with the highest revision. Repeat with an extra confirmation at revision two and then, separately, a conflicting message at revision three.

Last arrival showed stale status in 4 of 6 orders. The revision rule showed cancelled in 6 orders and stayed correct in 6 with the repeated callback. The conflicting revision went to review in 6 orders.

Revisions work here because one source assigns a single increasing counter. Two producers with unrelated counters cannot establish the order this way. Keep the conflict visible to an operator.
