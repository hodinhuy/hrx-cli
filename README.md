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

Lệnh `run` cần ứng dụng gốc trong PATH và chỉ truyền khóa qua môi trường của tiến trình con. Sau khi đổi thông tin kết nối, đóng ứng dụng và mở lại bằng `run`. Với Amp, cài bằng `npm install -g @ampcode/cli` rồi thêm kết nối trong Model Routing. VS Code Chat yêu cầu nhập khóa qua giao diện quản lý model.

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
