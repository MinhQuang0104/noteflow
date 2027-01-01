# `challenge_daily_records` field ownership

Ngày ban hành: 2026-10-07  
Cập nhật: 2026-11-22 (Story 2.4 — ghi bù, undo và khoảng ngày chung)  
Finding: A-03  
Quyết định áp dụng: một record chung; completion (Story 2.2, mở rộng ở Story
2.4) và journal (Story 2.3) sở hữu các nhóm field khác nhau.

Ma trận này đối chiếu migration
[`2026_09_24_010000_create_challenge_daily_records_table.php`](../../backend/database/migrations/2026_09_24_010000_create_challenge_daily_records_table.php)
với code writer hiện có. `challenge_id` và `local_date` tạo primary key; cặp
`owner_id`/`challenge_id` được ràng buộc tới challenge của cùng owner.

## Ma trận field

| Field | Owner | Writer được phép ghi | Invariant cần giữ |
|---|---|---|---|
| `owner_id` | Invariant chung | Chỉ lúc tạo record bởi writer của resource đã xác thực owner; không được đổi trong update | Phải khớp owner của challenge; không được chuyển record giữa owner |
| `challenge_id` | Invariant chung | Chỉ lúc tạo record trong resource challenge đã xác thực; không được đổi trong update | Là một phần của khóa và phải tồn tại trong `challenges` |
| `local_date` | Invariant chung | Chỉ lúc tạo record sau khi `ChallengeDayWindow` chấp nhận ngày; không được đổi trong update | Là một phần của khóa; nằm từ ngày bắt đầu của challenge đến account-today (Story 2.5 thêm giới hạn ngày lưu trữ) |
| `is_done` | Story 2.2 + 2.4 | `MarkCompletionUseCase` qua route `PUT /api/v1/challenges/{id}/completions/{date}` (Done hoặc undo); writer journal không được ghi | Chỉ thay đổi theo completion command và phải được giữ nguyên khi journal thay đổi; undo không xóa record |
| `completion_version` | Story 2.2 + 2.4 | `MarkCompletionUseCase`; đọc bởi `GetCurrentWeekProgressQuery` và `GetChallengeWeekDaysQuery` | So khớp với `base_completion_version` khi trạng thái mong muốn khác trạng thái đã lưu; tăng đúng một lần mỗi lần đổi thật, không tăng khi hội tụ/replay/conflict; không dùng làm base version của journal |
| `journal` | Story 2.3 | `SaveJournalUseCase` qua route `PUT /api/v1/challenges/{id}/journals/{date}` | Giữ nội dung hợp lệ của journal; không được thay `is_done` hoặc `completion_version` |
| `journal_version` | Story 2.3 | `SaveJournalUseCase`; đọc bởi `GetJournalQuery` | So khớp với `base_version`; tăng đúng một lần khi journal đổi, không tăng khi replay/no-op |
| `row_version` | Invariant chung | Mỗi writer làm thay đổi record phải tăng đúng một lần; `SaveJournalUseCase` tăng khi journal đổi, `MarkCompletionUseCase` tăng khi trạng thái Done đổi trên record có sẵn | Monotonic trên toàn record; không tăng với no-op, replay hoặc rejected conflict |
| `created_at` | Invariant chung | Writer tạo record ghi một lần | Không đổi sau khi record đã tồn tại |
| `updated_at` | Invariant chung | Writer thay đổi record cập nhật cùng transaction | Phản ánh lần thay đổi thành công; không cập nhật bởi read/no-op/conflict |

## Writer hiện có và ranh giới transaction

Hai writer production ghi record này. Cả hai khóa `account_states` của owner,
kiểm tra `write_state` và `data_epoch`, kiểm tra ngày bằng
[`ChallengeDayWindow`](../../backend/app/Modules/Challenges/Domain/ChallengeDayWindow.php),
và cập nhật `account_revision` cùng ledger `mutation_commands` trong cùng
transaction để replay không tạo revision thứ hai.

- [`SaveJournalUseCase.php`](../../backend/app/Modules/Challenges/Application/UseCases/SaveJournalUseCase.php)
  kiểm tra `journal_version` bằng `base_version`, sau đó chỉ ghi `journal`,
  `journal_version`, `row_version` và `updated_at` khi nội dung thực sự đổi.
  Khi tạo record, các default của migration giữ `is_done = false`,
  `completion_version = 0` và `row_version = 1`.
- [`MarkCompletionUseCase.php`](../../backend/app/Modules/Challenges/Application/UseCases/MarkCompletionUseCase.php)
  nhận `is_done` true (Done, kể cả ghi bù) hoặc false (undo). Trạng thái mong
  muốn trùng trạng thái đã lưu thì hội tụ, không bước version. Trạng thái khác
  mà `base_completion_version` khác `completion_version` đã lưu thì báo
  `version_conflict` kèm snapshot hiện tại và không ghi gì. Còn lại chỉ ghi
  `is_done`, `completion_version`, `row_version` và `updated_at`; undo một ngày
  chưa có record thì không tạo record.

Khôi phục backup
([`ReplaceDatasetUseCase.php`](../../backend/app/Modules/Backup/Application/ReplaceDatasetUseCase.php))
thay toàn bộ record trong data epoch mới với các version bằng 1; riêng ngày chưa
có nhật ký nhận `journal_version = 0`, đúng nghĩa "chưa từng lưu nhật ký".

[`GetJournalQuery.php`](../../backend/app/Modules/Challenges/Application/UseCases/GetJournalQuery.php),
[`GetCurrentWeekProgressQuery.php`](../../backend/app/Modules/Challenges/Application/UseCases/GetCurrentWeekProgressQuery.php)
và
[`GetChallengeWeekDaysQuery.php`](../../backend/app/Modules/Challenges/Application/UseCases/GetChallengeWeekDaysQuery.php)
chỉ đọc; chúng không phải writer.

Các test kiểm tra ranh giới này: journal edit giữ `is_done`/`completion_version`
([`ChallengeJournalTest.php`](../../backend/tests/Feature/ChallengeJournalTest.php),
[`ChallengeJournalApiTest.php`](../../backend/tests/Feature/ChallengeJournalApiTest.php));
Done/undo giữ `journal`/`journal_version`, hội tụ và conflict không bước version
([`ChallengeCompletionTest.php`](../../backend/tests/Feature/ChallengeCompletionTest.php),
[`ChallengeCompletionApiTest.php`](../../backend/tests/Feature/ChallengeCompletionApiTest.php),
[`ChallengeCompletionConcurrencyTest.php`](../../backend/tests/Feature/ChallengeCompletionConcurrencyTest.php)).
