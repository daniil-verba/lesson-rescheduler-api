"""Кастомные исключения приложения и их маппинг на HTTP-статусы."""

from __future__ import annotations


class AppError(Exception):
    """Базовое доменное исключение с HTTP-статусом и понятным сообщением."""

    status_code: int = 500

    def __init__(self, detail: str) -> None:
        super().__init__(detail)
        self.detail = detail


class NotFoundError(AppError):
    """Ресурс не найден (404)."""

    status_code = 404


class ConflictError(AppError):
    """Конфликт состояния или расписания (409)."""

    status_code = 409


class UnprocessableEntityError(AppError):
    """Нарушение бизнес-правила валидации (422)."""

    status_code = 422
