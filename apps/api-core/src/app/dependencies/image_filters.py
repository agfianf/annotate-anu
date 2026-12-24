"""The gallery's filters as a request dependency."""

from typing import Annotated

from fastapi import Depends, Query

from app.schemas.image_filters import ImageFilterParams


def image_filters(filters: Annotated[ImageFilterParams, Query()]) -> ImageFilterParams:
    """Bind the whole image-membership contract from the query string.

    The model has to be the only query-bound parameter of the function that declares it: FastAPI 0.141 stops treating a Pydantic model as a query model as soon as another query parameter sits beside it, and then rejects every request with `filters: Field required`. Wrapping it in its own dependency is what lets a handler take `category_id` or `grid_size` as well. Do not inline `Annotated[ImageFilterParams, Query()]` into a handler that has any other query parameter.
    """
    return filters


#: The canonical image-membership contract, for every filtered analytics panel.
#:
#: One dependency everywhere, so analytics cannot drift back into accepting a smaller filter set
#: than the gallery. Unknown query parameters are ignored, and a request that sends no filters at
#: all describes the whole project pool, exactly as before.
ImageFilters = Annotated[ImageFilterParams, Depends(image_filters)]
