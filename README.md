# HRX CLI

Công cụ dòng lệnh của [HRX API](https://api.hugorix.com) giúp thiết lập khóa API và kích hoạt gói theo giờ hoặc token. Cần Node.js 20 trở lên và ứng dụng muốn kết nối.

## Bắt đầu nhanh

Mở terminal rồi chạy lệnh sau để chọn ứng dụng trong menu.

```sh
npx hrx-cli
```

Để dùng thường xuyên, cài HRX CLI và chạy `hrx`.

```sh
npm install -g hrx-cli
hrx
```

1. Mở [Khóa API](https://api.hugorix.com/keys), chọn **Sử dụng khóa API** và ứng dụng cần kết nối.
2. Chọn model, sao chép mã thiết lập rồi dán vào lời nhắc của CLI. Bạn cũng có thể chọn mục 2 trong menu và nhập trực tiếp khóa của HRX API.
3. Kiểm tra địa chỉ, nhập `y` và nhấn Enter để lưu. Mở lại ứng dụng hoặc chạy lệnh `hrx run` cho các ứng dụng trong bảng bên dưới.

Mã thiết lập chứa khóa API. Không chia sẻ mã, không đưa mã vào câu lệnh hoặc Git. Công cụ lưu cấu hình và bản sao trên máy. Thư mục trạng thái mặc định là `~/.codex/hrx`. HRX CLI dùng chung trạng thái với `codex-unlimited` để người dùng cũ có thể chuyển lệnh mà không cần thiết lập lại.

## Lệnh thường dùng

```sh
hrx setup codex
hrx setup cline
hrx setup qwen
hrx setup antigravity
hrx run antigravity
hrx activate pi
hrx status pi
hrx repair pi
hrx restore pi
hrx update
hrx --help
```

Nếu muốn tự nhập khóa và chọn gateway khác, chạy `hrx setup opencode https://api.hugorix.com/v1` với địa chỉ phù hợp. Các lệnh `setup`, `activate`, `status`, `repair` và `restore` mặc định dùng Codex nếu bỏ qua tên ứng dụng. Lệnh `hrx` không có tham số sẽ mở menu.

## Ứng dụng được hỗ trợ

| Ứng dụng | Tham số | Sau khi thiết lập |
|---|---|---|
| Codex CLI | `codex`, `codex-ws` | Mở lại Codex. WebSocket dành cho khóa API của nhóm OpenAI hỗ trợ giao thức này. |
| Claude Code | `claude` | Mở lại Claude Code. Khóa thường cần quyền gửi Anthropic Messages. |
| OpenCode | `opencode` | Mở danh sách model và chọn provider HRX. Cấu hình dành cho OpenCode 1.x. |
| Oh My Pi | `omp` | Chọn model của provider HRX trong `/model`. |
| Cursor | `cursor` | Ở Settings → Models, nhập khóa, bật Override OpenAI Base URL và thêm model được in ra. Địa chỉ gateway phải truy cập được từ máy chủ Cursor. |
| Antigravity App 2.15+ | `antigravity-app` | Trong tab Antigravity App, mở **Thiết lập bằng npm** và tải tệp cài từ HRX. Chạy `hrx setup antigravity-app` để lưu gateway HTTPS và model đã chọn. Mở lại App. Dùng `hrx restore antigravity-app` để hoàn tác. |
| Antigravity IDE trên Windows | `antigravity` | Chạy `hrx run antigravity` để mở hồ sơ riêng, sau đó chọn model có tiền tố HRX trong menu Agent. |
| Gemini CLI | `gemini` | Dùng phương thức đăng nhập bằng Gemini API key với khóa của nhóm tương thích Gemini. |
| Grok CLI | `grok` | Chọn model HRX trong cửa sổ chọn model. |
| Factory Droid | `droid` | Chọn model HRX trong `/model`. |
| Pi | `pi` | Chọn provider `hrx` trong `/model`. |
| Crush | `crush` | Chọn model HRX trong danh sách model. Kiểm tra cấu hình dự án nếu nó ghi đè cấu hình chung. |
| Continue | `continue` | Chọn cấu hình cục bộ và model HRX trong trình soạn thảo. |
| Cline CLI 3 | `cline` | Chạy `cline`. Tiện ích VS Code dùng cấu hình riêng, xem tab Thủ công. |
| Kilo Code | `kilo` | Mở `kilo` hoặc tiện ích, chọn model HRX. |
| Qwen Code | `qwen` | Chạy `qwen`. Model nằm trong nhóm OpenAI. |
| CodeWhale | `codewhale` | Chạy `codewhale --provider hrx`. |
| Aider | `aider` | Cài Aider bằng Python rồi chạy `aider`. |
| Roo Code | `roo` | Dùng Settings → Import trong tiện ích đã cài, chọn tệp HRX.json mà CLI vừa tạo. Tệp chứa khóa. Lệnh restore chỉ gỡ tệp, hãy xóa hồ sơ đã nhập trong tiện ích khi cần. |
| ForgeCode | `forge` | Cài ForgeCode, dùng `hrx run forge`. |
| jcode | `jcode` | Cài jcode, dùng `hrx run jcode`. |
| Smelt | `smelt` | Cài Smelt, dùng `hrx run smelt`. |
| Open WebUI | `webui` | Cài bằng Python, chạy `hrx run webui` rồi mở http://127.0.0.1:8787. Dữ liệu nằm trong thư mục riêng. |

Với ForgeCode, jcode, Smelt và Open WebUI, lệnh `run` cần ứng dụng gốc trong PATH và truyền khóa qua môi trường của tiến trình con. Sau khi đổi thông tin kết nối, đóng ứng dụng và mở lại bằng `run`. Với Amp, cài bằng `npm install -g @ampcode/cli` rồi thêm kết nối trong Model Routing. VS Code Chat yêu cầu nhập khóa qua giao diện quản lý model.

## Antigravity IDE trên Windows

Tính năng thử nghiệm của HRX cho IDE độc lập. Đã thử trên IDE 2.6.0 và agy 1.6.1. Các bản 2.7 đến 2.10 có kiểm tra cấu trúc trước khi chạy và chưa được thử trực tiếp. Bản cập nhật IDE có thể làm thay đổi giao thức. Nếu dùng ứng dụng Antigravity App, chọn `antigravity-app` ở bảng trên.

1. Cài và mở Antigravity IDE một lần để ứng dụng tải agy. Cần Node.js từ 20.3 và khóa HRX có quyền dùng Chat Completions.
2. Chạy `hrx setup antigravity`. Dán mã thiết lập lấy từ [Khóa API](https://api.hugorix.com/keys) hoặc khóa HRX vào lời nhắc ẩn rồi xác nhận. Có thể dùng mã thiết lập Codex cùng tài khoản HRX.
3. Chạy `hrx run antigravity` và giữ Terminal mở. Đăng nhập Google trong cửa sổ có thanh màu tím. Mở menu model trong Agent, chọn **HRX · tên model**. Chọn lại model Google khi cần. Hãy tạo chat mới nếu muốn tách lịch sử giữa hai nhà cung cấp.
4. Đóng cửa sổ IDE riêng khi xong. Dùng lại `hrx run antigravity` cho các lần sau. Mở IDE bình thường để dùng hồ sơ gốc.

**Dữ liệu và quyền riêng tư.** HRX CLI mở dịch vụ tạm trên 127.0.0.1 với đường dẫn ngẫu nhiên cho từng lần chạy. Các yêu cầu Cloud Code của hồ sơ riêng đi qua dịch vụ này. Phiên xác thực Google chỉ chuyển tới Cloud Code của Google. Khi chọn HRX, tin nhắn, chỉ dẫn, ảnh và ngữ cảnh công cụ của cuộc trò chuyện được chuyển sang Chat Completions tại `https://api.hugorix.com/v1` bằng khóa HRX. Các tác vụ nền của IDE vẫn có thể sử dụng Google. CLI không sửa tệp cài đặt của Google.

Khóa HRX được lưu cục bộ trong `~/.codex/hrx/antigravity/state.json` hoặc thư mục CODEX_HOME tương ứng. Không chia sẻ tệp này. `hrx status antigravity` kiểm tra danh mục. `hrx repair antigravity` làm mới thông tin model. Đóng cửa sổ riêng rồi dùng `hrx restore antigravity` để xóa khóa đã lưu. Hồ sơ Google, lịch sử và tiện ích của phiên HRX được giữ trong `%LOCALAPPDATA%\HRX-Antigravity`. Đăng xuất trong IDE nếu không muốn giữ phiên Google.

Định danh model đã gán được giữ ổn định qua các lần cập nhật danh mục. Bản này dành tối đa 49 vị trí cho HRX và bỏ qua vị trí đã thuộc model gốc. Số token trong lệnh đếm của IDE là ước tính. Khi đổi model giữa cuộc trò chuyện, một số loại tệp đính kèm hoặc công cụ riêng của nhà cung cấp cũ có thể không tương thích.

Tham khảo cách tổ chức danh sách và phân luồng từ [Antigravity Add Model](https://github.com/vahapogut/antigravity-add-model/blob/main/docs/ide.md) và [Antigravity Studio](https://github.com/yuzhiqiang1993/antigravity-studio).

## Gói HRX

Chạy `hrx activate` kèm tên ứng dụng, ví dụ `hrx activate omp`. Dán mã gói khi được hỏi. Kiểm tra máy chủ trước khi xác nhận. Thời hạn tính từ lần kích hoạt thành công đầu tiên. Lệnh này không hỗ trợ `codex-ws` hoặc `gemini`.

## Cập nhật và khôi phục

- `hrx --version` hiển thị phiên bản hiện tại. `hrx update` cài bản mới nhất của `hrx-cli` qua npm.
- `hrx status cline` kiểm tra kết nối. `hrx repair cline` áp dụng lại cấu hình. Đóng ứng dụng trước khi khôi phục bằng `hrx restore cline`.
- Nếu bạn đã sửa cấu hình sau khi cài và CLI báo xung đột, hãy sao lưu tệp trước khi đối chiếu các thay đổi. Với Cursor, quản lý khóa và tùy chọn Override OpenAI Base URL trong Settings → Models.

## Phát triển

```sh
npm ci
npm test
node cli.mjs --help
npm pack
```

Các bài kiểm thử dùng thư mục tạm, máy chủ cục bộ và khóa giả. Gói npm chứa các thư viện cần khi chạy để có thể cài từ tệp `.tgz`.

## Giấy phép

HRX CLI được tách từ công cụ `codex-unlimited` trong [HRX API](https://api.hugorix.com). Xem [LICENSE](LICENSE).
