# Sổ Sức Khỏe Tự Quản

Ứng dụng mã nguồn mở, phi lợi nhuận giúp gia đình tự quản lý hồ sơ sức khỏe. Dữ liệu được mã hóa ngay trên thiết bị và do người dùng tự giữ; dự án không vận hành máy chủ trung tâm chứa bệnh án.

> Đây là dự án cộng đồng độc lập, không liên kết với Bộ Y tế, VNeID hay cơ quan nhà nước nào. Ứng dụng không thay thế bác sĩ và không tự chẩn đoán bệnh.

## Nguyên tắc dữ liệu tự giữ

- Kho hồ sơ được mã hóa bằng AES-GCM 256.
- Mật khẩu chính và mã khôi phục được xử lý bằng PBKDF2-SHA256 để bọc khóa dữ liệu.
- Bản đầu lưu gói đã mã hóa trong IndexedDB của trình duyệt trên thiết bị.
- Người dùng có thể xuất file sao lưu đã mã hóa và tự cất lên Google Drive, OneDrive, USB hoặc nơi khác.
- Quên cả mật khẩu chính lẫn mã khôi phục thì không ai khôi phục được dữ liệu, kể cả người phát triển ứng dụng.
- Không đưa mật khẩu, mã khôi phục, token hoặc hồ sơ thật vào mã nguồn hay GitHub.

## Trạng thái bản 0.1.0

Đã hoạt động:

- Tạo kho lần đầu, chọn vai trò chủ tài khoản, hiện mã khôi phục một lần.
- Mở kho bằng mật khẩu hoặc mã khôi phục; sai thông tin không lộ dữ liệu.
- Khóa ngay và tự khóa sau 5 phút không thao tác.
- Đổi mật khẩu chính; mã khôi phục cũ vẫn dùng được.
- Chế độ dữ liệu mẫu riêng, có cảnh báo rõ và không ghi vào kho thật.
- Dashboard “Tổ Ấm Tin Cậy”: thanh ngày tự rút gọn, ảnh gia đình, lịch sắp đến và số liệu tổng quan.
- Quản lý thành viên, ảnh đại diện, ngày sinh và vai trò gia đình.
- Thêm/xóa chứng từ, đính kèm ảnh/PDF nhỏ, đánh dấu cần xem lại, nhắc tái khám.
- Theo dõi cân nặng/chiều cao cho trẻ: bật/tắt riêng, chọn tần suất, nhập số đo, xem lịch sử và lịch kế tiếp.
- Cài đặt 5 nhóm, bật/tắt và thay ảnh gia đình.
- Xuất/khôi phục file sao lưu đã mã hóa.
- PWA cơ bản với manifest và service worker.

Chưa nối thật ở bản đầu:

- Đồng bộ tự động Google Drive và OneDrive. Hiện chỉ xuất file mã hóa để người dùng tự cất lên các dịch vụ đó.
- OCR tự đọc chứng từ và tự điền thông tin.
- AI tham vấn. Giao diện hiện chỉ chuẩn bị phạm vi, xem trước và nguyên tắc đồng ý; không gửi dữ liệu đi đâu.
- Thông báo đẩy khi đóng ứng dụng, biểu đồ chuẩn tăng trưởng WHO, APK Android và setup.exe Windows.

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

Kho dự án: `chagaodau/so-suc-khoe-tu-quan`.

Workflow `.github/workflows/pages.yml` build ứng dụng và triển khai GitHub Pages khi có thay đổi trên nhánh `main`. Trong GitHub, vào **Settings → Pages → Build and deployment → Source**, chọn **GitHub Actions**. Địa chỉ dự kiến:

`https://chagaodau.github.io/so-suc-khoe-tu-quan/`

Workflow kiểm tra `.github/workflows/ci.yml` chạy test, kiểm tra kiểu dữ liệu và build.

## Bảo mật và sao lưu

- Dùng mật khẩu chính dài, khó đoán và không dùng lại mật khẩu của dịch vụ khác.
- Cất mã khôi phục tách khỏi điện thoại/máy tính, ví dụ in ra giấy hoặc lưu trong trình quản lý mật khẩu.
- Xuất sao lưu mã hóa định kỳ và thử khôi phục trên thiết bị khác.
- File sao lưu vẫn cần mật khẩu chính hoặc mã khôi phục để mở.
- Xóa dữ liệu trình duyệt có thể làm mất kho trên thiết bị nếu chưa có file sao lưu.
- Không chia sẻ file sao lưu kèm mật khẩu/mã khôi phục cho người không được tin cậy.

## Cấu trúc chính

- `src/App.tsx`: giao diện và luồng sử dụng.
- `src/lib/crypto.ts`: tạo/mở/cập nhật kho mã hóa và sao lưu.
- `src/lib/storage.ts`: lưu gói mã hóa trong IndexedDB.
- `src/lib/dates.ts`: ngày tháng, nhắc lịch và logic cân đo.
- `src/modules/`: vị trí dành cho cloud storage, OCR và AI ở các mốc sau.
- `docs/ARCHITECTURE.md`: kiến trúc và ranh giới bảo mật.
- `docs/ROADMAP.md`: lộ trình phát triển.

## Đóng góp

Dự án hướng tới một lõi dùng chung cho PWA, APK Android và setup.exe Windows. Khi đóng góp, không đưa dữ liệu sức khỏe thật vào issue, pull request, ảnh chụp hoặc dữ liệu kiểm thử.

## Giấy phép

GNU Affero General Public License v3.0 (AGPL-3.0). Xem file `LICENSE` trong kho GitHub.
