"""Schemas for /api/testing/share-links: what the owner's API cannot make of a link."""

from datetime import date

from pydantic import BaseModel, Field


class ExpiryDateRequest(BaseModel):
    """A share link's expiry date, set by the tests: any date, a past one included."""

    expiry_date: date = Field(
        description="The link's last day", examples=["2026-01-01"]
    )
