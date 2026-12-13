"""Photos made by the tests: generated images, never a photograph of the house.

A photo is four coloured quarters. Upright, red is top left, green top
right, blue bottom left and yellow bottom right; the pixels are stored as
a phone stores them for each EXIF orientation, and the orientation says
how to turn them upright.
"""

from io import BytesIO

from PIL import Image, ImageCms
from pillow_heif import register_heif_opener

register_heif_opener()

Colour = tuple[int, int, int]

RED: Colour = (230, 30, 30)
GREEN: Colour = (30, 200, 60)
BLUE: Colour = (30, 60, 220)
YELLOW: Colour = (240, 220, 40)

# Upright: top left, top right, bottom left, bottom right.
UPRIGHT = (RED, GREEN, BLUE, YELLOW)

# The colours of the stored pixels' corners, in UPRIGHT's order, for each
# EXIF orientation. They follow from where the orientation says the stored
# row 0 and column 0 are seen: 1 top and left, 2 top and right, 3 bottom
# and right, 4 bottom and left, 5 left and top, 6 right and top, 7 right
# and bottom, 8 left and bottom. From 5 on, the stored pixels lie on their
# side.
_STORED = {
    1: (RED, GREEN, BLUE, YELLOW),
    2: (GREEN, RED, YELLOW, BLUE),
    3: (YELLOW, BLUE, GREEN, RED),
    4: (BLUE, YELLOW, RED, GREEN),
    5: (RED, BLUE, GREEN, YELLOW),
    6: (GREEN, YELLOW, RED, BLUE),
    7: (YELLOW, GREEN, BLUE, RED),
    8: (BLUE, RED, YELLOW, GREEN),
}

ORIENTATIONS = sorted(_STORED)

# A phone's photo says where it was taken: latitude and longitude, in the
# EXIF data's GPS block.
_GPS_IFD = 0x8825
_ORIENTATION = 0x0112


def photo(
    orientation: int = 1,
    image_format: str = "JPEG",
    size: tuple[int, int] = (600, 400),
    icc_profile: bytes | None = None,
) -> bytes:
    """A photo ``size`` upright, stored as a phone stores it, with a GPS position."""
    width, height = size if orientation <= 4 else size[::-1]
    top_left, top_right, bottom_left, bottom_right = _STORED[orientation]
    image = Image.new("RGB", (width, height), top_left)
    image.paste(top_right, (width // 2, 0, width, height // 2))
    image.paste(bottom_left, (0, height // 2, width // 2, height))
    image.paste(bottom_right, (width // 2, height // 2, width, height))
    exif = Image.Exif()
    exif[_ORIENTATION] = orientation
    gps = exif.get_ifd(_GPS_IFD)
    gps[1], gps[2] = "N", (52.0, 5.0, 12.0)
    gps[3], gps[4] = "E", (4.0, 37.0, 48.0)
    data = BytesIO()
    image.save(data, image_format, exif=exif.tobytes(), icc_profile=icc_profile)
    return data.getvalue()


def srgb_profile() -> bytes:
    """An ICC colour profile, as a phone's photo carries one."""
    return ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()


def gif() -> bytes:
    """An image, but no photo: a GIF."""
    data = BytesIO()
    Image.new("RGB", (60, 40), RED).save(data, "GIF")
    return data.getvalue()


def corners(data: bytes) -> tuple[Colour, ...]:
    """The colours of an image's four quarters, in UPRIGHT's order."""
    with Image.open(BytesIO(data)) as image:
        rgb = image.convert("RGB")
    width, height = rgb.size
    points = [(1, 1), (3, 1), (1, 3), (3, 3)]
    return tuple(rgb.getpixel((width * x // 4, height * y // 4)) for x, y in points)


def looks_upright(data: bytes) -> bool:
    """Whether each quarter of an image has its upright colour, give or take JPEG's loss."""
    return all(
        all(abs(seen - wanted) <= 24 for seen, wanted in zip(colour, upright, strict=True))
        for colour, upright in zip(corners(data), UPRIGHT, strict=True)
    )


def size_of(data: bytes) -> tuple[int, int]:
    with Image.open(BytesIO(data)) as image:
        return image.size


def metadata_of(data: bytes) -> dict[str, object]:
    """What an image carries besides its pixels: its EXIF data, XMP and the rest."""
    with Image.open(BytesIO(data)) as image:
        found: dict[str, object] = {
            key: value
            for key, value in image.info.items()
            if key not in {"jfif", "jfif_version", "jfif_unit", "jfif_density", "dpi"}
        }
        if image.getexif():
            found["getexif"] = dict(image.getexif())
    return found
