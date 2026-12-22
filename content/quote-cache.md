# How stale were prices inside a five-minute cache?

A mock box office sets the ticket price to 12, 9 and 14 credits at minutes 0, 2 and 6. Ask at minute 0 and at every minute from 2 through 10. Keep the cached quote until its age reaches five minutes. Compare that policy with one that also checks the current price revision.

The time-based cache used 3 price reads for 10 requests and returned 7 wrong prices. The largest error was 5 credits. Revision checks gave 0 wrong prices with 3 price reads.

The revision travels with every request for free in this fixture. If obtaining it requires another call, count that cost before comparing designs. A short time to live still leaves a window for changed quotes.
