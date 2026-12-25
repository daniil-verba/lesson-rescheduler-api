"""Бизнес-логика сервиса: выборки, проверки и атомарный перенос уроков."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from typing import Callable, Iterable
from uuid import UUID, uuid4

from exceptions import ConflictError, NotFoundError, UnprocessableEntityError
from models import Lesson, LessonStatus, User, UserRole
from schemas import (
    LessonDetail,
    LessonFilters,
    RescheduleRequest,
    RescheduleResponse,
    ScheduleFilters,
)
from storage import InMemoryStorage

logger = logging.getLogger("lesson_rescheduler.services")

RESCHEDULE_LIMIT = 2
MIN_ADVANCE = timedelta(hours=2)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_utc(value: datetime) -> str:
    return value.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


class LessonService:
    """Сервисный слой, инкапсулирующий все бизнес-правила переноса урока."""

    def __init__(
        self,
        storage: InMemoryStorage,
        now_provider: Callable[[], datetime] | None = None,
    ) -> None:
        self.storage = storage
        self._now = now_provider or utc_now

    # ----------------------------------------------------------------- Queries

    def list_users(self) -> list[User]:
        role_order = {UserRole.MANAGER: 0, UserRole.TEACHER: 1, UserRole.STUDENT: 2}
        users = self.storage.list_users()
        users.sort(key=lambda user: (role_order[user.role], user.full_name))
        return users

    def list_lessons(self, filters: LessonFilters | None = None) -> list[Lesson]:
        with self.storage.lock:
            lessons = list(self.storage.list_lessons())

        if filters is not None:
            lessons = [
                lesson
                for lesson in lessons
                if self._matches_time_and_status(
                    lesson,
                    from_date=filters.from_date,
                    to_date=filters.to_date,
                    status=filters.status,
                )
                and (filters.teacher_id is None or lesson.teacher_id == filters.teacher_id)
                and (filters.student_id is None or lesson.student_id == filters.student_id)
            ]

        lessons.sort(key=lambda lesson: (lesson.start_time, str(lesson.id)))
        return lessons

    def get_lesson(self, lesson_id: UUID) -> Lesson:
        lesson = self.storage.get_lesson(lesson_id)
        if lesson is None:
            raise NotFoundError("Lesson not found")
        return lesson

    def get_lesson_detail(self, lesson_id: UUID) -> LessonDetail:
        """Возвращает урок и цепочку его предыдущих переносов (от старых к новым)."""

        with self.storage.lock:
            lesson = self.get_lesson(lesson_id)
            history: list[Lesson] = []
            visited: set[UUID] = {lesson.id}
            previous_id = lesson.previous_lesson_id
            while previous_id is not None and previous_id not in visited:
                visited.add(previous_id)
                previous = self.storage.get_lesson(previous_id)
                if previous is None:
                    break
                history.append(previous.model_copy(deep=True))
                previous_id = previous.previous_lesson_id
            history.reverse()
            return LessonDetail(**lesson.model_dump(), history=history)

    def get_user_schedule(
        self,
        user_id: UUID,
        filters: ScheduleFilters | None = None,
    ) -> list[Lesson]:
        with self.storage.lock:
            user = self.storage.get_user(user_id)
            if user is None:
                raise NotFoundError("User not found")
            lessons = list(self.storage.list_lessons())

        if user.role == UserRole.TEACHER:
            lessons = [lesson for lesson in lessons if lesson.teacher_id == user.id]
        elif user.role == UserRole.STUDENT:
            lessons = [lesson for lesson in lessons if lesson.student_id == user.id]
        else:
            # У менеджера нет личного расписания как участника уроков.
            lessons = []

        if filters is not None:
            lessons = [
                lesson
                for lesson in lessons
                if self._matches_time_and_status(
                    lesson,
                    from_date=filters.from_date,
                    to_date=filters.to_date,
                    status=filters.status,
                )
            ]

        lessons.sort(key=lambda lesson: (lesson.start_time, str(lesson.id)))
        return lessons

    # ------------------------------------------------------------- Reschedule

    def reschedule_lesson(self, lesson_id: UUID, request: RescheduleRequest) -> RescheduleResponse:
        """Переносит урок по правилам из ToR.

        Порядок проверок:
        1) существование урока (404);
        1.5) идемпотентность — до проверок изменяемого состояния, иначе повторный
             запрос с тем же ключом упрётся в статус RESCHEDULED (409) и никогда
             не сможет вернуть сохранённый результат;
        2) статус SCHEDULED (409);
        3) лимит переносов < 2 (422);
        4) новое время минимум через 2 часа (422);
        5) сохранение длительности;
        6) коллизия у преподавателя (409);
        7) коллизия у ученика (409);
        8) сохранение связки (lesson_id, idempotency_key) -> new_lesson_id.

        Все чтения и изменения выполняются под одной блокировкой хранилища и
        откатываются при любой ошибке после создания нового урока.
        """

        with self.storage.lock:
            old_lesson = self.storage.get_lesson(lesson_id)
            if old_lesson is None:
                raise NotFoundError("Lesson not found")

            # --- Идемпотентность: повторный запрос возвращает сохранённый результат ---
            if request.idempotency_key is not None:
                cached_snapshot = self.storage.get_idempotency_result(lesson_id, request.idempotency_key)
                if cached_snapshot is not None:
                    cached_response = RescheduleResponse.model_validate(cached_snapshot)
                    logger.info(
                        "Idempotent replay: lesson=%s key=%s -> new_lesson=%s",
                        lesson_id,
                        request.idempotency_key,
                        cached_response.new_lesson.id,
                    )
                    return cached_response

            # --- 2. Статус урока ---
            if old_lesson.status != LessonStatus.SCHEDULED:
                logger.warning(
                    "Reschedule rejected (status): lesson=%s current_status=%s",
                    lesson_id,
                    old_lesson.status.value,
                )
                raise ConflictError(
                    f"Lesson cannot be rescheduled: current status is {old_lesson.status.value}"
                )

            # --- 3. Лимит переносов ---
            if old_lesson.reschedule_count >= RESCHEDULE_LIMIT:
                logger.warning(
                    "Reschedule rejected (limit): lesson=%s reschedule_count=%s",
                    lesson_id,
                    old_lesson.reschedule_count,
                )
                raise UnprocessableEntityError(
                    f"Reschedule limit exceeded (max {RESCHEDULE_LIMIT})"
                )

            # --- 4. Новое время минимум через 2 часа ---
            now = self._now().astimezone(timezone.utc)
            new_start = request.new_start_time.astimezone(timezone.utc)
            if new_start <= now + MIN_ADVANCE:
                logger.warning(
                    "Reschedule rejected (too soon): lesson=%s new_start=%s now=%s",
                    lesson_id,
                    _format_utc(new_start),
                    _format_utc(now),
                )
                raise UnprocessableEntityError(
                    "New start time must be at least 2 hours in the future"
                )

            # --- 5. Длительность урока сохраняется ---
            duration = old_lesson.end_time - old_lesson.start_time
            new_end = new_start + duration

            # --- 6. Коллизия у преподавателя ---
            teacher_conflict = self._find_conflict(
                lessons=self.storage.list_lessons(),
                teacher_id=old_lesson.teacher_id,
                start=new_start,
                end=new_end,
                exclude_lesson_id=old_lesson.id,
            )
            if teacher_conflict is not None:
                message = (
                    f"Teacher has a conflict at {_format_utc(teacher_conflict.start_time)} "
                    f"with lesson {teacher_conflict.id}"
                )
                logger.warning(
                    "Reschedule collision (teacher): lesson=%s new_start=%s conflict_lesson=%s",
                    lesson_id,
                    _format_utc(new_start),
                    teacher_conflict.id,
                )
                raise ConflictError(message)

            # --- 7. Коллизия у ученика ---
            student_conflict = self._find_conflict(
                lessons=self.storage.list_lessons(),
                student_id=old_lesson.student_id,
                start=new_start,
                end=new_end,
                exclude_lesson_id=old_lesson.id,
            )
            if student_conflict is not None:
                message = (
                    f"Student has a conflict at {_format_utc(student_conflict.start_time)} "
                    f"with lesson {student_conflict.id}"
                )
                logger.warning(
                    "Reschedule collision (student): lesson=%s new_start=%s conflict_lesson=%s",
                    lesson_id,
                    _format_utc(new_start),
                    student_conflict.id,
                )
                raise ConflictError(message)

            # --- Атомарное создание нового урока и soft-delete старого ---
            timestamp = now
            old_backup = old_lesson.model_copy(deep=True)
            new_lesson = Lesson(
                id=uuid4(),
                student_id=old_lesson.student_id,
                teacher_id=old_lesson.teacher_id,
                subject=old_lesson.subject,
                start_time=new_start,
                end_time=new_end,
                status=LessonStatus.SCHEDULED,
                reschedule_reason=None,
                previous_lesson_id=old_lesson.id,
                reschedule_count=old_lesson.reschedule_count + 1,
                created_at=timestamp,
                updated_at=timestamp,
                lesson_type=old_lesson.lesson_type,
                level=old_lesson.level,
            )
            updated_old = old_lesson.model_copy(
                update={
                    "status": LessonStatus.RESCHEDULED,
                    "reschedule_reason": request.reason,
                    "updated_at": timestamp,
                }
            )

            response = RescheduleResponse(
                old_lesson_id=old_lesson.id,
                old_lesson_status=updated_old.status,
                new_lesson=new_lesson.model_copy(deep=True),
            )

            try:
                self.storage.save_lesson(new_lesson)
                self.storage.save_lesson(updated_old)
                if request.idempotency_key is not None:
                    self.storage.save_idempotency_result(
                        old_lesson.id,
                        request.idempotency_key,
                        response.model_dump(mode="json"),
                    )
            except Exception:
                # Полный откат: удаляем новый урок, восстанавливаем старый,
                # убираем ключ идемпотентности, если успели его записать.
                logger.exception(
                    "Reschedule failed during persistence; rolling back. lesson=%s",
                    lesson_id,
                )
                self.storage.save_lesson(old_backup)
                self.storage.delete_lesson(new_lesson.id)
                if request.idempotency_key is not None:
                    self.storage.delete_idempotency_result(old_lesson.id, request.idempotency_key)
                raise

            logger.info(
                "Lesson rescheduled: old=%s new=%s old_start=%s new_start=%s reason=%s count=%s",
                old_lesson.id,
                new_lesson.id,
                _format_utc(old_lesson.start_time),
                _format_utc(new_lesson.start_time),
                request.reason.value,
                new_lesson.reschedule_count,
            )

            return response

    # ---------------------------------------------------------------- Helpers

    @staticmethod
    def _matches_time_and_status(
        lesson: Lesson,
        *,
        from_date: datetime | None,
        to_date: datetime | None,
        status: LessonStatus | None,
    ) -> bool:
        if status is not None and lesson.status != status:
            return False
        if from_date is not None and lesson.start_time < from_date:
            return False
        if to_date is not None and lesson.start_time > to_date:
            return False
        return True

    @staticmethod
    def _find_conflict(
        *,
        lessons: Iterable[Lesson],
        start: datetime,
        end: datetime,
        exclude_lesson_id: UUID,
        teacher_id: UUID | None = None,
        student_id: UUID | None = None,
    ) -> Lesson | None:
        """Ищет пересечение с другим SCHEDULED-уроком в полуинтервале [start, end)."""

        conflicts: list[Lesson] = []
        for lesson in lessons:
            if lesson.id == exclude_lesson_id:
                continue
            if lesson.status != LessonStatus.SCHEDULED:
                continue
            if teacher_id is not None and lesson.teacher_id != teacher_id:
                continue
            if student_id is not None and lesson.student_id != student_id:
                continue
            # Пересечение интервалов: back-to-back уроки (10:00-11:00 и 11:00-12:00)
            # не считаются коллизией.
            if start < lesson.end_time and lesson.start_time < end:
                conflicts.append(lesson)
        if not conflicts:
            return None
        conflicts.sort(key=lambda lesson: (lesson.start_time, str(lesson.id)))
        return conflicts[0]
