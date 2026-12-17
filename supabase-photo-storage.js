const crypto = require('crypto');

const STORAGE_PREFIX = 'supabase://';
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 3600;
const signedUrlCache = new Map();
let warnedLegacyFallback = false;

function configuration(env = process.env) {
  const url = String(env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const bucket = String(env.SUPABASE_BUCKET || 'sndf-attendance-photos').trim();
  const supplied = [url, key, String(env.SUPABASE_BUCKET || '').trim()].filter(Boolean).length;
  if (!url && !key && !String(env.SUPABASE_BUCKET || '').trim()) {
    return { enabled: false, url: '', key: '', bucket };
  }
  if (!url || !key || !bucket) {
    throw new Error('SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and SUPABASE_BUCKET must be configured together');
  }
  try {
    const parsed = new URL(url);
    if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('invalid protocol');
  } catch {
    throw new Error('SUPABASE_URL must be a valid HTTP(S) URL');
  }
  return { enabled: true, url, key, bucket, supplied };
}

function parseImageDataUrl(value) {
  const match = /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(String(value || ''));
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_PHOTO_BYTES) return null;
  const extension = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const contentType = extension === 'jpg' ? 'image/jpeg' : `image/${extension}`;
  return { buffer, contentType, extension };
}

function encodeObjectPath(objectPath) {
  return String(objectPath).split('/').map(encodeURIComponent).join('/');
}

function storageValue(bucket, objectPath) {
  return `${STORAGE_PREFIX}${bucket}/${objectPath}`;
}

function parseStorageValue(value) {
  const source = String(value || '');
  if (!source.startsWith(STORAGE_PREFIX)) return null;
  const remainder = source.slice(STORAGE_PREFIX.length);
  const separator = remainder.indexOf('/');
  if (separator <= 0 || separator === remainder.length - 1) return null;
  return { bucket: remainder.slice(0, separator), objectPath: remainder.slice(separator + 1) };
}

async function requestJson(url, options, operation) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { message: text }; }
    if (!response.ok) {
      const message = String(data.message || data.error || data.error_description || `HTTP ${response.status}`);
      console.error(`Supabase photo ${operation} failed (${response.status}):`, message.slice(0, 500));
      throw Object.assign(new Error(`Photo ${operation} failed. Please try again.`), { status: 502 });
    }
    return data;
  } catch (error) {
    if (error.status) throw error;
    console.error(`Supabase photo ${operation} request failed:`, error.message);
    throw Object.assign(new Error(`Photo ${operation} failed because Supabase Storage is unavailable.`), { status: 502 });
  } finally {
    clearTimeout(timeout);
  }
}

async function uploadPhoto(value, { staffId, category, recordId } = {}, env = process.env) {
  const parsed = parseImageDataUrl(value);
  if (!parsed) {
    if (!value || !String(value).startsWith('data:image/')) {
      return { value: String(value || ''), objectPath: null, contentType: null, byteSize: 0, uploaded: false };
    }
    throw Object.assign(new Error('Photo must be JPG, JPEG, PNG or WEBP and no larger than 8 MB'), { status: 400 });
  }
  const config = configuration(env);
  if (!config.enabled) {
    if (env.NODE_ENV === 'production' || env.RAILWAY_SERVICE_ID) {
      throw Object.assign(new Error('Photo storage is not configured. Contact the system administrator.'), { status: 503 });
    }
    if (!warnedLegacyFallback) {
      warnedLegacyFallback = true;
      console.warn('Supabase photo storage is not configured; development uploads will use legacy SQLite photo storage.');
    }
    return {
      value: String(value),
      objectPath: null,
      contentType: parsed.contentType,
      byteSize: parsed.buffer.length,
      uploaded: false
    };
  }
  const safeStaffId = String(staffId || 'unknown').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const safeCategory = String(category || 'photo').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 50);
  const safeRecordId = recordId === undefined || recordId === null
    ? new Date().toISOString().slice(0, 10)
    : String(recordId).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const objectPath = `${safeCategory}/${safeRecordId}/${safeStaffId}/${crypto.randomUUID()}.${parsed.extension}`;
  const url = `${config.url}/storage/v1/object/${encodeURIComponent(config.bucket)}/${encodeObjectPath(objectPath)}`;
  await requestJson(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.key}`,
      apikey: config.key,
      'Content-Type': parsed.contentType,
      'x-upsert': 'false',
      'cache-control': '3600'
    },
    body: parsed.buffer
  }, 'upload');
  console.info(`Supabase photo uploaded: bucket=${config.bucket} category=${safeCategory} bytes=${parsed.buffer.length}`);
  return {
    value: storageValue(config.bucket, objectPath),
    objectPath,
    bucket: config.bucket,
    contentType: parsed.contentType,
    byteSize: parsed.buffer.length,
    uploaded: true
  };
}

async function signedPhotoUrl(value, env = process.env) {
  const photo = parseStorageValue(value);
  if (!photo) return value || '';
  const config = configuration(env);
  if (!config.enabled) {
    console.error('Cannot create a signed photo URL: Supabase Storage is not configured.');
    return '';
  }
  const cacheKey = `${photo.bucket}/${photo.objectPath}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30000) return cached.url;

  const url = `${config.url}/storage/v1/object/sign/${encodeURIComponent(photo.bucket)}/${encodeObjectPath(photo.objectPath)}`;
  const result = await requestJson(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.key}`,
      apikey: config.key,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ expiresIn: SIGNED_URL_TTL_SECONDS })
  }, 'signed URL creation');
  const signedUrl = String(result.signedURL || result.signedUrl || '');
  if (!signedUrl) {
    console.error(`Supabase photo signed URL response was empty: bucket=${photo.bucket}`);
    throw Object.assign(new Error('Photo is temporarily unavailable.'), { status: 502 });
  }
  const absoluteUrl = /^https?:\/\//i.test(signedUrl)
    ? signedUrl
    : signedUrl.startsWith('/storage/v1/')
      ? `${config.url}${signedUrl}`
      : `${config.url}/storage/v1${signedUrl.startsWith('/') ? '' : '/'}${signedUrl}`;
  signedUrlCache.set(cacheKey, {
    url: absoluteUrl,
    expiresAt: Date.now() + SIGNED_URL_TTL_SECONDS * 1000
  });
  return absoluteUrl;
}

async function removePhoto(value, env = process.env) {
  const photo = parseStorageValue(value);
  if (!photo) return;
  const config = configuration(env);
  if (!config.enabled) return;
  const url = `${config.url}/storage/v1/object/${encodeURIComponent(photo.bucket)}`;
  await requestJson(url, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${config.key}`,
      apikey: config.key,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ prefixes: [photo.objectPath] })
  }, 'cleanup');
  signedUrlCache.delete(`${photo.bucket}/${photo.objectPath}`);
}

module.exports = {
  MAX_PHOTO_BYTES,
  configuration,
  parseImageDataUrl,
  parseStorageValue,
  uploadPhoto,
  signedPhotoUrl,
  removePhoto
};
