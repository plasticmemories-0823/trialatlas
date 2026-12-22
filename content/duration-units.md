# Will the tool's duration fit a twelve-minute interval?

A synthetic changeover can use at most twelve minutes. Tools return 5, 12 and 14 minutes, plus 480, 720 and 900 seconds. Another reply says 8 with no unit. Compare a raw number check against 12 with a unit-aware conversion to seconds, including the exact boundary.

Of 6 replies with units, 4 fit. A raw comparison wrongly rejected 2 valid intervals. The converter left 1 result unresolved. The raw check accepted 1 duration without a unit.

Keep the unit in the tool contract. A successful numeric parse alone cannot tell seconds from minutes. Treating an absent unit as a default requires evidence that the provider guarantees that default.
