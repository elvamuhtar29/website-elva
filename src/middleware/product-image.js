const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const multer = require('multer');
const { httpError } = require('../utils/http');

const uploadDirectory = path.join(__dirname, '..', '..', 'public', 'uploads', 'products');
const extensions = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp'
};

const storage = multer.diskStorage({
  destination(req, file, callback) {
    fs.mkdir(uploadDirectory, { recursive: true }, (error) => callback(error, uploadDirectory));
  },
  filename(req, file, callback) {
    callback(null, `${crypto.randomUUID()}${extensions[file.mimetype] || '.bin'}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    const valid = (file.mimetype === 'image/jpeg' && ['.jpg', '.jpeg'].includes(extension)) ||
      (file.mimetype === 'image/png' && extension === '.png') ||
      (file.mimetype === 'image/webp' && extension === '.webp');
    callback(valid ? null : httpError(400, 'Foto produk harus berupa JPG, PNG, atau WebP.'), valid);
  }
});

function matchesImageSignature(buffer, mimeType) {
  if (mimeType === 'image/jpeg') return buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  if (mimeType === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

function handleProductImageUpload(req, res, next) {
  upload.single('image')(req, res, async (error) => {
    if (error) {
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
        return next(httpError(400, 'Ukuran foto maksimal 5 MB.'));
      }
      return next(error.status ? error : httpError(400, 'Foto produk tidak dapat diunggah.'));
    }
    if (!req.file) return next();

    try {
      const handle = await fs.promises.open(req.file.path, 'r');
      const header = Buffer.alloc(12);
      const { bytesRead } = await handle.read(header, 0, header.length, 0);
      await handle.close();
      if (!matchesImageSignature(header.subarray(0, bytesRead), req.file.mimetype)) {
        await fs.promises.unlink(req.file.path);
        return next(httpError(400, 'Isi berkas tidak sesuai dengan format foto. Pilih gambar JPG, PNG, atau WebP yang valid.'));
      }
      next();
    } catch (fileError) {
      next(fileError);
    }
  });
}

function publicImagePath(file) {
  return file ? `/uploads/products/${file.filename}` : null;
}

async function removeProductImage(imagePath) {
  if (typeof imagePath !== 'string' || !imagePath.startsWith('/uploads/products/')) return;
  const fileName = path.basename(imagePath);
  if (fileName !== imagePath.slice('/uploads/products/'.length)) return;
  try {
    await fs.promises.unlink(path.join(uploadDirectory, fileName));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}

function removeNewUpload(req) {
  if (!req.file) return Promise.resolve();
  return fs.promises.unlink(req.file.path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

module.exports = { handleProductImageUpload, publicImagePath, removeProductImage, removeNewUpload };
