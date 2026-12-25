"""Точка входа FastAPI-приложения «Перенос уроков».

Запуск: ``uvicorn main:app --reload``
Swagger UI: http://127.0.0.1:8000/docs
UI-прототип: http://127.0.0.1:8000/
"""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, Query, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from exceptions import AppError
from models import Lesson, User
from schemas import (
    ErrorResponse,
    LessonDetail,
    LessonFilters,
    RescheduleRequest,
    RescheduleResponse,
    ScheduleFilters,
)
from seed import seed_demo_data
from services import LessonService
from storage import InMemoryStorage

logger = logging.getLogger("lesson_rescheduler.main")

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

router = APIRouter()


def get_service(request: Request) -> LessonService:
    """Достаёт сервис из состояния приложения (удобно подменять в тестах)."""

    return request.app.state.service


ServiceDep = Annotated[LessonService, Depends(get_service)]


@router.get("/health", tags=["service"], summary="Проверка живости сервиса")
def health() -> dict[str, str]:
    return {"status": "ok"}


@router.get(
    "/lessons",
    response_model=list[Lesson],
    tags=["lessons"],
    summary="Список уроков с фильтрацией",
)
def list_lessons(
    service: ServiceDep,
    filters: Annotated[LessonFilters, Query()],
) -> list[Lesson]:
    return service.list_lessons(filters)


@router.get(
    "/lessons/{lesson_id}",
    response_model=LessonDetail,
    tags=["lessons"],
    summary="Детали урока и история переносов",
    responses={404: {"model": ErrorResponse, "description": "Lesson not found"}},
)
def get_lesson(lesson_id: UUID, service: ServiceDep) -> LessonDetail:
    return service.get_lesson_detail(lesson_id)


@router.post(
    "/lessons/{lesson_id}/reschedule",
    response_model=RescheduleResponse,
    tags=["lessons"],
    summary="Перенести запланированный урок",
    responses={
        404: {"model": ErrorResponse, "description": "Lesson not found"},
        409: {"model": ErrorResponse, "description": "Conflict: status or schedule collision"},
        422: {"model": ErrorResponse, "description": "Validation rule failed or invalid body"},
    },
)
def reschedule_lesson(
    lesson_id: UUID,
    payload: RescheduleRequest,
    service: ServiceDep,
) -> RescheduleResponse:
    return service.reschedule_lesson(lesson_id, payload)


@router.get(
    "/users",
    response_model=list[User],
    tags=["users"],
    summary="Список пользователей (для UI и отладки)",
)
def list_users(service: ServiceDep) -> list[User]:
    return service.list_users()


@router.get(
    "/users/{user_id}/schedule",
    response_model=list[Lesson],
    tags=["users"],
    summary="Расписание преподавателя или ученика",
    responses={404: {"model": ErrorResponse, "description": "User not found"}},
)
def get_user_schedule(
    user_id: UUID,
    service: ServiceDep,
    filters: Annotated[ScheduleFilters, Query()],
) -> list[Lesson]:
    return service.get_user_schedule(user_id, filters)


def create_app(
    *,
    storage: InMemoryStorage | None = None,
    seed: bool = True,
) -> FastAPI:
    """Фабрика приложения: позволяет подставить чистое хранилище в тестах."""

    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
        )

    store = storage if storage is not None else InMemoryStorage()
    if seed and not store.list_users() and not store.list_lessons():
        seed_demo_data(store)

    application = FastAPI(
        title="Lesson Rescheduler API",
        version="1.0.0",
        description=(
            "Прототип backend-сервиса онлайн-школы для переноса запланированных уроков. "
            "In-memory хранилище с seed-данными, все временные метки в UTC (ISO 8601)."
        ),
    )
    application.state.storage = store
    application.state.service = LessonService(store)

    @application.exception_handler(AppError)
    async def app_error_handler(request: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

    application.include_router(router)

    if STATIC_DIR.is_dir():
        application.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

        @application.get("/", include_in_schema=False)
        async def index() -> FileResponse:
            return FileResponse(STATIC_DIR / "index.html")

    logger.info("Lesson Rescheduler API initialized (seed=%s)", seed)
    return application


app = create_app()
