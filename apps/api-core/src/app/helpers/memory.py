"""Memory settings for work that goes through many large pictures."""

import ctypes
from collections.abc import Iterator
from contextlib import contextmanager

# From malloc.h of glibc
_M_TRIM_THRESHOLD, _M_TOP_PAD, _M_MMAP_THRESHOLD, _M_MMAP_MAX = -1, -2, -3, -4
_M_ARENA_MAX = -8


@contextmanager
def keep_freed_memory() -> Iterator[None]:
    """Let the process use the memory of one picture again for the next one, and hand it back at the end.

    Every large array otherwise comes fresh from the system and goes back at once. The system clears each page of it, and several threads wait for each other meanwhile: 8 of them measured half as many photos of 12 megapixels. All threads share one store, because each would otherwise keep what its largest picture needed: 8 threads held 10 GB after pictures of 108 megapixels that were measured one at a time. Only glibc has these settings, elsewhere nothing changes. They hold for the whole process, so this is for a worker, which does one task at a time, and not for the API.
    """
    libc = ctypes.CDLL(None)
    if not hasattr(libc, "mallopt"):
        yield
        return
    # Stays, as glibc looks at it only once
    libc.mallopt(_M_ARENA_MAX, 1)
    libc.mallopt(_M_MMAP_MAX, 0)
    libc.mallopt(_M_TRIM_THRESHOLD, 2**31 - 1)
    libc.mallopt(_M_TOP_PAD, 64 << 20)
    try:
        yield
    finally:
        # As in a process that has worked with large arrays before: glibc raises both limits by itself up to these
        libc.mallopt(_M_MMAP_MAX, 65536)
        libc.mallopt(_M_MMAP_THRESHOLD, 32 << 20)
        libc.mallopt(_M_TRIM_THRESHOLD, 64 << 20)
        libc.mallopt(_M_TOP_PAD, 128 << 10)
        libc.malloc_trim(0)
