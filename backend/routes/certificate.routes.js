// routes/certificate.routes.js
const express = require('express');
const router = express.Router();
const multer = require('multer');
const { protect } = require('../middleware/auth.middleware');
const certificateController = require('../controllers/certificate.controller');

// Almacenamiento en memoria para procesar el buffer antes de encriptar
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } }); // 5 MB

router.use(protect);

// POST /api/certificates/upload
router.post('/upload', upload.single('p12'), certificateController.uploadCertificate);

module.exports = router;