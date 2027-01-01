"""File Share router with file browsing, upload, and thumbnail endpoints."""

import asyncio
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Query,
    Request,
    UploadFile,
    status,
)
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncConnection

from app.config import settings
from app.dependencies.auth import get_current_active_user, only_reads
from app.dependencies.database import get_async_conn
from app.helpers.errors import unexpected_message
from app.helpers.kept_file import FOR_A_DAY, kept_by_browser
from app.helpers.logger import logger
from app.helpers.response_api import JsonResponse
from app.schemas.auth import UserBase
from app.schemas.share import (
    DeleteRequest,
    DeleteResponse,
    DirectoryCreateRequest,
    DirectoryCreateResponse,
    DirectoryListResponse,
    FileSelectionRequest,
    FileSelectionResponse,
    NestedDirectoryCreateRequest,
    NestedDirectoryCreateResponse,
    UploadFailure,
    UploadResponse,
)
from app.services.filesystem import FileSystemService
from app.services.image_file import find_picture
from app.services.project_image import thumbnail_url
from app.services.shared_image import IN_USE_ELSEWHERE, SharedImageService
from app.services.thumbnail import ThumbnailService

router = APIRouter(prefix="/api/v1/share", tags=["File Share"])


# ============================================================================
# Dependencies
# ============================================================================
def get_filesystem_service() -> FileSystemService:
    """Get file system service instance."""
    return FileSystemService()


def get_thumbnail_service() -> ThumbnailService:
    """Get thumbnail service instance."""
    return ThumbnailService()


# ============================================================================
# Directory Listing
# ============================================================================
@router.get("", response_model=JsonResponse[DirectoryListResponse, None])
async def list_directory(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    path: str = Query(default="", description="Relative path from share root"),
    include_hidden: bool = Query(default=False, description="Include hidden files"),
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """List contents of a directory in the shared file storage.

    Returns files and subdirectories with metadata.
    """
    items, total = await fs.list_directory(path, include_hidden)
    return JsonResponse(
        data=DirectoryListResponse(
            path=path,
            items=items,
            total_count=total,
        ),
        message=f"Found {total} item(s)",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Directory Creation
# ============================================================================
@router.post("/mkdir", response_model=JsonResponse[DirectoryCreateResponse, None])
async def create_directory(
    request: DirectoryCreateRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """Create a new directory in the shared storage."""
    new_dir = await fs.create_directory(request.path, request.name)
    return JsonResponse(
        data=DirectoryCreateResponse(
            path=str(new_dir.relative_to(settings.SHARE_ROOT)),
            created=True,
        ),
        message="Directory created successfully",
        status_code=status.HTTP_201_CREATED,
    )


@router.post("/mkdir-nested", response_model=JsonResponse[NestedDirectoryCreateResponse, None])
async def create_nested_directories(
    request: NestedDirectoryCreateRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """Create nested directories in a single call.

    Example: base_path="", nested_path="parent/child/grandchild"
    Creates: parent/, parent/child/, parent/child/grandchild/

    Skips folders that already exist and returns list of created and skipped paths.
    """
    created, skipped = await fs.create_nested_directories(
        request.base_path,
        request.nested_path,
    )
    return JsonResponse(
        data=NestedDirectoryCreateResponse(
            created=created,
            skipped=skipped,
        ),
        message=f"Created {len(created)} folder(s), {len(skipped)} already existed",
        status_code=status.HTTP_201_CREATED,
    )


# ============================================================================
# File Upload
# ============================================================================
@router.post(
    "/upload",
    response_model=JsonResponse[UploadResponse, None],
    form_limits={"max_files": settings.SHARE_MAX_UPLOAD_FILES},
)
async def upload_files(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    destination: str = Query(..., description="Target directory path"),
    files: list[UploadFile] = File(..., description="Files to upload"),
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """Upload multiple files to a directory.

    Supports multipart/form-data with multiple files.
    """
    uploaded = []
    failed = []

    max_size = settings.SHARE_MAX_UPLOAD_SIZE_MB * 1024 * 1024

    for file in files:
        try:
            # Read file content
            content = await file.read()

            # Check file size
            if len(content) > max_size:
                failed.append(
                    UploadFailure(
                        filename=file.filename or "unknown",
                        reason=f"File exceeds maximum size ({settings.SHARE_MAX_UPLOAD_SIZE_MB}MB)",
                    )
                )
                continue

            # Save file
            saved_path = await fs.save_uploaded_file(
                destination, file.filename or "unknown", content
            )
            uploaded.append(saved_path)

        except HTTPException as e:
            failed.append(UploadFailure(filename=file.filename or "unknown", reason=e.detail))
        except OSError as e:
            # The system's words for the failure ("No space left on device") without the path
            logger.warning(f"Upload of {file.filename} failed: {e}")
            reason = e.strerror or "The file could not be saved"
            failed.append(UploadFailure(filename=file.filename or "unknown", reason=reason))
        except Exception as e:
            reason = unexpected_message(e, f"saving an upload to {destination!r}")
            failed.append(UploadFailure(filename=file.filename or "unknown", reason=reason))

    return JsonResponse(
        data=UploadResponse(
            uploaded=uploaded,
            failed=failed,
            total_uploaded=len(uploaded),
            total_failed=len(failed),
        ),
        message=f"Uploaded {len(uploaded)} file(s), {len(failed)} failed",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Thumbnails and originals
# ============================================================================
@router.get("/thumbnail/{path:path}")
async def get_thumbnail(
    path: str,
    request: Request,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    thumb: ThumbnailService = Depends(get_thumbnail_service),
    size: str = Query(
        default="2x",
        pattern="^(1x|2x|3x|4x)$",
        description="Thumbnail size (1x=256px, 2x=512px, 3x=768px, 4x=1024px)",
    ),
):
    """Get thumbnail for an image with specified size. Generates on-demand if not cached."""
    try:
        thumbnail_path = await thumb.get_or_create_thumbnail(path, size)
        return kept_by_browser(request, thumbnail_path, "image/jpeg")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Image not found")
    except RuntimeError:
        # The thumbnail service has logged why
        raise HTTPException(status_code=500, detail="Failed to generate thumbnail")


@router.get("/thumbnails")
async def get_thumbnails(
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    path: Annotated[list[str], Query(min_length=1, max_length=60)],
    thumb: ThumbnailService = Depends(get_thumbnail_service),
    size: str = Query(default="2x", pattern="^(1x|2x|3x|4x)$"),
):
    """Several thumbnails in one answer, for a gallery far away from the server: a screen of pictures takes one round trip and not one each.

    The answer is a row of `<place in path><bytes><JPEG>`, both numbers 32 bits with the big end first, in the order in which the pictures are ready. A picture that cannot be shown has 0 bytes; ask for it on its own to hear why.
    """
    # Kept like a single thumbnail, but only when nothing can be missing from it
    ready = await thumb.all_ready(path, size)
    return StreamingResponse(
        thumb.pack(path, size),
        media_type="application/octet-stream",
        headers={
            "Cache-Control": FOR_A_DAY if ready else "no-store",
            # Already JPEG. Without this the gzip middleware would press it again and hold the first pictures back
            "Content-Encoding": "identity",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/original/{path:path}")
async def get_original(
    path: str,
    request: Request,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
):
    """The image file itself, for a full-size view. Anything but a picture that browsers show counts as missing."""
    try:
        source, media_type = await asyncio.to_thread(find_picture, path)
        return kept_by_browser(request, source, media_type, {"X-Content-Type-Options": "nosniff"})
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Image not found")


# ============================================================================
# Batch Image Info
# ============================================================================
@router.post("/batch-info", response_model=JsonResponse[dict, None])
@only_reads
async def get_batch_image_info(
    paths: list[str],
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    thumb: ThumbnailService = Depends(get_thumbnail_service),
):
    """Get metadata for multiple images including thumbnail URLs."""
    images = []
    errors = []

    for path in paths:
        try:
            info = await thumb.get_image_info(path)
            info["thumbnail_url"] = thumbnail_url(path)
            images.append(info)
        except FileNotFoundError:
            errors.append({"path": path, "error": f"Image not found: {path}"})
        except Exception as e:
            errors.append({"path": path, "error": unexpected_message(e, f"reading {path!r}")})

    return JsonResponse(
        data={"images": images, "errors": errors},
        message=f"Retrieved info for {len(images)} image(s)",
        status_code=status.HTTP_200_OK,
    )


# ============================================================================
# Selection Resolution
# ============================================================================
@router.post("/resolve-selection", response_model=JsonResponse[FileSelectionResponse, None])
@only_reads
async def resolve_selection(
    request: FileSelectionRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """Resolve selected paths (files and folders) to a flat list of file paths.

    Used when submitting a selection that includes folders.
    """
    files = await fs.resolve_selection(request.paths, request.recursive)
    return JsonResponse(
        data=FileSelectionResponse(
            files=files,
            total_count=len(files),
        ),
        message=f"Resolved {len(files)} file(s)",
        status_code=status.HTTP_200_OK,
    )


@router.post("/delete", response_model=JsonResponse[DeleteResponse, None])
async def delete_paths(
    payload: DeleteRequest,
    current_user: Annotated[UserBase, Depends(get_current_active_user)],
    connection: Annotated[AsyncConnection, Depends(get_async_conn)],
    fs: FileSystemService = Depends(get_filesystem_service),
):
    """Delete files and directories from the share, except those with images of a project the caller does not maintain.

    Parameters
    ----------
    payload : DeleteRequest
        Paths to delete, relative to the share root

    Returns
    -------
    JsonResponse[DeleteResponse, None]
        Deleted paths and per-path failures
    """
    allowed, refused = [], []
    for path in payload.paths:
        try:
            share_path = fs.share_path(path)
        except HTTPException:
            share_path = ""  # delete_paths names the reason
        if share_path and not await SharedImageService.may_remove(
            connection, current_user, path=share_path
        ):
            refused.append({"path": path, "error": IN_USE_ELSEWHERE})
        else:
            allowed.append(path)
    result = await fs.delete_paths(allowed)
    response = DeleteResponse(deleted=result["deleted"], failed=result["failed"] + refused)

    return JsonResponse(
        data=response,
        message=f"Deleted {len(response.deleted)} item(s), {len(response.failed)} failed",
        status_code=status.HTTP_200_OK,
    )
