# Did the model improve or did the parser change?

Replay eight mock stage lookups under two model versions and two parsers. Half the tools use a room field. Half use hall. The legacy parser reads room only. The compatible parser accepts either field. Every model faces the same expected stages.

The old and new models scored 3 and 4 with the legacy parser, then 6 and 7 with the compatible parser. Upgrading both gained 4 passes. Changing the model alone gained 1. Updating the parser alone gained 3.

Keep the tool schema, model version and parser revision in the run record. Effects happen to add in this fixture. A different model could use the new schema unevenly, so run all four combinations before assigning credit.
