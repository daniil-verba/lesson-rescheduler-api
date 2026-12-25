"""Потокобезопасное in-memory хранилище пользователей, уроков и ключей идемпотентности."""

from __future__ import annotations

from copy import deepcopy
from threading import RLock
from typing import Any
from uuid import UUID

from models import Lesson, User


class InMemoryStorage:
    """Простое in-memory хранилище на словарях Python.

    Все публичные методы берут reentrant-блокировку, чтобы сервис мог выполнять
    проверки и изменения состояния атомарно в рамках одного процесса.
    """

    def __init__(self) -> None:
        self.users: dict[UUID, User] = {}
        self.lessons: dict[UUID, Lesson] = {}
        # (lesson_id, idempotency_key) -> сохранённый снимок успешного ответа
        # (содержит old_lesson_id, old_lesson_status и new_lesson с его id).
        self.idempotency: dict[tuple[UUID, str], dict[str, Any]] = {}
        self.lock = RLock()

    def clear(self) -> None:
        """Полностью очищает хранилище (используется seed-инициализацией)."""

        with self.lock:
            self.users.clear()
            self.lessons.clear()
            self.idempotency.clear()

    # ------------------------------------------------------------------ Users

    def save_user(self, user: User) -> User:
        with self.lock:
            self.users[user.id] = user
            return user

    def get_user(self, user_id: UUID) -> User | None:
        with self.lock:
            return self.users.get(user_id)

    def list_users(self) -> list[User]:
        with self.lock:
            return list(self.users.values())

    # ---------------------------------------------------------------- Lessons

    def save_lesson(self, lesson: Lesson) -> Lesson:
        with self.lock:
            self.lessons[lesson.id] = lesson
            return lesson

    def get_lesson(self, lesson_id: UUID) -> Lesson | None:
        with self.lock:
            return self.lessons.get(lesson_id)

    def list_lessons(self) -> list[Lesson]:
        with self.lock:
            return list(self.lessons.values())

    def delete_lesson(self, lesson_id: UUID) -> bool:
        with self.lock:
            return self.lessons.pop(lesson_id, None) is not None

    # ------------------------------------------------------------ Idempotency

    def get_idempotency_result(self, lesson_id: UUID, idempotency_key: str) -> dict[str, Any] | None:
        with self.lock:
            result = self.idempotency.get((lesson_id, idempotency_key))
            return deepcopy(result) if result is not None else None

    def save_idempotency_result(
        self,
        lesson_id: UUID,
        idempotency_key: str,
        response_snapshot: dict[str, Any],
    ) -> None:
        with self.lock:
            self.idempotency[(lesson_id, idempotency_key)] = deepcopy(response_snapshot)

    def delete_idempotency_result(self, lesson_id: UUID, idempotency_key: str) -> None:
        with self.lock:
            self.idempotency.pop((lesson_id, idempotency_key), None)
