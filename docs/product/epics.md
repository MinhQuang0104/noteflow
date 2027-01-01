---
stepsCompleted: [1, 2, 3, 4]
inputDocuments:
  - docs/product/project-brief.md
  - docs/product/prd.md
  - docs/ux/ux-spec.md
  - docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-SPINE.md
  - docs/architecture/architecture-noteflow-2026-09-12/ARCHITECTURE-PROPOSAL.md
  - docs/architecture/architecture-noteflow-2026-09-12/reviews/review-resolution.md
  - docs/architecture/architecture-noteflow-2026-09-12/reviews/review-vue-laravel-resolution.md
architectureRecommendationsAdopted: [D-01, D-02, D-03, D-04, D-05, D-06, D-07, D-08, D-09, D-10]
---

# NoteFlow — Phân rã Epic và Story

## Mục đích

Tài liệu tập hợp requirements MVP đã duyệt làm đầu vào phân rã Epic và Story. Product Owner đã chấp nhận các khuyến nghị Architecture D-01…D-10 làm baseline planning; tài liệu này không thay đổi PRD hay Architecture.

## Danh mục requirements

### Functional Requirements

#### Truy cập, đồng bộ và dữ liệu

- **FR-001:** Xác thực owner được cấp sẵn; không có đăng ký công khai.
- **FR-002:** Đồng bộ dữ liệu đã lưu, thay đổi và xóa giữa laptop/điện thoại trực tuyến.
- **FR-003:** Hiển thị trạng thái lưu, lỗi và đồng bộ một cách trung thực.
- **FR-004:** Hiển thị xung đột nội dung để owner chọn; không ghi đè âm thầm.
- **FR-005:** Giữ nội dung chưa lưu trong phiên khi mất mạng để thử lại, không coi là đã lưu.
- **FR-006:** Dùng múi giờ tài khoản cố định cho hôm nay, lịch sử và tuần Thứ Hai–Chủ Nhật.

#### Challenge, ghi nhận và lịch sử

- **FR-007:** Tạo challenge có tên, mô tả tùy chọn, start date hôm nay và target nguyên 1–7 ngày/tuần.
- **FR-008:** Xem danh sách/chi tiết và sửa tên, mô tả challenge.
- **FR-009:** Done tối đa một lần/challenge/ngày, không bắt buộc journal và không đếm trùng.
- **FR-010:** Tạo/sửa journal tùy chọn cho ngày challenge mà không tự Done.
- **FR-011:** Backfill từ start date đến hôm nay; challenge đã archive chỉ đến archive date.
- **FR-012:** Undo Done, giữ journal và tính lại kết quả.
- **FR-013:** Archive ngay, giữ history/record, hủy target chờ, cho sửa lịch sử hợp lệ, không reopen.

#### Tiến độ, streak và mục tiêu

- **FR-014:** Hiển thị số Done/target của tuần, vẫn ghi nhận đến tối đa bảy ngày.
- **FR-015:** Hiển thị history ngày/kết quả tuần theo target có hiệu lực vào thời điểm đó.
- **FR-016:** Áp dụng quy tắc warm-up week và mốc streak từ Thứ Hai cho mọi nhóm target.
- **FR-017:** Tính streak 1–6/7 theo các tuần liên tiếp đạt target.
- **FR-018:** Tính streak 7/7 theo các ngày Done liên tiếp, vẫn hiển thị tiến độ tuần.
- **FR-019:** Hiển thị streak hiện tại/dài nhất với đơn vị rõ ràng và streak khi archive.
- **FR-020:** Một target chờ cho Thứ Hai kế tiếp; cho sửa/hủy và hiển thị target hiện tại/chờ/ngày hiệu lực.
- **FR-021:** Đổi target trong 1–6/7 không tự reset/khôi phục streak.
- **FR-022:** Đổi giữa 1–6/7 và 7/7 bắt đầu streak hiện tại từ 0, không nối đơn vị.
- **FR-023:** Tính lại tiến độ, history, streak, record và calendar Done sau khi facts thay đổi.

#### Vở và ghi chú

- **FR-024:** Tạo/xem/đổi tên vở một cấp; mỗi note thuộc đúng một vở.
- **FR-025:** Có vở mặc định được bảo vệ cho ghi nhanh.
- **FR-026:** Chỉ xóa vở không mặc định khi rỗng.
- **FR-027:** CRUD note văn bản thuần; xóa cần xác nhận, không có thùng rác.
- **FR-028:** Chuyển note giữa vở, giữ nội dung và quan hệ thuộc một vở.
- **FR-029:** Tự lưu note và áp dụng trạng thái lưu/xung đột/gián đoạn.
- **FR-030:** Tìm title/body note đã lưu không phân biệt hoa thường/dấu, không gồm journal, và mở kết quả.

#### Lịch, Hôm nay và backup

- **FR-031:** CRUD sự kiện đơn lẻ có tên, thời điểm bắt đầu/kết thúc, mô tả tùy chọn; xóa cần xác nhận.
- **FR-032:** Sự kiện có giờ được kéo dài qua ngày, end sau start; không có all-day.
- **FR-033:** Lịch tháng và danh sách sự kiện của ngày chọn, gồm sự kiện xuyên ngày.
- **FR-034:** Icon challenge Done đúng ngày, gồm backfill, có tên qua hover/chạm.
- **FR-035:** Giới hạn icon Done; dùng +N mở phần còn lại.
- **FR-036:** Event và Done độc lập; event không tự Done challenge.
- **FR-037:** Today hiển thị challenge active, tiến độ tuần và Done một thao tác.
- **FR-038:** Today hiển thị event trong ngày theo timezone tài khoản.
- **FR-039:** Today có lối vào quick note với vở mặc định.
- **FR-040:** Export toàn bộ product facts cần phục hồi vở, note, challenge, journal, target history, event, timezone và history/record inputs.
- **FR-041:** Import backup đã kiểm tra để thay thế toàn bộ dataset sau xác nhận, không merge.
- **FR-042:** Áp dụng quy tắc chốt streak tại archive date và recalculation sau sửa lịch sử hợp lệ.
- **FR-043:** Done/undo đồng thời cùng kết quả hội tụ; stale opposite conflict giải quyết tường minh, undo giữ journal.
- **FR-044:** Validate backup trước xác nhận; reject invalid/cancelled import không đổi dữ liệu.
- **FR-045:** Restore toàn bộ hoặc giữ dataset trước đó; không suy kết thất bại chỉ vì mất mạng.
- **FR-046:** Khóa write hai thiết bị trong import, reconcile kết quả chưa rõ và refresh trước write tiếp.

### Non-Functional Requirements

- **NFR-001:** Journey chính dễ dùng trên hai thiết bị; Done từ Today là một thao tác.
- **NFR-002:** UI responsive laptop/điện thoại, hỗ trợ touch và không hover-only.
- **NFR-003:** Tính toán ngày/tuần/tiến độ/streak đúng ở các ca biên và hai thiết bị.
- **NFR-004:** Dữ liệu đã xác nhận lưu còn đúng sau reload và cross-device.
- **NFR-005:** Không hiển thị “đã lưu” khi lưu lỗi; retry trong phiên rõ ràng.
- **NFR-006:** Thiết bị hội tụ hoặc resolve conflict rõ; restore refresh trước write.
- **NFR-007:** Không ai chưa xác thực/không có quyền đọc hoặc sửa dữ liệu cá nhân.
- **NFR-008:** Export/import phục hồi nguyên tử, xử lý đúng invalid/cancel/fail/unknown outcome.
- **NFR-009:** Tìm gần một giây với khoảng 1.000 note ngắn theo điều kiện đo đã chấp nhận.
- **NFR-010:** Người dùng hiểu tiến độ, đơn vị streak, warm-up week và target chờ.

### Additional Requirements từ Architecture

- Một modular monolith Vue 3 SPA + Laravel REST JSON, cùng HTTPS origin/PostgreSQL; không microservice, SSR, Inertia, WebSocket, queue, external search hoặc offline baseline.
- Sanctum session + CSRF; chỉ owner provisioned; private response `no-store`, render text an toàn, logout dọn cache/draft.
- Baseline timezone `Asia/Ho_Chi_Minh`; server-authoritative AccountTimeContext cho mỗi use case.
- Challenge start date hôm nay, bất biến; target 1–7 và chỉ một pending target cho Thứ Hai kế tiếp.
- Persist facts; derive progress/streak/record/calendar Done từ một domain engine; PostgreSQL thực thi ownership và data invariants.
- Mutation dùng UUID idempotency, base version, data epoch, command ledger, typed conflicts; completion/journal version riêng.
- Conflict matrix đã duyệt: whole-note title/body conflict; membership/journal theo component; delete version-check.
- In-memory draft: debounce 800 ms, async navigation flush, một save in-flight/note, retry identical uncertain command, không offline queue qua reload.
- Poll revision/epoch/write state mỗi 5 giây khi visible/online; reconcile login/focus/reconnect; restore fence pause writes/drafts.
- PostgreSQL GIN search saved title/body với NFC/lowercase/unaccent; AND whole-token, không phrase/prefix/substring.
- Backup chỉ `schemaVersion: 1`; validate trước confirm, restore một transaction có fence, success tăng epoch; không backup credentials/session/draft/lock/ledger.
- OpenAPI versioned + generated frontend types + CI contract tests; production chọn provider/budget/limits và đo device/browser, search/sync acceptance.

### UX Design Requirements

- **UX-DR1:** Deep link sau auth; chỉ restore navigation/sidebar preference hợp lệ và ưu tiên direct link.
- **UX-DR2:** Navigation Today → Challenge → Notes → Calendar, account/settings ở cuối, mobile có entry rõ.
- **UX-DR3:** Notes workspace desktop bốn vùng và mobile drill-down, không mất selection/scroll/draft.
- **UX-DR4:** Quick note focus body, title trống, derived label không ghi ngược, bỏ editor mới chưa nhập.
- **UX-DR5:** Autosave/flush không chặn switching; trạng thái saved/error/conflict theo từng note.
- **UX-DR6:** Search overlay có focus, current-results-only, keyboard navigation và empty state.
- **UX-DR7:** Notebook CRUD UI đúng ràng buộc; note move/delete có confirm và cảnh báo draft.
- **UX-DR8:** Today scan-friendly với challenge, progress, Done, journal tùy chọn, event và quick note.
- **UX-DR9:** Challenge detail/history cho backfill, undo, journal, archive, warm-up, pending target và streak/record rõ đơn vị.
- **UX-DR10:** Today/challenge/calendar cập nhật nhất quán sau mutations.
- **UX-DR11:** Calendar month/day, event span, hover/focus/touch Done names và +N accessible.
- **UX-DR12:** Event form có label/validation; event không suy ra Done.
- **UX-DR13:** Settings export/import riêng; inspect, warning replace, confirm, write lock và reconcile.
- **UX-DR14:** Empty/loading/error state rõ, actionable và không lẫn với auth/sync.
- **UX-DR15:** Reflow, touch, focus, accessible labels, contrast, reduced motion, announcements; không color-only.
- **UX-DR16:** Keyboard, skip link, dialog focus/trap, focus after delete và không cản IME/editor.
- **UX-DR17:** Shortcut theo browser thực tế; ghi nhận tested alternative nếu bị chặn.
- **UX-DR18:** Không persist private draft/query content; logout clear và restore quarantine draft cũ.

### FR Coverage Map

- **EPIC-001 — Truy cập riêng tư và tiếp nối giữa các thiết bị:** FR-001, FR-002, FR-003, FR-004, FR-005, FR-006.
- **EPIC-002 — Duy trì challenge hằng ngày linh hoạt:** FR-007, FR-008, FR-009, FR-010, FR-011, FR-012, FR-013, FR-037, FR-043.
- **EPIC-003 — Hiểu tiến độ và duy trì streak:** FR-014, FR-015, FR-016, FR-017, FR-018, FR-019, FR-020, FR-021, FR-022, FR-023, FR-042.
- **EPIC-004 — Ghi nhanh, tổ chức và tìm lại kiến thức:** FR-024, FR-025, FR-026, FR-027, FR-028, FR-029, FR-030, FR-039.
- **EPIC-005 — Quản lý lịch cá nhân trong bối cảnh challenge:** FR-031, FR-032, FR-033, FR-034, FR-035, FR-036, FR-038.
- **EPIC-006 — Tự chủ sao lưu và khôi phục dữ liệu:** FR-040, FR-041, FR-044, FR-045, FR-046.

## Epic List

### EPIC-001: Truy cập riêng tư và tiếp nối giữa các thiết bị

Người dùng đăng nhập an toàn, sử dụng cùng dữ liệu cá nhân trên laptop và điện thoại, biết chính xác dữ liệu đã lưu/chưa lưu, và chủ động xử lý xung đột mà không mất dữ liệu.

**FRs covered:** FR-001–006.

**Phụ thuộc và điều kiện hoàn tất:** Story 1.1–1.3 là prerequisite trước các domain stories. Story 1.4–1.6 là các capability xuyên suốt, được hoàn tất và nghiệm thu khi resource nghiệp vụ đầu tiên cần capability tương ứng đã tồn tại; không gắn cứng các Story này vào một domain cụ thể nếu capability có thể được chứng minh qua nhiều domain. EPIC-001 chỉ được coi là hoàn tất khi có bằng chứng tích hợp trên resource nghiệp vụ thật.

### EPIC-002: Duy trì challenge hằng ngày linh hoạt

Người dùng tạo và quản lý challenge N/7, ghi Done hoặc nhật ký trong ngày, ghi bù/sửa sai hợp lệ, lưu trữ challenge khi dừng theo dõi, và thao tác Done nhanh từ Hôm nay.

**FRs covered:** FR-007–013, FR-037, FR-043.

**Ghi chú mapping:** PRD ghi EPIC-001 là Epic chính của FR-043. Delivery coverage được đặt tại EPIC-002 vì hành vi xung đột Done/bỏ Done chỉ có thể triển khai và kiểm thử độc lập cùng capability Challenge. PRD không bị thay đổi.

**Phụ thuộc:** Story 1.1–1.3. Các capability xuyên suốt của Story 1.4–1.6 được tích hợp và nghiệm thu cùng resource nghiệp vụ đầu tiên cần chúng; không yêu cầu EPIC-001 hoàn tất toàn bộ trước khi bắt đầu Epic này.

### EPIC-003: Hiểu tiến độ và duy trì streak

Người dùng nhìn đúng tiến độ tuần, lịch sử, streak và kỷ lục theo quy tắc N/7; thay đổi mục tiêu có lịch sử và việc sửa/archiving luôn tính lại kết quả nhất quán.

**FRs covered:** FR-014–023, FR-042.

**Phụ thuộc:** Story 1.1–1.3 và EPIC-002. Các capability xuyên suốt của Story 1.4–1.6 được tích hợp và nghiệm thu khi được các resource liên quan sử dụng.

### EPIC-004: Ghi nhanh, tổ chức và tìm lại kiến thức

Người dùng ghi nhanh vào vở mặc định, tự lưu note văn bản thuần, tổ chức bằng vở, chuyển/xóa an toàn và tìm lại knowledge đã lưu.

**FRs covered:** FR-024–030, FR-039.

**Phụ thuộc:** Story 1.1–1.3. Các capability xuyên suốt của Story 1.4–1.6 được tích hợp và nghiệm thu cùng resource nghiệp vụ đầu tiên cần chúng; không gắn các capability này riêng vào Epic Ghi chú.

### EPIC-005: Quản lý lịch cá nhân trong bối cảnh challenge

Người dùng quản lý sự kiện theo thời gian, xem lịch tháng/ngày và biết challenge nào đã Done trong từng ngày mà không trộn lẫn hai loại hoạt động.

**FRs covered:** FR-031–036, FR-038.

**Phụ thuộc:** Story 1.1–1.3; tận dụng projections từ EPIC-002 và EPIC-003. Các capability xuyên suốt của Story 1.4–1.6 được tích hợp và nghiệm thu khi các resource liên quan sử dụng chúng.

### EPIC-006: Tự chủ sao lưu và khôi phục dữ liệu

Người dùng xuất dữ liệu cá nhân và khôi phục toàn bộ dataset một cách có kiểm soát, nguyên tử và an toàn giữa các thiết bị.

**FRs covered:** FR-040–041, FR-044–046.

**Phụ thuộc:** EPIC-001–005 vì backup bao phủ toàn bộ facts sản phẩm.

### EPIC-007: Sửa lỗi sau audit 2026-12-23

Người dùng tin được ngày ghi nhận, trạng thái lưu và nội dung khi dùng hai thiết bị; hành vi đã duyệt được khôi phục, không thêm requirement.

**FRs covered:** không có FR mới; sửa cách thực hiện FR-001, FR-002, FR-003, FR-004, FR-005, FR-006, FR-007, FR-008, FR-009, FR-010, FR-013, FR-015, FR-017, FR-018, FR-019, FR-020, FR-024, FR-027, FR-028, FR-029, FR-030, FR-031, FR-033, FR-034, FR-037, FR-038, FR-040, FR-041, FR-043, FR-044, FR-045, FR-046.

**Phụ thuộc:** EPIC-001–006.

### EPIC-008: Giao diện mới

Người dùng có giao diện mới đã duyệt ngày 2027-01-01 ở mọi màn hình, trên laptop, điện thoại, nền sáng và nền tối; hành vi sản phẩm không đổi.

**FRs covered:** không có FR mới; đổi hình thức của FR-001–FR-046 ở phía client. Thêm duy nhất bộ lọc xem một challenge trên lịch và dải báo Hoàn tác sau Done ở Hôm nay.

**Phụ thuộc:** EPIC-001–007. Bản thiết kế tham chiếu: `docs/ux/redesign/README.md`.

## Epic 1: Truy cập riêng tư và tiếp nối giữa các thiết bị

Người dùng đăng nhập an toàn, dùng cùng dữ liệu trên laptop/điện thoại, biết dữ liệu đã lưu và chủ động xử lý xung đột.

### Story 1.1: Khởi tạo nền tảng NoteFlow từ starter được duyệt

As a chủ tài khoản, I want NoteFlow có nền tảng web nhất quán trên laptop và điện thoại, So that các capability MVP có thể được cung cấp an toàn trong cùng một ứng dụng.

**Maps to PRD:** FR-001; NFR-002, NFR-004, NFR-007. **Architecture:** AD-1, AD-5, AD-12, AD-15.

**Contract pipeline requirement:** Foundation JSON health/smoke surface phải nằm trong OpenAPI canonical contract. CI phải giữ OpenAPI validation, generated-types drift check và backend smoke tests, đồng thời chạy automated test đối chiếu Laravel runtime response với schema; Story này không tạo product endpoint.

**Acceptance Criteria:**

**Given** workspace chưa có application scaffold **When** khởi tạo nền tảng **Then** frontend dùng official create-vue Vite/TypeScript SPA và backend dùng Laravel API project trong cùng repository **And** không dùng Inertia, SSR hoặc generated public-registration flow.

**Given** scaffold đã khởi tạo **When** chạy build và smoke check **Then** Vue SPA và Laravel API khởi động được theo cấu trúc cùng origin **And** route API/Sanctum đi tới Laravel còn UI route dùng SPA history fallback.

**Given** dependency baseline được resolve **When** kiểm tra lockfiles **Then** các release line phù hợp Architecture được pin bằng lockfile **And** OpenAPI có vị trí ownership rõ cho wire contracts.

**Given** foundation JSON health/smoke response được cung cấp **When** chạy automated contract test **Then** response đó được khai báo trong OpenAPI và Laravel runtime response được kiểm tra theo schema tương ứng **And** response sai schema làm test và CI thất bại.

**Given** contract pipeline chạy trong CI **When** kiểm tra foundation **Then** OpenAPI validation, generated-types drift check và backend smoke tests vẫn chạy cùng runtime response contract test **And** Story này không tạo product endpoint.

**Given** Story 1.1 hoàn tất **When** kiểm tra persistence/domain **Then** chỉ có setup cần cho foundation **And** chưa tạo trước entity của Challenge, Notes, Calendar hoặc Backup.

### Story 1.2: Đăng nhập và bảo vệ dữ liệu owner

As a chủ tài khoản, I want đăng nhập bằng email và mật khẩu được cấp sẵn, So that chỉ tôi truy cập được dữ liệu cá nhân.

**Maps to PRD:** FR-001; NFR-007. **Covers UX:** UX-DR1, UX-DR2, UX-DR18.

**Acceptance Criteria:**

**Given** credentials hợp lệ **When** owner đăng nhập **Then** session được tạo và điều hướng tới private route hợp lệ hoặc Hôm nay **And** không có đăng ký công khai.

**Given** chưa xác thực hoặc session hết hạn **When** truy cập private page/API **Then** không trả dữ liệu cá nhân **And** yêu cầu đăng nhập.

**Given** owner logout **When** logout hoàn tất **Then** session bị vô hiệu, private cache/draft bị xóa **And** Back không làm lộ dữ liệu.

**Given** owner đã xác thực **When** dùng app shell **Then** navigation có thứ tự Hôm nay → Challenge → Ghi chú → Lịch, account/settings ở cuối **And** mobile có nút mở navigation rõ ràng.

### Story 1.3: Dùng một ngày và tuần thống nhất trên mọi thiết bị

As a chủ tài khoản, I want ứng dụng dùng timezone cố định của tài khoản, So that mọi thiết bị hiểu cùng hôm nay và tuần.

**Maps to PRD:** FR-006; NFR-003, NFR-010.

**Acceptance Criteria:**

**Given** timezone là `Asia/Ho_Chi_Minh` **When** hai thiết bị có timezone khác nhau truy cập gần ranh giới ngày/tuần **Then** chúng hiển thị cùng account date và tuần Thứ Hai–Chủ Nhật.

**Given** một request cần nhiều phép tính thời gian **When** xử lý **Then** toàn bộ dùng cùng instant và AccountTimeContext.

**Given** owner xem settings **When** timezone hiển thị **Then** giá trị là chỉ đọc.

### Story 1.4: Nhận dữ liệu mới giữa hai thiết bị

As a chủ tài khoản, I want thiết bị trực tuyến nhận biết dữ liệu đã lưu thay đổi, So that tôi tiếp tục với trạng thái mới nhất.

**Maps to PRD:** FR-002, FR-003; NFR-004, NFR-006. **Covers UX:** UX-DR14, UX-DR18.

**Dependency note:** Cần ít nhất một persisted mutation và read model để hoàn tất bằng bằng chứng tích hợp; capability polling/revision không bị gắn cứng vào một domain cụ thể.

**Acceptance Criteria:**

**Given** hai thiết bị online **When** A lưu mutation **Then** account revision tăng một lần **And** B phát hiện, refetch và hội tụ.

**Given** tab hidden/offline/session-expired **When** polling đến kỳ **Then** polling pause/stop phù hợp và không báo sync giả.

**Given** focus/reconnect **When** app resume **Then** reconcile revision/epoch trước khi cho ghi stale.

**Given** polling/refetch lỗi **When** lỗi xảy ra **Then** hiển thị sync error actionable và không thay dữ liệu bằng empty state.

### Story 1.5: Giữ bản đang nhập và thử lưu lại sau gián đoạn

As a chủ tài khoản, I want biết nội dung chưa lưu và retry trong phiên, So that mất mạng không làm tôi hiểu nhầm hoặc mất ngay phần đang nhập.

**Maps to PRD:** FR-003, FR-005; NFR-004, NFR-005. **Covers UX:** UX-DR5, UX-DR14, UX-DR18.

**Dependency note:** Cần ít nhất một editable persisted resource có draft/save lifecycle để hoàn tất bằng bằng chứng tích hợp; capability giữ draft và retry không bị gắn cứng vào một domain cụ thể.

**Acceptance Criteria:**

**Given** nội dung đang sửa **When** save chạy/thành công/lỗi **Then** UI hiển thị đúng Đang lưu/Đã lưu/Chưa lưu-Lỗi.

**Given** mất mạng lúc nhập **When** save lỗi **Then** draft còn trong memory để sửa/retry **And** không được gọi là đã lưu.

**Given** response cũ về sau client revision mới **When** xử lý ACK **Then** response cũ không đánh dấu revision mới là đã lưu.

**Given** còn draft chưa lưu **When** reload/close/logout **Then** cảnh báo mất draft khi môi trường hỗ trợ.

### Story 1.6: Giải quyết xung đột nội dung giữa hai thiết bị

As a chủ tài khoản, I want xem và chọn nội dung khi hai thiết bị sửa cùng resource, So that thay đổi không bị ghi đè âm thầm.

**Maps to PRD:** FR-004; NFR-006. **Covers UX:** UX-DR15, UX-DR16.

**Dependency note:** Cần ít nhất một resource có versioned mutation và conflict behavior để hoàn tất bằng bằng chứng tích hợp; capability conflict không bị gắn cứng vào một domain cụ thể.

**Acceptance Criteria:**

**Given** mutation dùng version cũ **When** server có thay đổi xung đột **Then** không mutate **And** trả typed conflict với identity/version/snapshot.

**Given** conflict UI **When** owner mở xử lý **Then** cả draft và saved version đọc được **And** có lựa chọn rõ.

**Given** owner chọn kết quả **When** gửi với version/epoch hiện hành **Then** chỉ kết quả chọn được lưu và thiết bị hội tụ.

**Given** conflict dialog **When** dùng keyboard/touch/screen reader **Then** focus trap, labels, scrolling và focus return hoạt động.

### Story 1.7: Chạy test cô lập cho từng worktree

As a developer chạy nhiều Story song song trong các linked worktree, I want chạy test backend và E2E từ mỗi worktree trên database test riêng, So that các Story song song không dùng chung hay ghi đè dữ liệu test và các guard an toàn của database test giữ nguyên.

**Maps to:** Additional Requirements (local runtime, test isolation); hạ tầng phát triển, không đổi hành vi sản phẩm.

**Dependency note:** Không phụ thuộc Story khác. Cơ chế đã được owner chọn: Compose test project riêng cho mỗi worktree, giữ tên database `noteflow_test`.

**Acceptance Criteria:**

**Given** một linked worktree **When** chạy `local.ps1 test`, `e2e`, `test-stop` hoặc `test-down` **Then** lệnh chạy trên test project riêng của worktree đó **And** các action dev vẫn từ chối linked worktree.

**Given** checkout canonical **When** chạy bất kỳ action nào **Then** Compose project, volume và port giữ nguyên như trước.

**Given** mọi checkout **When** test chạy **Then** test identity và các guard `noteflow_test` không bị nới lỏng **And** database dev cùng secret dev không bị đụng tới.

**Given** hai linked worktree **When** chạy test cùng lúc **Then** mỗi bên có kết quả riêng **And** dữ liệu không lẫn sang nhau.

## Epic 2: Duy trì challenge hằng ngày linh hoạt

Người dùng tạo và quản lý challenge N/7, Done nhanh, thêm journal tùy chọn, sửa lịch sử hợp lệ và kết thúc theo dõi mà không mất dữ liệu.

### Story 2.1: Tạo và quản lý thông tin challenge

As a chủ tài khoản, I want tạo và chỉnh sửa challenge N/7, So that tôi bắt đầu theo dõi mục tiêu linh hoạt.

**Maps to PRD:** FR-007, FR-008. **Covers UX:** UX-DR8, UX-DR9. **Depends on:** Story 1.1, 1.2, 1.3.

**Acceptance Criteria:**

**Given** form hợp lệ **When** tạo với tên, mô tả tùy chọn và target nguyên 1–7 **Then** challenge có start date là account-today **And** không yêu cầu ngày cố định trong tuần.

**Given** target ngoài 1–7 hoặc không nguyên **When** submit **Then** không tạo và lỗi gắn đúng field.

**Given** challenge tồn tại **When** sửa tên/mô tả **Then** lưu giá trị mới mà không đổi start date, target hoặc history.

### Story 2.2: Xem challenge và Done nhanh từ Hôm nay

As a chủ tài khoản, I want xem tiến độ và Done tại Hôm nay, So that tôi ghi nhận hằng ngày bằng một thao tác.

**Maps to PRD:** FR-009, FR-037; NFR-001, NFR-003. **Covers UX:** UX-DR8, UX-DR10. **Depends on:** Story 2.1.

**Projection ownership:** Story này sở hữu minimum current-week progress projection cần cho Hôm nay, gồm số ngày Done và target hiện hành. Projection phải được cung cấp qua shared domain/query boundary để các màn hình tái sử dụng; UI không tự tính lại tiến độ.

**Acceptance Criteria:**

**Given** challenge active **When** mở Hôm nay **Then** shared current-week projection trả số ngày Done và target hiện hành **And** UI hiển thị tên, Done/target tuần và trạng thái hôm nay mà không tự tính lại tiến độ.

**Given** hôm nay chưa Done **When** bấm Done **Then** ghi đúng ngày, không yêu cầu journal và hiển thị trạng thái save chính xác.

**Given** ngày đã Done **When** gửi Done lặp **Then** chỉ có một completion và tiến độ không tăng thêm.

**Given** request lỗi **When** server chưa xác nhận **Then** UI không báo Done đã lưu và cho retry.

### Story 2.3: Ghi và sửa journal tùy chọn

As a chủ tài khoản, I want ghi journal cho một ngày challenge, So that tôi lưu bối cảnh khi cần.

**Maps to PRD:** FR-010. **Covers UX:** UX-DR8, UX-DR9. **Depends on:** Story 2.1.

**Acceptance Criteria:**

**Given** ngày hợp lệ **When** lưu/sửa journal **Then** journal gắn đúng challenge/ngày.

**Given** ngày chưa Done **When** chỉ lưu journal **Then** trạng thái và tiến độ không đổi.

**Given** completion và journal đổi độc lập **When** lưu một component **Then** component còn lại không bị sửa hoặc conflict giả.

### Story 2.4: Ghi bù và sửa lần Done sai

As a chủ tài khoản, I want backfill hoặc undo một ngày hợp lệ, So that history phản ánh đúng thực tế.

**Maps to PRD:** FR-011, FR-012, FR-023. **Covers UX:** UX-DR9, UX-DR10. **Depends on:** Story 2.2, 2.3.

**Acceptance Criteria:**

**Given** challenge active **When** Done ngày từ start date đến account-today **Then** lưu đúng ngày và cập nhật các read view.

**Given** ngày trước start date hoặc tương lai **When** Done **Then** từ chối không đổi history.

**Given** ngày Done có journal **When** xác nhận undo **Then** chuyển chưa Done và giữ journal.

### Story 2.5: Lưu trữ challenge

As a chủ tài khoản, I want archive challenge, So that danh sách active gọn mà history được giữ.

**Maps to PRD:** FR-013. **Covers UX:** UX-DR9, UX-DR10. **Depends on:** Story 2.4.

**Acceptance Criteria:**

**Given** challenge active **When** xác nhận archive **Then** archive date là account-today và challenge rời active list ngay.

**Given** challenge archived **When** xem/sửa ngày hợp lệ **Then** giữ history/journal/target/record và cho sửa trong start–archive range.

**Given** ngày sau archive **When** ghi completion **Then** từ chối **And** không có Reopen trong MVP.

### Story 2.6: Hội tụ và giải quyết xung đột Done

As a chủ tài khoản, I want Done/undo đồng thời được xử lý an toàn, So that hai thiết bị không tạo kết quả sai.

**Maps to PRD:** FR-043, FR-023; NFR-003, NFR-006. **Covers UX:** UX-DR9, UX-DR10, UX-DR16. **Depends on:** Story 2.4. **Mapping note:** Delivery tại EPIC-002; PRD giữ EPIC-001 là Epic chính.

**Acceptance Criteria:**

**Given** hai request cùng desired Done hoặc cùng undo **When** xử lý đồng thời **Then** hội tụ cùng kết quả, không đếm trùng/không conflict và undo giữ journal.

**Given** request Done và undo đối nghịch từ stale state **When** request sau tới **Then** không mutate và yêu cầu chọn trạng thái cuối.

**Given** chưa resolve **When** render views **Then** giữ trạng thái saved gần nhất và báo conflict chưa áp dụng.

**Given** owner resolve với current version/epoch **When** lưu **Then** thiết bị hội tụ và các projection được tính lại.

## Epic 3: Hiểu tiến độ và duy trì streak

Người dùng hiểu đúng tiến độ, history, streak và record theo từng giai đoạn target.

### Story 3.1: Xem tiến độ tuần và lịch sử theo target

As a chủ tài khoản, I want xem Done/target và kết quả lịch sử, So that tôi biết mức hoàn thành theo từng tuần.

**Maps to PRD:** FR-014, FR-015; NFR-010. **Depends on:** Story 2.4.

**Projection reuse:** Story này tái sử dụng projection engine đã đặt ở Story 2.2 và mở rộng nó cho history, historical target periods và weekly evaluation; dependency sau Story 2.4 được giữ nguyên.

**Acceptance Criteria:**

**Given** challenge 3/7 có 2–7 ngày Done **When** xem tuần **Then** cùng projection engine dùng cho Hôm nay lần lượt trả 2/3 đến 7/3 **And** phần mở rộng history hiển thị đúng từng ngày.

**Given** target thay đổi theo giai đoạn **When** xem tuần cũ **Then** tuần được đánh giá bằng target có hiệu lực của tuần đó.

**Given** đang tải/lỗi/không dữ liệu **When** mở history **Then** các state phân biệt rõ và không dùng empty thay lỗi.

### Story 3.2: Áp dụng tuần khởi động

As a chủ tài khoản, I want biết khi nào streak bắt đầu tính, So that tuần bắt đầu giữa chừng không bị coi là thất bại.

**Maps to PRD:** FR-016; NFR-003, NFR-010. **Covers UX:** UX-DR9. **Depends on:** Story 3.1.

**Acceptance Criteria:**

**Given** start date giữa tuần **When** có hoặc thiếu Done trong tuần đầu **Then** facts được lưu nhưng không cộng/ngắt streak và UI nêu ngày bắt đầu tính kế tiếp.

**Given** start date Thứ Hai **When** đánh giá streak **Then** tính ngay từ ngày đó.

**Given** target 1–6/7 hoặc 7/7 **When** áp dụng warm-up **Then** cùng một mốc được dùng cho cả hai nhóm.

### Story 3.3: Tính streak theo tuần cho target 1–6/7

As a chủ tài khoản, I want xem streak tuần, So that tôi biết số tuần liên tiếp đạt target.

**Maps to PRD:** FR-017, FR-019. **Depends on:** Story 3.2.

**Acceptance Criteria:**

**Given** các tuần hoàn tất liên tiếp đạt target **When** xem challenge **Then** current/longest streak tăng đúng một lần mỗi tuần và có đơn vị “tuần”.

**Given** tuần hiện tại chưa đạt nhưng chưa kết thúc **When** xem streak **Then** streak trước đó chưa bị ngắt.

**Given** một tuần đã kết thúc không đạt **When** tính streak **Then** current streak ngắt; Done vượt target không cộng thêm tuần.

### Story 3.4: Tính streak theo ngày cho target 7/7

As a chủ tài khoản, I want xem streak ngày cho challenge 7/7, So that chuỗi liên tục phản ánh đúng từng ngày.

**Maps to PRD:** FR-018, FR-019. **Depends on:** Story 3.2.

**Acceptance Criteria:**

**Given** các ngày Done liên tiếp **When** xem challenge **Then** current/longest streak có số đúng và đơn vị “ngày”, không reset ở ranh giới tuần.

**Given** hôm nay chưa kết thúc và chưa Done **When** xem streak **Then** giữ chuỗi đến hôm qua.

**Given** bỏ lỡ trọn một ngày **When** sang ngày tiếp theo **Then** current streak ngắt nhưng weekly progress vẫn đúng.

### Story 3.5: Lên lịch thay đổi target

As a chủ tài khoản, I want thay đổi target từ tuần sau, So that history cũ và streak không bị diễn giải lại.

**Maps to PRD:** FR-013, FR-020, FR-021, FR-022. **Covers UX:** UX-DR9. **Depends on:** Story 2.5, 3.3, 3.4.

**Acceptance Criteria:**

**Given** challenge active **When** đặt target mới **Then** chỉ một pending target có hiệu lực Thứ Hai kế tiếp và UI hiển thị current/pending/effective date.

**Given** pending target tồn tại **When** sửa hoặc hủy **Then** thay thế hoặc xóa đúng pending period, không đổi target hiện hành.

**Given** pending target tồn tại **When** owner archive challenge **Then** pending target bị hủy trong cùng transaction với archive.

**Given** đổi trong 1–6/7 **When** target có hiệu lực **Then** weekly streak tiếp tục theo kết quả và history cũ giữ target cũ.

**Given** đổi giữa 1–6/7 và 7/7 **When** có hiệu lực **Then** current streak bắt đầu từ 0 theo đơn vị mới, không có warm-up mới và records theo từng đơn vị được giữ riêng.

### Story 3.6: Tính lại và chốt streak khi archive

As a chủ tài khoản, I want kết quả được tính lại sau sửa history và chốt đúng khi archive, So that streak/record luôn phản ánh facts.

**Maps to PRD:** FR-019, FR-023, FR-042; NFR-003, NFR-010. **Covers UX:** UX-DR9, UX-DR10. **Depends on:** Story 3.5.

**Acceptance Criteria:**

**Given** backfill/undo/resolve conflict **When** lưu thành công **Then** progress/history/current streak/longest record/calendar projection được derive lại từ target timeline.

**Given** archive challenge 1–6/7 giữa tuần **When** tuần đã đạt target **Then** tính một tuần; nếu chưa đạt thì “Kết thúc theo dõi” không cộng/ngắt chuỗi trước.

**Given** archive challenge 7/7 **When** archive day Done/chưa Done **Then** tính hoặc giữ chuỗi đến hôm qua theo rule và các missed day trước đó vẫn có hiệu lực.

**Given** sửa history archived trong range **When** lưu **Then** “Chuỗi khi kết thúc theo dõi” và record được tính lại, không trôi theo thời gian.

## Epic 4: Ghi nhanh, tổ chức và tìm lại kiến thức

Người dùng ghi nhanh, tự lưu, tổ chức và tìm lại note văn bản thuần.

### Story 4.1: Quản lý vở và vở mặc định

As a chủ tài khoản, I want tổ chức note trong các vở một cấp, So that knowledge có nơi lưu rõ ràng.

**Maps to PRD:** FR-024, FR-025, FR-026. **Covers UX:** UX-DR3, UX-DR7. **Depends on:** Story 1.4.

**Acceptance Criteria:**

**Given** account mới/restore hợp lệ **When** mở Notes **Then** có đúng một vở mặc định được gắn nhãn và đứng đầu.

**Given** tên hợp lệ **When** tạo/đổi tên vở **Then** vở xuất hiện đúng một cấp.

**Given** vở mặc định hoặc vở còn note **When** yêu cầu xóa **Then** từ chối với lý do/action rõ.

**Given** vở không mặc định và rỗng **When** xác nhận xóa **Then** xóa và focus chuyển hợp lệ.

### Story 4.2: Tạo quick note với title tùy chọn

As a chủ tài khoản, I want bắt đầu note ngay, So that tôi ghi ý tưởng mà không cần phân loại hoặc đặt title trước.

**Maps to PRD:** FR-027, FR-039. **Covers UX:** UX-DR4. **Depends on:** Story 4.1.

**Acceptance Criteria:**

**Given** ở Today hoặc khu vực khác **When** chọn Ghi chú mới **Then** mở editor mới trong vở mặc định và focus body.

**Given** ở một vở Notes **When** tạo note **Then** dùng vở hiện tại.

**Given** editor mới hoàn toàn chưa có text **When** rời đi **Then** không persist note rỗng.

**Given** title trống nhưng body/title có nội dung **When** save **Then** note được lưu; label là title, dòng body không rỗng đầu tiên, hoặc “Không tiêu đề” mà không ghi ngược title.

### Story 4.3: Chỉnh sửa, tự lưu và chuyển note không gián đoạn

As a chủ tài khoản, I want chuyển note trong khi autosave, So that tôi làm việc nhanh mà không mất draft.

**Maps to PRD:** FR-029; NFR-004, NFR-005. **Covers UX:** UX-DR3, UX-DR5. **Depends on:** Story 4.2.

**Acceptance Criteria:**

**Given** note thay đổi và ngừng gõ 800 ms **When** autosave chạy **Then** save đúng note với client revision/base version/epoch.

**Given** đang sửa A **When** chọn B **Then** flush A bất đồng bộ, mở B ngay và giữ state riêng của A.

**Given** ACK của A về khi B đang mở **When** xử lý **Then** không đổi editor/focus của B và chỉ latest revision A được marked saved.

**Given** resize/mobile back-forward **When** layout đổi **Then** không remount mất draft, selection hoặc scroll hợp lệ.

### Story 4.4: Chuyển và xóa note an toàn

As a chủ tài khoản, I want chuyển hoặc xóa note có kiểm soát, So that tôi tổ chức lại mà không tạo bản sao hay xóa nhầm.

**Maps to PRD:** FR-027, FR-028. **Covers UX:** UX-DR7, UX-DR16. **Depends on:** Story 4.3.

**Acceptance Criteria:**

**Given** note tồn tại **When** chuyển sang vở khác **Then** giữ identity/content, thuộc đúng một vở và các list cập nhật.

**Given** move lỗi hoặc stale **When** server từ chối **Then** note ở vở cũ, draft được giữ và UI không báo thành công.

**Given** yêu cầu delete **When** chưa xác nhận **Then** không đổi dữ liệu; sau xác nhận xóa hard-delete và không có trash.

**Given** note có draft **When** xác nhận delete **Then** cảnh báo nêu draft sẽ mất và focus trả về vị trí hợp lệ.

### Story 4.5: Giải quyết conflict note và remote delete

As a chủ tài khoản, I want kiểm soát thay đổi note đồng thời, So that draft không bị ghi đè hoặc tự tái tạo note đã xóa.

**Maps to PRD:** FR-004, FR-029; NFR-006. **Covers UX:** UX-DR5, UX-DR16. **Depends on:** Story 4.4.

**Acceptance Criteria:**

**Given** stale whole-note save **When** title/body đã đổi từ thiết bị khác **Then** giữ draft và saved snapshot để owner chọn, không auto-merge.

**Given** note bị remote delete **When** local save tới sau **Then** không recreate; giữ draft trong session với retry disabled và thông báo rõ.

**Given** owner resolve conflict **When** save lựa chọn với current version **Then** lưu đúng snapshot chọn và devices hội tụ.

### Story 4.6: Tìm và mở note đã lưu

As a chủ tài khoản, I want tìm note bằng từ khóa tiếng Việt, So that tôi nhanh chóng dùng lại knowledge.

**Maps to PRD:** FR-030; NFR-009. **Covers UX:** UX-DR6, UX-DR17. **Depends on:** Story 4.2.

**Acceptance Criteria:**

**Given** saved title/body chứa “Học tiếng Anh” **When** tìm “HOC TIENG ANH” **Then** tìm thấy bằng AND whole-token, không phân biệt dấu/hoa thường và không gồm journal/event.

**Given** nhiều query liên tiếp **When** response cũ về sau **Then** không thay current results.

**Given** chọn result **When** mở **Then** route đúng note/notebook/version; keyboard Up/Down/Enter/Escape hoạt động theo context.

**Given** khoảng 1.000 note ngắn **When** chạy fixture trên matrix đã duyệt **Then** ghi phép đo và đáp ứng mục tiêu khoảng một giây hoặc báo chưa đạt.

## Epic 5: Quản lý lịch cá nhân trong bối cảnh challenge

Người dùng quản lý event và xem challenge đã Done theo ngày mà không trộn hai loại hoạt động.

### Story 5.1: Tạo và quản lý event có giờ

As a chủ tài khoản, I want CRUD event đơn lẻ, So that tôi theo dõi lịch trình cá nhân.

**Maps to PRD:** FR-031, FR-032. **Covers UX:** UX-DR12. **Depends on:** Story 1.3, 1.4.

**Acceptance Criteria:**

**Given** tên/start/end hợp lệ **When** tạo/sửa event **Then** lưu instant UTC từ account timezone và hiển thị lại đúng local time.

**Given** end không sau start **When** submit **Then** từ chối tại field liên quan, không mutate.

**Given** event qua ngày **When** save **Then** được chấp nhận; không có all-day/recurrence/reminder.

**Given** delete **When** chưa/sau confirm **Then** giữ nguyên hoặc hard-delete tương ứng.

### Story 5.2: Xem lịch tháng và danh sách ngày

As a chủ tài khoản, I want xem month calendar và ngày đã chọn, So that tôi thấy event diễn ra khi nào.

**Maps to PRD:** FR-033. **Covers UX:** UX-DR11, UX-DR15, UX-DR16. **Depends on:** Story 5.1.

**Acceptance Criteria:**

**Given** event range half-open qua nhiều ngày **When** xem các ngày nó diễn ra **Then** event xuất hiện đúng mọi ngày giao range và không xuất hiện tại end boundary ngoài range.

**Given** chọn ngày bằng touch/keyboard **When** Enter/chạm **Then** day list hiển thị đúng event và selected/today có label phân biệt.

**Given** mobile/desktop **When** render **Then** month/day xếp dọc hoặc cạnh nhau, không mất chức năng.

### Story 5.3: Hiển thị challenge Done trên lịch

As a chủ tài khoản, I want thấy challenge đã Done ở đúng ngày, So that lịch phản ánh hoạt động thực tế.

**Maps to PRD:** FR-034, FR-035, FR-036, FR-023. **Covers UX:** UX-DR10, UX-DR11. **Depends on:** Story 3.6, 5.2.

**Acceptance Criteria:**

**Given** completion Done/backfill **When** xem ngày **Then** hiển thị icon và tên qua hover/focus/touch.

**Given** số icon vượt capacity responsive **When** render cell **Then** hiển thị đúng +N và mở full accessible list.

**Given** undo/history correction **When** lưu **Then** icon/+N cập nhật đúng.

**Given** event kết thúc hoặc challenge chưa Done **When** xem lịch **Then** không tự tạo Done/icon.

### Story 5.4: Xem event trong Hôm nay

As a chủ tài khoản, I want xem event hôm nay cùng challenge, So that tôi có một điểm bắt đầu ngày.

**Maps to PRD:** FR-038. **Covers UX:** UX-DR8, UX-DR10. **Depends on:** Story 5.1.

**Acceptance Criteria:**

**Given** event giao account-day hôm nay **When** mở Today **Then** event xuất hiện theo thứ tự thời gian, gồm event qua ngày.

**Given** event được create/edit/delete **When** mutation thành công **Then** Today và Calendar hội tụ cùng dữ liệu.

**Given** device timezone khác account timezone **When** mở Today **Then** membership vẫn theo account timezone.

## Epic 6: Tự chủ sao lưu và khôi phục dữ liệu

Người dùng xuất và khôi phục toàn bộ dataset có kiểm soát, nguyên tử và an toàn giữa thiết bị.

### Story 6.1: Xuất backup đầy đủ và nhất quán

As a chủ tài khoản, I want tải backup toàn bộ dữ liệu đã lưu, So that tôi chủ động giữ bản sao.

**Maps to PRD:** FR-040; NFR-008. **Depends on:** EPIC-001–005.

**Acceptance Criteria:**

**Given** dataset hợp lệ **When** export **Then** snapshot schemaVersion 1 chứa đúng facts FR-040 từ một REPEATABLE READ snapshot/time context.

**Given** export **When** kiểm tra manifest **Then** không chứa credentials/session/draft/lock/ledger/operation hoặc nội dung chưa ACK.

**Given** export lỗi/timeout **When** operation kết thúc chưa thành công **Then** không cung cấp file thiếu như backup hợp lệ và có status/retry rõ.

### Story 6.2: Kiểm tra backup trước xác nhận import

As a chủ tài khoản, I want xem backup hợp lệ và hậu quả trước import, So that tôi không vô tình thay dữ liệu bằng file lỗi.

**Maps to PRD:** FR-041, FR-044. **Covers UX:** UX-DR13. **Depends on:** Story 6.1.

**Acceptance Criteria:**

**Given** file đọc được, đầy đủ, hash/schema v1 hợp lệ **When** preflight **Then** hiển thị metadata/tóm tắt và cảnh báo replace-all; chưa đổi live data.

**Given** corrupt/incomplete/unsupported file **When** preflight **Then** từ chối với lý do rõ và live data không đổi.

**Given** preflight hợp lệ **When** owner cancel trước confirm **Then** live data không đổi và không bắt đầu restore.

**Given** import UI **When** dùng keyboard/screen reader/mobile **Then** action an toàn được ưu tiên, labels/focus/scroll hoạt động.

### Story 6.3: Khôi phục toàn bộ dataset nguyên tử

As a chủ tài khoản, I want restore toàn bộ hoặc giữ nguyên dữ liệu cũ, So that import không để dataset dở dang.

**Maps to PRD:** FR-041, FR-045, FR-046; NFR-006, NFR-008. **Depends on:** Story 6.2.

**Acceptance Criteria:**

**Given** preflight hợp lệ và owner confirm **When** restore được bắt đầu **Then** server tạo durable import operation và bật account write fence trước khi replacement bắt đầu **And** operation status có thể được query bằng operation ID.

**Given** import operation đang active **When** có product mutation từ bất kỳ thiết bị nào **Then** server chặn mutation bằng trạng thái lỗi typed phù hợp và không cho write đi xuyên qua fence.

**Given** restore thành công **When** transaction commit **Then** mọi module facts được replace nguyên tử, constraints giữ đúng, epoch/revision tăng, operation chuyển sang succeeded và fence được mở theo cùng quy tắc commit của AD-9.

**Given** lỗi được inject giữa restore **When** transaction fail **Then** rollback toàn bộ, dataset/epoch cũ còn nguyên, operation chuyển sang failed và fence chỉ được mở lại theo recovery/locking rule của AD-9.

**Given** thiết bị khởi tạo import mất response **When** kết nối lại **Then** kết quả operation vẫn query được bằng operation ID **And** server không yêu cầu suy đoán thành công hay thất bại từ trạng thái kết nối.

**Given** snapshot restored **When** kiểm chứng round trip **Then** notebooks/notes/challenges/daily records/targets/events/timezone và derived results khớp backup.

### Story 6.4: Khóa ghi và phục hồi sau kết quả import chưa rõ

As a chủ tài khoản, I want mọi thiết bị dừng ghi và xác minh kết quả import, So that draft cũ không ghi đè dataset phục hồi.

**Maps to PRD:** FR-046; NFR-006, NFR-008. **Covers UX:** UX-DR13, UX-DR18. **Depends on:** Story 6.3.

**Acceptance Criteria:**

**Given** account state báo `write_state` khác open **When** client quan sát operation đang active **Then** client pause draft saves và product mutations, giữ bản đang nhập trong phiên và không báo thao tác đã được lưu.

**Given** thiết bị import mất kết nối trước response **When** reconnect **Then** client hiển thị kết quả chưa rõ, query operation ID và không cho import/write lại trước reconcile.

**Given** restore succeeded **When** thiết bị khác nhận epoch mới **Then** dừng retry cũ, clear server cache, quarantine old drafts và refetch trước enable writes.

**Given** restore failed chắc chắn **When** client reconcile operation status và account state **Then** client chỉ mở lại mutation/draft save sau khi `write_state` trở về open và owner có thể retry.

## Epic 7: Sửa lỗi sau audit 2026-12-23

Người dùng tin được ngày ghi nhận, trạng thái lưu và nội dung khi dùng hai thiết bị. Epic sửa các hành vi đã duyệt ở Epic 1–6 mà audit 2026-12-23 chứng minh là sai; không thêm tính năng hay requirement mới.

### Story 7.1: Ghi Done đúng ngày và không lặp lệnh cũ

As a chủ tài khoản, I want Done được ghi đúng ngày đang hiển thị, kể cả khi trang mở qua nửa đêm hoặc thiết bị khác vừa đổi dữ liệu, So that lịch sử và streak không sai mà tôi không biết.

**Maps to PRD:** FR-006, FR-009, FR-015, FR-034, FR-037, FR-043; NFR-003, NFR-005. **Depends on:** Story 2.2, 2.4, 5.3, 6.4.

**Acceptance Criteria:**

**Given** trang Hôm nay đang mở và ngày tài khoản đổi trong khi revision không đổi **When** client đọc lại account context **Then** danh sách challenge được tải lại cho ngày mới và Done ghi vào ngày mới.

**Given** người dùng bấm Done khi trang còn dữ liệu của ngày cũ **When** kiểm tra trước khi ghi cho biết ngày đã đổi **Then** client không gửi Done nào cho ngày cũ và báo rõ đã sang ngày mới.

**Given** Done đã lưu rồi bị thiết bị khác bỏ, hoặc một thay đổi bị khóa ghi từ chối trước khi gửi **When** người dùng Done hoặc thử lại **Then** client dùng command ID mới nếu nội dung lệnh khác, và chỉ dùng lại ID cũ khi thử lại đúng lệnh chưa rõ kết quả.

**Given** lịch, lịch sử tuần, nhật ký hoặc danh sách sự kiện đã xem nhiều ngày **When** dữ liệu được tải lại khi đang xem ngày khác **Then** mỗi ngày, tuần và tháng luôn hiện đúng dữ liệu của chính nó.

**Given** thao tác đã có kết quả cuối ở server **When** danh sách mới về hoặc phản hồi của chu kỳ dữ liệu cũ đến muộn **Then** UI không giữ lỗi, cảnh báo xung đột hay nhãn đã lưu trái với trạng thái đang hiển thị.

### Story 7.2: Giữ chữ đang gõ và hiện đúng trạng thái chưa lưu

As a chủ tài khoản, I want chữ đang ghép dở được giữ trong bản nháp và thấy rõ khi nội dung chưa lưu, So that tôi không mất chữ vì tin nhầm vào nhãn đã lưu.

**Maps to PRD:** FR-003, FR-004, FR-029; NFR-005. **Depends on:** Story 1.6, 2.3, 4.3, 4.5, 6.4.

**Acceptance Criteria:**

**Given** người dùng đang ghép từ bằng bàn phím IME trong ghi chú hoặc nhật ký **When** nội dung ô nhập đổi mà từ chưa kết thúc **Then** bản nháp có đủ chữ đang thấy và không báo đã lưu cho chữ chưa được server xác nhận.

**Given** người dùng đang ghép từ trên bản nháp sạch **When** bản sửa từ thiết bị khác về trước khi từ kết thúc **Then** bản nháp giữ gốc phiên bản cũ và lần lưu cho chọn xung đột thay vì ghi đè bản từ xa.

**Given** ghi chú có thay đổi chưa gửi hoặc đang bị khóa ghi giữ lại **When** người dùng nhìn editor **Then** editor hiện Chưa lưu và lý do đang giữ nếu có.

**Given** nhật ký có thay đổi chưa lưu, kể cả sau khi rời đi rồi quay lại **When** người dùng nhìn editor nhật ký **Then** editor hiện Chưa lưu thay đổi, không dùng màu của trạng thái thành công.

### Story 7.3: Giữ gốc phiên bản khi chuyển vở

As a chủ tài khoản, I want chuyển vở không làm mất bản sửa từ thiết bị khác, So that tôi luôn được chọn khi hai thiết bị sửa cùng một ghi chú.

**Maps to PRD:** FR-004, FR-028, FR-029; NFR-006. **Depends on:** Story 4.4, 4.5, 6.4.

**Acceptance Criteria:**

**Given** thiết bị này còn thay đổi chưa lưu và thiết bị khác đã sửa cùng ghi chú **When** chuyển ghi chú sang vở khác rồi lưu **Then** client gửi gốc phiên bản cũ, hiện lựa chọn xung đột và giữ bản sửa từ thiết bị khác.

**Given** bản nháp không có thay đổi và thiết bị khác đã sửa ghi chú **When** chuyển ghi chú sang vở khác **Then** editor hiện nội dung mới nhất từ server và lần sửa tiếp theo dựa trên nội dung đó.

**Given** server đã nhận lần lưu của thiết bị này trước khi chuyển vở nhưng phản hồi chuyển vở đến trước **When** người dùng sửa tiếp và lưu **Then** lần lưu được chấp nhận, không có xung đột giả.

**Given** lần lưu bị từ chối vì xung đột nhưng phản hồi chuyển vở đến trước **When** người dùng chọn một trong hai bản **Then** lựa chọn được áp dụng đúng một lần và ghi chú ở lại vở mới.

### Story 7.4: Giữ bản nháp khi ghi chú đổi vở hoặc bị xóa từ xa

As a chủ tài khoản, I want bản nháp đi theo ghi chú khi thiết bị khác chuyển vở và chỉ báo đã xóa khi ghi chú thật sự bị xóa, So that tôi không mất chữ hoặc bị báo sai.

**Maps to PRD:** FR-002, FR-004, FR-005, FR-028, FR-029; NFR-006. **Depends on:** Story 7.3.

**Acceptance Criteria:**

**Given** ghi chú có bản nháp chưa lưu không còn trong danh sách của vở **When** danh sách mới về **Then** client không kết luận là đã xóa; lần lưu cho server quyết định, 404 mới là đã xóa và không ghi chú nào được tạo lại.

**Given** thiết bị khác đã chuyển ghi chú sang vở khác trong khi thiết bị này còn thay đổi chưa lưu hoặc xung đột **When** client biết vở mới từ danh sách, phản hồi lưu hoặc bản xung đột **Then** bản nháp giữ chữ, gốc phiên bản và trạng thái, và mở được ở vở mới.

**Given** người dùng đang gõ trong một ghi chú vừa bị chuyển vở ở thiết bị khác **When** lần lưu trả về vở mới **Then** editor vẫn mở, giữ focus và vở đang chọn đi theo ghi chú, kể cả khi vở đó chưa có trong danh sách.

**Given** một ghi chú cần xử lý không còn trong danh sách và không đang mở **When** người dùng xem thông báo lỗi hoặc danh sách ghi chú **Then** có một dòng và một nút để mở lại bản nháp đó.

**Given** form đổi tên cuốn vở đang mở và thiết bị khác vừa đổi tên vở **When** người dùng gửi form **Then** client gửi phiên bản lúc mở form và báo xung đột, không ghi đè tên mới.

### Story 7.5: Khôi phục bản nháp sau khi đăng nhập lại

As a chủ tài khoản, I want chữ chưa lưu còn dùng được sau khi phiên hết hạn và tôi đăng nhập lại, So that tôi không mất chữ chỉ vì để ứng dụng quá lâu.

**Maps to PRD:** FR-003, FR-004, FR-005, FR-029; NFR-005. **Depends on:** Story 7.4.

**Acceptance Criteria:**

**Given** ghi chú mới chưa có trên server còn chữ khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** chữ hiện dưới dạng bản chỉ đọc để sao chép hoặc bỏ, có nêu lý do hết phiên, và không tự gửi.

**Given** ghi chú có sẵn còn thay đổi chưa lưu khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại trong cùng chu kỳ dữ liệu **Then** thay đổi được lưu nếu server chưa đổi, hoặc hiện xung đột với đủ hai bản nếu server đã đổi.

**Given** một lần lưu chưa rõ kết quả hoặc đang gửi khi phiên hết hạn **When** cùng chủ tài khoản đăng nhập lại **Then** client gửi lại đúng yêu cầu cũ trước mọi lần lưu mới và phản hồi đến muộn không khóa ghi chú.

**Given** chủ tài khoản khác đăng nhập, hoặc chu kỳ dữ liệu đã đổi **When** bản nháp của phiên trước còn trong bộ nhớ **Then** chủ khác không thấy gì, chu kỳ khác chỉ cho đọc và sao chép, và không yêu cầu nào được gửi.

### Story 7.6: Lưu lại bản nháp bị từ chối

As a chủ tài khoản, I want lần lưu bị từ chối được gửi lại khi có thể, và có cách xử lý khi cuốn vở không còn, So that ghi chú không nằm mãi ở trạng thái lỗi.

**Maps to PRD:** FR-002, FR-003, FR-005, FR-029, FR-045; NFR-005. **Depends on:** Story 7.5.

**Acceptance Criteria:**

**Given** lần lưu bị từ chối vì ứng dụng đang ẩn hoặc vì một lần đồng bộ hỏng **When** ứng dụng đồng bộ lại được **Then** thay đổi được gửi đúng một lần mà người dùng không phải gõ thêm.

**Given** ghi chú đang hiện lỗi lưu có thể thử lại **When** người dùng bấm Thử lại **Then** client gửi lại đúng yêu cầu chưa rõ kết quả, hoặc lưu nội dung mới nhất nếu chưa có yêu cầu nào.

**Given** ghi chú mới thuộc một cuốn vở đã bị xóa **When** server từ chối tạo **Then** client báo bằng tiếng Việt, không tự gửi lại, và cho lưu vào vở mặc định khi người dùng bấm nút.

**Given** lần lưu bị khóa ghi từ chối rồi việc khôi phục thất bại nhanh **When** client đọc thấy tài khoản đã mở ghi trong cùng chu kỳ dữ liệu **Then** yêu cầu cũ được gửi lại đúng một lần.

**Given** một lần lưu mất phản hồi, hoặc phản hồi về trong lúc phiên đang được kiểm tra **When** người dùng xóa hoặc sửa tiếp ghi chú **Then** client dùng phiên bản server đã xác nhận, không báo sai là đã thay đổi ở nơi khác và không khóa ghi chú.

### Story 7.7: Đồng bộ đúng ngay khi mở ứng dụng

As a chủ tài khoản, I want ứng dụng đồng bộ đúng ngay từ lần đầu sau khi mở hoặc đăng nhập và không bị kẹt khi mạng treo, So that tôi không xem dữ liệu cũ hoặc bị chặn lưu mà không rõ lý do.

**Maps to PRD:** FR-003, FR-005, FR-029; NFR-005, NFR-006. **Depends on:** Story 7.6.

**Acceptance Criteria:**

**Given** trạng thái ẩn hoặc mất mạng đổi khi bộ đồng bộ đang dừng **When** bộ đồng bộ khởi động lại **Then** client dùng trạng thái hiện tại của trình duyệt và đồng bộ ngay nếu đang hiện và có mạng.

**Given** dữ liệu đổi ở thiết bị khác giữa lúc tải ngữ cảnh tài khoản và lần đối chiếu đầu tiên **When** lần đối chiếu đầu tiên chạy **Then** client tải lại dữ liệu bị ảnh hưởng, và xử lý chu kỳ dữ liệu mới đúng một lần.

**Given** một thao tác khác được xác nhận trong lúc kiểm tra trước khi ghi đang tải lại dữ liệu **When** kiểm tra kết thúc **Then** client đối chiếu lại một lần rồi cho ghi, không từ chối nhầm.

**Given** yêu cầu đọc tài khoản bị treo **When** quá 15 giây **Then** client báo lỗi đồng bộ, cho thử lại và không giữ mọi lần lưu chờ mãi.

**Given** đăng xuất thất bại vì mất phản hồi **When** người dùng vẫn ở trong ứng dụng **Then** client tiếp tục đồng bộ và phát hiện phiên đã kết thúc.

### Story 7.8: Thấy thay đổi của thiết bị khác mà không tải lại trang

As a chủ tài khoản, I want ghi chú, cuốn vở, sự kiện và challenge đã lưu trữ tự cập nhật khi thiết bị khác thay đổi, So that hai thiết bị luôn hiện cùng dữ liệu và tôi không gõ nhầm chỗ.

**Maps to PRD:** FR-002, FR-003, FR-004, FR-029, FR-033, FR-038; NFR-005, NFR-006. **Depends on:** Story 7.7.

**Acceptance Criteria:**

**Given** hai thiết bị cùng mở ứng dụng **When** một thiết bị thay đổi ghi chú, cuốn vở, sự kiện hoặc lưu trữ challenge **Then** thiết bị kia hiện dữ liệu mới sau lần đồng bộ kế tiếp mà không cần tải lại trang.

**Given** dữ liệu tài khoản không đổi **When** client đồng bộ định kỳ **Then** client không tải lại lịch, sự kiện hay ghi chú.

**Given** việc tải lại ghi chú, cuốn vở hoặc sự kiện thất bại **When** lần đồng bộ sau thành công **Then** client tải lại phần còn thiếu, và lỗi đó không chặn thao tác ghi.

**Given** một thao tác của thiết bị này được xác nhận và server đã có thêm thay đổi của thiết bị khác **When** client nhận xác nhận **Then** client tải lại dữ liệu của cả hai thay đổi.

**Given** ghi chú đang mở không có thay đổi chưa lưu và vừa bị thiết bị khác xóa hoặc chuyển vở **When** danh sách mới về **Then** client báo ghi chú không còn ở đây và không tự mở ghi chú khác, nên chữ gõ tiếp không vào ghi chú khác.

**Given** một danh sách ghi chú đang tải khi người dùng tạo, chuyển hoặc xóa ghi chú **When** phản hồi cũ về sau **Then** danh sách và số ghi chú của vở vẫn đúng với thao tác vừa xong.

### Story 7.9: Hủy và Back không làm sai ý người dùng

As a chủ tài khoản, I want nút Hủy, phím Esc và nút Back dừng đúng thao tác đang chờ, So that không có gì được lưu trữ, tạo hoặc sửa sau khi tôi đã hủy.

**Maps to PRD:** FR-004, FR-007, FR-008, FR-013, FR-020, FR-027, FR-043; NFR-005. **Depends on:** Story 7.8.

**Acceptance Criteria:**

**Given** người dùng đã xác nhận lưu trữ, tạo hoặc đổi challenge và client còn đang kiểm tra trước khi ghi **When** người dùng bấm Hủy hoặc rời màn hình **Then** client không gửi yêu cầu ghi nào.

**Given** yêu cầu ghi đã được gửi **When** người dùng cố đóng dialog **Then** dialog ở lại cho đến khi có kết quả, và kết quả luôn thuộc đúng thao tác đã mở nó.

**Given** một dialog đang mở trên điện thoại **When** người dùng bấm Back của hệ thống một hoặc nhiều lần **Then** trạng thái dialog và màn hình luôn khớp, và dialog mở lại được.

**Given** challenge đã bị thiết bị khác thay đổi sau khi dialog lưu trữ mở **When** người dùng xác nhận lưu trữ **Then** client báo xung đột và không lưu trữ bằng phiên bản mới hơn.

**Given** form sửa challenge đang có thay đổi **When** người dùng chuyển sang challenge khác bằng Back hoặc đường dẫn **Then** nội dung đang sửa không bao giờ được lưu vào challenge khác.

**Given** yêu cầu lưu trữ mất phản hồi **When** người dùng thử lại **Then** client gửi lại đúng yêu cầu cũ và báo thành công nếu server đã thực hiện.

### Story 7.10: Nhập và xuất bản sao lưu báo đúng kết quả

As a chủ tài khoản, I want màn hình sao lưu luôn nói đúng về đúng tệp tôi vừa chọn, So that tôi không khôi phục nhầm hoặc giữ một bản sao không dùng được.

**Maps to PRD:** FR-040, FR-041, FR-044, FR-045, FR-046; NFR-005, NFR-008. **Depends on:** Story 7.9.

**Acceptance Criteria:**

**Given** một lần khôi phục đã có kết quả và người dùng rời màn hình **When** người dùng quay lại và chọn tệp khác **Then** dialog hiện thông tin và cảnh báo của tệp mới, không phải kết quả cũ.

**Given** một lần khôi phục đang chạy hoặc chưa rõ kết quả **When** người dùng mở lại màn hình **Then** client hiện trạng thái đó và không cho chọn tệp khác.

**Given** tệp đang tải lên quá thời gian chờ **When** client ngừng chờ **Then** yêu cầu tải lên bị hủy thật, để server không nhận nó sau khi client đã báo không thay đổi.

**Given** bản sao vừa xuất lớn hơn giới hạn nhập 5 MB **When** tệp được lưu **Then** client vẫn giao tệp và cảnh báo rõ rằng NoteFlow hiện không nhập lại được tệp này.

**Given** tệp sao lưu có múi giờ của nó **When** dialog xác nhận hiện thông tin **Then** múi giờ hiện ra là của tệp.

### Story 7.11: Bản nháp nhật ký và form đang mở an toàn sau khôi phục

As a chủ tài khoản, I want nhật ký chưa lưu và form đang mở không ghi đè dữ liệu vừa khôi phục, và luôn đọc hoặc bỏ được, So that tôi không mất dữ liệu khôi phục và không bị kẹt bản nháp.

**Maps to PRD:** FR-004, FR-005, FR-010, FR-031, FR-041, FR-046; NFR-005, NFR-006. **Depends on:** Story 7.10.

**Acceptance Criteria:**

**Given** thiết bị giữ nháp nhật ký của dữ liệu trước khôi phục, kể cả khi phải đăng nhập lại **When** người dùng mở lại ngày đó **Then** client hiện nhật ký đã khôi phục, và nháp cũ chỉ đọc, sao chép hoặc bỏ được.

**Given** nháp nhật ký bị cách ly thuộc challenge không còn trong dữ liệu **When** người dùng mở trang Challenge **Then** client liệt kê nháp đó để đọc, sao chép hoặc bỏ.

**Given** form tạo, sửa hoặc xóa sự kiện hay cuốn vở đang mở khi dữ liệu được khôi phục **When** người dùng gửi form **Then** client không gửi yêu cầu và báo dữ liệu đã được khôi phục.

**Given** màn hình đang mở một challenge hoặc cuốn vở không còn trong dữ liệu khôi phục **When** client tải lại **Then** client rời mục đó và cho ghi lại ngay, không kẹt ở lỗi đồng bộ.

**Given** nháp nhật ký có nội dung giống bản đã lưu **When** client kiểm tra nháp chưa lưu **Then** nháp đó không bị tính là chưa lưu và không chặn khôi phục.

**Given** người dùng đã chọn một phía của xung đột nhật ký nhưng server từ chối vì khóa ghi hoặc chưa rõ kết quả **When** người dùng mở lại dialog **Then** client cho chọn lại sau khi bị khóa ghi, hoặc nói rõ vì sao chưa chọn được phía khác.

### Story 7.12: Trạng thái trống, focus và màn hình nhỏ

As a chủ tài khoản, I want ứng dụng chỉ nói trống khi thật sự trống, giữ focus đúng chỗ và dùng được trên điện thoại, So that tôi không hiểu nhầm dữ liệu và luôn bấm được nút cần dùng.

**Maps to PRD:** FR-003, FR-024, FR-028, FR-031, FR-033, FR-037, FR-038; NFR-001, NFR-002, NFR-005. **Depends on:** Story 7.11.

**Acceptance Criteria:**

**Given** dữ liệu của một ngày, tháng, cuốn vở hoặc challenge chưa tải xong, tải lỗi hoặc đang mất mạng **When** người dùng mở màn hình đó **Then** client nói đúng trạng thái, cho thử lại khi được, và không nói là trống.

**Given** dữ liệu đã hiện và một lần tải lại thất bại **When** client báo lỗi **Then** dữ liệu cũ vẫn còn trên màn hình cùng thông báo.

**Given** editor ghi chú mở ra mà người dùng không tạo ghi chú mới **When** editor hiện **Then** focus ở lại chỗ cũ và chữ gõ tiếp không vào ghi chú đó.

**Given** điện thoại có nhiều cuốn vở hoặc màn hình thấp **When** người dùng mở dialog chuyển ghi chú hoặc form sự kiện **Then** mọi phần và nút của dialog đều cuộn tới được.

**Given** điện thoại đang ở trang Challenge **When** người dùng chọn một challenge hoặc bấm tạo mới **Then** màn hình cuộn tới phần chi tiết và focus vào tiêu đề của nó.

**Given** trang Hôm nay chưa có challenge nào **When** người dùng xem danh sách **Then** có nút Tạo challenge mở đúng form tạo.

### Story 7.13: Đăng nhập lại đúng chỗ và báo đúng lý do

As a chủ tài khoản, I want đăng nhập lại được ở mọi tab, quay về đúng màn hình và biết lý do khi không vào được, So that tôi không mất bản nháp và không tưởng mình quên mật khẩu.

**Maps to PRD:** FR-001, FR-003, FR-005; NFR-001, NFR-005, NFR-007. **Depends on:** Story 7.11.

**Acceptance Criteria:**

**Given** phiên hết hạn ở hai tab và người dùng đã đăng nhập lại ở một tab **When** người dùng đăng nhập ở tab kia **Then** đăng nhập thành công mà không cần tải lại trang, và bản nháp trong tab còn nguyên.

**Given** đăng nhập bị giới hạn số lần, hoặc server lỗi **When** client nhận phản hồi **Then** client nói phải chờ hoặc server đang lỗi, và chỉ báo sai email hoặc mật khẩu khi server từ chối thông tin đăng nhập.

**Given** người dùng đang ở một ghi chú, ngày hoặc challenge khi phiên hết hạn hoặc khi mở liên kết **When** đăng nhập xong **Then** client mở đúng màn hình đó; địa chỉ ngoài ứng dụng bị bỏ qua và về Hôm nay.

**Given** phiên đã hết hạn và còn bản nháp chưa lưu **When** màn hình hết phiên hiện **Then** màn hình nói còn thay đổi chưa lưu mà không lộ tên hay nội dung, và trình duyệt hỏi trước khi tải lại hoặc đóng trang.

**Given** lưu nhật ký hoặc ghi chú bị từ chối tạm thời vì token hết hạn hoặc quá nhiều yêu cầu **When** người dùng bấm lưu lại **Then** client gửi lại và không yêu cầu sửa nội dung.

### Story 7.14: Tìm thấy từ đứng cạnh dấu câu

As a chủ tài khoản, I want tìm được từ dính với dấu gạch chéo, dấu chấm, email hoặc địa chỉ web, So that tôi không tưởng ghi chú đã mất.

**Maps to PRD:** FR-030; NFR-009. **Depends on:** Story 4.6, 7.7.

**Acceptance Criteria:**

**Given** ghi chú có “Hiệp ước Anh/Pháp”, “Đã xong.Tiếp theo” hoặc “họp 24/12” **When** người dùng tìm “pháp”, “tiếp” hoặc “24” **Then** ghi chú đó có trong kết quả.

**Given** ghi chú có email hoặc địa chỉ web **When** người dùng tìm một phần của nó hoặc toàn bộ **Then** ghi chú đó có trong kết quả.

**Given** những lượt tìm đang đúng, gồm chữ hoa, dấu tiếng Việt và nhiều từ **When** người dùng tìm lại **Then** kết quả và thứ tự ưu tiên tiêu đề vẫn như trước, và một phần của từ vẫn không khớp.

**Given** từ khóa chỉ gồm dấu câu **When** người dùng tìm **Then** client nhận danh sách trống, không phải lỗi.

**Given** dữ liệu có 5.000 ghi chú **When** người dùng tìm **Then** kết quả vẫn dùng index và nằm trong giới hạn thời gian đang được test.

### Story 7.15: Từ chối đúng dữ liệu đầu vào sai

As a chủ tài khoản, I want server từ chối dữ liệu sai bằng lý do rõ ràng và không ghi nội dung riêng tư vào log, So that tôi không gặp lỗi khó hiểu và nội dung của tôi không lộ ra.

**Maps to PRD:** FR-007, FR-008, FR-031, FR-033, FR-044, FR-045; NFR-003, NFR-005, NFR-007. **Depends on:** Story 7.10, 7.12.

**Acceptance Criteria:**

**Given** yêu cầu có ngày năm 0000, mã challenge viết hoa, tên tham số không phải UTF-8 hoặc mã có ký tự xuống dòng **When** server nhận yêu cầu **Then** server trả lỗi 4xx đúng contract, hoặc xử lý đúng mã viết hoa, và không trả lỗi 500.

**Given** người dùng nhập sự kiện có năm trước 1900 **When** người dùng lưu **Then** sự kiện bị từ chối và lỗi hiện ở ô ngày giờ tương ứng.

**Given** người dùng nhập mô tả challenge dài hơn 5.000 ký tự **When** người dùng lưu **Then** yêu cầu bị từ chối và lỗi hiện ở ô mô tả.

**Given** bản sao lưu có múi giờ tài khoản không hỗ trợ, sự kiện có hai mốc trùng nhau khi làm tròn đến giây, hoặc ghi nhận sau ngày xuất **When** người dùng kiểm tra tệp **Then** tệp bị từ chối trước khi xác nhận với lý do rõ.

**Given** một câu lệnh cơ sở dữ liệu thất bại khi lưu nội dung **When** server ghi log **Then** log có mã lỗi và đường dẫn, không có tiêu đề, nội dung ghi chú, nhật ký hay sự kiện.

**Given** dữ liệu được khôi phục trong lúc danh sách challenge đang được đọc **When** server trả lời **Then** danh sách là một trạng thái nhất quán, không lỗi 500.

### Story 7.16: Câu báo rõ ràng khi thao tác hỏng hoặc chưa rõ kết quả

As a chủ tài khoản, I want mọi lỗi được báo bằng tiếng Việt và kết quả chưa rõ được nói là chưa rõ, So that tôi biết phải làm gì và không tạo trùng dữ liệu.

**Maps to PRD:** FR-003, FR-004, FR-005, FR-013, FR-019, FR-020, FR-024, FR-027, FR-031; NFR-001, NFR-005. **Depends on:** Story 7.15.

**Acceptance Criteria:**

**Given** một thao tác ghi thất bại vì mạng, phiên, giới hạn hoặc lỗi server **When** client báo lỗi **Then** câu báo bằng tiếng Việt nói lý do và việc cần làm, không hiện câu tiếng Anh hay mã kỹ thuật.

**Given** yêu cầu xóa sự kiện hoặc ghi chú mất phản hồi **When** client báo kết quả **Then** client nói chưa xác định được kết quả, và lần thử lại gửi đúng yêu cầu cũ.

**Given** yêu cầu tạo sự kiện hoặc cuốn vở mất phản hồi **When** người dùng gửi lại, có hoặc không sửa nội dung **Then** chỉ có một sự kiện hoặc cuốn vở được tạo.

**Given** lựa chọn xung đột ghi chú bị từ chối vì quá dài hoặc chưa rõ kết quả **When** dialog hiện lỗi **Then** dialog nói đúng lý do và ở lại cho người dùng đọc.

**Given** mục tiêu chờ đã có hiệu lực trước khi người dùng bấm hủy **When** server xác nhận **Then** client hiện mục tiêu mới và nói mục tiêu đã có hiệu lực.

**Given** challenge được lưu trữ trước khi streak bắt đầu tính **When** người dùng xem chi tiết **Then** không có dòng nói streak bắt đầu vào một ngày sau ngày lưu trữ.

### Story 7.17: Danh sách ghi chú và giao diện dễ tiếp cận

As a chủ tài khoản, I want danh sách ghi chú nhớ đúng chỗ, dùng được bằng bàn phím, và ứng dụng đọc được bằng trình đọc màn hình, So that tôi dùng NoteFlow thoải mái trên mọi thiết bị.

**Maps to PRD:** FR-003, FR-024, FR-027, FR-029, FR-033; NFR-001, NFR-002. **Depends on:** Story 7.16.

**Acceptance Criteria:**

**Given** người dùng đã mở một ghi chú trong một cuốn vở **When** người dùng sang vở khác rồi quay lại **Then** ghi chú đó mở lại nếu còn.

**Given** liên kết hoặc Back trỏ tới ghi chú không còn **When** màn hình Ghi chú mở **Then** client báo không tìm thấy ghi chú, không lặng lẽ mở ghi chú khác.

**Given** focus đang ở một hàng ghi chú **When** người dùng bấm mũi tên lên hoặc xuống, hoặc ghi chú vừa lưu đổi chỗ trong danh sách **Then** focus đi đúng hàng và không rơi khỏi danh sách.

**Given** danh sách cuốn vở tải lỗi **When** người dùng tạo cuốn vở mới **Then** các cuốn vở khác không bị ẩn.

**Given** người dùng dùng trình đọc màn hình **When** ứng dụng đồng bộ định kỳ, có lỗi ở form hoặc chuyển khu vực **Then** chỉ thay đổi cần biết được đọc, lỗi gắn với ô nhập, và mục đang mở được đánh dấu.

**Given** người dùng xem trên điện thoại hoặc có thị lực kém **When** người dùng đọc và bấm **Then** chữ đạt độ tương phản 4,5:1 và nút đủ lớn để bấm.

### Story 7.18: Dọn code thừa và sửa tài liệu lệch

As a chủ tài khoản, I want code không còn phần thừa và tài liệu mô tả đúng hệ thống đang chạy, So that các thay đổi sau dựa trên thông tin đúng.

**Maps to PRD:** FR-017, FR-018, FR-019; NFR-003. **Depends on:** Story 7.17.

**Acceptance Criteria:**

**Given** quy tắc streak thay đổi về sau **When** test streak chạy **Then** test kiểm tra đúng hàm mà ứng dụng dùng, và kết quả streak hiện tại không đổi.

**Given** trang Hôm nay được mở nhiều lần **When** chu kỳ dữ liệu đổi **Then** chỉ một lần dọn trạng thái chạy cho trang đang mở.

**Given** màn hình và hàm không còn đường dẫn nào dùng **When** ứng dụng được build **Then** chúng không còn trong mã nguồn và mọi đường dẫn đang có vẫn mở được.

**Given** một người đọc tài liệu UX hoặc kiến trúc **When** người đó so với ứng dụng **Then** tài liệu nói rõ phím tắt nào có, và mô tả đúng module, truy cập dữ liệu và cách tải tệp sao lưu.

### Story 7.19: Nhớ yêu cầu chưa rõ kết quả ở mọi màn hình

As a chủ tài khoản, I want ứng dụng nhớ mọi yêu cầu ghi chưa rõ kết quả dù tôi đóng hộp thoại, đổi màn hình hay sửa nội dung, So that tôi không tạo trùng dữ liệu và không bị báo sai là chưa lưu.

**Maps to PRD:** FR-003, FR-009, FR-020, FR-024, FR-031; NFR-005, NFR-006. **Depends on:** Story 7.16.

**Acceptance Criteria:**

**Given** yêu cầu xóa, sửa, đổi mục tiêu, lưu trữ, Done hoặc đổi tên cho một mục mất phản hồi **When** người dùng đóng hộp thoại hoặc sang màn hình khác rồi quay lại làm tiếp việc đó **Then** client vẫn nói chưa xác định được kết quả, và lần thử lại gửi đúng yêu cầu cũ.

**Given** yêu cầu trước cho một mục chưa rõ kết quả **When** người dùng gửi nội dung khác cho cùng việc đó **Then** client gửi lại yêu cầu cũ để biết kết quả rồi mới gửi nội dung mới, và không báo xung đột do chính thay đổi trước của người dùng.

**Given** yêu cầu tạo challenge hoặc sự kiện mất phản hồi **When** người dùng gửi lại từ form đang mở, có hoặc không sửa nội dung, kể cả sau một lần bị từ chối **Then** chỉ có một challenge hoặc sự kiện được tạo và nó mang tên, thời gian và mô tả vừa sửa; nếu mục tiêu của challenge đã được sửa, client nói challenge được tạo với mục tiêu nào và cách đổi mục tiêu.

**Given** form tạo đã bị hủy sau khi mất phản hồi **When** người dùng mở form mới **Then** gửi đúng nội dung cũ không tạo thêm mục nào, còn gửi nội dung khác tạo một mục mới.

**Given** Done hoặc bỏ Done của một ngày mất phản hồi ở Hôm nay hoặc ở lịch sử tuần **When** người dùng bấm lại ở một trong hai nơi, hoặc lần thử lại bị từ chối vì quá nhiều yêu cầu **Then** ngày đó vẫn được báo là chưa rõ kết quả cho tới khi server trả lời yêu cầu cũ, và chỉ được ghi một lần.

**Given** dữ liệu được khôi phục từ bản sao lưu, hoặc người dùng đăng xuất **When** người dùng ghi tiếp **Then** yêu cầu cũ không được gửi vào dữ liệu mới, và sau khi đăng xuất nội dung của nó không còn trong ứng dụng.

## Epic 8: Giao diện mới

Ứng dụng có một giao diện thống nhất, mỗi challenge có màu riêng và chuỗi ngày nhìn thấy được, trên laptop, điện thoại, nền sáng và nền tối. Epic đổi hình thức và bố cục theo `docs/ux/redesign/README.md`; quy tắc sản phẩm, API và dữ liệu không đổi.

### Story 8.1: Màu, chữ và khung điều hướng mới

As a chủ tài khoản, I want một khung ứng dụng mới với thanh điều hướng gọn và chữ dễ đọc, So that tôi chuyển giữa các khu vực nhanh và thấy ứng dụng liền mạch trên laptop và điện thoại.

**Maps to PRD:** FR-001; NFR-001, NFR-002. **Depends on:** Story 7.19.

**Acceptance Criteria:**

**Given** người dùng đã đăng nhập trên laptop **When** mở bất kỳ khu vực nào **Then** thanh bên trái có Hôm nay, Challenge, Ghi chú, Lịch và Cài đặt, mục đang mở được đánh dấu bằng hình và cho trình đọc màn hình.

**Given** màn hình rộng từ 760 px trở xuống **When** người dùng chuyển khu vực **Then** thanh ở đáy có đủ năm mục, một lần chạm là tới, và không che nội dung cuối trang hay ô đang nhập.

**Given** mất mạng hoặc đồng bộ lỗi **When** người dùng ở bất kỳ màn hình nào **Then** trạng thái đó hiện rõ kèm cách thử lại, còn khi bình thường nó chỉ là chữ phụ.

**Given** người dùng muốn đăng xuất **When** mở Cài đặt **Then** nút Đăng xuất nằm ở phần Tài khoản, vẫn hỏi khi còn bản nháp chưa lưu và vẫn báo khi đăng xuất không thành công.

**Given** thiết bị không có mạng ra ngoài **When** ứng dụng chạy **Then** chữ Be Vietnam Pro vẫn hiện vì font nằm trong ứng dụng.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.2: Hôm nay với dải ngày liền mạch

As a chủ tài khoản, I want thấy cả tuần của mỗi challenge thành dải liền và Done ngay trên đó, So that tôi biết hôm nay còn gì và muốn giữ chuỗi.

**Maps to PRD:** FR-009, FR-014, FR-037, FR-038, FR-039, FR-043; NFR-001, NFR-005, NFR-010. **Depends on:** Story 8.1.

**Acceptance Criteria:**

**Given** có challenge đang theo dõi **When** mở Hôm nay **Then** mỗi challenge là một hàng có bảy ngày của tuần, các ngày Done liền nhau nối thành một dải, kèm số ngày trên mục tiêu và số ngày còn lại.

**Given** challenge chưa Done hôm nay **When** người dùng bấm vòng tròn hôm nay **Then** một lần bấm là đủ, dải chỉ kéo tới hôm nay sau khi server xác nhận, và bấm lặp không bỏ Done.

**Given** vừa Done xong **When** người dùng bấm Hoàn tác trong dải báo **Then** Done của đúng ngày đó được bỏ, nhật ký được giữ, và nếu kết quả chưa rõ thì ứng dụng nói như vậy.

**Given** lưu hỏng, chưa rõ kết quả, xung đột, khóa ghi hoặc vừa sang ngày mới **When** người dùng nhìn hàng đó **Then** hàng nói rõ tình trạng với câu chữ như trước và có đúng nút để xử lý.

**Given** không tải được các ngày trước trong tuần hoặc chuỗi hiện tại **When** mở Hôm nay **Then** danh sách và Done vẫn dùng được, phần thiếu được báo và cho thử lại.

**Given** cùng một challenge **When** xem ở Hôm nay, Challenge, Lịch hoặc thiết bị khác **Then** nó luôn có cùng màu, và tám challenge tạo liền nhau không trùng màu.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.3: Danh sách và form challenge theo giao diện mới

As a chủ tài khoản, I want danh sách challenge gọn có tiến độ tuần và các form rõ ràng, So that tôi chọn, tạo, sửa và lưu trữ challenge mà không lạc.

**Maps to PRD:** FR-007, FR-008, FR-013, FR-014, FR-020, FR-042; NFR-001, NFR-002, NFR-005. **Depends on:** Story 8.2.

**Acceptance Criteria:**

**Given** có nhiều challenge **When** mở Challenge **Then** danh sách hiện tên, số ngày trên mục tiêu và thanh bảy ngày của tuần theo màu của từng challenge, và mục đang mở được đánh dấu.

**Given** màn hình điện thoại **When** người dùng chọn một challenge rồi quay lại **Then** danh sách và chi tiết là hai màn hình, tiêu đề chi tiết nhận focus và vị trí danh sách được giữ.

**Given** người dùng tạo hoặc sửa challenge **When** form có lỗi, mất phản hồi, xung đột hoặc dữ liệu vừa được khôi phục **Then** chữ đã nhập được giữ và mọi câu báo, lựa chọn vẫn như trước trong hình thức mới.

**Given** một challenge đang theo dõi **When** mở menu của nó **Then** đổi mục tiêu, sửa tên và mô tả, lưu trữ đều tới được bằng bàn phím và chạm, mục tiêu chờ và ngày áp dụng được nói rõ.

**Given** challenge đã lưu trữ hoặc danh sách trống **When** mở danh sách đó **Then** ngày lưu trữ, trạng thái trống và đường quay lại đều rõ ràng.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.4: Chi tiết challenge với chuỗi lớn và lịch sử 12 tuần

As a chủ tài khoản, I want chi tiết challenge nói ngay chuỗi của tôi và cho xem lại 12 tuần, So that tôi thấy công sức của mình và sửa được ngày ghi sai.

**Maps to PRD:** FR-010, FR-011, FR-012, FR-014, FR-015, FR-016, FR-017, FR-018, FR-019, FR-023, FR-042, FR-043; NFR-003, NFR-010. **Depends on:** Story 8.3.

**Acceptance Criteria:**

**Given** một challenge **When** mở chi tiết **Then** khung màu của nó hiện chuỗi hiện tại thật lớn kèm đơn vị tuần hoặc ngày, tiến độ tuần tách riêng, và kỷ lục đúng đơn vị.

**Given** tuần khởi động, mục tiêu chờ hoặc challenge đã lưu trữ **When** xem chi tiết **Then** các câu giải thích và nhãn kết thúc theo dõi vẫn đủ như trước.

**Given** người dùng chọn một ngày trong tuần **When** Done, bỏ Done, ghi bù hoặc viết nhật ký **Then** kết quả, lỗi, xung đột và trạng thái chưa rõ hiện đúng ngày đó như trước, và ngày không sửa được nói lý do.

**Given** challenge đã có lịch sử **When** xem 12 tuần gần nhất **Then** mỗi tuần là một cột có đúng các ngày Done và số ngày, tuần đạt mục tiêu theo kết quả của server được đánh dấu cả bằng hình lẫn chữ cho trình đọc màn hình, và chọn cột thì mở tuần đó.

**Given** một phần của 12 tuần chưa tải hoặc tải hỏng **When** xem chi tiết **Then** tuần đang xem vẫn dùng được, cột thiếu không bị vẽ thành tuần trống, và có cách thử lại.

**Given** mở challenge từ Hôm nay **When** màn hình chuyển **Then** khung chi tiết mở ra từ hàng vừa bấm và dùng được ngay, không phải chờ chuyển động.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.5: Ghi chú với hàng vở và trang giấy liền

As a chủ tài khoản, I want cuốn vở, danh sách và trang viết nằm liền nhau và rộng rãi, So that tôi đổi vở, đổi ghi chú và viết mà không rối mắt.

**Maps to PRD:** FR-003, FR-005, FR-024, FR-025, FR-026, FR-027, FR-029, FR-039; NFR-001, NFR-004, NFR-005. **Depends on:** Story 8.4.

**Acceptance Criteria:**

**Given** có nhiều cuốn vở **When** mở Ghi chú **Then** các vở là một hàng ngang cuộn được có số ghi chú, vở đang chọn luôn nhìn thấy, và chọn vở bằng bàn phím hoặc chạm đều được.

**Given** người dùng tạo, đổi tên hoặc xóa vở **When** thao tác không hợp lệ, hỏng hoặc chưa rõ kết quả **Then** lý do hiện ngay tại chỗ với câu chữ như trước và tên đã nhập được giữ.

**Given** danh sách ghi chú **When** người dùng chuyển ghi chú bằng chuột hoặc phím mũi tên **Then** hàng đang mở dính liền với trang viết, bản đang viết của ghi chú trước được giữ, và hàng có lỗi lưu hay xung đột vẫn có dấu riêng.

**Given** người dùng đang viết **When** nội dung đổi, đang lưu, đã lưu, lưu hỏng hoặc bị giữ lại **Then** trạng thái lưu đúng như trước, và con trỏ, vị trí cuộn, chữ đang ghép không bị đổi.

**Given** màn hình điện thoại **When** mở ghi chú rồi quay lại **Then** trang viết chiếm toàn màn hình, nút quay lại và Back về đúng danh sách.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.6: Tìm, chuyển, xóa và giải quyết xung đột ghi chú

As a chủ tài khoản, I want lớp tìm kiếm và các hộp thoại ghi chú rõ ràng theo giao diện mới, So that tôi tìm lại và quyết định nhanh mà không sợ mất nội dung.

**Maps to PRD:** FR-004, FR-026, FR-027, FR-028, FR-030; NFR-001, NFR-006, NFR-009. **Depends on:** Story 8.5.

**Acceptance Criteria:**

**Given** người dùng gọi tìm ghi chú từ nút hoặc Ctrl/Cmd + K **When** gõ từ khóa có hoặc không dấu **Then** kết quả hiện tên, vở và đoạn trích có phần khớp được tô, mũi tên và Enter dùng được, Esc trả focus về chỗ cũ.

**Given** đang tìm, không có kết quả, tìm hỏng hoặc mất mạng **When** nhìn lớp tìm kiếm **Then** mỗi trạng thái được nói riêng và từ khóa được giữ.

**Given** người dùng chuyển hoặc xóa ghi chú **When** mở hộp thoại **Then** tên ghi chú, vở và hậu quả được nói rõ, nút an toàn nhận focus trước khi xóa, và kết quả hỏng hay chưa rõ được báo như trước.

**Given** ghi chú có xung đột **When** mở hộp thoại so sánh **Then** đọc được trọn cả hai bản, cạnh nhau trên laptop và xếp dọc trên điện thoại, không bản nào được chọn sẵn, và đóng lại thì xung đột vẫn còn.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.7: Lịch tháng với dải màu challenge

As a chủ tài khoản, I want thấy chuỗi ngày của từng challenge chạy thành dải trên lịch tháng cạnh các sự kiện, So that tôi nhìn một lần là biết mình đều hay đứt ở đâu.

**Maps to PRD:** FR-031, FR-032, FR-033, FR-034, FR-035, FR-036; NFR-001, NFR-002, NFR-003. **Depends on:** Story 8.6.

**Acceptance Criteria:**

**Given** một tháng có challenge Done **When** mở Lịch **Then** các ngày Done liền nhau của một challenge nối thành một dải đúng ngày và đúng màu, gồm ghi bù, challenge đã lưu trữ, và cả tuần nối sang tháng khác.

**Given** một tuần có hơn bốn challenge Done **When** xem tuần đó ở laptop hoặc điện thoại **Then** ba challenge có dải, mỗi ngày có challenge bị ẩn ghi +N với N đúng bằng số bị ẩn của ngày đó, và chọn ngày thì thấy đủ danh sách.

**Given** người dùng bấm một challenge ở chú thích **When** đang lọc **Then** lịch chỉ vẽ dải của challenge đó, không có +N, danh sách của tấm ngày không đổi, và bấm lại thì bỏ lọc.

**Given** người dùng dùng chuột, bàn phím hoặc chạm **When** chọn ngày, đổi tháng hay về Hôm nay **Then** ngày đang chọn, hôm nay, số sự kiện và tên challenge đã Done đều nhận ra được mà không cần màu, và các phím như trước.

**Given** người dùng tạo, sửa hoặc xóa sự kiện **When** nhập sai, lưu hỏng, xung đột hoặc chưa rõ kết quả **Then** form và hộp thoại trong hình thức mới giữ chữ đã nhập và mọi câu báo như trước.

**Given** không tải được sự kiện hoặc challenge đã Done **When** xem lịch **Then** phần hỏng được báo riêng và không bị vẽ thành không có gì.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.

### Story 8.8: Đăng nhập, cài đặt và nền tối

As a chủ tài khoản, I want đăng nhập, cài đặt và nền tối cùng một giao diện với phần còn lại, So that ứng dụng trông trọn vẹn ở mọi nơi và dễ nhìn vào buổi tối.

**Maps to PRD:** FR-001, FR-040, FR-041, FR-044, FR-045, FR-046; NFR-001, NFR-002, NFR-005, NFR-007. **Depends on:** Story 8.7.

**Acceptance Criteria:**

**Given** người dùng chưa đăng nhập hoặc phiên hết hạn **When** mở ứng dụng **Then** màn hình đăng nhập và câu báo hết phiên có giao diện mới, lỗi đăng nhập hiện cạnh form, và không lộ dữ liệu riêng tư.

**Given** người dùng ở Cài đặt **When** xuất, kiểm tra, xác nhận nhập, nhập hỏng hoặc chưa rõ kết quả **Then** mọi bước, cảnh báo và khóa ghi vẫn như trước trong hình thức mới.

**Given** thiết bị dùng nền tối **When** mở bất kỳ màn hình, menu hay hộp thoại nào **Then** cả ứng dụng dùng nền tối, không còn mảng sáng lạc và không lóe nền sáng lúc mở.

**Given** người dùng đổi cài đặt sáng tối của thiết bị khi ứng dụng đang mở **When** nhìn lại ứng dụng **Then** giao diện đổi theo ngay, không mất chữ đang nhập và không lưu gì trên thiết bị.

**Given** tài liệu UX **When** đối chiếu với ứng dụng **Then** phần điều hướng, bố cục, màn hình nhỏ và trạng thái mô tả đúng giao diện mới.

**Given** thiết bị bật giảm chuyển động **When** người dùng thao tác ở các màn hình này **Then** không có chuyển động nào chạy và kết quả cuối vẫn như nhau.

**Given** các màn hình của Story này ở 320, 390, 820 và 1440 px, nền sáng hoặc nền tối **When** người dùng xem và bấm **Then** trang không cuộn ngang, chữ tương phản ít nhất 4,5:1, nút trên điện thoại cao ít nhất 44 px, và ảnh chụp khớp ảnh đích trong docs/ux/redesign.
