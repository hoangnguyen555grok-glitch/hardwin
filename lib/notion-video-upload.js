'use strict';

const VIDEO_TYPES = Object.freeze(['video/mp4', 'video/webm']);
const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_PARTS = 1000;

function cleanText(value, max = 180) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function validateVideoUpload(input = {}) {
  const rawFilename = cleanText(input.filename, 255);
  if (rawFilename.includes('/') || rawFilename.includes('\\')) {
    throw new Error('Tên tệp phải an toàn và không chứa đường dẫn.');
  }
  const filename = rawFilename;
  const contentType = cleanText(input.contentType, 80).toLowerCase();
  const size = Number(input.size);
  const extension = contentType === 'video/mp4' ? '.mp4'
    : contentType === 'video/webm' ? '.webm' : '';
  if (!VIDEO_TYPES.includes(contentType)) {
    throw new Error('Chỉ hỗ trợ video MP4 hoặc WebM.');
  }
  if (!Number.isSafeInteger(size) || size < 512 || size > MAX_VIDEO_BYTES) {
    throw new Error('Video phải có dung lượng từ 512 byte đến 200 MB.');
  }
  if (!extension || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,250}$/.test(filename) ||
      !filename.toLowerCase().endsWith(extension)) {
    throw new Error('Tên tệp phải an toàn và đúng định dạng video.');
  }
  const numberOfParts = Math.ceil(size / CHUNK_BYTES);
  if (numberOfParts > MAX_PARTS) throw new Error('Video vượt quá số phần tải tối đa.');
  return { filename, contentType, size, numberOfParts };
}

function buildVideoMaterialPage({ fileUploadId, filename, size, contentType, userId, durationSeconds, resolution, dataSourceId = '421d38d6-eafa-8116-8ec2-000bff1b1ed1' }) {
  if (!/^[a-f0-9-]{36}$/i.test(String(fileUploadId || ''))) throw new Error('Mã tệp Notion không hợp lệ.');
  const file = validateVideoUpload({ filename, size, contentType });
  const title = file.filename.replace(/\.[^.]+$/, '').slice(0, 120) || 'Video Geed Hardwin';
  const duration = Number(durationSeconds);
  const safeDuration = Number.isFinite(duration) && duration > 0 ? Math.round(duration * 100) / 100 : null;
  const rich = value => {
    const text = cleanText(value, 180);
    return { rich_text: text ? [{ type: 'text', text: { content: text } }] : [] };
  };
  return {
    parent: { data_source_id: dataSourceId },
    properties: {
      'Vật liệu': { title: [{ type: 'text', text: { content: title } }] },
      'Loại': { select: { name: 'Video' } },
      'Trạng thái': { status: { name: 'Mới' } },
      'Tệp Notion': { files: [{ type: 'file_upload', file_upload: { id: fileUploadId }, name: file.filename }] },
      'Định dạng': rich(file.contentType === 'video/mp4' ? 'MP4' : 'WebM'),
      'Dung lượng MB': { number: Math.round(file.size / 1024 / 1024 * 100) / 100 },
      'Thời lượng giây': { number: safeDuration },
      'Độ phân giải': rich(resolution),
      'Giấy phép': { select: { name: 'Chưa rõ' } },
      'Từ khóa': { multi_select: [{ name: 'Geed' }, { name: 'Video' }] },
      'Ghi chú': rich('Video thành phẩm được lưu theo yêu cầu từ Geed Hardwin.'),
      'Người tạo': rich(userId),
      'Lưu trữ': { select: { name: 'Notion' } }
    }
  };
}

module.exports = { VIDEO_TYPES, MAX_VIDEO_BYTES, CHUNK_BYTES, MAX_PARTS, validateVideoUpload, buildVideoMaterialPage };
