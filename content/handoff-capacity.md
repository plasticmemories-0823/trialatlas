# Will the human review queue absorb every escalation?

Three synthetic shifts each handle four questions and have capacity for one perfect human review. In arrival order the confidence scores are [82, 58, 95, 66], [74, 88, 52, 92] and [93, 78, 64, 57]. The mistakes are 58, 66, 74, 52, 93 and 57. A threshold policy defers every answer below 85 in arrival order. Overflow expires unanswered. A second policy sends only the lowest confidence answer on each shift and releases the rest automatically.

Unassisted answers were correct on 6 of 12 assignments. Threshold routing delivered 6 correct answers with 5 unresolved. Prioritizing one case per shift delivered 9 correct answers using 3 reviews. Both policies missed 1 high-confidence error.

Score the whole workload, including the queue at closing time. Priority routing here can wait for the shift's four scores. Immediate replies or fallible reviewers could change the comparison.
