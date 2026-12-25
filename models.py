"""Pydantic-модели предметной области и перечисления сервиса переноса уроков."""

from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class UserRole(str, Enum):
    """Роль пользователя в системе."""

    MANAGER = "manager"
    TEACHER = "teacher"
    STUDENT = "student"


class LessonStatus(str, Enum):
    """Жизненный цикл урока."""

    SCHEDULED = "scheduled"
    RESCHEDULED = "rescheduled"  # урок был перенесён и указывает на новый урок
    CANCELLED = "cancelled"


class RescheduleReason(str, Enum):
    """Причина переноса урока."""

    STUDENT_REQUEST = "student_request"
    TEACHER_REQUEST = "teacher_request"
    SCHOOL_INITIATIVE = "school_initiative"
    TECHNICAL_ISSUE = "technical_issue"


def ensure_utc(value: datetime) -> datetime:
    """Проверяет, что datetime содержит часовой пояс, и приводит его к UTC."""

    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("datetime must be timezone-aware (UTC)")
    return value.astimezone(timezone.utc)


class User(BaseModel):
    """Пользователь системы: менеджер, преподаватель или ученик."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    role: UserRole
    full_name: str = Field(min_length=1)
    timezone: str = Field(min_length=1, description="IANA timezone, например Europe/Moscow")
    created_at: datetime

    @field_validator("created_at")
    @classmethod
    def _normalize_created_at(cls, value: datetime) -> datetime:
        return ensure_utc(value)


class Lesson(BaseModel):
    """Урок в расписании. Все временные метки хранятся и отдаются в UTC."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    student_id: UUID
    teacher_id: UUID
    subject: str = Field(min_length=1)
    start_time: datetime
    end_time: datetime
    status: LessonStatus = LessonStatus.SCHEDULED
    reschedule_reason: RescheduleReason | None = None
    previous_lesson_id: UUID | None = None
    reschedule_count: int = Field(default=0, ge=0)
    created_at: datetime
    updated_at: datetime

    # Необязательные презентационные поля для UI-прототипа.
    lesson_type: str | None = Field(default=None, description="Тип занятия для отображения в сетке")
    level: str | None = Field(default=None, description="Уровень / группа для отображения в карточке")

    @field_validator("start_time", "end_time", "created_at", "updated_at")
    @classmethod
    def _normalize_timestamps(cls, value: datetime) -> datetime:
        return ensure_utc(value)

    @model_validator(mode="after")
    def _validate_interval(self) -> "Lesson":
        if self.end_time <= self.start_time:
            raise ValueError("end_time must be greater than start_time")
        return self
