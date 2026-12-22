# What did context truncation drop from the order?

A theatre order and its signed amendment occupy two different positions among eight equal-size synthetic records. Their dates determine precedence. The agent needs both to reconcile the change. Give it a context window of four records and try every placement of the two documents.

Of 56 arrangements, the first four records covered both documents in 12. The last four covered 12. Two from each end covered 12. Keeping both tagged records covered 56. When the amendment lost its tag, keeping the tagged order plus the first three remaining records covered 24.

Measure coverage again after removing metadata. Equal record sizes are an assumption here. With variable sizes, measure the actual token budget too. Seeing both documents still leaves the reasoning step untested.
