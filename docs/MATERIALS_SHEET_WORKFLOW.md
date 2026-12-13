# Kho vật liệu Geed — quy trình Sheet → Web

## 3 bước ngắn

1. **LẤY** — Vào tab `NGUON_TONG`, mở link nguồn (HTTPS). Copy **link ảnh** hoặc link trang. Không tải file về máy.
2. **LÀM** — Thêm 1 dòng trên tab `VAT_LIEU`: Tên | Loại | Link ảnh | License | Tags | Trạng thái=`Chờ duyệt`.
3. **DÁN** — Khi `Đã duyệt`, copy dòng đó vào `assets/community-library.json` (GitHub). Vercel build lại → hiện trên `/library.html`.

Web **không giữ file gốc**, chỉ lưu metadata + link HTTPS. Ảnh lên sân khấu đi qua `/api/community-assets/image` (proxy an toàn).

## Schema JSON (mỗi asset)

```json
{
  "id": "bg-ten-01",
  "title": "Tên hiển thị",
  "category": "backgrounds|characters|props|audio|effects|fonts",
  "mediaType": "image",
  "url": "https://.../file.png",
  "thumbnailUrl": "https://.../thumb.png",
  "description": "",
  "tags": ["tag1"],
  "author": "Nguồn",
  "license": "Miễn phí",
  "attribution": "Nguồn",
  "supportsEditor": true,
  "metadataOnly": false,
  "useSourceAsPreview": false,
  "status": "published"
}
```

- `status` phải là `published` mới hiện.
- `supportsEditor: true` mới có nút **Đưa lên sân khấu**.
- `license` nên là một trong: `Miễn phí` | `Tự tạo` | `Được cấp phép`.
- `url` / `thumbnailUrl` phải là **HTTPS trực tiếp tới file ảnh** (đuôi .png/.jpg/.webp… hoặc CDN ảnh), không phải trang HTML.

## Map loại Sheet → category

| Sheet (Loại) | category |
|---|---|
| Bối cảnh | backgrounds |
| Nhân vật | characters |
| Đạo cụ | props |
| Âm thanh | audio |
| Hiệu ứng | effects |
| Font | fonts |
