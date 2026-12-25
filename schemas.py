"""Pydantic-схемы запросов и ответов HTTP API."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from models import (
    Lesson,
    LessonStatus,
    RescheduleReason,
    ensure_utc,
)


class DateRangeFilters(BaseModel):
    """Общие фильтры по диапазону дат (включительно, UTC)."""

    model_config = ConfigDict(extra="forbid")

    from_date: datetime | None = Field(
        default=None,
        description="Начало диапазона (включительно), ISO 8601 с часовым поясом",
    )
    to_date: datetime | None = Field(
        default=None,
        description="Конец диапазона (включительно), ISO 8601 с часовым поясом",
    )

    @field_validator("from_date", "to_date")
    @classmethod
    def _normalize_dates(cls, value: datetime | None) -> datetime | None:
        return ensure_utc(value) if value is not None else None

    @model_validator(mode="after")
    def _validate_range(self) -> "DateRangeFilters":
        if self.from_date is not None and self.to_date is not None and self.from_date > self.to_date:
            raise ValueError("from_date must be less than or equal to to_date")
        return self


class LessonFilters(DateRangeFilters):
    """Query-параметры для GET /lessons."""

    teacher_id: UUID | None = None
    student_id: UUID | None = None
    status: LessonStatus | None = None


class ScheduleFilters(DateRangeFilters):
    """Query-параметры для GET /users/{user_id}/schedule."""

    status: LessonStatus | None = None


class RescheduleRequest(BaseModel):
    """Тело запроса POST /lessons/{lesson_id}/reschedule."""

    model_config = ConfigDict(extra="forbid")

    new_start_time: datetime = Field(description="Новое время начала урока в UTC (ISO 8601)")
    reason: RescheduleReason = Field(description="Причина переноса")
    idempotency_key: str | None = Field(
        default=None,
        min_length=1,
        max_length=128,
        description="Ключ идемпотентности. Повторный запрос с тем же ключом вернёт сохранённый результат.",
    )

    @field_validator("new_start_time")
    @classmethod
    def _normalize_new_start_time(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @field_validator("idempotency_key")
    @classmethod
    def _normalize_idempotency_key(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        if not normalized:
            raise ValueError("idempotency_key must not be blank")
        return normalized


class RescheduleResponse(BaseModel):
    """Успешный ответ на перенос урока."""

    old_lesson_id: UUID
    old_lesson_status: LessonStatus
    new_lesson: Lesson


class LessonDetail(Lesson):
    """Детали урока вместе с цепочкой предыдущих переносов."""

    history: list[Lesson] = Field(
        default_factory=list,
        description="Предыдущие уроки в цепочке переносов, от самого старого к ближайшему предыдущему.",
    )


class ErrorResponse(BaseModel):
    """Схема ошибки для документации OpenAPI."""

    detail: str
