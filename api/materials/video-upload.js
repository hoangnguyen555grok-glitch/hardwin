'use strict';

const { getBearerToken, verifySupabaseUser, readConfig } = require('../../lib/supabase-ai-gateway');
const { getOperatorUser } = require('../../lib/operator-access');
const { validateVideoUpload, buildVideoMaterialPage, CHUNK_BYTES, MAX_VIDEO_BYTES } = require('../../lib/notion-video-upload');

const DEFAULT_DATA_SOURCE_ID = '421d38d6-eafa-8116-8ec2-000bff1b1ed1';
const NOTION_VERSION = '2026-03-11';
const DEFAULT_OWNER_EMAIL = 'hoangnguyen555grok@gmail.com';

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('vary', 'Authorization, Cookie');
  res.end(JSON.stringify(payload));
}
function notionConfig(env = process.env) {
  const token = String(env.GEED_NOTION_API_TOKEN || '').trim();
  const dataSourceId = String(env.GEED_NOTION_DATA_SOURCE_ID || DEFAULT_DATA_SOURCE_ID).trim();
  if (!token || !/^[a-f0-9-]{32,36}$/i.test(dataSourceId)) return null;
  return { token, dataSourceId };
}
async function notionJson(config, method, path, body) {
  const response = await fetch('https://api.notion.com/v1' + path, {
    method,
    headers: {
      authorization: 'Bearer ' + config.token,
      'notion-version': NOTION_VERSION,
      'content-type': 'application/json'
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30000)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error('Notion API request failed.');
    error.status = response.status;
    error.notionCode = payload.code || '';
    throw error;
  }
  return payload;
}
async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error('Dữ liệu tải lên vượt quá giới hạn mỗi phần.');
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
async function readJson(req, limit = 16384) {
  const raw = await readBody(req, limit);
  try { return JSON.parse(raw.toString('utf8') || '{}'); }
  catch { const error = new Error('Dữ liệu JSON không hợp lệ.'); error.status = 400; throw error; }
}
function requestAction(req) {
  const url = new URL(req.url || '/', 'https://geed-hardwin.vercel.app');
  return {
    action: String(req.query?.action || url.searchParams.get('action') || ''),
    uploadId: String(req.query?.uploadId || url.searchParams.get('uploadId') || ''),
    partNumber: Number(req.query?.partNumber || url.searchParams.get('partNumber') || 0),
    multiPart: String(req.query?.multiPart || url.searchParams.get('multiPart') || '') === '1',
    filename: String(req.query?.filename || url.searchParams.get('filename') || ''),
    contentType: String(req.query?.contentType || url.searchParams.get('contentType') || '')
  };
}
function isUuid(value) {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
}
async function currentUser(req) {
  const operator = getOperatorUser(req);
  if (operator) return operator;
  const config = readConfig();
  const token = getBearerToken(req);
  if (!config || !token) return null;
  try { return await verifySupabaseUser({ token, config }); } catch { return null; }
}
function notionError(res, error) {
  if (error?.status === 401 || error?.status === 403 || error?.notionCode === 'object_not_found') {
    return send(res, 502, { error: 'Kết nối Notion chưa có quyền ghi vào Thư viện vật liệu. Hãy kiểm tra quyền truy cập trang/bảng.', code: 'NOTION_ACCESS_NOT_GRANTED' });
  }
  return send(res, error?.status === 413 ? 413 : 502, {
    error: error?.status === 413 ? error.message : 'Không thể lưu video vào Notion lúc này. Video vẫn còn trong trình duyệt.',
    code: error?.status === 413 ? 'UPLOAD_PART_TOO_LARGE' : 'NOTION_API_UNAVAILABLE'
  });
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('allow', 'POST');
    return send(res, 405, { error: 'Method not allowed.' });
  }
  const config = notionConfig();
  if (!config) return send(res, 503, { error: 'Geed chưa được cấu hình kết nối Notion.', code: 'NOTION_NOT_CONFIGURED' });
  const user = await currentUser(req);
  if (!user) return send(res, 401, { error: 'Hãy đăng nhập Google trong Geed trước khi lưu video.' });
  const ownerEmail = String(process.env.GEED_NOTION_OWNER_EMAIL || DEFAULT_OWNER_EMAIL).trim().toLowerCase();
  if (!user.email || user.email.toLowerCase() !== ownerEmail) {
    return send(res, 403, { error: 'Chức năng lưu video vào Notion trung tâm chỉ dành cho chủ dự án.', code: 'NOTION_OWNER_ONLY' });
  }

  const { action, uploadId, partNumber, multiPart, filename, contentType } = requestAction(req);
  try {
    if (action === 'session') {
      const body = await readJson(req);
      const file = validateVideoUpload(body);
      const payload = file.numberOfParts === 1
        ? { mode: 'single_part', filename: file.filename, content_type: file.contentType }
        : { mode: 'multi_part', filename: file.filename, content_type: file.contentType, number_of_parts: file.numberOfParts };
      const upload = await notionJson(config, 'POST', '/file_uploads', payload);
      if (!upload.id) throw new Error('Notion không trả về mã phiên tải tệp.');
      return send(res, 200, {
        uploadId: upload.id,
        numberOfParts: file.numberOfParts,
        chunkBytes: CHUNK_BYTES,
        maxBytes: MAX_VIDEO_BYTES
      });
    }

    if (action === 'part') {
      if (!isUuid(uploadId) || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 1000 ||
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,250}$/.test(filename) ||
          !['video/mp4', 'video/webm'].includes(contentType)) {
        return send(res, 400, { error: 'Thông tin phần tải lên không hợp lệ.' });
      }
      const bytes = await readBody(req, CHUNK_BYTES);
      if (!bytes.length) return send(res, 400, { error: 'Phần tải lên đang trống.' });
      const form = new FormData();
      form.append('file', new Blob([bytes], { type: contentType }), filename);
      if (multiPart) form.append('part_number', String(partNumber));
      const response = await fetch('https://api.notion.com/v1/file_uploads/' + uploadId + '/send', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + config.token, 'notion-version': NOTION_VERSION },
        body: form,
        signal: AbortSignal.timeout(120000)
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        const error = new Error('Notion rejected a video upload part.');
        error.status = response.status;
        error.notionCode = payload.code || '';
        throw error;
      }
      return send(res, 200, { uploaded: true, partNumber, status: payload.status || 'uploaded' });
    }

    if (action === 'complete') {
      if (!isUuid(uploadId)) return send(res, 400, { error: 'Mã phiên Notion không hợp lệ.' });
      const body = await readJson(req);
      const file = validateVideoUpload(body);
      const numberOfParts = Number(body.numberOfParts || 1);
      if (!Number.isInteger(numberOfParts) || numberOfParts < 1 || numberOfParts > 1000) return send(res, 400, { error: 'Số phần video không hợp lệ.' });
      const completed = numberOfParts > 1
        ? await notionJson(config, 'POST', '/file_uploads/' + uploadId + '/complete')
        : await notionJson(config, 'GET', '/file_uploads/' + uploadId);
      if (completed.status && completed.status !== 'uploaded') {
        return send(res, 502, { error: 'Notion chưa xác nhận nhận đủ video.', code: 'NOTION_UPLOAD_INCOMPLETE' });
      }
      const pagePayload = buildVideoMaterialPage({
        fileUploadId: uploadId,
        filename: file.filename,
        size: file.size,
        contentType: file.contentType,
        userId: user.id,
        durationSeconds: body.durationSeconds,
        resolution: body.resolution,
        dataSourceId: config.dataSourceId
      });
      const page = await notionJson(config, 'POST', '/pages', pagePayload);
      return send(res, 201, { saved: true, pageUrl: page.url || null, pageId: page.id || null, filename: file.filename });
    }

    return send(res, 400, { error: 'Thao tác tải video không hợp lệ.' });
  } catch (error) {
    return notionError(res, error);
  }
};

module.exports.config = { api: { bodyParser: false } };
module.exports._test = { notionConfig, requestAction, isUuid, notionError, NOTION_VERSION, DEFAULT_OWNER_EMAIL, DEFAULT_DATA_SOURCE_ID };
