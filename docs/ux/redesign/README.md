# Giao diện mới của NoteFlow — bản thiết kế tham chiếu

- **Ngày:** 2027-01-01.
- **Trạng thái:** chủ sản phẩm đã duyệt mẫu A2 (Hôm nay, Challenge, Ghi chú, Lịch). Cài đặt, đăng nhập, hộp thoại, câu báo và lịch có hơn bốn challenge là phần vẽ nối tiếp theo cùng quy tắc.
- **Dùng cho:** Epic 8. Khi tài liệu này khác `docs/ux/ux-spec.md` về hình thức và bố cục, theo tài liệu này. Về hành vi, dữ liệu và câu chữ báo lỗi, theo PRD, `ux-spec.md` và ứng dụng hiện có.

## 1. Cách dùng

- `screens/*.jpg` là ảnh đích. Ảnh máy tính rộng 1440, ảnh điện thoại rộng 390.
- `mockup.html` là mã nguồn của mẫu: CSS đầy đủ nằm trong thẻ `<style>`, khung HTML của bốn màn hình và phần tính toán nằm bên dưới. `mockup-extra.html` có các màn hình và trạng thái còn lại: Cài đặt, đăng nhập, hết phiên, hộp thoại, lịch nhiều challenge, danh sách và form challenge, form challenge có xung đột, ngày đã qua, challenge đã lưu trữ, Hôm nay, Ghi chú và Cài đặt khi có lỗi, mất mạng hoặc chưa có gì, ghi chú bị xóa ở thiết bị khác. Hai tệp này để đọc, không mở chạy trực tiếp được. Cú pháp `sc-for`, `sc-if`, `{{…}}` là của công cụ vẽ mẫu, không đưa vào ứng dụng.
- Lấy số đo (cỡ chữ, khoảng cách, bo góc, thời lượng) từ CSS của mẫu. Không chép nguyên cấu trúc DOM: ứng dụng giữ component, `data-testid`, `id`, role và nhãn truy cập đang có.
- Dữ liệu trong mẫu là dữ liệu giả. Câu chữ trong ảnh có chỗ viết gọn: câu báo lỗi, cảnh báo và chưa rõ kết quả lấy nguyên từ ứng dụng, ảnh chỉ cho biết chỗ đặt và cách trình bày.
- Tên ảnh có `desktop` là laptop, `phone` là điện thoại, `dark` là nền tối. Hai bề rộng khác không có ảnh riêng: 320 px dùng bố cục điện thoại, 761 đến 1080 px dùng thanh bên trái với nội dung một cột, riêng Ghi chú vẫn có danh sách và trang giấy cạnh nhau.
- Ứng dụng mới chỉ có hai mốc bề rộng là 760 và 1080 px. Mốc 1023 px đang có trong `NotesView.vue` đổi thành 760, trong `ChallengesView.vue` đổi thành 1080, để CSS và phần xử lý luôn theo cùng một mốc.

Tinh thần chung: nền xám ấm, chữ đen đậm cỡ lớn, rất ít khung viền, màu chỉ thuộc về challenge. Không thêm hoa văn, không thêm màu nhấn khác, không có điểm thưởng hay huy hiệu.

## 2. Token

| Token | Sáng | Tối | Dùng cho |
|---|---|---|---|
| `--bg` | `#f1f1ef` | `#0f1012` | nền trang, nền ô nhập trong tấm trắng |
| `--up` | `#ffffff` | `#1f2125` | tấm nổi, tab đang chọn |
| `--ink` | `#17181b` | `#f5f5f3` | chữ chính, nút chính |
| `--mut` | `#5d6067` | `#a9adb5` | chữ phụ |
| `--bed` | `#e5e5e2` | `#2a2c31` | nút phụ, rãnh, hover |
| `--inv` | `#ffffff` | `#17181b` | chữ trên nền `--ink` |
| `--warn-bg` / `--warn-ink` | `#fbf0cf` / `#4a3000` | `#3a2c0c` / `#ffe3a0` | cần chú ý |
| `--fail-bg` / `--fail-ink` | `#fde4e0` / `#7a1610` | `#46191a` / `#ffcfc8` | hỏng |
| `--err` | `#a3201a` | `#ff9d92` | chữ lỗi cạnh ô nhập |
| `--bad` / `--bad-ink` | `#a3201a` / `#ffffff` | `#ff9d92` / `#17181b` | nút xóa |

Bóng: sáng `0 1px 2px rgba(23,24,27,.06), 0 14px 34px -10px rgba(23,24,27,.16)`; tối `0 1px 0 rgba(255,255,255,.05) inset, 0 18px 40px -10px rgba(0,0,0,.7)`.

Chữ: Be Vietnam Pro 500, 600, 700, 800; chữ thường là 500, số dùng `tabular-nums`. Tệp font có sẵn trong `frontend/src/assets/fonts/be-vietnam-pro/` (giấy phép OFL đi kèm), ứng dụng không tải font từ bên ngoài. `unicode-range` cần khai:

- `latin`: `U+D, U+20-7E, U+A0-FF, U+131, U+152-153, U+2C6, U+2DA, U+2DC, U+300-304, U+308-309, U+323, U+1EA0-1EA1, U+1EA4-1EAD, U+1EB8-1EB9, U+1EBE-1EC7, U+1ECC-1ECD, U+1ED0-1ED9, U+2013-2014, U+2018-201A, U+201C-201E, U+2022, U+2026, U+2039-203A, U+2044, U+20AC, U+2122, U+2212, U+2215`
- `vietnamese`: `U+D, U+20, U+A0, U+102-103, U+110-111, U+128-129, U+168-169, U+1A0-1A1, U+1AF-1B0, U+300-301, U+303-304, U+306, U+308-309, U+31B, U+323, U+1EA0-1EF9, U+20AB`
- `latin-ext`: `U+D, U+20, U+A0, U+100-107, U+10A-113, U+116-11B, U+11E-121, U+126-12B, U+12E-130, U+139-13A, U+13D-13E, U+141-144, U+147-148, U+14C-14D, U+150-151, U+154-155, U+158-15B, U+15E-16B, U+16E-17E, U+1A0-1A1, U+1AF-1B0, U+1E6-1E7, U+2C7, U+300-301, U+303-304, U+306-30C, U+31B, U+323, U+327-328, U+1E20-1E21, U+1E80-1E85, U+1E9E, U+1EF2-1EF9, U+2020, U+20AB`

Bo góc: tấm 28 px (điện thoại 24), khung chi tiết 36, hộp thoại 32, ô nhập 16, nút là nửa chiều cao. Nút chính cao 50, nút phụ cao ít nhất 44.

**Nền tối** theo cài đặt của thiết bị, không có nút chuyển và không lưu gì trên thiết bị. Token tối nằm trong `@media (prefers-color-scheme: dark) { :root[data-theme='auto'] { … } }`. Thẻ `<html>` chỉ nhận `data-theme="auto"` ở Story 8.8, khi mọi màn hình đã dùng token; trước đó kiểm thử tự gắn thuộc tính này để xem nền tối.

## 3. Màu của challenge

| Thứ tự | Tên | from | to | deep | panel | night |
|---|---|---|---|---|---|---|
| 1 | blue | `#d6e4ff` | `#86adff` | `#0c2f80` | `#e1ebff` | `#14213f` |
| 2 | coral | `#ffe0d1` | `#ff9f7c` | `#742005` | `#ffe6da` | `#3a1c12` |
| 3 | green | `#caf2e0` | `#62d1a6` | `#064a35` | `#d8f5e8` | `#0e2f25` |
| 4 | pink | `#fad9ea` | `#ec92be` | `#6b1143` | `#fbe2ee` | `#361728` |
| 5 | violet | `#e6defe` | `#b69df9` | `#371a7d` | `#ede7fe` | `#251b45` |
| 6 | gold | `#fbe8b4` | `#e6b53c` | `#573700` | `#fcf0cf` | `#33280e` |
| 7 | teal | `#c9eff5` | `#63c6da` | `#073f4c` | `#d9f4f8` | `#0c2c34` |
| 8 | sand | `#e9e1d5` | `#c2b199` | `#43321c` | `#f0eae0` | `#2c261d` |

- Dải màu: `linear-gradient(90deg, from, to)`. Chữ và dấu tích trên dải, trên `to` và trên `panel` dùng `deep` (tương phản thấp nhất 5,27:1). Nền tối: dải giữ nguyên màu, khung chi tiết dùng `night` với chữ `from`.
- **Challenge nào màu gì:** xếp mọi challenge, đang theo dõi và đã lưu trữ, theo `created_at` rồi theo `id`; challenge đầu tiên nhận màu 1, challenge thứ tám màu 8, thứ chín lại là màu 1. Nhờ vậy mọi thiết bị thấy cùng màu, màu không đổi khi lưu trữ, và tám challenge tạo liền nhau không trùng màu. Không lưu màu ở đâu cả.
- Màn hình nào có màu challenge đều cần cả hai danh sách (`['challenges']` và `['archived-challenges']`). Danh sách nào màn hình đó vốn không đọc thì là phần đọc thêm: đọc hỏng không được báo lỗi đồng bộ và không được giữ khóa ghi sau khi khôi phục. Khi chưa biết đủ hai danh sách, hoặc không tải được một danh sách, dùng màu trung tính: nền `--bed`, chữ `--ink`. Việc này không chặn thao tác nào.

## 4. Khung ứng dụng

- Từ 761 px: thanh bên trái rộng 96 px gồm dấu NoteFlow, Hôm nay, Challenge, Ghi chú, Lịch, rồi Cài đặt ở đáy. Mục đang mở là tấm trắng nổi, có `aria-current="page"`.
- Từ 760 px trở xuống: thanh nổi ở đáy, năm mục như trên, không còn nút “Mở điều hướng”. Nội dung chừa 110 px ở đáy. Khi bàn phím ảo mở, thanh này không được che ô đang nhập. Hộp thoại và tấm trượt nằm trên thanh này. Từ 360 px trở xuống nhãn là 11,5 px và thanh rộng thêm, năm nhãn không tràn.
- Màn hình rộng từ 761 px nhưng cao không quá 620 px, như điện thoại xoay ngang: thanh bên bỏ dấu NoteFlow và chữ “Đã đồng bộ”, mỗi mục cao 50 px, Cài đặt luôn thấy được. Viên “Ngoại tuyến” và “Lỗi đồng bộ, Thử lại” khi đó nằm trên đầu nội dung như trên điện thoại.
- Trạng thái đồng bộ: “Đã đồng bộ” và “Đang đồng bộ…” là chữ phụ nhỏ ở đáy thanh bên. “Ngoại tuyến” và “Lỗi đồng bộ, Thử lại” là viên màu chú ý hoặc hỏng; trên điện thoại viên này nằm trên đầu nội dung. Phần đọc cho trình đọc màn hình giữ như hiện nay.
- “Đăng xuất” chuyển vào Cài đặt → Tài khoản, giữ câu hỏi về bản nháp chưa lưu và câu báo khi đăng xuất hỏng.
- Nút tìm ghi chú nằm ở đầu màn hình Hôm nay và Ghi chú. Ctrl/Cmd + K chạy ở mọi màn hình như hiện nay.
- Mỗi màn hình có một tiêu đề lớn `clamp(33px, 4.6vw, 66px)`, 800, `letter-spacing: -0.035em`.

## 5. Từng màn hình

### 5.1. Hôm nay

Ảnh: `today-desktop`, `today-phone`, `today-all-done-desktop`, `today-states-desktop`, `today-states-phone`, `today-offline-desktop`, `today-offline-phone`, `today-empty-desktop`, `today-empty-phone`, `today-dark-desktop`, `today-dark-phone`.

- Tiêu đề là ngày viết bằng chữ, ví dụ “Thứ Sáu, 1 tháng 1”. Dòng dưới: “Còn 2 challenge cho hôm nay.” hoặc “Xong hết cho hôm nay.”
- Mỗi challenge một hàng: tên và dòng phụ, bảy ngày của tuần, rồi `x/mục tiêu` với “còn n ngày” hoặc “đạt tuần này”. Các ngày Done liền nhau nối thành một dải.
- Cột hôm nay là một khay trắng chạy dọc qua mọi hàng, ghi `n/tổng`; đủ hết thì khay chuyển sang màu mực.
- Nút Done là vòng tròn của ngày hôm nay, cao và rộng ít nhất 44 px. Bấm lặp không bỏ Done. Ngày khác trong hàng chỉ để xem.
- Chuỗi hiện tại và các ngày trước trong tuần là phần đọc thêm. Đọc hỏng thì chỉ phần đó báo thiếu, trạng thái đồng bộ của cả ứng dụng không đổi.
- Dòng phụ hiện chuỗi hiện tại, ví dụ “Chuỗi 6 tuần”. Khi có việc cần nói (đang lưu, đã lưu, lỗi, chưa rõ kết quả, xung đột, sang ngày mới) dòng phụ nói việc đó và hàng có nút “Thử lại” hoặc “Chọn trạng thái”.
- Sau Done có dải báo ngắn “Đã Done: <tên>” kèm “Hoàn tác”. Hoàn tác là bỏ Done của ngày đó, nhật ký được giữ; nhãn truy cập của nút là “Bỏ Done hôm nay: <tên>”. Câu “không cung cấp toast Hoàn tác” ở mục 8.4 của `ux-spec.md` nói về xóa ghi chú và sự kiện, vẫn đúng.
- Ngày trước ngày bắt đầu: chỉ có số mờ, không có vòng tròn.
- Trạng thái của hàng như `today-states-*`: đang lưu là vòng nền nhạt với dấu ba chấm, chưa rõ kết quả là vòng nét đứt, lỗi và xung đột là câu màu `--err` với nút ngay dưới. Hàng cao thêm để chứa câu, các hàng khác không đổi.
- Chưa có challenge: một câu lớn và nút “Tạo challenge”, tấm sự kiện vẫn hiện.
- Vòng ngày: 52 px, từ 1080 px trở xuống 44 px, từ 360 px trở xuống vẽ 38 px; vùng bấm của hôm nay luôn ít nhất 44 × 44.
- Tấm bên phải: “Hôm nay có n hẹn”, giờ cỡ lớn, tên, giờ kết thúc, nút “Mở lịch”.

### 5.2. Challenge

Ảnh: `challenge-desktop`, `challenge-phone`, `challenge-list-phone`, `challenge-menu-desktop`, `challenge-menu-phone`, `challenge-create-desktop`, `challenge-create-phone`, `challenge-edit-desktop`, `challenge-edit-phone`, `challenge-edit-conflict-desktop`, `challenge-edit-conflict-phone`, `challenge-past-day-desktop`, `challenge-past-day-phone`, `challenge-archived-desktop`, `challenge-archived-phone`, `challenge-archived-list-phone`, `challenge-dark-desktop`, `challenge-dark-phone`, `challenge-past-day-dark-desktop`.

- Cột trái: danh sách với `x/mục tiêu` và thanh bảy ngày nhỏ; nút tròn “Tạo challenge”; link “Đã lưu trữ”. Từ 1080 px trở xuống danh sách và chi tiết là hai màn hình: danh sách là các tấm trắng, chi tiết có nút quay lại. Địa chỉ `/challenges` là danh sách, `/challenges/<id>` là chi tiết. Ở bề rộng này mở một challenge thêm một bước vào lịch sử, nên Back của trình duyệt và nút quay lại đều về danh sách đúng chỗ cũ. Rộng hơn 1080 px thì như hiện nay.
- Hai nút `active-challenges-tab` và `archived-challenges-tab` giữ `id` và test id, mỗi lúc chỉ thấy nút dẫn sang danh sách kia: “Đã lưu trữ” ở cuối danh sách đang theo dõi, “Đang theo dõi” ở đầu danh sách đã lưu trữ. Tiêu đề nói đang xem danh sách nào.
- Khung chi tiết màu `panel`: tên, mô tả, một dòng nhỏ “Mục tiêu 5 ngày mỗi tuần, bắt đầu 05/10/2026”, số chuỗi cao khoảng 180 px với đơn vị “tuần liên tiếp” hoặc “ngày liên tiếp”, `x/mục tiêu ngày tuần này`, kỷ lục; hàng chọn tuần; bảy ngày nối thành dải, bấm được để chọn ngày.
- Nút ba chấm mở menu: hàng nút 1 đến 7 để đổi mục tiêu kèm ngày áp dụng, “Sửa tên, mô tả”, “Lưu trữ”. Khi có mục tiêu chờ, menu có “Hủy mục tiêu chờ”; câu báo đổi đơn vị chuỗi và lỗi hiện trong menu.
- Form tạo và sửa là tấm trắng ở chỗ chi tiết, rộng tối đa 720 px; mục tiêu khi tạo là hàng nút 1 đến 7; lỗi nằm ngay dưới ô.
- Hàng nút 1 đến 7, ở form tạo và ở menu đổi mục tiêu, là một nhóm radio có nhãn. Nhóm giữ `id` của ô số cũ (`create-target`, `challenge-target-input`), mang `aria-invalid` và `aria-describedby`; mỗi nút có `data-target="1"` đến `"7"`. Không còn cách nhập số ngoài 1 đến 7, nên test gõ 0, 8, 9 hay số lẻ đổi thành test chỉ có đúng bảy lựa chọn. Câu lỗi dưới nhóm vẫn còn cho lúc server từ chối.
- Rời form tạo hoặc sửa bằng Back hay bằng cách mở challenge khác thì form kết thúc như hiện nay, chữ đang nhập không được giữ.
- Ngày đã qua: tấm ngày có “Bỏ Done” hoặc “Done”, nhật ký, câu trạng thái, “Bỏ thay đổi chưa lưu” và “Lưu nhật ký”. Tuần khởi động và mục tiêu chờ nằm trong một ô nhạt trên khung màu. Chỉ có một tuần thì không có tấm 12 tuần.
- Đã lưu trữ: nhãn thay cho nút ba chấm, chuỗi ghi “khi kết thúc theo dõi”, tấm ngày nói lý do không sửa được và nhật ký chỉ đọc.
- Tấm ngày đang chọn: ngày bằng chữ, nút Done hoặc Bỏ Done, nhật ký.
- Tấm “12 tuần gần nhất”: mỗi tuần một cột bảy ô dọc, ngày Done liền nhau nối thành dải, số ngày ở dưới; số có nền là tuần đạt mục tiêu. Bấm cột để xem tuần đó.
- Mười hai tuần là phần đọc thêm: đọc hỏng hoặc chậm thì chỉ cột đó báo thiếu, tuần đang xem và trạng thái đồng bộ của cả ứng dụng không đổi.
- Ngày đứng riêng (ngày bắt đầu, ngày bắt đầu tính chuỗi, ngày lưu trữ, ngày đang chọn) viết như trong ảnh và nằm trong `<time datetime="yyyy-mm-dd">`. Test đang đọc chữ `2026-09-19` chuyển sang đọc `datetime`.
- Tuần khởi động, mục tiêu chờ, chuỗi khi kết thúc theo dõi và lý do không sửa được ngày phải còn đủ chữ như hiện nay.

### 5.3. Ghi chú

Ảnh: `notes-desktop`, `notes-list-phone`, `notes-editor-phone`, `notes-menu-desktop`, `notes-menu-phone`, `notes-move-desktop`, `notes-move-phone`, `notes-notebook-menu-desktop`, `notes-notebook-menu-phone`, `notes-search-desktop`, `notes-search-phone`, `notes-empty-desktop`, `notes-empty-phone`, `notes-states-desktop`, `notes-states-phone`, `notes-editor-states-phone`, `notes-deleted-elsewhere-desktop`, `notes-deleted-elsewhere-phone`, `notes-dark-desktop`, `notes-dark-list-phone`, `notes-dark-editor-phone`.

- Cuốn vở là hàng viên ngang cuộn được, có số ghi chú; cuối hàng là “+ Vở mới” mở ô nhập ngay tại chỗ. Đổi tên và xóa vở nằm trong menu ba chấm của vở đang chọn.
- Danh sách ghi chú: mỗi hàng cao 92 px, tiêu đề, thời gian, một dòng trích. Hàng đang mở là tấm trắng dính liền với trang giấy bên phải, có góc lõm.
- Trang giấy: tên vở, trạng thái lưu, menu ba chấm; tiêu đề 46 px không khung; nội dung 18 px, dòng 1,75, rộng tối đa 700 px.
- Menu ba chấm của ghi chú có “Chuyển đến…” và “Xóa ghi chú”, mỗi mục mở hộp thoại riêng như hiện nay. Lớp tìm kiếm có nút “Đóng” nhìn thấy được.
- Điện thoại: hai màn hình, danh sách (có hàng vở ở trên) rồi trang viết toàn màn hình với nút về danh sách. Màn hình riêng cho cuốn vở không còn.
- Tham số `pane` giữ hai giá trị `list` và `editor`. Địa chỉ cũ có `pane=notebooks`, hoặc không có `pane` và không có ghi chú, mở danh sách. Ứng dụng không ghi `pane=notebooks` nữa. Nút `list-back-button` mất, vì từ danh sách không còn màn hình nào ở trước; test của nó chuyển sang kiểm hai màn hình.
- `selected-notebook-title` là tên trong viên của vở đang chọn. Vở mặc định có chữ “Mặc định” (`default-badge`) ngay trong viên, cỡ nhỏ, màu phụ; ảnh không vẽ chữ này. `selected-notebook-default-badge` không còn. Câu “Màn hình đã quay lại danh sách cuốn vở.” đổi thành “Màn hình đã quay lại danh sách ghi chú.”.
- Điện thoại, khi đặt tên vở mới: ô nhập và hai nút thay chỗ hàng vở, lỗi nằm ngay dưới. Vở chưa có ghi chú hiện câu và nút “Ghi chú mới” ngay trong danh sách.
- Ghi chú chưa lưu được hoặc có xung đột: chữ màu `--err` ở chỗ thời gian của hàng, và dải báo có nút ở đầu trang giấy. Bản nháp cũ là dải báo trên hàng vở.
- Tìm kiếm: lớp phủ với ô nhập lớn, phần khớp được tô nền.

### 5.4. Lịch

Ảnh: `calendar-desktop`, `calendar-phone`, `calendar-one-challenge-desktop`, `calendar-one-challenge-phone`, `calendar-form-desktop`, `calendar-form-phone`, `calendar-many-desktop`, `calendar-many-phone`, `calendar-dark-desktop`, `calendar-dark-phone`. Hỏi xóa sự kiện: `dialogs-desktop`, `dialogs-phone`.

- Tiêu đề “Tháng 12 2026”. Chỉ vẽ các tuần có ngày của tháng (4 đến 6 hàng), dữ liệu vẫn lấy đủ sáu tuần. Ngày của tháng khác dùng `--mut`.
- Ngày đang chọn là tấm trắng trượt tới; hôm nay là số trong vòng tròn mực.
- Sự kiện: máy tính hiện tên sự kiện đầu tiên, có thêm thì ghi “và n nữa”; điện thoại hiện tối đa ba chấm.
- **Dải challenge:** ngày Done liền nhau của một challenge nối thành một dải dày 9 px (điện thoại 7 px). Mỗi tuần có tối đa bốn hàng dải, xếp theo thứ tự màu ở mục 3.
- Số challenge Done để xếp dải tính trên các tuần được vẽ, gồm cả ngày của tháng khác trong các tuần đó.
- **Khi tháng có không quá bốn challenge Done:** mỗi challenge giữ một hàng cố định cả tháng.
- **Khi có hơn bốn:** xếp lại theo từng tuần. Tuần có không quá bốn challenge thì vẽ đủ. Tuần có hơn bốn thì vẽ ba challenge đầu, hàng thứ tư ghi `+N` ở mỗi ngày có challenge bị ẩn. N là đúng số challenge Done của ngày đó không có dải. Chọn ngày để xem đủ.
- Mục chú thích dưới lịch là nút lọc: bấm một challenge để chỉ xem challenge đó, bấm lại để bỏ. Khi lọc, challenge đó luôn có dải và không có `+N`. Lọc không đổi danh sách trong tấm ngày và không được lưu.
- Tên các challenge Done của ngày hiện trong một khung nhỏ nổi cạnh ô khi rê chuột và khi focus bằng bàn phím (test id `calendar-day-done-names`); chạm thì tấm ngày liệt kê đủ.
- Chữ “Hôm nay” và “Đã chọn” trong ô không còn: hôm nay là vòng mực, ngày chọn là tấm nổi. Hai test id `calendar-day-today-label` và `calendar-day-selected-label` chuyển sang vòng mực và tấm nổi. Ô có dải thay cho dấu tròn: `calendar-day-done` là vùng chứa dải của ngày, mỗi dải có `calendar-day-lane`.
- Dấu Done tròn (`challenge-done-badge`) trong tấm ngày và chú thích là dấu tích theo màu ở mục 3, không còn chữ cái đầu và không còn màu theo mã của `id`. Test của hai điều đó và test đếm 42 ô được viết lại theo quy tắc mới; yêu cầu lên server vẫn là 42 ngày.
- Nhãn truy cập của ngày giữ như hiện nay.
- Tấm ngày: sự kiện với giờ cỡ lớn, nút Sửa và Xóa, rồi “Challenge đã Done” với vòng màu có dấu tích; bấm tên mở challenge.
- Form sự kiện và hỏi xóa vẫn là hộp thoại chặn nền như hiện nay, nhưng trên laptop nằm đúng chỗ tấm ngày và trông như `calendar-form-desktop`; từ 761 đến 1080 px nằm giữa màn hình; trên điện thoại là tấm trượt từ đáy như `calendar-form-phone`, hai nút luôn thấy được.

### 5.5. Cài đặt và đăng nhập

Ảnh: `settings-desktop`, `settings-phone`, `settings-states-desktop`, `settings-states-phone`, `settings-dark-desktop`, `settings-dark-phone`, `sign-in-desktop`, `sign-in-phone`, `sign-in-dark-desktop`, `sign-in-dark-phone`, `session-expired-desktop`, `session-expired-phone`.

- Cài đặt: cột chính có “Sao lưu dữ liệu” và “Nhập bản sao lưu”, cột phụ có “Tài khoản” (email, múi giờ, Đăng xuất). Điện thoại xếp một cột theo thứ tự đó.
- Đăng nhập: bốn dải màu chạy vào từ cạnh trái và một tấm trắng có form. Điện thoại chỉ có tấm form. Bốn dải là hình trang trí.
- Hết phiên: một tấm trắng giữa màn hình, không có thanh điều hướng, như `session-expired-*`.

### 5.6. Hộp thoại, câu báo, trạng thái trống

Ảnh: `dialogs-and-notices`, `dialogs-desktop`, `dialogs-phone`, `dialogs-dark-desktop`, `dialogs-dark-phone`.

- Hộp thoại: tấm trắng bo 32 trên nền `rgba(15,16,18,.45)`, tiêu đề 24 px, nút an toàn bên trái, nút chính hoặc nút xóa bên phải. Điện thoại: tấm trượt từ đáy, nút rộng hết tấm và xếp dọc, nút chính dưới cùng. Hộp thoại dài tự cuộn, nút cuối luôn tới được ở màn hình 740 × 360.
- Hai bản xung đột đặt cạnh nhau, điện thoại xếp dọc.
- Ba mức: chú ý (`--warn-*`) cho khóa ghi, bản nháp cũ, xung đột chưa chọn; hỏng (`--fail-*`) cho tải hoặc lưu hỏng, kèm “Thử lại”; chưa rõ kết quả giữ nguyên câu chữ hiện có, vòng tròn của hôm nay dùng nét đứt.
- Trạng thái trống: một câu 24 đến 32 px và một nút.

### 5.7. Trạng thái không có ảnh riêng

Mọi câu chữ giữ nguyên từ ứng dụng. Bảng này chỉ định chỗ đặt và hình thức.

| Trạng thái | Chỗ đặt và hình thức |
|---|---|
| Đang kiểm tra phiên đăng nhập | một câu lớn màu `--mut` giữa màn hình, không có thanh điều hướng |
| Đang tải, mất mạng, tải hỏng lần đầu (danh sách, chi tiết, sự kiện, vở, ghi chú) | như `today-offline-*`: một câu màu `--mut` đúng chỗ nội dung sẽ hiện; tải hỏng dùng dải `fail` với “Thử lại”. Không vẽ khung xương |
| Tải lại hỏng khi đã có dữ liệu | dải `fail` ngay trên phần đó, dữ liệu cũ vẫn hiện |
| Không xác định được ngày tài khoản (Hôm nay, Lịch) | dải `fail` thay cho nội dung |
| Khóa ghi khi đang khôi phục | dải `warn` ngay dưới tiêu đề của màn hình, nút bị khóa có câu lý do |
| Dữ liệu vừa được thay, thao tác không được gửi, kết quả bị bỏ | dải `warn` ở đầu form hoặc đầu tấm của thao tác đó, chữ đã nhập vẫn hiện để sao chép |
| Chưa chọn challenge (rộng hơn 1080 px), không tìm thấy challenge | một câu lớn màu `--mut` ở chỗ chi tiết, kèm nút về danh sách khi không tìm thấy |
| Mục tiêu lúc tạo khác mục tiêu đã lưu, lưu trữ hỏng | dải `warn`, dải `fail` ngay trên khung chi tiết |
| Đổi mục tiêu: đang chờ, hủy mục tiêu chờ, đổi đơn vị chuỗi, lỗi | trong menu, dưới hàng nút 1 đến 7 |
| Nhật ký đang soạn của ngày đã khóa hoặc của dữ liệu cũ | dải `warn` trong tấm ngày, chữ chỉ đọc, nút sao chép và bỏ |
| Lịch sử tuần đang tải, hỏng, mất mạng | bảy ngày vẽ bằng `--bed` không có số Done, câu báo ngay dưới hàng chọn tuần |
| Ghi chú không còn, đã khôi phục dữ liệu, mất kết quả, tên vở không lưu được | dải `warn` trên hàng vở, có “Đóng”, như `notes-deleted-elsewhere-*` |
| Ghi chú lưu hỏng ở vở khác | dải `fail` trên hàng vở, bấm để mở |
| Vở của ghi chú đã bị xóa | dải `fail` đầu trang giấy với “Lưu vào vở mặc định” |
| Đổi tên, xóa vở: lỗi, chưa rõ kết quả | ngay dưới ô nhập hoặc trong hộp thoại hỏi xóa, không đóng |
| Tìm kiếm: lời nhắc, đang tìm, không có kết quả, hỏng | một dòng dưới ô nhập, hỏng thì có “Thử lại” |
| Lịch: ngày trống, câu báo sau khi lưu hoặc xóa | câu màu `--mut` trong tấm ngày, câu báo ở đầu tấm ngày |
| Form sự kiện: lỗi ô, lưu hỏng, xung đột | lỗi ngay dưới ô; lưu hỏng là dải `fail` trên hàng nút; xung đột như `challenge-edit-conflict-*` |
| Hộp thoại đang gửi, lỗi, chưa rõ kết quả | nút chính đổi chữ, mọi nút khóa khi đang gửi; lỗi là dải `fail` trên hàng nút |
| Nhập bản sao lưu: đang nhập, xong, hỏng, còn bản nháp | trong hộp thoại `dialogs-*`, câu trạng thái thay bảng tóm tắt, hỏng dùng dải `fail` |
| Xuất: đang tạo, tệp quá lớn | câu trạng thái dưới nút; tệp quá lớn là dải `warn` |
| Đăng xuất hỏng | dải `fail` trên nút Đăng xuất |
| Nền tối của mọi trạng thái | cùng bố cục, chỉ đổi token |

## 6. Chuyển động

| Lúc | Chuyển động | Thời lượng |
|---|---|---|
| Server xác nhận Done | dải kéo tới ngày hôm nay, một vệt sáng chạy qua, dấu tích được vẽ | 750 ms, 1000 ms, 400 ms |
| Đạt mục tiêu tuần | bảy ngày nhún lần lượt, `x/mục tiêu` trồi lên | 550 ms mỗi ngày |
| Đủ hết hôm nay | khay hôm nay chuyển màu mực | 600 ms |
| Mở challenge từ Hôm nay | khung chi tiết mở ra từ vị trí của hàng | 500 ms |
| Đổi ghi chú, đổi ngày | tấm trắng trượt tới chỗ mới, nội dung trồi 14 px | 500 ms |
| Đổi tháng | dải màu chảy từ trái sang | 700 ms |
| Đã lưu ghi chú | dấu tích được vẽ | 400 ms |

- Đường cong chính: `cubic-bezier(.16, 1, .3, 1)`.
- Dải chỉ chảy sau khi server xác nhận. Trong lúc chờ, vòng tròn nói “Đang lưu”.
- Với `prefers-reduced-motion: reduce` mọi chuyển động trên tắt, kết quả cuối vẫn như nhau. Không thao tác nào phải chờ chuyển động xong.

## 7. Điều không được đổi

- Quy tắc sản phẩm, API, bản nháp, yêu cầu chưa rõ kết quả, xung đột, khóa ghi, khôi phục, địa chỉ trang và tham số của nó.
- `data-testid`, `id`, role và nhãn truy cập đang có, trừ chỗ tài liệu này nói khác. Phần tử biến mất thì test của nó được viết lại cho phần tử thay thế.
- Câu chữ báo lỗi, chú ý và chưa rõ kết quả.
- Chữ tương phản ít nhất 4,5:1 ở cả hai nền; trên điện thoại nút cao ít nhất 44 px; trạng thái không chỉ phân biệt bằng màu; focus luôn nhìn thấy.
- Không có thanh cuộn ngang của trang ở 320, 390, 820 và 1440 px.

## 8. Cách kiểm tra hình

`tests/e2e/design-screens.spec.ts` mở từng màn hình với dữ liệu giả cố định, ở máy tính và điện thoại, nền sáng và nền tối. Nó kiểm tra tràn ngang, tương phản của mọi chữ đang thấy và chiều cao nút trên điện thoại, rồi lưu ảnh vào `tests/e2e/test-results/design-screens/` (không commit). Chạy riêng: `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/local.ps1 e2e -Spec design-screens.spec.ts`.

Người làm Story phải mở ảnh vừa chụp và ảnh đích cạnh nhau rồi sửa chỗ khác: thứ bậc cỡ chữ, khoảng cách, chỗ nào nổi và chỗ nào chìm, góc bo, chữ bị cắt hoặc đè. Bộ kiểm tra xanh chưa đủ để nói là giống mẫu.
