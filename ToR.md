# Техническое задание: Прототип сервиса переноса уроков

## 1. Контекст и цель

Разработать минимальный рабочий прототип backend-сервиса для онлайн-школы, позволяющий менеджеру переносить запланированные уроки на другое время. Прототип должен работать на вымышленных (seed) данных, без реальной БД — достаточно in-memory хранилища.

**Главная цель** — продемонстрировать качество мышления: обработку граничных случаев, продуманную архитектуру API, корректную валидацию.

## 2. Стек технологий

- **Язык**: Python 3.11+
- **Фреймворк**: FastAPI
- **Валидация**: Pydantic v2
- **Хранилище**: in-memory (словари Python), инициализируемые seed-данными при старте
- **Документация API**: автоматически генерируемая через OpenAPI (Swagger UI на `/docs`)
- **Время**: все временные метки строго в UTC (ISO 8601)
- **ID**: UUID v4

**НЕ ИСПОЛЬЗОВАТЬ**: SQLAlchemy, Alembic, Docker, внешние БД, асинхронные ORM, JWT-аутентификацию, Celery, Redis.

## 3. Структура проекта

```
lesson_rescheduler/
├── main.py              # Точка входа, инициализация FastAPI и seed-данных
├── models.py            # Pydantic-модели и enum'ы
├── storage.py           # In-memory хранилище с методами CRUD
├── services.py          # Бизнес-логика переноса урока
├── schemas.py           # Request/Response схемы для API
├── exceptions.py        # Кастомные исключения и обработчики ошибок
├── seed.py              # Генерация вымышленных данных
├── requirements.txt
└── README.md
```

## 4. Модели данных

### 4.1. User (пользователь системы)

```python
class UserRole(str, Enum):
    MANAGER = "manager"
    TEACHER = "teacher"
    STUDENT = "student"

class User:
    id: UUID
    role: UserRole
    full_name: str
    timezone: str          # IANA timezone, например "Europe/Moscow"
    created_at: datetime   # UTC
```

### 4.2. Lesson (урок)

```python
class LessonStatus(str, Enum):
    SCHEDULED = "scheduled"
    RESCHEDULED = "rescheduled"   # был перенесён (указывает на новый урок)
    CANCELLED = "cancelled"

class RescheduleReason(str, Enum):
    STUDENT_REQUEST = "student_request"
    TEACHER_REQUEST = "teacher_request"
    SCHOOL_INITIATIVE = "school_initiative"
    TECHNICAL_ISSUE = "technical_issue"

class Lesson:
    id: UUID
    student_id: UUID
    teacher_id: UUID
    subject: str                    # например "Информатика"
    start_time: datetime            # UTC
    end_time: datetime              # UTC (start_time + 60 минут по умолчанию)
    status: LessonStatus
    reschedule_reason: Optional[RescheduleReason]
    previous_lesson_id: Optional[UUID]  # ID урока, из которого этот был перенесён
    reschedule_count: int = 0       # сколько раз этот урок переносился (наследуется)
    created_at: datetime
    updated_at: datetime
```

### 4.3. Seed-данные (минимум)

- 1 менеджер
- 3 учителя (с разными часовыми поясами: МСК, Екатеринбург, Владивосток)
- 5 учеников
- 8–10 запланированных уроков на ближайшие 3 дня, включая:
  - 2 урока у одного учителя подряд (для проверки коллизий)
  - 1 урок в прошлом (для проверки валидации)
  - 1 урок, который уже был перенесён 2 раза (для проверки лимита)

## 5. API Endpoints

### 5.1. `GET /lessons` — список уроков

**Query-параметры**:
- `teacher_id: Optional[UUID]`
- `student_id: Optional[UUID]`
- `status: Optional[LessonStatus]`
- `from_date: Optional[datetime]` (UTC)
- `to_date: Optional[datetime]` (UTC)

**Ответ**: список уроков, отсортированный по `start_time`.

### 5.2. `GET /lessons/{lesson_id}` — детали урока

Возвращает полную информацию об уроке, включая историю переносов (цепочку `previous_lesson_id`).

### 5.3. `POST /lessons/{lesson_id}/reschedule` — перенос урока ⭐ (основной эндпоинт)

**Request body**:
```json
{
  "new_start_time": "2026-12-27T15:00:00Z",
  "reason": "student_request",
  "idempotency_key": "uuid-v4"
}
```

**Успешный ответ (200)**:
```json
{
  "old_lesson_id": "...",
  "old_lesson_status": "rescheduled",
  "new_lesson": { ... }
}
```

### 5.4. `GET /users/{user_id}/schedule` — расписание пользователя

Возвращает список уроков пользователя (учителя или ученика) на указанный диапазон дат.

## 6. Бизнес-правила и валидации (критически важно)

При вызове `POST /lessons/{lesson_id}/reschedule` сервис **обязан** выполнить следующие проверки в указанном порядке. При нарушении любой — вернуть соответствующий HTTP-код и понятное сообщение:

| # | Проверка | Код ошибки | Сообщение |
|---|----------|------------|-----------|
| 1 | Урок существует | 404 | "Lesson not found" |
| 2 | Статус урока `SCHEDULED` (нельзя перенести уже перенесённый или отменённый) | 409 | "Lesson cannot be rescheduled: current status is {status}" |
| 3 | `reschedule_count < 2` (лимит 2 переноса на один урок) | 422 | "Reschedule limit exceeded (max 2)" |
| 4 | `new_start_time > now() + 2 часа` (нельзя перенести "впритык") | 422 | "New start time must be at least 2 hours in the future" |
| 5 | Длительность урока сохраняется (60 минут) | — | — |
| 6 | **Нет коллизии у учителя**: в интервале `[new_start_time, new_start_time + 60min]` у этого учителя нет других уроков со статусом `SCHEDULED` | 409 | "Teacher has a conflict at {time} with lesson {id}" |
| 7 | **Нет коллизии у ученика**: аналогично для ученика | 409 | "Student has a conflict at {time} with lesson {id}" |
| 8 | **Идемпотентность**: если `idempotency_key` уже использовался для этого урока — вернуть сохранённый результат без повторной обработки | 200 | (тот же ответ, что и в первый раз) |

**Атомарность операции**:
1. Создать новый урок со статусом `SCHEDULED`, `previous_lesson_id = old_id`, `reschedule_count = old.reschedule_count + 1`.
2. Обновить старый урок: `status = RESCHEDULED`, `reschedule_reason = reason`.
3. Сохранить связку `idempotency_key → new_lesson_id` в хранилище.

Если на любом шаге после создания нового урока что-то пошло не так — откатить изменения (в in-memory хранилище это просто удаление созданной записи).

## 7. Требования к коду

- Строгая типизация (type hints везде, включая возвращаемые значения)
- Pydantic-модели для всех входных/выходных данных
- Разделение слоёв: роутер (`main.py`) → сервис (`services.py`) → хранилище (`storage.py`). Роутер не должен содержать бизнес-логики.
- Обработка ошибок через кастомные исключения и `HTTPException` с понятными сообщениями на английском
- Логирование ключевых операций через стандартный `logging` (INFO при переносе, WARNING при коллизиях)
- Код должен запускаться командой `uvicorn main:app --reload`

## 8. Требования к README.md

Обязательные разделы:
1. **Описание проекта** (1 абзац)
2. **Инструкция по запуску** (команды для venv + pip install + uvicorn)
3. **Обоснование решений**:
   - Почему in-memory хранилище
   - Почему UTC для всех временных меток
   - Почему soft-delete (статус `RESCHEDULED` вместо удаления)
   - Почему лимит в 2 переноса
   - Зачем идемпотентность
4. **Основные риски** (race conditions при конкурентном доступе, отсутствие уведомлений, отсутствие аутентификации)
5. **Что оставлено за рамками** (массовый перенос, уведомления, JWT, интеграция с Google Calendar)
6. **Примеры запросов** через `curl` (минимум 3: получение списка, перенос, перенос с ошибкой коллизии)

## 9. Что НЕ нужно делать

- ❌ Писать фронтенд (HTML/JS)
- ❌ Подключать реальную БД
- ❌ Делать аутентификацию
- ❌ Писать тесты (pytest) — но код должен быть легко тестируемым
- ❌ Реализовывать уведомления (email/push)
- ❌ Делать массовый перенос
- ❌ Использовать сложные паттерны (CQRS, Event Sourcing)

## 10. Критерии приёмки

Прототип считается выполненным, если:
1. Запускается одной командой без дополнительных настроек
2. Swagger UI на `/docs` работает и позволяет протестировать все эндпоинты
3. Seed-данные загружаются автоматически при старте
4. Все 8 валидаций из раздела 6 работают и возвращают корректные коды ошибок
5. README содержит все обязательные разделы
6. Код разделён на слои и не содержит бизнес-логики в роутерах

