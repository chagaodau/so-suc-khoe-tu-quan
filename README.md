# Sổ Sức Khỏe Tự Quản

Ứng dụng mã nguồn mở, phi lợi nhuận giúp gia đình tự quản lý hồ sơ sức khỏe. Dữ liệu được mã hóa ngay trên thiết bị và do người dùng tự giữ; dự án không vận hành máy chủ trung tâm chứa bệnh án.

> Đây là dự án cộng đồng độc lập, không liên kết với Bộ Y tế, VNeID hay cơ quan nhà nước nào. Ứng dụng không thay thế bác sĩ và không tự chẩn đoán bệnh.

## Nguyên tắc dữ liệu tự giữ

- Sổ Sức Khỏe được mã hóa bằng AES-GCM 256.
- Mật khẩu chính và mã khôi phục được xử lý bằng PBKDF2-SHA256 để bọc khóa dữ liệu.
- Bản đầu lưu gói đã mã hóa trong IndexedDB của trình duyệt trên thiết bị.
- Người dùng có thể xuất file sao lưu đã mã hóa và tự cất lên Google Drive, OneDrive, USB hoặc nơi khác.
- Quên cả mật khẩu chính lẫn mã khôi phục thì không ai khôi phục được dữ liệu, kể cả người phát triển ứng dụng.
- Không đưa mật khẩu, mã khôi phục, token hoặc hồ sơ thật vào mã nguồn hay GitHub.

## Trạng thái bản 0.3.0

Đã hoạt động:

- Tạo/Mở Sổ Sức Khỏe Gia Đình, chủ hộ, mật khẩu chính và mã khôi phục.
- Giao diện Be Vietnam Pro, tông D Hy Vọng, cỡ chữ Bình thường/Lớn/Rất lớn.
- Hồ sơ dạng danh sách gọn, Chi Tiết khi bấm, xem/tải chứng từ.
- Đồng bộ Google Drive bằng thư mục nhìn thấy được, quyền `drive.file`, snapshot và chứng từ mã hóa riêng; identity folder/pointer được lưu bền vững, nhiều ứng viên phải chọn rõ, và ghi pointer đọc lại và kiểm tra revision/parent trước khi ghi, xác minh sau khi ghi, giữ snapshot nhánh khi xung đột; Google Drive không bảo đảm conditional write nguyên tử trong mọi trường hợp nên vẫn cần kiểm thử xung đột hai thiết bị.
- Mọi thay đổi envelope/backup/metadata/chứng từ local được xếp hàng ghi tuần tự; UI chỉ báo đã lưu sau IndexedDB thành công. Đổi mật khẩu hoặc mã khôi phục là thay đổi cần đồng bộ Drive; mã khôi phục mới thu hồi mã cũ trên thiết bị và chỉ hiện một lần.
- OCR trên thiết bị và Gemini đọc chứng từ bằng API key của người dùng, chỉ gửi file sau khi đồng ý từng lần; PDF chỉ OCR tối đa 3 trang đầu và luôn báo rõ khi còn trang chưa đọc. Gợi ý thành viên không tự chọn nếu có nhiều ứng viên.
- Lịch hẹn sắp tới dạng slide trượt ngang; tạo/sửa/xóa lịch nhắc thủ công cho tái khám, tiêm chủng và hẹn khác.
- Đồng bộ lịch là chức năng chung: Google Lịch qua Calendar API với quyền `calendar.app.created`, hoặc file `.ics` cho lịch thiết bị; mặc định ẩn nội dung sức khỏe trên lịch bên ngoài.
- Sao Lưu - Khôi Phục đầy đủ chứng từ mã hóa, khôi phục không cần Google Drive; pop-up nhắc sao lưu mỗi tuần một lần và công tắc Nhắc Nhở Sao Lưu Định Kỳ.
- Tự khóa sau thời gian đã chọn; công tắc Khóa khi tắt màn hình mặc định bật.
- Theo dõi cân nặng/chiều cao cho trẻ, thành viên và ảnh gia đình.
- PWA với manifest và service worker.

Cần cấu hình phía chủ dự án để Google Lịch chạy thật: bật Google Calendar API trong Google Cloud và thêm quyền `https://www.googleapis.com/auth/calendar.app.created` vào OAuth consent screen. Nếu chưa cấu hình, ứng dụng báo lỗi rõ và không giả lập đồng bộ thành công.

Chưa hoàn thiện:

- OneDrive.
- AI tham vấn sức khỏe.
- Thông báo đẩy khi đóng ứng dụng, APK Android và setup.exe Windows.

Trước khi đưa hồ sơ thật vào, hãy kiểm thử tạo Sổ, sao lưu/khôi phục và xung đột trên hai thiết bị/trình duyệt bằng dữ liệu mẫu; không dùng lại Sổ kiểm tra có mã khôi phục đã lộ.

## Chạy trên máy

Yêu cầu Node.js 20 trở lên.

```bash
npm install
npm run dev
```

Mở địa chỉ Vite in ra, thường là `http://localhost:5173`. Web Crypto yêu cầu HTTPS hoặc `localhost`.

Kiểm tra và đóng gói:

```bash
npm test
npm run typecheck
npm run build
npm run preview
```

Thư mục `dist/` là bản web tĩnh/PWA sau khi build.

## Đưa lên GitHub Pages

Dự án: `chagaodau/so-suc-khoe-tu-quan`.

Workflow `.github/workflows/pages.yml` build ứng dụng và triển khai GitHub Pages khi có thay đổi trên nhánh `main`. Trong GitHub, vào **Settings → Pages → Build and deployment → Source**, chọn **GitHub Actions**. Địa chỉ dự kiến:

`https://chagaodau.github.io/so-suc-khoe-tu-quan/`

Workflow kiểm tra `.github/workflows/ci.yml` chạy test, kiểm tra kiểu dữ liệu và build.

## Bảo mật và sao lưu

- Dùng mật khẩu chính dài, khó đoán và không dùng lại mật khẩu của dịch vụ khác.
- Cất mã khôi phục tách khỏi điện thoại/máy tính, ví dụ in ra giấy hoặc lưu trong trình quản lý mật khẩu.
- Xuất sao lưu mã hóa định kỳ và thử khôi phục trên thiết bị khác.
- File sao lưu vẫn cần mật khẩu chính hoặc mã khôi phục để mở.
- Xóa dữ liệu trình duyệt có thể làm mất Sổ trên thiết bị nếu chưa có file sao lưu.
- Không chia sẻ file sao lưu kèm mật khẩu/mã khôi phục cho người không được tin cậy.

## Cấu trúc chính

- `src/App.tsx`: giao diện và luồng sử dụng.
- `src/lib/crypto.ts`: tạo/mở/cập nhật Sổ mã hóa và sao lưu.
- `src/lib/storage.ts`: lưu gói mã hóa trong IndexedDB.
- `src/lib/dates.ts`: ngày tháng, nhắc lịch và logic cân đo.
- `src/modules/`: vị trí dành cho cloud storage, OCR và AI ở các mốc sau.
- `docs/ARCHITECTURE.md`: kiến trúc và ranh giới bảo mật.
- `docs/ROADMAP.md`: lộ trình phát triển.

## Đóng góp

Dự án hướng tới một lõi dùng chung cho PWA, APK Android và setup.exe Windows. Khi đóng góp, không đưa dữ liệu sức khỏe thật vào issue, pull request, ảnh chụp hoặc dữ liệu kiểm thử.

## Giấy phép

GNU Affero General Public License v3.0 (AGPL-3.0). Xem file `LICENSE` trên GitHub.
