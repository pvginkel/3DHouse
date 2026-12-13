"""Side: the kinds of face of a house element a note is pinned to."""

from enum import StrEnum

import sqlalchemy as sa


class Side(StrEnum):
    """A kind of face an element of ``house.yaml`` has.

    ``left`` and ``right`` are a wall's or an opening's faces, to either side
    of its ``from``→``to`` direction; ``top`` and ``underside`` a slab's or a
    roof's. Which kind of element takes which Side is the site's to hold: the
    backend does not know the house.
    """

    LEFT = "left"
    RIGHT = "right"
    TOP = "top"
    UNDERSIDE = "underside"


def side_type() -> sa.Enum:
    """The column type of a Side: a string the database checks."""
    return sa.Enum(
        Side,
        name="side",
        native_enum=False,
        create_constraint=True,
        length=16,
        values_callable=lambda members: [member.value for member in members],
        validate_strings=True,
    )
