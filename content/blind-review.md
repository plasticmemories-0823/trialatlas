# Does hiding model names remove position bias?

A simulated judge sees two anonymous answers and their rubric points. It selects the higher score and chooses the left answer in a tie. Run every pair twice with the order reversed. The evaluator restores each answer's identity only after the blinded vote.

In 10 pairs, A collected 8 votes on the left and 3 on the right. Counting only preferences stable under the swap yielded 3 wins for A and 2 for B. In 5 pairs the chosen identity flipped.

Treat an order-sensitive preference as unresolved. The two presentations share the same answers and should stay paired. This deterministic judge exposes one specific bias that name masking alone leaves intact.
