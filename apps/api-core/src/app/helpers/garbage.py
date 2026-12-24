"""Garbage collector settings for a process that holds a large application and builds many short-lived objects."""

import gc


def keep_collector_off_startup_objects() -> None:
    """Leave everything that exists now out of every later collection. Call once, when startup is done.

    The collector otherwise walks every imported module and model again whenever a request or a job creates many objects, which was a third to a half of the time of a large response.
    """
    gc.collect()
    gc.freeze()
    gc.set_threshold(10_000, 20, 20)
