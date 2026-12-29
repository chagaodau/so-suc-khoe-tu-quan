# Thiết kế đồng bộ Google Drive

Trạng thái: chủ dự án đã chốt phương án thư mục Drive nhìn thấy được ngày 29/12/2026.

## Mục tiêu

- Người dùng tự giữ kho hồ sơ mã hóa trong Google Drive của chính mình.
- Không có máy chủ trung tâm giữ bệnh án, mật khẩu chính, mã khôi phục hoặc khóa giải mã.
- Đổi máy hoặc dùng điện thoại và máy tính cùng lúc mà không nhập lại dữ liệu.
- Mất mạng vẫn xem và sửa được bản trên thiết bị; có mạng lại thì đồng bộ.
- Hai máy cùng sửa không được tự ghi đè làm mất dữ liệu.

## Phương án đề xuất: thư mục nhìn thấy được

Ứng dụng tạo một thư mục trong Drive của người dùng, mặc định tên:

```text
Sổ Sức Khỏe Tự Quản/
  vault.json
  snapshots/
    <mã-ngẫu-nhiên>.json
  attachments/
    <mã-ngẫu-nhiên>.bin
```

Chỉ xin quyền `drive.file`: ứng dụng chỉ truy cập file/thư mục do chính ứng dụng tạo hoặc file người dùng chủ động mở bằng ứng dụng, không đọc toàn bộ Drive.

Không dùng thư mục ẩn `appDataFolder` làm phương án chính. Thư mục ẩn gọn hơn nhưng người dùng không tự nhìn, sao chép hoặc mang dữ liệu đi bằng giao diện Drive; dữ liệu cũng gắn với OAuth client của ứng dụng. Với tinh thần “tự quản”, thư mục nhìn thấy được minh bạch và dễ cứu dữ liệu hơn. Mọi file trong thư mục vẫn là dữ liệu đã mã hóa, tên file chứng từ là mã ngẫu nhiên, không chứa tên người bệnh hay chẩn đoán.

## Đăng nhập và quyền truy cập

- Dùng Google Identity Services trong trình duyệt/PWA, OAuth client loại Web application.
- Client ID là thông tin công khai, được đưa vào mã nguồn; không có client secret trong ứng dụng web.
- Xin scope `https://www.googleapis.com/auth/drive.file`; `openid email` chỉ được xin để đọc email sau khi người dùng kết nối Drive, nhớ tài khoản đó làm gợi ý cục bộ và thử kết nối lại im lặng. Email nằm trong metadata đồng bộ IndexedDB, ngoài vault mã hóa. Có thể cần cấp lại consent một lần để bổ sung scope.
- Access token chỉ giữ trong bộ nhớ phiên làm việc, không lưu lâu dài trong kho hồ sơ.
- Token hết hạn thì thử xin lại im lặng với email đã nhớ (`login_hint`, `prompt: 'none'`). Nếu Google từ chối, người dùng tự bấm kết nối để hiện luồng Google; không tự mở account chooser và không lặp thử. Không dựng máy chủ chỉ để giữ refresh token. Ngắt kết nối xóa email gợi ý cùng metadata đồng bộ.
- Tài khoản Google Drive là danh tính nơi lưu; không tạo tài khoản trung tâm, không OTP điện thoại/email.
- Đăng nhập Google không thay mật khẩu chính. Tải được file mã hóa vẫn phải có mật khẩu chính hoặc mã khôi phục mới mở được.

## Dữ liệu trên Drive

### `vault.json`

Là con trỏ tới phiên bản hiện tại, chỉ chứa thông tin kỹ thuật tối thiểu:

- mã kho ngẫu nhiên;
- số phiên bản tăng dần;
- mã phiên bản cha;
- thời điểm cập nhật;
- tên file snapshot hiện tại;
- mã kiểm tra toàn vẹn của snapshot.

Không chứa tên thành viên, ngày sinh, chẩn đoán, thuốc hay tên chứng từ gốc.

### Snapshot

Mỗi lần đồng bộ tạo một snapshot mã hóa mới, không sửa đè snapshot cũ. Snapshot chứa envelope mã hóa hiện tại và danh sách tham chiếu tới chứng từ đính kèm. Giữ một số bản gần nhất để khôi phục khi tải lên dở dang hoặc đồng bộ lỗi; chính sách dọn bản cũ phải rõ ràng và không xóa bản đang dùng.

### Chứng từ đính kèm

- Mỗi ảnh/PDF được mã hóa riêng bằng khóa dữ liệu của kho, IV ngẫu nhiên riêng.
- Tên file trên Drive là mã ngẫu nhiên, không dùng tên file gốc.
- Tên gốc, loại file và quan hệ với thành viên chỉ nằm trong payload đã mã hóa.
- File không đổi thì không tải lại. Xóa chứng từ trong ứng dụng trước hết chỉ gỡ tham chiếu; việc xóa vật lý file mã hóa trên Drive thực hiện sau khi snapshot mới đã đồng bộ thành công.

## Luồng sử dụng

### Lần đầu nối Drive

1. Người dùng mở kho trên thiết bị bằng mật khẩu chính.
2. Vào Cài đặt, chọn nơi lưu Google Drive.
3. Đăng nhập Google và cấp quyền `drive.file`.
4. Ứng dụng tìm thư mục do chính ứng dụng tạo. Nếu chưa có, tạo thư mục và tải snapshot đầu tiên.
5. Nếu đã có kho trên Drive, không tự ghi đè. Người dùng chọn dùng kho trên Drive, tải kho thiết bị lên thành kho mới, hoặc hủy.

### Đổi máy

1. Mở ứng dụng, chọn “Tôi đã có kho hồ sơ”.
2. Chọn Google Drive và đăng nhập tài khoản chứa kho.
3. Ứng dụng tải `vault.json` và snapshot hiện tại.
4. Người dùng nhập mật khẩu chính hoặc mã khôi phục để giải mã ngay trên máy mới.

### Đồng bộ thường ngày

- Khi mở khóa và có mạng, ứng dụng kiểm tra phiên bản trên Drive.
- Drive mới hơn và máy chưa sửa: tải về.
- Máy mới hơn và Drive chưa đổi: tải snapshot mới lên.
- Không có mạng: tiếp tục dùng bản local, đánh dấu “chưa đồng bộ”.
- Có mạng lại: tự đồng bộ; trạng thái hiện rõ trong Cài đặt và biểu tượng nhỏ ở Tổng quan.

## Xung đột hai máy

Mỗi snapshot ghi phiên bản cha. Khi tải lên, ứng dụng kiểm tra `vault.json` trên Drive còn đúng phiên bản cha mà máy đang dựa vào hay không.

- Nếu còn đúng: cập nhật con trỏ sang snapshot mới.
- Nếu Drive đã có phiên bản khác: giữ cả hai nhánh, không ghi đè. Ứng dụng báo “Có hai bản sửa khác nhau” và cho người dùng xem tóm tắt thay đổi sau khi mở khóa để chọn bản chính hoặc gộp thủ công.
- Bản không được chọn vẫn giữ làm snapshot khôi phục trong thời gian an toàn.

## Đổi nơi lưu

- Drive sang OneDrive/local: xuất toàn bộ snapshot và chứng từ mã hóa, kiểm tra đủ file rồi mới chuyển con trỏ nơi lưu chính.
- Không xóa dữ liệu ở nơi cũ tự động. Người dùng tự quyết định xóa sau khi nơi mới đã kiểm tra mở được.
- Local vẫn dùng file sao lưu mã hóa thủ công, không giả lập đồng bộ tự động.

## Việc chủ dự án cần làm một lần

1. Tạo Google Cloud project thuộc tài khoản của chủ dự án.
2. Bật Google Drive API.
3. Cấu hình OAuth consent screen, ban đầu để Testing và thêm tài khoản thử nghiệm.
4. Tạo OAuth client loại Web application, khai báo origin `https://chagaodau.github.io` và origin phát triển local khi cần.
5. Cung cấp Client ID công khai để đưa vào ứng dụng. Không gửi client secret qua chat và không đưa secret vào mã nguồn.
6. Trước khi mở cho công chúng: hoàn thiện trang giới thiệu, chính sách riêng tư, điều khoản và quy trình xác minh thương hiệu/quyền theo yêu cầu hiện hành của Google.

## Trạng thái triển khai

Snapshot `VaultEnvelope` mã hóa vẫn là con trỏ dữ liệu chính. Khi đồng bộ, các chứng từ legacy inline được mã hóa riêng bằng AES-GCM và khóa dữ liệu kho, tải lên trong `attachments/<uuid>.bin`, rồi tải xuống và so sánh byte-đối-byte. Chỉ sau xác minh, tham chiếu mã hóa được ghi vào AppData và inline data URL được bỏ khỏi payload. Tên gốc, MIME, kích thước và SHA-256 nằm trong AppData đã mã hóa; Drive chỉ thấy tên UUID. Máy khác tải blob theo Drive file ID, giải mã trong bộ nhớ, lưu blob mã hóa vào IndexedDB và tạo object URL tạm để xem/tải.

Ứng dụng tiếp tục giữ chứng từ cũ trên thiết bị trong payload mã hóa khi offline. Khi có token và sync chạy, chuyển đổi/upload sẽ diễn ra trước khi snapshot được cập nhật. Lỗi upload/xác minh không xóa inline data cũ. Blob bị xóa khỏi danh sách tài liệu không bị xóa trên Drive; chúng được giữ làm orphan để tránh xóa nhầm dữ liệu còn được snapshot/thiết bị khác tham chiếu.

File backup hiện tại giữ nguyên định dạng cũ và tương thích restore cũ. Nếu vault đã chuyển attachment thành tham chiếu riêng, backup chỉ chứa tham chiếu mã hóa chứ không nhúng blob; cần còn Drive để tải lại chứng từ sau restore. Giao diện Settings nêu rõ giới hạn này. Token OAuth chỉ nằm trong bộ nhớ phiên và bị xóa khi khóa ứng dụng/ngắt kết nối. Mở khóa vẫn cần mật khẩu chính hoặc mã khôi phục.

Khi cả hai phía đã tồn tại ở lần nối đầu, ứng dụng yêu cầu chọn rõ bản Drive hoặc bản trên thiết bị. Nếu hai phía cùng sửa sau lần đồng bộ trước, ứng dụng giữ nguyên snapshot Drive và yêu cầu lựa chọn; “giữ bản trên thiết bị” tạo snapshot phiên bản mới thay vì sửa đè snapshot cũ. Google Identity Services, origin OAuth, API Drive và trạng thái consent screen vẫn cần được kiểm tra thủ công trên Google Cloud và trình duyệt thật.

## Việc cần kiểm thử thủ công

1. Nối Drive bằng tài khoản thử, đồng bộ một hồ sơ legacy có ảnh/PDF; xác nhận `attachments/` chứa UUID `.bin`, không phải tên nguồn.
2. Ngắt mạng hoặc từ chối upload trong lúc migration; xác nhận file vẫn mở trên thiết bị và payload legacy chưa bị xóa.
3. Mở kho trên thiết bị khác, đồng bộ, tải chứng từ, xác nhận nội dung khớp.
4. Xóa document và xác nhận blob orphan vẫn còn trên Drive.
5. Xuất/restore backup sau migration; xác nhận giao diện chỉ rõ cần Drive để tải blob tham chiếu.
6. Kiểm tra OAuth token hết hạn, xung đột hai máy và khôi phục snapshot cũ trên trình duyệt thật.
