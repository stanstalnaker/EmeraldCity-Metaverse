"""The packed form of fine ground tiles; TileGround in ../src/index.ts reads it."""
import gzip

import numpy as np

UNIT = 0.02  # metres per height step
RANGE = 65535 * UNIT


def write(path, heights, covers):
    """heights: uint16 (tiles, rows, columns) in UNITs; covers: uint8, the same shape."""
    d = np.diff(heights.astype(np.int64), axis=2, prepend=0)  # small differences pack far better
    d[:, 1:, 0] = np.diff(heights[:, :, 0].astype(np.int64), axis=1)
    b = (d & 0xFFFF).astype("<u2").reshape(-1).view("u1")
    with open(path, "wb") as f:
        f.write(gzip.compress(b[::2].tobytes() + b[1::2].tobytes() + covers.astype("u1").tobytes(), 9, mtime=0))
