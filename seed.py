"""Генерация вымышленных seed-данных при старте приложения."""

from __future__ import annotations

import logging
from datetime import date, datetime, time, timedelta, timezone
from typing import Any
from uuid import UUID, uuid4

from models import Lesson, LessonStatus, RescheduleReason, User, UserRole
from storage import InMemoryStorage

logger = logging.getLogger("lesson_rescheduler.seed")

DEFAULT_DURATION = timedelta(minutes=60)


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _at(base_date: date, day_offset: int, hour: int, minute: int = 0) -> datetime:
    day = base_date + timedelta(days=day_offset)
    return datetime.combine(day, time(hour=hour, minute=minute), tzinfo=timezone.utc)


def seed_demo_data(storage: InMemoryStorage, now: datetime | None = None) -> None:
    """Наполняет хранилище демонстрационными пользователями и уроками.

    Данные относительны текущего UTC-времени, поэтому после перезапуска сервиса
    уроки снова оказываются в будущем/прошлом и проверки остаются наглядными.
    """

    current = (now or utc_now()).astimezone(timezone.utc)
    base_date = current.date()
    created_users_at = current - timedelta(days=60)

    manager = User(
        id=uuid4(),
        role=UserRole.MANAGER,
        full_name="Анна Соколова",
        timezone="Europe/Moscow",
        created_at=created_users_at,
    )

    teachers = [
        User(
            id=uuid4(),
            role=UserRole.TEACHER,
            full_name="Ирина Соколова",
            timezone="Europe/Moscow",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.TEACHER,
            full_name="Пётр Кузнецов",
            timezone="Asia/Yekaterinburg",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.TEACHER,
            full_name="Мария Ветрова",
            timezone="Asia/Vladivostok",
            created_at=created_users_at,
        ),
    ]

    students = [
        User(
            id=uuid4(),
            role=UserRole.STUDENT,
            full_name="Даниил Верба",
            timezone="Europe/Moscow",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.STUDENT,
            full_name="Алиса Смирнова",
            timezone="Europe/Moscow",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.STUDENT,
            full_name="Максим Орлов",
            timezone="Asia/Yekaterinburg",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.STUDENT,
            full_name="София Лебедева",
            timezone="Europe/Moscow",
            created_at=created_users_at,
        ),
        User(
            id=uuid4(),
            role=UserRole.STUDENT,
            full_name="Тимур Волков",
            timezone="Asia/Vladivostok",
            created_at=created_users_at,
        ),
    ]

    all_users = [manager, *teachers, *students]

    def make_lesson(
        *,
        student: User,
        teacher: User,
        day_offset: int,
        hour: int,
        minute: int,
        subject: str,
        lesson_type: str,
        level: str,
        status: LessonStatus = LessonStatus.SCHEDULED,
        reason: RescheduleReason | None = None,
        previous_lesson_id: UUID | None = None,
        reschedule_count: int = 0,
        created_days_ago: int = 7,
    ) -> Lesson:
        start = _at(base_date, day_offset, hour, minute)
        end = start + DEFAULT_DURATION
        created_at = min(current - timedelta(days=created_days_ago), start - timedelta(days=2))
        updated_at = current - timedelta(hours=6) if status == LessonStatus.RESCHEDULED else created_at
        if updated_at < created_at:
            updated_at = created_at
        return Lesson(
            id=uuid4(),
            student_id=student.id,
            teacher_id=teacher.id,
            subject=subject,
            start_time=start,
            end_time=end,
            status=status,
            reschedule_reason=reason,
            previous_lesson_id=previous_lesson_id,
            reschedule_count=reschedule_count,
            created_at=created_at,
            updated_at=updated_at,
            lesson_type=lesson_type,
            level=level,
        )

    t1, t2, t3 = teachers
    s1, s2, s3, s4, s5 = students

    lessons: list[Lesson] = [
        # --- 10 запланированных уроков на ближайшие 3 дня (завтра, +2, +3) ---
        # Завтра: два урока подряд у преподавателя t1 (back-to-back, без пересечения).
        make_lesson(
            student=s1, teacher=t1, day_offset=1, hour=9, minute=0,
            subject="Информатика", lesson_type="ПРОБНЫЕ+", level="1 уровень",
        ),
        make_lesson(
            student=s2, teacher=t1, day_offset=1, hour=10, minute=0,
            subject="Информатика", lesson_type="ПРОБНЫЕ+", level="1 уровень",
        ),
        make_lesson(
            student=s3, teacher=t2, day_offset=1, hour=12, minute=30,
            subject="Математика", lesson_type="ИНДИВ.", level="ИТ 8 кл · 1 уровень",
        ),
        make_lesson(
            student=s5, teacher=t3, day_offset=1, hour=15, minute=0,
            subject="Русский язык", lesson_type="ПРОБНЫЕ", level="2 уровень",
        ),
        # Послезавтра.
        make_lesson(
            student=s1, teacher=t2, day_offset=2, hour=9, minute=0,
            subject="Информатика", lesson_type="ИНДИВ.", level="ИТ 10 кл · 1 уровень",
        ),
        make_lesson(
            student=s4, teacher=t1, day_offset=2, hour=11, minute=0,
            subject="Информатика", lesson_type="РЕШИТЬ", level="ИТ 8 кл · 2 уровень",
        ),
        make_lesson(
            student=s2, teacher=t3, day_offset=2, hour=14, minute=0,
            subject="Физика", lesson_type="ПРОБНЫЕ+", level="2 уровень",
        ),
        # Через 3 дня.
        make_lesson(
            student=s5, teacher=t2, day_offset=3, hour=10, minute=0,
            subject="Математика", lesson_type="ПРОБНЫЕ", level="1 уровень",
        ),
        make_lesson(
            student=s3, teacher=t1, day_offset=3, hour=13, minute=0,
            subject="Информатика", lesson_type="ПРОБНЫЕ+", level="2 уровень",
        ),
        # Уже перенесённый 2 раза урок: reschedule_count = 2, дальнейший перенос запрещён.
        # (id подставим ниже вместе с цепочкой previous_lesson_id.)
    ]

    # --- Урок в прошлом (scheduled, чтобы проверять валидацию нового времени) ---
    past_lesson = make_lesson(
        student=s4, teacher=t2, day_offset=-1, hour=10, minute=0,
        subject="Информатика", lesson_type="ПРОБНЫЕ", level="1 уровень",
    )

    # --- Цепочка из двух переносов, ведущая к активному уроку с reschedule_count=2 ---
    chain_a = make_lesson(
        student=s4, teacher=t3, day_offset=-2, hour=16, minute=0,
        subject="Информатика", lesson_type="ИНДИВ.", level="2 уровень",
        status=LessonStatus.RESCHEDULED,
        reason=RescheduleReason.STUDENT_REQUEST,
        reschedule_count=0,
    )
    chain_b = make_lesson(
        student=s4, teacher=t3, day_offset=-1, hour=16, minute=0,
        subject="Информатика", lesson_type="ИНДИВ.", level="2 уровень",
        status=LessonStatus.RESCHEDULED,
        reason=RescheduleReason.TEACHER_REQUEST,
        previous_lesson_id=chain_a.id,
        reschedule_count=1,
        created_days_ago=4,
    )
    chain_active = make_lesson(
        student=s4, teacher=t3, day_offset=3, hour=16, minute=0,
        subject="Информатика", lesson_type="ИНДИВ.", level="2 уровень",
        status=LessonStatus.SCHEDULED,
        previous_lesson_id=chain_b.id,
        reschedule_count=2,
        created_days_ago=2,
    )
    lessons.append(chain_active)

    all_lessons = [*lessons, past_lesson, chain_a, chain_b]

    with storage.lock:
        storage.clear()
        for user in all_users:
            storage.save_user(user)
        for lesson in all_lessons:
            storage.save_lesson(lesson)

    logger.info(
        "Seeded %s users and %s lessons (%s scheduled upcoming, %s rescheduled history)",
        len(all_users),
        len(all_lessons),
        sum(
            1
            for item in all_lessons
            if item.status == LessonStatus.SCHEDULED and item.start_time > current
        ),
        sum(1 for item in all_lessons if item.status == LessonStatus.RESCHEDULED),
    )


def seed_storage(storage: InMemoryStorage, now: datetime | None = None) -> dict[str, Any]:
    """Совместимый алиас для явного вызова seed-инициализации."""

    seed_demo_data(storage, now)
    return {
        "users": len(storage.list_users()),
        "lessons": len(storage.list_lessons()),
    }
