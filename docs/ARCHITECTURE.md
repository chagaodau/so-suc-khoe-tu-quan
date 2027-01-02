# Kiến trúc Sổ Sức Khỏe Tự Quản

## Mục tiêu

Một lõi ứng dụng dùng chung cho PWA trước mắt, sau đó đóng gói APK Android và setup.exe Windows. Dữ liệu sức khỏe không đi qua máy chủ của dự án.

## Luồng dữ liệu bản 0.1.0

1. Người dùng tạo mật khẩu chính và nhận mã khôi phục.
2. Ứng dụng sinh khóa dữ liệu AES-GCM 256 ngẫu nhiên.
3. Mật khẩu và mã khôi phục lần lượt được đưa qua PBKDF2-SHA256 với salt riêng để bọc khóa dữ liệu.
4. Toàn bộ dữ liệu ứng dụng được mã hóa thành một gói JSON.
5. Gói mã hóa được lưu trong IndexedDB trên thiết bị.
6. Sao lưu là cùng gói mã hóa đó, kèm thông tin định dạng và thời điểm xuất.

Mật khẩu, mã khôi phục và khóa dữ liệu dạng rõ không được lưu xuống IndexedDB.

## Ranh giới module

- `src/lib/crypto.ts`: mã hóa, mở khóa, đổi mật khẩu, sao lưu/khôi phục.
- `src/lib/storage.ts`: lưu trữ cục bộ. Module cloud sau này chỉ nhận gói đã mã hóa.
- `src/lib/dates.ts`: lịch tái khám/cân đo và logic độ tuổi nội bộ; ngày ISO được kiểm tra round-trip để loại ngày không tồn tại.
- `src/lib/validation.ts`: invariants AppData tập trung, chạy sau giải mã và trước mỗi persist.
- `src/App.tsx`: giao diện H và trạng thái phiên.
- `src/modules/`: điểm mở rộng cho Google Drive, OneDrive, OCR và AI.

## Nguyên tắc tích hợp sau này

### Google Drive / OneDrive

- Chỉ xin quyền hẹp nhất, ưu tiên thư mục/file do ứng dụng tạo.
- Chỉ đồng bộ gói đã mã hóa với tên file không chứa thông tin sức khỏe.
- Phải xử lý xung đột phiên bản và cho người dùng đổi nơi lưu mà không nhập lại hồ sơ.

### OCR

- Ưu tiên xử lý trên thiết bị.
- Kết quả chỉ là bản điền sẵn; người dùng phải xác nhận thành viên và sửa trường đọc chưa chắc trước khi lưu.

### AI

- Người dùng chọn thành viên/phạm vi, xem trước dữ liệu, có lựa chọn che thông tin định danh và đồng ý riêng từng lần nếu dùng AI cloud.
- Không gửi toàn bộ kho mặc định.
- AI không thay thế bác sĩ.

## Giới hạn đã biết

- Web Crypto cần HTTPS hoặc localhost.
- IndexedDB gắn với trình duyệt/thiết bị; cần sao lưu mã hóa để chuyển máy.
- Google Drive dùng pointer revision + parentRevision để phát hiện xung đột, gửi `If-Match` khi Google trả ETag và đọc lại pointer sau PATCH/POST. Tuy nhiên Google Drive không cung cấp conditional write được tài liệu hóa cho mọi đường `alt=media`; khi thiếu ETag, ứng dụng dùng kiểm tra trước/sau nhưng vẫn còn cửa sổ race giữa lần đọc và PATCH. Snapshot nhánh đã tạo được giữ lại và báo conflict, không tự ghi đè im lặng.
- Restore backup giải mã/kiểm tra toàn bộ attachment trước khi ghi, rồi thay cả vault và attachment set trong một transaction IndexedDB; blob cũ không được giữ lại để tài liệu mới tham chiếu nhầm.
- IndexedDB gắn với trình duyệt/thiết bị; cần sao lưu mã hóa để chuyển máy.
- Chưa có OCR, AI thật, thông báo đẩy hoặc bản đóng gói gốc.
