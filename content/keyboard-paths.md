# Can a keyboard user reach the booking receipt?

A simulated checkout has three versions. The first supports both input methods. Click a seat and then Confirm, or use Tab and Enter to select the seat and repeat those keys to confirm. The second version traps keyboard focus in review. The third lets focus reach Confirm but ignores Enter. Search each interface graph from the start screen to a receipt.

The pointer completed 3 of 3 checkouts. The keyboard completed 1. On the working screen the shortest paths took 4 keystrokes and 2 clicks.

Test reachability from a fresh page for each input method. Loops never count as progress. This small graph models two keyboard failures. Real pages need checks for visible focus, other shortcuts and assistive technology.
