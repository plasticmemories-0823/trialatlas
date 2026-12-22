"""The public card is one reproducible observation, its setup and its limits."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass
from string import Formatter


@dataclass(frozen=True)
class Run:
    numbers: dict[str, int]
    trace: list[dict]


@dataclass(frozen=True)
class Case:
    slug: str
    run: Callable[[], Run]
    title: str
    setup: str
    result: str
    boundary: str

    @property
    def file(self):
        return f"content/{self.slug}.md"

    def quote(self, observed: Run) -> str:
        """The only values eligible for checking occur in this exact paragraph."""
        fields = set()
        for _, field, spec, conversion in Formatter().parse(self.result):
            if field is not None:
                if not re.fullmatch("[a-z][a-z0-9_]*", field) or spec or conversion:
                    raise ValueError(f"Invalid field in {self.slug}")
                fields.add(field)
        if not fields or fields != observed.numbers.keys():
            raise ValueError(f"Disclosed measurements differ from {self.slug}")
        if any(type(n) is not int for n in observed.numbers.values()):
            raise TypeError(f"{self.slug} needs exact integer measurements")
        return self.result.format_map(observed.numbers)

    def markdown(self):
        if not re.fullmatch("[a-z0-9]+(?:-[a-z0-9]+)*", self.slug):
            raise ValueError("Expected a lowercase slug")
        output = self.run()
        if not output.trace:
            raise ValueError(f"Missing observations for {self.slug}")
        paragraphs = (self.title, self.setup, self.quote(output), self.boundary)
        if any(
            not p.strip() or p != p.strip() or "\n" in p or "\r" in p
            for p in paragraphs
        ):
            raise ValueError(f"Expected four plain paragraphs for {self.slug}")
        text = "# " + "\n\n".join(paragraphs) + "\n"
        # Reserve room for the Box source and locator header in a 1,600-byte hit.
        if len(text.encode("utf8")) > 1450:
            raise ValueError(f"Card would exceed the excerpt allowance for {self.slug}")
        return text
